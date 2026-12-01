# ADR-059：引用图四档纹理——宿主按 `w` 出图，画布按屏幕像素选档

- **状态**：accepted
- **日期**：2026-11-23
- **关联**：ADR-049（中档纹理预算，保留部分）、ADR-051（相机载体回退到 `<g>`，每帧重栅格）、ADR-036（多级 LOD）

## Context

主人反馈：**"画布会出现很明显的卡顿，图片越大越卡"**。

ADR-051 之后相机变换挂在 SVG 内层 `<g>` 上，Chromium 不给 SVG 子元素建合成层，
所以 pan/zoom 每一帧都要重栅格化整片可见内容；成本 ≈ 纹理字节 + 覆盖的屏幕像素。
这条对"图越多越卡"成立，对"单张越大越卡"同样成立 —— 纹理本身变贵了。

而 ADR-049 留下的对冲（256/512/1024 三档）只在画布自己的导入管线里生成。
从资产库拖进画布的图走 `assetvault:import-refs` → `App.importReferences()`，
落元素时只写 `href: ref.src`，没有 `thumbnailHref / mediumHref / originalHref`，
也没有 `originalPixelWidth/Height`，LOD 永远选"标准档"，标准档就是 `ref.src` 本身。

`ref.src` 的真实尺寸又有两处错位：

1. 平台/远程资产走 `/api/image?url=…`（不带 `card`/`full`），服务端回的是**原图**
   （8MB 上限，1920~4K 常见）。一张 4096×4096 解码后 ≈64MB 纹理，几十张铺一屏，
   每次缩放都在为这几十份大纹理付费。
2. 本地文件走 `/api/local/thumb`，但该端点**忽略 `w` 参数**、固定输出 384
   （`LIST_THUMB_SIZE`）。于是本地图"小而糊"，远程图"大而卡"，正好是主人描述的形状。

## Decision

### 1. 两个出图端点接受 `pw`（preview width）

为什么不是 `w`：`/api/local/thumb` 的 `w` 是历史遗留、**故意忽略**的，列表卡片靠"固定 384"
守住内存预算（`library-file-organizer-api.test.js` 用断言锁死了这条契约：换 `w` 必须出同一张图）。
画布需要"按档位要尺寸"，又不该把这扇门对列表网格打开，所以另开一个只服务画布的 `pw`。

- `/api/local/thumb`：`pw` 夹在 128–2048，未传仍是 `LIST_THUMB_SIZE(384)`；
  `thumbFor` 本来就按宽度分 key 缓存，改的是"认不认这个参数"，不是缓存结构。
- `/api/image`：新增 `pw`（与 `card` 互斥）。回源后由 `imageThumbnail(bytes,pw)` 缩放成 webp，
  结果按 `wanted|rendition|pw{width}` 进磁盘缓存，之后同宽请求不再回源。
  缩放请求的源上限放宽到 24MB（4K PNG 常在 15MB+，8MB 截断后 sharp 直接解不开）；
  卡片缩略图仍守 8MB。
- `card-thumbnail.mjs` 的 384 逻辑收敛成 `imageThumbnail(bytes, 384)`，卡片行为不变。

### 2. 宿主给四档地址

`image-src.js` 新增 `sizedThumbSrc(raw, width, {full})`：
- 远端地址 → `/api/image?url=…&pw=…`；
- 同源 `/api/local/thumb`、`/api/image` → 用 URL API **覆盖**已有的 `pw/full/card/w`
  （追加会出现两个 `pw`，服务端只认第一个；`w` 留着只会让同一个来源出现两条不同 key 的缓存）；
- `blob:`/`data:` 原样返回。

`resolveCanvasAsset(uid)` 用 `CANVAS_TIERS()` 输出：

| 字段 | 档位 | 用途 |
|---|---|---|
| `src` | ≤1024 | 画布 `href`（标准档） |
| `thumbnail` | ≤256 | 远景 / 拖动中占屏很小 |
| `medium` | ≤512 | 一屏几百张的主力档 |
| `original` | 原图 | 只在 1:1 以上且准入预算允许时换 |
| `pixelWidth/Height` | 原图像素 | 准入预算按它算 |

### 3. 通道与落元素透传

`assetvault:import-refs` 的 ref 增加 `thumbnailSrc / mediumSrc / originalSrc / pixelWidth / pixelHeight`；
`App.importReferences()` 写进 `ImageElement` 的 `thumbnailHref / mediumHref / originalHref`。

**原图档只在像素宽高已知时才启用**：`estimateOriginalDecodedBytes(0,0)` 会算成 0 字节，
把 4K 原图当 1024 档塞进 128MB 预算里，几张就爆。宽高缺失就维持原来的"最大 1024"。

旧宿主只传 `src` 时这些字段全空，LOD 自动退回"只用 href"的老行为 —— 向后兼容。

## Consequences

- 4K 封面从 64MB 纹理降到 1024/512/256 三档（4MB/1MB/0.25MB），
  标准档的显存约为原来的 1/16，远景再低一个数量级；"图片越大越卡"的斜率被压平。
- 本地引用图第一次拿到 >384 的清晰度（放大不再糊），且远景反而更省。
- 首次导入每张图最多三次回源（每个宽度一份缓存），之后命中磁盘缓存；
  代价是一次性的，换来的是之后每一帧都便宜。
- 未改动 `tools-canvas`（默认禁用）、相机载体、crop 与合成层方案 —— ADR-051 的结论不重开。

## 验证

- `npm run typecheck`、`vite build`、`scripts/build-library.mjs` 全过。
- `check:image-lod-medium`、`check:image-lod-budget`、`check:bulk-image-safety` 全过。
- `imageThumbnail` 实测：2000×1500 PNG → 256/512/1024 webp，比例保持。
- `sizedThumbSrc` 实测：本地地址覆盖 `w`→`pw`、保留 `full=1`；远端地址产出 `/api/image?pw=…`；
  同源代理地址去掉 `card` 换成 `pw`。
- `test/library-canvas-tier-src.test.js`（10 项）：档位 URL 覆盖规则、老画布升级幂等、
  data URL/非图片资产不被动；`library-file-organizer-api.test.js` 原样通过（`w` 仍固定 384）。
- **真机帧率未验证**（本环境无 GUI 授权）：用性能监测 HUD 的「排查」页做隐藏排除法，
  或直接对比导入同一批 4K 图前后的 FPS。
