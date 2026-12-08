# UI 设计规范

入口见根目录 `AGENTS.md`。组件清单见 `shared-module-catalog.md`。

交互契约、术语、平板设计取向和验收授权边界遵守 [Arvimo 项目级开发规范](development-rules.md)；本文补充控件与样式细节。

本文只做**跨 app 的最小约定**。assetvault 的具体数值与动效配方以既有规范为准，冲突时以它们为准：

- `apps/assetvault/docs/ui-standardization.md`：字号、字体、面板阅读与验收
- `apps/assetvault/docs/ui-motion-quality.md`：动效 Token、时长 / 缓动尺度、落地顺序
- `apps/assetvault/docs/ui-native-controls.md`：系统控件替换现状

## 视觉基线

两个 app 都是深色工具风格。新增 UI 沿用同一套观感，不要把系统浅色控件带回来。assetvault 已换成自绘的控件清单见 `ui-native-controls.md`，不要重新发明。

## 动手流程

1. 查 `shared-module-catalog.md`，确认没有现成组件
2. 查本 app 已有的同类面板 / 弹窗，优先配置或小幅扩展
3. 确实要新增，先对齐现有组件的尺寸、配色变量和交互语义

## 控件约定

| 需求 | 做法 |
| --- | --- |
| 下拉 | assetvault 用 `picker.js` 的 `watchSelects()`；artflow 走现有 Select 组件，不引入原生 `<select>` |
| 确认 / 输入弹窗 | assetvault `ask-dialog.js`；artflow `AskDialog.tsx` |
| 提示气泡 | assetvault `tooltip.js`；不要留原生 `title` |
| 取色 | assetvault `color-picker.js` |
| 音视频播放 | assetvault `media-player.js` |
| 右键菜单 | assetvault 已全局拦掉原生菜单；artflow 用 `ContextMenu.tsx` |

## 图标

- artflow 统一走 `BpIcon.tsx` / lucide-react，不在页面里手写 SVG
- assetvault 沿用页面内既有 `ICONS` 常量的 Lucide SVG 写法（stroke=currentColor、viewBox 24），新图标并入常量而不是单独定义
- 图标按钮必须带 `aria-label` 或 `title`

## 弹窗语义

新增模态框至少要做到：

- Esc 与点遮罩可关闭
- 关闭后焦点归还触发按钮
- 确认/取消的文案与已有弹窗一致
- artflow 可参考 `AskDialog.tsx`；assetvault 可参考 `ask-dialog.js`

## 布局与尺寸

- 同一组「编辑 / 预览」等状态切换，两态高度必须一致，切换不跳动
- 展开类图标按钮放在文本框内右下角时用相对定位包裹，绝对定位不占布局
- 字号、圆角、动效时长与缓动不要自行定义，按各 app 既有规范取值（assetvault 见 `ui-standardization.md` / `ui-motion-quality.md`）；若做字号缩放，按钮、图标、下拉、固定版式文本块整块跳过并锁行高

## 验收边界

- 结构性交互改动按风险选择定向检查；仅用户明确要求时打开窗口或做 UI 实测，未执行的运行态验收如实列出
- 纯样式微调（间距、字号、配色、按钮位置）不跑浏览器验证，改完直接交付
