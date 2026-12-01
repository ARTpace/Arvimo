# ADR-063 嵌入模式下的性能 HUD 开关

- 状态：已实施
- 日期：2026-11-23
- 相关：ADR-060、ADR-061、ADR-062（本轮性能优化）

## 背景

性能 HUD 是 `builtin.perf-monitor` 插件的 canvas_widget，关掉之后唯一的重开入口是
命令面板里的「切换性能监测 HUD」（快捷键 Alt+P）。但在资产库的嵌入模式下：

- 画布跑在 iframe 里，命令面板平时不会打开；
- 用户的鼠标/焦点通常在外层资产库界面，画布那条快捷键根本收不到 keydown。

结果就是"HUD 一旦关掉就再也打不开"，被当成"性能查看插件坏了"。

## 决定

1. 画布侧：`EmbedHostCallbacks` 增加 `toggleHud`，命令通道新增 `toggle-hud`，
   App 里实现为 `pluginKernel.emit('perf-hud:toggle')` —— 复用插件自己的开关话题，
   可见性持久化、悬浮窗渲染逻辑都不搬到宿主；
2. 宿主侧：`artflow-embed.js` 在 window 上捕获 Alt+P（`capture: true`，排除 ctrl/meta），
   直接 `postMessage` 一条 `{type:'assetvault:command', command:'toggle-hud'}`；
   destroy 时解绑，避免切库后残留监听；
3. 画布内部的 Alt+P 保持原样：iframe 有焦点时由插件快捷键处理，两条路最终都落到同一个话题。

## 复验

- `apps/assetvault`：`node --test test/library-canvas-tier-src.test.js`（embed 脚本静态检查仍过）。
- 手工：在资产库画布页按 Alt+P，HUD 应出现/消失；再按一次恢复。
