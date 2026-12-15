import test from 'node:test';
import assert from 'node:assert/strict';
import {refFromDataset, mediaTiers, collectSelectedRefs} from '../src/library/canvas-refs.js';

// 发现页结果 → 画布引用的契约：画布只存 URL，所以这里只需要保证
// 「有地址就能成引用、没有地址就别塞空卡、档位字段对得上 artflow-embed 的读法」。

test('远端图片走 /api/image 三档代理，字段与画布桥一致', () => {
  const ref = refFromDataset({url: 'https://img.example.com/a.jpg', title: ' 黄昏 ', platform: 'pixiv', w: '1600', h: '900'});
  assert.ok(ref);
  assert.equal(ref.kind, 'image');
  assert.equal(ref.uid, '');
  assert.match(ref.src, /^\/api\/image\?url=/);
  assert.ok(ref.src.includes('pw=1024'), 'src 是标准档');
  assert.ok(ref.thumbnail.includes('pw=256'));
  assert.ok(ref.medium.includes('pw=512'));
  assert.ok(ref.original.includes('full=1'));
  assert.equal(ref.name, '黄昏');
  assert.equal(ref.platform, 'pixiv');
  assert.equal(ref.pixelWidth, 1600);
  assert.equal(ref.pixelHeight, 900);
  assert.equal(ref.pageUrl, 'https://img.example.com/a.jpg');
});

test('没有 url 时退回缩略图，也能成引用', () => {
  const ref = refFromDataset({thumb: 'https://img.example.com/t.jpg'});
  assert.ok(ref);
  assert.ok(ref.src.includes('t.jpg'));
});

test('视频按声明或扩展名识别，src 走 /api/video，封面单独一档', () => {
  const declared = refFromDataset({type: 'video', url: 'https://x/page', play: 'https://cdn/v.mp4', thumb: 'https://cdn/p.jpg'});
  assert.equal(declared.kind, 'video');
  assert.match(declared.src, /^\/api\/video\?url=/);
  assert.ok(declared.thumbnail.includes('p.jpg'), '封面进 thumbnail 位');
  assert.equal(declared.original, declared.src, '视频的 original 就是流地址');

  const byExt = refFromDataset({url: 'https://cdn/clip.MOV'});
  assert.equal(byExt.kind, 'video');
});

test('音频走 /api/audio', () => {
  const ref = refFromDataset({type: 'audio', url: 'https://music/x.mp3'});
  assert.equal(ref.kind, 'audio');
  assert.match(ref.src, /^\/api\/audio\?url=/);
});

test('同源与内联地址不再套代理', () => {
  assert.equal(mediaTiers('/api/local/thumb?root=r&rel=a.png', 'image').src.includes('/api/image?url='), false);
  assert.equal(mediaTiers('blob:https://x/1', 'video').src, 'blob:https://x/1');
  assert.equal(mediaTiers('data:image/png;base64,AA', 'image').src, 'data:image/png;base64,AA');
});

test('没有任何地址返回 null，调用方跳过而不是造空卡', () => {
  assert.equal(refFromDataset({}), null);
  assert.equal(refFromDataset({url: '   '}), null);
  assert.equal(refFromDataset(), null);
});

/** 极简 DOM 替身：只实现画布侧真正会用到的那几个成员。 */
function node({uid, dataset, child = null}) {
  return {
    dataset: uid ? {uid, ...dataset} : dataset,
    matches: () => false,
    querySelector: selector => (selector === '[data-url]' ? child : null),
  };
}

test('只收集选中且带媒体地址的卡，并按 类型+地址 去重', () => {
  const cardA = node({uid: 'a', child: node({dataset: {url: 'https://i/a.jpg'}})});
  const cardB = node({uid: 'b', child: node({dataset: {url: 'https://i/a.jpg'}})});
  const cardC = node({uid: 'c', child: node({dataset: {}})});
  const unselected = node({uid: 'd', child: node({dataset: {url: 'https://i/d.jpg'}})});
  const root = {querySelectorAll: () => [cardA, cardB, cardC, unselected]};
  const refs = collectSelectedRefs(root, new Set(['a', 'b', 'c']));
  assert.equal(refs.length, 1, 'b 与 a 同地址去重，c 没有地址被跳过');
  assert.ok(refs[0].src.includes('a.jpg'));
});

test('空选中集不触发任何遍历', () => {
  let called = false;
  const root = {querySelectorAll: () => { called = true; return []; }};
  assert.deepEqual(collectSelectedRefs(root, new Set()), []);
  assert.equal(called, false);
});