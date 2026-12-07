# FDD-042：画布控件 / 音频 / 智能工具条 / PSD 向导图标收敛到 BpIcon

- 状态：verified
- 日期：2026-12-02
- 轮次：R51
- ADR：沿用 ADR-054（皮肤系统升级）的「图标可覆盖」契约；无新架构决策

## 1. 问题与目标

上一批（FDD-041）收尾时点名的四个本体组件仍共 17 个内联 SVG：`AudioCanvasPlayer`（5）、`WindowChrome`（4）、`SmartToolbar`（4）、`PsdImportModal`（4）。延续 FDD-038~041 口径，一个 FDD 收敛这四个组件；都是原生 24×24 网格，markup 可直接搬。

明确排除：`MainCanvas` 的 `<svg>` 是画布根元素 + ADR-049/051 注释里的文本，属业务绘制，不是图标，不替换；`BoardThumbnail` 同理。

## 2. 实现清单

- `plugin-runtime/icon-registry.ts`：新增 11 个内置键 —— `ui.win-minimize`、`ui.win-restore`、`ui.win-maximize`、`ui.pause`、`ui.play`、`ui.loop`、`ui.volume`、`ui.volume-off`、`ui.ai-rotate`、`ui.remove-bg`、`ui.magic-sparkle`。markup 与内联版逐字对应；pause/play 的实心图形把 `fill="currentColor" stroke="none"` 下沉进 path（外层 svg 默认 fill=none），remove-bg 的 `stroke-dasharray="2 2"` 保留在 path 上。
- `AudioCanvasPlayer.tsx`：音符复用 `element.audio`；暂停/播放、循环换新增键；音量图标原有一个随 `isMuted || volume === 0` 切换的条件 path，拆成 `ui.volume`/`ui.volume-off` 两键，调用处用三元表达式切换 BpIcon 的 `name`。
- `WindowChrome.tsx`：最小化/最大化/还原换新增键，窗口关闭复用 `ui.close`；各保留原 `strokeWidth=1.8`。
- `SmartToolbar.tsx`：AI 旋转、去背景换新增键；「获取提示词」与「自动合并」图形相同，共用 `ui.magic-sparkle`。
- `PsdImportModal.tsx`：关闭/图片/图层/右箭头分别复用 `ui.close`/`element.image`/`topbar.layers`/`ui.chevron-right`；前两个 `className="text-blue-400"` 传给 BpIcon 保留着色。
- 四个文件均补 `import { BpIcon } from './BpIcon'`。

## 3. 验证

- 2026-12-02：`npm run typecheck`（`tsc -p tsconfig.json`）exit 0。
- 四个文件内联 `<svg>` 计数 0；14 个静态 BpIcon 图标名对照内置表缺失 0；音量动态 `name` 的两个键已确认在表。
- 未做浏览器交互验收：等价图形替换，无布局 / 交互结构变更。

## 4. 未完成 / 后续入口

- 剩余的 `<svg>` 多为画布根元素、业务缩略图绘制或测试夹具，不属于图标，不应替换为 BpIcon；后续若还有零散图标组件，按同样口径成批处理。
