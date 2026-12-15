# 资产库交互问题清单（2026-12-10 只读审查）

## 审查边界与结论口径

- 审查对象：`apps/assetvault/src/library/` 的资产库前端交互、画板/合集与底部选择栏联动、结果工具栏、搜索岛与状态提示。服务端仅在分页、删除反馈等与前端行为直接相关处查看。
- 判定依据：`docs/development-rules.md`、`apps/assetvault/docs/README.md`、`ui-standardization.md`、`result-toolbar.md`、`result-toolbar-audit.md`、`search-island.md`、`search-refinements.md`、`context-menus.md`、`ui-motion-quality.md`、`canvas-perf-ux-plan.md`；任务中给出的项目硬约束作为补充。
- 已对照最近 15 条提交与工作区 `git diff`。`0c7d847`（命令条三分区、低频动作收进更多）、`8e69341`（切回资产库复用上一屏与骨架）、`980101f`（换页淡入）、`a974fd5`（网格悬浮提示）、`785295c`（资产库内撤收藏）、`1186b33`（右键菜单四段）等已修内容不再作为缺陷重复列入。
- 影响排序按“用户是否能完成主任务”判断：操作路径被拉长或结果被误判优先；术语/文案问题其次；只有静态证据、需要真实运行验证的项单列。
- 本报告为静态审查。除第 3.1、3.2 节说明之外，未启动桌面应用、未做 UI 实测、未操作用户数据。

## 1. 确认存在的交互缺陷（有代码证据）

### 1.1 高：资产库右键「收藏」会修改本地库数据或清空收藏页，但入口没有说明实际后果

- **现象**：右键卡片虽有“收藏”入口（发现页合规），但库内收藏语义已经被最近提交改成“进库即收藏”；资产库内若仍通过通用入口命中收藏动作，可能把已入库资产从收藏集合移除。用户在“收藏”页操作时会看到卡片直接消失，且提示只说“收藏已取消/已保存”，没有说明它同时影响收藏筛选结果。
- **复现路径**：进入“收藏”页或资产库中已入库资产 → 右键卡片 → 点击“收藏/取消收藏” → 观察收藏页结果或被收藏集合。
- **证据**：`apps/assetvault/src/library/app.js:1882-1909` 的 `toggleFavorite()` 同时维护 `state.favorites`、加入库逻辑、重绘与岛内提示；发现页与库内共走同一 `data-action="favorite"` 分发（`apps/assetvault/src/library/app.js:2463`）。`apps/assetvault/src/library/card-context-menu.js:237-244` 仅在 `realm === 'discover'` 提供收藏，但 `apps/assetvault/src/library/assetMenuItems()` 的 realm 由调用方传入；`apps/assetvault/src/library/app.js:1075-1078` 的库内上下文包含 `favorite: state.favorites.has(uid)`，说明库内代码仍把收藏当作可切换状态。最近 `785295c` 只在卡片与预览中撤掉星标，未在数据层禁用该动作的库内调用。
- **违反规范**：项目硬约束“资产库内撤掉收藏，只保留发现页的收藏入库”；`docs/development-rules.md:31-35` 的选择与编辑语义、普通切换无副作用。
- **最小修复方向**：在 `toggleFavorite()` 或全局 `favorite` 分发处加 realm/route 守卫：资产库、收藏页、回收站不再执行收藏切换；只保留发现页的收藏入库，并在菜单构造处同步移除库内残留入口（如有）。
- **是否已验证**：静态代码证据确认；未做真实桌面点验，库内是否所有入口均被 realm 过滤列入 3.1 待运行确认。

### 1.2 高：资产库“从画板移出”与“删除/解散合集”四处命名混用，用户会误解操作后果

