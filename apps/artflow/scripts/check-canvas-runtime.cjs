const assert = require('node:assert/strict');
require('./register-typescript.cjs');
const { createCanvasDocumentState } = require('../utils/canvas-document-state.ts');
const { createCanvasRuntimeHost } = require('../plugin-runtime/canvas-runtime.ts');
const { createNewBoard } = require('../utils/canvasUtils.ts');

const board = createNewBoard('MCP test');
board.elements = [{ id: 'text-1', type: 'text', x: 0, y: 0, width: 80, height: 30, text: 'Original', fontSize: 16, fontColor: '#ffffff' }];
const other = createNewBoard('Other board');
const store = createCanvasDocumentState([board, other]);
let selection = [], busy = false;
const host = createCanvasRuntimeHost(store, {
  selection: () => selection, setSelection: ids => { selection = ids; }, isBusy: () => busy,
  focus() {}, getView: () => ({ zoom: 1 }), updateView() {},
});

assert.deepEqual(host.select(['text-1'], 'replace'), ['text-1']);
assert.throws(() => host.select(['missing'], 'add'), /unknown/);
assert.deepEqual(selection, ['text-1']);
const initial = host.getSnapshot();
host.commitElements(initial, initial.elements.map(node => ({ ...node, x: 100, text: 'Changed' })));
assert.equal(host.getSnapshot().elements[0].x, 100);
assert.deepEqual(host.history('status'), { canUndo: true, canRedo: false });
host.history('undo');
assert.equal(host.getSnapshot().elements[0].text, 'Original');
host.history('redo');
assert.equal(host.getSnapshot().elements[0].x, 100);
assert.throws(() => host.commitElements(initial, []), /CONFLICT/);
assert.equal(host.getSnapshot().elements.length, 1);
busy = true;
assert.throws(() => host.commitElements(host.getSnapshot(), []), /BUSY/);
assert.throws(() => host.history('undo'), /BUSY/);
busy = false;
const beforeSwitch = host.getSnapshot();
store.setActiveBoardId(other.id);
assert.throws(() => host.commitElements(beforeSwitch, []), /BOARD_MISMATCH/);
assert.deepEqual(store.getSnapshot().boards[0].elements.map(node => node.x), [100]);
store.setActiveBoardId(board.id);
const beforeReload = host.getSnapshot();
store.replaceProject([board, other]);
assert.throws(() => host.commitElements(beforeReload, []), /CONFLICT/);
host.commitElements(host.getSnapshot(), []);
assert.deepEqual(selection, []);
host.history('undo');
assert.equal(host.getSnapshot().elements.length, 1);
assert.deepEqual(store.getSnapshot().boards[1], other);
const generatedTarget = host.getSnapshot();
store.setActiveBoardId(other.id);
host.appendGeneratedElements(generatedTarget, [{ ...board.elements[0], id: 'generated-1' }]);
assert.equal(store.getSnapshot().boards[0].elements.length, 2);
assert.equal(store.getSnapshot().activeBoardId, other.id);
assert.deepEqual(store.getSnapshot().boards[1], other);
store.setActiveBoardId(board.id);
host.history('undo');
assert.equal(host.getSnapshot().elements.length, 1);
assert.throws(() => host.appendGeneratedElements({ ...generatedTarget, sessionId: 'stale' }, []), /no longer open/);
async function checkOperations() {
  const { Kernel } = require('../plugin-runtime/kernel.ts');
  const { ScopedPluginContext } = require('../plugin-runtime/scoped-context.ts');
  const { createServiceDirectory, SERVICE_DIRECTORY } = require('../plugin-runtime/service-directory.ts');
  const { createDocumentSDK, DOCUMENT_SERVICE, OPERATIONS_SERVICE, DOCUMENT_PROVIDER } = require('../plugin-runtime/document-sdk.ts');
  const { CANVAS_RUNTIME_SERVICE } = require('../plugin-runtime/canvas-runtime.ts');
  const { MCP_EXPORT_REGISTRY } = require('../plugin-runtime/mcp-exports.ts');
  const { SKIN_ENGINE_SERVICE } = require('../plugin-runtime/skin-engine.ts');
  const { createCanvasRuntimeOperations } = require('../builtin-plugins/headless/runtime-operations.ts');
  const root = new Kernel();
  root.provide(CANVAS_RUNTIME_SERVICE, host);
  let chosenTheme = 'dark';
  root.provide(SKIN_ENGINE_SERVICE, { listSkins: () => [{ id: 'dark' }, { id: 'light' }], currentId_: () => chosenTheme, setSkin: id => { chosenTheme = id; } });
  const directory = createServiceDirectory();
  root.provide(SERVICE_DIRECTORY, directory);
  const sdk = createDocumentSDK(store, { selection: () => selection, isBusy: () => busy });
  directory.provide(DOCUMENT_SERVICE, 1, DOCUMENT_PROVIDER, scope => sdk.forConsumer(scope.pluginId, scope.signal).document);
  directory.provide(OPERATIONS_SERVICE, 1, DOCUMENT_PROVIDER, scope => sdk.forConsumer(scope.pluginId, scope.signal).operations);
  let commandCount = 0;
  root.contributions.register('commands', { id: 'test.allowed', pluginId: 'test.plugin', value: { title: 'Allowed', run: () => { commandCount++; } } });
  root.contributions.register('commands', { id: 'test.hidden', pluginId: 'test.plugin', value: { title: 'Hidden', run: () => { commandCount++; } } });
  root.contributions.register('commands', { id: 'test.disabled', pluginId: 'test.plugin', value: { title: 'Disabled', isEnabled: () => false, run: () => { commandCount++; } } });
  root.provide(MCP_EXPORT_REGISTRY, new Map([['test.plugin', ['test.allowed', 'test.disabled']]]));
  const scope = new ScopedPluginContext(root, 'builtin.headless');
  scope.commit();
  const runtime = createCanvasRuntimeOperations(scope);
  const call = (operation, args = {}) => runtime.handle(operation, args);
  const write = { boardId: board.id, confirm: true };
  assert.equal((await call('get_canvas_context')).boardId, board.id);
  await assert.rejects(call('edit_canvas_nodes', { boardId: board.id, upsert: [{ id: 'text-1', x: 2 }] }), /confirm/);
  await call('edit_canvas_nodes', { ...write, upsert: [
    { id: 'text-1', x: 0 },
    { id: 'text-2', nodeType: 'text', x: 10, properties: { text: 'Second' } },
    { id: 'text-3', nodeType: 'text', x: 500, properties: { text: 'Third' } },
  ] });
  const afterCreate = host.getSnapshot();
  await assert.rejects(call('edit_canvas_nodes', { ...write, upsert: [{ id: 'text-1', x: 9 }, { id: 'text-2', width: -1 }] }), /Invalid/);
  assert.equal(host.getSnapshot().revision, afterCreate.revision);
  await call('arrange_canvas_nodes', { ...write, ids: ['text-1', 'text-2', 'text-3'], action: 'distribute-h' });
  const positions = host.getSnapshot().elements.map(node => node.x);
  assert.notEqual(positions[1], 10);
  await call('canvas_history', { ...write, action: 'undo' });
  assert.equal(host.getSnapshot().elements[1].x, 10);
  await call('canvas_history', { ...write, action: 'redo' });
  assert.deepEqual(host.getSnapshot().elements.map(node => node.x), positions);
  assert.equal((await call('list_canvas_commands')).commands.length, 2);
  const { loadBuiltinPlugin } = require('../plugin-runtime/loader.ts');
  const dynamic = loadBuiltinPlugin(root, {
    manifest: { ...require('../builtin-plugins/headless/manifest.json'), id: 'builtin.runtime-test',
      capabilities: ['command'], mcp: { export: ['dynamic.allowed'] } },
    activate: ctx => ctx.contributions.register('commands', { id: 'dynamic.allowed', value: { title: 'Dynamic command', run() {} } }),
  });
  assert.equal((await call('list_canvas_commands')).commands.length, 3);
  dynamic.dispose();
  assert.equal((await call('list_canvas_commands')).commands.length, 2);
  assert.equal(root.use(MCP_EXPORT_REGISTRY).has('builtin.runtime-test'), false);
  await assert.rejects(call('execute_canvas_command', { ...write, commandId: 'test.hidden' }), /not exported/);
  await assert.rejects(call('execute_canvas_command', { ...write, commandId: 'test.disabled' }), /disabled/);
  await call('execute_canvas_command', { ...write, commandId: 'test.allowed' });
  assert.equal(commandCount, 1);
  await assert.rejects(call('update_canvas_view', { ...write, theme: 'light', zoom: -1 }), /Zoom/);
  assert.equal(chosenTheme, 'dark');
  await call('update_canvas_view', { ...write, theme: 'light', grid: true });
  assert.equal(chosenTheme, 'light');
  await assert.rejects(call('select_canvas_nodes', { ...write, boardId: other.id, ids: [], mode: 'replace' }), /BOARD_MISMATCH/);
  await call('select_canvas_nodes', { ...write, ids: [], mode: 'replace' });
  assert.deepEqual(selection, []);
  runtime.dispose();
  // Real HTTP queue -> actual renderer transport -> actual document handler -> HTTP result.
  const http = require('node:http');
  const { createCanvasRuntimeApi } = await import('../../assetvault/server/canvas-runtime-api.mjs');
  const { startCanvasRuntimeTransport } = require('../builtin-plugins/headless/runtime-transport.ts');
  const api = createCanvasRuntimeApi({ pollMs: 1000, sessionMs: 5000, requestMs: 5000 });
  const server = http.createServer((req, res) => { void api.handle(req, res, new URL(req.url, `http://${req.headers.host}`)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const nativeFetch = global.fetch;
  let registered;
  const ready = new Promise(resolve => { registered = resolve; });
  global.fetch = async (url, options) => {
    const result = await nativeFetch(new URL(url, base), { ...options, headers: { ...options?.headers,
      origin: base, referer: `${base}/artflow/index.html`, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' } });
    if (url === '/api/canvas-runtime/register' && result.ok) registered();
    return result;
  };
  const stop = startCanvasRuntimeTransport(scope);
  try {
    await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new Error('Renderer registration timed out')), 3000).unref())]);
    const request = async (operation, args) => {
      const response = await nativeFetch(`${base}/api/canvas-runtime/call`, {
        method: 'POST', headers: { 'x-sfx-local': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ operation, args }), signal: AbortSignal.timeout(6000),
      });
      const data = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      return data;
    };
    assert.equal((await request('get_canvas_context', {})).boardId, board.id);
    await request('edit_canvas_nodes', { ...write, upsert: [{ id: 'text-1', properties: { text: 'Through HTTP' } }] });
    assert.equal(host.getSnapshot().elements[0].text, 'Through HTTP');
    await request('canvas_history', { ...write, action: 'undo' });
    assert.equal(host.getSnapshot().elements[0].text, 'Original');
  } finally {
    stop();
    global.fetch = nativeFetch;
    api.dispose();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  console.log('Canvas runtime: real handlers, arrangement SDK, transactional edits, undo/redo, plugin allowlist, view validation and stale/busy safeguards passed.');
}
checkOperations().catch(error => { console.error(error); process.exitCode = 1; });
