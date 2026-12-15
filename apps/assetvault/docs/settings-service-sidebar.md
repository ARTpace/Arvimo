# 设置侧栏：MCP 与局域网分享直达入口

## 目标

MCP 与局域网分享在设置界面自身的侧栏中各占一个可见入口，打开设置后一次点击直接落到对应原面板；不再进入应用主侧栏，也不新增二级菜单或独立弹窗。

## 实现

- `src/library/settings-panel.js` 在「功能」分类内按 `画布 / AI / MCP / 局域网分享 / 插件` 的顺序增加 `MCP` 与 `局域网分享` 两个页面组，分别对应左栏独立一行；两行都加入 `categories` 渲染清单与 `categoryOf` 映射，避免最终打包后被 `if (!category) continue` 跳过。
- `MCP` 页沿用画布插件的 `builtin.headless.mcp` section；选中页面时仍通过原有 `arvimo:settings-select` 事件挂载，保留已有「复制给 AI」能力。
- `局域网分享` 页直接复用 `lan-sharing.js` 的 `sharing.card`，选中页面时调用原有只读 `sharing.load()`；分享仍由面板内开关控制，打开入口不会启动服务。
- `src/library/app.js` 只扩展 `openSettings(id)` 以接收设置面板事件，不再保留主侧栏按钮或独立 dialog 接线。
- LAN 访客可见性仍由 `createSettingsPanel` 与 `openSettings()` 的既有保护控制。

## 验证

- `node --test apps/assetvault/test/library-sidebar-mcp-sharing.test.js`
- `node --check apps/assetvault/src/library/settings-panel.js`
- `node --check apps/assetvault/src/library/app.js`
- `npm --prefix apps/artflow run typecheck`
- `git diff --check`
- `SFX_SKIP_ARTFLOW_SYNC=1 npm --prefix apps/assetvault run build:library`（标准构建同步本机桌面开发镜像，构建脚本逐文件校验 26 个产物）

以上检查均通过。未做桌面运行态实测；MCP section 仍由画布插件提供，画布挂载后的运行时行为沿用现有实现。
