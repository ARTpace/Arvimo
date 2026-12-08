# 开发规则细则

入口见根目录 [AGENTS.md](../AGENTS.md)。本文是 **Arvimo 项目级开发规范的唯一正文**，适用于 AssetVault 与 Artflow；专项实现继续查各 app 文档，不复制另一套规则。以下“必须 / 不得”为工程门禁，“偏好”为设计取向；规则描述目标契约，不代表当前功能已经完成运行态验收。

## 工作区与产物（必须检查）

- 长期开发唯一真相为 `H:\AI-Tools\Arvimo` 的 `main`。动手前检查工作目录、`git branch --show-current` 与 `git status --short`；保留全部既有 tracked / untracked 改动，不为本任务清理他人工作。
- 不并行维护长期开发双线；历史工作树只作恢复或参考。需要合并时，先在工程外备份双方 HEAD、tracked 工作区差异及 untracked 文件实体，记录清单并核验可恢复性；备份分支本身不包含未提交文件。没有授权不得为备份擅自 commit。
- **修改界面前**读取主工作区 `_local/desktop-dev/source-root.txt`，确认解析后的绝对路径为主工作区；同时核对现有桌面构建镜像与源产物，排除“改的是源码，看的是旧包”。不一致时先记录并修正来源；通过 `Set-Arvimo-DevSource.cmd H:\AI-Tools\Arvimo` 设置，不手工复制单个 JS / CSS 冒充同步，也不因此启动应用。
- 产物路径以 [构建脚本](../apps/assetvault/scripts/build-library.mjs) 为准：AssetVault `dist/library/` → `sketchfab-exporter-tauri/src/`；Artflow `apps/artflow/dist/` 按 Vite manifest → `apps/assetvault/sketchfab-exporter-tauri/src/artflow/`。开发服务直接读取 Artflow dist，不要求已停用的 `dist/library/artflow/` 副本。
- 涉及构建交付时，检查实际目标产物、manifest 引用及逐文件哈希一致性，不以构建 exit 0 代替镜像检查；无关文档改动不构建。恢复背景见 [工作区统一记录](../apps/assetvault/docs/workspace-unification.md)。

## 术语（必须统一）

| 中文 | 唯一含义 |
| --- | --- |
| 画布 | Artflow 工作区 |
| 画板 | Artflow board |
| 合集 | 资产库 collection |

新界面、文案和开发记录遵守此表。资产库历史文档及其 `board-*` 等兼容标识可能仍将 collection 叫“画板”，按所属领域映射为合集；Artflow board 仍为画板。不为统一文案顺带迁移 API、数据字段或历史记录。

## 设计偏好（方案选择依据）

- 减少常驻按钮，优先合并进现有入口；简洁以减少操作成本为准，不能靠隐藏常用操作实现。
- 平板优先图形化图标、减少冗长文字，保持点击区域充足、图标与内容对齐；选中与按压反馈清晰。尺寸与样式复用既有 token / 组件，不另造数值体系。
- 媒体和 3D 内容优先展示，避免工具条、装饰和元信息过度遮挡。

## 交互与视觉契约（改动相关范围时必须检查）

### 直接操作

- 开发前列出主要操作最短路径，交付时核对点击次数。常用操作一次可达，不先经过“⋯ / 展开 / 管理”；低频辅助操作才进“⋯”。
- 点击当前名称、缩略图或内容打开候选，点击候选立即生效；选择与编辑不得共用冲突点击目标，编辑提供独立入口。
- 普通切换、预览和选择不增加无必要确认；仅破坏性操作、真实数据安全风险或必要提交保留确认。

### 画布事件矩阵

| 输入 / 命中 | 行为与检查点 |
| --- | --- |
| 点击卡片 | 先选择；首次按下的同一手势超过既有拖动阈值即可直接拖动，不要求先点击再按下 |
| 普通滚轮：已选中卡片的真实可滚动内容区 | 滚动内容；归属由命中区域决定，不由剩余滚动空间决定 |
| 普通滚轮：未选中卡片、已选中卡片非滚动区或空白 | 缩放画布视角 |
| 内容滚动到顶 / 底 | 夹紧在内容边界，不转交相机缩放 |
| 嵌套滚动区 | 最深命中的真实滚动区消费；透明选择层不得吞掉其命中 |
| Ctrl + 滚轮、双指捏合 | 始终缩放画布视角，不变为卡片内容滚动 |

事件实现复用共享边界，不在各卡片分别判断。现有裁决见 [FDD-044](../apps/artflow/docs/fdd/FDD-044-滚动内容区域固定归属.md) 与 [ADR-066](../apps/artflow/docs/adr/ADR-066-滚动归属与剩余空间分离.md)。

### 双击聚焦与导入

- 图片、视频、音频、3D、漫画、文件及同类节点双击瞬时聚焦，二次双击恢复聚焦前视口；复用统一聚焦状态，防止各类型行为漂移。
- 正文编辑区、控件、尺寸手柄、原生视频 / 音频和 3D iframe 内部交互保留原行为，不被画布双击劫持。
- 普通文件拖入画布自动入库并按类型生成卡片，不弹导入对话框；普通资产库导入保留既有行为。不要将画布专属分支扩散到普通资产库入口。

### 卡片和数量文案

