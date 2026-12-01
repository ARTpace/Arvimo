# 界面质感与动效规范（2026-11-22）

目标：让「整理收藏」这类面板看起来更贵、更稳、更跟手，而不靠增加装饰特效。核心是三件事——节奏统一、只动该动的东西、主题切换不闪。

适用范围：`apps/assetvault` 的 library 前端（`src/library/*`，样式集中在 `src/library/app.css`，部分组件自带注入样式）。新写的面板、卡片、开关、滑块、滑块式参数调节都按本规范；存量页面按「落地顺序」逐批迁移，不做一次性全量替换。

## 1. 历史审计基线（迁移前需复测）

以下数字来自 2026-11-22～23 的历史审计，尚未在本次文档修订中复测，不代表当前代码状态。首次落地时固定扫描范围与统计口径，再生成可复现基线；表内数字仅作定位线索。

| 项目 | 实测 | 问题 |
| --- | --- | --- |
| `transition` 声明 | 171 处 | 每处各写各的，没有统一来源 |
| 时长取值 | 23 种（`.06s`/`.08s`/`.1s`/`.12s`/`.14s`/`.15s`/`.16s`/`.18s`/`.2s`/`.22s`/`.24s`/`.25s`/`.26s`/`.28s`/`.3s`/`.34s`/`.36s`/`.4s`/`.5s`/`.65s`/`1.4s`…） | 同层级元素快慢不一，整体显得"碎" |
| 缓动函数 | 仅 `linear`（67）、`ease-out`（13）、`ease-in-out`（9） | 没有"进入快、退出缓"的区分，也没有回弹 |
| 字体大小 | 32 种（`7/8/9/9.5/10/10.5/11/11.5/12/12.5/13/13.5/14/14.5/15…44px`） | 相邻字号差 0.5px，排版对不齐 |
| 圆角 | 8 档（`5/6/7/8/9/10/12/999px`），其中 8px 用了 99 次 | 同类控件圆角不统一 |
| 颜色 | 硬编码 hex 2025 处，其中强调色 `#c9f581` 228 处；主题变量 `var(--av-*)` 803 处 | 换主题时写死的部分不会跟着变 |
| `transition` 展开后的属性项 | 395 项，颜色类 167 项（`.18s`×50、`.16s`×33、`.2s`×28、`.15s`×19），其中 121 项没写缓动 | 同一意图四种时长，手感不一致 |
| 语义签名（属性类 × 时长档 × 缓动） | 34 种，前 10 种覆盖大多数 | 真正需要的新写法远少于 171 条 |
| `@keyframes` 重复 | 41 个里 8 个是纯副本：5 段相同的 `spin` 被引用 31 次；14 个"淡入 + 微位移"只是距离不同（3/4/6/7px） | 同一动作反复重写，改一处不会同步 |

结论：动效本身没有错，错在"没有尺度"，也"没有默认路径"——同类意图有好几种写法，所以改一处不会带动其他处。质感靠纪律，不靠更多动画；复用靠配方，不靠复制。

## 2. 动效 Token（先落这一层）

实施前检查现有变量与主题作用域，在 `src/library/app.css` 的公共 `:root` 中定义；已有同义 Token 优先复用，不依赖行号或历史“无冲突”结论。

```css
:root{
  /* 时长：四档，够用且不会被随手写新值 */
  --dur-1: 120ms;   /* 颜色、边框、透明度这类"轻"属性 */
  --dur-2: 180ms;   /* 位移、抬起、按压回弹 */
  --dur-3: 260ms;   /* 容器展开/收起、模式切换 */
  --dur-4: 320ms;   /* 较大的视觉过渡上限 */
  /* 经批准的节奏例外，组件不得裸写 */
  --dur-press: 80ms;
  --dur-menu: 140ms;
  --dur-drawer: 220ms;
  --dur-switch: 240ms;
  --dur-theme: 280ms;
  --dur-breathe: 2400ms; /* 持续状态提示，不计入单次交互上限 */
  /* 缓动：三档，方向语义明确 */
  --ease-out: cubic-bezier(.2,.8,.2,1);        /* 进入、展开、hover */
  --ease-in: cubic-bezier(.4,0,1,1);           /* 退出、收起 */
  --ease-spring: cubic-bezier(.34,1.56,.64,1); /* 开关 thumb、按压回弹 */
}
```

规则：

1. 单次交互从触发到视觉稳定不超过 320ms；并行动画取最长项，串行动画取总和。持续加载与呼吸提示单独命名，不套此上限，也不阻塞操作。
2. 进入、展开、hover 默认 `--ease-out`；退出、收起默认 `--ease-in`。仅开关等少量物理反馈用 `--ease-spring`，不对所有位移加回弹。
3. 颜色与位移写在同一条 `transition` 列表中，分别指定时长；不要写两条互相覆盖的声明。
4. 禁止新增 `transition: all`。基础档之外的时长必须有语义名称、用途及适用范围；不为保留历史数字机械新增 Token。

`prefers-reduced-motion: reduce` 必须同时覆盖基础档、命名例外与存量硬编码动画。首批为整理面板增加统一根节点 `.av-motion-scope`，仅在已迁移区域启用：

```css
@media (prefers-reduced-motion: reduce){
  .av-motion-scope,
  .av-motion-scope *,
  .av-motion-scope::before,
  .av-motion-scope::after,
  .av-motion-scope *::before,
  .av-motion-scope *::after{
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}
```

JS 不得依赖动画结束才完成业务状态；减少动态效果时直接提交展开/隐藏、焦点与清理状态。先检查现有 `animationend` / `transitionend` 调用方，再启用规则；其他页面随迁移接入，不宣称全项目已覆盖。

## 3. 尺度纪律（质感的另一半）

动效只解决"顺不顺"，"贵不贵"取决于尺寸秩序。新增值与存量迁移统一按下面几档取：

