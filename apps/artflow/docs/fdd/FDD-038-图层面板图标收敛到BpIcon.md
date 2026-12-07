# FDD-038：图层面板图标收敛到 BpIcon

- 状态：verified
- 日期：2026-12-02
- 轮次：R46
- ADR：沿用 ADR-054（皮肤系统升级）的「图标可覆盖」契约；本轮无新架构决策

## 1. 问题与目标

`LayerPanel.tsx` 的 `getElementIcon` 内联 27 个素材类型 SVG，另有 7 个行内控件 SVG（锁 / 显隐 / 关闭 / 归档 / 删除）。这些图形不经过 `BpIcon` 的「皮肤覆盖 > 插件注册 > 内置表」解析链，皮肤改不了它们，违反 `docs/ui-design-rules.md` 的图标体系统一约定。

目标：只收敛这一个文件，不扩展到其他组件。

## 2. 实现清单

- `plugin-runtime/icon-registry.ts`：`BUILTIN_ICONS` 新增 `element.*` 12 键（image / video / audio / markdown / code / bookmark / font / model3d / file / group / frame / path）与 `ui.*` 7 键（lock / lock-open / eye-off / eye / close / archive / trash）。SVG inner markup 与原内联版本逐字对应；`element.frame` 把 `stroke-dasharray="2 4"` 下沉到 `<rect>`，保住虚线观感。
- `components/LayerPanel.tsx`：`getElementIcon` 改为「type → 图标名」映射 + `<BpIcon name={name} size={16} />`；`text` / `shape` / `arrow` / `line` / default 复用已有 `tool.*` 键，不重复定义。7 处行内控件同步替换（`ui.close` 保留 `strokeWidth={2.5}`，`ui.archive` 保留 `className="flex-shrink-0"`）；删除失效的 `iconProps`。

## 3. 验证

- 2026-12-02：`npm run typecheck`（`tsc -p tsconfig.json`）exit 0。
- 图标键覆盖自检：LayerPanel 引用 24 个图标名，内置表缺失 0 个。
- 文件内联 `<svg>` 计数：27 → 0。
- 未做浏览器交互验收：本轮为等价图形替换，无布局 / 交互结构变更，按 `docs/ui-design-rules.md` 的验收边界可免。

## 4. 未完成 / 后续入口

- `ElementToolbar` 14 处与 `SelectionToolbar` 11 处**已由 R48 / FDD-039 收敛**，本轮不再列为欠账。
- 其余组件仍有手写 SVG，按组件成批收敛；`BoardThumbnail` 的业务缩略图 SVG 属于内容绘制而非图标，不应替换为 `BpIcon`。
