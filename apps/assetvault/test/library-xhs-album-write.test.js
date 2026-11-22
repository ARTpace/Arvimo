import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
import {collectionCommand} from '../server/platform-collections.mjs';
import '../server/picture-sites.mjs';
import {isXhsRiskError} from '../server/xhs-traffic.mjs';
import {planWrites} from '../server/xhs-classify.mjs';

const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');
function runtime(failure=false){
 const calls=[];const {document}=parseHTML('<html><body></body></html>');
 async function create(input,options){/* web创建专辑 */calls.push({input,options});return failure?{success:false,msg:'拒绝'}:{success:true,code:0,data:{id:'new-album',name:input.name}};}
 async function remove(options){/* web删除专辑 */calls.push({input:options});return failure?{success:false,msg:'拒绝'}:{success:true,code:0,data:{}};}
 const req=()=>({create,remove});req.m={api:function(){/* web创建专辑 web删除专辑 */}};
 const window={webpackChunkxhs_pc_web:{push:entry=>entry[2](req)}};
 const page={send:async(_command,args)=>({result:{value:await vm.runInNewContext(args.expression,{window,document,location:{hostname:'www.xiaohongshu.com'}})}})};
 const context=vm.createContext({Date,setTimeout,watchPage:fn=>fn(page)});
 vm.runInContext(source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+';this.write=xhsAlbumWrite;',context);
 return {write:context.write,calls};
}
test('创建返回真实专辑卡片，删除使用DELETE客户端的params与原始回执，不猜参数重试',async()=>{
 const b=runtime();const result=await b.write({action:'create',name:' 新专辑 '});
 assert.equal(result.board.id,'new-album');assert.equal(result.board.title,'新专辑');assert.equal(b.calls[0].options.extractData,false);
 await b.write({action:'remove',boardId:'new-album'});
 assert.equal(b.calls[1].input.params.boardId,'new-album');assert.equal(b.calls[1].input.extractData,false);assert.equal(b.calls.length,2);
});
test('删除全部收藏被禁止，站方拒绝不返回成功且只写一次',async()=>{
 const b=runtime(true);await assert.rejects(b.write({action:'remove',boardId:'all'}),/不能删除/);assert.equal(b.calls.length,0);
 await assert.rejects(b.write({action:'remove',boardId:'album'}),/拒绝/);assert.equal(b.calls.length,1);
 await assert.rejects(collectionCommand('xiaohongshu',{action:'remove',boardId:''}),/缺少专辑/);
});

test('归入专辑必须读取目标列表验证，写入成功但目标空不能计为成功',async()=>{
 const noteId='a'.repeat(24);
 for(const fixture of [{id:noteId},{noteCard:{noteId}},{id:'wrapper-record',noteCard:{noteId}},{note:{note_id:noteId}},{id:noteId,delayed:true},null]){
  const visible=!!fixture,calls=[];let reads=0;
  async function move(input,options){/* web专辑间移动笔记 */calls.push({input,options});return {success:true,code:0};}
  async function read(options){/* web专辑笔记列表 */reads++;assert.equal(options.params.num,30);return {success:true,data:{notes:visible&&(!fixture.delayed||reads>1)?[fixture]:[],has_more:false}};}
  const req=()=>({move,read});req.m={api:function(){/* web专辑间移动笔记 web专辑笔记列表 */}};
  const window={webpackChunkxhs_pc_web:{push:entry=>entry[2](req)}};
  const page={send:async(_command,args)=>({result:{value:await vm.runInNewContext(args.expression,{window,setTimeout:fn=>fn(),location:{hostname:'www.xiaohongshu.com'}})}})};
  const context=vm.createContext({Date,setTimeout,watchPage:fn=>fn(page)});
  vm.runInContext(source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+';this.add=xhsAddNotes;',context);
  const result=await context.add('AI-album',[noteId]);
  assert.equal(calls[0].input.notesId,noteId);assert.equal(calls[0].input.targetBoardId,'AI-album');assert.equal(calls[0].options.extractData,false);
  assert.equal(calls[0].input.noteId,undefined);assert.equal(calls[0].input.boardId,undefined);
  assert.equal(result.ok,visible?1:0);assert.equal(result.verifiedIds.length,visible?1:0);
  assert.equal(calls.length,1,'核验未命中也不能自动重发移动请求');assert.equal(reads,visible&&!fixture.delayed?1:2);
  if(!visible)assert.match(result.failed[0],/尚未确认包含笔记/);
 }
});

test('当前账号专辑列表使用网页实际的userId参数',async()=>{
 const userId='b'.repeat(24);let params;
 async function read(options){/* web查询用户的专辑 */params=options.params;return {boards:[]};}
 const req=()=>({read});req.m={api:function(){/* web查询用户的专辑 */}};
 const window={webpackChunkxhs_pc_web:{push:entry=>entry[2](req)}};
 const page={send:async(_command,args)=>({result:{value:await vm.runInNewContext(args.expression,{window})}})};
 const context=vm.createContext({Date,setTimeout,watchPage:fn=>fn(page)});
 vm.runInContext(source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+`;currentAccount=async()=> '${userId}';this.boards=xhsBoards;`,context);
 await context.boards();assert.equal(params.userId,userId);assert.equal(params.user_id,undefined);
});

test('整理统计与台账仅记录目标专辑已核验的笔记，部分失败不全报成功',async()=>{
 const service=readFileSync(new URL('../server/xhs-classify-service.mjs',import.meta.url),'utf8');
 const fn=service.match(/export async function xhsClassifyApply\([\s\S]*?\n\}/)[0].replace('export ','');
 let saved;
 const context=vm.createContext({Date,planWrites:()=>({creates:[],adds:[{albumId:'AI',albumName:'AI',noteIds:['confirmed','missing']}]}),
  xhsAlbumCommand:async()=>({ok:1,verifiedIds:['confirmed'],failed:['未核验missing']}),sleep:async()=>{},WRITE_GAP_MS:0,
  readStore:()=>({filed:{},plans:[]}),writeStore:store=>{saved=store;},isXhsRiskError});
 vm.runInContext(fn+';this.apply=xhsClassifyApply;',context);
 const result=await context.apply({items:[{checked:true}]});
 assert.equal(result.added,1);assert.equal(result.failed.length,1);assert.equal(saved.filed.confirmed,'AI');assert.equal(saved.filed.missing,undefined);assert.equal(saved.plans[0].items.length,1);
});

test('继续整理跳过同目标已确认笔记，多个批次合并到同一条可恢复台账',async()=>{
 const service=readFileSync(new URL('../server/xhs-classify-service.mjs',import.meta.url),'utf8');
 const fn=service.match(/export async function xhsClassifyApply\([\s\S]*?\n\}/)[0].replace('export ','');
 let store={filed:{},plans:[]};const writes=[];
 const context=vm.createContext({Date,planWrites,isXhsRiskError,sleep:async()=>{},WRITE_GAP_MS:0,
  readStore:()=>structuredClone(store),writeStore:value=>{store=value;},
  xhsAlbumCommand:async input=>{writes.push(...input.noteIds);return {verifiedIds:input.noteIds,failed:[]};},
 });
 vm.runInContext(fn+';this.apply=xhsClassifyApply;',context);
 const a={noteId:'a',albumId:'target',checked:true},b={noteId:'b',albumId:'target',checked:true};
 await context.apply({planId:'saved-job',items:[a]});const next=await context.apply({planId:'saved-job',items:[a,b]});
 assert.deepEqual(writes,['a','b']);assert.equal(next.skippedIds[0],'a');assert.equal(store.plans.length,1);assert.equal(store.plans[0].items.length,2);
});
