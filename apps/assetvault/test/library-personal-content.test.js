import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createPersonalContentDb,personalScope} from '../server/personal-content-db.mjs';
import {createPersonalContentSync} from '../server/personal-content-sync.mjs';
const note=i=>({pid:String(i),title:`笔记 ${i}`,author:'作者',tags:['图标'],url:'https://example.com/'+i});
const store=()=>createPersonalContentDb({Database,file:':memory:'});

test('单条确认取消收藏后首批即移除，未确认的收藏继续保留',async()=>{
 const d=store(),a=d.bind('u','a');
 const old=Array.from({length:12},(_,i)=>note(i));
 d.savePage(a.id,'collect',{items:old,checkpoint:{complete:true}});
 const s=createPersonalContentSync({store:d,identify:async()=>'a',
  read:async()=>({items:old.slice(1,11),platformTotal:11}),
  verifyRemoval:async(item,account)=>account==='a'&&item.pid==='0',
 });
 try{
  await s.start('u',{scope:'collect',mode:'incremental'});await s.wait('u');
  assert.equal(s.status('u').job.timings.pages,1);
  assert.equal(s.status('u').saved,11);
  assert.ok(d.list(a,'collect').items.some(item=>item.pid==='11'));
  assert.ok(!d.list(a,'collect').items.some(item=>item.pid==='0'));
 }finally{d.close();}
});

test('手动刷新让后台校对交出读取权，并从列表开头保存新增',async()=>{
 const d=store(),a=d.bind('u','a'),calls=[];
 const old=Array.from({length:10},(_,i)=>note(i));
 d.savePage(a.id,'collect',{items:old,checkpoint:{complete:false}});
 let release;
 const firstPage=new Promise(resolve=>{release=resolve;});
 const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({mode,scope,offset})=>{
  calls.push([mode,scope,offset]);
  if(mode==='full')return firstPage;
  return {items:[note(20),...old.slice(0,9)],platformTotal:11};
 }});
 try{
  await s.start('u',{scope:'collect',mode:'full',background:true});
  const refresh=s.start('u',{scope:'collect',mode:'incremental'});
  release({items:old});
  await refresh;await s.wait('u');
  assert.deepEqual(calls,[['full','collect',0],['incremental','collect',0]]);
  assert.equal(s.status('u').job.status,'completed');
  assert.equal(d.list(a,'collect').items[0].pid,'20');
 }finally{await s.close();d.close();}
});

test('两个新增遇到连续五个已知收藏后单批结束，不扫描专辑，不移除旧收藏',async()=>{
 let time=200000000;const d=createPersonalContentDb({Database,file:':memory:',now:()=>time}),a=d.bind('u','a');
 d.savePage(a.id,'collect',{items:Array.from({length:20},(_,i)=>note(i)),checkpoint:{complete:true,lastReconciledAt:1}});
 let calls=0;const s=createPersonalContentSync({store:d,now:()=>time,identify:async()=>'a',read:async({scope,limit})=>{calls++;assert.equal(scope,'collect');assert.equal(limit,10);return {items:[note(100),note(101),...Array.from({length:8},(_,i)=>note(i))],complete:false};}});
 try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(calls,1);assert.equal(s.status('u').job.status,'completed');assert.equal(d.list(a,'collect').total,22);assert.equal(d.state(a.id,'collect').lastReconciledAt,1);assert.ok(d.job(a.id,'settings').reconcileAfter>time);}finally{d.close();}
});

test('后台完整校对六页让出并保留进度，手动暂停撤销自动继续',async()=>{
 const d=store();let calls=0;const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({offset,limit})=>{calls++;return {items:Array.from({length:limit},(_,i)=>note(offset+i)),complete:false};}});
 try{await s.start('u',{scope:'collect',mode:'full',background:true});await s.wait('u');let j=s.status('u').job;assert.equal(calls,6);assert.equal(j.status,'paused');assert.equal(j.backgroundWaiting,true);assert.equal(j.offset,310);assert.ok(j.continueAt>0);
  s.pause('u');assert.equal(s.status('u').job.backgroundWaiting,false);
  await s.start('u',{scope:'collect',mode:'full',resume:true,background:true});await s.wait('u');j=s.status('u').job;assert.equal(calls,12);assert.equal(j.offset,670);
 }finally{await s.close();d.close();}
});