- 同类卡片复用公共外壳、标题栏、按钮尺寸与元信息结构；类型只用低饱和 accent 区分，不为每种类型另做一套布局。
- 数量文案明确区分“匹配数”“总数”“本页已绘制卡片数”；不得将分页、虚拟化或局部渲染数量写成资产总数。

### 搜索与找资产

- 主搜索默认整合 AI 语义增强或查询拆解，复用现有管线，不新增第二个重复开关。
- “找资产”允许搜索框为空时直接打开；有值时自动带入。高级参数按需展开，首屏优先需求、来源、类型、数量和主操作，常用操作仍须直接可达。

## 复用顺序（强制）

按顺序试，前一步能满足就不要往后走：

1. **直接复用**：本 app 的公共组件（见 `shared-module-catalog.md`）
2. **配置**：现有组件加参数 / 传不同 props
3. **小幅扩展**：在现有组件上加可选分支，不改调用方的默认行为
4. **才新增**：确实没有对应能力。新增前确认不是别的 app 已有、只是没登记；跨 app 复用要考虑提升到 `packages/`

反例：页面内重写一个确认弹窗，而 `ask-dialog.js`（assetvault）/ `AskDialog.tsx`（artflow）已经提供同样的能力。

## 验证分层

小改动只跑命中的那一项。**不要**因为"稳妥"就跑全量：artflow 的 `npm run check` 串了 30+ 项，assetvault 的 `npm test` 会连 upstream 测试一起跑。

| 场景 | assetvault | artflow |
| --- | --- | --- |
| 小代码改动（默认） | 相关 JS / MJS `node --check` + 直接受影响的单个测试；`test:core` 仅在影响其覆盖范围时运行 | `npm --prefix apps/artflow run typecheck` + 命中的单项测试 / `check:<专项>` |
| UI / 动画相关 | `npm --prefix apps/assetvault run audit:motion` | `check:skin-css`、`check:theme-studio` 等命中项 |
| 资产库读写 | `npm --prefix apps/assetvault run test:library` | — |
| 大范围改动 | 按影响范围运行 `npm --prefix apps/assetvault run selfcheck` | 按影响范围运行 `npm --prefix apps/artflow run check` |
| 纯文档 / 纯样式微调 | 文档检查 / diff 自查，不机械跑类型、测试或构建 | 同左 |
| 运行态交互验收 | 仅用户明确要求时操作桌面或做 UI 实测；未要求时记录未验证 | 同左 |

说明：assetvault 的 `pretest` 会先执行 `npm run patches`，只想跑单测时用 `test:core` 避开完整 `test`。

按最小风险闭环选择语法、类型、定向测试、必要构建、`git diff --check` 和必要产物镜像检查；检查每项只跑一次，后续修改使证据失效或出现具体失败时才重跑。不写临时断言探针、不跑无头浏览器替代验收；无关历史失败仅记录。静态检查和构建成功不得表述为运行态功能、平板手感或视觉效果已验证。

## 既有规范资产（先读，别重造）

两个 app 在本文之前就有自己的治理体系，本文是跨 app 的最小公约数，不替代它们。

| app | 入口 | 作用 |
| --- | --- | --- |
| assetvault | `apps/assetvault/docs/README.md` | 文档索引，新文档在这里登记 |
| assetvault | `apps/assetvault/docs/CODEMAP.md` | 功能 → 文件索引，AI 首读；新增 / 移动文件必须同步 |
| assetvault | `apps/assetvault/docs/project-structure.md` | 目录放置规则与清理边界 |
| assetvault | `apps/assetvault/docs/ui-standardization.md`、`ui-motion-quality.md` | 字号 / 面板阅读规范、动效 Token 与配方 |
| assetvault | `apps/assetvault/docs/asset-library-development.md` | 设计决策、冻结契约、阶段路线；改 schema / API / 差量协议前先读 |
| artflow | `apps/artflow/docs/实施迭代台账.md` | 轮次状态与唯一进度位置，顶部有硬规则 |
| artflow | `apps/artflow/docs/fdd/`、`apps/artflow/docs/adr/` | 需求定义与架构决策；改动已有范围前先查，不硬编码易过期的篇数 |

## 记录约定

- **artflow**：动手前建 FDD / ADR 与范围；完成后在 `实施迭代台账.md`、FDD、ADR、主方案登记实现内容、验证命令、证据与未完成项。已标 `verified` 的范围不得以"未实现"重复开发；要变更就新建 FDD / ADR 并注明 supersede
- **assetvault**：`apps/assetvault/docs/<主题>.md`（现有如 `ui-native-controls.md`、`xhs-classify.md`），新增文档在 `apps/assetvault/docs/README.md` 登记；新增 / 移动源码文件同步 `CODEMAP.md`
- 记录内容：改了什么、验证命令与结果、未完成项。不写流水账
- 纯跨 app 规则整理直接维护本文及既有入口、台账，不为没有实现或架构变更的文档任务虚构 FDD / ADR。

## 交付前

1. 命中的验证命令跑一次
2. 进度写进对应唯一位置
3. 新增文档同步对应 app 的文档索引；assetvault 新增 / 移动源码文件同步 `CODEMAP.md`
4. commit / push / 发布：先问，不擅自执行
5. 交付报告列出具体改动文件、实际检查结果、未验证项及未提交状态；保留原有未提交改动，不把旧记录当成本轮实测证据