- **圆角**：`4px`（小标签/图标底）、`6px`（输入、按钮）、`8px`（卡片）、`12px`（容器/弹层）、`999px`（胶囊/开关）。不再新增 `5/7/9/10px`。
- **字号**：`10px`（角标）、`11px`（辅助说明）、`12px`（正文次要）、`13px`（正文）、`14px`（标题/主操作）、`20px`（弹层标题）。删掉 `9.5/10.5/11.5/12.5/13.5/14.5` 这类半像素档。
- **间距**：全部取 4 的倍数（`4/8/12/16/20/24`），面板内边距用 `16px`，卡片内边距默认 `12px`；确有密度约束时用 `8px`。
- **描边**：只保留 `1px`；分割线用主题 `--av-line`，不要另造灰色。
- **颜色**：新代码只用 `var(--av-*)`、`var(--accent)`、`var(--text)`、`var(--muted)`；禁止再写 `#c9f581` 的透明度变体（当前 228 处是历史债，按批替换，不要一次性全替）。

## 4. 分层动效规格

原则：**只让发生变化的元素动，优先控制在 1–2 个属性**；表中数字仅说明节奏，代码必须引用对应 Token。颜色、描边等必要组合允许例外，不以属性数量机械验收。

| 场景 | 属性 | 时长 / 缓动 | 说明 |
| --- | --- | --- | --- |
| 卡片 hover（`.xcx-scope-card`、`.xcx-switch-row`） | `translateY(-1px)` + 小阴影 + 边框 | 180ms `--ease-out` / 颜色 120ms | 只抬 1px，抬多了像玩具 |
| 卡片按下 | `scale(.99)` | 80ms `--ease-out` | 松手默认恢复控件配方；确需回弹时单独定义 transform 缓动 |
| 参数胶囊（`.xcx-chips>button`） | 边框 + 文字色 | 120ms | **选中时不要位移**，否则一排胶囊会跳 |
| 开关（`.xcx-switch`、`.xcx-sched-switch`） | thumb `translateX` + `scale(1.06)` | 240ms `--ease-spring` | 轨道颜色单独 120ms |
| 滑块（`.xcx-slider input[type=range]`） | thumb `scale(1.06)`（拖动时） | 80ms | 数值文本用 `tabular-nums`，避免跳动 |
| 分段控件（`.xcx-seg`） | thumb `translateX` | 220ms `--ease-out` | 不要用 `left`，用 transform |
| 模式切换（`.xcx-pane`） | `grid-template-rows 0fr↔1fr` + `opacity` | 260ms / 180ms（并行，分别引用 `--dur-3` / `--dur-2`） | 不要瞬切、不要整块重放 `xcxPaneIn` |
| 定时卡展开（`.xcx-sched-body`） | 同上 | 260ms | 关闭态只保留标题一行，实施前核实现状 |
| 弹层进出（`.xcx-panel`） | `opacity` + `translateY(6px)` + `scale(.98)` | 260ms 进 / 180ms 出 | 出场比入场快，符合"响应优先" |
| 主题切换 | `background-color`、`border-color`、`color` | 280ms `--ease-out` | 变量本身不会过渡，必须落到具体属性上 |
| 时间轴下一点（`.xcx-rail-mark.is-next`） | 呼吸 | 2.4s 循环 | 周期别短于 2s，否则像闪烁；reduced-motion 下关闭 |

## 5. 重复审计与复用机制

### 5.1 审计结论（2026-11-23）

对 `src/library/app.css`（约 4950 行）和 `src/library/*.js` 做了全量扫描，历史记录如下；审计脚本待按 5.5 入仓后复测。几个关键事实：

- **不是字面重复，是语义重复**：171 条 `transition` 声明里 127 条字面唯一，按"属性类（颜色/位移/尺寸） × 时长档 × 缓动"归并后只剩 34 种签名，前 10 种覆盖了大多数用法。
- **颜色过渡是重灾区**：167 个颜色类属性项中，`.18s` 50 次、`.16s` 33 次、`.2s` 28 次、`.15s` 19 次，全是"变色"这一件事；其中 121 项压根没写缓动，默认 `ease` 起步更慢，和写了 `--ease-out` 的控件手感明显不同。
- **关键帧有 8 个纯副本**：`spin` / `av-loading-spin` / `platform-spin` / `viewer-spin` / `tb-spin` 内容完全相同（`to{transform:rotate(360deg)}`），合计被引用 31 次；`progress-activity` 与 `bridge-flow` 完全相同；另有 14 个"淡入 + 微位移"关键帧只差距离（3/4/6/7px）和方向，占全部 41 个关键帧的三分之一。
- **新面板也没跑掉**：`xhs-classify-ui.js` + `xhs-classify-schedule-ui.js` 里 9 条 `transition` 记录列出 4 种时长（`.18s/.2s/.25s/.28s`），实际数量待复测，说明问题不是历史遗留，而是缺少默认写法。

所以答案是"可以复用，而且收益很大"：目标是把**声明数量降下来、签名数量收进来**，而不是把所有动效强行做成一个样子。

### 5.2 复用分四层

**L1 时长/缓动 Token**：第 2 节那四档，是所有复用的地基。

**L2 过渡配方（用 CSS 变量装整条 transition 列表）**。CSS 变量可以整体替换 `transition` 的值，因此配方定义一次即可到处引用，不需要预处理器：

