// 换档闸门的语义自检：手势中禁升档、降档永远放行、非手势时正常升档。
// 纯函数判定（resolveGatedImageLOD），不启动浏览器。
require('./register-typescript.cjs');

const assert = require('node:assert');
const {
  resolveGatedImageLOD,
  setImageLODGestureActive,
  isImageLODGestureActive,
  resetImageLODGateForTesting,
} = require('../utils/imageProxy.ts');

const tier = (name, src) => ({ tier: name, src: src || `${name}.jpg` });

// 1) 手势中：升档被压住，保持原档
{
  const got = resolveGatedImageLOD(tier('standard'), tier('thumbnail'), { gestureActive: true });
  assert.equal(got.tier, 'thumbnail', '手势中不允许升档');
}

// 2) 手势中：降档立即放行（画面变省，不会变糊得更多）
{
  const got = resolveGatedImageLOD(tier('thumbnail'), tier('standard'), { gestureActive: true });
  assert.equal(got.tier, 'thumbnail', '降档不该被手势压住');
}

// 3) 非手势：升档正常放行
{
  const got = resolveGatedImageLOD(tier('standard'), tier('thumbnail'), { gestureActive: false });
  assert.equal(got.tier, 'standard', '手势结束后应升档');
}

// 4) 没有历史档位时直接采用计算结果
{
  const got = resolveGatedImageLOD(tier('original'), null, { gestureActive: true });
  assert.equal(got.tier, 'original', '首次判定不该被压');
}

// 5) 源没变时不产生无意义切换
{
  const got = resolveGatedImageLOD(tier('standard', 'same.jpg'), tier('thumbnail', 'same.jpg'), { gestureActive: false });
  assert.equal(got.src, 'same.jpg');
}

// 6) 模块级标志跟随手势翻转；不传参数时以标志为准
{
  resetImageLODGateForTesting();
  setImageLODGestureActive(true);
  assert.equal(isImageLODGestureActive(), true);
  assert.equal(resolveGatedImageLOD(tier('standard'), tier('thumbnail')).tier, 'thumbnail', '标志生效时应压住升档');
  setImageLODGestureActive(false);
  assert.equal(isImageLODGestureActive(), false);
  assert.equal(resolveGatedImageLOD(tier('standard'), tier('thumbnail')).tier, 'standard', '标志复位后应放行');
}

console.log('image lod gate checks: ok (手势禁升档 / 降档放行 / 结束后补档 / 标志跟随)');
