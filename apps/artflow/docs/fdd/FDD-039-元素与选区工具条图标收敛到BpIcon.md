# FDD-039：元素 / 选区工具条图标收敛到 BpIcon

- 状态：verified
- 日期：2026-12-02
- 轮次：R48
- ADR：沿用 ADR-054（皮肤系统升级）的「图标可覆盖」契约；无新架构决策

## 1. 问题与目标

`ElementToolbar.tsx`（14 处）与 `SelectionToolbar.tsx`（11 处）共 25 个内联 SVG，加上一个按 `path` 字符串绘制的 `mediaIcon`，都不经过 BpIcon 解析链。延续 FDD-038 的口径，只收敛这两个工具条。

## 2. 实现清单

- `plugin-runtime/icon-registry.ts`：新增 18 个内置键 —— `ui.copy`、`ui.ungroup`、`ui.rasterize`、`ui.download`、`ui.download-line`、`ui.crop`、`ui.border-radius`、`ui.dash-solid/long/short`、`ui.contrast`、`ui.masonry`、`ui.align-left/center/right/top/middle/bottom`。markup 与原内联 SVG 逐字对应。
- `ElementToolbar.tsx`：`mediaIcon` 从接收 `path` 改为接收图标名，内部渲染 `<BpIcon size={16} strokeWidth={1.7} />`，5 个调用点改为图标名；其余 13 处内联 SVG 全部替换。`mergeGroup` 与 SelectionToolbar 的 `rasterize` 图形相同，共用 `ui.rasterize`，不重复定义。
- `SelectionToolbar.tsx`：11 处内联 SVG 全部替换；`borderRadius` 四角图形与 LayerPanel 的 `ui.archive` 相同，直接复用。

## 3. 验证

- 2026-12-02：`npm run typecheck`（`tsc -p tsconfig.json`）exit 0。
- 两个文件内联 `<svg>` 计数均为 0；BpIcon 图标名对照内置表缺失 0 个。
- 未做浏览器交互验收：等价图形替换，无布局 / 交互结构变更。

## 4. 未完成 / 后续入口

- 全项目仍有 51 个内联 SVG，分散在 24 个文件（`MainCanvas` 7、`AudioCanvasPlayer` 5、`WindowChrome` 4、`SmartToolbar` 4、`PsdImportModal` 4 等）；单文件 1～2 个的不值得单独开工，建议按组件成批收敛。
- `BoardThumbnail` 的 2 个 SVG 是业务缩略图绘制，不属于图标，不应替换为 BpIcon。