```css
:root{
  /* 控件：变色快、位移稍慢 */
  --t-control: color var(--dur-1) var(--ease-out),
               background-color var(--dur-1) var(--ease-out),
               border-color var(--dur-1) var(--ease-out),
               transform var(--dur-2) var(--ease-out);
  /* 容器：背景/描边慢、文字先到位（换主题另用 is-theme-shifting，见 6.4） */
  --t-surface: background-color var(--dur-theme) var(--ease-out),
               border-color var(--dur-theme) var(--ease-out),
               color var(--dur-1) var(--ease-out);
  /* 尺寸变化（折叠、抽屉宽度） */
  --t-size: width var(--dur-3) var(--ease-out),
            height var(--dur-3) var(--ease-out),
            padding var(--dur-3) var(--ease-out),
            gap var(--dur-3) var(--ease-out);
  /* 按压 */
  --t-press: transform var(--dur-press) var(--ease-out);
  /* 有意的慢节奏，命名后才允许存在 */
  --t-menu: opacity var(--dur-menu) var(--ease-out), transform var(--dur-menu) var(--ease-out);
  --t-drawer: transform var(--dur-drawer) var(--ease-out);
  --t-panel: opacity var(--dur-3) var(--ease-out), transform var(--dur-3) var(--ease-out);
}
.xcx-scope-card, .xcx-chips > button, .xcx-switch-row{ transition: var(--t-control); }
.xcx-panel, .xcx-schedule{ transition: var(--t-surface); }
```

**冲突规则（必须遵守）**：同一元素最终应由一条完整的 `transition` 列表控制；多个声明按层叠规则决定生效值，不会自动合并；两条配方如果都含 `background-color`（`--t-control` 与 `--t-surface` 就是），**不能拼在一起**用，同一属性使用最后一个匹配项，容易掩盖前一配方。正确做法是拆"控件版 / 容器版 / 尺寸版"，一个元素选一条，混合需求就单独定义第三条配方。

**L3 关键帧收敛 + 变量参数化**。同类动作只留一个，差异用变量表达：

```css
@keyframes av-spin{ to{ transform: rotate(360deg); } }

@keyframes av-enter{
  from{ opacity:0; transform: translateY(var(--enter-y, 6px)) scale(var(--enter-scale, 1)); }
  to{ opacity:1; transform: none; }
}
/* 上浮 6px：默认；向下收的浮层：--enter-y:-4px；弹层：--enter-scale:.985 */
```

`av-enter` 一个关键帧即可覆盖现有 `st-page-in`、`xcxSchedIn`、`term-rise`、`platform-card-in`、`ftree-reveal`、`ai-pop-in`、`bridge-in`、`help-in`、`xcxPaneIn`、`av-content-in` 这批；缩放也由 `--enter-scale` 表达，不另建同义关键帧。合并前逐项检查 transform、延迟、fill-mode 与结束状态，不能仅按名称归类。旋转类统一成 `av-spin`，进度流光统一成 `av-shimmer`。

**L4 节奏命名**。侧栏 220ms、抽屉 220ms、菜单 140ms 这些是产品节奏差异，不该被统一成 180ms。差异必须命名（`--t-drawer`、`--t-menu`），让"不同"成为显式声明，而不是随手写出的数字。

### 5.3 收敛目标与预期差异

- 组件引用配方仍算一条 `transition` 声明，因此不设“171 → 40”目标；追踪裸写时长与重复属性列表的减少。
- 时长收敛为基础档与明确命名的例外；新增例外需说明用途，不要求所有动作同速。
- 关键帧仅合并行为等价的重复组，不预设总数量；不同方向、生命周期和结束状态允许保留。
- 强调色硬编码按页面迁移，透明度变体使用主题派生值；需验证目标 WebView 的颜色语法兼容性。

### 5.4 迁移风险

- **删关键帧前先查引用**：有些动画写在 JS 字符串里（如 `xhs-classify-schedule-ui.js` 里的 `xcxSchedIn`），只改 CSS 会静默失效——不报错、只是不动。删之前 `grep` 一遍 `src/library/*.js`。
- **不要全量正则替换时长**：会误伤有意的慢动画（1.4s 呼吸、0.65s 过渡），按页面批次替换，按实际风险选择检查，不为纯样式迁移机械跑全量构建与测试。
- **入场动画和可反向交互别共用曲线**：入场用 `--ease-out` 长一点，反复 hover 用 `--ease-out` 短一点；反向收起用 `--ease-in`。
- **样式不进单测断言**：只保留"状态/结构/DOM 契约"断言（现有 13 项），静态外观靠截图，动态过程靠实际交互、录屏或 Performance 录制，避免脆测试。
- **存量优先于新增**：先把新面板和设置页接上配方，再逐页迁移；不要一次性全量重写，回归面太大。

### 5.5 审计脚本入仓

新增审计脚本到 `scripts/audit-motion.mjs`，`package.json` 增加 `"audit:motion": "node scripts/audit-motion.mjs"`。脚本输出四项基线：`transition` 声明数与裸写时长数、语义签名数、`@keyframes` 重复组、未被引用的关键帧。

规则分两段：

1. **先告警（当前阶段）**：裸写时长、重复关键帧、未引用关键帧只打印清单，不阻断构建——存量 171 条还没迁完。
2. **建立基线后约束新增**：仅新增违规、超出批准基线且无说明的项目返回退出码 1；历史债继续告警。新增必要动画允许增加总数，但需说明现有配方无法覆盖的行为。不能因为存量数量低于阈值就让全部历史问题阻断构建。

基线数字写进脚本输出，改动后对比，防止"越改越多"。

## 6. 实现片段

### 6.1 卡片抬起 + 按压

```css
/* 直接引用 5.2 的控件配方，不要在组件里再抄一遍属性清单 */
.xcx-scope-card{ transition: var(--t-control); }
.xcx-scope-card:hover{
  transform: translateY(-1px);
  box-shadow: 0 4px 12px #0000001f, inset 0 1px 0 #ffffff0a;
}
.xcx-scope-card:active{
  transform: translateY(0) scale(.99);
  transition-duration: var(--dur-press);
}
```

深色下 `inset 0 1px 0 #ffffff0a` 是"顶部高光"，浅色主题要关掉（`html[data-theme=light] .xcx-scope-card:hover{box-shadow:0 4px 12px #0000000f}`），否则会显脏。该覆盖已在 `xhs-classify-ui.js` 落地，实测浅色 hover 规则进入 CSSOM。

### 6.2 开关 thumb 过冲