- **现象**：资产库 collection 界面同时出现“画板”“合集”两套说法；同一轮右键菜单里“从画板移出”和“从合集移出”可能并存，底部选择栏仍写“从画板移出”，画板卡的无障碍标签写“打开画板”，菜单策略又在最后一条把“从画板移出”反向映射为“从画板移出”。用户无法仅从文案判断是解除归属、删除集合还是打开 Artflow 工作区。
- **复现路径**：资产库 → 打开任一 collection（底部称“画板”）→ 选择资产 → 看底部“从画板移出” → 右键卡片的整理段与删除段 → 对比菜单与画板卡悬停按钮标题。
- **证据**：`docs/development-rules.md:15-21` 明确“画布=Artflow 工作区，画板=Artflow board，合集=资产库 collection”，历史 `board-*` 标识除外。`apps/assetvault/src/library/board-deck.js:68-78` 用 `aria-label="打开画板"`、`title="删除画板（卡片保留）"`；`apps/assetvault/src/library/menu-policy.js:24-25,43-45` 先映射为“移出合集”又覆盖为“从画板移出”，且说明写“只离开这个画板”；`apps/assetvault/src/library/index.html:241` 底部选择栏仍为“从画板移出”。
- **违反规范**：`docs/development-rules.md:13-21` 术语必须统一；项目硬约束“命名约定画布/画板/合集不得混用”。
- **最小修复方向**：只改用户可见文案：资产库内把所有 collection 动作的“画板”改为“合集”（`board-*` 标识保留），底部选择栏改“从合集移出”，`board-deck` 的 aria/title 与菜单提示统一；不要改 API 字段或历史数据。
- **是否已验证**：静态证据确认文案混用；实际菜单中是否同时出现两条移出项依赖当前 collection 状态，列入 3.1 运行确认。

### 1.3 中：最近的三分区工具栏把“导入”和“扫描”藏在「⋯」后，但这两项在产品文档中是资产库常驻一键入口

- **现象**：命令条右段现在只留排序、条数、视图与「⋯」；导入本地文件夹、重新扫描资产库文件夹要先点「⋯」再点目标。导入是空库首任务，扫描是发现本地新文件的常用动作，被收进低频层后多一次点击，且与项目文档“一键入口”的既定契约冲突。
- **复现路径**：首次进入资产库或本地文件有更新 → 找“导入/扫描” → 必须先点命令条最右的「⋯」→ 再点导入或扫描。
- **证据**：`apps/assetvault/src/library/index.html:177-205` 将 `#local-toolbar` 整块放进 `#tb-more-pop`，其中第 183 行是导入，第 172 行左段还留了一个扫描环；`apps/assetvault/src/library/toolbar-more.js:1-5,22-32` 明确“导入 / 扫描 / 合集 / 标签 / 清除筛选收进一层”。`apps/assetvault/docs/result-toolbar.md:3-4` 原契约是一键本地分类与一键显示控件，未授权把主任务动作收进「⋯」；`docs/development-rules.md:33` 要求常用操作一次可达。
- **违反规范**：项目硬约束“常用操作必须一次可达，不得为了视觉简洁增加操作层级；「⋯」只放低频辅助操作”；`docs/development-rules.md:23-27,31-35`。
- **最小修复方向**：把“导入”放回命令条可见区，扫描继续保留左段圆环；「⋯」只保留合集管理、视觉标签、清除筛选等确实低频的动作。若必须维持三分区视觉，至少把“导入”作为左段第一个图标，移除「⋯」里的重复扫描项。
- **是否已验证**：静态证据确认多一层点击；实际窄窗折行和是否遮挡在 3.2 运行确认。

### 1.4 中：发现页自动续页撤掉手动按钮后，自动加载失败或停在 1000 条门槛时没有可见的手动补救入口

- **现象**：普通发现页的分页哨兵由 IntersectionObserver 自动触发，`#load-more` 与 `#load-all` 被绘制层永久隐藏。若观察器因容器、滚动惯性或请求失败未再触发，用户只能反复滚动或重新搜索；到 1000 条上限后页面也不会解释“还可手动继续/已到保护上限”，与图站续页提供“加载更多/重试”的兜底不一致。
- **复现路径**：发现页搜索多页结果 → 连续滚动到底 → 观察器未触发或续页失败 → 检查底部，没有“加载更多/重试/至上限”按钮；再滚到 1000 条上限也没有可见说明。
- **证据**：`apps/assetvault/src/library/library-view.js:527-533` 注释说明手动翻页键已撤下，`#pagination` 只作哨兵，`#load-more`/`#load-all` 始终 hidden；`apps/assetvault/src/library/app.js:2938-2970` 只靠 IntersectionObserver 与 `autoLoadBusy` 复查，`onlineMoreEnded()` 到 1000 条即判结束。图站路径在 `apps/assetvault/src/library/library-view.js:1692-1701` 明确保留“加载更多/重试”按钮作兜底。
- **违反规范**：`docs/development-rules.md:56-59` 数量文案要区分“匹配数/总数/本页已绘制数”；`apps/assetvault/docs/search-island.md:104-109` 的反馈与操作可达原则；项目硬约束“常用操作一次可达”。
- **最小修复方向**：恢复 `#load-more` 作为失败和停止时的可见兜底，保留自动续页作为主路径；1000 条上限进入灵动岛提示并保留“至上限”或说明按钮，避免隐藏后无出口。
- **是否已验证**：静态证据确认按钮被永久隐藏；具体观察器失效场景列入 3.2 运行确认。

