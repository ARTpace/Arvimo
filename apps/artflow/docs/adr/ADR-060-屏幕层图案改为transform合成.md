# ADR-060 屏幕层图案改为 transform 合成

## 背景

用户反馈「放大加载高清大图后很卡」。纹理档位修完后（ADR-059 / 本地图 pw 折算）仍然卡，于是用 headless Chrome + CDP tracing 复刻画布的每帧结构做对照实验。

## 测量（headless Chrome，1440×900，2.5s 连续缩放手势，trace 里的 RasterTask 累计）

| 场景 | RasterTask 累计 | 栅格任务数 |
| --- | --- | --- |
| 1024 纹理 + 点阵/网格每帧重画（当时的实现） | **6827 ms** | 11244 |
| 1024 纹理 + 点阵/网格完全不重画 | **678 ms** | 3722 |
| 只有点阵/网格每帧重画（无图片） | **6683 ms** | 8488 |
| 256 纹理 + 点阵每帧重画 | 6740 ms | 11368 |
| 1024 纹理 + 点阵每帧重画，放大到 8 倍 | 7755 ms | 12154 |
| **新方案：图案量化 + transform** | **1222 ms** | 4681 |
| **新方案，放大到 8 倍** | **1481 ms** | 6384 |

结论：**九成栅格预算花在每帧重画整屏点阵/网格上，与图片纹理大小无关**。所以「纹理降档」在观感上几乎无效，用户的「加载高清大图就卡」其实是同一条每帧重绘在起作用（大图只是让内存/解码压力叠加）。

## 决策

`paintScreenLayer` 不再每帧写 `background-size` / `background-position`（每次改动都触发整层图案重绘）。改为：

1. 图层尺寸在 `CanvasBackground` 里固定为 `-20%` 起、`140%` 宽高，`transform-origin: 0 0`，`will-change: transform`；
2. 图案尺寸只按 1.25 倍档量化（`worldStep × q`），离开 `[0.8, 1.25]` 区间才重设一次；
3. 每帧只写 `transform: translate3d(pan + 0.2×视口, …) scale(zoom/q)`，由合成器拉伸已有栅格 —— 复用 ADR-051 记录的「连续微小 scale 变化走延迟重光栅」；
4. 层左上角在 `(-0.2W, -0.2H)`，图案原点要落回世界原点，所以 translate 补 `+0.2W / +0.2H`。

## 代价与已知边界

- 图案在缩放全程由 GPU 拉伸，点阵/网格会短暂偏软，停下后按最终档重栅格回清晰；点阵本身是装饰，可接受。
- 量化档切换瞬间图案尺寸会跳一次（1.25 倍内），因图案原点固定在层左上角，不会整体错位。
- 未改相机 `<g>` 的每帧重栅格（ADR-051 已证伪合成层路线）。这条是下一层上限：无图片时仍有约 1.2s/2.5s 的栅格开销。

## 复验

- `npm run typecheck`、`check:camera-compositing`、`check:renderer-ssr`、`check:image-lod-medium`、`check:image-lod-budget`、`check:viewport-culling`、`check:wheel-zoom` 全过。
- 真机（WebView2）尚未复测：需要用户在缩放时观察 HUD 的掉帧计数，或用同一套 trace 口径再跑一次。
