// AI 桥接层回归测试：用本地 mock 服务替代真实工作台，验证
// 端口发现 / 本地请求标识 / 授权闸门 / 语义方法映射，以及 MCP stdio 握手与工具调用。
// 不联网、不碰用户数据、不启动真实服务。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {createClient} from '../server/ai-client.mjs';
import {pictureSiteJobUid} from '../src/library/platforms.js';
import {pictureWindow} from '../server/picture-index.mjs';
import {modelSnapshot} from '../server/downloads.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL = {
  uid: '0123456789abcdef0123456789abcdef',
  name: '低多边形树',
  author: '测试作者',
  license: 'CC BY 4.0',
  downloadable: true,
  url: 'https://sketchfab.com/models/0123456789abcdef0123456789abcdef',
  thumbnail: 'https://example.com/thumb.jpg',
  tags: ['tree', 'lowpoly'],
};
const JOB = {
  id: 'job-1', uid: MODEL.uid, name: MODEL.name, kind: 'sketchfab',
  state: 'saved', stage: 'saved', message: '已完成', filePath: 'H:\\Models\\tree.zip',
  fileExists: true, sha256: 'abc123', logs: ['准备', '校验', '完成'],
};
const LIBRARY_ITEM = {
  uid: MODEL.uid, name: '室内设计效果图', platform: 'local', kind: 'images',
  thumbnail: '/api/local/thumb?w=512&root=H%3A%5CModels&rel=tree.png',
  filePath: 'H:\\Models\\tree.png', width: 512, height: 512,
};
const IMAGE_ITEM = {
  uid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', platform: 'pexels', name: '森林小路',
  author: '测试摄影师', thumbnail: '/api/local/thumb?w=512&root=H%3A%5CModels&rel=tree.png',
  url: 'https://example.com/forest.jpg', pageUrl: 'https://www.pexels.com/photo/forest-1/',
  assetType: 'image', width: 1920, height: 1080, tags: ['forest', 'path'],
};
// 1×1 透明 PNG：只验证「图片内容块真的带上了字节」，不关心画面。
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let server;
let port;
let tmpDir;
const seen = [];

