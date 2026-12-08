import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sizedThumbSrc, thumbSrc } from '../src/library/image-src.js';
import { upgradeCanvasRefs } from '../src/library/artflow-embed.js';

const root = path.resolve(import.meta.dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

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

test('画布导入按 200 条分批等待回执，不再静默截断', () => {
  const source = read('src/library/artflow-embed.js');
  assert.match(source, /const IMPORT_BATCH_SIZE=200/);
  assert.match(source, /assetvault:import-refs',requestId,refs:batch/);
  assert.match(source, /assetvault:import-result/);
  assert.doesNotMatch(source, /slice\(0,\s*MAX_IMPORT\)/);
});

test('画布保存和就绪等待都有明确超时出口', () => {
  const source = read('src/library/artflow-embed.js');
  assert.match(source, /const SAVE_TIMEOUT=25000/);
  assert.match(source, /const READY_TIMEOUT=30000/);
  assert.match(source, /画布保存超时，资产库未打开，请重试/);
  assert.match(source, /画布没有返回可保存的文档/);
});

test('画布导入支持图片、视频、音频并在当前视口落位选中', () => {
  const app = read('../artflow/App.tsx');
  const host = read('../artflow/embed/embed-host.ts');
  const canvas = read('server/canvas-boards.mjs');
  assert.match(host, /kind\?: 'image' \| 'video' \| 'audio'/);
  assert.match(app, /probeVideoSize/);
  assert.match(app, /const w = video\.videoWidth \|\| 640;\s+const h = video\.videoHeight \|\| 360;\s+done\(\(\) => resolve\(\{ w, h \}\)\)/);
  assert.match(app, /probeAudioDuration/);
  assert.match(app, /viewport\.left \+ viewport\.width \/ 2/);
  assert.match(app, /setSelectedElementIds\(placed\.map/);
  assert.match(canvas, /node\.nodeType=media\.kind/);
  assert.match(canvas, /fileRef:media\.source/);
  assert.match(canvas, /nodeType:kind/);
});

test('资产库提供批量发送到画板入口', () => {
  const html = read('src/library/index.html');
  const app = read('src/library/app.js');
  assert.match(html, /id="send-to-canvas-selected"/);
  assert.match(app, /canvasUsage\(uids\)/);
  assert.match(app, /恢复后会自动回来/);
});
