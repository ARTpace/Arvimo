# 发现页 → 画布：线上结果直接铺进画布（A 阶段）

**目标**：把「在发现页搜一个词 → 结果进画布 → 在画布上继续整理」这条路打通，不要求先把线上结果入库。

## 为什么可以不入库

画布元素存的是 `{uid, src}` 二选一（`canvas-store.js` 的 normalizeElement 要求至少有一个），
`artflow-embed.addAssets` 见到 `item.src` 就直接用、不再回资产目录解析。
所以线上结果只要能给出一条可显示的地址，就能直接落进画布，uid 留空即可。

## 改动

- `src/library/canvas-refs.js`（新增）：结果卡 dataset → 画布引用。
  - 图片：`/api/image?url=` 三档（1024 / 512 / 256 / 原图）。
  - 视频 / 音频：`/api/video`、`/api/audio` 代理；视频封面单独一档进 `thumbnail`。
  - 字段名对齐 `artflow-embed.addAssets` 的读法（`src / thumbnail / medium / original / pixelWidth / pixelHeight`），
    多一层自有命名会在桥接处静默丢档位。
  - 带上卡面的 `data-w / data-h`：画布拿到像素尺寸就不必再探一次图。
- `src/library/app.js`：搜索面板新增「铺进画布」，取当前这屏结果前 30 张（按 `类型+地址` 去重）。
- `src/library/index.html` + `app.css`：按钮挂在搜索表单下方右对齐。
  **没有加进表单**——两列布局是既有契约（`test/library-ai-breakdown-button.test.js` 明写"表单不再摆三列"）。
- `test/canvas-refs.test.js`：8 条断言，覆盖档位、视频/音频识别、同源与内联不二次代理、空地址返回 null、选中过滤与去重。

## 边界

- 3D 模型、材质、HDRI 不上画布：它们没有可直接显示的媒体地址，要进画布得先入库拿缩略图。
  批量铺的是"看得见的卡"，点一次跳空卡没有意义。
- 发现页**没有框选**：`range-select.js` 的 `state.route!=='library'` 把选择限定在资产库路由，
  所以这里不做多选，直接取当前这屏。
- 同一屏重复点会重复导入，画布侧按 `assetRef.uid` / `href` 去重（uid 为空时靠 href）。

## 下一阶段（B）

框选 + 关键词、连线两端打标签、放大镜点特征，三种交互都落在画布内（`apps/artflow`）。
布局数学已在 `apps/artflow/utils/text-organize.ts`（`itemsInFrame / layoutIntoFrame / layoutAlongAxis / keywordScore`），
B 阶段要补的是画布内的关键词输入与「从画布直接发起平台搜索」的通路。