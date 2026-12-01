import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../server/picture-sites.mjs',import.meta.url),'utf8');
function boardReader(read){
 const code=source.match(/export async function xhsBoard\([\s\S]*?\n\}/)[0].replace('export ','');
 const context=vm.createContext({xhsSigned:read,xhsNoteFromApi:raw=>raw,xhsAlbums:async()=>({boards:[]}),xhsListResult:items=>({items}),withCollectionCaps:value=>value,XHS_ORIGIN:'https://www.xiaohongshu.com'});
 vm.runInContext(code+';this.read=xhsBoard;',context);
 return (limit,options={})=>context.read({boardId:'album'},{limit,...options});
}

test('专辑按游标越过30和200条，保留接口顺序与真实结束标记',async()=>{
 const cursors=[];
 const read=boardReader(async(summary,{params})=>{
  assert.equal(summary,'web专辑笔记列表');assert.equal(params.num,30);
  cursors.push(params.cursor);const start=Number(params.cursor)||0,end=Math.min(235,start+30);
  return {notes:Array.from({length:end-start},(_,i)=>({noteId:String(start+i)})),has_more:end<235,cursor:String(end)};
 });
 const result=await read(260);
 assert.equal(result.items.length,235);assert.equal(result.truncated,false);
 assert.deepEqual(Array.from(result.items,item=>item.noteId),Array.from({length:235},(_,i)=>String(i)));
 assert.deepEqual(cursors,['','30','60','90','120','150','180','210']);
});

test('专辑缺少后续游标不能报到底，后续读取失败保留已读内容',async()=>{
 const missing=await boardReader(async()=>({notes:[{noteId:'one'}],has_more:true}))(60);
 assert.equal(missing.items.length,1);assert.equal(missing.truncated,true);assert.ok(missing.warning);
 let calls=0;
 const partial=await boardReader(async()=>{if(calls++)throw Error('限流');return {notes:[{noteId:'one'}],has_more:true,cursor:'next'};})(60);
 assert.equal(partial.items.length,1);assert.equal(partial.truncated,true);assert.equal(partial.warning,'限流');
});

test('同次同步续页复用游标，不从第一页重复抓取',async()=>{
 const cursors=[],pagination={};
 const read=boardReader(async(_,{params})=>{cursors.push(params.cursor);const start=Number(params.cursor)||0,end=Math.min(95,start+30);return {notes:Array.from({length:end-start},(_,i)=>({noteId:String(start+i)})),has_more:end<95,cursor:String(end)};});
 await read(60,{pagination,includeAlbums:false});const result=await read(120,{pagination,includeAlbums:false});
 assert.deepEqual(cursors,['','30','60','90']);assert.equal(result.items.length,95);assert.equal(result.truncated,false);
});

test('恢复整理找到本批全部目标后首屏结束，不冒充完整专辑',async()=>{
 let reads=0;const read=boardReader(async()=>{reads++;return {notes:[{noteId:'one'},{noteId:'two'}],has_more:true,cursor:'next'};});
 const result=await read(6000,{includeAlbums:false,stopWhenIds:['one','two']});assert.equal(reads,1);assert.equal(result.items.length,2);assert.equal(result.truncated,true);
});

test('恢复整理缺少目标时继续分页，不能以首屏已命中部分当全部成功',async()=>{
 let reads=0;const read=boardReader(async()=>++reads===1?{notes:[{noteId:'one'}],has_more:true,cursor:'next'}:{notes:[{noteId:'two'}],has_more:false});
 const result=await read(6000,{includeAlbums:false,stopWhenIds:['one','two']});assert.equal(reads,2);assert.equal(result.items.length,2);assert.equal(result.truncated,false);
});

test('专辑页携带实际账号，跨页账号变化立即拒绝，不混合数据',async()=>{
 let calls=0;
 const read=boardReader(async(_,{params},options)=>{assert.equal(options.verifyAccount,true);return {accountId:++calls===1?'a':'b',data:{notes:[{noteId:'one'}],has_more:true,cursor:'next'}};});
 const pagination={};const first=await read(1,{verifyAccount:true,includeAlbums:false,pagination});assert.equal(first.accountId,'a');
 await assert.rejects(read(60,{verifyAccount:true,includeAlbums:false,pagination}),/账号发生变化/);
});

test('搜索透传请求窗口，SSR不足时继续浏览器读取并保留分页状态',async()=>{
 const code=source.match(/async function xhsSearch\([\s\S]*?\n\}/)[0];let requested=0;
 const context=vm.createContext({XHS_ORIGIN:'https://www.xiaohongshu.com',xhsPage:async()=>({state:{}}),parseXhsFeed:()=>({feeds:[{noteId:'first'}]}),xhsBrowserCapture:async options=>{requested=options.cardLimit;return {notes:Array.from({length:260},(_,i)=>({noteId:String(i)})),hasMore:true};},xhsListResult:items=>({items})});
 vm.runInContext(code+';this.read=xhsSearch;',context);
 const result=await context.read('test',{limit:260});
 assert.equal(requested,260);assert.equal(result.items.length,260);assert.equal(result.truncated,true);
});

test('搜索遇到 HTTPS 降级时用浏览器重试原 HTTPS 地址',async()=>{
 const code=source.match(/async function xhsSearch\([\s\S]*?\n\}/)[0];
 const context=vm.createContext({
  XHS_ORIGIN:'https://www.xiaohongshu.com',
  xhsPage:async()=>{throw Object.assign(Error('downgrade'),{code:'HTTPS_DOWNGRADE_REDIRECT'});},
  xhsBrowserCapture:async({url,httpsOnly})=>{
   assert.equal(new URL(url).protocol,'https:');
   assert.equal(httpsOnly,true);
   return {notes:[{noteId:'result'}],hasMore:false};
  },
  xhsListResult:items=>({items}),
 });
 vm.runInContext(code+';this.read=xhsSearch;',context);
 const result=await context.read('ThreeJS',{limit:1});
 assert.equal(result.items[0].noteId,'result');
});

test('搜索页首次未返回卡片时重新加载一次',async()=>{
 const code=source.match(/async function xhsSearch\([\s\S]*?\n\}/)[0];
 const attempts=[];
 const context=vm.createContext({
  XHS_ORIGIN:'https://www.xiaohongshu.com',xhsPage:async()=>({}),isXhsGuest:()=>false,
  xhsBrowserCapture:async({refresh})=>{
   attempts.push(refresh);
   return {notes:refresh?[{noteId:'result'}]:[],hasMore:false};
  },
  xhsListResult:items=>({items}),
 });
 vm.runInContext(code+';this.read=xhsSearch;',context);
 const result=await context.read('Three',{limit:96});
 assert.deepEqual(attempts,[false,true]);
 assert.equal(result.items[0].noteId,'result');
});
