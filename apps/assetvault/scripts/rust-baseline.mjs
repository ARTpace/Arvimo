// Phase 0 测量台：给「Rust 迁移」留一份可复现的现状数字。
//
// 目的只有一个——回答「扫描 10 万文件要几秒、缩略图 1000 张要几秒、列表查询 P95 多少」。
// 在这三个数字出来之前，任何「Rust 会更快」都是猜测。
//
// 用法（在 apps/assetvault 下）：
//   node scripts/rust-baseline.mjs                          # 默认：扫描 1 万文件 + 60 张缩略图 + 10 万行查询
//   node scripts/rust-baseline.mjs --files=100000 --rows=500000
//   node scripts/rust-baseline.mjs --only=scan --keep        # 只测扫描，保留数据集
//   node scripts/rust-baseline.mjs --out=docs/rust-baseline.json
//
// 三个基准都走**真实代码路径**，不是另写一份近似实现：
//   scan  → server/local-assets.mjs 的 scanLibraryPackages（前端搜索/库页用的就是它）
//   thumb → server/thumb-cache.mjs 的 thumbFor（缩略图墙用的就是它）
//   sql   → 真实 library.db 的建表语句 + 复刻 library-db.mjs 的两段式列表查询
//
// 数据集、缓存、数据库副本全部落在仓库根的 _local/bench/（已被 gitignore），不动用户资产库。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const library = path.resolve(here, '..');
const benchRoot = path.resolve(library, '../../_local/bench');

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const hit = argv.find(item => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const flag = name => argv.includes(`--${name}`);
const FILES = Math.max(100, Number(arg('files', 10000)) || 10000);
const ROWS = Math.max(1000, Number(arg('rows', 100000)) || 100000);
const THUMBS = Math.max(1, Number(arg('thumbs', 60)) || 60);
const REPEAT = Math.max(1, Number(arg('repeat', 3)) || 3);
const ITER = Math.max(1, Number(arg('iter', 10)) || 10);
const ONLY = new Set(String(arg('only', 'scan,thumb,sql')).split(',').map(s => s.trim()).filter(Boolean));
const OUT = arg('out', '');
const SEED_DB = arg('seed-db', 'J:\\资产\\.assetvault\\data\\library.db');

// ---------- 统计 ----------
const now = () => Number(process.hrtime.bigint()) / 1e6;
const quantile = (sorted, q) => {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};
const stats = list => {
  const sorted = [...list].sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50: Number(quantile(sorted, 0.5).toFixed(1)),
    p95: Number(quantile(sorted, 0.95).toFixed(1)),
    min: Number(sorted[0].toFixed(1)),
    max: Number(sorted[sorted.length - 1].toFixed(1)),
    mean: Number((sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(1)),
  };
};
const mb = bytes => Number((bytes / 1024 / 1024).toFixed(1));
const heapMb = () => mb(process.memoryUsage().heapUsed);

// ---------- 1x1 PNG，给扫描数据集当封面用 ----------
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function pool(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({length: Math.min(limit, items.length)}, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

// ---------- 数据集：N 个文件、按资产包组织 ----------
// 每包 = info.json + 1 张 png 封面 + 若干 txt，模拟 import 进来的真实包结构。
// 包数控制在 MAX_PACKAGES（默认 20000）以下，避免扫描在 2 万包处静默截断。
const FILES_PER_PACK = 9;

async function buildDataset(files) {
  const packs = Math.max(1, Math.ceil(files / (FILES_PER_PACK + 1)));
  const dir = path.join(benchRoot, `dataset-${files}`);
  if (fs.existsSync(dir)) {
    console.log(`[scan] 复用已有数据集 ${dir}`);
    return {dir, packs};
  }
  console.log(`[scan] 生成数据集：${packs} 包 / ${files} 文件 → ${dir}`);
  const started = now();
  let written = 0;
  await pool(Array.from({length: packs}, (_, i) => i), 24, async index => {
    const packDir = path.join(dir, `pack-${String(index).padStart(6, '0')}`);
    await fsp.mkdir(packDir, {recursive: true});
    const info = {
      name: `bench-asset-${index}`,
      uid: `bench-${index}`,
      url: `https://example.invalid/asset/${index}`,
      platform: 'bench',
      kind: 'model',
      bytes: 1024 * (1 + (index % 8)),
      createdAt: 1700000000000 + index * 1000,
    };
    await fsp.writeFile(path.join(packDir, 'info.json'), JSON.stringify(info));
    await fsp.writeFile(path.join(packDir, 'cover.png'), TINY_PNG);
    for (let f = 1; f < FILES_PER_PACK; f++) {
      await fsp.writeFile(path.join(packDir, `texture-${f}.txt`), 'x'.repeat(64));
    }
    written += FILES_PER_PACK + 1;
  });
  console.log(`[scan] 数据集就绪：${written} 文件，用时 ${Math.round(now() - started)}ms`);
  return {dir, packs};
}

async function benchScan() {
  const {scanLibraryPackages} = await import('../server/local-assets.mjs');
  const {dir} = await buildDataset(FILES);
  // 预热一次：Windows 上是冷启动缓存，第一遍必然偏慢，不能算进 P50。
  await scanLibraryPackages({roots: [dir], limit: FILES * 2});
  const runs = [];
  let summary = null;
  for (let i = 0; i < REPEAT; i++) {
    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = now();
    const result = await scanLibraryPackages({roots: [dir], limit: FILES * 2});
    const ms = now() - t0;
    runs.push(ms);
    summary = {
      packages: result.packages.length,
      files: result.files.length,
      truncated: result.truncated,
      packageHeapMb: heapMb(),
      heapGrowthMb: mb(process.memoryUsage().heapUsed - heapBefore),
    };
    console.log(`[scan] run ${i + 1}/${REPEAT}: ${Math.round(ms)}ms → ${result.packages.length} 包`);
  }
  return {
    target: `扫描 ${FILES} 文件（${summary.packages} 个资产包）`,
    ...stats(runs),
    files: FILES,
    packages: summary.packages,
    looseFiles: summary.files,
    truncated: summary.truncated,
    heapGrowthMb: summary.heapGrowthMb,
    perFileMs: Number((stats(runs).p50 / FILES).toFixed(3)),
  };
}

async function benchThumb() {
  const cacheDir = path.join(benchRoot, 'thumbs-cache');
  process.env.ASSETVAULT_THUMB_DIR = cacheDir;
  const {thumbFor, cacheStats} = await import('../server/thumb-cache.mjs');
  const sourceDir = path.join(benchRoot, `thumbs-src-${THUMBS}`);
  const source = path.join(library, 'src/library/mascot.png');
  if (!fs.existsSync(source)) throw Error(`缺少测试图：${source}`);
  if (!fs.existsSync(sourceDir)) {
    await fsp.mkdir(sourceDir, {recursive: true});
    const bytes = await fsp.readFile(source);
    await pool(Array.from({length: THUMBS}, (_, i) => i), 16, async i =>
      fsp.writeFile(path.join(sourceDir, `sample-${String(i).padStart(4, '0')}.png`), bytes));
  }
  const files = (await fsp.readdir(sourceDir)).map(name => path.join(sourceDir, name));

  // 冷启动：清空缓存的每次都是真解码 + 真编码。
  await fsp.rm(cacheDir, {recursive: true, force: true});
  await fsp.mkdir(cacheDir, {recursive: true});
  const cold = [];
  for (const file of files) {
    const t0 = now();
    await thumbFor(file, {width: 384, format: 'png'});
    cold.push(now() - t0);
  }
  const coldStats = stats(cold);
  console.log(`[thumb] 冷启动 ${cold.length} 张：P50 ${coldStats.p50}ms / P95 ${coldStats.p95}ms`);

  // 热命中：同一批文件再走一遍，只剩缓存查找与文件读。
  const warm = [];
  for (const file of files) {
    const t0 = now();
    await thumbFor(file, {width: 384, format: 'png'});
    warm.push(now() - t0);
  }
  const warmStats = stats(warm);
  console.log(`[thumb] 缓存命中 ${warm.length} 张：P50 ${warmStats.p50}ms / P95 ${warmStats.p95}ms`);
  const cache = await cacheStats().catch(() => null);

  return {
    target: `缩略图 ${files.length} 张（384px PNG，${path.basename(source)} 源图）`,
    cold: {...coldStats, throughputPerSec: Number((1000 / coldStats.p50).toFixed(1))},
    warm: {...warmStats, throughputPerSec: Number((1000 / warmStats.p50).toFixed(1))},
    cacheBytes: cache?.bytes ?? null,
    perKiloColdSec: Number(((coldStats.p50 * 1000) / 1000).toFixed(1)),
  };
}

// ---------- SQL 基准：真实 schema + 真实两段式列表查询 ----------
const PLANS = [
  {
    name: '首页列表（默认排序）',
    where: `state = 'active'`,
    params: [],
    orderBy: 'added_at DESC, position DESC, uid',
    index: 'assets_cover_state_added_idx',
  },
  {
    name: '类型筛选 + 时间排序',
    where: `state = 'active' AND kind = ?`,
    params: ['model'],
    orderBy: 'added_at DESC, uid',
    index: 'assets_cover_state_kind_idx',
  },
  {
    name: '关键词检索（FTS trigram）',
    where: `state = 'active' AND uid IN (SELECT uid FROM assets_fts WHERE body LIKE ?)`,
    params: ['%bench-name-1234%'],
    orderBy: 'added_at DESC, uid',
    index: '',
  },
];

async function buildBigDb(rows) {
  const file = path.join(benchRoot, `db-${rows}.db`);
  if (fs.existsSync(file)) {
    // 上次可能建到一半就失败（DDL 阶段被切断），行数对不上就当脏文件重建。
    const Database = (await import('better-sqlite3')).default;
    let existing = -1;
    try {
      const probe = new Database(file, {readonly: true, fileMustExist: true});
      existing = Number(probe.prepare('select count(*) n from assets').get().n);
      probe.close();
    } catch { existing = -1; }
    if (existing === rows) {
      console.log(`[sql] 复用已有数据库 ${file}（${existing} 行）`);
      return file;
    }
    console.log(`[sql] 已有文件行数不符（${existing} ≠ ${rows}），重建`);
    await fsp.rm(file, {force: true});
  }
  if (!fs.existsSync(SEED_DB)) throw Error(`缺少种子库，用 --seed-db= 指定真实 library.db：${SEED_DB}`);
  console.log(`[sql] 用真实 schema 建 ${rows} 行基准库 → ${file}`);
  const Database = (await import('better-sqlite3')).default;
  const seed = new Database(SEED_DB, {readonly: true, fileMustExist: true});
  // fts5 的影子表（_data/_idx/_content/_docsize/_config）由虚拟表自己创建，不能手工再建一次。
  // 注意只对 table 生效：普通索引名也常以 _idx 结尾（assets_cover_state_added_idx），不能一起滤掉。
  const shadowTable = /_(data|idx|content|docsize|config)$/;
  const ddl = seed.prepare("select type,name,sql from sqlite_master where sql is not null and name not like 'sqlite_%' order by case type when 'table' then 0 else 1 end")
    .all()
    .filter(item => !(item.type === 'table' && shadowTable.test(item.name)));
  seed.close();

  await fsp.rm(file, {force: true});
  const db = new Database(file);
  db.pragma('journal_mode = DELETE');
  db.pragma('synchronous = OFF');
  for (const item of ddl) {
    try { db.exec(item.sql); } catch (error) { if (!/already exists/i.test(error.message)) throw error; }
  }

  const insert = db.prepare(`INSERT INTO assets
    (uid,position,state,payload,name,author,platform,rating,note,favorite,added_at,kind,width,height,long_edge,bytes,color_h,rev,updated_at,tags_text,category_text,downloadable,ocr_text)
    VALUES (@uid,@position,@state,@payload,@name,@author,@platform,@rating,@note,@favorite,@added_at,@kind,@width,@height,@long_edge,@bytes,@color_h,1,@added_at,@tags,@category,0,'')`);
  const insertFts = db.prepare('INSERT INTO assets_fts (uid, body) VALUES (?, ?)');
  const kinds = ['model', 'image', 'material', 'audio'];
  const batch = db.transaction(list => {
    for (const row of list) {
      insert.run(row);
      insertFts.run(row.uid, `${row.name} ${row.author} ${row.tags}`);
    }
  });
  const started = now();
  const CHUNK = 5000;
  for (let start = 0; start < rows; start += CHUNK) {
    const list = [];
    for (let i = start; i < Math.min(start + CHUNK, rows); i++) {
      list.push({
        uid: `bench-uid-${i}`,
        position: i,
        state: 'active',
        payload: '{}',
        name: `bench-name-${i}`,
        author: `author-${i % 97}`,
        platform: ['sketchfab', 'polyhaven', 'local'][i % 3],
        rating: i % 6,
        note: '',
        favorite: i % 11 === 0 ? 1 : 0,
        added_at: 1700000000000 + i * 1000,
        kind: kinds[i % kinds.length],
        width: 1024,
        height: 1024,
        long_edge: 1024,
        bytes: 1024 * (1 + (i % 512)),
        color_h: i % 360,
        tags: `tag-${i % 50} bench`,
        category: '素材',
      });
    }
    batch(list);
    if ((start / CHUNK) % 4 === 0) process.stdout.write(`[sql] 已写入 ${start + list.length} 行\r`);
  }
  db.exec('ANALYZE');
  db.close();
  console.log(`\n[sql] 基准库就绪：${rows} 行，用时 ${Math.round(now() - started)}ms，${mb(fs.statSync(file).size)}MB`);
  return file;
}

async function benchSql(rows) {
  const file = await buildBigDb(rows);
  const Database = (await import('better-sqlite3')).default;
  const db = new Database(file, {readonly: true, fileMustExist: true});
  const total = db.prepare(`select count(*) n from assets where state='active'`).get().n;
  const results = [];

  // 复刻 library-db.mjs 的列表读法：COUNT → 取当页 uid → IN 回表拿 payload → JSON 序列化。
  // 三段分开计时，否则「count 全表扫」的成本会被误读成「分页慢」。
  const runPlan = (plan, useIndex) => {
    const hinted = useIndex && plan.index;
    const countSql = hinted
      ? `SELECT count(*) AS n FROM assets a INDEXED BY ${plan.index} WHERE ${plan.where}`
      : `SELECT count(*) AS n FROM assets a WHERE ${plan.where}`;
    const pageSql = hinted
      ? `SELECT a.uid FROM assets a INDEXED BY ${plan.index} WHERE ${plan.where} ORDER BY ${plan.orderBy} LIMIT ? OFFSET ?`
      : `SELECT a.uid FROM assets a WHERE ${plan.where} ORDER BY ${plan.orderBy} LIMIT ? OFFSET ?`;
    const count = db.prepare(countSql);
    const page = db.prepare(pageSql);
    const fetch = db.prepare('SELECT a.* FROM assets a WHERE a.uid IN (SELECT value FROM json_each(?))');
    return {
      count: () => count.get(...plan.params).n,
      page: () => page.all(...plan.params, 60, 0).map(row => row.uid),
      fetch: uids => JSON.stringify(fetch.all(JSON.stringify(uids))),
    };
  };

  for (const plan of PLANS) {
    for (const useIndex of [false, true]) {
      if (useIndex && !plan.index) continue;
      let steps;
      try { steps = runPlan(plan, useIndex); steps.count(); steps.page(); } catch (error) { console.log(`[sql] 跳过 ${plan.name}：${error.message}`); continue; }
      const countMs = [], pageMs = [], fetchMs = [], fullMs = [];
      let payloadBytes = 0;
      for (let i = 0; i < ITER; i++) {
        const t0 = now();
        steps.count();
        const t1 = now();
        const uids = steps.page();
        const t2 = now();
        const body = steps.fetch(uids);
        const t3 = now();
        countMs.push(t1 - t0); pageMs.push(t2 - t1); fetchMs.push(t3 - t2); fullMs.push(t3 - t0);
        payloadBytes = body.length;
      }
      const s = stats(fullMs);
      results.push({
        query: plan.name,
        path: useIndex ? `INDEXED BY ${plan.index}` : '自然计划',
        total: s.n,
        count: stats(countMs),
        page: stats(pageMs),
        fetch: stats(fetchMs),
        full: s,
        payloadKb: Number((payloadBytes / 1024).toFixed(1)),
      });
      const c = stats(countMs), p = stats(pageMs), f = stats(fetchMs);
      console.log(`[sql] ${plan.name} / ${useIndex ? '强制索引' : '自然计划'}：总计 P50 ${s.p50}ms P95 ${s.p95}ms`
        + `（count ${c.p50} / page ${p.p50} / fetch ${f.p50}）`);
    }
  }
  db.close();
  return {target: `${total} 条 active 资产（真实 schema，合成数据）`, total, rows, queryCount: PLANS.length, results};
}

// ---------- 主流程 ----------
const started = now();
await fsp.mkdir(benchRoot, {recursive: true});
console.log(`[bench] 工作目录 ${benchRoot}`);
console.log(`[bench] Node ${process.version} / ${os.type()} ${os.release()} / ${os.cpus()[0]?.model} × ${os.cpus().length}`);

const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: `${os.type()} ${os.release()}`,
  cpu: `${os.cpus()[0]?.model} × ${os.cpus().length}`,
  memoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
  benchRoot,
};

try {
  if (ONLY.has('scan')) report.scan = await benchScan();
  if (ONLY.has('thumb')) report.thumb = await benchThumb();
  if (ONLY.has('sql')) report.sql = await benchSql(ROWS);
} finally {
  if (!flag('keep') && ONLY.has('scan')) {
    // 数据集默认保留（重建很慢），只有显式 --clean 才删。
    if (flag('clean')) await fsp.rm(path.join(benchRoot, `dataset-${FILES}`), {recursive: true, force: true});
  }
}

report.elapsedSec = Number(((now() - started) / 1000).toFixed(1));
const json = JSON.stringify(report, null, 2);
if (OUT) {
  const target = path.isAbsolute(OUT) ? OUT : path.resolve(library, OUT);
  await fsp.mkdir(path.dirname(target), {recursive: true});
  await fsp.writeFile(target, json);
  console.log(`\n[bench] 结果已写入 ${target}`);
}
console.log(`\n[bench] 总用时 ${report.elapsedSec}s`);
console.log(json);
