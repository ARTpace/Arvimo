# Rust 迁移开发文档

状态：草案（2026-12-04）｜适用：AssetVault 桌面版｜不涉及：artflow、islechain

前置已就绪：代码基线分支 `baseline/20261204`（tag `baseline-20261204`）、测试基线 `docs/test-baseline.md`（2254 例 / 2157 通过 / 95 例既存失败）。没有这两样不要开始 Phase 1。

本文只回答一件事：**这个工具哪些部分该搬去 Rust、按什么顺序搬、怎么保证搬的时候不砸掉现有功能。**
结论先给：搬后端，不搬界面；一次只搬一个能测量的热点，接口契约不变。

---

## 0. 一页结论

| 层 | 现在 | 决定 |
| --- | --- | --- |
| 桌面外壳 | Tauri（1,649 行 Rust，16 个 command） | 已经就位，继续用 |
| 后端 | Node 边车（`server/*.mjs`，39,678 行，216 个 `/api/*` 字面量） | **逐步换成 Rust**，按热点分批 |
| 界面 | WebView（4.3 万行 JS + 1.1 万行 CSS） | **不动** |

一句话：把「算得快才值钱」的部分换成 Rust，把「Web 生态才写得出来」的部分留在 WebView。
全量重写成 egui / Leptos 会让 5 万多行界面与测试归零，收益为负。

---

## 1. 现状基线（实测，2026-12-04）

### 1.1 进程与数据流

```
Tauri 主进程（Rust）
  ├─ 拉起 node.exe sidecar（NodeGuard 持有句柄，退出时整组回收）
  ├─ 等后端就绪 → webview 指向 http://127.0.0.1:<port>/
  └─ 16 个 #[tauri::command]（窗口拖出、安装器、许可指纹等）
        │
        ▼
Node 边车（server/，39,678 行）
  ├─ 216 个 /api/* 字面量（资产库、发现页、下载、AI、小红书、Blender 桥）
  ├─ better-sqlite3（libvips/sharp 同属原生模块，随 node_modules 装配）
  └─ SQLite 单文件（journal 模式，非 WAL；schema 版本 12，可回退到 library-state.json）
```

### 1.2 关键数据

| 指标 | 数值 |
| --- | --- |
| 前端 JS / CSS | 43,450 行 / 11,185 行 |
| Node 后端 | 39,678 行，最大单文件 `picture-sites.mjs` 2,905 行 |
| Rust（src-tauri） | 1,649 行，16 个 command |
| API 路由 | 216 个不同 `/api/*` 字面量 |
| 数据库 | SQLite，schema v12，单文件模式（刻意不用 WAL：库目录会被网盘/同步工具整包搬走） |
| 缩略图 | `sharp`（libvips）+ `ffmpeg` 兜底（tga/exr/hdr） |
| 资产规模目标 | 50 万条量级（见 `scale-architecture.md`） |

### 1.3 为什么不是「直接重写」

- 这些路由背后是平台适配、登录态、Cookie/CDP、限流、断点续传这些**生态活**，Rust 里要从零重建，且每天都在变。
- 界面依赖 canvas 画布、glTF 预览、拖拽导出、虚拟滚动，这些都是浏览器强项。
- 现在没有一份「哪里慢」的实测数据。**在没有基线的情况下重写，等于用半年换一个不确定的收益。**

---

## 2. 迁移原则（不可协商）

1. **契约不变**：HTTP 路径、请求体、响应字段、错误码、事件名全部保持。前端一行不改就能切换实现。
2. **单一所有者**：同一张表、同一个目录，同一时刻只能有一方写。切换期 Rust 读 + Node 写，或反之，**绝不双写**。
3. **可回滚**：每个阶段都有开关（环境变量或设置项），关掉就回 Node，不需要重新发版。
4. **一次一个热点**：没有 Phase 0 的测量数据，不许开第二个迁移点。
5. **不新增依赖面**：不引入第二套数据库、不引入第二套账号体系、不改用户数据目录布局。

---

## 3. 候选清单与优先级

评分维度：CPU/IO 占比、可测量性、接口面大小、失败影响。

