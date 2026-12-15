# 文档索引

文档中的源码路径默认相对于项目根目录。新文档放在这里，除连续发布说明外不额外增加分类目录。

## 开发与维护

- [Arvimo 项目级开发规范](../../../docs/development-rules.md) — 跨 app 长期规则唯一正文，设计偏好与工程门禁分开；2026-12-08 整理，纯文档交付，不代表运行态验收。

- [工作区统一与恢复点](workspace-unification.md)

- [项目目录与清理清单](project-structure.md)
- [构建缓存占用与清理命令](build-cleanup.md)
- [用户数据目录与历史数据迁移](user-data-storage.md)
- [画布本地引用入库修复与孤儿清理](canvas-reference-cleanup.md)
- [代码地图：改动前先读](CODEMAP.md)
- [画布卡片 UI 规范](card-ui-spec.md)
- [资产库开发文档：契约、阶段与后续路线](asset-library-development.md)
- [发现与资产库：搜索、筛选、排序入口](search-refinements.md)
- [画板体系与智能收集画板开发文档](board-development.md)
- [AI 找资产：自然语言 → 画板（含拼图视觉筛选）](ai-asset-hunt.md)
- [第三方代码与许可证声明](THIRD_PARTY.md)
- [完整变更记录](CHANGELOG.md)
- [桌面窗口控件](desktop-window-controls.md)
- [发布流程](releases.md) / [逐版发布说明](release-notes/)

## 功能与接入

- [平台清单](platforms.md)
- [工具内扫码登录（小红书）](qr-login.md)
- [小红书个人内容与笔记预览](xhs-personal-content.md)
- [DCC 导入](dcc-import.md)
- [本地材质归组](local-material-groups.md)
- [批选移动磁盘文件](batch-file-move.md)
- [预览正文参考链接](description-reference-links.md)
- [统一图片预览](image-preview.md)
- [ArtStation Marmoset 搜索](artstation-marmoset-search.md)
- [小猫助手](mascot-assistant.md)
- [AI 场景助手方案](ai-scene-assistant.md)
- [AI 桥接：MCP 素材与画布工具及 CLI](ai-bridge.md) — 含本机连接配置、实时画布操作、预览导出、AI 任务和能力边界。
- [设置侧栏：MCP 与局域网分享直达入口](settings-service-sidebar.md) — 「功能」分类内与 AI 同级的一点直达入口。

## 性能与界面

- [顶部结果工具栏：现状盘点与离线对照](result-toolbar-audit.md)

- [资产库与画布性能、交互优化开发方案](library-canvas-performance-plan.md)
- [画布性能与加载体感优化方案（2026-12-07 实测）](canvas-perf-ux-plan.md)
- [资产加载优化](loading-optimization.md)
- [系统资源优化](resource-optimization.md)
- [交互流畅度](interaction-smoothness.md)
- [UI 字体与面板规范](ui-standardization.md)
- [右键菜单与批量操作规范](context-menus.md)
- [界面质感与动效规范](ui-motion-quality.md)

## 历史设计记录

以下保留原有设计背景，当前功能与启动方式以根目录 README 和实际代码为准。

- [模型库初版](mcp-model-library.md)
- [模型库范围](mcp-model-library-scope.md)
- [模型库第二版](mcp-model-library-v2.md)
- [下载管理设计](mcp-download-manager.md)

- [结果工具栏](result-toolbar.md)

- 画布拖入分批提交与追加：见 [画布性能与交互计划](canvas-perf-ux-plan.md) 的 2026-12-08 记录，及 Artflow FDD-046 / ADR-068。
