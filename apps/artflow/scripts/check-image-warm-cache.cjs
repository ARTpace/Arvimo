// 预热/就绪探测的行为自检：探测元素必须复用，手势期间不得发起预热解码。
require('./register-typescript.cjs');

const assert = require('node:assert');

// 极简 Image 替身：记录构造次数，src 赋值后立即视为已加载。
let constructed = 0;
let generatedSrc = 0;
class FakeImage {
  constructor() {
    constructed += 1;
    this.complete = false;
    this.naturalWidth = 0;
    this._src = '';
    this.decoding = '';
  }
  set src(value) {
    this._src = value;
    this.complete = true;
    this.naturalWidth = 64;
  }
  get src() {
    return this._src;
  }
  removeAttribute() {
    this.complete = false;
    this.naturalWidth = 0;
  }
}
globalThis.Image = FakeImage;
const src = () => `https://example.test/${(generatedSrc += 1)}.jpg`;

const { isImageSourceReady, warmImageSources } = require('../utils/imageWarmCache.ts');

// 1) 同一 URL 反复探测，只构造一个探测元素
const a = src();
for (let i = 0; i < 500; i += 1) assert.equal(isImageSourceReady(a), true);
assert.equal(constructed, 1, '同一 URL 的重复探测必须复用同一个元素');

// 2) 不同 URL 各一次
const b = src();
isImageSourceReady(b);
isImageSourceReady(b);
assert.equal(constructed, 2, '不同 URL 各自只探测一次');

// 3) 手势期间预热被整体跳过
const before = constructed;
const pending = Array.from({ length: 20 }, src);
warmImageSources(pending, { gestureActive: true });
assert.equal(constructed, before, '手势期间不得发起预热解码');

// 4) 非手势时照常预热，且重复预热不会重复构造
warmImageSources(pending.slice(0, 5));
const afterWarm = constructed;
assert.equal(afterWarm, before + 5, '非手势时应正常预热');
warmImageSources(pending.slice(0, 5));
assert.equal(constructed, afterWarm, '重复预热命中的是缓存，不重新构造');

// 5) 大 data URL / blob 不做探测（避免整块重解码）
const thirdPartyBefore = constructed;
assert.equal(isImageSourceReady(`data:image/png;base64,${'A'.repeat(600 * 1024)}`), false);
assert.equal(isImageSourceReady('blob:https://example.test/abc'), false);
assert.equal(constructed, thirdPartyBefore, '大 data URL 与 blob 不该被探测');

console.log('image warm cache checks: ok (探测复用 / 手势不预热 / 重复预热命中 / 大源不探测)');
