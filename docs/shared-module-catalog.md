# 公共模块索引

动手前先来这里查有没有现成实现。**两个 app 的组件不共用**（`packages/` 目前为空），先查本 app，再考虑跨 app 提升。

assetvault 更细的「功能 → 文件」索引见 `apps/assetvault/docs/CODEMAP.md`（94KB，AI 首读），本文只列可复用组件。

## assetvault（原生 JS，ESM）

位置：`apps/assetvault/src/library/`

| 模块 | 导出 | 用途 |
| --- | --- | --- |
| `ask-dialog.js` | `askText` / `askConfirm` / `askNotice` / `askChoice` | 应用内确认、输入、通知、选择弹窗；替代 `window.confirm` / `prompt` |
| `picker.js` | `enhanceSelect` / `enhanceSelects` / `watchSelects` | 自绘下拉，全站接管原生 `<select>`，弹窗内挂进 top layer |
| `tooltip.js` | `setupTooltips` | 深色浮层替代原生 `title` |
| `color-picker.js` | `setupColorPickers` | 应用内色板 + HEX 输入，保留原生 input 的 value / input / change 约定 |
| `media-player.js` | `setupMediaPlayers` | 自绘音视频播放条，同时只放一个 |
| `folder-picker.js` / `board-picker.js` | — | 文件夹 / 画板选择 |
| `card-shell.js` | — | 资产卡片外壳 |
| `error-message.js` | — | 统一错误文案 |

`src/library/` 还有大量 `filter-*`、`*-ui.js`、`*-settings.js` 领域模块，改对应功能前先 grep 同名前缀，别在页面里另起一套。

## artflow（React + TypeScript）

位置：`apps/artflow/components/`

| 组件 | 用途 |
| --- | --- |
| `AskDialog.tsx` | `askConfirm` / `askPrompt` / `AskDialogHost`，应用内弹窗；新增弹窗前先看它 |
| `ContextMenu.tsx` | 右键菜单 |
| `BpIcon.tsx` | 图标统一入口（基于 lucide-react） |
| `HoverReveal.tsx` | 悬浮显隐容器 |
| `CanvasOverlays.tsx` / `SelectionToolbar.tsx` / `SmartToolbar.tsx` | 画布叠层与工具栏 |
| `PsdImportModal.tsx` / `ExtensionImportPanel.tsx` | 已有模态框范例 |

其他按领域找：`LayerPanel`、`BoardPanel`、`CanvasFinderPanel`、`ImportJobsPanel`、`ErrorOverlay` 等。新增面板前先确认不是已有面板加个参数就能解决。

## 跨 app

- `packages/` 目前为空。同一能力两个 app 各有一套时（例如弹窗），**不要默认合并**——技术栈不同（原生 JS vs React），合并成本可能高于收益
- 真要提升，先在 `docs/` 写一份取舍记录，再动目录结构
