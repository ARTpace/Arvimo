import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
import {setXhsNoteCollection,xhsCollected,xhsCollectionView,xhsNoteId} from '../src/library/xhs-note-collection.js';
import {pictureMenuItems} from '../src/library/card-context-menu.js';
import {xhsSetNoteCollection} from '../server/xhs-browser.mjs';
import {createLibraryServer} from '../server/library.mjs';
import {parseXhsApiItems} from '../server/xhs-state.mjs';
const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');
const id='a'.repeat(24),flush=()=>new Promise(resolve=>setImmediate(resolve));

function browser({result={success:true,code:0,data:{}},missing=false}={}){
 const calls=[],sessions=[];
 // 当前网页客户端默认只提取data；与网页按钮一样使用camelCase参数。
 async function collect(input,options){/* /note/collect */calls.push({action:'collect',input,options});if(!input.noteId)throw Error('missing note_id');return options?.extractData===false?result:result?.data;}
 async function cancel(input,options){/* /note/uncollect */calls.push({action:'cancel',input,options});if(!input.noteIds)throw Error('missing note_ids');return options?.extractData===false?result:result?.data;}
 const req=()=>({collect,cancel});req.m=missing?{}:{notes:function(){/* /note/collect /note/uncollect */}};
 const {document}=parseHTML('<html><body></body></html>');
 const window={__INITIAL_STATE__:{user:{userInfo:{userId:id}}},webpackChunkxhs_pc_web:{push:parts=>parts[2](req)}};
 const page={send:async(_command,args)=>({result:{value:await vm.runInNewContext(args.expression,{window,document,location:{hostname:'www.xiaohongshu.com'}})}})};
 const context=vm.createContext({watchPage:(fn,options)=>{sessions.push(options);return fn(page);},Date,setTimeout});
 vm.runInContext(source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+';this.set=xhsSetNoteCollection;',context);
 return {set:context.set,calls,sessions};
}

test('收藏和取消收藏匹配网页不同参数，读取原始回执并复用同一操作页',async()=>{
 const b=browser();
 assert.equal((await b.set({noteId:id,collected:true})).collected,true);
 assert.equal((await b.set({noteId:id,collected:false})).collected,false);
 assert.deepEqual(b.calls.map(call=>call.action),['collect','cancel']);
 assert.equal(b.calls[0].input.noteId,id);assert.equal(b.calls[1].input.noteIds,id);
 for(const call of b.calls){assert.equal(call.options.extractData,false);assert.equal(call.input.board_id,undefined);}
 assert.equal(b.sessions[0].sessionKey,'xhs-note-actions');assert.equal(b.sessions[1].sessionKey,'xhs-note-actions');
});

test('缺少接口或站方拒绝时不伪报成功，不猜参数重试写入',async()=>{
 const absent=browser({missing:true});await assert.rejects(absent.set({noteId:id,collected:false}),/没有可用/);assert.equal(absent.calls.length,0);
 const rejected=browser({result:{success:false,code:0,msg:'拒绝'}});await assert.rejects(rejected.set({noteId:id,collected:true}),/拒绝/);assert.equal(rejected.calls.length,1);
 await assert.rejects(xhsSetNoteCollection({noteId:'bad',collected:true}),/有效笔记/);
 await assert.rejects(xhsSetNoteCollection({noteId:id,collected:'false'}),/收藏状态/);
});

test('站方英文错误带上操作上下文，不被前端替换成无关的任务日志提示',async()=>{
 const b=browser({result:{success:false,code:400,msg:'invalid note_ids'}});
 await assert.rejects(b.set({noteId:id,collected:false}),/小红书取消收藏失败：invalid note_ids/);
 assert.equal(b.calls.length,1);
});

test('右键菜单直接提供平台收藏或取消收藏，保留同一个执行回调',()=>{
 for(const collected of [true,false]){
  const run=()=>{};
  const spec=pictureMenuItems({card:{querySelector:()=>null},img:{dataset:{}},xhsCollection:{collected,run}});
  const item=spec.items.find(item=>item.run===run);assert.ok(item);assert.equal(item.label,collected?'取消小红书收藏':'收藏到小红书');
 }
 assert.equal(xhsCollected({pid:id},{platform:'xiaohongshu',url:'/board/album'}),true);
 const parsed=parseXhsApiItems({data:{notes:[{id,cover:{url_default:'https://test/cover.jpg'},interact_info:{collected:true}}]}});
 assert.equal(parsed[0].collected,true);
});

