import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';

test('个人专辑遇到后台短暂断连只重试一次，切走后不重试，失败保留原卡片',async()=>{
 const previous={fetch:globalThis.fetch,setTimeout:globalThis.setTimeout};globalThis.setTimeout=fn=>{fn();};
 try{const item={pid:'saved'},ps={url:'https://www.xiaohongshu.com/board/'+'a'.repeat(24),items:[item]};let calls=0;
  globalThis.fetch=async()=>{if(++calls===1)throw TypeError('Failed to fetch');return {ok:true,json:async()=>({items:[item],total:1})};};
  await readPersonalPage(ps);assert.equal(calls,2);assert.equal(ps.localError,'');assert.equal(ps.items[0],item);
  calls=0;globalThis.fetch=async()=>{calls++;throw TypeError('Failed to fetch');};await readPersonalPage(ps);assert.equal(calls,2);assert.match(ps.localError,/本地服务/);assert.equal(ps.items[0],item);assert.equal(ps.loadingMore,false);
  calls=0;await readPersonalPage(ps,{isCurrent:()=>false});assert.equal(calls,1);
  calls=0;globalThis.fetch=async()=>{calls++;return {ok:false,json:async()=>({error:'账号不匹配'})};};await readPersonalPage(ps);assert.equal(calls,1);assert.equal(ps.localError,'账号不匹配');
 }finally{Object.assign(globalThis,previous);}
});
import {isPersonalCollection,readPersonalPage,mountPersonalControls} from '../src/library/personal-content.js';

test('单次刷新自动启动或续读，运行时可暂停，连点只提交一次且失败保留卡片',async()=>{
 const original={document:globalThis.document,fetch:globalThis.fetch,setTimeout:globalThis.setTimeout};
 globalThis.setTimeout=()=>0;
 try{for(const [status,expected]of [['completed','start'],['paused','start'],['running','pause'],['failed','start']]){
  const {document}=parseHTML('<html><body><div id="toolbar"><button id="picture-site-refresh"></button></div></body></html>');globalThis.document=document;
  const item={pid:'kept'},ps={localIndex:true,url:'https://www.xiaohongshu.com/user/collect?tab=note',items:[item],sync:{job:{status}}};let release,calls=0,input;
  globalThis.fetch=async(url,options)=>{if(url==='/api/personal-content/sync'){calls++;input=JSON.parse(options.body);await new Promise(r=>release=r);return {ok:status!=='failed',json:async()=>status==='failed'?{error:'读取失败'}:{job:{status:'paused'}}};}return {ok:true,json:async()=>({localIndex:true,items:[item],sync:{job:{status:'paused'}}})};};
  mountPersonalControls(ps,{toolbar:document.querySelector('#toolbar'),render:()=>{}});
  const refresh=document.querySelector('#picture-site-refresh'),first=refresh.onclick(),duplicate=refresh.onclick();assert.equal(calls,1);assert.equal(input.action,expected);assert.equal(input.scope,'collect');assert.equal(input.mode,'incremental');release();await Promise.all([first,duplicate]);assert.equal(ps.items[0],item);assert.equal(ps.syncStarting,false);
 }}finally{Object.assign(globalThis,original);}
});
test('本地收藏请求按固定页查询，旧搜索响应不覆盖新结果',async()=>{
 const original=globalThis.fetch,pending=[];globalThis.fetch=(url,options)=>new Promise(resolve=>pending.push({url,options,resolve}));
 try{const ps={url:'https://www.xiaohongshu.com/user/collect?tab=note',localIndex:true};let renders=0;
  const first=readPersonalPage(ps,{query:'旧',render:()=>renders++});ps.loadSize=192;const second=readPersonalPage(ps,{query:'新',render:()=>renders++});
  assert.equal(new URL('http://localhost'+pending[0].url).searchParams.get('pageSize'),'48');assert.equal(new URL('http://localhost'+pending[1].url).searchParams.get('pageSize'),'192');
  pending[1].resolve({ok:true,json:async()=>({items:[{pid:'new'}],total:1,localIndex:true})});await second;
  pending[0].resolve({ok:true,json:async()=>({items:[{pid:'old'}],total:1})});await first;assert.equal(ps.items[0].pid,'new');assert.equal(ps.albumSearch,'新');assert.equal(ps.loadingMore,false);assert.ok(renders>=3);
 }finally{globalThis.fetch=original;}
});
test('刷新统一启动与继续入口，维护操作由右键菜单复用',()=>{
 const previous=globalThis.document;const {document}=parseHTML('<html><body><div id="picture-site-hint"><span class="psb-count"></span></div><div id="toolbar"><button id="picture-site-refresh"></button></div><div id="footer"></div></body></html>');globalThis.document=document;
 try{const ps={localIndex:true,mode:'images',total:130,offset:48,truncated:true,sync:{saved:130,job:{status:'paused',reason:'暂停'}}};mountPersonalControls(ps,{toolbar:document.querySelector('#toolbar'),footer:document.querySelector('#footer'),render:()=>{}});
  const direct=[...document.querySelectorAll('#toolbar > span > button')].map(n=>n.textContent);assert.deepEqual(direct,[]);assert.equal(document.querySelector('#picture-site-refresh').getAttribute('aria-label'),'刷新收藏');assert.ok(document.querySelector('#picture-site-hint > #picture-site-refresh'));assert.equal(document.querySelector('#toolbar #picture-site-refresh'),null);mountPersonalControls(ps,{toolbar:document.querySelector('#toolbar'),render:()=>{}});assert.equal(document.querySelectorAll('#picture-site-refresh').length,1);assert.equal(document.querySelector('summary').textContent,'设置');assert.match(document.querySelector('details').textContent,/完整校对.*每日自动刷新/);assert.match(document.querySelector('#footer').textContent,/第 2 页/);assert.equal(document.querySelectorAll('#footer button').length,2);assert.ok(document.querySelector('details .personal-sync-menu'));assert.equal(document.querySelector('.personal-sync-controls').style.display,'none');
  assert.equal(isPersonalCollection('xiaohongshu','https://www.xiaohongshu.com/user/likes'),false);
 }finally{globalThis.document=previous;}
});
