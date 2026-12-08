# AI 桥接：MCP server 与 CLI

给外部 AI 客户端（WorkBuddy、Claude Desktop、Cursor 等）驱动 AssetVault 的接入层。
状态：已实现，2026-11-04。源码：`server/ai-client.mjs`、`server/ai-mcp.mjs`、`scripts/assetvault-cli.mjs`。

## 为什么是 MCP，而不是纯 CLI

AssetVault 不是「一个命令」，是**有状态的长驻服务**：本地 HTTP 服务、进程锁、30 分钟量级的
下载/转换队列、任务落在数据目录。CLI 每次调用无状态，让模型用 CLI 驱动它就得靠「轮询 + 解析
输出」追进度；MCP server 本身常驻，天然维持连接、缓存搜索结果、把任务列表作为资源提供。

但这不等于要把 103 个 `/api` 路由 1:1 映射成工具。工具列表越长，上下文越贵、选错工具的概率越高。
所以这里只收敛出**语义化工具**，其余端点继续留在 HTTP 层给工作台 UI 用。

## 结构

```
工作台 UI ─┐
CLI       ─┼─> server/ai-client.mjs ─> 本地服务 127.0.0.1:4179 ─> 下载队列 / 模型库 / Blender 桥
MCP server ┘   （唯一入口，零第三方依赖）     端口读 <dataDir>/server-port.json
```

三条入口共用同一个客户端模块，所以「是 MCP 错了还是服务错了」可以直接用 CLI 对照复现。

## 配置 MCP 客户端

先生成配置片段：

```sh
npm run ai:config
```

把输出的 `mcpServers` 片段贴进客户端配置。路径是绝对路径，按实际仓库位置生成：

```json
{
  "mcpServers": {
    "assetvault": {
      "command": "node",
      "args": ["H:/AI-Tools/Arvimo/apps/assetvault/server/ai-mcp.mjs"]
    }
  }
}
```

端口不用写死：服务启动时若 4179 被占用会自动回退，真实端口写在数据目录的 `server-port.json`，
MCP server 启动时读它，并用 `/api/health` 确认对面确实是 AssetVault。需要强制指定时设环境变量
`AV_BASE_URL`（如 `http://127.0.0.1:4180`）或 `AV_PORT`。

**服务没启动时不会自动拉起。** 服务是单实例带进程锁的，MCP server 偷偷 spawn 一份会让状态分裂；
工具会返回「请先双击 AssetVault.lnk 启动」而不是静默起进程。

## 工具清单

| 工具 | 作用 | 说明 |
| --- | --- | --- |
| `get_capabilities` | 服务是否就绪、版本、缺失能力位、导出目标 | 只回摘要，不回 45 个能力位原始字段 |
| `search_assets` | 9 个模型平台在线搜索 | 返回 `sN:i`，`next` 作为翻页 `cursor` |
| `list_media_platforms` | 查看图片、视频、音频平台 | 返回启用、关键词搜索、登录要求及可用配置状态 |
| `search_media_assets` | 搜索在线媒体或解析原始页面 | 传 `platform` 与 `q` 或 `url`，每页最多 24 条 |
| `get_asset` | 按 UID / URL 取详情 | 也支持 `ids` 批量 |
| `enqueue_download` | 加入后台下载队列 | **立即返回任务 ID**；不再要求调用方传授权标志 |
| `get_jobs` | 队列摘要；传 `jobId` 得完整详情 | 含状态分布、路径、SHA-256、最近日志 |
| `manage_job` | cancel / retry / hold / resume / remove | `remove` 只删记录，不删磁盘文件 |
| `list_library` | 模型库 / 收藏 / 导出设置 | `scan: true` 同时索引磁盘素材包 |
| `send_to_blender` | 把已保存任务送进当前场景 | 桥接未装或 Blender 未开时明确报错 |
| `semantic_search` | 按自然语言描述找图（ADR-15 语义检索） | 返回名称 / 本地绝对路径；`images: true` 回传图片内容 |
| `search_images` | 在线图片站关键词找图 | 省略 `platform` 时并行搜全部可用站；`media: video` 改搜视频素材站 |

检索类工具（`search_library`、`semantic_search`、`search_images`）支持 `images: true` + `imageLimit`（默认 2 张）：
命中的缩略图会作为 MCP `image` 内容块返回，客户端可以直接展示或转发，不必自己按 `filePath` 读盘。
单张读取失败只少一张图，不影响文字结果；单张上限 1.5 MB。

`search_images` 的站点清单来自 `COLLECT_PLATFORMS` 里 `media: 'image'` 的条目（小红书、花瓣、Pexels、
Flickr、Wallhaven、Pixiv、站酷、Pinterest、Konachan 等）。音乐 / 短视频站与图站共用同一条解析链路，
但按 `media` 过滤，不会混进找图结果。单站失败只写进 `warnings`，不拖垮整批；全部站点并行上限 12 个，
单站 20 秒超时。

三个必须遵守的约束：

