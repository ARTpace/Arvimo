import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createStatusRotation,compactSearchStatus,bindSearchStatusBubble} from '../src/library/search-status-bubble.js';
import {discoveryFeedback} from '../src/library/discovery-view.js';

test('结果区状态仅作无障碍源，不再占行或依赖搜索岛布局隐藏',()=>{
 const css=readFileSync(new URL('../src/library/app.css',import.meta.url),'utf8');
 const html=readFileSync(new URL('../src/library/index.html',import.meta.url),'utf8');
 const rule=css.match(/^#scan-status\{([^}]+)\}/m)?.[1];
 assert.ok(rule);
 for(const declaration of ['position:absolute','height:1px','min-height:0','clip-path:inset(50%)','overflow:hidden'])assert.ok(rule.includes(declaration),declaration);
 assert.doesNotMatch(rule,/display:none|visibility:hidden/);
 assert.doesNotMatch(css,/body:has\([^\n]+#scan-status\{display:none\}/);
 assert.match(html,/<div id="scan-status"[^>]+role="status"[^>]+aria-live="polite"/);
});

test('完整搜索和任务面板布局仍将后台更新、错误、限流及登录失败送入状态胶囊',()=>{
 const previous=globalThis.MutationObserver;let sync;
 globalThis.MutationObserver=class{constructor(fn){sync=fn;}observe(){}disconnect(){}};
 const seen=[],body={dataset:{route:'discover'}},node={id:'scan-status',hidden:false,children:[]};
 // 没有搜索岛或可见搜索面板，状态也必须能够被读取。
 const doc={body,getElementById:id=>id==='scan-status'?node:null};
 const picture={url:'https://www.xiaohongshu.com/user/following',mode:'boards',boards:[{}],loadingMore:true,controller:{}};
 try{
  const dispose=bindSearchStatusBubble({doc,notify:event=>seen.push(event)});
  for(const [status,expected] of [[null,'正在后台更新…'],['HTTP 429','平台限流'],['请先登录','需要登录'],['连接失败','加载失败']]){
   const lines=discoveryFeedback({picture:status?{...picture,error:true,status}:picture});
   node.children=lines.map(textContent=>({tagName:'SPAN',textContent}));sync();
   assert.ok(seen.at(-1).message.text.startsWith(expected));
  }
  node.hidden=true;sync();assert.equal(seen.at(-1).type,'clear-message');
  node.hidden=false;body.dataset.route='library';sync();assert.equal(seen.at(-1).type,'clear-message');
  dispose();
 }finally{globalThis.MutationObserver=previous;}
});

test('各页面加载文案进入现有灵动岛，结束后清除且不保留旧提示',()=>{
 const previous=globalThis.MutationObserver;let sync;
 globalThis.MutationObserver=class{constructor(fn){sync=fn;}observe(){}disconnect(){}};
 const seen=[],body={dataset:{route:'canvas',loadingStatus:'正在加载画布…'}};
 try{
  const dispose=bindSearchStatusBubble({doc:{body,getElementById:()=>null},notify:event=>seen.push(event)});
  assert.equal(seen.at(-1).message.text,'正在加载画布…');
  delete body.dataset.loadingStatus;sync();assert.equal(seen.at(-1).type,'clear-message');dispose();
 }finally{globalThis.MutationObserver=previous;}
});
test('long search details become concise bubble copy',()=>{
 assert.equal(compactSearchStatus('“木板材质” → wood plank material + plywood material'),'关键词已翻译，正在搜索');
 assert.equal(compactSearchStatus('AI 解析：类型=模型，主题=木板'),'搜索条件已解析');
 assert.equal(compactSearchStatus('正在翻译中文关键词…'),'正在翻译中文关键词…');
 assert.ok(compactSearchStatus('长'.repeat(100)).length<=44);
});

test('status messages rotate every two seconds, deduplicate, and stop when cleared',()=>{
 const seen=[];let callback,delay,cleared=0;
 const rotation=createStatusRotation({publish:text=>seen.push(text),clear:()=>cleared++,setTimer:(fn,ms)=>{callback=fn;delay=ms;return 1;},clearTimer:()=>{callback=null;}});
 rotation.update(['翻译中','检索中','翻译中']);
 assert.deepEqual(seen,['翻译中']);assert.equal(delay,2000);
 callback();assert.deepEqual(seen,['翻译中','检索中']);
 rotation.update(['翻译中','检索中']);
 callback();assert.equal(seen.at(-1),'翻译中');
 rotation.update(['检索中']);assert.equal(callback,null);
 rotation.update([]);assert.equal(cleared,1);assert.equal(callback,null);
 rotation.dispose();
});

test('关注页失败优先于遗留加载标记，图区分后台更新和空结果',async()=>{

 const {discoveryFeedback}=await import('../src/library/discovery-view.js');

 const picture={url:'https://www.xiaohongshu.com/user/following',mode:'boards',boards:[],loadingMore:true};

 assert.deepEqual(discoveryFeedback({picture}),['正在读取首屏…']);

 assert.deepEqual(discoveryFeedback({picture:{...picture,error:true,status:'HTTP 429'}}),['平台限流：HTTP 429']);

 assert.deepEqual(discoveryFeedback({picture:{...picture,boards:[{}],controller:{}}}),['正在后台更新…']);

 assert.deepEqual(discoveryFeedback({picture:{...picture,loadingMore:false}}),['没有找到内容']);

});
