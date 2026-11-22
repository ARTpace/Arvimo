import test from 'node:test';
import assert from 'node:assert/strict';
import {createLoadingActivity,foregroundRequest,trackLoading,bindLoadingFeedback} from '../src/library/loading-feedback.js';

function scheduler(){
 let now=0,next=0;const timers=new Map(),events=[];
 const activity=createLoadingActivity({show:label=>events.push(label),hide:()=>events.push('hidden'),
  setTimer:(fn,ms)=>{const id=++next;timers.set(id,{fn,at:now+ms});return id;},clearTimer:id=>timers.delete(id)});
 const advance=ms=>{now+=ms;for(const [id,timer]of [...timers])if(timer.at<=now){timers.delete(id);timer.fn();}};
 return {activity,events,advance};
}

test('快速请求不闪烁，并发请求不会提前收起，重复结束安全',()=>{
 const h=scheduler();const fast=h.activity.begin();fast();h.advance(150);assert.deepEqual(h.events,[]);h.advance(180);
 h.events.length=0;
 const one=h.activity.begin('正在加载画布…'),two=h.activity.begin();h.advance(150);
 assert.deepEqual(h.events,['正在加载画布…']);one();one();h.advance(500);
 assert.deepEqual(h.events,['正在加载画布…']);two();h.advance(180);
 assert.deepEqual(h.events,['正在加载画布…','hidden']);
});

test('收起缓冲期间的新请求保持反馈，不重新闪入',()=>{
 const h=scheduler();const one=h.activity.begin();h.advance(150);one();
 const two=h.activity.begin();h.advance(180);assert.deepEqual(h.events,['正在加载…']);
 two();h.advance(180);assert.equal(h.events.at(-1),'hidden');
});

test('各平台请求统一反馈，后台轮询、媒体和IPC不触发全局加载',()=>{
 const base='http://127.0.0.1:4179/';
 for(const endpoint of ['/api/picture-site/resolve?platform=xiaohongshu','/api/sketchfab/search','/api/library/assets','/api/settings'])assert.equal(foregroundRequest(endpoint,base,true),true);
 for(const endpoint of ['/api/downloads','/api/library/events','/api/image?url=cover','/api/library/artflow-board','http://ipc.localhost/plugin:app|version','https://other.example/api/search'])assert.equal(foregroundRequest(endpoint,base,true),false);
 assert.equal(foregroundRequest('/api/library/assets',base,false),false);
 assert.equal(foregroundRequest(new URL('/api/library/assets',base),base,true),true);
});

test('加载包装保留返回值、同步调用与错误，不改变原操作',async()=>{
 let called=false;const value=trackLoading(()=>{called=true;return 42;});assert.equal(called,true);assert.equal(await value,42);
 await assert.rejects(trackLoading(()=>{throw Error('offline');}),/offline/);
});

test('真实fetch保留响应与拒绝，只发布加载状态，不创建悬浮弹窗',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const events={},requests=[];
 const body={dataset:{}};
 const doc={body,documentElement:{nodeType:1,matches:()=>false,querySelectorAll:()=>[]},
  addEventListener:(name,fn)=>{events[name]=fn;},
  createElement:()=>{throw Error('不应创建悬浮弹窗');}};
 doc.defaultView={location:{href:'http://localhost/'},MutationObserver:class{observe(){}},
  fetch:()=>new Promise((resolve,reject)=>requests.push({resolve,reject}))};
 bindLoadingFeedback(doc);const wrapped=doc.defaultView.fetch;bindLoadingFeedback(doc);
 assert.equal(doc.defaultView.fetch,wrapped);
 events.pointerdown();const request=wrapped('/api/library/assets');t.mock.timers.tick(150);
 assert.equal(body.dataset.loadingStatus,'正在加载…');
 const response={ok:true};requests[0].resolve(response);assert.equal(await request,response);
 t.mock.timers.tick(180);assert.equal(body.dataset.loadingStatus,undefined);
 events.pointerdown();const failed=wrapped('/api/picture-site/resolve');t.mock.timers.tick(150);
 requests[1].reject(Error('offline'));await assert.rejects(failed,/offline/);
 t.mock.timers.tick(180);assert.equal(body.dataset.loadingStatus,undefined);
});
