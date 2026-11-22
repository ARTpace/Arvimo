import test from 'node:test';
import assert from 'node:assert/strict';
import {
  albumKeyOf,
  buildClassifyPlan,
  classifyNote,
  mapAlbums,
  matchAlbumByText,
  normalizeAlbumName,
  planUndoBatches,
  planWrites,
  recommendAlbums,
  refinePlan,
  uniqueAlbumName,
} from '../server/xhs-classify.mjs';

const note = (noteId, title, tags = [], extra = {}) => ({ noteId, title, tags, thumb: `https://img/${noteId}.jpg`, ...extra });
const album = (id, title) => ({ id, title, count: 0 });

test('专辑名归一化：去井号、emoji、标点，压空格，截断 20 字', () => {
  assert.equal(normalizeAlbumName('  #配色 灵感🌈  '), '配色 灵感');
  assert.equal(normalizeAlbumName('配色/版式（参考）'), '配色 版式 参考');
  const long = '超'.repeat(30);
  assert.equal(Array.from(normalizeAlbumName(long)).length, 20);
  assert.equal(normalizeAlbumName(null), '');
});

test('比对键把全角半角、大小写、空格都抹平', () => {
  assert.equal(albumKeyOf('ＵＩ 配色'), albumKeyOf('ui配色'));
  assert.equal(albumKeyOf('Logo 参考'), albumKeyOf('logo参考'));
  assert.equal(albumKeyOf('——'), '');
});

test('分类置信只有三档：话题命中最高，标题强词次之，弱词只到中置信，没命中就不猜', () => {
  assert.equal(classifyNote({ title: '莫兰迪色卡', tags: ['#配色'] }).confidence, 0.95);
  assert.equal(classifyNote({ title: '莫兰迪色卡' }).level, 'high');
  const weak = classifyNote({ title: '这个颜色很好看' });
  assert.equal(weak.categoryId, 'palette');
  assert.equal(weak.level, 'mid');
  assert.equal(weak.confidence, 0.6);
  const none = classifyNote({ title: '周末去哪玩' });
  assert.equal(none.level, 'low');
  assert.equal(none.confidence, 0);
  assert.equal(none.categoryId, '');
});

test('同时命中主题和体裁时归主题：配色优先于教程', () => {
  const result = classifyNote({ title: '保姆级配色教程' });
  assert.equal(result.categoryId, 'palette');
  assert.equal(result.level, 'high');
});

test('已有专辑按名字映射到分类，精确同名优先于包含关系', () => {
  const albums = [album('a1', '配色'), album('a2', '配色素材参考合集'), album('a3', '版式研究')];
  const map = mapAlbums(albums);
  assert.equal(map.palette.id, 'a1');
  assert.equal(map.layout.id, 'a3');
  assert.equal(map.photo, undefined);
});

test('方案：已归过的不再出现，低置信进待定，只有高置信默认勾选', () => {
  const notes = [
    note('n1', '莫兰迪配色参考', ['配色']),
    note('n2', '这个颜色挺好看'),
    note('n3', '完全无关的游记'),
    note('n4', '已经归过的'),
  ];
  const plan = buildClassifyPlan({ notes, albums: [album('a1', '配色色卡')], filed: { n4: 'a1' } });
  assert.equal(plan.stats.skipped, 1);
  assert.equal(plan.items.length, 3);
  assert.deepEqual(plan.items.map((item) => item.noteId), ['n1', 'n2', 'n3']);
  assert.equal(plan.items[0].checked, true);
  assert.equal(plan.items[1].checked, false, '中置信默认不勾');
  assert.equal(plan.items[2].albumId, '', '低置信不落专辑');
});

test('没有对应专辑的高置信也不写：进待定，避免给不存在的专辑写操作', () => {
  const plan = buildClassifyPlan({ notes: [note('n1', '莫兰迪配色参考')], albums: [] });
  assert.equal(plan.items[0].albumId, '');
  assert.equal(plan.items[0].checked, false);
  assert.equal(plan.stats.low, 1);
});

