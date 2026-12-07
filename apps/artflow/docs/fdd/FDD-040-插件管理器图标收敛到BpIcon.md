# FDD-040：插件管理器图标收敛到 BpIcon

- 状态：verified
- 日期：2026-12-02
- 轮次：R49
- ADR：沿用 ADR-054（皮肤系统升级）的「图标可覆盖」契约；无新架构决策

## 1. 问题与目标

`builtin-plugins/ui-plugin-manager/` 组件组仍有 12 个内联 SVG：`index.tsx` 9（搜索、高级开关、安装、展开箭头、包安装、开发指南、重置×2、文件夹）、`compact-row.tsx` 1（info）、`details-dialog.tsx` 1（关闭）、`dev-guide.tsx` 1（关闭）。延续 FDD-038/039 口径，只收敛这一个组件组；这批 SVG 是 16×16 / 20×20 自绘 path，与规范图标表的 24×24 网格不同，正好借收敛统一为标准绘制。

## 2. 实现清单

- `plugin-runtime/icon-registry.ts`：新增 6 个内置键 —— `ui.sliders`、`ui.chevron-down`、`ui.package`、`ui.book-open`、`ui.refresh`、`ui.info`。按 24×24 网格重画，不照搬原小网格 path（strokeWidth 由调用处按原视感传入 1.5~1.8）。
- `index.tsx`：搜索复用 `topbar.search`、安装复用 `ui.download`、文件夹复用 `ui.folder`；其余 6 类换新增键（重置两处共用 `ui.refresh`）；补 `BpIcon` import。9 处内联 SVG 全部替换。
- `compact-row.tsx`：info → `ui.info`（该文件此前已引入 BpIcon）。
- `details-dialog.tsx`、`dev-guide.tsx`：关闭 → `ui.close`，各补 BpIcon import；两处关闭语义相同，共用一键。

## 3. 验证

- 2026-12-02：`npm run typecheck`（`tsc -p tsconfig.json`）exit 0。
- 4 个文件内联 `<svg>` 计数 0；引用到的 11 个 BpIcon 图标名对照内置表缺失 0。
- 未做浏览器交互验收：等价图形替换，无布局 / 交互结构变更。

## 4. 未完成 / 后续入口

- 全项目仍余约 39 个内联 SVG，主要在 `PromptBar`（13）、`MainCanvas`（7）、`AudioCanvasPlayer`（5）、`WindowChrome`（4）、`SmartToolbar`（4）等；继续按组件成批收敛。
- `BoardThumbnail`、`assetPreviewWorker`、各 `scripts/check-*.cjs` 里的 SVG 属业务绘制 / 测试夹具，不属于图标，不替换为 BpIcon。