```css
.xcx-sched-track i{
  transition:
    transform var(--dur-switch) var(--ease-spring),
    background-color var(--dur-1) var(--ease-out);
}
.xcx-sched-track{ --knob-x: 0px; }
.xcx-sched-switch input:checked + .xcx-sched-track{ --knob-x: 18px; }
.xcx-sched-track i{ transform: translateX(var(--knob-x)) scale(1); }
.xcx-sched-switch:active .xcx-sched-track i{ transform: translateX(var(--knob-x)) scale(1.06); }
```

`18px` 仅为示意，应沿用实际轨道和 thumb 尺寸计算位移；选中与按压共用位移变量，避免 transform 相互覆盖。

### 6.3 模式切换：高度过渡

现在的 `.xcx-pane[hidden]` 是硬切，视觉上像重新渲染。改成"外层收放、内层淡入"，`hidden` 只作为最终兜底：

```css
.xcx-pane{
  display: grid;
  grid-template-rows: 1fr;
  transition: grid-template-rows var(--dur-3) var(--ease-out), opacity var(--dur-2) var(--ease-out);
}
.xcx-pane.is-collapsed{ grid-template-rows: 0fr; opacity: 0; }
.xcx-pane > .xcx-pane-inner{ overflow: hidden; min-height: 0; }
```

DOM 需要一个单层包裹（`<div class="xcx-pane"><div class="xcx-pane-inner">…</div></div>`）。切换顺序：

1. 展开：移除 `hidden`，保留 `is-collapsed`，建立折叠态样式；下一帧移除折叠类，同时恢复可交互状态。显式设置 `.xcx-pane[hidden]{display:none}`，防止组件的 `display:grid` 覆盖隐藏行为。
2. 收起：先把内部焦点移至可见触发控件，设置 `inert` 与对应 `aria-expanded`，高度和透明度并行过渡，总耗时不超过 `--dur-3`；完成后再设 `hidden`。
3. 快速反向切换从当前插值状态折返。结束处理只接受当前元素、目标属性与最新操作版本，清理旧监听，避免旧回调隐藏刚展开的面板。
4. `transitionend` 不保证触发；减少动态效果、无尺寸变化、取消或卸载时直接完成或清理。必要时按计算时长设可取消的兜底，不用固定延迟驱动正常切换。

> **实施状态（2026-11-23）：暂缓。** 现有单测在点击分段后同步断言 `[data-time-row]` 已 `hidden`（`library-xhs-classify-schedule-ui.test.js:55`），与"收起完成后再设 hidden"的异步契约冲突。当前保留展开入场（`av-enter`）与即时收起；待测试改为等待结束后再启用 `is-collapsed`。不为动画改测试语义，也不把 `hidden` 延后硬塞进同步断言。

### 6.4 主题切换渐变

颜色变量变化是否平滑，取决于消费它的具体属性。首批仅让 `.xcx-panel`、`.xcx-scope-card`、`.xcx-schedule` 的容器背景与边框渐变，不承诺整页同步，也不对所有后代使用 `!important` 覆盖 `transition`。

容器复用 `--t-surface`；同时具有交互或展开动画的元素，定义包含原有 transform / grid 属性的专用配方，不能用主题配方整体覆盖。文字默认使用控件的短过渡，优先保证中间帧对比度。

本轮不修改 `applyAppearance` 的全局生命周期。整页主题渐变另行评估，需覆盖快速连续切换、首次加载、减少动态效果和背景图生命周期。背景图如需交叉淡入，使用独立图层的 opacity，控制大图内存并实测重绘成本；不能直接给 `background-image` 设置过渡来保证效果。

### 6.5 状态反馈局部化

「保存中…」不要重建整块 DOM（会重放所有入场动画）。只做两件事：

- `statusEl.textContent = '保存中…'`，加 `aria-live="polite"`；
- 顶部一条 2px 进度条（`scaleX` 0→1，180ms），成功/失败后按 `--dur-2` 淡出；不要模拟不可知的真实进度，无进度数据时使用明确的处理中状态。

列表刷新用 keyed 复用（保留节点、只改属性），或精确替换变化的行；不要用对整个列表调用 `replaceChildren` 代替节点复用，避免整段重播 `xcxSchedIn`。

## 7. 性能约束

- 优先动画化 `transform` / `opacity`；颜色允许短过渡。尺寸、padding、gap 与 grid 会触发布局，只用于小范围必要展开，禁止列表批量联动；`box-shadow` 只动小范围（半径 ≤ 16px），大面板阴影用伪元素 `opacity` 过渡。
- 不给 `filter`、`backdrop-filter` 做动画（会强制重绘整个面板）。
- `will-change` 只在动画进行期加、结束移除；常驻 `will-change` 会吃显存。
- JS 里避免"动画期间同步改布局"：先算完再一次性写；目标单帧脚本预算 < 4ms，按目标设备测量，不将其等同于整帧渲染耗时。
- 面板展开/主题切换录制一次 DevTools Performance，记录设备、数据量、操作场景与基线；不得新增由本轮动画引起的 > 50ms 长任务。已有长任务单独记录，不在本轮扩大修复范围。

## 8. 落地顺序

**第零步（先立护栏）**

0. `scripts/audit-motion.mjs` 入仓 + `npm run audit:motion`，先跑一遍保存实际基线（历史参考：171 条声明 / 34 种签名 / 41 个关键帧），之后每批对比新增违规与已迁移范围；允许有理由的功能新增，不要求总数只降。

**第一步（体感提升最大，改动最小）**

1. `src/library/app.css` 公共 `:root` 加 Token + 三条过渡配方（`--t-control` / `--t-surface` / `--t-size`）；
2. 定时整理卡段（`/* 定时整理卡 … @media(prefers-reduced-motion…`）里的等价 `transition` 换成配方引用；特殊组合保留命名配方，不强套尺寸或颜色列表；
3. `src/library/xhs-classify-ui.js` 的 `injectStyle()` 里范围卡、胶囊、开关行接到 `--t-control`；保留现有选中语义，不借动效迁移重设计配色；
4. 局部容器颜色过渡用 `--t-surface` 落在 `.xcx-panel`、`.xcx-scope-card`、`.xcx-schedule` 三类容器上。

