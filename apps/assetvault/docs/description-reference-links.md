# 预览正文参考链接

资产大图预览侧栏的「内容」正文里，写得像参考地址的纯文本现在可以直接点开。第一期做渲染时解析，第二期把解析规则收成可插拔表，第三期把结构化结果写进笔记数据；都不改表结构、不动接口，老笔记和新笔记一样生效。裸工具名走应用内 AI 解析，不伪造直链，也不在侧栏常驻占空间。

## 已支持

- `GitHub: Koimsurai/Arke`、`github.com/Koimsurai/Arke` → `https://github.com/Koimsurai/Arke`，按钮显示 `Koimsurai/Arke` 加 GitHub SVG 图标
- `BV1GJ411x7h7` / `av170001` → Bilibili 视频页
- `steam:app/1091500` / `Steam: 1091500` / `store.steampowered.com/app/1091500` → Steam 商店页
- `ArtStation: some-user` → 作者主页
- `YouTube: dQw4w9WgXcQ` → 视频页
- `t.cn/A1b2c3` → 微博短链，按平台图标显示
- `https://` / `http://` 开头的标准链接 → 原样打开，按钮显示去掉协议后的地址，过长截断；域名命中上面的平台时沿用平台图标
- 含连字符的裸工具名（`ai-video-generation`、`agent-browser`）→ 沿用参考链接的蓝色，默认只显示名字，悬停才出现放大镜；点击调本地 AI，浮层给出一句话简介 + 仓库 / 官网按钮，解析失败回退 GitHub 仓库搜索
- 按钮右键 → 复用预览侧栏的「复制」菜单，工具名复制原名，其它复制真实参考地址

## 接线

- `src/library/description-links.js`：一段纯文本 → HTML 片段或结构化数组。规则集中在 `RULES`，每条自带 `id / re / build`，新增平台只加一条，不改扫描和渲染代码。`findHits()` 一次扫描供 `linkifyDescription()` 与 `extractReferences()` 共用；普通文本全部走 `esc()`，命中片段才生成 `.pv-ref-link` 按钮；图标表 `ICONS` 与规则 id 对齐。`search` 规则额外带 `kind / copy`，放大镜包在 `.pv-ref-hover-icon` 里默认隐藏。`mentionChips()` / `extractMentions()` 保留但不再渲染（侧栏 chips 因占空间已移除）。
- `src/library/tool-insight.js`：工具名 / 划词 AI 解析**直接借用首页那一个灵动岛 `#search-panel`**，不再另造组件。`borrow()` 把真实的 `#search-panel` **连同 DOM 节点一起搬进**独立 popover 容器 `.tool-insight-sticky[data-search-layout=island] > .search-island-slot`（临时移除 `island-open`、加 `data-ai-insight`）；容器带着 island 模式和 slot，所以节点仍命中首页岛的全套 CSS（漏斗、状态文字、两只绿眼、✦ 都是原控件）。popover 晚于 modal dialog 进 top layer，才盖在预览弹窗之上；容器 CSS 用 `position:fixed` 贴窗口顶边居中（有 `#arvimo-window-chrome` 时左右各留 36px），`::backdrop` 透明。状态文字写进真实 `.island-rest-line`，`search-island.js` 的 `paintLine()` 优先读 `panel.dataset.aiInsightLine`，避免搜索状态回写覆盖。岛容器的 pointerdown/up/click 在捕获/冒泡阶段 `stopPropagation()`，解析态的 `.island-rest-line` 点击被吞掉（不展开搜索框、不抢焦点）；`preview-sidebar.js` 的 `setupPreviewDismiss()` 同时把落在岛容器与吐出纸条矩形内的按压判为「非弹窗外」，避免点解析文本误关大图预览。关闭预览时 `release()` 把节点插回原父节点原位置，恢复 `island-open` / 原文字，隐藏 popover 并移除纸条。`initPreviewIsland()` 只监听两个预览 dialog 的 `open`，打开即借用、关闭即归还；Esc 恢复默认提示。
- 划词解析：在预览正文 `.picture-description` 选中文字（≤120 字）后冒出「AI 解析」小按钮，点击把选中文本当查询词送进同一个灵动岛；后端 `toolLookup()` 放宽为接受任意短语（含中文，去掉控制字符与尖括号），prompt 改成通用「工具名 / 术语 / 短语解析」，缓存键仍按文本小写。按钮挂在 `dialog` 内、`position:fixed` 贴选区上方，避开 top layer 遮挡；点别处或重新选择会清掉按钮。`tool-insight.js` 把请求逻辑抽成 `runInsight(name, anchor, fallbackUrl)`，工具名点击与划词共用；失败回退 GitHub 搜索该文本。
- 文本抽屉（拟物打印机）：纸条直接挂在借用的真实 `#search-panel` 下（`top:100%`），延续 `0 0 26px 26px` 刘海造型；完整文字做 `.pv-island-print`（比岛窄、自带投影、顶部 `translateY(-18px)` 从下边缝滑出），抽屉本体用 `grid-template-rows:0fr→1fr` + opacity 过渡。`printLines()` 按句切成 ≤5 行，每行 `.pv-print-line` 用 `clip-path:inset(0 0 100% 0)→0` 带递增 delay 逐行「打印」显现。链接按钮随纸条一起滑出。纸条正文 12px、左右内边距对称、中文两端对齐；仓库按钮只在后端返回真实仓库地址（GitHub / GitLab / Gitee / Bitbucket 的 `owner/repo` 路径）时才出现，官网按钮只在有效 `http(s)` 地址时出现，两者都改成圆形图标按钮，语义留在 `aria-label`（不弹 tooltip）。打开预览即借用岛并显示默认提示，`resetIsland()` 不能提前 `return`，否则要点解析才出现。
- `src/library/library-view.js`：先调 `linkifyDescription()`；小红书正文仍按 `#话题#[话题]#` 拆分，话题片段保持原来的搜索按钮，只对非话题片段做 linkify。点击委托到侧栏：`data-ref-kind="search"` 走 `openToolInsight()`，其余走 `openExternal()`。
- `src/library/preview-copy-menu.js`：不用改，按钮带 `data-pv-copy` / `data-pv-label` 就自动支持右键复制。
- `src/library/app.css`：`.pv-ref-link` 沿正文内联显示，不换行、不抢话题按钮样式；`.pv-ref-hover-icon` 悬停才显示；`#search-panel[data-ai-insight]:popover-open` 只覆盖借用态的定位与 popover 默认样式，`.pv-island-*` 只做纸条和逐行打印，岛体外观完全来自首页岛自己的 CSS。
- `server/ai.mjs`：新增 `toolLookup()`，复用现有 `complete()` 走已配置的模型；一次调用要求返回 `{summary, repo, site}` JSON，按工具名缓存（上限 200 条），只接受 `http(s)` 地址。
- `server/library.mjs`：新增 `POST /api/ai/tool-lookup`，沿用 `/api/ai/*` 的本地标识校验与局域网权限规则。
- `test/description-links.test.js`：10 项守卫，覆盖 GitHub 与平台简写、标准 URL 中文标点、XSS 转义、无原生 tooltip、空串与话题标记不破坏、结构化结果同源与去重、搜索胶囊、chips 汇总、精确规则优先、结构化搜索入口。

