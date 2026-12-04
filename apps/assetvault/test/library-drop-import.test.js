// 拖入导入只接「从窗口外面拖进来的文件」。
//
// 站内自己拖出去的东西（桌面版走原生拖放、网页版走 HTML5 拖拽）落回窗口时，drop 里的
// dataTransfer 同样是 Files —— 若不分家，在发现页打开大图、按住拖一下画面（本意是平移看
// 细节），松手就会弹出「导入到资产库」。这里用两条标记把这条岔路钉住。
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {setupDropImport} from '../src/library/drop-import.js';

/** 最小装配：只要 body / 事件 / 一句 toast 就够判断「这次 drop 有没有被当成导入」。 */
function mount(className = '', options = {}) {
  const {document, window} = parseHTML(`<html class="${className}"><body></body></html>`);
  // drop-import 用 `instanceof Element` 判断落点，Node 里没有这个全局，用桩补上。
  globalThis.Element = window.Element;
  const notes = [];
  const store = {flat: () => [], refresh: async () => {}, addItems: async () => {}, create: async () => 'board'};
  setupDropImport({toast: text => notes.push(text), visitor: false, store, document, ...options});
  const drop = async () => {
    const event = new window.Event('drop', {bubbles: true});
    Object.assign(event, {
      dataTransfer: {types: ['Files'], items: [], files: []},
      preventDefault() {},
      stopPropagation() {},
    });
    document.dispatchEvent(event);
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  return {document, window, notes, drop};
}

test('站内原生拖放（drag-out-active）落回窗口不算导入', async () => {
  const {notes, drop} = mount('drag-out-active');
  await drop();
  assert.deepEqual(notes, []);
});

test('网页版站内拖拽（self-drag）落回窗口不算导入', async () => {
  const {notes, drop} = mount('self-drag');
  await drop();
  assert.deepEqual(notes, []);
});

test('从外面拖进来仍然走导入（这里以「没有可导入的文件」作为进入分支的凭证）', async () => {
  const {notes, drop} = mount('');
  await drop();
  assert.deepEqual(notes, ['没有可导入的文件']);
});

test('native folder recognition waits for import confirmation', async t => {
  const calls = [];
  const material = {key: 'wood', name: 'Wood'};
  const model = {key: 'chair', name: 'Chair'};
  const commits = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/commit')) {
      commits.push(JSON.parse(options.body));
      return {ok: true, json: async () => ({...commits.at(-1).group, managed:true})};
    }
    return {ok: true, json: async () => ({groups: [material], models: [model]})};
  });
  const {document, window} = mount('', {
    onMaterials: groups => calls.push(...groups),
    onModels: groups => calls.push(...groups),
  });
  const dialog = document.querySelector('dialog');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const drop = async () => {
    const event = new window.Event('arvimo-file-drop');
    event.detail = ['D:/Assets'];
    document.dispatchEvent(event);
    await settle();
  };
  await drop();
  assert.equal(dialog.open, true);
  assert.match(dialog.textContent, /材质Wood/);
  assert.match(dialog.textContent, /模型Chair/);
  assert.deepEqual(calls, []);
  dialog.querySelector('.bd-foot [data-act="close"]').click();
  assert.deepEqual(calls, []);
  assert.deepEqual(commits, []);
  await drop();
  dialog.querySelector('[data-act="apply"]').click();
  await settle();
  assert.deepEqual(calls, [{...model,managed:true}, {...material,managed:true}]);
});

test('导入确认区分常见资产类型并采用文件头识别结果', async () => {
  const {formatGroups} = await import('../src/library/drop-import.js');
  const files = ['sky.hdr', 'surface.sbsar', 'font.ttf', 'sound.mp3', 'clip.mp4', 'notes.pdf', 'pack.zip'].map(rel => ({rel, file:{size:1}}));
  files.push({rel:'renamed.bin', file:{size:1}, formatCheck:{effective:'png',detected:'png'}});
  assert.deepEqual(new Set(formatGroups(files).map(row => `${row.label}/${row.ext}`)), new Set([
    'HDRI/HDR', '材质/SBSAR', '字体/TTF', '音频/MP3', '视频/MP4', '文档/PDF', '待分类/ZIP', '图片/PNG',
  ]));
});