test('推荐新专辑：同词满 3 条才推荐，一条笔记只进一个推荐，名字取自你自己的标签', () => {
  const pending = [
    note('n1', '一张图', ['#复古配色']),
    note('n2', '另一张', ['#复古配色']),
    note('n3', '第三张', ['#复古配色', '#版式参考']),
    note('n4', '第四张', ['#版式参考']),
    note('n5', '第五张', ['#版式参考']),
  ];
  const { recommendations } = recommendAlbums(pending, []);
  assert.equal(recommendations.length, 1, '版式参考只有 3 条但被复古配色先认领走了 n3，剩 2 条不够');
  assert.equal(recommendations[0].name, '复古配色');
  assert.equal(recommendations[0].count, 3);
  assert.deepEqual(recommendations[0].sampleTitles, ['一张图', '另一张', '第三张']);
});

test('推荐最多 3 个，重名时加序号，不编新词', () => {
  const pending = [];
  for (const [tag, count] of [['配色灵感', 5], ['版式参考', 4], ['字体设计', 4], ['材质质感', 3], ['插画', 3]]) {
    for (let index = 0; index < count; index += 1) pending.push(note(`${tag}-${index}`, `${tag} ${index}`, [`#${tag}`]));
  }
  const { recommendations } = recommendAlbums(pending, [album('a1', '配色灵感')]);
  assert.equal(recommendations.length, 3);
  assert.equal(recommendations[0].name, '配色灵感2');
  assert.equal(recommendations[1].name, '版式参考');
  assert.equal(recommendations[2].name, '字体设计');
});

test('没有话题标签就不推荐，全部留在待定', () => {
  const pending = [note('n1', '一条'), note('n2', '两条'), note('n3', '三条')];
  const { recommendations, unassigned } = recommendAlbums(pending, []);
  assert.equal(recommendations.length, 0);
  assert.deepEqual(unassigned, ['n1', 'n2', 'n3']);
});

test('规则认出主题但你缺这个专辑时，推荐按分类名建，名字来自封闭词表', () => {
  const pending = [
    { noteId: 'n1', title: 'a', categoryId: 'palette', categoryName: '配色色卡', tags: [] },
    { noteId: 'n2', title: 'b', categoryId: 'palette', categoryName: '配色色卡', tags: [] },
    { noteId: 'n3', title: 'c', categoryId: 'palette', categoryName: '配色色卡', tags: [] },
  ];
  const { recommendations } = recommendAlbums(pending, []);
  assert.equal(recommendations.length, 1);
  assert.equal(recommendations[0].name, '配色色卡');
  assert.equal(recommendations[0].count, 3);
});

test('名字冲突加序号仍不超过 20 字，塞不下就不建', () => {
  const base = '配'.repeat(20);
  const existing = new Set([albumKeyOf(base)]);
  const name = uniqueAlbumName(base, existing);
  assert.equal(Array.from(name).length, 20);
  assert.ok(albumKeyOf(name) !== albumKeyOf(base));
  assert.equal(uniqueAlbumName('', new Set()), '');
});

test('写操作按专辑分组、每批不超过 50 条，新专辑先建后放', () => {
  const items = [
    ...Array.from({ length: 120 }, (_, index) => ({ noteId: `n${index}`, albumId: 'a1', albumName: '配色', checked: true })),
    { noteId: 'x1', albumId: '', albumName: '复古配色', checked: true },
    { noteId: 'x2', albumId: '', albumName: '复古配色', checked: true },
    { noteId: 'x3', albumId: '', albumName: '复古配色', checked: false, create: true },
  ];
  const { creates, adds } = planWrites(items);
  assert.deepEqual(creates, [{ key: 'new:复古配色', name: '复古配色' }]);
  assert.equal(adds.length, 4, '120 条拆成 50/50/20，加新专辑 2 条');
  assert.deepEqual(adds[0].noteIds.length, 50);
  assert.equal(adds[3].create, true);
  assert.deepEqual(adds[3].noteIds, ['x2', 'x1']);
});

test('归入顺序先旧后新，跨批次后置顶结果保留平台原始时间顺序', () => {
  const source = Array.from({ length: 123 }, (_, index) => ({ noteId: `n${index}`, albumId: 'a1' }));
  const { adds } = planWrites(source);
  assert.deepEqual(adds.map(batch => batch.noteIds.length), [50, 50, 23]);
  const displayed = [];
  for (const batch of adds) for (const id of batch.noteIds) displayed.unshift(id);
  assert.deepEqual(displayed, source.map(item => item.noteId));
  assert.deepEqual(source.map(item => item.noteId), Array.from({ length: 123 }, (_, index) => `n${index}`));
});