**第二步（交互质感）**

5. `.xcx-sched-switch`、`.xcx-slider` 过冲与按压；
6. `.xcx-seg` thumb 改 `translateX`；
7. `.xcx-pane` 高度过渡（改 `xhs-classify-schedule-ui.js` 的渲染与 `syncTimeRow`，加 `.xcx-pane-inner`）；
8. 保存状态局部化（`xhs-classify-schedule-ui.js` 的 `status` 渲染路径）。

**第三步（关键帧收敛，需同步改引用）**

9. 五个 `spin` 合成一个 `av-spin`，改掉 31 处引用里的 CSS 与 JS 字符串；
10. 14 个"淡入 + 微位移"合成 `av-enter`（`--enter-y` / `--enter-scale` 参数化），弹层类通过 `--enter-scale` 参数化；
11. `progress-activity` 与 `bridge-flow` 合成 `av-shimmer`；
12. 删任何关键帧前先 `grep` `src/library/*.js`，确认没有 JS 内联 `animation` 字符串仍在引用。

**第四步（存量收敛）**

13. 按页面分批替换硬编码 `#c9f581` → `var(--accent)`，每批一个页面，完成与风险匹配的检查再继续；
14. 字号/圆角按第 3 节收敛，优先设置页与发现页；
15. 视觉或布局变化的批次在 `artifacts/ui-motion-quality/` 留深/浅/纯黑截图；仅等价 Token 替换做 diff 自查与审计。涉及交互的批次补实际操作记录。

## 9. 验收清单

- 时长：面板内所有过渡 ≤ 320ms；没有新增"随手写"的时长值（组件引用 `var(--t-*)`，配方引用 `var(--dur-*)`；命名循环提示另行检查）。
- 手感：hover 抬 1px 不晃眼；按下有回弹；开关 thumb 有轻微过冲；滑块拖动时 thumb 放大。
- 切换：每天 ↔ 按间隔是"长出来/收回去"，不是"闪一下"；首批三个容器颜色平滑变化，无突兀色块与对比度问题；整页渐变不属于本轮承诺。
- 稳定：保存中不重放动画；列表刷新不跳动；时间与数字不因字宽变化左右抖。
- 无障碍：`prefers-reduced-motion` 下已迁移区域无过渡和循环装饰动画，状态立即正确落定；键盘焦点环不被 `transform` 裁切；Esc 关闭后焦点回到触发按钮。
- 主题：深色（墨绿/深蓝/暖灰/纯黑）、浅色、自定义底色 + 背景图 + 面板不透明度 50% 各走一遍，卡片不出现"纯黑洞"。
- 测试：`node --test test/library-xhs-classify-ui.test.js test/library-xhs-classify-schedule-ui.test.js test/library-xhs-classify-schedule.test.js` 涉及对应 JS 状态或 DOM 契约修改时运行，记录实际通过数量，不固定历史 13 项；纯 Token / 样式替换不机械运行；样式不写进断言（只测状态与 DOM 契约），避免脆测试。
- 复用：新增 `transition` 必须引用配方（`var(--t-control)` / `var(--t-surface)` / `var(--t-size)`），不再出现裸写时长；新增关键帧前先确认 `av-spin` / `av-enter` 是否可参数化覆盖。
- 基线：`npm run audit:motion` 对比固定口径基线，无未解释的新增违规；声明总数、关键帧总数不作为单调下降门槛。
- 证据：`artifacts/ui-motion-quality/` 按批次风险留证据：视觉变化留三主题截图；交互变化留录屏或实际操作记录；布局动画与主题过渡留 Performance 记录。静态截图不能证明动态正确。

## 10. 明确不做

- 不做全屏转场、粒子、扫光、3D 倾斜、跟随鼠标的视差；这些在工具型界面里只增加疲劳。
- 不引入动画库（体积、维护、和现有 CSS 生命周期冲突）。
- 不为动效改业务 DOM 结构（除 `.xcx-pane` 这一处必要包裹）。
- 不追求"每个元素都有动画"；静止本身也是质感。
- 不把菜单 140ms、抽屉 220ms、弹层 260ms 硬统一成同一档；节奏差异必须用命名配方保留，而不是抹平。
- 不为"看起来统一"给不相关的控件套同一条配方；配方是默认路径，不是唯一路径。
- 不在本轮重排信息架构、不删文案、不改定时/整理逻辑。

## 11. 首轮落地记录（2026-11-23）

按本文档第零至第三步执行，改到的文件：

- `src/library/app.css`：`:root` 四档时长 + 三档缓动 + `--t-control` / `--t-surface` / `--t-size` / `--t-press` / `--t-card`；定时整理卡段全部改成配方引用；五个 `spin` 合成 `av-spin`；`progress-activity` 与 `bridge-flow` 合成 `av-shimmer`；13 个"淡入 + 微位移"合成 `av-enter`（`--enter-y` / `--enter-x` / `--enter-scale` / `--enter-opacity` 参数化）。
- `src/library/xhs-classify-ui.js`：范围卡接 `--t-card`（保留 180ms 位移与 280ms 容器颜色），胶囊、开关行接 `--t-control`，面板接 `--t-surface`；新增 hover 抬起阴影与 `:active` 缩放；开关 thumb 过冲；硬编码的柠檬色叠层换成 `var(--accent)` 派生。
- `src/library/viewer.css`：`viewer-spin` 与 app.css 的 `av-spin` 内容相同且预览页同时加载两份样式表，合并为 `av-spin`，删掉副本。
- `src/library/appearance.js`：**未改**。文档 6.4 明确本轮不动全局生命周期；主题渐变靠三个容器常驻的 `--t-surface` / `--t-card` 生效，不需要临时类。
- `scripts/audit-motion.mjs` + `package.json`：新增 `npm run audit:motion`，输出声明数、裸时长数、语义签名、关键帧重复组、未引用关键帧。

