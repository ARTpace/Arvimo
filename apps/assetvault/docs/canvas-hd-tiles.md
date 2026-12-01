# 本地图片高清瓦片与交互性能

2026-11-24。代码已构建并同步桌面前端；**完全无卡顿的验收尚未通过**。

## 已实现

- 本地已索引图片使用 128/256/512/1024 预览，屏幕需求不超过 128px 时使用 128 总览纹理；放大后自动恢复合适精度，不增加操作步骤。
- 屏幕需求达到 512px 时提前准备元数据；超过 1024px 后，以 80ms 节流规划可见区域的 512px 无损 WebP Deep Zoom 瓦片，不再等待停手。瓦片直接由 Worker 下载和解码，16ms 合成调度，就绪后立即替换。覆盖 2K/4K 至源图原生尺寸；DZI 各级按源尺寸减半，不保证长边恰好 2048/4096。
- 瓦片整数网格合成，避免分数缩放接缝；透明底图用 evenodd 几何裁剪挖去覆盖区域，避免重复 alpha 混合与整图 alpha mask。
- 停手结算不再清空已就绪元数据和仍可复用的瓦片；没有变化的瓦片集保持引用，避免重复合成。
- 解码、合成移到独立 OffscreenCanvas Worker；全画布最多一个合成任务，任务内最多两个并发解码，取消时终止 Worker，15 秒超时。结果以 ImageBitmap 所有权转移到 bitmaprenderer，主线程不再复制整幅合成图。
- 相机 live transform 继续每帧直接更新；React 裁剪/LOD 的 store 快照通过 useDeferredValue 延后处理，避免同步外部订阅占满输入线程。已有 overscan 与 live 裁剪保持生效。
- 服务端 PNG 缩略图优先使用异步 sharp；文档 reconcile 统一本地 preview/medium/thumbnail 的 pw=1024/512/256，避免回到整张原图解码。

## 有界资源与适用范围

仅处理同源已索引的 /api/local/file、/api/local/thumb 图片；远端和 data/blob 图片保持已有路径。每张高清图片最多 48 块瓦片，高清需求 DPR 上限 2。原生单瓦片 RGB 与 alpha 通过像素测试，缩小层级会重采样。

服务端首次生成仍需读取整张源文件并生成金字塔：串行构建、最多 4 个排队任务、单任务 120 秒超时；完成后才发布 ready.json。独立瓦片缓存约 1GiB，清空缩略图缓存会一起清除；设置页原有缩略图统计暂不包含这一预算。

## 本轮定位证据

1. 旧 alpha mask 版本 PNG 补高清曾出现 354–382ms 帧间隔；单次 drawImage 计时不足 1ms，不能据此排除浏览器延迟执行。
2. 几何裁剪的暖瓦片样本 PNG 最长 27.5ms；另一次冷/并发样本仍有 166.9ms，不能用最好一轮作为稳定保证。
3. 桌面真实 WebView2 trace 记录到主线程单任务约 40.5ms，内部连续 Decode Image(WebP)；两次 RunMicrotasks 约 46ms。这支持将延迟解码与合成移出主线程。
4. 顶层 Long Animation Frame 的函数位置定位到 viewport-store 发布和 endWheelGesture：约 35–71ms 同步脚本。改为延后裁剪后，最后一轮平移不再出现 >50ms 帧。

## 闪黑修复前的千图基线

数据：[canvas-stress-results/before-flash-fixes.json](canvas-stress-results/before-flash-fixes.json)。1600×948 画布、DPR 约 1，显示刷新约 144Hz。1000 个独立 URL 和编号像素，底图为实际 12580×12000 JPG 与 16000×12000 PNG；**不是 1000 张不同原图的磁盘冷解码**。

本轮浏览器代理 URL 带独立 run，避免跨轮缓存的 SVG load 事件漏记；服务端代理与两张金字塔已暖缓存。首次总览 1157ms，暖恢复 2482ms，首次高清出现 206ms（暖金字塔），PNG 文档切换单独计时 106ms。server 字段为本次服务器多轮累计，不能当作单轮下载量。

| 场景 | rAF 平均 FPS | P95 | 最长帧间隔 | >50ms |
| --- | ---: | ---: | ---: | ---: |
| 千图静止 | 141.9 | 7.4ms | 14.2ms | 0 |
| 首次放大 | 120.2 | 14.1ms | 62.7ms | 2 |
| 局部连续平移 | 122.5 | 14.0ms | 48.3ms | 0 |
| 缩回千图总览 | 116.5 | 14.1ms | 90.2ms | 2 |
| 暖缓存往返缩放 | 120.7 | 14.0ms | 97.0ms | 1 |
| PNG 补高清 | 138.9 | 7.4ms | 21.1ms | 0 |

errors 为空，PNG 显示 20 块瓦片，累计未请求客户端整张原图。JS 堆离散采样最高约 81MiB，不包含浏览器解码内存与显存。rAF 帧间隔不是 GPU 呈现帧率。最终高清画面见 [截图](canvas-stress-results/final-hd.jpg)。

