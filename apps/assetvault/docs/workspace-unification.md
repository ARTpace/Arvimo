# 工作区统一到 main（2026-12-08）

主工作区 `H:\AI-Tools\Arvimo` 合并开发工作区 `ARTpace/arvimo-media-mcp`，保留开发工作树，不推送、不启动应用、不修改生产数据。

## 恢复点

- 原始 main：`0c79a19de6d3fb3883efa24e77dead08e1dd0417`，分支 `backup/main-pre-unify-2026-12-08`。
- 原始开发：`e8f5c9f1a1dc9d45bad2ae67730e4d3dba8ab317`，分支 `backup/dev-pre-unify-2026-12-08`。
- main WIP：`42a36cfb17124bf5b35d1d7e1d68c7b078ae68d0`，分支 `backup/main-wip-2026-12-08`，包含原有 62 项改动。
- 开发 WIP：`fe94c914a187af64b39554f7c9e07e6f7e28aeba`，分支 `backup/dev-wip-2026-12-08`，包含原有 49 项改动。
- 外部目录：`H:\AI-Tools\_backups\Arvimo\2026-12-08-main-unify`，原始两个 HEAD bundle 与 `final-wip.bundle` 均通过 `git bundle verify` / `list-heads`；最终 bundle 含完整历史及六个引用。另存 porcelain、diff stat、未跟踪文件清单。

## 合并裁决

逐片段合并 12 个冲突文件，未整文件盲选。Reader、Markdown、Audio 保留 main 的紧凑布局、中文文案和交互，补入开发分支 `bp-canvas-card` / `bp-card-header` 标识，兼容统一视觉及卡片事件边界。发现页只保留一份摘要函数，兼容小红书续载重试；媒体 MCP 工具、测试和文档与 main 机器令牌轮换并存；材质归组复用开发分支批量操作接口，保持已有归组能力；启动脚本合并源码根目录和安全重启监听。

已逐项检查原任务 20 个重叠文件；两边相同的账号入口设置、构建同步与变更说明直接保持。自动合并保留 AI 找资产、默认增强搜索及 AI 拆解、选中态滚轮边界、小卡回差、双击对焦、3D 等待尺寸、画板横条和既有平板样式。main 原有全部已跟踪文件仍存在，未删除独立功能文件。

## 验证

- `git diff --cached --check`、受影响 AssetVault JS/MJS `node --check`、Artflow `npm run typecheck` 通过。
- 8 个相关 AssetVault 测试文件 56/56；图像详情设置、预热和画布档位 4 个文件 24/24。
- Artflow `check-card-event-boundary.cjs`、`check-image-lod-gate.cjs`、`check-image-source-cache.cjs`、`check-image-warm-cache.cjs` 通过。
- Artflow `npm run build`、AssetVault `npm run build:library` 通过；仅 Vite 大 chunk 提示。
- 构建脚本逐文件哈希校验桌面镜像 26 个文件；Artflow manifest 的 33 个文件在原始 dist、library/artflow、桌面 src/artflow 三处 SHA256 一致。
- 冲突标记、顶层 JS 函数重名检查通过。未做浏览器、桌面操作或运行时功能验收；未执行 Rust 编译。

所有上述验证完成后将 `_local/desktop-dev/source-root.txt` 从 `C:\Users\zhengyuliang\orca\workspaces\Arvimo\arvimo-media-mcp` 改为 `H:\AI-Tools\Arvimo`。未改忽略的用户数据，开发工作区保持 WIP 提交且工作树干净。
