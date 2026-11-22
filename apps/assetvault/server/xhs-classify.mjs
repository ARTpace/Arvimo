// 小红书收藏「整理分类」的纯逻辑层。
//
// 只做计算：不读网络、不读文件、不开浏览器。输入是笔记数组 + 专辑数组，输出是「方案」
// （每条笔记归到哪个专辑、置信几级、要不要人确认）。所有 IO 都在 service 层，
// 这样规则、置信、去重、幂等这些真正决定「准不准」的部分能被单测钉死。
//
// 三条硬约束（改动前先读）：
//   1. 一条笔记只归一个专辑：不做多标签，不做「都放一点」。
//   2. 置信只有三档，低置信不猜：宁可进「待定」，也不写一个可能错的专辑。
//   3. 推荐的新专辑名只从你自己的话题标签里取，不从零造词，不编长句。

/** 一条笔记都不匹配时，至少要凑够这么多条才值得推荐新建一个专辑。 */
export const XHS_CLASSIFY_MIN_RECOMMEND = 3;
/** 一次最多推荐几个新专辑名：再多就不是整理，是让你做选择题。 */
export const XHS_CLASSIFY_MAX_RECOMMEND = 3;
/** 小红书专辑名上限 20 字（平台限制，服务端也会再截一次）。 */
export const XHS_CLASSIFY_NAME_MAX = 20;
/** 单条笔记一次归入的最大条数：对齐 xhsAddNotes 的 50 条上限。 */
export const XHS_CLASSIFY_BATCH = 50;
/** 高置信：默认勾选、直接落位。中置信：显示但默认不勾。低置信：待定，不写。 */
export const XHS_CLASSIFY_HIGH = 0.8;
export const XHS_CLASSIFY_MID = 0.5;
/** 一批收藏最多分析多少条，防止一次把几千条拖进内存。 */
export const XHS_CLASSIFY_MAX_NOTES = 500;

// 分类表。priority 越小越具体：同一个标题同时命中「配色」和「教程」时，
// 归到配色（主题）而不是教程（体裁）—— 教程几乎每条都能命中，它只能当兜底。
// strong 词决定能不能进高置信；weak 词只能把笔记推到中置信。
export const XHS_CATEGORIES = Object.freeze([
  {
    id: 'palette',
    name: '配色色卡',
    priority: 0,
    strong: ['配色', '色卡', '色板', '调色', '色彩搭配', '色系', '莫兰迪', '对比色', '邻近色', '渐变', '撞色', '低饱和', '高饱和', '黑金色', '复古色'],
    weak: ['颜色', '色调', '色值', '饱和度', '明度'],
  },
  {
    id: 'layout',
    name: '版式排版',
    priority: 1,
    strong: ['排版', '版式', '网格', '栅格', '留白', '对齐', '布局', '版面', '信息层级', '海报设计', '封面设计', '图文排版', '杂志感'],
    weak: ['间距', '字号', '行距', '比例', '对齐方式'],
  },
  {
    id: 'photo',
    name: '拍摄摄影',
    priority: 2,
    strong: ['摄影', '拍摄', '机位', '镜头', '打光', '布光', '光线', '人像', '写真', '扫街', '出片', '实拍', '胶片感', '逆光', '景深'],
    weak: ['相机', '焦距', '快门', '光圈', '构图'],
  },
  {
    id: 'type',
    name: '字体字形',
    priority: 3,
    strong: ['字体', '字形', '字库', '中文字体', '英文字体', '字体推荐', 'logo字体', '标题字'],
    weak: ['字重', '衬线', '无衬线', '手写字'],
  },
  {
    id: 'texture',
    name: '材质质感',
    priority: 4,
    strong: ['材质', '质感', '纹理', '贴图', '布料', '皮革', '金属', '玻璃', '石材', '木纹', '亚克力', '磨砂'],
    weak: ['表面', '反射', '凹凸', '颗粒'],
  },
  {
    id: 'draw',
    name: '插画绘画',
    priority: 5,
    strong: ['插画', '绘画', '笔刷', '线稿', '水彩', '厚涂', '上色', '人体结构', '速写', '素描', '板绘'],
    weak: ['画风', '笔触', '临摹'],
  },
  {
    id: 'model3d',
    name: '三维建模',
    priority: 6,
    strong: ['建模', '渲染', 'blender', 'c4d', '三维', '3d', 'uv', '拓扑', '材质节点', '打光技巧'],
    weak: ['模型', '场景搭建', 'hdr'],
  },
  {
    id: 'tutorial',
    name: '教程方法',
    priority: 7,
    strong: ['教程', '保姆级', '手把手', '步骤', '全过程', '入门', '方法论', '工作流', '流程', '攻略'],
    weak: ['技巧', '方法', '学习', '实操'],
  },
]);

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu;
// 只保留汉字、字母、数字和空格；标点、括号、井号、符号一律去掉。
const KEEP = /[^\p{Script=Han}A-Za-z0-9 ]+/gu;

