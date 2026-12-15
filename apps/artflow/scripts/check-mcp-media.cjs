// Renderer contracts with deterministic media adapters. No browser or paid provider is invoked.
require('./register-typescript.cjs');
const assert = require('node:assert/strict');
const { Kernel } = require('../plugin-runtime/kernel.ts');
const { createCanvasDocumentState } = require('../utils/canvas-document-state.ts');
const { createCanvasRuntimeHost } = require('../plugin-runtime/canvas-runtime.ts');
const { createNewBoard } = require('../utils/canvasUtils.ts');

const encoded = (value, mime = 'image/png') => `data:${mime};base64,${Buffer.from(JSON.stringify(value)).toString('base64')}`;
const imageSource = (width = 12, height = 8) => encoded({ width, height });
const nativeFetch = global.fetch;
global.fetch = (url, options) => {
  assert.match(String(url), /^(data:|blob:)/, 'self-check must never access a network provider');
  return nativeFetch(url, options);
};
let importHook;
let encodeHook;
let imports = 0;
let profiles = [];
for (const [file, exports] of [
  ['../plugin-runtime/ai-provider-profiles.ts', { listProviderProfiles: () => profiles, secretKeyForProfile: id => `ai.provider.${id}.apiKey` }],
  ['../plugin-runtime/secrets-store.ts', { maskSecret: () => ({ hasKey: true, preview: 'SECRET-PREVIEW-MUST-NOT-LEAK' }) }],
]) {
  const filename = require.resolve(file);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
const fileUtilsPath = require.resolve('../utils/fileUtils.ts');
require.cache[fileUtilsPath] = { id: fileUtilsPath, filename: fileUtilsPath, loaded: true, exports: {
  async fileToDataUrl(file) {
    if (encodeHook) encodeHook();
    return { dataUrl: `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`, mimeType: file.type };
  },
  async readAndCompressImage(file) {
    imports++;
    if (importHook) await importHook();
    const value = JSON.parse(await file.text());
    const dataUrl = encoded(value);
    return { width: value.width, height: value.height, mimeType: 'image/png', dataUrl,
      originalDataUrl: dataUrl, thumbnailDataUrl: dataUrl, mediumDataUrl: dataUrl };
  },
} };

class ImageStub {
  set src(value) {
    this.source = value;
    if (!value) return;
    void fetch(value).then(response => response.json()).then(info => {
      if (this.source !== value) return;
      this.naturalWidth = info.width;
      this.naturalHeight = info.height;
      this.onload?.();
    }).catch(() => this.onerror?.());
  }
}
global.Image = ImageStub;
const surfaces = [];
global.document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    let pixels;
    const surface = { width: 0, height: 0,
      getContext() { return context; },
      toBlob(done, mime) {
        done(new Blob([JSON.stringify({ width: surface.width, height: surface.height,
          pixels: pixels && [...pixels.data] })], { type: mime }));
      },
    };
    const context = {
      drawImage() {}, scale() {}, translate() {}, rotate() {}, save() {}, restore() {},
      fillRect() {}, beginPath() {}, moveTo() {}, arcTo() {}, closePath() {}, fill() {}, stroke() {},
      strokeRect() {}, setLineDash() {}, fillText() {}, rect() {}, ellipse() {}, lineTo() {},
      getImageData(x, y, width, height) {
        const data = new Uint8ClampedArray(width * height * 4).fill(255);
        const center = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
        data[center] = data[center + 1] = data[center + 2] = 0;
        return { data, width, height };
      },
      putImageData(value) { pixels = value; },
    };
    surfaces.push(surface);
    return surface;
  },
};
const { createCanvasMediaOperations, CANVAS_MEDIA_LIMITS } = require('../builtin-plugins/headless/media-operations.ts');
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const node = (id = 'image-1') => ({ id, type: 'image', x: 10, y: 20, width: 120, height: 80,
  href: imageSource(), originalHref: imageSource(), mimeType: 'image/png',
  assetId: 'old-asset', albumUid: 'old-album', assetRef: { uid: 'old-library', src: 'old-ref' } });
