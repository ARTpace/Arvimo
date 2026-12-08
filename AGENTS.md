# Arvimo 开发规范入口

所有改动的入口。动手前按任务类型读对应专项，不要凭记忆。

先读 [Arvimo 项目级开发规范](docs/development-rules.md)：main 单一工作区、术语、交互契约、验证与交付门禁。本文仅作路由，长期规则统一维护在该规范。

## 仓库形态

- `apps/assetvault/`：素材库主程序。原生 JS（ESM）+ Tauri WebView2，UI 模块在 `src/library/`，页面入口是 `page.html`
- `apps/artflow/`：无限画布。React 19 + TypeScript + Vite + Tailwind + lucide-react，组件在 `components/`，主入口 `App.tsx`
- `packages/`：目前为空。跨 app 共享代码先确认是否值得提升到这里，不要直接复制一份

## 硬规则

1. **复用优先**：直接复用 → 配置 → 小幅扩展 → 才新增。动手前先查 `docs/shared-module-catalog.md`
2. **UI 先查组件**：见 `docs/ui-design-rules.md`；两个 app 各自的既有 UI 规范优先级更高（见路由）
3. **验证分层**：小改动只跑命中的单项检查，不跑全量。artflow 的 `npm run check` 只在大范围改动确有需要时跑；交付本身不是全量检查理由。未明确要求不控制桌面或做 UI 实测
4. **进度写唯一位置**：artflow → `apps/artflow/docs/实施迭代台账.md`；assetvault → `apps/assetvault/docs/<主题>.md`，并在 `apps/assetvault/docs/README.md` 登记
5. **既有规范优先，不另起一套**：assetvault 功能定位先读 `apps/assetvault/docs/CODEMAP.md`（AI 首读，新增/移动文件必须同步）；artflow 架构决策先查 FDD/ADR，按台账规则登记
6. **不擅自提交**：commit / push / 发布前先问

## 路由

| 任务 | 先读 |
| --- | --- |
| assetvault 功能定位 / 新增移动文件 | `apps/assetvault/docs/CODEMAP.md` + `project-structure.md` |
| artflow 架构 / 设计决策 | `apps/artflow/docs/fdd/` + `adr/` + `实施迭代台账.md` |
| 新增或修改 UI | `docs/ui-design-rules.md` + `docs/shared-module-catalog.md` |
| assetvault 字号 / 动效 | `apps/assetvault/docs/ui-standardization.md` + `ui-motion-quality.md` |
| 找现成组件 / 避免重造 | `docs/shared-module-catalog.md` + `apps/assetvault/docs/CODEMAP.md` |
| 该跑什么验证、功能在哪 | `docs/development-rules.md` |
| 交付后写记录 | `docs/development-rules.md` §记录约定 |

## 功能地图（轻量索引）

| 功能 | 位置 |
| --- | --- |
| 资产库 / 筛选 / 发现 | `apps/assetvault/src/library/`（`discovery-view.js`、`filter-*`、`card-shell.js`） |
| 画板 / 画布联动 | `apps/assetvault/src/library/`（`board-*`、`canvas-store.js`） |
| 设置 / 团队 / 备份 | `apps/assetvault/src/library/`（`*settings.js`、`backup-panel.js`） |
| 无限画布主体 | `apps/artflow/App.tsx`、`components/MainCanvas.tsx` |
| 画布工具 / 面板 | `apps/artflow/components/`（`DrawingToolbar`、`LayerPanel`、`SelectionToolbar` 等） |
| 插件系统 | `apps/artflow/plugin-runtime/`、`builtin-plugins/`、`plugins/` |
| 桌面壳 / IPC | `apps/artflow/main/`、`preload.cjs`、`src-tauri/` |

## 开发版预览源

修改界面前，按项目级规范核对 `_local/desktop-dev/source-root.txt` 与桌面构建镜像。长期开发源为 `H:\AI-Tools\Arvimo` 的 `main`；需修正时运行 `Set-Arvimo-DevSource.cmd H:\AI-Tools\Arvimo`。仅用户明确要求运行态验收时启动开发快捷方式，不复制单个 `app.js` / `app.css` 做预览。