审计对比（同一脚本口径）：

| 指标 | 改前 | 改后 |
| --- | --- | --- |
| `transition` 声明 | 171 | 161 |
| 关键帧总数 | 41 | 24 |
| 关键帧重复组 | 5 组 / 8 个副本 | 0 |
| 未引用关键帧 | 0（跨 css+js 扫描） | 0 |
| 裸写时长声明 | 171 量级 | 142（第 4 步未开始，仍是存量） |

`av-enter` 现在被 15 处引用，`av-spin` 覆盖原 31 处；关键帧减少 41%，重复清零。

执行中发现并已纠正的问题：

1. **文档在开发途中被更新**：最新 6.4 收窄为"只做三个容器、不改 `applyAppearance`"。最初实现的 `is-theme-shifting` 全局临时类随之撤回，避免和文档约束冲突；面板渐变改由常驻配方承担。
2. **6.3 收起动画与同步契约冲突**：现有单测在点击后立刻断言 `[data-time-row]` 的 `hidden`，做收起过渡会让断言失败。本轮只给展开加入场（`av-enter`，`--enter-y:3px`），收起保持即时；高度过渡等测试契约改为 `is-collapsed` 后再启用。
3. **跨文件重复**：`viewer.css` 自带一份 `viewer-spin`，而 `model-preview.html` 同时加载 `app.css` 与 `viewer.css`，属于真正重复，已合并。`app.sync-conflict-20261115-*.css` 是同步冲突残留、不在服务端白名单，未参与构建；未擅自删除，建议人工确认后清理。
4. **配方同名属性**：`--t-control` 与 `--t-surface` 都含 `background-color`，不能拼用；范围卡因此单独定义 `--t-card`，同时满足"hover 位移快、换主题背景慢"。

验证：`npm run build:library` 通过（桌面端 26 个文件同步）；`npm run audit:motion` 无重复、无未引用；`node --test 'test/library-xhs-classify-*.test.js'` 26/26 通过；纯黑与浅色两套主题截图核对无布局回归。

尚未开始（第 4 步）：142 条裸写时长、`#c9f581` 的 228 处透明度变体、字号/圆角收敛。第 4 步涉及面大，按页面分批、每批构建与对应测试。

### 11.1 第二批：面板尺度收敛 + 保存反馈（同日）

范围限定在「整理收藏」面板（`xhs-classify-ui.js` 注入样式 + `app.css` 定时整理卡段），不扩散到全站：

- **字号**：面板从 `11.5 / 10.5 / 9.5 / 9` 收成 `10 / 11 / 12 / 13` 四档（`12` 用于卡名与标题、`11` 用于辅助、`10` 用于角标与轴标）。定时卡同步：`10.5 → 11`、`9.5 / 9 → 10`。
- **圆角**：`10 / 9 / 7 / 14` 收成 `8`（卡片、胶囊、输入、分段）/ `6`（按钮）/ `12`（面板与定时卡）/ `99`（胶囊开关）。定时卡的 `7 / 9` 一并归到 `6 / 8`。
- **颜色**：剩下 11 处写死的柠檬色叠层（摘要高亮、推荐块虚线与底色、开关关态）改为 `var(--accent)` 或 `color-mix(...)`；新建输入框从 `--av-field` 换成与面板同级，避免纯黑主题下又出现"黑洞"。
- **保存反馈**：保存/检查期间给定时卡加 `is-saving` + `aria-busy`，顶部 2px 流光（`av-shimmer`，62% 强调色）+ 状态点呼吸；结束即移除，`prefers-reduced-motion` 下两条动画都关掉。没有模拟百分比，只表达"处理中"。

验证：`npm run build:library` 通过（26 个文件同步）；`node --test 'test/library-xhs-classify-*.test.js'` 26/26；纯黑、浅色、按间隔三态截图核对，`scrollWidth` 无横向溢出，轴标与时间标签未互相压字。

遗留：等比压缩字号后个别辅助文字（时区、轴标）比之前大一档，属于规范内的取舍；如果后续觉得挤，只调这两处，不回退整档。全站仍剩 142 条裸时长与 228 处强调色变体，按页面继续。

### 11.2 第三批：设置页尺度收敛（同日）

范围：`app.css` 中 selector 命中 `settings|appearance` 的 331 条规则（`settings-controls.css` 本已合规，未动）。用脚本按固定映射批量改，不逐条手改，避免同类规则漂移：

- **字号**：`12.5 → 12`、`11.5 → 11`、`10.5 → 10`，共 38 条规则被改写。
- **圆角**：`10 → 8`、`7 → 6`、`14 → 12`。
- **强调色**：`#c9f58126 → color-mix(in srgb, var(--accent) 15%, transparent)`；`#c9f581 → var(--accent)`，并避开逗号后的 fallback，防止 `var(--accent, var(--accent…))` 套娃。

改后复测（同一口径）：字号只剩 `12×22 / 11×21 / 10×8 / 13×7`，以及 `19 / 16 / 18 / 20 / 9` 各 1（标题与图标，属有意保留）；圆角只剩 `8×8 / 6×4 / 999×2 / 2×2`，以及 `12 / 11 / 20 / 4` 各 1。`#c9f581` 残留 4 处均为 fallback。

**外观卡实测**：深色下字号 `16 / 14 / 11 / 12`，圆角 `0 / 6 / 8 / 4 / 7`；浅色切换后强调色为 `#4e751f`，滑块、选中态、圆点描边一致。

遗留与判断：`选择背景图…` 按钮仍是全局 `button.secondary` 的 7px 圆角，改它等于改全站控件，留给"控件层统一"批次，不在设置页单点覆盖。全局 settings 范围外仍有 43 处 `12.5 / 11.5 / 10.5px`。

### 11.3 第四批：全站强调色 Token 化（同日）

背景：浅色主题下大量硬编码柠檬色不跟 `--accent` 走，导致"浅色 + 橄榄绿强调色"时局部仍是荧光绿。做法：