async function startMock() {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'assetvault-ai-test-'));
  await fs.writeFile(path.join(tmpDir, 'placeholder.txt'), 'wait-for-port');
  server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    seen.push({method: req.method, path: req.url, body, local: req.headers['x-sfx-local']});
    const send = (status, value) => {
      res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
      res.end(JSON.stringify(value));
    };
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    // /api/health 在真实服务里不要求本地请求标识（端口发现就是靠它），mock 必须一致，
    // 否则客户端会判定这个端口不是 AssetVault，然后回退到用户本机真实运行的服务。
    if (pathname === '/api/health' && req.method === 'GET') return send(200, {name: 'assetvault-local-library', version: '3.12.0'});
    if (req.headers['x-sfx-local'] !== '1') return send(403, {error: '缺少本地请求标识'});
    if (pathname === '/api/platforms') return send(200, {zcool: false, pixabayKeySet: true, pixabayKey: 'mock-secret'});
    if (pathname === '/api/picture-site/resolve') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const platform = params.get('platform');
      if (platform === 'zcool') return send(403, {error: '该图站已关闭，请在设置 → 平台模块中开启'});
      if (platform === 'xiaohongshu') return send(400, {error: '需要登录或验证'});
      if (platform === 'pixabay-video') return send(400, {error: '请在平台设置填写 Pixabay API key'});
      if (platform === 'bilibili') return send(200, {items: [], warning: '只返回试看'});
      if (platform === 'netease' || platform === 'pexels-video') {
        const type = platform === 'netease' ? 'audio' : 'video';
        const pageUrl = type === 'audio' ? 'https://music.163.com/song?id=123' : 'https://www.pexels.com/video/123/';
        const data = await pictureWindow(platform, params.get('url'), Number(params.get('limit')), {
          collect: async () => ({items: [{type, pageUrl, url: type === 'video' ? 'https://stream.example/a.mp4?sig=mock-secret' : ''}]}),
        });
        return send(200, data);
      }
      const items = Array.from({length: 105}, (_, i) => ({title: `Photo ${i}`, pageUrl: `https://www.pexels.com/photo/${i}/`, url: 'https://stream.example/a.jpg?sig=mock-secret', thumb: 'https://stream.example/preview.jpg'}));
      return send(200, {items: items.slice(0, Number(params.get('limit'))), complete: true, total: items.length, truncated: items.length > Number(params.get('limit'))});
    }
    if (pathname === '/api/downloads/capabilities') return send(200, {version: '3.12.0', browserRuntime: true});
    if (pathname === '/api/exports/targets') return send(200, [{id: 'blender', label: 'Blender', kind: 'bridge', configured: true}]);
    if (pathname === '/api/search' && req.method === 'POST') return send(200, {models: [MODEL, {...MODEL, uid: 'fedcba9876543210fedcba9876543210', name: '第二棵树'}], next: 'cursor-next', source: 'Sketchfab 在线搜索', warnings: []});
    if (pathname === '/api/scan' && req.method === 'POST') return send(200, {models: [MODEL], source: '单个模型', warnings: []});
    if (pathname === '/api/downloads/tasks' && req.method === 'POST') {
      if (body.authorized !== true) return send(400, {error: '请先确认拥有模型下载和使用授权'});
      return send(200, {added: ['job-1'], duplicates: [], opened: []});
    }
    if (pathname === '/api/downloads' && req.method === 'GET') return send(200, {version: 1, settings: {paused: false}, jobs: [JOB]});
    if (pathname === '/api/downloads/actions' && req.method === 'POST') return send(200, {errors: [], jobs: [JOB]});
    if (pathname === '/api/library-state' && req.method === 'GET') return send(200, {models: [MODEL], favorites: [MODEL.uid], exportSettings: {format: 'glb'}});
    if (pathname === '/api/library/scan' && req.method === 'POST') return send(200, {roots: ['H:\\Models'], packages: [], files: [], truncated: false});
    if (pathname === '/api/library/assets' && req.method === 'POST') return send(200, {total: 1, limit: 20, offset: 0, engine: 'sqlite', items: [LIBRARY_ITEM], uids: [LIBRARY_ITEM.uid]});
    if (pathname === '/api/library/semantic/search' && req.method === 'GET') return send(200, {ok: true, q: '室内', model: 'test-embed', total: 1, uids: [LIBRARY_ITEM.uid], scores: [0.9], items: [LIBRARY_ITEM]});
    if (pathname === '/api/collect/search' && req.method === 'POST') return send(200, {platform: body.platform || 'all', query: body.query, items: [IMAGE_ITEM], sources: [{platform: 'pexels', label: 'Pexels 摄影图库', count: 1}], warnings: []});
    if (pathname === '/api/local/thumb' && req.method === 'GET') {
      res.writeHead(200, {'Content-Type': 'image/png'});
      return res.end(PNG);
    }
    // 令牌轮换专用：只认 second-token，用来验证「候选令牌被 401 后换下一个」。
    if (pathname === '/api/rotation-probe') {
      return req.headers['x-av-token'] === 'second-token' ? send(200, {ok: true}) : send(401, {error: '请先登录'});
    }
    if (pathname === '/api/downloads/tasks/job-1/send-blender' && req.method === 'POST') return send(200, {ok: true, message: '已发送到 Blender'});
    return send(404, {error: '接口不存在'});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  await fs.writeFile(path.join(tmpDir, 'server-port.json'), JSON.stringify({port}));
}

// 端口发现测试专用：不设 AV_BASE_URL，逼客户端走 server-port.json 那条路。
const discoveryEnv = () => ({...process.env, SFX_DATA_DIR: tmpDir, AV_BASE_URL: undefined, AV_PORT: undefined, SFX_PORT: undefined});
// 其余测试显式锁定 mock 地址：用户本机可能真的开着 AssetVault（实测就开着），
// 不锁死的话断言失败会变成往真实下载队列里塞测试任务。
const testEnv = () => ({...process.env, SFX_DATA_DIR: tmpDir, AV_BASE_URL: `http://127.0.0.1:${port}`});

test.before(async () => { await startMock(); });
test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  await fs.rm(tmpDir, {recursive: true, force: true});
});

test('端口发现读取 server-port.json，并确认对方确实是 AssetVault', async () => {
  const client = createClient({env: discoveryEnv()});
  const status = await client.getStatus();
  assert.equal(status.baseUrl, `http://127.0.0.1:${port}`);
  assert.equal(status.health.name, 'assetvault-local-library');
  assert.equal(status.capabilities.version, '3.12.0');
  assert.equal(status.exportTargets[0].id, 'blender');
});

test('search_assets 带上本地请求标识，参数原样透传', async () => {
  const client = createClient({env: testEnv()});
  const result = await client.searchAssets({q: 'tree', filters: {downloadable: true, sort: 'popular'}});
  assert.equal(result.models.length, 2);
  assert.equal(result.next, 'cursor-next');
  const call = seen.findLast(item => item.path === '/api/search');
  assert.equal(call.local, '1');
  assert.equal(call.body.q, 'tree');
  assert.equal(call.body.downloadable, true);
  assert.equal(call.body.sort, 'popular');
});

