import test from 'node:test';
import assert from 'node:assert/strict';
import {createXhsClassifySchedule} from '../server/xhs-classify-schedule.mjs';
const note=id=>({pid:id,title:id});
function setup(){
 let disk={},clock=Date.parse('2026-11-22T00:00:00Z'),items=[note('old')],truncated=false,account='account',task=null,risk=false,runs=0,plans=0,reads=0;
 const options={now:()=>clock,load:()=>structuredClone(disk),save:state=>disk=structuredClone(state),traffic:()=>({paused:risk}),
  read:async()=>{reads++;return {accountId:account,items,albums:[{id:'tools',title:'工具'}],truncated};},
  plan:async input=>{plans++;assert.equal(input.useAI,false);assert.equal(input.useTags,false);return {items:input.notes.map(item=>({noteId:item.pid,albumId:item.pid==='uncertain'?'':'tools',level:item.pid==='uncertain'?'low':'high',checked:true}))};},
  jobs:{snapshot:()=>task,run:async({items})=>{runs++;return {status:'completed',added:items.length};}},
 };
 return {scheduler:createXhsClassifySchedule(options),restart:()=>createXhsClassifySchedule(options),set:input=>{if(input.clock!==undefined)clock=input.clock;if(input.items)items=input.items;if(input.truncated!==undefined)truncated=input.truncated;if(input.account)account=input.account;if(input.risk!==undefined)risk=input.risk;if('task'in input)task=input.task;},counts:()=>({runs,plans,reads})};
}

test('默认关闭，开启先建基线不移动旧收藏；每天到点仅处理新增高置信已有专辑',async()=>{
 const h=setup();await h.scheduler.tick();assert.equal(h.counts().reads,0);
 h.scheduler.configure({enabled:true,time:'09:00'});await h.scheduler.tick();assert.equal(h.counts().runs,0);assert.equal(h.scheduler.status().baseline,true);
 h.set({items:[note('new'),note('uncertain'),note('old')],clock:Date.parse('2026-11-23T00:59:00Z')});await h.scheduler.tick();assert.equal(h.counts().reads,1);
 h.set({clock:Date.parse('2026-11-23T01:00:00Z')});await h.scheduler.tick();assert.equal(h.counts().runs,1);assert.match(h.scheduler.status().message,/确认处理 1 条/);
 await h.scheduler.tick();assert.equal(h.counts().reads,2);
 const restarted=h.restart();await restarted.tick();assert.equal(h.counts().reads,2);
});

test('按小时间隔整理：建基线后不足间隔不跑，到间隔才处理新增',async()=>{
 const h=setup();
 h.scheduler.configure({enabled:true,time:'09:00',intervalHours:2});await h.scheduler.tick();
 assert.equal(h.counts().reads,1,'首次只建基线');assert.equal(h.scheduler.status().intervalHours,2);
 h.set({items:[note('new'),note('old')],clock:Date.parse('2026-11-22T01:00:00Z')});await h.scheduler.tick();
 assert.equal(h.counts().reads,1,'才过 1 小时，不到 2 小时');
 h.set({clock:Date.parse('2026-11-22T02:00:00Z')});await h.scheduler.tick();
 assert.equal(h.counts().runs,1);assert.match(h.scheduler.status().message,/确认处理 1 条/);
 h.set({clock:Date.parse('2026-11-22T03:00:00Z')});await h.scheduler.tick();
 assert.equal(h.counts().runs,1,'跑完再等一个间隔');
});

test('间隔只能是 1–24 的整数小时',()=>{
 const h=setup();
 assert.throws(()=>h.scheduler.configure({enabled:true,time:'09:00',intervalHours:25}),/1–24/);
 assert.throws(()=>h.scheduler.configure({enabled:true,time:'09:00',intervalHours:1.5}),/1–24/);
});

test('没有新旧边界或账号切换立即暂停，不能自动移动旧收藏',async()=>{
 const h=setup();h.scheduler.configure({enabled:true,time:'09:00'});await h.scheduler.tick();
 h.set({items:[note('unknown')],truncated:true});await h.scheduler.tick({checkNow:true});assert.equal(h.scheduler.status().paused,true);assert.equal(h.counts().runs,0);
 h.scheduler.configure({enabled:true,time:'09:00'});h.set({account:'other'});await h.scheduler.tick({checkNow:true});assert.match(h.scheduler.status().message,/账号已变化/);assert.equal(h.counts().runs,0);
});

test('账号风险和未结束手动任务不会被定时器自动恢复或覆盖',async()=>{
 const h=setup();h.scheduler.configure({enabled:true,time:'09:00'});
 h.set({task:{status:'paused'}});await h.scheduler.tick();assert.equal(h.counts().reads,0);
 h.set({task:null,risk:true});await h.scheduler.tick();assert.equal(h.scheduler.status().paused,true);assert.equal(h.counts().reads,0);
 h.set({risk:false});await h.scheduler.tick();assert.equal(h.counts().reads,0);
});

test('关闭后不执行，重新开启重新建基线；无效时间拒绝',async()=>{
 const h=setup();assert.throws(()=>h.scheduler.configure({enabled:true,time:'25:00'}),/有效/);
 h.scheduler.configure({enabled:true,time:'09:00'});await h.scheduler.tick();
 h.scheduler.configure({enabled:false,time:'09:00'});h.set({items:[note('between')]});await h.scheduler.tick({checkNow:true});assert.equal(h.counts().reads,1);
 h.scheduler.configure({enabled:true,time:'09:00'});await h.scheduler.tick();assert.equal(h.counts().runs,0);assert.equal(h.counts().reads,2);
});