test('平台数量减少自动转为收藏核验，读完前不删除，完成同步专辑计数',async()=>{
 const d=store(),a=d.bind('u','a');d.savePage(a.id,'collect',{items:Array.from({length:12},(_,i)=>note(i)),generation:1,checkpoint:{complete:true}});
 d.putAlbums(a.id,[{id:'b',title:'专辑'}]);d.savePage(a.id,'album:b',{items:[note(11)],generation:1});
 d.saveJob(a.id,'settings',{paused:true,error:'小红书网页尚未确认登录状态，请检查登录窗口；不会自动清除本地收藏'});
 let calls=0;const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({scope,offset,limit})=>{calls++;assert.equal(scope,'collect');if(!offset){assert.equal(limit,10);return {items:Array.from({length:10},(_,i)=>note(i)),platformTotal:11,complete:false};}assert.equal(limit,180);assert.equal(d.list(a,'collect').total,12);return {items:[note(10)],platformTotal:11,complete:true};}});
 try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(calls,2);assert.equal(s.status('u').job.mode,'full');assert.equal(d.list(a,'collect').total,11);assert.equal(d.list(a,'album:b').total,0);assert.equal(d.list(a,'albums').albums[0].localCount,0);assert.equal(d.job(a.id,'settings').paused,false);assert.equal(d.db.prepare('SELECT count(*) AS n FROM personal_notes').get().n,12);}finally{d.close();}
});

test('手动读取成功不解除验证码、权限和频率暂停',async()=>{
 for(const error of ['[403] 当前账号没有权限','请完成验证码','请求过于频繁']){
  const d=store(),a=d.bind('u','a');d.saveJob(a.id,'settings',{paused:true,error});
  const s=createPersonalContentSync({store:d,identify:async()=>'a',readVerifiesAccount:true,read:async()=>({accountId:'a',items:[note(1)],complete:true})});
  try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(d.job(a.id,'settings').paused,true);assert.equal(d.job(a.id,'settings').error,error);}finally{d.close();}
 }
});

test('小专辑刷新只读目标，切换范围不恢复旧全库任务',async()=>{
 const d=store(),calls=[],album='a'.repeat(24),s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({scope})=>{calls.push(scope);return {items:[note(1)],boards:[{id:album,title:'专辑'}],complete:scope!=='collect'};},maxPages:1});
 try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(s.status('u').job.status,'paused');calls.length=0;await s.start('u',{scope:'album:'+album,resume:true});await s.wait('u');assert.deepEqual(calls,['album:'+album]);assert.equal(s.status('u').job.status,'completed');calls.length=0;await s.start('u',{scope:'albums'});await s.wait('u');assert.deepEqual(calls,['albums']);}finally{d.close();}
});
test('收藏范围不包含点赞、历史、推荐或其他站点',()=>{
 for(const url of ['https://www.xiaohongshu.com/explore','https://www.xiaohongshu.com/user/likes','https://www.xiaohongshu.com/user/history','https://evil.example/user/collect'])assert.equal(personalScope(url),null);
 assert.equal(personalScope('https://www.xiaohongshu.com/user/collect?tab=note'),'collect');
});

test('手动完整刷新同步远端取消收藏和跨专辑移动，一轮生效且保留笔记',async()=>{
 const d=store(),calls=[],from='a'.repeat(24),to='b'.repeat(24),a=d.bind('u','a');
 d.savePage(a.id,'collect',{items:[note(1),note(2)],generation:1,checkpoint:{complete:true}});
 d.putAlbums(a.id,[{id:from,title:'原专辑'},{id:to,title:'目标专辑'}]);
 d.savePage(a.id,'album:'+from,{items:[note(1),note(2)],generation:1});
 const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({scope})=>{
  calls.push(scope);return {items:scope==='collect'||scope==='album:'+to?[note(1)]:[],boards:[{id:from,title:'原专辑'},{id:to,title:'目标专辑'}],complete:true};
 }});
 try{await s.start('u',{scope:'collect',mode:'full'});await s.wait('u');
  assert.deepEqual(calls,['collect','albums','album:'+from,'album:'+to]);
  assert.equal(d.list(a,'collect').total,1);assert.equal(d.list(a,'album:'+from).total,0);
  assert.equal(d.list(a,'album:'+to).items[0].pid,'1');assert.equal(d.list(a,'collect').items[0].albumName,'目标专辑');
  assert.equal(d.db.prepare('SELECT count(*) AS n FROM personal_notes').get().n,2);
 }finally{d.close();}
});