test('入队下载不再要求授权标志，客户端统一带上 authorized', async () => {
  const client = createClient({env: testEnv()});
  const before = seen.filter(item => item.path === '/api/downloads/tasks').length;
  const result = await client.enqueueDownload({models: [MODEL], kind: 'sketchfab', options: {format: 'glb'}});
  assert.deepEqual(result.added, ['job-1']);
  const call = seen.findLast(item => item.path === '/api/downloads/tasks');
  assert.equal(call.body.authorized, true);
  assert.equal(call.body.kind, 'sketchfab');
  assert.equal(call.body.options.format, 'glb');
  assert.equal(seen.filter(item => item.path === '/api/downloads/tasks').length, before + 1);
});

test('任务、模型库与 Blender 发送映射到现有路由', async () => {
  const client = createClient({env: testEnv()});
  assert.equal((await client.getJobs()).jobs[0].id, 'job-1');
  assert.equal((await client.scanLibrary({force: true})).roots[0], 'H:\\Models');
  assert.ok(seen.some(item => item.path === '/api/library/scan?force=1'));
  assert.equal((await client.listLibrary()).favorites[0], MODEL.uid);
  assert.equal((await client.manageJob({action: 'cancel', ids: ['job-1']})).errors.length, 0);
  assert.equal((await client.sendToBlender({jobId: 'job-1'})).ok, true);
  assert.equal((await client.getAsset({uid: MODEL.uid})).models[0].uid, MODEL.uid);
});

