import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {isPersonalCollection,readPersonalPage,mountPersonalControls} from '../src/library/personal-content.js';

test('单次刷新自动启动或续读，运行时可暂停，连点只提交一次且失败保留卡片',async()=>{
 const original={document:globalThis.document,fetch:globalThis.fetch,setTimeout:globalThis.setTimeout};
 globalThis.setTimeout=()=>0;
 try{for(const [status,expected]of [['completed','start'],['paused','resume'],['running','pause'],['failed','start']]){
  const {document}=parseHTML('<html><body><div id="toolbar"><button id="picture-site-refresh"></button></div></body></html>');globalThis.document=document;
  const item={pid:'kept'},ps={localIndex:true,url:'https://www.xiaohongshu.com/user/collect?tab=note',items:[item],sync:{job:{status}}};let release,calls=0,input;
  globalThis.fetch=async(url,options)=>{if(url==='/api/personal-content/sync'){calls++;input=JSON.parse(options.body);await new Promise(r=>release=r);return {ok:status!=='failed',json:async()=>status==='failed'?{error:'读取失败'}:{job:{status:'paused'}}};}return {ok:true,json:async()=>({localIndex:true,items:[item],sync:{job:{status:'paused'}}})};};
  mountPersonalControls(ps,{toolbar:document.querySelector('#toolbar'),render:()=>{}});
  const refresh=document.querySelector('#picture-site-refresh'),first=refresh.onclick(),duplicate=refresh.onclick();assert.equal(calls,1);assert.equal(input.action,expected);assert.equal(input.scope,'collect');if(status!=='paused')assert.equal(input.mode,'incremental');release();await Promise.all([first,duplicate]);assert.equal(ps.items[0],item);assert.equal(ps.syncStarting,false);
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
  const direct=[...document.querySelectorAll('#toolbar > span > button')].map(n=>n.textContent);assert.deepEqual(direct,[]);assert.equal(document.querySelector('#picture-site-refresh').getAttribute('aria-label'),'继续刷新');assert.ok(document.querySelector('#picture-site-hint > #picture-site-refresh'));assert.equal(document.querySelector('#toolbar #picture-site-refresh'),null);mountPersonalControls(ps,{toolbar:document.querySelector('#toolbar'),render:()=>{}});assert.equal(document.querySelectorAll('#picture-site-refresh').length,1);assert.equal(document.querySelector('summary').textContent,'设置');assert.match(document.querySelector('details').textContent,/完整校对.*每日自动刷新/);assert.match(document.querySelector('#footer').textContent,/第 2 页/);assert.equal(document.querySelectorAll('#footer button').length,2);assert.ok(document.querySelector('details .personal-sync-menu'));assert.equal(document.querySelector('.personal-sync-controls').style.display,'none');
  assert.equal(isPersonalCollection('xiaohongshu','https://www.xiaohongshu.com/user/likes'),false);
 }finally{globalThis.document=previous;}
});