test('未读完、警告或列表漂移不清除专辑旧关系，完整专辑单次校对移除',async()=>{
 for(const result of [{complete:false,warning:'频率限制'},{complete:true,warning:'有条目未解析'},{complete:true,shifted:true},{complete:true}]){
  const d=store(),a=d.bind('u','a'),album='a'.repeat(24);d.savePage(a.id,'album:'+album,{items:[note(1)],generation:1});
  const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async()=>({items:[],...result})});
  try{await s.start('u',{scope:'album:'+album});await s.wait('u');assert.equal(d.list(a,'album:'+album).total,result.complete&&!result.warning&&!result.shifted?0:1);}finally{d.close();}
 }
});

test('已绑定账号的专辑同步由读取确认身份，省去重复校验但拒绝账号变化',async()=>{
 for(const accountId of ['a','other','']){
  const d=store(),a=d.bind('u','a'),album='a'.repeat(24);let identities=0;
  const s=createPersonalContentSync({store:d,identify:async()=>{identities++;return 'other';},readVerifiesAccount:true,read:async()=>({accountId,items:[note(1)],complete:true})});
  try{await s.start('u',{scope:'album:'+album});await s.wait('u');assert.equal(identities,accountId?0:1);assert.equal(d.list(a,'album:'+album).total,accountId==='a'?1:0);assert.equal(s.status('u').job.status,accountId==='a'?'completed':'paused');}finally{d.close();}
 }
});