test('撤销按专辑分批，缺 albumId 的条目直接忽略', () => {
  const batches = planUndoBatches([
    { noteId: 'n1', albumId: 'a1' },
    { noteId: 'n2', albumId: 'a1' },
    { noteId: 'n3', albumId: '' },
  ]);
  assert.deepEqual(batches, [{ albumId: 'a1', noteIds: ['n1', 'n2'] }]);
});

test('空输入不炸，统计全零', () => {
  const plan = buildClassifyPlan({});
  assert.deepEqual(plan.items, []);
  assert.deepEqual(plan.recommendations, []);
  assert.equal(plan.stats.total, 0);
});

test('用你自己的专辑名判断：名字命中最高，同义词表补足常见主题', () => {
  const albums = [album('a1', '工具'), album('a2', '食'), album('a3', '装修')];
  assert.equal(matchAlbumByText({ title: '超好用的工具合集' }, albums).albumId, 'a1');
  const dev = matchAlbumByText({ title: 'Pipecat值得用么? 实时语音开发指南' }, albums);
  assert.equal(dev.albumId, 'a1', '「开发」是工具的同义词');
  assert.equal(dev.confidence, 0.8);
  assert.equal(matchAlbumByText({ title: '周末学做菜' }, albums).albumId, 'a2');
  assert.equal(matchAlbumByText({ title: '阳台改成书房' }, albums), null, '没有命中就不硬塞');
});

test('refinePlan：规则先定，AI 只补剩下的，且只能选已有专辑', () => {
  const albums = [album('a1', '工具'), album('a2', '食')];
  const plan = buildClassifyPlan({
    notes: [{ noteId: 'n1', title: '超好用的工具合集' }, { noteId: 'n2', title: 'codex神力' }, { noteId: 'n3', title: '随便看看' }],
    albums,
  });
  assert.equal(plan.items.every((item) => !item.albumId), true, '固定分类表一个都不命中');
  const refined = refinePlan(plan, {
    albums,
    verdicts: [
      { noteId: 'n2', albumName: '工具', confidence: 0.9 },
      { noteId: 'n3', albumName: '工具', confidence: 0.3 },
      { noteId: 'n1', albumName: '食', confidence: 0.95 },
    ],
  });
  assert.equal(refined.items[0].albumId, 'a1', '专辑名先命中，AI 不能改规则已定的');
  assert.equal(refined.items[1].albumId, 'a1');
  assert.equal(refined.items[1].source, 'ai');
  assert.equal(refined.items[1].checked, true);
  assert.equal(refined.items[2].albumId, '', 'AI 低置信不落位');
  assert.equal(refined.stats.low, 1);
  assert.equal(refined.stats.high, 2);
});

test('AI 给了不存在的专辑名时忽略，不凭空造专辑', () => {
  const albums = [album('a1', '工具')];
  const plan = buildClassifyPlan({ notes: [{ noteId: 'n1', title: 'codex神力' }], albums });
  const refined = refinePlan(plan, { albums, verdicts: [{ noteId: 'n1', albumName: 'AI 神器', confidence: 0.95 }] });
  assert.equal(refined.items[0].albumId, '');
});

test('标题里自带的 #话题 就当标签用：混着全角＃、大小写、正文里的都抽出来', () => {
  const albums = [album('a1', '工具')];
  const plan = buildClassifyPlan({
    notes: [
      { noteId: 'n1', title: 'AI创业大赛冠军抱走50万刀，代码生成3D模型库开源 #3d模型 #开源 #AI' },
      { noteId: 'n2', title: 'Pipecat值得用么? 实时语音开发指南', desc: '自己动手 #Python ＃开源 试试' },
    ],
    albums,
  });
  assert.deepEqual(plan.items[0].tags, ['3d模型', '开源', 'AI']);
  assert.deepEqual(plan.items[1].tags, ['Python', '开源'], '正文里的话题也算，全角＃一并认');
  const refined = refinePlan(plan, { albums });
  assert.equal(refined.items[0].albumId, 'a1', '「开源」命中工具专辑的同义词');
  assert.equal(refined.items[1].albumId, 'a1');
  assert.equal(refined.items[0].confidence >= 0.8, true);
});
