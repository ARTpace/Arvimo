# 画布卡片 UI 规范（Card UI Spec）

所有画布卡片共用一套外壳语言，避免"每张卡各做一套"。原语实现见
`apps/artflow/components/cards/card-ui.tsx`，改新卡前先看这里。

## 四条硬规则

1. **类型徽标只做中性描边**：`CardBadge`，9px 大写、字距 0.08em、颜色 `--bp-text-muted`、边框 `--bp-border`。不填色、不用强调色描边、不用渐变。
2. **卡片操作默认隐藏**：`cardActionsClass(revealed)`，hover / 键盘聚焦 / 选中时才淡入。按钮尺寸锁 24px，图标 13–14px 线性，不用 emoji。
3. **底栏统计默认不可见**：`CardFooter`，惰性信息（字符数、行数、MIME、polys）hover 才出现；卡片核心控件（字号滑杆、翻页）可以常驻。
4. **强调色只用于"当前操作"**：播放键、选中态、当前页、激活开关。标题、徽标、次要文字一律 `--bp-text-primary` / `--bp-text-muted`。

## 结构

```
[36px 表头] 徽标 · 标题(13px semibold) · 右侧操作组
[内容区]    卡片各自的正文 / 预览 / 编辑器
[底栏]      惰性统计（hover 才出），可省略
```

- 表头固定 36px 高、横向 padding 12，`border-b: --bp-border`。
- 内容区外边距 12，卡片内部**不再套第二层边框**（一层卡边框足够）。
- 圆角 `--bp-radius-card`，阴影统一 `0 10px 30px rgba(0,0,0,0.38)`。
- 背景 `--bp-card-bg`，正文 `--bp-text-primary`，次要 `--bp-text-muted`。

## 已统一的卡片

阅读器、Markdown、音频、代码、字体、书签、通用文件、3D 模型、漫画、插件节点。

- 3D 卡：五个视图控制（自动旋转/线框/环境/重置/全屏）走 `cardActionsClass`，左下 polys 胶囊 hover 才出；嵌入模式（assetvault iframe）那条分支同样使用本规范。
- 漫画卡：底部控件压成一行（单页/双页、开向、上一页—滑杆—下一页），提示文案降为 tooltip。
- 视频卡：使用原生控件，没有自绘装饰，不套表头。

## 皮肤接入

强调色走 `--bp-card-accent-<type>`（`audio` / `3d` / `code` / `reader` / `markdown` / `bookmark` …），
未定义时回落 `--bp-accent`。皮肤系统自动写这些变量，卡片侧不写死颜色。

## 不要做的事

- 不要在卡里加模糊光斑（`blur-2xl` 圆斑）、`backdrop-blur-xl`、假窗口红黄绿点。
- 不要给类型徽标配渐变色或六种不同色相。
- 不要把"统计信息"常驻在底栏。
- 不要用 emoji 当图标（🖍️ 📥 📋 ⚠️ …）；用 `BpIcon` 或内联 SVG。
