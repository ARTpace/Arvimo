# 发现与资产库：搜索、筛选、排序入口

两页保留原搜索表单和导航；筛选与排序在搜索区下方的公共入口，不随搜索岛折叠。平台抽屉和资产库筛选仍读写各自控件。结果上方展示筛选条件，移除时走原查询链；资产库按字段识别条件，不按抽屉分组批量清除。

验证：`node --test test/library-filter-state.test.js` 6/6；`npm run build:library` 成功并同步桌面前端。联合测试另有失败：搜索岛测试环境未提供 `MutationObserver`，命令条旧断言要求 `tag-all` 带短标签。未重启运行中的实例，未做真实窗口的窄宽、路由与键盘操作验证。发现页目前只为有对应排序控件的平台提供顶部排序；未覆盖独立图站的专用筛选状态。

复验：修正 DOM 测试的浏览器 API 和命令条现有标签断言后，三份相关测试共 24 项通过，含切页、Escape、焦点恢复和字段独立性；未做真实窗口或单项查询端到端验证。独立图站分类不接入共享结果条件：其状态与触发器由图站结果视图持有，不是通用平台表单条件。第二次前端构建生成 bundle，但桌面同步在 index.html 校验失败。

## 发现页刷新

- 普通公开检索复用结果缓存：核验本地账号后，仅按当前平台、模式、关键词、筛选、排序和批量大小匹配；命中先展示摘要，再重新检索。无匹配只显示加载状态；刷新失败保留匹配的卡片，过期响应不覆盖新查询。
- 本地快照最多 16 项、每项 96 张、总计不超过 1 MB，24 小时后不再恢复。只存散列键和公开展示字段，不存分页、令牌、私有地址或链接解析结果。独立图站缓存不变。
- 验证：发现缓存、视图与链接用例通过；原有预览动效及安装版外链两条结构断言失败（未改对应实现）。Web 与桌面主包已同步，未启动应用做实机验收。

## 发现页提示与分类标签

- 状态行的警告压成一行摘要：`compactWarnings()` 把「本页 N 个…」按类型合并（成人/无标识 → 已跳过 N 个；无 Marmoset → N 个非 3D 作品仅图片），其它警告只留最新一条，过程提示（本轮跳过 / 没有对应分类 / 没有匹配）不再占行。服务端 warnings 语义未改，`discovery-feed.js` 仍按页累积。
- 灵动岛布局下警告交给 `showIslandNotice()`，按「去掉数字后的文本」签名去重，续页让 N 变大不重复弹；此时状态源不再重复这一行（`discoveryFeedback({includeWarnings:false})`）。`#scan-status` 在所有布局均只作无障碍 / 状态胶囊数据源（沿用 role=status / aria-live=polite），不在结果区占行。图站 warning 带 `reloadPictureSite` 重试按钮；错误、限流、登录失败仍走原错误分支，不被摘要吞掉。
- 结果区不再显示分类 / 类型 chip：`refreshSearchRefinements()` 跳过所有 `select` 与 `#unified-kind`、`#unified-category`、`#online-category-group`、`#fab-cat-value`；非分类勾选项（精选 / 可下载 / 免费）和 Fab 卖家仍保留 chip。清除路径不变：各平台下拉的「全部…」、Fab 分类树点同一项取消、`#reset-search-filters` / `#art-reset-filters`。
- 验证：`git diff --check` 与四个改动文件的 `node --check` 通过；`library-discovery-view`（含 3 条新增摘要用例）、`library-search-status-bubble` 共 20 项通过；`library-filter-rows` 4/4、`library-artstation-search` 11/11、`library-artstation-artist` 11/11 通过。既有失败（未改相关实现）：`library-search-island` 1 项（fixture 缺 `[role=dialog]`）、`library-layout-slim` 2 项（app.css 结构断言）、`library-discovery-followups` 2 项（预览缓存容量、安装版外链）。未做实机浏览器验证。
- 验证：`git diff --check` 与改动文件的 `node --check` 通过；`library-discovery-view` 17/17（含 3 条新增摘要用例）、`library-search-status-bubble` 4/4、`library-filter-rows` 4/4、`library-artstation-search` 与 `library-artstation-artist` 共 22/22 通过；`npm run build:library` 成功并同步桌面 `src/account-chip.js`。本工作树既有失败（与本次改动无关）：`library-unified-settings` 1 项（`index.html` 缺 `#backend-folder`）、`library-accounts` 2 项（账号目录路径断言）。未做实机浏览器验证。

## 2026-12-09 结果区独立状态行修复

- `#scan-status` 改为视觉裁切的无障碍状态源，不随搜索布局恢复独立文本行；状态胶囊在发现页所有布局读取它，后台更新、错误、限流、登录失败仍可播报。警告摘要与灵动岛去重、续载重试通知保留原路径；操作入口与点击次数不变。
- 验证：`node --test test/library-search-status-bubble.test.js test/library-discovery-view.test.js` 23/23 通过；两个改动 JS 和测试文件的 `node --check` 通过；`npm run audit:motion` 完成，无重复 / 未引用关键帧；`npm run build:library` 成功并校验 26 个桌面镜像文件；`git diff --check` 通过。
- 未启动应用、未控制桌面、未做 UI 或屏幕阅读器实测；未提交、未推送。