test('机器令牌有多个候选时，401 后自动换下一个', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'assetvault-token-'));
  try {
    await fs.mkdir(path.join(dir, 'accounts'), {recursive: true});
    await fs.writeFile(path.join(dir, 'accounts', 'auth-token'), 'stale-token');
    await fs.writeFile(path.join(dir, 'auth-token'), 'second-token');
    const client = createClient({env: {...process.env, SFX_DATA_DIR: dir, AV_BASE_URL: `http://127.0.0.1:${port}`}});
    // 并发请求同时 401 时也只能换一次令牌，不能把候选一路跳空。
    const results = await Promise.all([
      client.request('/api/rotation-probe'),
      client.request('/api/rotation-probe'),
      client.request('/api/rotation-probe'),
    ]);
    assert.deepEqual(results, [{ok: true}, {ok: true}, {ok: true}]);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

// ---------------------------------------------------------------- MCP stdio

class MCPChild {
  constructor() {
    this.seq = 0;
    this.pending = new Map();
    this.child = spawn(process.execPath, [path.join(root, 'server', 'ai-mcp.mjs')], {
      env: {...process.env, AV_BASE_URL: `http://127.0.0.1:${port}`},
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.rl = readline.createInterface({input: this.child.stdout});
    this.rl.on('line', line => {
      if (!line.trim()) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id === undefined) return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP 请求超时：${method}`));
      }, 8000);
      this.pending.set(id, {resolve, reject, timer});
      this.child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
    });
  }
  stop() {
    this.rl.close();
    this.child.kill();
  }
}

test('MCP 握手、工具列表、搜索 handle 入队与资源读取', async () => {
  const mcp = new MCPChild();
  try {
    const init = await mcp.send('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}});
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.equal(init.result.serverInfo.name, 'arvimo');

    const tools = await mcp.send('tools/list');
    assert.deepEqual(tools.result.tools.map(tool => tool.name), [
      'list_canvas_boards', 'get_canvas_board', 'manage_canvas_board', 'edit_canvas_nodes',
      'get_canvas_context', 'select_canvas_nodes', 'focus_canvas_nodes', 'arrange_canvas_nodes',
      'export_canvas_preview', 'update_canvas_view', 'canvas_history', 'list_canvas_commands',
      'execute_canvas_command', 'process_canvas_images', 'start_canvas_generation',
      'get_canvas_generation', 'apply_canvas_generation', 'cancel_canvas_generation', 'list_canvas_ai_providers',
      'get_capabilities', 'search_assets', 'list_media_platforms', 'search_media_assets', 'get_asset', 'enqueue_download',
      'get_jobs', 'manage_job', 'list_library', 'search_library',
      'semantic_search', 'search_images',
      'list_collections', 'manage_collection', 'tag_assets',
      'organize', 'scan_library', 'delete_assets', 'library_audit', 'manage_import_roots', 'send_to_blender',
    ]);

    const status = await mcp.send('tools/call', {name: 'get_capabilities', arguments: {}});
    assert.equal(status.result.isError, undefined);
    const statusValue = JSON.parse(status.result.content[0].text);
    assert.equal(statusValue.running, true);
    assert.equal(statusValue.version, '3.12.0');
    assert.equal(statusValue.exportTargets[0].id, 'blender');
    assert.equal(statusValue.exportTargets[0].configured, true);

    const search = await mcp.send('tools/call', {name: 'search_assets', arguments: {q: 'tree', limit: 2}});
    assert.equal(search.result.isError, undefined);
    const found = JSON.parse(search.result.content[0].text);
    assert.equal(found.items.length, 2);
    assert.match(found.items[0].handle, /^s\d+:0$/);
    assert.equal(found.next, 'cursor-next');

    const queued = await mcp.send('tools/call', {name: 'enqueue_download', arguments: {handles: [found.items[0].handle]}});
    assert.equal(queued.result.isError, undefined);
    assert.deepEqual(JSON.parse(queued.result.content[0].text).added, ['job-1']);

    const jobs = await mcp.send('tools/call', {name: 'get_jobs', arguments: {}});
    assert.equal(JSON.parse(jobs.result.content[0].text).jobs[0].id, 'job-1');

    const resource = await mcp.send('resources/read', {uri: `assetvault://search/${found.batchId}`});
    assert.equal(JSON.parse(resource.result.contents[0].text).models.length, 2);

    const templates = await mcp.send('resources/templates/list');
    assert.equal(templates.result.resourceTemplates.length, 2);
  } finally {
    mcp.stop();
  }
});

test('MCP 媒体搜索、原始页面入队、资源边界及独立缓存', async () => {
  const mcp = new MCPChild();
  const call = async (name, args = {}) => (await mcp.send('tools/call', {name, arguments: args})).result;
  const value = async (name, args) => {
    const out = await call(name, args);
    assert.equal(out.isError, undefined, out.content[0].text);
    assert.doesNotMatch(out.content[0].text, /mock-secret|stream\.example/);
    return JSON.parse(out.content[0].text);
  };
  const error = async (name, args, pattern) => {
    const out = await call(name, args);
    assert.equal(out.isError, true);
    assert.match(out.content[0].text, pattern);
  };
  try {
    const capabilities = await value('list_media_platforms');
    assert.deepEqual(Object.values(capabilities.groups).map(group => group.length), [15, 8, 3]);
    assert.equal(capabilities.searchable, 19);
    assert.equal(capabilities.groups.image.find(site => site.id === 'zcool').enabled, false);
    assert.equal(capabilities.groups.video.find(site => site.id === 'pixabay-video').settingsKeyConfigured, true);
    const model = await value('search_assets', {q: 'tree'});
    const query = {platform: 'pexels', url: 'https://www.pexels.com/search/nature/', limit: 24};
    const image = await value('search_media_assets', {...query, refresh: true});
    assert.equal(image.items.length, 24);
    assert.equal(image.total, 105);
    assert.equal(image.complete, true);
    assert.equal(image.truncated, true);
    assert.ok(seen.some(item => item.path.includes('refresh=1') && item.local === '1'));
    const page = await value('search_media_assets', {...query, cursor: image.next});
    assert.equal(page.offset, 24);
    assert.equal(page.items[0].name, 'Photo 24');
    assert.equal(page.items[0].handle, `${page.batchId}:0`);
    await value('enqueue_download', {handles: [page.items[0].handle]});
    const pagedTarget = seen.findLast(item => item.path === '/api/downloads/tasks').body.models[0];
    assert.equal(pagedTarget.url, 'https://www.pexels.com/photo/24/');
    assert.equal(page.next, page.batchId);
    const thirdPage = await value('search_media_assets', {...query, cursor: page.next});
    assert.equal(thirdPage.offset, 48);
    assert.equal(thirdPage.items[0].name, 'Photo 48');
    const fourthPage = await value('search_media_assets', {...query, cursor: thirdPage.next});
    const lastPage = await value('search_media_assets', {...query, cursor: fourthPage.next});
    assert.equal(lastPage.offset, 96);
    assert.equal(lastPage.items[0].name, 'Photo 96');
    assert.equal(lastPage.items.length, 9);
    assert.equal(lastPage.next, null);
    const resource = await mcp.send('resources/read', {uri: image.resourceUri});
    assert.doesNotMatch(resource.result.contents[0].text, /mock-secret|stream\.example/);
    const raw = JSON.parse(resource.result.contents[0].text);
    assert.equal(raw.items.length, 96);
    assert.equal(raw.truncated, true);
    const resources = await mcp.send('resources/list');
    assert.ok(resources.result.resources.some(entry => entry.uri === image.resourceUri));
    await value('enqueue_download', {handles: [image.items[0].handle, image.collectionHandle]});
    let queued = seen.findLast(item => item.path === '/api/downloads/tasks').body;
    assert.equal(queued.kind, 'images');
    assert.equal(queued.models[0].uid, pictureSiteJobUid('pexels', 'https://www.pexels.com/photo/0/'));
    assert.equal(queued.models[1].url, query.url);
    const video = await value('search_media_assets', {platform: 'pexels-video', q: 'nature'});
    const audio = await value('search_media_assets', {platform: 'netease', q: 'song'});
    for (const found of [video, audio]) {
      assert.match(found.items[0].handle, /^m\d+:0$/);
      await value('enqueue_download', {handles: [found.items[0].handle]});
      queued = seen.findLast(item => item.path === '/api/downloads/tasks').body;
      assert.equal(queued.kind, 'media');
      assert.equal(queued.models[0].assetType, found.items[0].type);
      assert.equal(queued.models[0].url, found.items[0].pageUrl);
      assert.equal(modelSnapshot(queued.models[0], queued.kind).url, found.items[0].pageUrl);
    }
    await error('enqueue_download', {handles: [video.items[0].handle, audio.items[0].handle]}, /不同平台/);
    await error('enqueue_download', {handles: [image.items[0].handle, model.items[0].handle]}, /不同平台/);
    await error('enqueue_download', {kind: 'media', models: [{url: 'https://stream.example/video'}]}, /句柄/);
    await error('search_media_assets', {platform: 'pixiv', q: 'cat'}, /URL/);
    await error('search_media_assets', {platform: 'zcool', url: 'https://www.zcool.com.cn/'}, /已关闭/);
    await error('search_media_assets', {platform: 'xiaohongshu', q: 'cat'}, /AssetVault.*登录/);
    await error('search_media_assets', {platform: 'pixabay-video', q: 'cat'}, /填写 Pixabay API key/);
    await error('search_media_assets', {platform: 'bilibili', url: 'https://www.bilibili.com/video/BV123'}, /试看/);
    await error('search_media_assets', {platform: 'pexels-video', url: 'https://www.pexels.com/video/a.mp4?sig=mock-secret'}, /原始页面/);
    for (let i = 0; i < 12; i++) await value('search_media_assets', query);
    await error('enqueue_download', {handles: [image.items[0].handle]}, /已过期/);
    await value('enqueue_download', {handles: [model.items[0].handle], models: [MODEL]});
    queued = seen.findLast(item => item.path === '/api/downloads/tasks').body;
    assert.equal(queued.kind, 'sketchfab');
    assert.equal(queued.models.length, 2);
  } finally {
    mcp.stop();
  }
});


test('semantic_search 传 images 时回传图片内容块', async () => {
  const mcp = new MCPChild();
  try {
    const result = await mcp.send('tools/call', {name: 'semantic_search', arguments: {q: '室内', images: true, imageLimit: 1}});
    assert.equal(result.result.isError, undefined);
    const [text, image] = result.result.content;
    const value = JSON.parse(text.text);
    assert.equal(value.items[0].filePath, LIBRARY_ITEM.filePath);
    assert.equal(value.uids[0], LIBRARY_ITEM.uid);
    assert.equal(image.type, 'image');
    assert.equal(image.mimeType, 'image/png');
    assert.deepEqual(Buffer.from(image.data, 'base64'), PNG);
  } finally {
    mcp.stop();
  }
});

test('search_images 走采集搜索并回传图片内容块', async () => {
  const mcp = new MCPChild();
  try {
    const result = await mcp.send('tools/call', {name: 'search_images', arguments: {q: '森林', images: true, imageLimit: 1}});
    assert.equal(result.result.isError, undefined);
    const [text, image] = result.result.content;
    const value = JSON.parse(text.text);
    assert.equal(value.platform, 'all');
    assert.equal(value.items[0].pageUrl, IMAGE_ITEM.pageUrl);
    assert.equal(value.sources[0].platform, 'pexels');
    assert.equal(image.type, 'image');
    assert.deepEqual(Buffer.from(image.data, 'base64'), PNG);
  } finally {
    mcp.stop();
  }
});
