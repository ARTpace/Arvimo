# 系统控件盘点（2026-11-21）

目标：把仍由 WebView2 / Windows 绘制、和工坊深色界面明显不搭的界面，换成应用内自绘。

## 已换成工具样式

| 系统控件 | 出现位置 | 现在 |
| --- | --- | --- |
| 原生 `<select>` 展开的系统浅色菜单 | `index.html` 里 28 个静态 select（设置弹窗、AI 接入、团队、依赖准备等），以及运行时模板生成的下拉 | `picker.js` 的 `watchSelects()` 全站接管；弹窗里的菜单挂进 `<dialog>` 并加 `popover` 进 top layer，不会被模态框压住或裁掉 |
| `window.confirm` 系统确认框 | Epic EULA（`platform-settings.js`）、本地库体检删除磁盘目录（`local-health.js`） | 改用 `ask-dialog.js` 的 `askConfirm()`；体检的 `confirmFn` 由 `app.js` 注入 |
| `<input type="color">` 的 Windows 取色对话框 | 外观自定义底色、筛选面板「添加自定义色」、Polyfork 材质颜色 | `color-picker.js` 接管点击，弹出应用内色板 + HEX 输入，保留原 input 的 `value` / `input` / `change` 约定 |
| 原生 `title` 提示框（系统浅底、延迟长） | 全站带 `title` 的图标按钮、字段说明 | `tooltip.js` 接管：换成深色浮层，离开后把 `title` 还回去；`data-tip` 旧组件不重复接管 |
| 原生 `<audio controls>` / `<video controls>` 播放条 | 音频卡片、文件预览音视频、本地画廊视频 | `media-player.js` 去掉 `controls`，套自绘播放条（播放 / 进度 / 时间 / 音量 / 全屏），同一时间只放一个 |
| 数字输入的白色上下箭头、搜索框的系统清空叉 | 设置与筛选里的 number / search 输入 | `app.css` 统一隐藏，改由各页面自己的按钮控制 |

## 仍是系统 / 浏览器绘制（有意保留）

- **文件选择器**：`input[type=file]` 共 3 处（备份迁移、HDR 环境图、反馈截图），都是隐藏 input + 应用按钮触发。点开后的 Windows 文件对话框属于操作系统，网页无法换皮；按钮本身已是工具样式。
- **输入法候选窗、文本光标、拖拽影子**：操作系统层，网页不可定制。
- **复选框与普通 `input[type=range]`**：仍由浏览器绘制，但已通过 `accent-color` 跟随主题色；滑块的轨道/滑块只在媒体播放条里做了完全自绘。
- **窗口边框**：Tauri `decorations:false`，标题栏与最小化/关闭本来就是应用自绘，不是系统窗口。
- **右键菜单**：`card-context-menu.js` 已经全局拦掉 WebView2 原生菜单（输入框与选中文本除外），不是系统样式。

## 代码位置

- `src/library/picker.js`：自绘下拉与全站监听
- `src/library/color-picker.js`：应用内取色
- `src/library/tooltip.js`：应用内 title 提示
- `src/library/media-player.js`：媒体播放条
- `src/library/ask-dialog.js`：应用内确认 / 输入 / 选择
- `src/library/app.css`：`.picker-menu[popover]`、`.av-color-pop`、`.av-tip`、`.av-media*`、隐藏系统 spinner / search 叉
