import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import {createPersonalContentDb} from '../server/personal-content-db.mjs';
import {createPersonalMedia} from '../server/personal-content-media.mjs';
import {createPersonalContentApi} from '../server/personal-content-api.mjs';
const url='https://www.xiaohongshu.com/user/collect?tab=note';
const note=i=>({pid:String(i),title:'标题 '+i,noteType:i===1?'video':'normal',url:'https://sns-img-qc.xhscdn.com/'+i+'.png',thumb:'https://sns-img-qc.xhscdn.com/'+i+'.png'});

test('低频校对复用定时检查，分批后继续；手动暂停后不自动继续',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'personal-background-'));let reads=0;
 const api=createPersonalContentApi({file:path.join(dir,'index.sqlite'),identify:async()=>'a',readCollect:async({limit})=>{reads++;return {accountId:'a',items:Array.from({length:limit},(_,i)=>note(i)),truncated:true};},readAlbums:async()=>({userId:'a',boards:[],complete:true})});
 try{const c=await api.context({headers:{}},{verify:true});c.store.saveJob(c.account.id,'settings',{reconcileAfter:1});await api.tick();await c.service.wait(c.owner);
  let job=c.service.status(c.owner).job;assert.equal(job.background,true);assert.equal(job.backgroundWaiting,true);assert.equal(reads,2);
  c.store.saveJob(c.account.id,'sync',{...job,continueAt:1});await api.tick();await c.service.wait(c.owner);assert.equal(reads,4);
  c.service.pause(c.owner);const count=reads;await api.tick();assert.equal(reads,count);assert.equal(c.service.status(c.owner).job.backgroundWaiting,false);
 }finally{await api.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('缩略图最多三张并行，一张慢图不阻塞全部封面',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'personal-media-workers-')),store=createPersonalContentDb({Database,file:':memory:'});
 const a=store.bind('u','a');store.savePage(a.id,'collect',{items:[0,1,2,3].map(note)});
 const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#fff'}}).png().toBuffer();
 let running=0,max=0,started=0,release,ready;const gate=new Promise(r=>release=r),three=new Promise(r=>ready=r);
 const media=createPersonalMedia({dir:directory,fetchImage:async()=>{running++;max=Math.max(max,running);if(++started===3)ready();await gate;running--;return {status:200,headers:{'content-type':'image/png'},stream:Readable.from([bytes])};}});
 try{const requests=[0,1,2,3].map(id=>media.image(store,a.id,String(id)));await three;assert.equal(started,3);release();const results=await Promise.all(requests);assert.equal(max,3);assert.equal(results.length,4);const before=started;await media.image(store,a.id,'0');assert.equal(started,before);}finally{release();await media.close();store.close();fs.rmSync(directory,{recursive:true,force:true});}
});