| 优先级 | 模块 | 现状行数 | 为什么适合 Rust | 验收指标 |
| --- | --- | --- | --- | --- |
| **P0** | 全盘扫描 + 索引（`library-storage`、`local-assets`、`local-browse`、`asset-claim`） | ~1,500 | 纯 IO + 哈希 + 路径归一，最容易并行，也最容易测 | 50 万文件冷扫描耗时、峰值内存、增量扫描耗时 |
| **P1** | 缩略图/封面（`thumb-cache`） | 657 | CPU 密集，`image` crate 可替代 sharp+ffmpeg 的大部分格式 | 单张耗时、批量吞吐、输出体积与画质一致 |
| **P2** | 查询热路径（`library-query`、`query-sql-search`、`library-api` 列表分支） | ~1,200 | 大量 SQL 拼装 + 大结果集序列化，Rust 侧可零拷贝 | P95 响应、10 万行结果序列化耗时 |
| **P3** | 下载器（`downloads`，分片/校验/重试） | 612 | 已有 Rust 下载生态，且能脱离 Node 事件循环 | 并发数、断点续传成功率、CPU 占用 |
| 暂不迁移 | AI 代理（`ai.mjs`、`ai-mcp`）、小红书/平台爬虫、CDP 浏览器自动化、Blender 桥 | ~8,000 | 依赖外部生态与登录态，重写风险远大于收益 | — |
| 永不迁移 | 前端界面 | 54,000 | Web 生态独占能力 | — |

> 上表行数是文件级统计，实际工作量按「接口 + 测试」估，不按行数换算。

---

## 4. 目标架构

### 4.1 两个候选方案

| 方案 | 做法 | 适合 | 代价 |
| --- | --- | --- | --- |
| A. Tauri command | 逻辑进主进程，前端用 `invoke()` | 短任务、新功能、系统能力（文件、剪贴板、窗口） | 前端要改调用方式，等于改契约 |
| B. Rust 边车 | 独立进程跑 axum，**同一套 `/api/*`**，未实现的路由反代给 Node | 长任务、流式、需要保持契约 | 多一个进程，但可灰度、可回滚 |

**采用 B 为主、A 为辅**：迁移点全部走 B（前端零改动），未来新功能优先走 A。

### 4.2 边车拓扑（目标态）

```
WebView ──► http://127.0.0.1:<rust-port>/api/*   （前端只认识这个地址）
                   │
          ┌────────┴─────────┐
          │ Rust axum 路由    │
          ├─ 已迁移：本地实现（rusqlite / walkdir / rayon / image）
          └─ 未迁移：反代 → 127.0.0.1:<node-port>/api/*（保持原样）
```

- 端口分配、就绪握手由 Rust 主进程统一负责；前端拿到的始终是 Rust 边车地址。
- 反代必须**原样透传**：请求头（含 Cookie）、流式 body、SSE、错误码、`Content-Type`。
- 灰度开关：`ASSETVAULT_RUST_API=off|scan|scan,thumb|all`，默认 `off`。

### 4.3 crate 选型

| 用途 | crate | 说明 |
| --- | --- | --- |
| HTTP | `axum` + `hyper` + `tower-http` | 与 Tauri 同属 tokio 生态 |
| SQLite | `rusqlite`（`bundled` 特性） | 免装 sqlite3.dll，版本随包走 |
| 并发 | `tokio` + `rayon` | IO 用 tokio，CPU 用 rayon |
| 目录遍历 | `walkdir` / `jwalk` | 50 万文件量级用 jwalk 并行 |
| 哈希 | `blake3` + `sha2` | 内容指纹用 blake3，兼容旧 sha256 的地方保留 |
| 图像 | `image`（含 avif/webp/tiff/exr 解码） | 替代 sharp；tga/exr/hdr 已在 image 覆盖范围 |
| 序列化 | `serde` + `serde_json` | 字段名必须与现有 JSON 完全一致 |
| 文件监听 | `notify` | 替代现有可能的轮询 |

### 4.4 代码落位

```
sketchfab-exporter-tauri/src-tauri/src/
  ├─ main.rs          现有：窗口、sidecar 生命周期（改为同时拉起 rust 边车）
  ├─ api/             新增：axum 路由，按业务分子模块（library / scan / thumb）
  ├─ db/              新增：rusqlite 连接、迁移读取（只读前几阶段）
  ├─ scan/            新增：扫描、指纹、增量
  └─ thumb/           新增：缩略图与封面
```

---

## 5. 分阶段计划

估时按单人节奏，单位为人日，均为**估算**（Phase 0 完成后重估）。

### Phase 0 · 测量与埋点（2–3 天）

