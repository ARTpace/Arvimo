import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {initIslandProgress} from '../src/library/island-progress.js';

// 这个模块直接吃 document / window，测试里临时接管全局，结束后还回去。
function fixture(){
 const {document,window}=parseHTML('<html><body><div class="search-sticky" data-search-layout="island"><section id="search-panel"><form id="asset-search-form"></form></section></div></body></html>');
 const previous={document:globalThis.document,window:globalThis.window,CustomEvent:globalThis.CustomEvent};
 globalThis.document=document;
 globalThis.window=window;
 globalThis.CustomEvent=window.CustomEvent;
 let clock=1000,timer=null;
 const panel=document.querySelector('#search-panel');
 initIslandProgress(panel,{
  now:()=>clock,
  setTimer:fn=>{timer=fn;return 1;},
  clearTimer:()=>{timer=null;},
 });
 const send=detail=>panel.dispatchEvent(new window.CustomEvent('island-progress',{detail}));
 const tick=()=>{const fn=timer;tick.last=fn;fn?.();};
 return {
  document,panel,send,tick,
  pill:document.querySelector('.island-progress-pill'),
  slots:()=>[...document.querySelectorAll('.ipp-slot')],
  more:document.querySelector('.ipp-more'),
  advance:ms=>{clock+=ms;},
  restore:()=>{if(previous.document===undefined)delete globalThis.document;else globalThis.document=previous.document;if(previous.window===undefined)delete globalThis.window;else globalThis.window=previous.window;if(previous.CustomEvent===undefined)delete globalThis.CustomEvent;else globalThis.CustomEvent=previous.CustomEvent;},
 };
}

test('单条任务沿用整条胶囊：名字、百分比、底线和面板宽度都不变',()=>{
 const f=fixture();
 try{
  f.send({id:'download',label:'下载中 · 3 项',value:0.42});
  assert.equal(f.pill.hidden,false);
  assert.equal(f.pill.hasAttribute('data-multi'),false);
  assert.equal(f.pill.dataset.state,'running');
  assert.equal(f.pill.querySelector('.ipp-name').textContent,'AssetVault');
  assert.equal(f.pill.querySelector('.ipp-pct').textContent,'42%');
  assert.equal(f.pill.querySelector('.ipp-track i').style.width,'42%');
  assert.equal(f.slots().length,1);
  assert.equal(f.panel.classList.contains('island-tasks-2'),false);
 }finally{f.restore();}
});

test('多条任务并排常驻，槽位各带进度，只有最近更新的一条露 action',()=>{
 const f=fixture();
 try{
  f.send({id:'download',label:'下载中',value:0.3});
  f.send({id:'tag-backfill',label:'整理标签 · 40/100',value:0.4});
  f.send({id:'search',state:'done',label:'找到 12 项',doneLabel:'搜索完成',action:{label:'导出',onClick:()=>{}}});
  assert.equal(f.pill.hasAttribute('data-multi'),true);
  assert.equal(f.slots().length,3);
  assert.deepEqual(f.slots().map(slot=>slot.dataset.state),['running','running','done']);
  assert.deepEqual(f.slots().map(slot=>slot.querySelector('.ipp-pct').textContent),['30%','40%','100%']);
  const buttons=f.slots().map(slot=>slot.querySelector('.ipp-action')).filter(button=>!button.hidden);
  assert.equal(buttons.length,1);
  assert.equal(buttons[0].textContent,'导出');
  assert.equal(f.panel.classList.contains('island-tasks-3'),true);
 }finally{f.restore();}
});

test('超过四条折叠成 +N，并优先保留还在跑的任务',()=>{
 const f=fixture();
 try{
  f.send({id:'a',label:'A',state:'done',doneLabel:'A 完成'});
  f.send({id:'b',label:'B',state:'done',doneLabel:'B 完成'});
  f.send({id:'c',label:'C',state:'done',doneLabel:'C 完成'});
  f.send({id:'d',label:'D 运行中',value:'rolling'});
  f.send({id:'e',label:'E 运行中',value:'rolling'});
  assert.equal(f.slots().length,4);
  assert.equal(f.more.hidden,false);
  assert.equal(f.more.textContent,'+1');
  assert.ok(f.more.getAttribute('aria-label').includes('C 完成'));
  const labels=f.slots().map(slot=>slot.querySelector('.ipp-label').textContent);
  assert.deepEqual(labels.slice(0,2).sort(),['D 运行中','E 运行中']);
  assert.equal(f.panel.classList.contains('island-tasks-4'),true);
 }finally{f.restore();}
});

test('完成态停留后自己退场，悬停期间不退场',()=>{
 const f=fixture();
 try{
  f.send({id:'search',state:'done',doneLabel:'搜索完成'});
  f.advance(6000);
  f.pill.dispatchEvent(new globalThis.window.Event('mouseenter'));
  f.tick();
  assert.equal(f.slots().length,1);
  f.pill.dispatchEvent(new globalThis.window.Event('mouseleave'));
  f.tick();
  assert.equal(f.slots().length,0);
  assert.equal(f.pill.hidden,true);
  assert.equal(f.panel.classList.contains('island-tasks-2'),false);
 }finally{f.restore();}
});

test('rolling 爬到 90% 停住，done 再跳满并收起其余槽位',()=>{
 const f=fixture();
 try{
  f.send({id:'download',label:'下载中',value:'rolling'});
  for(let i=0;i<200;i++)f.tick();
  const pct=Number.parseInt(f.slots()[0].querySelector('.ipp-pct').textContent,10);
  assert.ok(pct>=85&&pct<=90,`rolling 上限应在 90%，实际 ${pct}%`);
  f.send({id:'download',state:'done',doneLabel:'下载完成'});
  assert.equal(f.slots()[0].querySelector('.ipp-pct').textContent,'100%');
  assert.equal(f.pill.dataset.state,'done');
 }finally{f.restore();}
});
