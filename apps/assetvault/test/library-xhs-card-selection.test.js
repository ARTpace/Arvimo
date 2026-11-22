import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createXhsCardSelection} from '../src/library/xhs-card-selection.js';

function setup(count=2,callbacks={}){
 const {document,window}=parseHTML('<html><body><div id="grid"></div></body></html>');
 const root=document.querySelector('#grid');
 const items=Array.from({length:count},(_,index)=>({pid:(index+1).toString(16).padStart(24,'0'),title:`笔记${index}`,pageUrl:`https://www.xiaohongshu.com/explore/${(index+1).toString(16).padStart(24,'0')}`}));
 root.innerHTML=items.map(item=>`<figure class="model-card" data-pid="${item.pid}"><img></figure>`).join('');
 let page={platform:'xiaohongshu',items};const messages=[];
 const actions=createXhsCardSelection({root,getPage:()=>page,isActive:()=>true,toast:text=>messages.push(text),collect:async()=>true,download:async()=>{},move:async batch=>batch.map(item=>item.pid),albums:async()=>[{id:'target',title:'目标专辑'}],...callbacks});
 actions.sync();
 const fire=(node,type,props={})=>{const event=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(event,props);node.dispatchEvent(event);return event;};
 return {document,root,items,actions,messages,fire,setPage:value=>{page=value;actions.sync();}};
}
const flush=()=>new Promise(setImmediate);

test('专辑选择支持名称过滤、最近优先和共享任务入口',async()=>{
 const h=setup(1,{albums:async()=>[{id:'first',title:'配色'},{id:'recent',title:'三维建模'}],moveTask:(items,board)=>{assert.equal(board.id,'recent');assert.equal(items.length,1);}});
 // linkedom 不提供 localStorage，给测试窗口挂一个内存存储。
 Object.defineProperty(h.document.defaultView,'localStorage',{value:{getItem:()=> '["recent"]',setItem(){}},configurable:true});
 await h.actions.move(h.items[0]);
 const buttons=h.document.querySelectorAll('[data-albums] button');assert.match(buttons[0].textContent,/最近.*三维建模/);
 const search=h.document.querySelector('[data-album-search]');search.value='三维';search.dispatchEvent(new h.document.defaultView.Event('input'));
 assert.equal(buttons[0].hidden,false);assert.equal(buttons[1].hidden,true);
 buttons[0].click();assert.equal(h.document.querySelector('.xhs-move-dialog'),null);
});

test('长按进入多选，随后点击切换选择；短按和移动不会误触发，页面切换清空',t=>{
 let id=0;const timers=new Map();
 t.mock.method(globalThis,'setTimeout',fn=>{timers.set(++id,fn);return id;});
 t.mock.method(globalThis,'clearTimeout',key=>timers.delete(key));
 const h=setup(),images=h.root.querySelectorAll('img'),bar=h.document.querySelector('.xhs-selection-bar');
 h.fire(images[0],'pointerdown',{button:0,clientX:0,clientY:0});h.fire(images[0],'pointerup');
 assert.equal(timers.size,0);assert.equal(bar.hidden,true);
 h.fire(images[0],'pointerdown',{button:0,clientX:0,clientY:0});h.fire(images[0],'pointermove',{clientX:20,clientY:0});assert.equal(timers.size,0);
 h.fire(images[0],'pointerdown',{button:0,clientX:0,clientY:0});[...timers.values()][0]();
 assert.equal(bar.hidden,false);assert.match(bar.textContent,/已选 1 条/);
 h.fire(images[0],'click');assert.match(bar.textContent,/已选 1 条/);
 h.fire(images[1],'click');assert.match(bar.textContent,/已选 2 条/);
 h.setPage({platform:'xiaohongshu',items:[]});assert.equal(bar.hidden,true);
});

test('移动超过50条按批执行，未核验成功项保持选中，选择专辑直接提交',async()=>{
 const batches=[];
 const h=setup(51,{move:async(items,boardId)=>{assert.equal(boardId,'target');batches.push(items.length);return items.length===5?items.map(item=>item.pid):[];}});
 h.actions.begin(h.items[0]);h.document.querySelector('[data-bulk="all"]').click();
 h.document.querySelector('[data-bulk="move"]').click();await flush();
 h.document.querySelector('[data-albums] button').click();await flush();
 assert.deepEqual(batches,[5,5,5,5,5,5,5,5,5,5,1]);
 assert.match(h.document.querySelector('[data-count]').textContent,/已选 1 条/);
 assert.match(h.messages.at(-1),/已移动 50 条，失败 1 条/);
});

test('收藏失败保留选中项，下载成功退出多选，右键单卡入口只处理指定笔记',async()=>{
 const collected=[],downloads=[];
 const h=setup(2,{collect:async item=>{collected.push(item.pid);return item.title==='笔记0';},download:async items=>downloads.push(items.map(item=>item.pid))});
 h.actions.begin(h.items[0]);h.document.querySelector('[data-bulk="all"]').click();
 h.document.querySelector('[data-bulk="collect"]').click();await flush();
 assert.equal(collected.length,2);assert.match(h.document.querySelector('[data-count]').textContent,/已选 1 条/);
 await h.actions.download(h.items[1]);
 assert.deepEqual(downloads,[[h.items[1].pid]]);assert.equal(h.document.querySelector('.xhs-selection-bar').hidden,true);
});

test('单卡移动保留处理中弹窗，拦截重复点击，失败直接显示原因并可重试',async()=>{
 let calls=0,rejectMove,fail=true;
 const h=setup(1,{move:async items=>{calls++;if(fail)return new Promise((_,reject)=>{rejectMove=reject;});return items.map(item=>item.pid);}});
 await h.actions.move(h.items[0]);
 const dialog=h.document.querySelector('.xhs-move-dialog'),button=dialog.querySelector('[data-albums] button');
 button.click();button.click();await flush();
 assert.equal(calls,1);assert.equal(dialog.isConnected,true);assert.equal(dialog.getAttribute('aria-busy'),'true');
 assert.match(dialog.querySelector('p').textContent,/正在移动 1 条/);
 rejectMove(Error('当前登录账号没有权限访问'));await flush();
 assert.match(dialog.querySelector('p').textContent,/失败 1 条：当前登录账号没有权限访问/);
 assert.equal(button.disabled,false);
 fail=false;button.click();await flush();assert.equal(calls,2);assert.equal(dialog.isConnected,false);
});