test('同篇笔记的菜单操作只发一次，失败保留状态，成功同步收藏状态',async()=>{
 const noteId='b'.repeat(24),item={pid:noteId};const ps={platform:'xiaohongshu',url:'/explore'};
 let finish,calls=0,changes=0;const messages=[];
 const options={request:()=>{calls++;return new Promise(resolve=>{finish=resolve;});},onChanged:()=>changes++,toast:text=>messages.push(text)};
 const first=setXhsNoteCollection(noteId,true,options);void setXhsNoteCollection(noteId,true,options);assert.equal(calls,1);
 finish({ok:false,json:async()=>({error:'offline'})});await flush();
 await first;assert.equal(changes,0);assert.equal(xhsCollected(item,ps),false);
 const second=setXhsNoteCollection(noteId,true,options);finish({ok:true,json:async()=>({ok:true})});await second;
 assert.equal(changes,1);assert.equal(xhsCollected(item,ps),true);
 assert.match(messages.at(-1),/已收藏到小红书/);
});

test('取消立即触发移出，失败回滚；成功不回滚且重复操作不重复移出',async()=>{
 let finish,pending=0,restored=0,confirmed=0;
 const options={request:()=>new Promise(resolve=>{finish=resolve;}),onPending:()=>{pending++;return()=>restored++;},onChanged:()=>confirmed++};
 const first=setXhsNoteCollection('d'.repeat(24),false,options);
 assert.equal(pending,1);void setXhsNoteCollection('d'.repeat(24),false,options);assert.equal(pending,1);
 finish({ok:false,json:async()=>({error:'offline'})});await first;assert.equal(restored,1);assert.equal(confirmed,0);
 const second=setXhsNoteCollection('d'.repeat(24),false,options);assert.equal(pending,2);
 finish({ok:true,json:async()=>({ok:true})});await second;assert.equal(restored,1);assert.equal(confirmed,1);
});

test('收藏写接口需要本地标识，成功返回确认，错误原样报告',async()=>{
 const calls=[];const server=createLibraryServer({xhsNoteCollection:async input=>{calls.push(input);if(input.noteId==='reject')throw Error('站方拒绝');return {ok:true,...input};}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url=`http://127.0.0.1:${server.address().port}/api/xhs/note-collection`;
 try{
  assert.equal((await fetch(url,{method:'POST',body:'{}'})).status,403);
  const options={method:'POST',headers:{'Content-Type':'application/json','X-SFX-Local':'1'},body:JSON.stringify({noteId:id,collected:false})};
  const response=await fetch(url,options);assert.equal(response.status,200);assert.equal((await response.json()).collected,false);assert.equal(calls.length,1);
  const rejected=await fetch(url,{...options,body:JSON.stringify({noteId:'reject',collected:true})});assert.equal(rejected.status,400);assert.match((await rejected.json()).error,/站方拒绝/);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('取消收藏同步移除专辑卡片及数量，其他列表保留图文只更新星标',()=>{
 const view=readFileSync(new URL('../src/library/library-view.js',import.meta.url),'utf8');
 const fn=view.match(/function onXhsCollectionChanged\([\s\S]*?\n\}/)[0];
 for(const inAlbum of [true,false]){
  const ps={platform:'xiaohongshu',url:inAlbum?'/board/album':'/explore',total:3,items:[{pid:id},{pid:'c'.repeat(24)}]};
  const state={route:'discover',pictureSite:ps};let invalidated=0,renders=0,status=0,removed=0;
  const context=vm.createContext({state,xhsCollectionView,xhsNoteId,$:()=>({querySelectorAll:()=>[{dataset:{pid:id},remove:()=>removed++}]}),syncPictureMore:()=>status++,rememberPictureSnapshot(){},invalidateXhsCollectionSnapshots:()=>invalidated++,renderPictureSite:()=>renders++});
  vm.runInContext(fn+';this.changed=onXhsCollectionChanged;',context);context.changed(ps,{noteId:id,collected:false});
  assert.equal(invalidated,1);assert.equal(renders,0);assert.equal(status,inAlbum?1:0);assert.equal(removed,inAlbum?1:0);assert.equal(ps.items.length,inAlbum?1:2);assert.equal(ps.total,inAlbum?2:3);
  if(!inAlbum)assert.equal(ps.items[0].collected,false);
 }
});