/** 专辑名归一化：去井号/emoji/标点，压空格，截 20 字。用户输入和推荐名都走这里。 */
export function normalizeAlbumName(raw) {
  const text = String(raw == null ? '' : raw)
    .replace(EMOJI, '')
    .replace(/[#＃]/g, ' ')
    .replace(KEEP, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, XHS_CLASSIFY_NAME_MAX).join('').trim();
}

/** 比对用的键：全半角归一、大小写归一、去掉所有非字母数字汉字。 */
export function albumKeyOf(raw) {
  return String(raw == null ? '' : raw)
    .normalize('NFKC')
    .toLowerCase()
    .replace(EMOJI, '')
    .replace(/[^\p{Script=Han}a-z0-9]+/gu, '');
}

function textOf(value) {
  if (Array.isArray(value)) return value.map(textOf).join(' ');
  if (value && typeof value === 'object') return textOf(value.name || value.title || '');
  return String(value == null ? '' : value);
}

function tagListOf(note) {
  const raw = note?.tags ?? note?.tagList ?? note?.tag_list ?? [];
  const explicit = Array.isArray(raw)
    ? raw.map(textOf).map((item) => item.replace(/^[#＃]/, '').trim()).filter(Boolean)
    : textOf(raw).split(/[,，;；\s#＃]+/).filter(Boolean);
  // 小红书的标题本身常带 #话题：列表接口不返回 tag_list，但标题里的 #3d模型 #开源 是
  // 作者自己写的，等于白送的话题标签。先把它用起来，别等详情接口。
  const inline = [...String(note?.title || '').matchAll(/[#＃]([^\s#＃]{1,24})/g)].map((match) => match[1].trim()).filter(Boolean);
  const fromDesc = [...String(note?.desc ?? note?.description ?? '').matchAll(/[#＃]([^\s#＃]{1,24})/g)].map((match) => match[1].trim()).filter(Boolean);
  return [...new Set([...explicit, ...inline, ...fromDesc])];
}

/** 命中的词去掉互为子串的重复项，只留最长的那个，避免「配色」和「复古配色」算两次。 */
function hitWords(text, words) {
  const list = [];
  for (const word of words) {
    if (word && text.includes(word)) list.push(word);
  }
  list.sort((a, b) => b.length - a.length);
  const kept = [];
  for (const word of list) {
    if (!kept.some((item) => item.includes(word))) kept.push(word);
  }
  return kept;
}

/**
 * 单条笔记打分。返回 {categoryId, categoryName, confidence, level, reason}。
 * 命中「话题」比命中标题更可信：话题是作者自己选的词，标题常带标题党。
 */
export function classifyNote(note = {}) {
  const title = textOf(note.title);
  const desc = textOf(note.desc ?? note.description);
  const tags = tagListOf(note);
  const tagText = tags.join(' ');

  let best = null;
  for (const category of XHS_CATEGORIES) {
    const tagStrong = hitWords(tagText, category.strong);
    const titleStrong = hitWords(title, category.strong);
    const descStrong = hitWords(desc, category.strong);
    const tagWeak = hitWords(tagText, category.weak);
    const titleWeak = hitWords(title, category.weak);

    let score = 0;
    if (tagStrong.length) score += 0.5;
    if (titleStrong.length) score += 0.45;
    if (descStrong.length) score += 0.2;
    if (tagWeak.length) score += 0.1;
    if (titleWeak.length) score += 0.15;
    // 一条强词都没有时最多 0.45+0.25，落不进高置信 —— 这正是「不猜」的来源。
    if (!score) continue;

    const confidence = Math.min(0.95, Math.round((0.45 + score) * 100) / 100);
    const reason = reasonOf({ tagStrong, titleStrong, descStrong, tagWeak, titleWeak });
    const candidate = { categoryId: category.id, categoryName: category.name, confidence, reason, priority: category.priority };
    if (!best || candidate.confidence > best.confidence || (candidate.confidence === best.confidence && candidate.priority < best.priority)) best = candidate;
  }

  if (!best) return { categoryId: '', categoryName: '', confidence: 0, level: 'low', reason: '' };
  return { ...best, level: levelOf(best.confidence) };
}

function reasonOf(parts) {
  if (parts.tagStrong.length) return `话题含「${parts.tagStrong[0]}」`;
  if (parts.titleStrong.length) return `标题含「${parts.titleStrong[0]}」`;
  if (parts.descStrong.length) return `正文含「${parts.descStrong[0]}」`;
  if (parts.tagWeak.length) return `话题含「${parts.tagWeak[0]}」`;
  if (parts.titleWeak.length) return `标题含「${parts.titleWeak[0]}」`;
  return '';
}

export function levelOf(confidence) {
  if (confidence >= XHS_CLASSIFY_HIGH) return 'high';
  if (confidence >= XHS_CLASSIFY_MID) return 'mid';
  return 'low';
}

/**
 * 现有专辑 → 分类的对应表。
 * 只认「名字里含分类名或分类强词」的专辑；同一分类命中多个时优先名字最短的，
 * 因为「配色」比「配色素材参考合集」更像用户的分类主入口。
 */
export function mapAlbums(albums = []) {
  const map = {};
  for (const category of XHS_CATEGORIES) {
    const nameKey = albumKeyOf(category.name);
    const wordKeys = category.strong.map(albumKeyOf).filter(Boolean);
    const candidates = [];
    for (const album of albums) {
      const key = albumKeyOf(album?.title ?? album?.name);
      if (!key) continue;
      if (key === nameKey) candidates.push({ album, rank: 0 });
      else if (key.includes(nameKey)) candidates.push({ album, rank: 1 });
      else if (wordKeys.some((word) => key.includes(word))) candidates.push({ album, rank: 2 });
    }
    if (!candidates.length) continue;
    candidates.sort((a, b) => a.rank - b.rank || String(a.album.title || '').length - String(b.album.title || '').length);
    map[category.id] = candidates[0].album;
  }
  return map;
}

/** 专辑名常见主题的同义词。只为「工具 / 食 / 装修」这类最常见的名字兜底，
 *  不在表里的专辑名仍按它自己的字面匹配（见 albumWords）。 */
const ALBUM_ALIASES = Object.freeze({
  工具: ['软件', '网站', '插件', '开源', 'app', '应用', '模型', '框架', 'cli', 'api', '神器', '库', '开发', '代码', '编程', '部署', '脚本', '终端', 'ide', '效率', 'ai'],
  软件: ['工具', '网站', '插件', '开源', 'app', '模型', '框架', 'cli', 'api', '神器', '开发', '代码'],
  食: ['食谱', '做法', '好吃', '烘焙', '甜品', '食材', '烹饪', '探店', '小吃', '早餐', '晚饭', '做菜', '炒菜', '菜谱', '美食', '做饭', '下厨', '厨房', '家常菜'],
  美食: ['食谱', '做法', '好吃', '烘焙', '甜品', '食材', '烹饪', '探店', '做菜', '炒菜', '菜谱', '做饭', '下厨', '厨房', '家常菜'],
  装修: ['家装', '硬装', '软装', '户型', '水电', '柜', '沙发', '地板', '瓷砖', '灯', '窗帘', '收纳', '改造', '全屋'],
  家装: ['装修', '户型', '水电', '柜', '沙发', '地板', '瓷砖', '灯', '窗帘', '收纳', '改造', '全屋'],
  摄影: ['拍摄', '机位', '镜头', '打光', '布光', '调色', '后期', '出片'],
  设计: ['版式', '排版', '配色', '字体', 'logo', '界面', 'ui', '视觉'],
  游戏: ['steam', '主机', '手游', '攻略', '联机', 'mod', 'fps'],
  ai: ['大模型', 'llm', 'agent', 'prompt', '提示词', 'deepseek', 'gpt', 'claude', 'codex', '智能体'],
});

/** 一个专辑能拿来匹配的词：专辑名自己的每段（≥2 字），加上同义词表里的补充。 */
export function albumWords(title) {
  const text = normalizeAlbumName(title);
  const words = new Set();
  for (const segment of text.split(/\s+/)) {
    if (Array.from(segment).length >= 2) words.add(segment.toLowerCase());
  }
  for (const [needle, list] of Object.entries(ALBUM_ALIASES)) {
    if (text.toLowerCase().includes(needle)) for (const word of list) words.add(word);
  }
  return [...words];
}

/**
 * 用「你的专辑名」判断归属：这是第二道规则，比固定分类表更贴近你自己的分类习惯。
 * 返回 {albumId, albumName, confidence, level, reason} 或 null。
 * 只认标题/话题里的直接命中；正文命中降一档，避免长文里随便提一句就被归类。
 */
export function matchAlbumByText(note = {}, albums = []) {
  const title = textOf(note.title).toLowerCase();
  const tagText = tagListOf(note).join(' ').toLowerCase();
  const desc = textOf(note.desc ?? note.description).toLowerCase();
  if (!title && !tagText) return null;

  let best = null;
  for (const album of albums) {
    const name = normalizeAlbumName(album?.title ?? album?.name);
    const full = name.toLowerCase();
    if (!full) continue;
    let confidence = 0;
    let reason = '';
    if (full.length >= 2 && (title.includes(full) || tagText.includes(full))) {
      confidence = 0.95;
      reason = `${tagText.includes(full)?'标签':'标题'}含「${name}」`;
    } else {
      const hit = albumWords(name).filter((word) => word.length >= 2).map((word) => {
        if (tagText.includes(word)) return { word, weight: 0.8 };
        if (title.includes(word)) return { word, weight: 0.8 };
        if (desc.includes(word)) return { word, weight: 0.65 };
        return null;
      }).filter(Boolean).sort((a, b) => b.weight - a.weight || b.word.length - a.word.length)[0];
      if (hit) {
        confidence = hit.weight;
        reason = `含「${hit.word}」`;
      }
    }
    if (!confidence) continue;
    const candidate = { albumId: String(album.id || ''), albumName: String(album.title || ''), confidence, level: levelOf(confidence), reason };
    if (!best || candidate.confidence > best.confidence) best = candidate;
  }
  return best && best.confidence >= XHS_CLASSIFY_MID ? best : null;
}

/**
 * 把「专辑名规则」和「AI 判定」合并进方案，再重算统计与推荐。
 * 原则：规则先命中就先定；AI 只处理规则没定下来的，并且只能选已有专辑。
 */
export function refinePlan(plan = {}, { albums = [], verdicts = [] } = {}) {
  const byName = new Map(albums.map((album) => [albumKeyOf(album?.title ?? album?.name), album]));
  const items = (plan.items || []).map((item) => {
    if (item.albumId) return item;
    const hit = matchAlbumByText(item, albums);
    if (!hit) return item;
    return { ...item, albumId: hit.albumId, albumName: hit.albumName, confidence: hit.confidence, level: hit.level, checked: hit.level === 'high', reason: hit.reason, source: 'album' };
  });

  for (const verdict of verdicts || []) {
    const item = items.find((entry) => entry.noteId === String(verdict.noteId || '') && !entry.albumId);
    if (!item) continue;
    const album = byName.get(albumKeyOf(verdict.albumName || ''));
    if (!album) continue;
    const confidence = Math.max(0, Math.min(0.95, Number(verdict.confidence) || 0));
    const level = levelOf(confidence);
    if (level === 'low') continue;
    item.albumId = String(album.id || '');
    item.albumName = String(album.title || '');
    item.confidence = confidence;
    item.level = level;
    item.checked = level === 'high';
    item.reason = verdict.reason || 'AI 判断';
    item.source = 'ai';
  }

  const pending = items.filter((item) => !item.albumId);
  const { recommendations: nextRecommendations } = recommendAlbums(pending, albums);
  return {
    ...plan,
    items,
    recommendations: nextRecommendations,
    stats: {
      total: items.length,
      skipped: plan.stats?.skipped || 0,
      high: items.filter((item) => item.level === 'high' && item.albumId).length,
      mid: items.filter((item) => item.level === 'mid' && item.albumId).length,
      low: pending.length,
      albums: new Set(items.map((item) => item.albumId).filter(Boolean)).size,
    },
  };
}

/**
 * 生成整理方案。
 * notes：{noteId,title,thumb,tags,desc}
 * albums：{id,title,count,thumb}
 * filed：{noteId: albumId}，已经归过的就不再处理（幂等）
 */
export function buildClassifyPlan({ notes = [], albums = [], filed = {}, limit = XHS_CLASSIFY_MAX_NOTES } = {}) {
  const albumMap = mapAlbums(albums);
  const albumIds = new Set(albums.map((album) => String(album?.id || '')).filter(Boolean));
  const items = [];
  const unmatched = [];
  let skipped = 0;

  for (const note of notes.slice(0, Math.max(1, Number(limit) || XHS_CLASSIFY_MAX_NOTES))) {
    const noteId = String(note?.noteId ?? note?.pid ?? note?.key ?? '');
    if (!noteId) continue;
    const filedAlbum = filed[noteId];
    // 已经归到某个专辑的，重跑时不再出现：重复写入只会让专辑里出现两份同名记录。
    if (filedAlbum && albumIds.has(String(filedAlbum))) {
      skipped += 1;
      continue;
    }
    const verdict = classifyNote(note);
    const album = verdict.categoryId ? albumMap[verdict.categoryId] : null;
    const base = {
      noteId,
      title: String(note?.title || ''),
      thumb: String(note?.thumb || note?.cover || ''),
      link: String(note?.pageUrl || ''),
      // 话题标签留在条目上：后面推荐新建专辑要用它，别在方案里丢掉。
      tags: tagListOf(note),
      categoryId: verdict.categoryId,
      categoryName: verdict.categoryName,
      confidence: verdict.confidence,
      level: verdict.level,
      reason: verdict.reason,
    };
    if (album && verdict.level !== 'low') {
      items.push({ ...base, albumId: String(album.id || ''), albumName: String(album.title || ''), checked: verdict.level === 'high', create: false });
    } else {
      // 低置信或分类没有对应专辑：进「待定」，不猜，等推荐或人工建新专辑。
      const pending = { ...base, albumId: '', albumName: '', checked: false, create: false };
      items.push(pending);
      unmatched.push({ ...pending, tags: tagListOf(note) });
    }
  }

  const { recommendations, unassigned } = recommendAlbums(unmatched, albums);
  return {
    items,
    recommendations,
    unassigned,
    stats: {
      total: items.length,
      skipped,
      high: items.filter((item) => item.level === 'high' && item.albumId).length,
      mid: items.filter((item) => item.level === 'mid' && item.albumId).length,
      low: items.filter((item) => !item.albumId).length,
      albums: new Set(items.map((item) => item.albumId).filter(Boolean)).size,
    },
    mappedAlbums: Object.fromEntries(Object.entries(albumMap).map(([id, album]) => [id, { id: String(album.id || ''), title: String(album.title || '') }])),
  };
}

/**
 * 推荐新专辑：只看「待定」的笔记，按它们自己的词聚堆。
 * 词来源两个，都必须是「用户自己的词」：
 *   · 笔记的话题标签（作者亲手选的）；
 *   · 规则已经判出分类、但你没有对应专辑时，那个分类名（封闭词表，不是现编的）。
 * 规则：同词 ≥3 条才推荐；一条笔记只进一个推荐（按条数从多到少认领）；
 * 名字与已有专辑重名时加序号，绝不编一个从没出现过的词。
 */
export function recommendAlbums(pendingNotes = [], albums = []) {
  const terms = new Map();
  let order = 0;
  const add = (note, name) => {
    const clean = normalizeAlbumName(name);
    const key = albumKeyOf(clean);
    if (!key) return;
    if (!terms.has(key)) terms.set(key, { name: clean, key, noteIds: [], first: order++ });
    terms.get(key).noteIds.push(note);
  };
  for (const note of pendingNotes) {
    const seen = new Set();
    const offer = (name) => {
      const key = albumKeyOf(normalizeAlbumName(name));
      if (!key || seen.has(key)) return;
      seen.add(key);
      add(note, name);
    };
    for (const tag of tagListOf(note)) offer(tag);
    // 规则已经认出主题、只是缺专辑：直接推荐用分类名建，精确度来自封闭词表。
    if (note.categoryId && note.categoryName) offer(note.categoryName);
  }

  // 条数多的先认领；条数一样时按「在收藏里第一次出现的先后」，
  // 不按字典序 —— 用户看到的顺序是列表顺序，字典序会让结果看起来随机。
  const candidates = [...terms.values()]
    .filter((term) => term.noteIds.length >= XHS_CLASSIFY_MIN_RECOMMEND)
    .sort((a, b) => b.noteIds.length - a.noteIds.length || a.first - b.first);

  const taken = new Set();
  const existingKeys = new Set(albums.map((album) => albumKeyOf(album?.title ?? album?.name)).filter(Boolean));
  const recommendations = [];
  for (const term of candidates) {
    if (recommendations.length >= XHS_CLASSIFY_MAX_RECOMMEND) break;
    const noteIds = [];
    const samples = [];
    for (const note of term.noteIds) {
      if (taken.has(note.noteId)) continue;
      taken.add(note.noteId);
      noteIds.push(note.noteId);
      if (samples.length < 3) samples.push(note.title);
    }
    if (noteIds.length < XHS_CLASSIFY_MIN_RECOMMEND) continue;
    const name = uniqueAlbumName(term.name, new Set([...existingKeys, ...recommendations.map((item) => albumKeyOf(item.name))]));
    if (!name) continue;
    recommendations.push({ name, key: albumKeyOf(name), from: term.name, count: noteIds.length, noteIds, sampleTitles: samples });
  }

  const unassigned = pendingNotes.filter((note) => !taken.has(note.noteId)).map((note) => note.noteId);
  return { recommendations, unassigned };
}

/** 名字冲突时加「2」「3」，仍受 20 字限制；实在塞不下就返回空，宁可不建。 */
export function uniqueAlbumName(name, existingKeys = new Set()) {
  const base = normalizeAlbumName(name);
  if (!base) return '';
  if (!existingKeys.has(albumKeyOf(base))) return base;
  for (let index = 2; index <= 9; index += 1) {
    const suffix = String(index);
    const candidate = normalizeAlbumName(base).slice(0, XHS_CLASSIFY_NAME_MAX - suffix.length) + suffix;
    if (!existingKeys.has(albumKeyOf(candidate))) return candidate;
  }
  return '';
}

/**
 * 把勾选的条目排成写操作：先建缺的专辑，再按专辑分批（每批 ≤50）。
 * 输入里的 create:true 表示这个 albumId 还不存在，值在 albumName 里。
 */
export function planWrites(items = [], { batchSize = XHS_CLASSIFY_BATCH } = {}) {
  const creates = [];
  const groups = new Map();
  for (const item of items) {
    if (!item || item.checked === false) continue;
    const noteId = String(item.noteId || '');
    if (!noteId) continue;
    const albumId = String(item.albumId || '');
    const albumName = normalizeAlbumName(item.albumName || '');
    if (!albumId && !albumName) continue;
    const key = albumId || `new:${albumKeyOf(albumName)}`;
    if (key.startsWith('new:') && !creates.some((entry) => entry.key === key)) creates.push({ key, name: albumName });
    if (!groups.has(key)) groups.set(key, { key, albumId, albumName, noteIds: [] });
    groups.get(key).noteIds.push(noteId);
  }
  const adds = [];
  for (const group of groups.values()) {
    // 来源是平台的新到旧顺序；归入专辑会置顶，因此先写旧笔记。
    // 必须在分批前反转，否则超过一批时批次之间仍会倒序。
    const ids = [...new Set(group.noteIds)].reverse();
    for (let index = 0; index < ids.length; index += batchSize) {
      adds.push({
        key: group.key,
        albumId: group.albumId,
        albumName: group.albumName,
        create: !group.albumId,
        noteIds: ids.slice(index, index + batchSize),
      });
    }
  }
  return { creates, adds };
}

/** 撤销：把一批 noteId 从同一专辑移出，同样按 50 条分批。 */
export function planUndoBatches(items = [], { batchSize = XHS_CLASSIFY_BATCH } = {}) {
  const groups = new Map();
  for (const item of items || []) {
    const albumId = String(item?.albumId || '');
    const noteId = String(item?.noteId || '');
    if (!albumId || !noteId) continue;
    if (!groups.has(albumId)) groups.set(albumId, []);
    groups.get(albumId).push(noteId);
  }
  const batches = [];
  for (const [albumId, ids] of groups) {
    const unique = [...new Set(ids)];
    for (let index = 0; index < unique.length; index += batchSize) batches.push({ albumId, noteIds: unique.slice(index, index + batchSize) });
  }
  return batches;
}
