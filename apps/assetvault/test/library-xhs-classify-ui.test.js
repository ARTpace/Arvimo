// 整理收藏弹层的接线测试：用 linkedom 造一个最小 DOM，假 fetch，走一遍
// 「范围 → 预览 → 应用 → 撤销入口」。这里只验接线和默认勾选规则，
// 分类准不准由 library-xhs-classify.test.js 负责。
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';

const setup = () => {
  const {window, document} = parseHTML('<!doctype html><html><head></head><body></body></html>');
  globalThis.window = window;
  globalThis.document = document;
  return {window, document};
};

const plan = () => ({
  items: [
    {noteId: 'n1', title: '莫兰迪配色参考', thumb: '', albumId: 'a1', albumName: '配色色卡', confidence: 0.95, level: 'high', reason: '话题含「配色」', checked: true},
    {noteId: 'n2', title: '旅行随手拍', thumb: '', albumId: '', albumName: '', confidence: 0, level: 'low', reason: '', checked: false},
  ],
  recommendations: [{name: '复古配色', count: 3, noteIds: ['n2', 'n3', 'n4'], sampleTitles: ['一张', '两张', '三张']}],
  albums: [{id: 'a1', title: '配色色卡', count: 4, thumb: ''}],
  stats: {total: 2, skipped: 0, high: 1, mid: 0, low: 1},
  scope: 'collect',
});

/** 假一个 NDJSON 流：一行一个事件，和真实接口同一个形状。 */
const stream = (events) => {
  const text = events.map((event) => `${JSON.stringify(event)}\n`).join('');
  let sent = false;
  return {
    ok: true,
    body: {
      getReader: () => ({
        read: async () => {
          if (sent) return {done: true, value: undefined};
          sent = true;
          return {done: false, value: new TextEncoder().encode(text)};
        },
      }),
    },
  };
};

test('有选中项默认仅整理选中内容，后台任务关闭面板后仍完成并保留进度入口',async()=>{
 const {document}=setup();let request,finish,verified;
 document.body.innerHTML='<div id="search-panel"></div>';
 globalThis.fetch=async(url,options={})=>{
  if(url==='/api/xhs/classify/job')return {ok:true,json:async()=>({job:null})};
  if(url==='/api/xhs/classify'){request=JSON.parse(options.body);return stream([{type:'result',result:plan()}]);}
  return new Promise(resolve=>finish=resolve);
 };
 const {openXhsClassifyDialog}=await import('../src/library/xhs-classify-ui.js');
 const selected=[{pid:'chosen',title:'选中笔记'}];
 openXhsClassifyDialog({ps:{items:[...selected,{pid:'other'}],albums:[{id:'a1',title:'配色'}]},selectedItems:selected,onVerified:result=>verified=result});
 assert.equal(document.querySelector('[value="selected"]').hasAttribute('checked'),true);
 await document.querySelector('[data-start]').onclick();assert.deepEqual(request.notes,selected);
 const applying=document.querySelector('[data-apply]').onclick();assert.equal(document.querySelector('[data-background]').textContent,'后台运行');document.querySelector('[data-background]').click();assert.equal(document.querySelector('.xcx-overlay'),null);
 const dock=document.querySelector('#search-panel #xhs-task-dock');
 assert.ok(dock);
 assert.equal(dock.querySelector('progress').hidden,false);
 finish(stream([{type:'result',result:{jobId:'job',status:'completed',added:1,remaining:0,verifiedItems:[{noteId:'chosen',albumId:'a1'}]}}]));await applying;
 assert.equal(verified.added,1);
 assert.match(dock.textContent,/整理完成.*查看结果/);
 dock.querySelector('[data-task-open]').click();
 assert.ok(document.querySelector('.xcx-overlay [data-done]'));
 document.querySelector('[data-done]').click();
 assert.equal(document.querySelector('#xhs-task-dock'),null);
});

test('任务可暂停和继续，重新打开可读取未完成任务，默认关闭标签补读',async()=>{
 const {document}=setup();const calls=[];let finish;
 globalThis.fetch=async(url,options={})=>{
  const body=options.body?JSON.parse(options.body):null;calls.push({url,body});
  if(url==='/api/xhs/classify/job')return {ok:true,json:async()=>({job:null})};
  if(url==='/api/xhs/classify')return stream([{type:'result',result:plan()}]);
  if(url==='/api/xhs/classify/apply'&&body.jobId)return stream([{type:'result',result:{jobId:'job',planId:'job',status:'completed',added:2,remaining:0,created:[],failed:[]}}]);
  return new Promise(resolve=>finish=resolve);
 };
 const {openXhsClassifyDialog}=await import('../src/library/xhs-classify-ui.js');
 openXhsClassifyDialog({ps:{boardId:'',collectionLabel:'专辑'},toast(){}});
 assert.equal(document.querySelector('[name="xcx-tags"]').hasAttribute('checked'),false);
 await document.querySelector('[data-start]').onclick();
 const applying=document.querySelector('[data-apply]').onclick();
 await document.querySelector('[data-pause]').onclick();
 assert.ok(calls.some(call=>call.body?.action==='pause'));
 finish(stream([{type:'result',result:{jobId:'job',planId:'job',status:'paused',added:1,remaining:1,reason:'已暂停',created:[],failed:[]}}]));
 await applying;
 assert.ok(document.querySelector('[data-resume]'));await document.querySelector('[data-resume]').onclick();
 assert.match(document.querySelector('.xcx-body').textContent,/任务已完成/);
 assert.equal(calls.filter(call=>call.url==='/api/xhs/classify/apply')[1].body.jobId,'job');
});

