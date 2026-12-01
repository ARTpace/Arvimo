import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildClassifyPlan,refinePlan} from '../server/xhs-classify.mjs';

test('恢复核验只查所需笔记，不附带专辑清单；缺失且未读完仍暂停',async()=>{
 const source=readFileSync(new URL('../server/xhs-classify-service.mjs',import.meta.url),'utf8');
 const fn=source.match(/export async function verifyXhsClassifyItems\([\s\S]*?\n\}/)[0].replace('export ','');let complete=true;
 const context=vm.createContext({xhsBoard:async(_,options)=>{assert.equal(options.includeAlbums,false);assert.deepEqual(Array.from(options.stopWhenIds),['one','two']);return {items:complete?[{pid:'one'},{pid:'two'}]:[{pid:'one'}],truncated:true};}});
 vm.runInContext(fn+';this.verify=verifyXhsClassifyItems;',context);
 const items=[{noteId:'one',albumId:'b'},{noteId:'two',albumId:'b'}];assert.deepEqual(Array.from(await context.verify(items,{ledger:{}})),['one','two']);
 complete=false;await assert.rejects(context.verify(items,{ledger:{}}),/尚未完整读到/);
});

test('本地收藏空库生成方案不会回退访问网页或使用其它账号台账',async()=>{
 const source=readFileSync(new URL('../server/xhs-classify-service.mjs',import.meta.url),'utf8');
 const fn=source.match(/export async function xhsClassifyPlan\([\s\S]*?\n\}/)[0].replace('export ','');
 const note=source.match(/function noteOf\([\s\S]*?\n\}/)[0],albums=source.match(/function albumListOf\([\s\S]*?\n\}/)[0];
 const forbidden=()=>{throw Error('不应访问平台或旧缓存');};
 const context=vm.createContext({Date,XHS_CLASSIFY_MAX_NOTES:500,TAG_TTL_MS:86400000,buildClassifyPlan,refinePlan,cachedPictureWindow:forbidden,readStore:forbidden,xhsAlbums:forbidden,xhsCollectNotes:forbidden,xhsBoard:forbidden});
 vm.runInContext(note+albums+fn+';this.plan=xhsClassifyPlan;',context);
 const result=await context.plan({localOnly:true,useAI:false,ledger:{read:()=>({filed:{},tags:{},plans:[]})}});assert.equal(result.items.length,0);
});

test('撤销部分成功只清除已核验项，失败项及任务记录继续保留',async()=>{
 const source=readFileSync(new URL('../server/xhs-classify-service.mjs',import.meta.url),'utf8');
 const fn=source.match(/export async function xhsClassifyUndo\([\s\S]*?\n\}/)[0].replace('export ','');
 const value={filed:{a:'board',b:'board'},plans:[{id:'plan',items:[{noteId:'a',albumId:'board'},{noteId:'b',albumId:'board'}]}]};
 const context=vm.createContext({UNDO_BATCH:10,WRITE_GAP_MS:0,sleep:async()=>{},isXhsRiskError:()=>false,probeCollectionOps:async()=>({signatures:{removeItem:'known'}}),xhsAlbumCommand:async()=>({ok:true}),xhsBoard:async()=>({items:[{pid:'b'}],truncated:false}),planUndoBatches:()=>[{albumId:'board',noteIds:['a','b']}]});
 vm.runInContext(fn+';this.undo=xhsClassifyUndo;',context);const result=await context.undo({planId:'plan',ledger:{read:()=>value,write:()=>{}}});assert.equal(result.removed,1);assert.equal(value.filed.a,undefined);assert.equal(value.filed.b,'board');assert.equal(value.plans[0].items[0].noteId,'b');
});

test('分类预览复用缓存列表、专辑和标签，默认不访问笔记或账号页面',async()=>{
 const source=readFileSync(new URL('../server/xhs-classify-service.mjs',import.meta.url),'utf8');
 const fn=source.match(/export async function xhsClassifyPlan\([\s\S]*?\n\}/)[0].replace('export ','');
 const note=source.match(/function noteOf\([\s\S]*?\n\}/)[0];
 const albums=source.match(/function albumListOf\([\s\S]*?\n\}/)[0];
 const context=vm.createContext({Date,XHS_CLASSIFY_MAX_NOTES:500,TAG_TTL_MS:86400000,buildClassifyPlan,refinePlan,
  cachedPictureWindow:()=>({items:[{pid:'note',title:'开发工具'}],albums:[{id:'tools',title:'工具'}]}),
  readStore:()=>({filed:{},tags:{note:{tags:['工具'],at:Date.now()}}}),
  xhsAlbums:()=>{throw Error('不应读取账号专辑');},xhsNoteTags:()=>{throw Error('默认不应逐篇读取标签');},
 });
 vm.runInContext(note+albums+fn+';this.plan=xhsClassifyPlan;',context);
 const result=await context.plan({useAI:false});
 assert.equal(result.items.length,1);assert.equal(result.tag.cached,1);assert.equal(result.tag.used,0);assert.match(result.readWarning,/缓存/);
});

test('补读标签将超过12个的话题全部保存，并保留后续分类使用',async()=>{
 const source=readFileSync(new URL('../server/xhs-classify-service.mjs',import.meta.url),'utf8');
 const fn=source.match(/export async function xhsClassifyPlan\([\s\S]*?\n\}/)[0].replace('export ','');
 const note=source.match(/function noteOf\([\s\S]*?\n\}/)[0],albums=source.match(/function albumListOf\([\s\S]*?\n\}/)[0];
 const tags=Array.from({length:25},(_,i)=>'话题'+i);let stored;
 const context=vm.createContext({Date,XHS_CLASSIFY_MAX_NOTES:500,TAG_TTL_MS:86400000,TAG_CACHE_MAX:800,buildClassifyPlan,refinePlan,
  cachedPictureWindow:()=>null,readStore:()=>({filed:{},tags:{},plans:[]}),writeStore:value=>stored=value,
  xhsNoteTags:async()=>({tags,desc:''}),isXhsRiskError:()=>false,
 });
 vm.runInContext(note+albums+fn+';this.plan=xhsClassifyPlan;',context);
 await context.plan({notes:[{pid:'note',title:'普通分享'}],albums:[{id:'a',title:'配色'}],useAI:false,useTags:true});
 assert.deepEqual(Array.from(stored.tags.note.tags),tags);
});