function harness(elements = [node()], run = async () => ({ ok: true, artifacts: [{ kind: 'text', mimeType: 'text/plain', content: 'Generated' }] })) {
  const first = { ...createNewBoard('A'), id: 'board-a', elements };
  const second = { ...createNewBoard('B'), id: 'board-b', elements: [] };
  const store = createCanvasDocumentState([first, second]);
  let busy = false;
  const host = createCanvasRuntimeHost(store, { selection: () => [], setSelection() {}, isBusy: () => busy,
    focus() {}, getView: () => ({}), updateView() {} });
  const kernel = new Kernel();
  const calls = [];
  kernel.contributions.register('ai_providers', { id: 'test.provider', pluginId: 'test', value: {
    title: 'Test provider', providerType: 'local', capabilities: ['text-to-image', 'image-to-image', 'video', 'text-generation'],
    run: async request => { calls.push(request); return run(request); },
  } });
  const media = createCanvasMediaOperations(kernel, host);
  return { store, host, media, calls, kernel, setBusy(value) { busy = value; },
    handle: (op, args) => media.handle(op, args),
    start: (requestId, extra = {}) => media.handle('start_canvas_generation', {
      boardId: 'board-a', providerId: 'test.provider', prompt: 'Test', requestId, confirm: true, ...extra,
    }),
  };
}
async function terminal(h, taskId) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const task = await h.handle('get_canvas_generation', { taskId });
    if (!['queued', 'running'].includes(task.status)) return task;
    await tick();
  }
  assert.fail('Task did not settle');
}