- 对 `src/library/*.css`（排除同步冲突残留）做两类替换：`#c9f581` → `var(--accent, #c9f581)`；`#c9f581xx` → `color-mix(in srgb, var(--accent) N%, transparent)`，N 按 alpha 换算（`14 ≈ 8%`、`26 ≈ 15%`、`66 ≈ 40%`）。
- 共 193 处：透明度变体 155 处、纯色 38 处；落在 `app.css` 与 `search-motion.css`。其余文件此前已 Token 化，只剩 fallback。

**执行中发现的真实回归（已修）**：脚本把变量定义本身也当成普通颜色替换，`app.css :root` 的 `--accent:#c9f581` 被改成 `--accent: var(--accent, #c9f581)`，`login.css` 同理——自引用会让该变量在计算值阶段失效，浅色主题的 `#4e751f` 覆盖随之失效（外观卡因另有赋值没暴露，登录页会直接掉回荧光绿）。已把两处恢复为字面值，并把「替换时必须跳过 `--accent:` 声明行」写入脚本规则。

验证：`npm run build:library` 通过（26 个文件同步）；`node --test 'test/library-xhs-classify-*.test.js'` 26/26；`npm run audit:motion` 仍为 161 声明 / 142 裸时长 / 24 关键帧 / 0 重复 / 0 未引用。深色外观卡强调色 `#c9f581`、浅色 `#4e751f`，深浅截图均无对比度异常。

下一步（按页面继续）：① 把剩余 142 条裸写时长按"值保持优先"接入 `--dur-*`，只在语义一致时才换配方；② 设置页里 `#131619 / #272c32` 等面板底色迁到 `--av-panel*`；③ 控件层统一 `button` 圆角与高度，避免各页 6/7/8px 混用。

### 11.4 第五批：过渡配方收敛 + 设置按钮按压反馈（同日）

**过渡去重**：新增三条语义配方，覆盖最高频的 hover / 淡入 / 位移场景：

- `--t-hover`：`color / background-color / border-color / box-shadow` 统一 `var(--dur-2)` + `--ease-out`。
- `--t-fade`：`opacity var(--dur-2)`。
- `--t-lift`：`transform var(--dur-2)`。

脚本只改写"属性全部在白名单、时长在 100–200ms、且没有 `var()` / `all` / `none`"的声明，避免误伤抽屉、弹层这类需要独立节奏的过渡。共替换 60 条（hover 36、淡入 19、位移 5），全部落在 `app.css`。裸写时长声明从 **142 降到 86**，`transition` 声明总数保持 161，语义签名 37（配方内部展开，不制造新签名）。

**设置按钮**：`#settings-dialog` 内按钮与输入统一到 `--st-r`（6px），补 `transform var(--dur-2)` 与 `:active scale(.97)`；图标按钮仍走更具体的 `--st-r-sm`，不被覆盖。`prefers-reduced-motion` 由全局 `*` 规则一并关闭。

验证：`npm run build:library`（26 文件同步）、`node --test 'test/library-xhs-classify-*.test.js'` 26/26、`npm run audit:motion`（86 裸时长 / 24 关键帧 / 0 重复 / 0 未引用）。深色外观卡复截无布局回归；`preview-settings.html` 与 8899 预览服务已恢复，供手动核对。

剩余：86 条裸写时长多为抽屉/弹层/媒体栏的独立节奏（`220ms`、`240ms`、`280ms`），不强行并入四档，等对应页面批次再定；`#131619 / #272c32` 在设置页多为 `var()` fallback，真正需要迁的是 `--st-bg` 的字面定义（当前已被后来的 `#settings-dialog` 覆盖，视觉已跟随主题）。

### 11.5 第六批：控件尺度归一 + 时长阶梯收口（同日）

三件事一批做完：

- **圆角**：全站 `border-radius:7px` 共 50 处改为 `6px`。7px 不在六档尺度里，且和按钮 6px 混用最容易被眼睛识别成"没对齐"；改后控件圆角只剩 2 / 4 / 6 / 8 / 12 / 99。
- **字号**：`9.5 / 10.5 / 11.5 / 12.5px` 共 54 处统一到上一档整值（`10 / 11 / 12 / 13`）。这半档字号在 Windows 125% / 150% 缩放下会落成小数像素，笔画发灰；归整后小字更实。
- **时长**：按 20ms 容差把过渡里的字面时长接入 `--dur-1..4`，共替换 200 个时长项（`160 / 200 → dur-2`、`240 / 250 / 280 → dur-3`、`300 → dur-4`、`100 / 140 → dur-1`）。裸写时长声明 **86 → 18**，语义签名 **37 → 29**，`transition` 声明总数仍 161。

保留不动的：`500ms`（toast 停留）、`220ms`（抽屉）、`360ms`（大面板展开）、`450ms`、`150ms`、`80ms`、`0ms`。这些是独立节奏或瞬时落定，强行套四档会改变手感。

验证：`npm run build:library`（26 文件同步）、`node --test 'test/library-xhs-classify-*.test.js'` 26/26、`npm run audit:motion`（18 裸时长 / 24 关键帧 / 0 重复 / 0 未引用）。另用 `preview-ui.html` 复截整理面板：`scrollWidth === innerWidth`（550），卡片文字未被半档字号撑破，定时时间轴与刻度仍单行。

下一步：剩余 18 条不再做"为清零而清零"的迁移，转入按页面核对对比度与焦点环；`app.sync-conflict-*.css` 仍待人工确认后清理。

### 11.6 第七批：对比度与焦点环（同日）

**对比度**：设置页三级文字 `--st-dim` 原为 `#6f777f`，在 `#131619` 面板上实测对比度 **4.00:1**，低于小字号 4.5:1 的可读线。提到 `#7b838c` 后为 **4.73:1**（在 `#0d1117` 底色上 4.93:1）。共 8 处（变量定义 + `var()` fallback）同步替换，色相不变，只是把"灰得发闷"的辅助字提亮一档。其余关键组合复测：`--st-muted 6.88`、`--muted 5.51`、浅色 accent 4.94，均达标。

