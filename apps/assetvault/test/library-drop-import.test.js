// 拖入导入只接「从窗口外面拖进来的文件」。
//
// 站内自己拖出去的东西（桌面版走原生拖放、网页版走 HTML5 拖拽）落回窗口时，drop 里的
// dataTransfer 同样是 Files —— 若不分家，在发现页打开大图、按住拖一下画面（本意是平移看
// 细节），松手就会弹出「导入到资产库」。这里用两条标记把这条岔路钉住。
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {setupDropImport, canvasDropPoint} from '../src/library/drop-import.js';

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

function canvasFixture(document) {
  document.body.dataset.route='canvas';
  const frame=document.createElement('iframe');
  frame.className='cv-artflow-frame';
  frame.getBoundingClientRect=()=>({left:100,top:60,right:700,bottom:460});
  document.body.appendChild(frame);
  document.elementFromPoint=()=>frame;
  return frame;
}

test('canvas hit testing excludes library, toolbar, covered frame and outside bounds',()=>{
  const {document}=mount();
  canvasFixture(document);
  assert.deepEqual(canvasDropPoint(document,{x:150,y:100}),{x:50,y:40});
  assert.equal(canvasDropPoint(document,{x:50,y:100}),null);
  document.elementFromPoint=()=>document.body;
  assert.equal(canvasDropPoint(document,{x:150,y:100}),null);
  document.body.dataset.route='library';
  assert.equal(canvasDropPoint(document,{x:150,y:100}),null);
});

test('native canvas folder drop commits recognized cards without confirmation and forwards uploaded refs at drop point',async t=>{
  const commits=[],placed=[],uploads=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url==='/api/local/material/drop')return {ok:true,json:async()=>({groups:[{key:'wood',name:'Wood'}],models:[],files:[{name:'photo.png',root:'R',rel:'photo.png',bytes:4}]})};
    if(url==='/api/local/material/drop/commit'){commits.push(JSON.parse(options.body));return {ok:true,json:async()=>({name:'Wood',managed:true})};}
    if(url.startsWith('/api/local/file'))return {ok:true,blob:async()=>new Blob(['test'])};
    if(url==='/api/library/drop-import'){uploads.push(options);return {ok:true,json:async()=>({ok:true,uid:'photo',status:'staged'})};}
    if(url==='/api/library/drop-import/flush')return {ok:true,json:async()=>({ok:true})};
    throw Error(url);
  });
  const materials=[];
  const {document,window}=mount('',{onCanvasImported:(...args)=>placed.push(args),onMaterials:(...args)=>materials.push(args)});
  canvasFixture(document);
  const dialog=document.querySelector('dialog');
  dialog.showModal=()=>assert.fail('canvas drop must never open confirmation');
  const event=new window.Event('arvimo-file-drop');
  event.detail={paths:['R/folder'],position:{x:150,y:100}};
  document.dispatchEvent(event);
  for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(uploads.length,1);
  assert.equal(commits.length,1);
  assert.deepEqual(placed.map(args=>args.slice(0,3)),[[['photo'],{x:50,y:40},0],[[],{x:50,y:40},1]]);
  assert.equal(materials[0][2],false);
  assert.equal(materials[0][3],true);
});

test('iframe external files use library upload; internal uid drops only forward refs',async t=>{
  const placed=[];
  const {document,window,notes}=mount('',{store:{flat:()=>[],refresh:()=>assert.fail('canvas import must not await board refresh')},onCanvasImported:(...args)=>placed.push(args)});
  const frame=canvasFixture(document);
  const child=parseHTML('<html><body></body></html>').document;
  Object.defineProperty(frame,'contentDocument',{value:child});
  document.dispatchEvent(new window.Event('load'));
  t.mock.method(globalThis,'fetch',async url=>({ok:true,json:async()=>url.endsWith('/flush')?{ok:true}:{ok:true,uid:'new-image',status:'staged'}}));
  const dialog=document.querySelector('dialog');
  dialog.showModal=()=>assert.fail('iframe drop must not open confirmation');
  const external=new window.Event('drop',{bubbles:true});
  external.clientX=25;external.clientY=35;
  external.dataTransfer={types:['Files'],files:[new File(['png'],'image.png')],getData:()=>''};
  child.dispatchEvent(external);
  assert.ok(notes.includes('正在读取拖入的文件…'));
  // A second native notification during HTML5 collection must not import again.
  const duplicate=new window.Event('arvimo-file-drop');
  duplicate.detail={paths:['image.png'],position:{x:125,y:95}};
  document.dispatchEvent(duplicate);
  for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(placed[0].slice(0,3),[['new-image'],{x:25,y:35},0]);
  document.documentElement.classList.add('self-drag');
  const internal=new window.Event('drop',{bubbles:true});
  internal.clientX=10;internal.clientY=20;
  internal.dataTransfer={types:['Files'],getData:()=> 'existing'};
  child.dispatchEvent(internal);
  assert.deepEqual(placed[1],[['existing'],{x:10,y:20},0,true]);
});


test('canvas commits first file before later uploads and isolates a failed window',async t=>{
  const placed=[], batches=[], order=[];
  let flushes=0;
  const {document,window}=mount('',{onCanvasImported:(uids,point,groups,internal,placement)=>{
    placed.push([...uids]);
    return {layout:{cursorX:placed.length}};
  }});
  const frame=canvasFixture(document);
  const child=parseHTML('<html><body></body></html>').document;
  Object.defineProperty(frame,'contentDocument',{value:child});
  document.dispatchEvent(new window.Event('load'));
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/flush')){
      flushes++;
      return {ok:flushes!==2,status:flushes===2?500:200,json:async()=>({ok:flushes!==2,error:'failed window'})};
    }
    const name=decodeURIComponent(options.headers['x-av-drop-name']);
    if(name==='1.png')assert.deepEqual(placed,[['0.png']]);
    batches.push(options.headers['x-av-batch']);order.push(name);
    return {ok:true,json:async()=>({ok:true,uid:name,status:'staged'})};
  });
  const event=new window.Event('drop',{bubbles:true});
  Object.assign(event,{clientX:25,clientY:35,dataTransfer:{types:['Files'],files:Array.from({length:10},(_,i)=>new File(['png'],`${i}.png`)),getData:()=>''}});
  child.dispatchEvent(event);
  for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(placed,[['0.png'],['9.png']]);
  assert.equal(flushes,3);
  assert.equal(new Set(batches).size,3);
  assert.deepEqual(order,Array.from({length:10},(_,i)=>`${i}.png`));
});