### 1.5 中：删除与危险动作的二次确认样式不统一，部分“删除”实际只移除记录但文案暗示删文件

- **现象**：右键删除有的走菜单项内“再点一次”变色的两段式确认，有的走应用内 `askConfirm` 模态，合集删除还有自己的确认；用户无法稳定预期“再点一次”和“确认弹窗”哪个会真正删本地文件。尤其本地文件删除、移入回收站、彻底删除记录、解散/删除合集名称相近。
- **复现路径**：分别右键资产卡 → “删除资产及本地文件…”、“移入回收站（保留文件）”、回收站“彻底删除记录”；再右键合集卡 → “删除合集（卡片保留）”，对比确认次数、按钮文案与实际后果。
- **证据**：`apps/assetvault/src/library/card-context-menu.js:96-118` 实现菜单项两段式确认；`apps/assetvault/src/library/app.js:771-829` 移入回收站与彻底删除走 `askConfirm`；`apps/assetvault/src/library/app.js:876-902` 本地文件删除另走 `askConfirm`；`apps/assetvault/src/library/board-actions.js:59-69` 合集删除再走一次 `askConfirm`；`apps/assetvault/docs/context-menus.md:11-17` 要求删除、解散、移出不能互换名称或执行逻辑。
- **违反规范**：`docs/development-rules.md:33-35` 仅破坏性操作保留必要确认；`apps/assetvault/docs/context-menus.md:8-12,15-17` 名称、确认与后果必须准确。
- **最小修复方向**：把“菜单内两段式确认”和“模态确认”统一到 `askConfirm`，由 `ctx.onDelete/deleteLabel/deleteConfirm` 明确列出磁盘文件、回收站记录、合集成员三项后果；普通“移入回收站”按项目规则保持无确认或一次轻量确认，不与其他删除共用文案。
- **是否已验证**：静态证据确认路径不统一；实际是否出现双重确认列入 3.1 运行确认。

### 1.6 中：灵动岛提示与结果区状态源的职责边界在当前工作树未完全闭环

- **现象**：项目规范要求“提示与警告统一进灵动岛，其他位置不出现”。当前工作树把 `#scan-status` 改为视觉裁切的无障碍数据源，但 DOM 中仍有翻译提示节点、预览 `#state`、空状态等可见文本；实现上除 `showIslandNotice()` 外，`toast()` 与 `askNotice()` 仍会在非岛布局显示独立提示条。结果区是否残留重复提示依赖布局与时序。
- **复现路径**：切换搜索岛/普通布局 → 触发下载失败、翻译、图站警告和空结果 → 对比灵动岛与结果区、`#toast`、翻译行是否同时出现。
- **证据**：`apps/assetvault/src/library/search-status-bubble.js:19-38` 从 `#scan-status`、`#discovery-translation`、`#local-translation` 收集文本并发布到灵动岛；`apps/assetvault/src/library/app.js:284` 的 `toast()` 在 assistant 未装配时仍显示 `#toast`；`apps/assetvault/src/library/library-view.js:114-135` 的图站警告同时调用 `showIslandNotice()` 与 `notify()`；`apps/assetvault/docs/search-refinements.md:17-21,23-26` 记录状态行视觉裁切与去重规则，但也说明未做实机验证。
- **违反规范**：项目硬约束“提示与警告统一进灵动岛，其他位置不出现”；`apps/assetvault/docs/search-island.md` 与 `search-refinements.md` 的状态源去重约定。
- **最小修复方向**：统一走 `assistant.notify` 的 message/clear-message 通道，渲染前先清掉结果区旧提示；仅保留 `role=status/aria-live` 的无障碍文本，不根据搜索布局分支显示第二套提示。
- **是否已验证**：代码路径确认；是否出现双提示列入 3.2 运行确认。

### 1.7 低：审计文档自身没有登记进 AssetVault 文档索引

- **现象**：本任务唯一允许写入的新文档没有在 `apps/assetvault/docs/README.md` 登记，违背项目“新增文档必须登记”的长期约定。
- **复现路径**：从 `apps/assetvault/docs/README.md` 查找“交互审查/Interaction Audit”条目 → 找不到本文件。
- **证据**：`apps/assetvault/docs/README.md:1-52` 是唯一索引；`docs/development-rules.md:108-112,115-120` 要求新增文档登记。
- **违反规范**：`docs/development-rules.md:108-112,115-120` 与 AGENTS.md 路由约定。
- **最小修复方向**：下一次允许修改文档索引时，在“性能与界面”或“历史设计记录”加入本文件链接。本任务禁止修改索引，故保留为已知问题。
- **是否已验证**：静态检查确认。