## 结构化 referenceLinks（第三期）

- `server/personal-content-db.mjs`：`safeNote` 白名单加 `referenceLinks`；`putNote()` 从正文用 `extractReferences()` 生成后存进 payload，描述变化会重算并覆盖。老记录没有这个字段时，读列表现场按正文补出，不改表结构、不写库。
- `server/picture-sites.mjs`：小红书笔记转搜索结果的每条图片 / 视频条目也带 `referenceLinks`，发现页预览与本地收藏页拿到同一形状。
- 每项形状：`{id, text, url, label, icon}`。`id='search'` 表示搜索入口而非真链接；其余 `id` 用于按来源筛选，`url` 用于批量打开或重复引用聚合，`text` 是正文里命中的原文。同一篇里相同 URL 只留第一条。

## 边界

- 尖括号和引号始终转义；只放行 `http://` / `https://`，不接受 `javascript:` 等协议。
- 按钮不写 `title`，悬停不再弹系统 tooltip；真实地址通过 `aria-label` 保留无障碍语义，右键复制照旧。
- 同一段里多个链接、简写与标准 URL 混排时按出现顺序生成按钮，重叠片段只保留先出现的那个；精确规则与标准 URL 优先于裸 slug。
- 裸 slug 只认至少一段连字符、总长 ≤40；停用词表挡掉 `day-to-day`、`state-of-the-art` 这类普通英文短语。
- AI 解析不解析短链跳转，不编造地址；未配置模型、20 秒超时、返回异常都回退 GitHub 搜索，点击不会空转。索引与缓存结构不动，筛选 / 聚合 UI 留后续再做。

## 验收

打开一条含 `ai-video-generation` 的小红书笔记大图：正文里该词是原来的蓝色、没有常驻图标，悬停才出现放大镜；点击弹出 AI 解析浮层，给出一句话简介和仓库/官网按钮；AI 不可用时浮层显示具体原因和一个手动「改用 GitHub 搜索」按钮，不会静默跳转。含 `GitHub: Koimsurai/Arke` 的笔记仍是点击直达仓库，右键复制仓库地址；`#话题#` 左键搜索、右键复制不变。
