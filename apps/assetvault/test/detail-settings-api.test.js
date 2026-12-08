// 高清画质开关的接口契约：GET 返回当前档位，POST 切换并对之后生成生效。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const boot = async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'detail-settings-api-'));
  const {createLibraryServer} = await import('../server/library.mjs');
  const server = createLibraryServer({
    cacheDir: dataDir,
    downloads: {dataDir, jobs: [], snapshot: () => ({jobs: []})},
    collect: false,
    backup: false,
    lanSharing: {handle: async () => false},
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {base, dataDir, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })};
};

const call = (base, method, payload) => fetch(base + '/api/local/detail-settings', {
  method,
  headers: {'content-type': 'application/json', 'x-sfx-local': '1'},
  ...(payload === undefined ? {} : {body: JSON.stringify(payload)}),
});

test('默认无损；切到有损后读回有损，落盘文件同步', async t => {
  const f = await boot();
  t.after(async () => { await f.close(); await fs.rm(f.dataDir, {recursive: true, force: true}); });

  const first = await call(f.base, 'GET');
  assert.equal(first.status, 200);
  const initial = await first.json();
  assert.equal(initial.lossy, false);
  assert.equal(initial.encoding, 'lossless-v1');

  const saved = await call(f.base, 'POST', {lossy: true});
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.equal(body.lossy, true);
  assert.equal(body.encoding, 'lossy92-v1');

  const reread = await (await call(f.base, 'GET')).json();
  assert.equal(reread.lossy, true);
  assert.equal(reread.encoding, 'lossy92-v1');

  const onDisk = JSON.parse(await fs.readFile(path.join(f.dataDir, 'detail-settings.json'), 'utf8'));
  assert.equal(onDisk.lossy, true);

  // 切回无损
  const back = await (await call(f.base, 'POST', {lossy: false})).json();
  assert.equal(back.encoding, 'lossless-v1');
});

test('非法请求体返回 400 且不改档位', async t => {
  const f = await boot();
  t.after(async () => { await f.close(); await fs.rm(f.dataDir, {recursive: true, force: true}); });

  // 空的/坏掉的请求体不能把档位改掉
  const broken = await fetch(f.base + '/api/local/detail-settings', {
    method: 'POST', headers: {'content-type': 'application/json'}, body: '{not json',
  });
  assert.equal(broken.status, 400);
  const state = await (await call(f.base, 'GET')).json();
  assert.equal(state.lossy, false);
  assert.equal(state.encoding, 'lossless-v1');
});