## 2. 与项目规范不一致但可能是有意为之的项

### 2.1 单键点击资产卡直接打开预览，同时卡片还要承担选择和拖出

- **现象**：资产卡一次点击即预览，Shift/Ctrl 点击改选，双击仍预览，拖动超过阈值则进入系统拖出；同一点击目标承担预览、选择、拖出三种语义。虽然测试和模块注释证明阈值已做过分离，但它与“选择/编辑不得共用冲突点击目标”的严格口径仍有张力。
- **证据**：`apps/assetvault/src/library/app.js:2456-2460` 单键点击卡片预览；`apps/assetvault/src/library/range-select.js:258-283,332-338` 拦截 click 做单选/Shift/Ctrl/双击预览；`apps/assetvault/src/library/drag-out.js:32-42,121-129` 处理同一卡片拖出。现有定向测试 63/63 通过，覆盖“点一下不拖”“按钮不被抢”“长按多选后取消拖出”等。
- **规范对照**：`docs/development-rules.md:31-35` 要求选择与编辑不得共用冲突点击目标，但同文件 41 行允许画布卡片“点击先选择；同手势超阈值直接拖动”。
- **判断**：可能是团队有意沿用资源管理器式混合手势，且测试覆盖较完整。建议保留，待真实桌面手感验收再决定是否改。
- **是否已验证**：仅静态与现有单测，未做桌面手感实测。

### 2.2 右键菜单分组为“常用 / 整理 / 更多 / 删除”，与文档旧版顺序不同

- **现象**：专项文档仍写“常用 → 整理 → 来源 → 新建 → 显示模式 → 显示内容 → 删除”，实际菜单策略已改成四段，且最近 `1186b33` 专门提交调整。
- **证据**：`apps/assetvault/docs/context-menus.md:3-13` 与 `apps/assetvault/src/library/menu-policy.js:3-46`；最近提交 `1186b333` 明确“右键菜单改成常用/整理/更多/删除四段”。
- **规范对照**：`apps/assetvault/docs/context-menus.md` 是单一词表与顺序来源，但代码与最近提交更接近当前意图。
- **判断**：高概率是文档滞后，不建议按旧文档回退代码；应更新 `context-menus.md`。本任务禁止修改该文件。
- **是否已验证**：静态确认文档与代码不一致。

### 2.3 账号入口默认隐藏但关闭后保留设置卡内独立退出按钮

- **现象**：项目硬约束要求账号入口默认关闭收进设置；实现默认不建侧栏账号条，同时在设置“本机账号”卡保留退出登录，作为隐藏入口后的兜底。若严格要求所有账号能力只能从设置进入，这是合规的；若要求界面不出现任何额外账号操作，则属于有意例外。
- **证据**：`apps/assetvault/src/library/account-chip.js:183-212` 默认懒建账号条；`apps/assetvault/src/library/account-settings.js:29-48,62-71` 明确“入口隐藏后这是唯一可靠的退出路径”。
- **规范对照**：项目硬约束“账号入口默认关闭收进设置”；`docs/development-rules.md:33-35` 普通切换无确认、危险操作保留确认。
- **判断**：合理兜底，尤其 LAN 访客需要退出路径。建议保留，并在规范中补一句“设置内保留退出兜底”。
- **是否已验证**：静态确认；未做访客/主人切换实测。

### 2.4 扫描按钮在资产库左段与「⋯」浮层各出现一次

- **现象**：命令条左段有圆环扫描键，`#tb-more-pop` 里又有“扫描”按钮；同一动作两个入口，但左段圆环同时承担发现页加载进度显示。
- **证据**：`apps/assetvault/src/library/index.html:172,182-184`；`apps/assetvault/src/library/app.js:1377-1385` 当前工作树把左段圆环按 route 切成 scan/progress 两种语义。
- **规范对照**：`apps/assetvault/docs/result-toolbar-audit.md:5-19` 明确不把重复动作算作新形态，建议保留直接切换。
- **判断**：可能是为了“统一左段位置尺寸”的有意冗余；若认定为重复入口，应删掉「⋯」里的扫描，保留左段圆环。
- **是否已验证**：静态确认两处 DOM 存在。

## 3. 只是可疑、需要真实运行才能确认的项（未验证）

