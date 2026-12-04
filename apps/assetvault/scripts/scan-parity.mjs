// 正确性对照：优化前后必须产出**完全相同**的扫描结果。
// 用法（在 apps/assetvault 下）：
//   node scripts/scan-parity.mjs --baseline=<改动前的提交或分支>
// 脚本会把那个版本从 git 里取到 server/_baseline-local-assets.mjs，同一批数据集各跑一遍，
// 逐字段比对 packages / files 的 digest，最后删掉临时文件。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const library = path.resolve(here, '..');
const repo = path.resolve(library, '../..');
const baselineRev = (process.argv.find(arg => arg.startsWith('--baseline=')) || '').slice('--baseline='.length) || 'HEAD~1';

const baselinePath = path.join(library, 'server/_baseline-local-assets.mjs');
fs.writeFileSync(baselinePath, execFileSync('git', ['-C', repo, 'show', `${baselineRev}:apps/assetvault/server/local-assets.mjs`], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024}));
console.log(`基线实现：${baselineRev}`);

const root = path.resolve(here, '../../../_local/bench/dataset-10000');

// 包数据集只覆盖「有 info.json 的包」这一条路。再补一棵混合树，把零散文件、
// 分类目录、通用格式子目录、图片包、模型包、隐藏目录、导入分组目录都摆一遍。
const mixedRoot = path.resolve(here, '../../../_local/bench/parity-tree');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function ensureMixedTree() {
  const {rm, mkdir, writeFile} = await import('node:fs/promises');
  await rm(mixedRoot, {recursive: true, force: true});
  const put = async (rel, body = 'x') => {
    const file = path.join(mixedRoot, rel);
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file, body);
  };
  // 1) 标准资产包
  await put('pack-a/info.json', JSON.stringify({name: 'Pack A', uid: 'uid-a', platform: 'sketchfab', kind: 'model'}));
  await put('pack-a/model.glb', Buffer.alloc(2048, 1));
  await put('pack-a/textures/albedo.png', PNG);
  // 2) 没有 info.json 的模型包（模型 + 贴图子目录）
  await put('misc-model/robot.glb', Buffer.alloc(1024, 2));
  await put('misc-model/tex/base.png', PNG);
  // 3) 分类目录下的一堆零散图片（应该出单张卡，不被吞成一个包）
  for (let i = 0; i < 3; i++) await put(`图片/其他图片/photo-${i}.png`, PNG);
  // 4) 通用格式子目录（textures/ 下同格式 → 合成一个包）
  for (const ext of ['png', 'png', 'png']) await put(`material/textures/map-${Math.random().toString(16).slice(2, 6)}.${ext}`, PNG);
  // 5) 叶子目录里 ≥2 张图 → 图片素材包
  await put('album/a.png', PNG);
  await put('album/b.png', PNG);
  // 6) 隐藏目录与导入分组目录应当被跳过
  await put('.hidden/should-skip.png', PNG);
  await put('imported/.assetvault-import-group', 'group');
  await put('imported/should-skip.glb', Buffer.alloc(64));
  // 7) 库自己生成的说明书：主文件在 → 跳过；主文件没了 → 被清掉
  await put('misc-model/robot.glb.info.json', JSON.stringify({uid: 'robot'}));
  await put('orphan/gone.glb.info.json', JSON.stringify({uid: 'gone'}));
  return mixedRoot;
}

const datasets = [root, await ensureMixedTree()];

const {scanLibraryPackages: nextScan} = await import('../server/local-assets.mjs');
const {scanLibraryPackages: baseScan} = await import('../server/_baseline-local-assets.mjs');
process.on('exit', () => { try { fs.rmSync(baselinePath, {force: true}); } catch {} });

const digest = (value) => crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 12);

// 只取稳定字段：describe() 里带的时间戳类字段两边应当一致，但也有可能夹带生成时刻。
const pkgKey = pkg => ({
  rel: pkg.rel,
  uid: pkg.uid ?? null,
  type: pkg.type ?? null,
  mtime: pkg.mtime ?? null,
  bytes: pkg.bytes ?? null,
  fileCount: pkg.fileCount ?? null,
  cover: pkg.cover ?? null,
  main: pkg.main ?? null,
  kind: pkg.kind ?? null,
  title: pkg.title ?? null,
  copies: pkg.copies ?? null,
});
const fileKey = item => ({
  rel: item.rel, name: item.name, ext: item.ext, kind: item.kind, bytes: item.bytes, mtime: item.mtime, addedAt: item.addedAt,
});

const run = async (scan, label, dir, limit = 200000) => {
  const started = Date.now();
  const result = await scan({roots: [dir], limit});
  const ms = Date.now() - started;
  const packages = result.packages.map(pkgKey);
  const files = result.files.map(fileKey);
  console.log(`[${label}] ${path.basename(dir)} ${ms}ms → ${packages.length} 包 / ${files.length} 零散文件，truncated=${result.truncated}`);
  return {packages, files, digestP: digest(packages), digestF: digest(files), truncated: result.truncated};
};

let failed = false;
for (const dir of datasets) {
  for (const limit of [200000, 3, 1]) {
    const base = await run(baseScan, '基线', dir, limit);
    const next = await run(nextScan, '优化后', dir, limit);

    const sameP = base.digestP === next.digestP;
    const sameF = base.digestF === next.digestF;
    const sameT = base.truncated === next.truncated;
    console.log(`  limit=${limit}｜包 ${base.packages.length}/${next.packages.length} ${sameP ? '✓' : '✗'}｜文件 ${base.files.length}/${next.files.length} ${sameF ? '✓' : '✗'}｜truncated ${sameT ? '✓' : '✗'}`);

    if (!sameP) {
      failed = true;
      const limitMax = Math.max(base.packages.length, next.packages.length);
      for (let i = 0; i < limitMax; i++) {
        const a = JSON.stringify(base.packages[i]);
        const b = JSON.stringify(next.packages[i]);
        if (a !== b) { console.log(`  首个差异 packages[${i}]:\n    基线 ${a}\n    新版 ${b}`); break; }
      }
    }
    if (!sameF) {
      failed = true;
      const limitMax = Math.max(base.files.length, next.files.length);
      for (let i = 0; i < limitMax; i++) {
        const a = JSON.stringify(base.files[i]);
        const b = JSON.stringify(next.files[i]);
        if (a !== b) { console.log(`  首个差异 files[${i}]:\n    基线 ${a}\n    新版 ${b}`); break; }
      }
    }
  }
}

console.log(failed ? '\n结论：存在差异，不能合并' : '\n结论：所有数据集、所有截断档位逐字段一致');
process.exit(failed ? 1 : 0);