- 在 Node 侧给 4 个热点加计时埋点（扫描、缩略图、列表查询、下载），写进 `artifacts/logs/`。
- 造三个固定数据集：1 万、10 万、50 万条目（可用脚本生成空文件 + 真实封面混合）。
- 产出 `docs/rust-baseline.md`：每一项的 P50/P95、峰值内存、磁盘 IO。

**验收**：能回答「扫描 10 万文件要几秒、缩略图 1000 张要几秒」。答不上来就不进入 Phase 1。

### Phase 1 · Rust 边车骨架（3–5 天）

- 起 axum，实现健康检查 + 全量反代（所有 `/api/*` 转发到 Node），端口与就绪握手接进 `main.rs`。
- 前端指向 Rust 端口，行为必须与直连 Node 完全一致（跑一遍 `test/` 下 395 个测试文件，结果对照 `docs/test-baseline.md`，另加手工冒烟）。

**回滚**：开关 `off`，前端直连 Node 端口。
**验收**：SSE、流式下载、Cookie 透传、错误码全部一致；`npm test` 与桌面冒烟通过。

### Phase 2 · 扫描与索引（8–10 天）

- 实现 `/api/library/scan`（或实际路径）本地版：walkdir + rayon + blake3，输出结构与 Node 版逐字段一致。
- 增量扫描：mtime + size 快路径，命中则不重算哈希。
- 单写者：**Rust 只读 SQLite，写仍归 Node**（Phase 4 再谈写权）。

**验收**：同一数据集下条目数、路径归一化、指纹、跳过规则与 Node 版 diff 为空；扫描耗时较基线下降 ≥40%（未达标就停下找原因，不继续）。

### Phase 3 · 缩略图与封面（5–7 天）

- `image` crate 实现 jpg/webp/png/tiff/avif/gif/bmp 缩略；tga/exr/hdr 保留 ffmpeg 兜底或补解码。
- 缓存键、目录、文件名、清理策略与现有一致（不能出现「旧缓存读不到」）。

**验收**：随机抽 200 张，尺寸、色彩空间、方向（EXIF）、透明通道与 Node 版逐像素比对（允许编码误差阈值）；缓存命中率不变。

### Phase 4 · 查询热路径与写权（8–12 天）

- 迁移列表/筛选/分页查询，`serde` 直出响应；大结果集分块流式返回。
- 写权移交需要一次「维护模式」：短暂停写 → 校验 schema v12 一致 → Rust 接管写。

**验收**：与 Node 版结果集做全等比对（排序、分页边界、空结果）；P95 不低于基线。

### Phase 5 · 打包瘦身（4–6 天）

- Rust 覆盖足够后，安装包不再带 `node.exe` 与 `node_modules`（预计显著减小体积与首启动时间，具体数值 Phase 0 后实测）。
- 保留 Node 边车作为可选回退包，至少一个大版本。

**验收**：干净机器安装 → 冷启动 → 全功能冒烟；卸载残留清理干净。

**合计**：约 30–43 人日（不含不可预见）。

---

## 6. 接口契约示例

三个接口示范「字段不变」的含义（真实路径以 `library-api.mjs` 为准，实施前逐一核对）。

| 接口 | 现有行为 | Rust 版要求 |
| --- | --- | --- |
| `GET /api/library/assets?…` | 返回 `{items, total, nextCursor}` | 字段名、类型、排序、游标语义完全一致；空结果返回 `items: []` 而非 `null` |
| `POST /api/library/scan` | 返回任务 id + 进度事件 | 事件名与载荷不变，进度节流频率可调但不得低于 4Hz |
| `GET /api/thumb/:uid` | 302/直出，带 ETag 与 Cache-Control | 头部一致，缓存键一致，缺图返回同样状态码 |

契约测试做法：对同一请求录 Node 版响应为快照（`test/contract/*.json`），Rust 版跑同一批请求做结构比对，允许时间戳、随机 id 等显式白名单字段不同。

---

## 7. 数据兼容

- **schema 版本 12 不动**：Rust 只读已存在的表；新增字段必须走新迁移并由 Node 侧先落地。
- **单文件 journal 模式不改成 WAL**：库目录会被网盘/同步工具整包搬走，WAL 的三件套无法保证同进同退。
- **写权切换**：只允许一次，进维护模式，切换前后各做一次 `PRAGMA integrity_check` 与行数/校验和比对。
- **回退路径**：`library-state.json` 兜底逻辑保留，它是原生模块不可用时的最后保险。

---

## 8. 测试与验收