async function main() {
  // Real composer, dimension calculations, selection expansion and forwarding path only.
  {
    const h = harness();
    const preview = await h.handle('export_canvas_preview', { boardId: 'board-a', ids: ['image-1'], scale: 2, maxDimension: 128, path: 'backend-only.png' });
    assert.equal(preview.mimeType, 'image/png');
    assert.equal(preview.width, 128);
    assert.equal(preview.height, 98);
    assert.equal(preview.path, 'backend-only.png');
    assert.equal(JSON.parse(Buffer.from(preview.data, 'base64')).width, preview.width);
    assert.equal(h.host.getSnapshot().revision, 0);
    await assert.rejects(h.handle('export_canvas_preview', { boardId: 'board-b' }), /active board/);
    await assert.rejects(h.handle('export_canvas_preview', { boardId: 'board-a', ids: ['missing'] }), /not found/);
    await assert.rejects(h.handle('export_canvas_preview', { boardId: 'board-a', scale: 0 }), /scale/);
    const snap = h.host.getSnapshot();
    h.host.commitElements(snap, [{ ...node(), width: 100000 }]);
    const before = surfaces.length;
    const wide = await h.handle('export_canvas_preview', { boardId: 'board-a', maxDimension: 2048 });
    assert.equal(wide.width, 2048);
    assert.ok(wide.height >= 1 && wide.height < 10);
    assert.equal(surfaces.length, before + 1, 'scale before allocation and avoid a second resampling canvas');
    h.host.commitElements(h.host.getSnapshot(), [{ ...node(), width: 10000, height: 10000 }]);
    const square = await h.handle('export_canvas_preview', { boardId: 'board-a', maxDimension: 8192 });
    assert.ok(square.width * square.height <= CANVAS_MEDIA_LIMITS.pixels, 'integer dimensions must stay inside the pixel budget');
    const cards = Array.from({ length: 40 }, (_, i) => ({ ...node(`image-${i}`), x: i * 20 }));
    h.host.commitElements(h.host.getSnapshot(), cards);
    const multiple = await h.handle('export_canvas_preview', { boardId: 'board-a', ids: cards.map(item => item.id) });
    assert.equal(multiple.ids.length, 40, 'preview supports more nodes than the image-processing batch limit');
    h.media.dispose();
  }
  // Replacements use one history record and remove stale library identities, undo restores them.
  {
    const h = harness([node(), node('image-2')]);
    const original = h.host.getSnapshot().elements;
    const result = await h.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1', 'image-2'], action: 'replace', source: imageSource(4, 3), confirm: true });
    assert.deepEqual(result.changedIds, ['image-1', 'image-2']);
    assert.equal(h.store.getSnapshot().boards[0].operationHistory.length, 1);
    for (const element of h.host.getSnapshot().elements) {
      assert.equal(element.assetRef, undefined);
      assert.equal(element.assetId, undefined);
      assert.equal(element.albumUid, undefined);
      assert.equal(element.originalPixelWidth, 4);
      assert.equal(element.width, 120);
      assert.equal(element.x, 10);
    }
    h.host.history('undo');
    assert.deepEqual(h.host.getSnapshot().elements, original);
    h.host.history('redo');
    assert.equal(h.host.getSnapshot().elements[0].originalPixelHeight, 3);
    h.media.dispose();
  }
  // Actual resize helper and cutout algorithm execute against deterministic pixel data.
  {
    const h = harness();
    await h.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1'], action: 'downscale', maxEdge: 6, confirm: true });
    assert.equal(h.host.getSnapshot().elements[0].originalPixelWidth, 6);
    assert.equal(h.host.getSnapshot().elements[0].originalPixelHeight, 4);
    const unchanged = await h.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1'], action: 'downscale', maxEdge: 6, confirm: true });
    assert.deepEqual(unchanged.skippedIds, ['image-1']);
    assert.equal(h.store.getSnapshot().boards[0].operationHistory.length, 1);
    const cutout = await h.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1'], action: 'cutout', threshold: 0, confirm: true });
    assert.equal(cutout.method, 'corner-connected-color');
    assert.match(cutout.description, /image-matting/);
    const pixels = JSON.parse(Buffer.from(h.host.getSnapshot().elements[0].originalHref.split(',')[1], 'base64')).pixels;
    assert.equal(pixels[3], 0);
    assert.equal(pixels[(2 * 6 + 3) * 4 + 3], 255, 'foreground alpha survives connected background removal');
    await assert.rejects(h.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1'], action: 'replace', source: imageSource() }), /confirm/);
    await assert.rejects(h.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1'], action: 'cutout', threshold: 256, confirm: true }), /threshold/);
    h.media.dispose();
  }
  // Async batch conflicts leave the board untouched, including an imported prefix of a batch.
  for (const change of ['board', 'session', 'revision', 'dispose', 'busy']) {
    const h = harness([node(), node('image-2')]);
    const gate = deferred();
    const entered = deferred();
    importHook = () => { entered.resolve(); return gate.promise; };
    const work = h.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1', 'image-2'], action: 'replace', source: imageSource(), confirm: true });
    const rejection = assert.rejects(work, /active board|session changed|revision changed|cancel|aborted|disposed|BUSY/i);
    await entered.promise;
    if (change === 'board') h.store.setActiveBoardId('board-b');
    if (change === 'session') h.store.replaceProject(h.store.getSnapshot().boards);
    if (change === 'revision') h.host.commitElements(h.host.getSnapshot(), [...h.host.getSnapshot().elements, node('other')]);
    if (change === 'dispose') h.media.dispose();
    if (change === 'busy') h.setBusy(true);
    gate.resolve();
    await rejection;
    importHook = undefined;
    assert.equal(h.store.getSnapshot().boards[0].elements[0].assetId, 'old-asset');
    assert.equal(h.store.getSnapshot().boards[1].elements.length, 0);
    h.media.dispose();
  }
  // Immediate task receipt, stable request IDs, real provider dispatch, import and one undo.
  {
    const h = harness();
    const realNow = Date.now;
    let clock = realNow();
    Date.now = () => clock;
    try {
      const expiresAt = clock + 1000;
      importHook = () => { clock = expiresAt; };
      await assert.rejects(h.media.handle('process_canvas_images', { boardId: 'board-a', ids: ['image-1'],
        action: 'replace', source: imageSource(), confirm: true }, expiresAt), /expired/);
      assert.equal(h.host.getSnapshot().revision, 0, 'expired request must not commit a prepared image');
      importHook = undefined;
      const previewDeadline = clock + 1000;
      encodeHook = () => { clock = previewDeadline; };
      await assert.rejects(h.media.handle('export_canvas_preview', { boardId: 'board-a' }, previewDeadline), /expired/);
      encodeHook = undefined;
      const startDeadline = clock + 1000;
      const task = await h.media.handle('start_canvas_generation', { boardId: 'board-a', providerId: 'test.provider',
        prompt: 'Deadline task', requestId: 'deadline-task', confirm: true, inputIds: [] }, startDeadline);
      clock = startDeadline + 1;
      assert.equal((await terminal(h, task.taskId)).status, 'completed', 'background task outlives the start request deadline');
    } finally {
      Date.now = realNow;
      importHook = undefined;
      encodeHook = undefined;
      h.media.dispose();
    }
  }
  {
    const gate = deferred();
    const h = harness([], async () => gate.promise);
    const listed = await h.handle('list_canvas_ai_providers', {});
    assert.equal(listed.providers[0].id, 'test.provider');
    const started = await h.start('stable', { params: { seed: 1, size: { width: 12, height: 8 } } });
    assert.equal(started.status, 'queued');
    assert.equal(h.calls.length, 0, 'provider starts after the receipt is returned');
    const replay = await h.start('stable', { params: { size: { height: 8, width: 12 }, seed: 1 } });
    assert.equal(started.taskId, replay.taskId);
    await assert.rejects(h.start('stable', { prompt: 'Changed' }), /different generation/);
    await tick();
    assert.equal(h.calls.length, 1);
    const current = h.host.getSnapshot();
    h.host.commitElements(current, [node('during-generation')]);
    gate.resolve({ ok: true, artifacts: [
      { kind: 'image', mimeType: 'image/png', dataUrl: imageSource(4, 3) },
      { kind: 'text', mimeType: 'text/plain', content: 'Caption' },
      { kind: 'video', mimeType: 'video/mp4', dataUrl: encoded({ video: true }, 'video/mp4'), width: 640, height: 360 },
    ] });
    const completed = await terminal(h, started.taskId);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.elementIds.length, 3);
    assert.equal(h.host.getSnapshot().elements.length, 4, 'preserve edits made while provider was running');
    assert.equal(h.store.getSnapshot().boards[0].operationHistory.length, 2);
    h.host.history('undo');
    assert.deepEqual(h.host.getSnapshot().elements.map(item => item.id), ['during-generation']);
    const duplicate = await h.start('stable', { params: { seed: 1, size: { width: 12, height: 8 } } });
    assert.equal(duplicate.status, 'completed');
    assert.equal(h.calls.length, 1, 'undo does not allow charging the same request again');
    completed.elementIds.push('caller-mutation');
    assert.equal((await h.handle('get_canvas_generation', { taskId: started.taskId })).elementIds.length, 3);
    h.media.dispose();
  }
  // A late provider result must never write into another board/session or a disposed renderer.
  {
    const source = URL.createObjectURL(new Blob([JSON.stringify({ width: 12, height: 8 })], { type: 'image/png' }));
    const h = harness([{ ...node(), href: source, originalHref: source }]);
    const task = await h.start('url-reference', { inputIds: ['image-1'] });
    assert.equal((await terminal(h, task.taskId)).status, 'completed');
    assert.match(h.calls[0].referenceImages[0], /^data:image\/png;base64,/);
    assert.equal(h.calls[0].parameters.op, 'image-to-image');
    URL.revokeObjectURL(source);
    h.media.dispose();
  }
  for (const change of ['board', 'session', 'deleted', 'cancel', 'dispose', 'busy']) {
    const gate = deferred();
    const h = harness([], () => gate.promise);
    const started = await h.start(change);
    await tick();
    if (change === 'board') h.store.setActiveBoardId('board-b');
    if (change === 'session') h.store.replaceProject(h.store.getSnapshot().boards);
    if (change === 'deleted') {
      h.store.setActiveBoardId('board-b');
      h.store.setBoards(boards => boards.filter(board => board.id !== 'board-a'));
    }
    if (change === 'cancel') await h.handle('cancel_canvas_generation', { taskId: started.taskId, confirm: true });
    if (change === 'dispose') h.media.dispose();
    if (change === 'busy') h.setBusy(true);
    gate.resolve({ ok: true, artifacts: [{ kind: 'text', mimeType: 'text/plain', content: 'Late' }] });
    await tick();
    if (change === 'board') {
      const task = await terminal(h, started.taskId);
      assert.equal(task.status, 'completed');
      assert.equal(h.store.getSnapshot().boards[0].elements.length, 1);
      assert.equal(h.store.getSnapshot().boards[1].elements.length, 0);
      assert.equal(h.store.getSnapshot().activeBoardId, 'board-b');
      await h.handle('apply_canvas_generation', { taskId: task.taskId, boardId: 'board-a', confirm: true });
      assert.equal(h.store.getSnapshot().boards[0].elements.length, 1, 'repeated apply must not duplicate imported results');
    } else if (change !== 'dispose') {
      assert.ok(h.store.getSnapshot().boards.every(board => board.elements.length === 0));
      const task = await terminal(h, started.taskId);
      assert.equal(task.status, change === 'cancel' ? 'cancelled' : 'failed');
      assert.equal(task.generationCompleted, true);
      assert.equal(task.placement, 'not-imported');
      assert.equal(task.resultRetained, true);
      assert.equal(task.artifacts[0].kind, 'text');
      assert.match(task.error, /原始产物已保留/);
      assert.equal(task.retainedArtifacts, undefined, 'status query must omit raw result bytes by default');
      const recovered = await h.handle('get_canvas_generation', { taskId: task.taskId, includeArtifacts: true });
      assert.equal(recovered.retainedArtifacts[0].content, 'Late');
      recovered.retainedArtifacts[0].content = 'caller mutation';
      assert.equal((await h.handle('get_canvas_generation', { taskId: task.taskId, includeArtifacts: true })).retainedArtifacts[0].content, 'Late');
      await assert.rejects(h.handle('apply_canvas_generation', { taskId: task.taskId, boardId: 'board-b', confirm: true }), /original board/);
      await assert.rejects(h.handle('apply_canvas_generation', { taskId: task.taskId, boardId: 'board-a' }), /confirm/);
      h.setBusy(false);
      const retried = await h.handle('apply_canvas_generation', { taskId: task.taskId, boardId: 'board-a', confirm: true });
      assert.equal(h.calls.length, 1, 'apply must reuse retained artifacts without a second provider call');
      if (change === 'busy' || change === 'cancel') {
        assert.equal(retried.status, 'completed');
        assert.equal(retried.resultRetained, false);
        assert.equal(h.host.getSnapshot().elements.length, 1);
        await h.handle('apply_canvas_generation', { taskId: task.taskId, boardId: 'board-a', confirm: true });
        assert.equal(h.host.getSnapshot().elements.length, 1);
        assert.equal(h.store.getSnapshot().boards[0].operationHistory.length, 1);
      } else {
        assert.equal(retried.status, 'failed');
        assert.equal(retried.resultRetained, true);
        assert.ok(h.store.getSnapshot().boards.every(board => board.elements.length === 0));
      }
    } else {
      assert.ok(h.store.getSnapshot().boards.every(board => board.elements.length === 0));
    }
    h.media.dispose();
  }
  // Queue limits count aborted but still running providers until they really finish.
  {
    const h = harness([], async () => ({ ok: true, artifacts: [
      { kind: 'text', mimeType: 'text/plain', content: 'Prepared first artifact' },
      { kind: 'image', mimeType: 'video/mp4', dataUrl: imageSource() },
    ] }));
    const task = await h.start('invalid-artifact');
    assert.equal((await terminal(h, task.taskId)).status, 'failed');
    assert.equal(h.host.getSnapshot().elements.length, 0, 'failed artifact batch must not leave partial elements');
    h.media.dispose();
  }
  // Retained payload plus one running reservation leaves less than a full 64 MiB batch slot.
  {
    const gate = deferred();
    const h = harness([], () => gate.promise);
    const task = await h.start('retry-deadline');
    await tick();
    h.setBusy(true);
    gate.resolve({ ok: true, artifacts: [{ kind: 'image', mimeType: 'image/png', dataUrl: imageSource() }] });
    assert.equal((await terminal(h, task.taskId)).resultRetained, true);
    h.setBusy(false);
    const realNow = Date.now;
    let clock = realNow();
    const expiresAt = clock + 1000;
    Date.now = () => clock;
    importHook = () => { clock = expiresAt; };
    try {
      const expired = await h.media.handle('apply_canvas_generation', { taskId: task.taskId, boardId: 'board-a', confirm: true }, expiresAt);
      assert.equal(expired.status, 'failed');
      assert.equal(expired.resultRetained, true);
      assert.match(expired.error, /expired/);
      assert.equal(h.host.getSnapshot().elements.length, 0);
    } finally { Date.now = realNow; importHook = undefined; }
    h.store.setActiveBoardId('board-b');
    const applied = await h.handle('apply_canvas_generation', { taskId: task.taskId, boardId: 'board-a', confirm: true });
    assert.equal(applied.status, 'completed');
    assert.equal(h.store.getSnapshot().boards[0].elements.length, 1);
    assert.equal(h.store.getSnapshot().boards[1].elements.length, 0);
    assert.equal(h.calls.length, 1);
    h.media.dispose();
  }
  {
    const gates = [deferred(), deferred(), deferred()];
    let next = 0;
    const h = harness([], () => gates[next++].promise);
    const first = await h.start('budget-first');
    const second = await h.start('budget-second');
    const third = await h.start('budget-third');
    await tick();
    assert.equal(h.calls.length, 2);
    h.setBusy(true);
    gates[0].resolve({ ok: true, artifacts: [{ kind: 'text', mimeType: 'text/plain', content: 'Retain me' }] });
    const retained = await terminal(h, first.taskId);
    assert.equal(retained.resultRetained, true);
    assert.ok(retained.retainedBytes > 0 && retained.retainedBytes <= CANVAS_MEDIA_LIMITS.bytes);
    await tick();
    assert.equal(h.calls.length, 2, 'reserve a whole batch before starting a provider, even with a free concurrency slot');
    assert.equal((await h.handle('get_canvas_generation', { taskId: third.taskId })).status, 'queued');
    h.setBusy(false);
    const retry = h.handle('apply_canvas_generation', { taskId: first.taskId, boardId: 'board-a', confirm: true });
    await assert.rejects(h.handle('apply_canvas_generation', { taskId: first.taskId, boardId: 'board-a', confirm: true }), /in progress/);
    assert.equal((await retry).status, 'completed');
    await tick();
    assert.equal(h.calls.length, 3, 'successful recovery releases its reserved result space');
    gates[1].resolve({ ok: false, artifacts: [], error: 'Expected failure' });
    gates[2].resolve({ ok: true, artifacts: [{ kind: 'text', mimeType: 'text/plain', content: 'Third' }] });
    assert.equal((await terminal(h, second.taskId)).status, 'failed');
    assert.equal((await terminal(h, third.taskId)).status, 'completed');
    assert.equal(h.host.getSnapshot().elements.length, 2);
    h.media.dispose();
  }
  {
    const gate = deferred();
    const h = harness([], () => gate.promise);
    const started = [];
    for (let index = 0; index < CANVAS_MEDIA_LIMITS.concurrent + CANVAS_MEDIA_LIMITS.queued; index++) started.push(await h.start(`queue-${index}`));
    await assert.rejects(h.start('overflow'), /queue is full/);
    await tick();
    assert.equal(h.calls.length, 2);
    await assert.rejects(h.handle('cancel_canvas_generation', { taskId: started[0].taskId }), /confirm/);
    await h.handle('cancel_canvas_generation', { taskId: started[0].taskId, confirm: true });
    await tick();
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[0].signal.aborted, true);
    for (const task of started.slice(2)) await h.handle('cancel_canvas_generation', { taskId: task.taskId, confirm: true });
    gate.resolve({ ok: false, artifacts: [], error: 'Expected provider failure' });
    await tick();
    assert.equal((await terminal(h, started[1].taskId)).status, 'failed');
    assert.equal(h.calls.length, 2, 'cancelled queued tasks do not invoke providers');
    h.media.dispose();
  }
  {
    const h = harness();
    profiles = [{ id: 'config.example', name: 'Example', protocol: 'openai', baseUrl: 'https://user:SECRET-URL@example.test?key=SECRET-QUERY',
      imageModels: ['image-model'], videoModels: ['video-model'], capabilities: ['text-to-image', 'video'],
      requestMode: 'openai', enabled: true, isDefault: true }];
    for (const [id, capabilities] of [
      ['config.example', ['text-to-image', 'video']],
      ['gemini.image-generator', ['text-to-image', 'image-to-image', 'video']],
      ['comfyui.local-engine', ['image-matting', 'image-to-image']],
    ]) {
      h.kernel.contributions.register('ai_providers', { id, pluginId: 'test', value: {
        title: id, description: 'SECRET-DESCRIPTION', capabilities, providerType: 'cloud',
        apiKey: 'SECRET-KEY', run: async () => assert.fail('metadata checks must not invoke generation'),
        checkHealth: async () => assert.fail('listing configuration must not probe remote services'),
      } });
    }
    const listing = await h.handle('list_canvas_ai_providers', {});
    assert.doesNotMatch(JSON.stringify(listing), /SECRET/);
    const configured = listing.providers.find(provider => provider.id === 'config.example');
    assert.equal(configured.configuration.status, 'configured');
    assert.equal(configured.configuration.credentialsConfigured, true);
    assert.deepEqual(configured.configuration.imageModels, ['image-model']);
    assert.deepEqual(configured.parameters.op.enum, ['text-to-image']);
    assert.equal(configured.parameters.byOperation['text-to-image'].numberOfImages.maximum, 4);
    const comfy = listing.providers.find(provider => provider.id === 'comfyui.local-engine');
    assert.ok(comfy.parameters.byOperation['image-matting'].model.enum.length);
    assert.equal(comfy.configuration.healthChecked, false);
    await assert.rejects(h.start('bad-adapter-op', { providerId: 'config.example', params: { op: 'video' } }), /adapter does not implement/);
    await assert.rejects(h.start('bad-count', { providerId: 'gemini.image-generator', params: { numberOfImages: 5 } }), /numberOfImages/);
    await assert.rejects(h.start('bad-aspect', { providerId: 'gemini.image-generator', params: { aspectRatio: '21:9' } }), /aspectRatio/);
    profiles = [];
    h.media.dispose();
  }
  {
    const h = harness();
    await assert.rejects(h.start('no-confirm', { confirm: false }), /confirm/);
    await assert.rejects(h.start('missing-provider', { providerId: 'unknown' }), /provider not found/);
    await assert.rejects(h.start('bad-capability', { params: { op: 'inpainting' } }), /does not support/);
    await assert.rejects(h.start('missing-input', { params: { op: 'image-to-image' } }), /requires inputIds/);
    await assert.rejects(h.start('bad-number', { params: { seed: Infinity } }), /params/);
    for (let index = 0; index < CANVAS_MEDIA_LIMITS.tasks; index++) {
      const task = await h.start(`retained-${index}`);
      await h.handle('cancel_canvas_generation', { taskId: task.taskId, confirm: true });
    }
    await assert.rejects(h.start('retention-overflow'), /retention limit/);
    assert.equal((await h.start('retained-0')).status, 'cancelled');
    assert.equal(h.calls.length, 0);
    h.media.dispose();
    h.media.dispose();
    await assert.rejects(h.start('after-dispose'), /disposed/);
  }
  assert.ok(imports > 0);
  console.log('MCP media checks passed: preview, image batch/history, scope conflicts, provider tasks, idempotency, cancellation and limits.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
