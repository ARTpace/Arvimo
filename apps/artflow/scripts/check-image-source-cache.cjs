// 来源地址解析的缓存行为自检：重复查询不得再构造 URL 对象。
// 平移期间每个可见元素的 memo 比较器都会查这两条路，缓存失效会把每帧变成上千次 URL 解析。
require('./register-typescript.cjs');

const assert = require('node:assert');

const RealURL = globalThis.URL;
let constructed = 0;
globalThis.URL = class CountingURL extends RealURL {
  constructor(...args) {
    constructed += 1;
    super(...args);
  }
};

const { detailBase, overviewSource, detailPreviewSource } = require('../utils/image-detail.ts');

const sources = [
  '/api/local/thumb?root=/a&rel=b1.jpg&pw=1024',
  '/api/local/thumb?root=/a&rel=b2.jpg&pw=1024',
  '/api/local/file?root=/a&rel=b3.jpg',
  '/api/local/file?root=/a&rel=b4.jpg',
];

// 1) 首次解析：每个来源恰好构造一次 URL
for (const src of sources) detailBase(src);
assert.equal(constructed, sources.length, '首次解析应每个来源构造一次 URL');

// 2) 重复解析：命中缓存，不再构造 URL（这就是平移期间的热路径）
for (let i = 0; i < 500; i += 1) for (const src of sources) detailBase(src);
assert.equal(constructed, sources.length, '重复调用必须命中缓存');

// 3) 结果本身仍然正确
assert.equal(detailBase(sources[0]), '/api/local/detail-INFO?root=%2Fa&rel=b1.jpg');
assert.equal(detailBase(sources[2]), '/api/local/detail-INFO?root=%2Fa&rel=b3.jpg');

// 4) 缩略图 <=128 屏幕像素时换 pw=128，且同样只解析一次
const before = constructed;
const small = overviewSource(sources[0], 96);
assert.match(small, /pw=128/, '小卡片应降到底图');
for (let i = 0; i < 500; i += 1) assert.equal(overviewSource(sources[0], 96), small);
assert.equal(constructed, before + 1, 'overviewSource 重复调用必须命中缓存');

// 5) 大卡片不换档，直接返回原地址
assert.equal(overviewSource(sources[0], 200), sources[0]);

// 6) 非本地端点（外链、data URL）返回 null，且负结果也被记住
const external = 'https://example.com/photo.jpg';
assert.equal(detailBase(external), null);
const externalBefore = constructed;
for (let i = 0; i < 200; i += 1) assert.equal(detailBase(external), null);
assert.equal(constructed, externalBefore, '非本地端点不该在热路径上反复解析');
assert.equal(detailBase('data:image/png;base64,AAAA'), null, 'data URL 必须直接拒绝');

// 7) 放大到高清还没就绪时，过渡底图升到 2048（小尺寸不升，避免白下两倍体积）
assert.equal(detailPreviewSource(sources[0], 1200), null, '中等尺寸不该升 2048');
const big = detailPreviewSource(sources[0], 3200);
assert.match(big, /pw=2048/, '大尺寸应换成 2048 过渡底图');
const beforeBig = constructed;
for (let i = 0; i < 200; i += 1) assert.equal(detailPreviewSource(sources[0], 3200), big);
assert.equal(constructed, beforeBig, '过渡底图同样必须命中缓存');

globalThis.URL = RealURL;
console.log('image source cache checks: ok (首次解析一次 / 重复命中 / 负结果缓存 / 小卡降档 / 过渡底图)');
