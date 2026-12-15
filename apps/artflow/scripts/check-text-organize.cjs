const assert = require('node:assert/strict');
require('./register-typescript.cjs');

const {
  keywordScore,
  layoutAlongAxis,
  layoutIntoFrame,
  itemsInFrame,
  normalizeScores,
} = require('../utils/text-organize.ts');

const make = (id, x, y, width, height, extra = {}) => ({ id, x, y, width, height, ...extra });

// ---- 1. 关键词打分 ----
assert.equal(keywordScore({ id: 'a', name: 'Minimal Still Life', tags: [] }, 'minimal'), 1);
assert.equal(keywordScore({ id: 'b', name: 'x', tags: ['minimal', 'still'] }, 'minimal'), 0.8);
assert.equal(keywordScore({ id: 'c', name: 'city night', tags: [] }, 'minimal'), 0);
// 两个词命中一个 → 半分，不该算满分
assert.equal(keywordScore({ id: 'd', name: 'warm interior', tags: [] }, 'warm cold'), 0.5);
// 多语言与标点混着的关键词
assert.equal(keywordScore({ id: 'e', name: '黄昏', tags: [] }, '黄昏，夜景'), 0.5);

// ---- 2. 分数归一 ----
assert.deepEqual(normalizeScores([5, 5, 5]), [0, 0.5, 1]);
assert.deepEqual(normalizeScores([7]), [0.5]);
assert.deepEqual(normalizeScores([0, 10]), [0, 1]);

// ---- 3. 框选：网格落位 ----
const frame = { x: 100, y: 50, width: 620, height: 420 };
const picked = [
  make('i1', 0, 0, 180, 180, { name: 'minimal a' }),
  make('i2', 0, 0, 180, 180, { name: 'minimal b' }),
  make('i3', 0, 0, 180, 180, { name: 'portrait c' }),
  make('i4', 0, 0, 180, 180, { name: 'portrait d' }),
  make('i5', 0, 0, 180, 180, { name: 'blurry e' }),
  make('i6', 0, 0, 180, 180, { name: 'blurry f' }),
];
const grid = layoutIntoFrame(picked, frame, {
  gap: 12,
  strength: (it) => keywordScore(it, 'minimal portrait'),
});
assert.equal(grid.count, 6);
assert.ok(!grid.overflow, '普通尺寸的框不该判溢出');
assert.ok(grid.columns >= 2, `框宽 620 至少应排下 2 列，实际 ${grid.columns}`);
assert.equal(grid.columns * grid.rows >= 6, true);
// 每个落点都在框内（尺寸由布局给出，不再假定原始 180）
for (const [id, pos] of grid.positions) {
  const size = grid.sizes.get(id);
  assert.ok(size, `${id} 缺少落位尺寸`);
  assert.ok(pos.x >= frame.x - 1 && pos.x + size.width <= frame.x + frame.width + 1, `x 越界：${id} ${pos.x}+${size.width}`);
  assert.ok(pos.y >= frame.y - 1 && pos.y + size.height <= frame.y + frame.height + 1, `y 越界：${id} ${pos.y}+${size.height}`);
}
// 第一格是分数最高的那张（minimal a/b 并列时按名字排）
const firstSlot = [...grid.positions.entries()].find(([, p]) => p.x === Math.min(...[...grid.positions.values()].map((v) => v.x)) && p.y === Math.min(...[...grid.positions.values()].map((v) => v.y)));
assert.ok(['i1', 'i2'].includes(firstSlot[0]), `左上角应是命中关键词的图，实际 ${firstSlot[0]}`);
// 行结构：同一行 y 相同，行内 x 递增且不重叠（justified 布局允许每行张数不同）
const rowsByY = new Map();
for (const [id, pos] of grid.positions) {
  const key = pos.y;
  if (!rowsByY.has(key)) rowsByY.set(key, []);
  rowsByY.get(key).push({ id, x: pos.x, w: grid.sizes.get(id).width });
}
assert.ok(rowsByY.size >= 2, `应至少排成 2 行，实际 ${rowsByY.size}`);
for (const [, row] of rowsByY) {
  row.sort((a, b) => a.x - b.x);
  for (let i = 1; i < row.length; i += 1) {
    assert.ok(row[i].x >= row[i - 1].x + row[i - 1].w, `同行卡片重叠：${row[i - 1].id} / ${row[i].id}`);
  }
}

// ---- 4. 框太小：jusitified 布局会把图压小来硬塞，压到不可读时必须给溢出标记 ----
// 说明：小框仍会尽量装进框内（旧行为是不管框高直接往下堆），所以「溢出」的口径变成
// 「图已被压到可读下限以下」，而不是「一定装不下」。
const tight = layoutIntoFrame(picked, { x: 0, y: 0, width: 60, height: 40 }, { gap: 12 });
assert.equal(tight.overflow, true);
// 框够大时不该误报溢出
assert.equal(layoutIntoFrame(picked, { x: 0, y: 0, width: 900, height: 700 }, { gap: 12 }).overflow, false);

// ---- 5. 连线：一维投影 ----
const axis = layoutAlongAxis(
  [
    make('warm1', 0, 0, 120, 120, { name: 'warm breakfast' }),
    make('warm2', 0, 0, 120, 120, { name: 'warm interior' }),
    make('cold1', 0, 0, 120, 120, { name: 'cold night city' }),
    make('cold2', 0, 0, 120, 120, { name: 'cold rain' }),
  ],
  {
    a: { x: 0, y: 500 },
    b: { x: 1600, y: 500 },
    gap: 16,
    strength: (it) => keywordScore(it, 'warm'),
  }
);
assert.equal(axis.count, 4);
const ts = [...axis.t.values()];
// t 按元素顺序（分数降序）应非递减
for (let i = 1; i < ts.length; i += 1) assert.ok(ts[i] >= ts[i - 1] - 1e-9, `t 应单调不减：${ts.join(',')}`);
assert.ok(ts[0] <= 0.001, '最暖的一张应贴在 A 端');
assert.ok(ts[ts.length - 1] >= 0.999, '最冷的一张应贴在 B 端');
// 落点应贴着这条线（法线方向错开量不超过一个元素尺寸的两倍）
for (const [id, pos] of axis.positions) {
  const cy = pos.y + 60;
  assert.ok(Math.abs(cy - 500) <= 120 * 2 + 16, `${id} 偏离连线太远：${cy}`);
}
// 最暖的在左、最冷的在右
const xOf = (id) => axis.positions.get(id).x;
assert.ok(xOf('warm1') < xOf('cold1'), 'warm 应排在 cold 左边');

// ---- 6. 框内命中：按中心点判定 ----
const all = [make('in', 110, 60, 40, 40), make('out', 700, 60, 40, 40), make('edge', 100, 50, 40, 40)];
const inside = itemsInFrame(all, { x: 100, y: 50, width: 200, height: 200 });
assert.deepEqual(inside.map((i) => i.id).sort(), ['edge', 'in']);

console.log('check-text-organize: ok');
console.log(`  框选网格：${grid.columns} 列 × ${grid.rows} 行，格子 ${grid.cell}px`);
console.log(`  连线投影：t = ${[...axis.t.values()].map((v) => v.toFixed(2)).join(' → ')}`);