1. **下载不限授权标志。** `enqueue_download` 不再要求 `authorized: true`，统一由客户端带上；服务端
   字段保留不变。下载与使用责任由使用者承担，许可证随结果返回。
2. **长任务不阻塞。** 下载可能跑 30 分钟，工具只返回任务 ID，进度靠 `get_jobs` 轮询。任何工具都不
   同步等待任务完成——客户端工具调用会超时。
3. **handle 只在本次会话有效。** `search_assets` 的原始结果缓存在 MCP 进程里，`handle`（如 `s3:0`）
   是它的引用。进程重启后旧 handle 失效，会明确提示重新搜索。
4. **机器令牌要跟着运行中的实例走。** MCP 由 AI 客户端拉起，不继承开发版启动器设置的
   `APPDATA` / `SFX_DATA_DIR`。客户端会按「`SFX_ACCOUNTS_DIR` → 注册表里的 accountsDir / dataDir →
   `<repo>/_local/*/accounts`（按最近写入排序）」收集候选令牌，遇到 401 自动换下一个，
   所以开发版和安装版并存时都能连上。

## 在线媒体

- 图片（15）：Three.js 案例库、Pixiv、Safebooru、Yande.re、Konachan、Wallhaven、Civitai 图片、站酷、Designspiration、花瓣、Pinterest、Pexels、Flickr、500px、小红书。
- 视频（8）：抖音、快手、哔哩哔哩、微博视频、Pexels 视频、Coverr、Civitai 视频、Pixabay 视频。
- 音频（3）：网易云音乐、酷我音乐、汽水音乐。

平台注册表中有 19 个支持关键词，其余需要原始页面 URL。翻页时保留原查询，将 `next` 传为 `cursor`。用 `refresh: true` 从首页重抓。查询最多读取前 6000 条。`complete` 表示服务已完成清单解析，`total` 在未知时为 `null`，`truncated` 表示仍有结果未返回，`warning` 提供平台或窗口提示。

`mN:i` 下载该条目的原始作品页，`mN` 下载适用的图片集合。图片使用 `images` 任务，视频、音频以及小红书等社交媒体使用 `media` 任务。一个入队请求仅接受同一平台和任务类型。没有有效作品页的结果可查看元数据，句柄为 `null`。媒体直链由 AssetVault 在运行任务时解析。

平台关闭后可在 AssetVault 的「设置 → 平台模块」开启。遇到登录或验证时，点击对应平台的「登录」并手动完成。Pixabay 视频要求 API key，平台清单只显示设置中是否已填写。B 站试看、分段或分离音视频不作为完整媒体下载。

## 资源

| URI | 内容 |
| --- | --- |
| `assetvault://search/{batchId}` | `sN` 返回完整模型列表，`mN` 返回当前偏移起最多 96 条媒体元数据，省略媒体直链、预览及备选地址 |
| `assetvault://job/{jobId}` | 某个任务的完整字段与日志 |

模型、媒体、任务使用独立缓存，各保留最近 12 批或条。媒体资源的 `truncated` 对应 96 条窗口，若还有结果可用原搜索的 `next` 翻页。进程重启或批次被淘汰后，请重新搜索获取句柄和游标。

## CLI

CLI 是人的脚本入口，也是 MCP 的排错工具。输出一律 JSON，方便管道：

```sh
npm run av -- status
npm run av -- search --q tree --platform polyhaven --limit 5 --pretty
npm run av -- jobs --state failed --limit 10
npm run av -- jobs --id <任务ID>
npm run av -- library --scan --limit 5
npm run av -- send-blender --id <任务ID>
npm run av -- mcp-config --pretty
```

入队必须显式确认授权，没有默认值：

```sh
npm run av -- enqueue --models '[{"uid":"...","name":"...","license":"CC0"}]' --kind sketchfab --authorized
```

环境变量：`AV_BASE_URL` / `AV_PORT` 指定服务地址，`SFX_DATA_DIR` 指定数据目录（用于读 `server-port.json`）。

## 测试

```sh
cd apps/assetvault
npm run test:ai
```

`test/ai-bridge.test.js` 用本地 mock 服务覆盖端口发现、本地请求标识、入队映射，
并真实拉起 MCP 子进程验证 stdio 握手、工具列表、handle 入队与资源读取。不联网、不碰用户数据。

> 注意：测试会显式把客户端锁定到 mock 地址。用户本机可能真的开着 AssetVault，不锁死的话断言失败
> 会变成往真实下载队列里塞测试任务（开发时踩过一次）。

## 明确不做

- 不把全部 `/api` 路由暴露成工具，也不做「万能 HTTP 工具」——那等于绕过所有参数校验。
- 不在 MCP 里另写一套搜索、下载、转换逻辑；全部复用现有路由与队列。
- 不代替用户确认授权，不提供 `authorized` 的默认值。
- 不做 MCP 的 HTTP/SSE 传输：本地场景 stdio 足够，少开一个监听端口就少一处攻击面。
