# 开发规则细则

入口见根目录 `AGENTS.md`。本文只讲跨 app 通用规则，app 专属差异直接写在命令表里。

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
| 小改动（默认） | `npm --prefix apps/assetvault run test:core` | `npm --prefix apps/artflow run typecheck` + 命中的 `check:<专项>` |
| UI / 动画相关 | `npm --prefix apps/assetvault run audit:motion` | `check:skin-css`、`check:theme-studio` 等命中项 |
| 资产库读写 | `npm --prefix apps/assetvault run test:library` | — |
| 大范围改动 / 交付前 | `npm --prefix apps/assetvault run selfcheck` | `npm --prefix apps/artflow run check` |
| 交互验收 | 结构性交互改动才实际打开窗口点一遍；纯样式微调不跑浏览器 | 同左 |

说明：assetvault 的 `pretest` 会先执行 `npm run patches`，只想跑单测时用 `test:core` 避开完整 `test`。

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
| artflow | `apps/artflow/docs/fdd/`（37 份）、`adr/`（65 份） | 需求定义与架构决策；改动已有范围前先查 |

## 记录约定

- **artflow**：动手前建 FDD / ADR 与范围；完成后在 `实施迭代台账.md`、FDD、ADR、主方案登记实现内容、验证命令、证据与未完成项。已标 `verified` 的范围不得以"未实现"重复开发；要变更就新建 FDD / ADR 并注明 supersede
- **assetvault**：`apps/assetvault/docs/<主题>.md`（现有如 `ui-native-controls.md`、`xhs-classify.md`），新增文档在 `apps/assetvault/docs/README.md` 登记；新增 / 移动源码文件同步 `CODEMAP.md`
- 记录内容：改了什么、验证命令与结果、未完成项。不写流水账

## 交付前

1. 命中的验证命令跑一次
2. 进度写进对应唯一位置
3. 新增文档同步对应 app 的文档索引；assetvault 新增 / 移动源码文件同步 `CODEMAP.md`
4. commit / push / 发布：先问，不擅自执行