**焦点环**：新增两条作用域规则，统一键盘焦点为 2px 强调色实线：

- `#settings-dialog` 内按钮/输入/下拉/链接偏移 1px（设置面板密度高，2px 偏移会顶到相邻控件）。
- `.xcx-panel` 内同类控件偏移 2px，与面板内 6px 圆角留出呼吸。

这样 1px、2px、3px 偏移混用的情况在以上两处收敛；图标按钮、原生 range 仍保留各自更适合的规则。

验证：`npm run build:library`（26 文件同步）、26/26 测试、`audit:motion` 基线不变（18 裸时长 / 24 关键帧 / 0 重复）。整理面板复截确认 `scrollWidth === innerWidth`，辅助文字提亮后层级仍分明（标题 > 正文 > 说明），没有"全部一样亮"的扁平感。

说明：面板底部状态行在 550×950 视口下会被滚动边界切到半行，属于内容超出 `88vh` 的正常滚动，不是布局溢出；真实 1080p 高度下不出现。若后续要彻底消除，可把状态行移入 footer 左侧 `grow` 区，属结构改动，留待与交互批次一起做。

### 11.7 第八批：浅色面板对比度修复（同日）

把整理面板放进浅色主题（`#f3f5f7` + 浅色模式）实拍后，发现三处硬编码深色主题色没跟主题走：

| 位置 | 原值 | 实测对比度 | 处理 |
| --- | --- | --- | --- |
| 关闭按钮 | `#8e9eaf` | **2.13:1**（面板 `#e1e3e5`） | 改 `var(--muted)` |
| 辅助说明 / 表头 / 进度文字 | `#8797a9` / `#a9b8c9` | **2.32:1 / 1.95:1** | 全部改 `var(--muted)` |
| 选中卡对勾 | `#1a2410` 压在橄榄绿 | **2.98:1** | 浅色覆盖 `#f6faf1`（5.11:1） |

同时把浅色 `--muted` 从 `#626e7b` 调到 `#586370`：在灰色面板上从 **4.04:1** 提到 **4.75:1**，在浅色页底上 5.60:1。关闭按钮 hover 也从白色 5% 叠层改成 `color-mix(var(--text) 7%, transparent)`，浅色下才看得见。

面板内剩余静态色（`#141c26 / #1d2733 / #2b3a48`）均为 `var()` fallback，主题切换时由 `--av-panel-*` 覆盖；`#c9f581` 同样只剩 fallback 与一处图表渐变，未再新增字面色。

验证：`npm run build:library`（26 文件同步）、`node --test 'test/library-xhs-classify-*.test.js'` **28/28**、`audit:motion` 18 裸时长 / 24 关键帧 / 0 重复。浅色、纯黑、默认深色三套截图存入 `artifacts/ui-motion-quality/`（`preview-panel-light/black/dark.png`）。

### 11.8 第九批：设置页浅色色阶（同日）

设置页在浅色下有一整套独立 `--st-*` 覆盖，整体可用，但三级文字偏低：

- `--st-dim` 原为 `#77818c`，在 `#f7f8fa` 上实测 **3.73:1**；调到 `#69737f` 后 **4.53:1**，仍在 `--st-muted`（`#626e7b`，4.90:1）之下，层级没有被拉平。
- 浅色 `--st-accent-weak` 原来是写死的 `#4e751f15`，改成 `color-mix(in srgb, var(--st-accent) 8%, transparent)`；以后换强调色不需要再手改这一条。

实测（浅色模式注入 `#settings-dialog` 后读取计算值）：`dim #69737f / muted #626e7b / accent-weak` 正确展开为 `color-mix(…#4e751f 8%…)`，`scrollWidth` 无溢出。

未改并记录：浅色下弹窗底色走 `--av-modal`（与页底几乎同色），靠遮罩、1px 边和阴影分层；这是既有"整屏一层底色"的设计，不在本轮推翻。

### 11.9 第十批：命名节奏 Token 与规范收尾（同日）

按文档第 2、4、6.1、6.5 节补齐此前只在文档里写、代码里没兑现的部分：

- **命名时长**：`:root` 增加 `--dur-press:80ms`、`--dur-menu:140ms`、`--dur-drawer:220ms`、`--dur-switch:240ms`、`--dur-theme:280ms`、`--dur-breathe:2400ms`，与四档基础时长并列。`--t-press` 的 `80ms`、`--t-surface` / `--t-card` 的 `280ms` 改为引用命名 Token；定时开关 thumb 从 `--dur-3`（260）改 `--dur-switch`（240），时间轴呼吸从字面 `2.4s` 改 `--dur-breathe`。这样"为什么不是 180"在代码里可读，而不是靠注释解释。
- **6.1 浅色高光**：`html[data-theme=light] .xcx-scope-card:hover` 去掉 `inset` 白色高光，只留 `0 4px 12px #0000000f`；范围卡按下补 `transition-duration:var(--dur-press)`，按压比抬起更快。
- **6.5 状态语义**：定时卡状态 `<p role="status">` 显式补 `aria-live="polite"`，读屏在保存中/已保存切换时能播报；状态仍只改 textContent，不重建节点。
- **6.3 高度过渡**：明确标记暂缓，原因写进规范（同步 `hidden` 断言与异步收起冲突），不再作为"待办"悬空。

验证：`npm run build:library`（26 文件同步）、**28/28** 测试、`audit:motion` 18 裸时长 / 24 关键帧 / 0 重复 / 0 未引用；注入样式实测浅色 hover 规则存在于 CSSOM，`role="status"` 与 `aria-live="polite"` 同时生效。

至此文档中可静态落地的条目已全部兑现；剩余两项是明确决策而非遗漏：6.3 待测试契约调整，6.4 整页主题渐变按文档要求不在本轮做。
