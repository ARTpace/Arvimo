// 专辑识别弹层的接线测试：假 DOM + 假 fetch，验「输入 → 识别 → 表格与汇总 → 缺失清单」。
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';

const setup = () => {
  const {window, document} = parseHTML('<!doctype html><html><head></head><body></body></html>');
  globalThis.window = window;
  globalThis.document = document;
  return {window, document};
};

const albumData = () => ({
  album: {id: '32311', name: '神的游戏', artist: '张悬', cover: 'https://img/cover.jpg', count: 2},
  tracks: [
    {id: '1', no: 1, title: '疯狂的阳光', artist: '张悬', duration: 235.1, libraryMatch: {uid: 'u1', name: '疯狂的阳光', confidence: 0.95, reason: '歌名相同'}, fileMatch: null},
    {id: '2', no: 2, title: '蓝天白云', artist: '张悬', duration: 240, libraryMatch: null, fileMatch: null},
  ],
  summary: {total: 2, libraryMatched: 1, fileMatched: 0, missing: 1},
  library: {matched: 1, total: 2, error: ''},
  folder: {path: '', matched: 0, total: 0, error: ''},
});

test('识别专辑：列出曲目和时长，汇总库里/文件夹状态，并给出缺失清单', async () => {
  const {document} = setup();
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({url, body: options.body ? JSON.parse(options.body) : null});
    if (url === '/api/music/album') return {ok: true, json: async () => albumData()};
    return {ok: true, json: async () => ({folder: 'D:/music'})};
  };

  const {openMusicAlbumDialog} = await import('../src/library/music-album-ui.js');
  const dialog = openMusicAlbumDialog({toast: () => {}, initialUrl: 'https://music.163.com/#/album?id=32311'});

  const urlInput = dialog.node.querySelector('[data-url]');
  assert.match(urlInput.getAttribute('value') || urlInput.value || '', /album\?id=32311/);

  await dialog.node.querySelector('[data-run]').onclick();
  assert.deepEqual(calls[0].body, {url: 'https://music.163.com/#/album?id=32311', folder: ''});

  const text = dialog.node.querySelector('[data-result]').textContent;
  assert.match(text, /神的游戏/);
  assert.match(text, /张悬/);
  assert.match(text, /3:55/, '235.1 秒渲染成 3:55');
  assert.match(text, /库里已有 1/);
  assert.match(text, /两边都没有 1/);

  const rows = dialog.node.querySelectorAll('.xma-table tbody tr');
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /疯狂的阳光/);
  assert.match(rows[0].textContent, /✓ 歌名相同/);

  const copy = dialog.node.querySelector('[data-copy]');
  assert.equal(copy.hasAttribute('hidden'), false, '有缺失曲目时出现复制按钮');
});

test('接口报错时消息写清楚，不假装有结果', async () => {
  const {document} = setup();
  globalThis.fetch = async () => ({ok: false, json: async () => ({error: '这张专辑没有返回曲目'})});
  const {openMusicAlbumDialog} = await import('../src/library/music-album-ui.js');
  const dialog = openMusicAlbumDialog({toast: () => {}});
  dialog.node.querySelector('[data-url]').setAttribute('value', 'https://music.163.com/#/album?id=1');
  await dialog.node.querySelector('[data-run]').onclick();
  assert.match(dialog.node.querySelector('.xma-msg').textContent, /没有返回曲目/);
  assert.equal(dialog.node.querySelector('.xma-msg').className.includes('err'), true);
});