- 单元：`cargo test`，覆盖路径归一化、指纹、缓存键、分页边界。
- 契约：Node 快照 vs Rust 响应结构比对。
- 性能：固定数据集跑 3 次取中位数，写入 `artifacts/logs/`，对比 `docs/rust-baseline.md`。注意 `apps/assetvault/.gitignore` 忽略了 `artifacts/`，所以**结论数字必须回写进 markdown**，日志只作本机证据。
- 手工冒烟清单（每阶段必跑）：冷启动、搜索、下载、缩略图、导入、拖出到 Blender、云同步、退出清理。
- 现有 Node 测试（`test/` 下 395 个文件、2254 例）在 Phase 1–4 期间**不得低于基线**：迁移前已有 95 例既存失败（详见 `docs/test-baseline.md`），因此判据是「失败数不增加，且本次改动涉及的模块测试全绿」，不是「全绿」。这条基线是「契约没破」的保险绳。

### 8.1 每次迁移点的固定流程

1. 从 `baseline/20261204`（tag `baseline-20261204`）开 `feat/*` 分支，**不在基线分支上直接改**。
2. 改动前先只跑目标模块的测试，记录「改前」结果——否则改挂了无法区分新旧问题。
3. 改完跑同一组测试，再全量对照 `docs/test-baseline.md` 的三个数字（2254 / 2157 / 95）。
4. 前端相关改动跑 `node scripts/build-library.mjs`，产物会同步到 `dist/library` 与 `sketchfab-exporter-tauri/src`，漏了这一步桌面端看到的还是旧代码。
5. 跑开发版桌面端冒烟（见 8.2）。
6. 提交前 `git diff --stat` 复核：只动了计划内的文件，没有顺手改别的模块。
7. 合并失败时回滚靠分支 + tag，不靠 `git reset`。

### 8.2 开发版桌面端验证链路

- 入口：根目录 `Start-Arvimo-Dev.cmd`（带 `--console` 可看前台输出），实跑 `apps/assetvault/sketchfab-exporter-tauri/scripts/dev.mjs`。
- 行为：增量构建 artflow 画布（vite）→ `scripts/build-library.mjs` 构建资产库前端 → `tauri dev --no-watch --config src-tauri/tauri.dev.conf.json` 起调试版可执行文件，**不产安装包**。
- 热重载：监听 `apps/assetvault/src/library` 与画布源码，变更后 350 ms 防抖重建并通过 SSE 通知窗口 reload。
- 注意：`src-tauri/` 的 Rust 代码**不在监听范围**，改 Rust 必须关掉脚本重开；`dev.mjs` 需要 `~/.cargo/bin` 在 PATH 里。
- 日志与缓存：`_local/desktop-dev/dev.log`、`_local/desktop-dev/build-cache.json`（均被 gitignore）。
- 需要安装包时才用 `Build-Arvimo.cmd`（`npm --prefix apps/assetvault/sketchfab-exporter-tauri run build`，产物在 `dist`），日常验证不必打安装包。

---

## 9. 风险与对策

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| 反代漏掉流式/SSE | 下载、进度条卡死 | Phase 1 专门做透传用例，先跑通再迁移业务 |
| 图片解码差异（方向/色彩/透明） | 缩略图肉眼可见不一致 | 逐像素比对 + 保留 ffmpeg 兜底 |
| 双写导致数据损坏 | 用户资产丢失 | 单写者原则 + 维护模式 + integrity_check |
| 原生依赖（sharp/better-sqlite3）与新链路冲突 | 打包失败 | 分阶段保留 Node 依赖，最后一步才摘 |
| 迁移期两套代码同时演进 | 契约漂移 | 快照测试 + 一个版本内不新增 `/api` 语义 |

---

## 10. 明确不做

- 不把界面改成 egui / Dioxus / Leptos。
- 不迁移平台爬虫、CDP 自动化、AI 代理、MCP 服务。
- 不引入第二套数据库或第二套账号体系。
- 不在没有基线的模块上开迁移（Phase 0 之前不写业务 Rust）。

---

## 附：什么时候才值得连界面一起 Rust

当你把它变成**系统级常驻工具**时：置顶小窗、托盘常驻、悬浮岛、全局快捷键、读取蓝牙/电池/媒体会话。
那是另一个产品形态（参考岛仔的做法），界面层本来就不该跑在 WebView 里。到那一步，本方案里的 Rust 边车与数据库层可以直接复用，不算白干。