test('全部收藏先保存十条首屏，后续校对等待时新增已可查询',async()=>{
 const d=store(),a=d.bind('u','a');d.savePage(a.id,'collect',{items:[note(1),note(2)],checkpoint:{complete:true}});
 let release,entered;const gate=new Promise(r=>release=r),next=new Promise(r=>entered=r);const requests=[];
 const s=createPersonalContentSync({store:d,readVerifiesAccount:true,identify:async()=>{throw Error('不应重复校验');},read:async({scope,offset,limit})=>{
  requests.push({scope,offset,limit});if(scope==='collect'&&!offset)return {items:[note(3),note(4),note(1),note(2)],accountId:'a',complete:false};
  entered();await gate;return {items:[],boards:[],accountId:'a',complete:true};
 }});
 try{await s.start('u',{scope:'collect',mode:'full'});await next;assert.equal(requests[0].limit,10);assert.deepEqual(d.list(a,'collect').items.slice(0,2).map(n=>n.pid),['3','4']);assert.equal(s.status('u').job.phase,'reconciling');assert.equal(s.status('u').job.status,'running');release();await s.wait('u');}finally{release();await s.close();d.close();}
});
test('万条分页、数据库搜索、重启保留及账号隔离',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'personal-index-')),file=path.join(dir,'index.sqlite');let d=createPersonalContentDb({Database,file});
 try{const a=d.bind('u1','a');for(let i=0;i<10000;i+=100)d.savePage(a.id,'collect',{items:Array.from({length:100},(_,j)=>note(i+j)),offset:i});
  assert.equal(d.list(a,'collect',{offset:9990,limit:60}).items.length,10);assert.equal(d.list(a,'collect',{query:'笔记 9999'}).total,1);
  assert.equal(d.list(d.bind('u2','a'),'collect').total,0);assert.throws(()=>d.assertAccount('u2',a.id));d.close();d=createPersonalContentDb({Database,file});assert.equal(d.list(d.active('u1'),'collect').total,10000);
 }finally{d.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('同页落盘失败不推进检查点，旧响应不覆盖取消收藏，完整校对缺失两轮才移除',()=>{
 const d=store();try{const a=d.bind('u','a');d.savePage(a.id,'collect',{items:[note(1),note(2)],generation:1});const mark=d.watermark(a.id);
  d.mutate(a.id,{noteIds:['1'],collected:false});d.savePage(a.id,'collect',{items:[note(1)],generation:2,watermark:mark});assert.equal(d.list(a,'collect').items.some(n=>n.pid==='1'),false);
  d.savePage(a.id,'collect',{items:[],generation:3,complete:true,watermark:mark});assert.equal(d.list(a,'collect').total,1);d.savePage(a.id,'collect',{items:[],generation:4,complete:true,watermark:mark});assert.equal(d.list(a,'collect').total,0);
  const cyclic=note(3);cyclic.tags=[cyclic];assert.throws(()=>d.savePage(a.id,'collect',{items:[note(4),cyclic],checkpoint:{offset:2}}));assert.equal(d.state(a.id,'collect').offset,undefined);assert.equal(d.db.prepare('SELECT count(*) AS n FROM personal_notes WHERE id=?').get('4').n,0);
 }finally{d.close();}
});
test('来源不明快照拒绝迁移、临时内容不入库、240条快照不能标完整',()=>{
 const d=store();try{const a=d.bind('u','a'),snapshot={platform:'xiaohongshu',url:'https://www.xiaohongshu.com/user/collect?tab=note',items:[note(1)]};assert.equal(d.importSnapshot(a,snapshot,'old'),false);
  assert.equal(d.importSnapshot(a,{...snapshot,accountId:'a',url:'https://www.xiaohongshu.com/user/likes'},'likes'),false);
  assert.equal(d.importSnapshot(a,{...snapshot,accountId:'a'},'old'),true);assert.equal(d.state(a.id,'collect').complete,false);assert.equal(d.importSnapshot(a,{...snapshot,accountId:'a'},'old'),false);
 }finally{d.close();}
});
test('平台迟到的完整校对不移除刚收藏及移动的笔记，保护期后仍可校对',()=>{
 let time=200000;const d=createPersonalContentDb({Database,file:':memory:',now:()=>time});
 try{const a=d.bind('u','a');d.mutate(a.id,{note:note(1),noteIds:['1'],collected:true});
  d.mutate(a.id,{album:{id:'b',title:'专辑'}});const before=d.watermark(a.id);d.mutate(a.id,{noteIds:['1'],targetAlbum:'b'});assert.ok(d.watermark(a.id)>before);
  for(const generation of [1,2])for(const scope of ['collect','album:b'])d.savePage(a.id,scope,{items:[],generation,complete:true});
  assert.equal(d.list(a,'album:b').total,1);time+=120001;
  for(const generation of [3,4])d.savePage(a.id,'collect',{items:[],generation,complete:true});assert.equal(d.list(a,'collect').total,0);
 }finally{d.close();}
});

test('删除专辑后短期旧清单不能复活它',()=>{
 let time=200000;const d=createPersonalContentDb({Database,file:':memory:',now:()=>time});
 try{const a=d.bind('u','a');d.putAlbums(a.id,[{id:'b',title:'专辑'}]);d.mutate(a.id,{removeAlbum:'b'});d.putAlbums(a.id,[{id:'b',title:'旧清单'}]);assert.equal(d.list(a,'albums').albums.length,0);time+=120001;d.putAlbums(a.id,[{id:'b',title:'重新创建'}]);assert.equal(d.list(a,'albums').albums.length,1);}finally{d.close();}
});

test('未同步的专辑显示未读完，不误标空专辑',()=>{
 const d=store();try{const a=d.bind('u','a');d.putAlbums(a.id,[{id:'b',title:'专辑',count:20}]);const board=d.list(a,'albums').albums[0];assert.match(board.countLabel,/未读完/);assert.equal(board.localCount,0);assert.equal(board.platformTotal,20);}finally{d.close();}
});

test('短页有进度继续读取，空页仍暂停且不声称完整',async()=>{
 const d=store();let calls=0;const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({offset})=>{calls++;return {items:offset<3?[note(offset)]:[],nextOffset:offset+(offset<3?1:0),warning:'暂未返回后续',canContinue:true};}});
 try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(calls,4);assert.equal(s.status('u').saved,3);assert.equal(s.status('u').job.status,'paused');assert.equal(d.state(d.active('u').id,'collect').complete,false);}finally{d.close();}
});