test('签名轮换及重启复用磁盘封面，真实来源变化先显示旧图而不等待网络',{timeout:5000},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'personal-media-stable-')),store=createPersonalContentDb({Database,file:':memory:'}),a=store.bind('u','a');
 const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#fff'}}).png().toBuffer();let calls=0,release,started;
 const gate=new Promise(r=>release=r),network=new Promise(r=>started=r);const options={dir,fetchImage:async()=>{if(++calls===2){started();await gate;}return {status:200,headers:{'content-type':'image/png'},stream:Readable.from([bytes])};}};
 let media=createPersonalMedia(options);
 try{store.savePage(a.id,'collect',{items:[{...note(1),thumb:note(1).thumb+'?sign=first&t=100'}]});const original=await media.image(store,a.id,'1');assert.equal(calls,1);
  store.savePage(a.id,'collect',{items:[{...note(1),thumb:note(1).thumb+'?sign=second&t=200'}]});assert.deepEqual(await media.image(store,a.id,'1'),original);assert.equal(calls,1);
  await media.close();media=createPersonalMedia(options);assert.deepEqual(await media.image(store,a.id,'1'),original);assert.equal(calls,1);
  store.savePage(a.id,'collect',{items:[{...note(1),thumb:'https://sns-img-qc.xhscdn.com/different.png'}]});const fallback=await media.image(store,a.id,'1');assert.deepEqual(fallback,original);await network;assert.equal(calls,2);
  await media.clear(store,a.id);release();await media.close();assert.equal(store.db.prepare('SELECT count(*) AS n FROM personal_media').get().n,0);
 }finally{release();await media.close();store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('HTTP收藏同步与查询隔离、导出、媒体落盘、清理不删除索引',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'personal-api-'));let reads=0,images=0,unavailable=false;
 const image=await sharp({create:{width:10,height:10,channels:3,background:'#fff'}}).png().toBuffer();
 const api=createPersonalContentApi({file:path.join(dir,'index.sqlite'),auth:{requestOwner:req=>req.headers['x-owner']||'u'},identify:async()=>'account',readCollect:async({limit})=>{reads++;return {items:Array.from({length:Math.min(130,limit)},(_,i)=>note(i)),truncated:limit<130};},readAlbums:async()=>({userId:'account',boards:[]}),fetchImage:async()=>{images++;if(unavailable)throw Error('签名已过期');return {status:200,headers:{'content-type':'image/png'},stream:Readable.from([image])};}});
 const server=http.createServer(async(req,res)=>{try{const body=async()=>{let data='';for await(const chunk of req)data+=chunk;return JSON.parse(data||'{}');};if(!await api.handle(req,res,new URL(req.url,'http://localhost'),body)){res.writeHead(404);res.end();}}catch(error){res.writeHead(500);res.end(error.message);}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const request=(route,body,owner='u')=>fetch(base+route,{method:body?'POST':'GET',headers:{'X-SFX-Local':'1','X-Owner':owner,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 try{
  const initial=await api.query({headers:{}},url);assert.equal(initial.items.length,0);assert.equal(reads,0);
  const start=await request('/api/personal-content/sync',{scope:'collect'});assert.equal(start.status,202);const c=await api.context({headers:{}});await c.service.wait('u');
  const page=await api.query({headers:{}},url,{offset:120,limit:60});assert.equal(page.items.length,10);assert.equal(page.total,130);assert.equal(page.items[0].localThumb.startsWith('/api/personal-content/media?'),true);assert.equal(page.items[0].thumb.startsWith('https://'),true);
  const calls=reads;await api.query({headers:{}},url,{query:'标题 129'});assert.equal(reads,calls);assert.equal((await api.query({headers:{'x-owner':'other'}},url)).items.length,0);
  const media1=await request('/api/personal-content/media?note=1');assert.equal(media1.status,200);assert.equal(media1.headers.get('content-type'),'image/webp');await media1.arrayBuffer();await(await request('/api/personal-content/media?note=1')).arrayBuffer();assert.equal(images,1);
  assert.equal(media1.headers.get('cache-control'),'private, no-cache');
  const unchanged=await fetch(base+'/api/personal-content/media?note=1',{headers:{'X-SFX-Local':'1','X-Owner':'u','If-None-Match':media1.headers.get('etag')}});assert.equal(unchanged.status,304);assert.equal((await unchanged.arrayBuffer()).byteLength,0);
  unavailable=true;c.store.savePage(c.account.id,'collect',{items:[{...note(1),thumb:note(1).thumb+'?expired'}]});const fallback=await request('/api/personal-content/media?note=1');assert.equal(fallback.status,200);await fallback.arrayBuffer();
  assert.equal((await request('/api/personal-content/media?note=1',null,'other')).status,400);
  await request('/api/personal-content/media/clear',{});assert.equal((await api.query({headers:{}},url)).total,130);
  const exported=await(await request('/api/personal-content/export')).text();assert.equal(exported.trim().split('\n').length,131);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));await api.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('账号变化拒绝执行当前索引的写操作',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'personal-account-'));let account='a';const api=createPersonalContentApi({file:path.join(dir,'index.sqlite'),identify:async()=>account});
 try{const c=await api.context({});await c.service.confirm('internal');account='b';await assert.rejects(api.context({},{verify:true}),/账号已切换/);assert.equal(c.store.active('internal').remote,'a');}finally{await api.close();fs.rmSync(dir,{recursive:true,force:true});}
});