test('预览页默认只勾高置信，推荐项默认勾选，应用时新专辑按名字提交', async () => {
  const {document} = setup();
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({url, body: options.body ? JSON.parse(options.body) : null});
    if (url === '/api/xhs/classify') return stream([
      {type: 'progress', stage: 'tags', done: 1, total: 2, text: '正在读笔记话题 1/2'},
      {type: 'result', result: plan()},
    ]);
    if (url === '/api/xhs/classify/apply') {
      return stream([{type: 'result', result: {planId: 'p-1', added: 4, created: [{name: '复古配色'}], failed: []}}]);
    }
    return {ok: true, json: async () => ({removed: 4, failed: []})};
  };

  const {openXhsClassifyDialog} = await import('../src/library/xhs-classify-ui.js');
  const toast = [];
  openXhsClassifyDialog({ps: {boardId: '', collectionLabel: '专辑'}, toast: (message) => toast.push(message)});

  const dialog = document.querySelector('.xcx-overlay');
  assert.ok(dialog, '弹层打开');
  assert.match(dialog.textContent, /收藏缓存/);

  const start = dialog.querySelector('[data-start]');
  await start.onclick();
  assert.deepEqual(calls.find(call=>call.url==='/api/xhs/classify').body, {scope: 'collect', albumId: '', limit:500,useAI: false, useTags: false, stream: true});
  assert.ok(document.querySelector('.xcx-bar'), '页脚有进度条');

  const boxes = [...document.querySelectorAll('[data-check]')];
  // linkedom 没有实现 checkbox 的 checked 属性，只能看渲染出来的 checked 标记。
  assert.deepEqual(boxes.map((box) => box.hasAttribute('checked')), [true, false], '高置信默认勾，低置信不勾');
  assert.ok(document.querySelector('[data-rec]').hasAttribute('checked'), '推荐项默认勾选');

  const apply = document.querySelector('[data-apply]');
  assert.match(apply.textContent, /应用 4 条/, '1 条高置信 + 推荐里 3 条（n2 未勾，按推荐算一次）');

  await apply.onclick();
  const payload = calls.find((call) => call.url === '/api/xhs/classify/apply').body;
  assert.ok(payload.items.some((item) => item.noteId === 'n1' && item.albumId === 'a1'));
  assert.ok(payload.items.some((item) => item.albumName === '复古配色' && item.albumId === ''));
  assert.equal(payload.items.filter((item) => item.noteId === 'n2').length, 1, '一条笔记只提交一次');

  assert.match(document.querySelector('.xcx-body').textContent, /已归入 4 条/);
  assert.ok(document.querySelector('[data-undo]'), '结果页给撤销入口');
});

test('弹层不写死平台名：容器名词取自 collectionNoun，缺失时退回中性叫法', async () => {
  const {document} = setup();
  globalThis.fetch = async () => ({ok: true, json: async () => ({job: null})});
  const {openXhsClassifyDialog} = await import('../src/library/xhs-classify-ui.js');

  // 服务端只给了平台名（历史链路就是这种数据），界面不能把它当专辑名用。
  openXhsClassifyDialog({ps: {boardId: '', platform: 'xiaohongshu', collectionLabel: '小红书'}, toast() {}});
  let text = document.querySelector('.xcx-overlay').textContent;
  assert.ok(!text.includes('小红书'), '平台名不进界面');
  assert.ok(text.includes('收藏夹'), '缺容器名词时退回中性叫法');
  document.querySelector('.xcx-close').click();

  // 平台补了 collectionNoun，界面就跟着换名词，别的字一个都不用改。
  openXhsClassifyDialog({ps: {boardId: '', platform: 'pinterest', collectionLabel: 'Pinterest', collectionNoun: '画板'}, toast() {}});
  text = [...document.querySelectorAll('.xcx-overlay')].pop().textContent;
  assert.ok(!text.includes('Pinterest'), '平台名不进界面');
  assert.match(text, /当前画板/);
});

test('新建专辑对勾选项生效，应用时带的是空 id + 名称', async () => {
  const {document, window} = setup();
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({url, body: options.body ? JSON.parse(options.body) : null});
    if (url === '/api/xhs/classify') {
      return stream([{type: 'result', result: {items: [{noteId: 'n9', title: '一张图', albumId: '', albumName: '', level: 'low', checked: true}], recommendations: [], albums: [], stats: {}}}]);
    }
    return stream([{type: 'result', result: {planId: 'p-2', added: 1, created: [], failed: []}}]);
  };
  const {openXhsClassifyDialog} = await import('../src/library/xhs-classify-ui.js');
  openXhsClassifyDialog({ps: {boardId: ''}, toast: () => {}});
  Object.defineProperty(document.querySelector('[name="xcx-limit"]'),'value',{get:()=> '6000',configurable:true});
  await document.querySelector('[data-start]').onclick();
  assert.equal(calls.find(call=>call.url==='/api/xhs/classify').body.limit,6000);

  const input = document.querySelector('[data-new-name]');
  input.setAttribute('value', '复古配色');
  document.querySelector('[data-new-add]').onclick();

  const select = document.querySelector('[data-album="0"]');
  assert.ok(select.innerHTML.includes('新建：复古配色'), '新建的专辑名进了下拉');
  // linkedom 的 select.value 是只读 getter（真实浏览器没这个问题），
  // 在实例上临时覆盖成我们想选的那一项，走的仍是弹层自己的 change 处理。
  Object.defineProperty(select, 'value', {get: () => 'new:复古配色', configurable: true});
  select.dispatchEvent(new window.Event('change', {bubbles: true}));

  const apply = document.querySelector('[data-apply]');
  assert.match(apply.textContent, /应用 1 条/);
  await apply.onclick();
  const payload = calls.find((call) => call.url === '/api/xhs/classify/apply').body;
  assert.deepEqual(payload.items, [{noteId: 'n9', albumId: '', albumName: '复古配色', checked: true}]);
});