test('分页已验证账号时不重复导航，缺少身份及账号变化仍校验',async()=>{
 const d=store();let identities=0;const s=createPersonalContentSync({store:d,identify:async()=>{identities++;return 'a';},readVerifiesAccount:true,pageSize:1,read:async({offset})=>({accountId:offset===2?'other':'a',items:[note(offset)],complete:false})});
 try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(identities,1);assert.equal(s.status('u').saved,2);assert.match(s.status('u').job.reason,/账号不匹配/);}finally{d.close();}
 const missing=store();let confirmations=0;const guarded=createPersonalContentSync({store:missing,readVerifiesAccount:true,identify:async()=>++confirmations===1?'a':'other',read:async()=>({items:[note(1)],complete:true})});
 try{await guarded.start('u',{scope:'collect'});await guarded.wait('u');assert.equal(confirmations,2);assert.equal(guarded.status('u').saved,0);assert.match(guarded.status('u').job.reason,/账号已切换/);}finally{missing.close();}
});

test('移动局部更新、新专辑立即可查、取消收藏保留笔记与其他账号',()=>{
 const d=store();try{const a=d.bind('u','a');d.savePage(a.id,'collect',{items:[note(1)]});d.mutate(a.id,{album:{id:'b',title:'专辑'}});d.mutate(a.id,{noteIds:['1'],targetAlbum:'b'});assert.equal(d.list(a,'album:b').items[0].albumName,'专辑');d.mutate(a.id,{noteIds:['1'],collected:false});assert.equal(d.list(a,'album:b').total,0);assert.equal(d.db.prepare('SELECT count(*) AS n FROM personal_notes').get().n,1);
 }finally{d.close();}
});
test('分段同步预算暂停、继续、真实末尾完整；本地查询不调用平台',async()=>{
 const d=store();let calls=0;const s=createPersonalContentSync({store:d,identify:async()=>'a',maxPages:2,pageSize:30,read:async({offset,limit})=>{calls++;return {items:Array.from({length:Math.min(limit,100-offset)},(_,i)=>note(offset+i)),complete:offset+limit>=100};}});
 try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(s.status('u').job.status,'paused');assert.equal(s.status('u').saved,40);const count=calls;s.list('u','https://www.xiaohongshu.com/user/collect?tab=note');assert.equal(calls,count);
  await s.start('u',{resume:true});await s.wait('u');assert.equal(s.status('u').saved,100);assert.equal(s.status('u').job.status,'completed');assert.equal(d.state(d.active('u').id,'collect').complete,true);
 }finally{d.close();}
});
test('短空页不是末尾、账号变化暂停不写入其他账号、暂停在页边界保存',async()=>{
 const d=store();let who='a',release;const gate=new Promise(r=>release=r);const s=createPersonalContentSync({store:d,identify:async()=>who,read:async()=>{await gate;return {items:[note(1)],complete:false};}});
 try{await s.start('u',{scope:'collect'});s.pause('u');release();await s.wait('u');assert.equal(s.status('u').saved,1);assert.equal(s.status('u').job.status,'paused');who='b';await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(d.active('u').remote,'b');
 }finally{d.close();}
});
test('一致性备份可恢复；旧快照不能复活已取消收藏或降低完整度',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'personal-backup-')),file=path.join(directory,'backup.sqlite'),d=store();
 try{const a=d.bind('u','a');d.savePage(a.id,'collect',{items:[note(1)],checkpoint:{status:'complete',complete:true}});d.mutate(a.id,{noteIds:['1'],collected:false});
  d.importSnapshot(a,{platform:'xiaohongshu',accountId:'a',url:'https://www.xiaohongshu.com/user/collect?tab=note',items:[note(1)]},'old');assert.equal(d.list(a,'collect').total,0);assert.equal(d.state(a.id,'collect').complete,true);
  await d.backup(file);const restored=createPersonalContentDb({Database,file});try{assert.equal(restored.active('u').remote,'a');assert.equal(restored.list(restored.active('u'),'collect').total,0);}finally{restored.close();}
  const before=a.id;d.clear('u',a.id);assert.notEqual(d.bind('u','a').id,before);
 }finally{d.close();fs.rmSync(directory,{recursive:true,force:true});}
});
test('同步中断后继续保留检查点；风险立即停批；增量不抹掉已确认完整度',async()=>{
 const d=store();let risk=false,calls=0;const s=createPersonalContentSync({store:d,identify:async()=>'a',traffic:()=>({paused:risk,reason:'验证码'}),pageSize:20,read:async({offset})=>{calls++;if(offset===20)risk=true;return {items:Array.from({length:20},(_,i)=>note(offset+i)),complete:false};}});
 try{await s.start('u',{scope:'collect'});await s.wait('u');assert.equal(s.status('u').saved,40);assert.equal(s.status('u').job.status,'paused');assert.match(s.status('u').job.reason,/验证码/);assert.equal(calls,2);await assert.rejects(s.start('u',{resume:true}),/验证码/);
 }finally{d.close();}
});
test('新增增量按多个重叠锚点结束，旧顺序和原有完整度保留',async()=>{
 const d=store(),a=d.bind('u','a');d.savePage(a.id,'collect',{items:Array.from({length:100},(_,i)=>note(i)),checkpoint:{status:'complete',complete:true},generation:1});let calls=0;
 const s=createPersonalContentSync({store:d,identify:async()=>'a',pageSize:20,read:async()=>{calls++;return {items:[note(100),note(101),...Array.from({length:18},(_,i)=>note(i))],complete:false};}});
 try{await s.start('u',{scope:'collect'});await s.wait('u');const page=d.list(a,'collect');assert.equal(calls,1);assert.equal(page.total,102);assert.deepEqual(page.items.slice(0,4).map(n=>n.pid),['100','101','0','1']);assert.equal(d.state(a.id,'collect').complete,true);}finally{d.close();}
});

