import test from 'node:test';
import assert from 'node:assert/strict';
import { sizedThumbSrc, thumbSrc } from '../src/library/image-src.js';
import { upgradeCanvasRefs } from '../src/library/artflow-embed.js';

test('老画布引用图升级：原图 previewRef 换成 1024 档，补 thumbnail/medium', () => {
  const doc = {
    assets: [{
      id: 'a1',
      kind: 'image',
      locator: { previewRef: '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&w=1600&full=1', mimeType: 'image/png' },
    }],
  };
  assert.equal(upgradeCanvasRefs(doc), true);
  assert.equal(doc.assets[0].locator.previewRef, '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&pw=1024');
  assert.equal(doc.assets[0].locator.thumbnailRef, '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&pw=256');
  assert.equal(doc.assets[0].locator.mediumRef, '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&pw=512');
  // 没有可信像素宽高时不补原图档：否则准入预算会按 0 字节算，原图全放进来。
  assert.equal(doc.assets[0].locator.originalRef, undefined);
});

test('老画布引用图升级：远端代理地址同样换档', () => {
  const doc = {
    assets: [{
      id: 'a2',
      kind: 'image',
      locator: { previewRef: '/api/image?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg&card=1' },
    }],
  };
  assert.equal(upgradeCanvasRefs(doc), true);
  assert.equal(doc.assets[0].locator.previewRef, '/api/image?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg&pw=1024');
});

test('老画布引用图升级：data URL / 非图片资产不动', () => {
  const doc = {
    assets: [
      { id: 'a3', kind: 'image', locator: { previewRef: 'data:image/png;base64,AAAA' } },
      { id: 'a4', kind: 'video', locator: { fileRef: '/api/local/file?root=r&rel=a.mp4' } },
    ],
  };
  assert.equal(upgradeCanvasRefs(doc), false);
  assert.equal(doc.assets[0].locator.previewRef, 'data:image/png;base64,AAAA');
});

test('老画布引用图升级：幂等（已升级的文档不再改）', () => {
  const doc = {
    assets: [{
      id: 'a5',
      kind: 'image',
      locator: {
        previewRef: '/api/local/thumb?root=r&rel=a.png&pw=1024',
        thumbnailRef: '/api/local/thumb?root=r&rel=a.png&pw=256',
        mediumRef: '/api/local/thumb?root=r&rel=a.png&pw=512',
      },
    }],
  };
  assert.equal(upgradeCanvasRefs(doc), false);
});


test('画布档位：本地缩略图地址覆盖 pw，不追加第二个 w', () => {
  const raw = '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&w=1600&full=1';
  assert.equal(sizedThumbSrc(raw, 256), '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&pw=256');
  assert.equal(sizedThumbSrc(raw, 512), '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&pw=512');
  assert.equal(sizedThumbSrc(raw, 1024), '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&pw=1024');
});

test('画布档位：原图档保留 full=1，不做宽度覆盖', () => {
  const raw = '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png';
  assert.equal(sizedThumbSrc(raw, 256, { full: true }), '/api/local/thumb?root=%2Fpics&rel=a%2Fb.png&full=1');
});

test('画布档位：远端地址一律走 /api/image 代理并带 pw', () => {
  const raw = 'https://cdn.example.com/a.jpg';
  for (const width of [256, 512, 1024]) {
    assert.equal(sizedThumbSrc(raw, width), `/api/image?url=${encodeURIComponent(raw)}&pw=${width}`);
  }
  assert.equal(sizedThumbSrc(raw, 256, { full: true }), `/api/image?url=${encodeURIComponent(raw)}&full=1`);
});

test('画布档位：同源代理地址把 card 换成 pw，full 时清掉 pw/card', () => {
  const raw = '/api/image?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg&card=1';
  assert.equal(sizedThumbSrc(raw, 1024), '/api/image?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg&pw=1024');
  assert.equal(sizedThumbSrc(raw, 1024, { full: true }), '/api/image?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg&full=1');
});

test('画布档位：data/blob 原样直出，不套代理', () => {
  assert.equal(sizedThumbSrc('data:image/png;base64,AAAA', 256), 'data:image/png;base64,AAAA');
  assert.equal(sizedThumbSrc('blob:https://x/y', 256), 'blob:https://x/y');
});

test('画布档位：原图端点 /api/local/file 折算到 thumb 的按档地址', () => {
  const raw = '/api/local/file?root=J%3A%5C%E8%B5%84%E4%BA%A7&rel=%E5%9B%BE%E7%89%87%2Fa.jpeg';
  assert.equal(
    sizedThumbSrc(raw, 1024),
    '/api/local/thumb?root=J%3A%5C%E8%B5%84%E4%BA%A7&rel=%E5%9B%BE%E7%89%87%2Fa.jpeg&pw=1024',
  );
  // 原图档就是文件端点本身，不折算。
  assert.equal(sizedThumbSrc(raw, 256, { full: true }), raw);
});

test('老画布引用图升级：previewRef 是 /api/local/file 时也要换档', () => {
  const file = '/api/local/file?root=J%3A%5C%E8%B5%84%E4%BA%A7&rel=%E5%9B%BE%E7%89%87%2Fa.jpeg';
  const doc = {
    assets: [{
      id: 'a6',
      kind: 'image',
      locator: { previewRef: file, originalRef: file, mimeType: 'image/jpeg' },
    }],
  };
  assert.equal(upgradeCanvasRefs(doc), true);
  assert.equal(
    doc.assets[0].locator.previewRef,
    '/api/local/thumb?root=J%3A%5C%E8%B5%84%E4%BA%A7&rel=%E5%9B%BE%E7%89%87%2Fa.jpeg&pw=1024',
  );
  assert.equal(
    doc.assets[0].locator.mediumRef,
    '/api/local/thumb?root=J%3A%5C%E8%B5%84%E4%BA%A7&rel=%E5%9B%BE%E7%89%87%2Fa.jpeg&pw=512',
  );
  assert.equal(doc.assets[0].locator.originalRef, file);
});

test('thumbSrc 的 width 档只在非 full/非 card 时生效', () => {
  const raw = 'https://cdn.example.com/a.jpg';
  assert.equal(thumbSrc(raw, { width: 512 }), `/api/image?url=${encodeURIComponent(raw)}&pw=512`);
  assert.equal(thumbSrc(raw, { card: true, width: 512 }), `/api/image?url=${encodeURIComponent(raw)}&card=1`);
});
