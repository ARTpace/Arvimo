// 拆解「恢复」那 100ms：分别计量文档反序列化与视口索引，排除挂载与渲染。
// 运行：node scripts/benchmark-restore-hotpaths.cjs
require('./register-typescript.cjs');

const { performance } = require('node:perf_hooks');
const { deserializeProjectDocument } = require('../utils/projectDocument.ts');
const { createViewportIndex } = require('../utils/viewport-index.ts');

const count = 1000;
const cols = 40, gap = 30, width = 400, height = 300;

const buildDocument = () => {
  const assets = [], nodes = [];
  for (let i = 0; i < count; i += 1) {
    assets.push({
      id: `a${i}`, kind: 'image', sourceKind: 'external-reference',
      locator: {
        previewRef: `/api/local/thumb?root=fixture&rel=${i}.jpg&pw=1024`,
        thumbnailRef: `/api/local/thumb?root=fixture&rel=${i}.jpg&pw=256`,
        mediumRef: `/api/local/thumb?root=fixture&rel=${i}.jpg&pw=512`,
        originalRef: `/api/local/file?root=fixture&rel=${i}.jpg`,
        mimeType: 'image/jpeg',
      },
    });
    nodes.push({
      id: `image${i}`, boardId: 'stress', assetId: `a${i}`, nodeType: 'image',
      x: (i % cols) * (width + gap), y: Math.floor(i / cols) * (height + gap),
      width, height, zIndex: i,
      properties: { name: `巨图 ${i}`, originalPixelWidth: 12580, originalPixelHeight: 12000 },
    });
  }
  return {
    format: 'artflow-project', version: 2, activeBoardId: 'stress',
    boards: [{ id: 'stress', name: '独立压力测试', panOffset: { x: 0, y: 0 }, zoom: 0.4, canvasBackgroundColor: '#111827', operationHistory: [], operationHistoryIndex: -1 }],
    assets, nodes,
  };
};

const time = (label, fn, runs = 5) => {
  let best = Infinity, last = null;
  for (let i = 0; i < runs; i += 1) {
    const t = performance.now();
    last = fn();
    best = Math.min(best, performance.now() - t);
  }
  console.log(`${label.padEnd(34)} ${best.toFixed(2)} ms`);
  return last;
};

console.log(`\n================ 恢复热点拆解（${count} 节点）================\n`);
const doc = buildDocument();

const boards = time('deserializeProjectDocument', () => deserializeProjectDocument(doc));
console.log(`  元素数 ${boards[0].elements.length}`);

const elements = boards[0].elements;
time('createViewportIndex', () => createViewportIndex(elements));

const index = createViewportIndex(elements);
const viewport = { left: -1000, right: 14000, top: -1000, bottom: 9000 };
time('index.query（整屏总览）', () => index.query(viewport));

const narrow = { left: 0, right: 1600, top: 0, bottom: 900 };
time('index.query（局部视口）', () => index.query(narrow));

// 一次平移 60 帧的查询成本：视口索引在平移中每帧都会被问一次。
time('60 帧平移查询', () => {
  let total = 0;
  for (let f = 0; f < 60; f += 1) total += index.query({ left: f * 20, right: 1600 + f * 20, top: 0, bottom: 900 }).length;
  return total;
});
