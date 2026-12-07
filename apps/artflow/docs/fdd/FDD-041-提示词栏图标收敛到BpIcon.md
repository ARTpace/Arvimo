# FDD-041：提示词栏图标收敛到 BpIcon

- 状态：verified
- 日期：2026-12-02
- 轮次：R50
- ADR：沿用 ADR-054（皮肤系统升级）的「图标可覆盖」契约；无新架构决策

## 1. 问题与目标

`builtin-plugins/ai-providers/` 里 `PromptBar.tsx` 13 个、`QuickPrompts.tsx` 2 个内联 SVG 不经 BpIcon 解析链。延续 FDD-038~040 口径，只收敛这一个插件组。这批 SVG 本就是 24×24 网格，markup 可直接搬进图标表，无需像上一批那样重画。

## 2. 实现清单

- `plugin-runtime/icon-registry.ts`：新增 7 个内置键 —— `ui.ratio-wide/tall/landscape/portrait`（四个宽高比框）、`ui.bookmark`、`ui.spinner`、`ui.prompt-idea`，markup 与原内联版逐字对应（spinner 的两段 opacity 与描边属性下沉进 inner markup，`animate-spin` 留给调用处）。
- `PromptBar.tsx`：1:1 复用 `tool.rectangle`、图片复用 `element.image`、视频两处复用 `element.video`、生成箭头复用 `tool.arrow`；四个宽高比框中新定义 4 个、16:9 与 9:16 各出现两次共用一键；书签、spinner 各一；补 `BpIcon` import。13 处内联 SVG 全部替换。
- `QuickPrompts.tsx`：灯泡 → `ui.prompt-idea`、删除 → `ui.close`（原 strokeWidth=2.5 保留），补 `BpIcon` import。2 处全部替换。

## 3. 验证

- 2026-12-02：`npm run typecheck`（`tsc -p tsconfig.json`）exit 0。
- 两个文件内联 `<svg>` 计数 0；引用到的 12 个 BpIcon 图标名对照内置表缺失 0。
- 未做浏览器交互验收：等价图形替换，无布局 / 交互结构变更。

## 4. 未完成 / 后续入口

- 全项目仍余约 24 个内联 SVG，主要在 `MainCanvas`（7）、`AudioCanvasPlayer`（5）、`WindowChrome`（4）、`SmartToolbar`（4）、`PsdImportModal`（4）等；继续按组件成批收敛。
- `BoardThumbnail`、各 `scripts/check-*.cjs` 里的 SVG 属业务绘制 / 测试夹具，不属于图标，不替换为 BpIcon。
