# 画布本地引用入库修复（2026-12-09）

- 数据库先经 Python sqlite3 Connection.backup() 一致性备份至 `H:\AI-Tools\_backups\Arvimo\library-before-canvas-cleanup-20261209.db`，17,936,384 字节，`PRAGMA integrity_check` 为 `ok`。
- 活动库 `J:\资产\.assetvault\data\library.db` 中恰有 42 条 payload.source=canvas 的缺失文件记录（40 条 PSD、2 条 drop 导入）。通过在线 4179 的 `/api/library/assets/remove` 删除，接口只删除数据库关联、记录防复活名单并广播事件，不删除原文件；storage.withDb 每次打开短连接读取数据库，无常驻资产列表缓存需要手工刷新。
- 数据库和 `/api/library/query/status` 均由 946 降至 904，source=canvas 剩余 0，清理后完整性为 `ok`；列表分页完整读取 904 条且不含目标 UID，与备份对比确认其他 904 个 UID 全部保留。
- canvas_project id=1 的 document.assets 清除对应 42 个无 node 引用的资产，并移除对应 links；没有仍被节点引用的目标项。
- `server/canvas-boards.mjs` 复用 resolveLocalFile 校验本地路径，缺失引用保留在文档中但跳过反写；缩略图不新建库资产，真实 local/file 通过 localImporter 正常导入或关联。既有 data、blob 和 HTTPS 分支保留。
- 定向单测使用 `G:\nodejs\node.exe`（22.19.0）执行 `node --test test/library-canvas-boards.test.js`：14/14 通过；覆盖缩略图、缺失文件不反写、真实文件关联及 HTTPS 入库，既有 data/blob 测试通过。默认 Node 24 的 SQLite ABI 与现有模块不符，不重装或重编译依赖。
- 两个修改的 JS/MJS 均通过 node --check；`npm run build:library --prefix apps/assetvault` 通过并逐文件哈希校验桌面镜像 26 个文件。
- 构建同步更新 account-chip.js、artflow-embed.js 两个受跟踪桌面产物的 esbuild 来源路径注释，保留与产物一致的镜像。
- 项目强制 `npm run test:library` 已执行：账号目录/迁移预期、回收站 mock 缺少 withDbWrite、浏览器队列 killBrowser 未定义共 4 项无关失败；capabilities 测试请求外部 feed 长时间未结束，约三分钟后终止本轮测试进程，未重跑全套。定向画布测试单独通过，完整测试集不标为通过。
- git diff --check 通过。
- 未操作桌面、未做 UI 实测、未重启在线服务、未提交或推送；在线进程是否加载新版后端未经验证。

检查日志保存于 `H:\AI-Tools\_backups\Arvimo\canvas-cleanup-*-20261209.log`。