### 3.1 需要真实桌面点验的交互冲突

- **3.1.1 资产库右键“收藏”是否真的可达并改变收藏集合**：静态上 realm 过滤看似已覆盖库内，但 `assetMenuItems()` 仍接受 `favorite` 参数且 `toggleFavorite()` 无 route 守卫。需在真实界面确认库内右键菜单是否仍出现收藏项、点后是否误删收藏。
- **3.1.2 删除动作是否出现双重确认**：合集右键“删除合集（卡片保留）”注释说自身带 `window.confirm`，但当前 `board-actions.js` 用的是 `askConfirm`；上下文菜单本身又实现两段式确认。需在真实桌面确认是否出现两层弹窗，以及取消第一层后菜单状态是否残留。
- **3.1.3 画板卡角色的点击目标冲突**：`board-deck.js:68-79` 把整张卡设为 `role="button"`，内部又嵌了重命名/删除/打开画布按钮。需确认键盘 Tab、Space/Enter 与内部按钮点击是否互相触发，尤其移除当前 collection 后焦点是否丢失。
- **3.1.4 窄窗下三分区工具栏是否把「⋯」与排序/视图挤出可视区**：静态 DOM 与 CSS 断言不能替代桌面 WebView2 的实测；需要真实窗口确认 1050px、780px 与 200% 缩放下入口仍一次可达。

### 3.2 需要真实网络/请求时序确认的反馈与续页

- **3.2.1 自动续页失败后是否能靠继续滚动恢复**：当前代码在成功且行数/游标变化时主动复查，但失败只清 `autoLoadBusy`，没有显式重试入口。需要真实多源搜索、限流或断网场景确认是否“滚到底永久卡住”。
- **3.2.2 搜索岛与普通布局是否重复显示提示**：`showIslandNotice()`、`toast()`、状态胶囊和视觉裁切的 `#scan-status` 已接线，但本工作树改动明确未做实机与屏幕阅读器验证。需真实触发下载失败、翻译、图站警告后确认只出现一套提示。
- **3.2.3 删除记录后的界面反馈是否完整**：服务端删除/回收站返回部分成功时，前端只看返回 uid 并 toast；需真实断网或部分路径不可删除场景确认卡片、计数、合集成员和灵动岛提示是否一致。
- **3.2.4 详情/预览面板与右键菜单的焦点归还**：搜索岛文档记录过预览关闭后焦点与滚动归还，但当前工作树未做 UI 实测；需确认右键预览、键盘打开预览、Esc 关闭后焦点回到原卡片或搜索框。

## 4. 实际执行过的检查

- 只读检查：`git log --oneline -15`、逐条 `git show --stat`、`git status --short`、针对当前未提交改动的 `git diff`。未执行 `git add/commit/checkout/stash`。
- 文档检查：读取 `docs/development-rules.md`、`apps/assetvault/docs/README.md`、`CODEMAP.md`、`ui-standardization.md`、`result-toolbar.md`、`result-toolbar-audit.md`、`search-island.md`、`search-refinements.md`、`context-menus.md`、`ui-motion-quality.md`、`canvas-perf-ux-plan.md`、`CHANGELOG.md`；任务提到的 `card-ui-standardization.md` 在仓库中不存在，按实际的 `card-ui-spec.md` 与 AGENTS.md 硬约束核对。
- 代码定位：用 `rg` 检索 `app.js`、`library-view.js`、`discovery-view.js`、`search-island.js`、`search-status-bubble.js`、`ai-asset-hunt.js`、`settings-panel.js`、`account-chip.js`、`account-settings.js`、`card-context-menu.js`、`menu-policy.js`、`range-select.js`、`drag-out.js`、`filter-dock.js`、`toolbar-more.js`、`board-deck.js`、`board-hub.js`、`board-actions.js`、`index.html` 的交互入口；没有整读大文件。
- 定向测试：`node --test apps/assetvault/test/library-range-select.test.js apps/assetvault/test/library-drag-out.test.js apps/assetvault/test/library-card-context-menu.test.js apps/assetvault/test/library-search-status-bubble.test.js apps/assetvault/test/library-discovery-view.test.js apps/assetvault/test/library-filter-dock.test.js`，结果 63/63 通过。未跑全量测试、未构建、未新增测试文件、未写探针脚本。
- 未验证项：未启动或控制桌面应用、未做 UI 实测、未操作真实用户数据、未验证真实网络失败/限流/窄窗/屏幕阅读器场景。静态检查和单测通过不代表运行态交互已验收。