桌面已刷新到最终资源，用原有两张巨图执行缩小、放大并检查画面；仍观察到约 69.5ms 最差帧。桌面没有完成相同千图负载复测。原桌面诊断 trace 保存于 canvas-stress-results/desktop-zoom-trace.json.gz（含本地截图和路径，不应公开上传）。

## 前一轮验证记录

通过：typecheck、check-image-detail、check-viewport-transient、check-renderer-ssr、前端 build、桌面资源同步，以及 library-image-detail / library-thumb-sharp 共 12 个测试。未运行全量测试。

高清补齐、平移的明显阻塞已降低，但缩放仍有 63–97ms 长帧；最后样本这几段长帧仅有 0–23ms 可归因脚本，剩余可能涉及浏览器原生、栅格、合成或线程调度，现有证据不足以唯一归因。不能声称已经零卡顿，也不能直接认定 WebGL 一定解决。


## 缩放闪黑与功能回归修复（2026-11-24）

本轮修复的是已确认的切换空档，不把闪黑与所有长帧混为一谈：

- 本地图片在跨越 1024px 阈值时保持相同的 ImageDetailLayer / preview DOM 路径，高清就绪时也不再重挂底图。
- Worker 结果先转移到离屏准备的 HTMLCanvasElement；转移成功后才提交几何裁剪，并在布局阶段替换显示节点。不再修改正在显示的 Canvas 宽高，不再先清空旧画面。上下文不可用或转移失败时继续显示旧图。
- 高清层更新时保留上一份完整画面；透明度仍通过几何裁剪处理，另加透明命中矩形恢复选择、拖动和双击定位。
- 裁剪按 SVG meet 留白与原图尺寸计算源像素，优先读取原图，生成新的 256/512/1024 派生图与裁剪原图；去掉旧 assetId / assetRef / albumUid，避免保存或缩放时恢复成旧图片。
- 下载优先 originalHref；背景网格只在有限图层即将露边时重新定位相位，保证大幅正负平移、缩放和网格尺寸修改后仍覆盖视口。

当前接线文件：ImageDetailLayer.tsx、CanvasElement.tsx、useElementActions.ts；新增纯逻辑 image-editing.ts / canvas-screen-layer.ts 及 check-canvas-image-fixes.cjs。

回归通过：typecheck、前端 build、桌面资源同步、check-canvas-image-fixes、check-image-detail、check-image-preparation、check-camera-compositing。新检查覆盖裁剪原图坐标与留白、派生图和存档身份、原图下载选择、转移失败回退，以及 360 组背景相位/视口覆盖场景；小幅平移不会逐帧重画背景。

此前千图浏览器回归见 [before-detail-latency.json](canvas-stress-results/before-detail-latency.json)：底图节点重建 0 次、空高清显示层 0 次、图片错误 0；PNG 显示 20 块瓦片，中心命中 image501，并实际点击验证出现选中操作入口。原图整图请求为 0。PNG 补高清最长帧 30.3ms；缩放仍出现最长 109.2ms，因此不能宣称卡顿已全部解决。DOM 检查也不等同于逐帧 GPU 像素录制。

## 高清延迟与边缘剔除优化

高清规划不再被连续相机输入无限推迟，移除主线程准备队列与 Worker 的重复下载/解码。保持稳定预览层和原子替换，避免恢复闪黑路径。

卡片在屏外 320px 提前显示、480px 后隐藏，查询当前与目标视口的并集；缩小方向的 React 发布间隔降为 80ms，并可抢占先前 250ms 定时器。操作入口和点击次数不变。

本轮前台浏览器千图样本见 [latest.json](canvas-stress-results/latest.json)，截图见 [detail-latency-fixed.jpg](canvas-stress-results/detail-latency-fixed.jpg)。暖缓存 JPG 高清在最后一次滚轮后 135ms 出现，PNG 场景开始后约 187ms 出现；视口内卡片挂载/卸载均为 0，预览节点替换、空高清层、图片错误均为 0。连续放大/缩回总览 P95 均为 12.2ms，平移 P95 为 18.2ms。

暖缓存往返仍有一次 121.2ms 长帧，首次金字塔构建仍可能等待。本轮为两张巨图派生的 1000 个独立 URL，非 1000 张不同源图冷解码；数据来自浏览器 rAF，未在桌面 WebView2 执行同负载，也不能与不同缓存条件的历史结果计算提升倍数。视口内突变统计仅覆盖本轮无旋转样本。后台节流作废轮另存 invalid-background-throttled.json。

已通过高清调度、剔除、相机发布、合成和瓦片相关检查，以及 typecheck、build；桌面前端资源已同步。

截图：[高清点击验证](canvas-stress-results/flash-fixed-selection.jpg)。桌面前端已同步，现有已打开画布需刷新页面/重开画布加载新资源；本轮未在桌面 WebView2 重新执行相同千图测试。常用操作路径不增加点击。