test('完整校对续页锚点失效后回到首页，保留原有收藏',async()=>{
 const d=store(),a=d.bind('u','a');
 d.savePage(a.id,'collect',{items:[note(99)],generation:1});
 d.saveJob(a.id,'sync',{status:'paused',mode:'full',requestedScope:'collect',scopes:['collect'],index:0,offset:10,anchors:['old'],generation:2,watermark:0});
 const offsets=[];
 const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({offset,refresh})=>{
  offsets.push(offset);
  if(offset)throw Object.assign(Error('续页锚点已失效'),{code:'PERSONAL_ANCHOR_EXPIRED'});
  assert.equal(refresh,true);
  return {items:[note(100)],complete:true};
 }});
 try{
  await s.start('u',{scope:'collect',mode:'full',resume:true});await s.wait('u');
  assert.deepEqual(offsets,[10,0]);
  assert.equal(s.status('u').job.status,'completed');
  assert.equal(s.status('u').saved,2);
 }finally{d.close();}
});

test('继续增量刷新从列表开头读取，数量有缺口时越过旧卡片继续查找',async()=>{
 const d=store(),a=d.bind('u','a');
 const old=Array.from({length:10},(_,i)=>note(i));
 d.savePage(a.id,'collect',{items:old,checkpoint:{status:'complete',complete:true},generation:1});
 d.saveJob(a.id,'sync',{status:'paused',mode:'incremental',requestedScope:'collect',scopes:['collect'],index:0,offset:9});
 const offsets=[];
 const s=createPersonalContentSync({store:d,identify:async()=>'a',read:async({offset})=>{
  offsets.push(offset);
  return offset===0?{items:old,platformTotal:11}:{items:[note(10)],platformTotal:11,complete:true};
 }});
 try{
  await s.start('u',{scope:'collect',resume:true});await s.wait('u');
  assert.deepEqual(offsets,[0,10]);
  assert.equal(s.status('u').saved,11);
  assert.equal(d.list(a,'collect').items[0].pid,'10');
 }finally{d.close();}
});
