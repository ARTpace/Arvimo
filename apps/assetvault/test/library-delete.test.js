// 删除文件契约（2026-12-03 排查「删了刷新又回来」后补）：
//   1) 可删除目录内的零散文件 / 素材包：真的删盘，重扫不再出现；
//   2) 可删除目录外的关联原文件：记录照摘，但接口必须把没删成的路径放进 skipped 回给前端，
//      不许静默回一个「全删好了」——文件留盘是事实，前端要靠 skipped 提醒用户；
//   3) 回收站彻底删除（/api/library/assets/remove）后，刷新时不许被「下载恢复」复活：
//      remove 必须把 uid 记进 dropped 名单，load() 的 recovered 要跳过名单里的 uid。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createLibraryServer} from '../server/library.mjs';

async function fixture(t, {jobs = []} = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'av-delete-'));
  const dataDir = path.join(dir, 'data');
  const downloadDir = path.join(dir, 'downloads');
  const importRoot = path.join(dir, 'assets');
  await fs.mkdir(dataDir, {recursive: true});
  await fs.mkdir(downloadDir, {recursive: true});
  await fs.mkdir(importRoot, {recursive: true});
  await fs.writeFile(path.join(dataDir, 'import-roots.json'), JSON.stringify([importRoot]));
  const downloads = {
    dataDir, defaultFolder: downloadDir, legacyRoots: [],
    settings: {folder: downloadDir},
    jobs: typeof jobs === 'function' ? jobs({dir, downloadDir, importRoot}) : jobs,
    dismissedDownloads: new Set(), save() {},
    snapshot() { return {jobs: this.jobs.map(job => ({...job, fileExists: !!job.filePath && fss.existsSync(job.filePath)}))}; },
  };
  const server = createLibraryServer({cacheDir: dataDir, downloads, collect: false, backup: false});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
    await fs.rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}).catch(() => {});
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {'content-type': 'application/json', 'x-sfx-local': '1'};
  const post = async (route, body) => {
    const response = await fetch(base + route, {method: 'POST', headers, body: JSON.stringify(body ?? {})});
    return {status: response.status, data: await response.json().catch(() => ({}))};
  };
  const get = async route => {
    const response = await fetch(base + route, {headers});
    return {status: response.status, data: await response.json().catch(() => ({}))};
  };
  return {dir, dataDir, downloadDir, importRoot, post, get};
}

const blobWith = models => JSON.stringify({
  version: 2, models, trashed: [], aiTags: {}, userTags: {}, userMeta: {},
  favorites: [], assetProbe: {}, history: [], tasks: [], options: {},
});

test('零散文件与素材包：删除真的落盘，强制重扫不再出现', async t => {
  const f = await fixture(t);
  const pkgUid = 'a'.repeat(32);
  await fs.writeFile(path.join(f.importRoot, 'loose.png'), 'pngdata');
  await fs.mkdir(path.join(f.importRoot, 'mypkg'));
  await fs.writeFile(path.join(f.importRoot, 'mypkg', 'info.json'), JSON.stringify({uid: pkgUid, title: 'mypkg', kind: 'model'}));
  await fs.writeFile(path.join(f.importRoot, 'mypkg', 'model.glb'), 'glbdata');

  const loose = await f.post('/api/library/delete', {root: f.importRoot, rel: 'loose.png'});
  assert.equal(loose.status, 200);
  assert.equal(loose.data.removed.length, 1);
  assert.deepEqual(loose.data.skipped, []);
  assert.equal(fss.existsSync(path.join(f.importRoot, 'loose.png')), false);

  const pkg = await f.post('/api/library/delete', {root: f.importRoot, rel: 'mypkg', uid: pkgUid});
  assert.equal(pkg.status, 200);
  assert.equal(pkg.data.removed.length, 1);
  assert.equal(fss.existsSync(path.join(f.importRoot, 'mypkg')), false);

  const scan = await f.post('/api/library/scan?force=1');
  assert.equal((scan.data.files || []).some(file => file.rel === 'loose.png'), false);
  assert.equal((scan.data.packages || []).some(item => item.rel === 'mypkg'), false);
});

test('目录外的关联原文件：记录摘掉、文件留盘必须进 skipped，不许假报删好', async t => {
  const f = await fixture(t);
  const uid = 'd'.repeat(32);
  const outside = path.join(f.dir, 'outside');
  await fs.mkdir(outside);
  const file = path.join(outside, 'orig.png');
  await fs.writeFile(file, 'origdata');
  await f.post('/api/library-state', {'sfx-library-v2': blobWith([
    {uid, name: 'orig', storageMode: 'linked', filePath: file, localRoot: outside, localRel: 'orig.png'},
  ])});

  const result = await f.post('/api/library/delete', {jobId: '', uid});
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.removed, [], '目录外的文件不该被删，也不该假装删了');
  assert.ok(result.data.skipped.some(item => path.resolve(item) === path.resolve(file)), '没删成的路径必须回给前端提醒用户');
  assert.equal(fss.existsSync(file), true, '白名单外的原文件绝不能被误删');
  const page = await f.get('/api/library/catalog/page?offset=0&limit=10');
  assert.equal((page.data.items || []).some(item => item.uid === uid), false, '记录仍然要摘掉');
});

test('回收站彻底删除后，刷新不许被下载恢复复活', async t => {
  const uid = 'e'.repeat(32);
  // saved 任务 + 文件保留是「彻底删除记录」的设计前提，也是旧行为复活的来源。
  const f = await fixture(t, {jobs: ({downloadDir}) => [{
    id: 'job1', uid, state: 'saved', finishedAt: Date.now(),
    filePath: path.join(downloadDir, 'jobpkg'), downloadRoot: downloadDir,
  }]});
  const jobPath = path.join(f.downloadDir, 'jobpkg');
  await fs.mkdir(jobPath);
  await fs.writeFile(path.join(jobPath, 'info.json'), JSON.stringify({uid, title: 'jobpkg', kind: 'model'}));
  await fs.writeFile(path.join(jobPath, 'model.glb'), 'glbdata');
  await f.post('/api/library-state', {'sfx-library-v2': blobWith([
    {uid, name: 'jobpkg', filePath: jobPath},
  ])});

  // 先确认前提成立：没删之前，这条资产确实会出现在刷新时的 recovered 里。
  const before = await f.get('/api/library-state?catalog=paged');
  assert.ok((before.data.recovered || []).some(item => item.uid === uid), '前提：saved 任务会进 recovered');

  const purge = await f.post('/api/library/assets/remove', {uids: [uid]});
  assert.equal(purge.status, 200);
  assert.equal(purge.data.removed, 1);

  const dropped = JSON.parse(await fs.readFile(path.join(f.dataDir, 'state', 'dropped-uids.json'), 'utf8'));
  assert.ok(dropped.includes(uid), '彻底删除必须把 uid 记进 dropped 名单');

  const state = await f.get('/api/library-state?catalog=paged');
  assert.equal((state.data.recovered || []).some(item => item.uid === uid), false,
    '已删资产不能再从 recovered 里回来，前端会把它 asset:add 复活');
});
