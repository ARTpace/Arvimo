import test from 'node:test';
import assert from 'node:assert/strict';
import {createXhsClassifyJobs} from '../server/xhs-classify-jobs.mjs';
import {isXhsRiskError,assertXhsTraffic,stopXhsTraffic,resumeXhsTraffic} from '../server/xhs-traffic.mjs';

const items=Array.from({length:12},(_,i)=>({noteId:`n${i}`,albumId:'target',checked:true}));

test('不同专辑不混在同一批，同专辑按原时间顺序写入且不扩大五条上限',async()=>{
 const calls=[],mixed=Array.from({length:16},(_,i)=>({noteId:`n${i}`,albumId:i%2?'b':'a',checked:true}));
 const h=harness(async({items})=>{assert.equal(new Set(items.map(item=>item.albumId)).size,1);assert.ok(items.length<=5);calls.push([...items].reverse());return {verifiedIds:items.map(item=>item.noteId),failed:[]};});
 const result=await h.jobs.run({items:mixed});assert.equal(result.added,16);assert.equal(calls.length,4);
 for(const album of ['a','b'])assert.deepEqual(calls.flat().filter(item=>item.albumId===album).map(item=>item.noteId),mixed.filter(item=>item.albumId===album).reverse().map(item=>item.noteId));
});
function harness(apply){
 let disk=null,resumes=0;const checkpoints=[];
 const options={apply,load:()=>disk&&structuredClone(disk),save:job=>{disk=structuredClone(job);checkpoints.push(disk.done.length);},resumeTraffic:()=>resumes++};
 return {jobs:createXhsClassifyJobs(options),restart:()=>createXhsClassifyJobs(options),checkpoints,resumes:()=>resumes};
}

test('暂停等当前5条完成，进度持久化，重启继续不重复成功条目',async()=>{
 let finish;const calls=[];
 const h=harness(async({items:batch})=>{calls.push(batch.map(item=>item.noteId));if(calls.length===1)await new Promise(resolve=>finish=resolve);return {verifiedIds:batch.map(item=>item.noteId),failed:[]};});
 const pending=h.jobs.run({items});
 assert.equal(calls[0].length,5);h.jobs.control('pause');finish();
 const first=await pending;assert.equal(first.status,'paused');assert.equal(first.added,5);assert.equal(first.remaining,7);
 const recovered=h.restart();const last=await recovered.run({jobId:first.jobId});
 assert.equal(last.status,'completed');assert.equal(last.added,12);assert.equal(h.resumes(),1);
 assert.equal(new Set(calls.flat()).size,12);assert.equal(calls.flat().length,12);assert.ok(h.checkpoints.includes(10));
});

test('风控或部分未核验时停止后续批次，保存已确认进度',async()=>{
 let calls=0;
 const h=harness(async({items:batch})=>{calls++;return {verifiedIds:batch.slice(0,2).map(item=>item.noteId),failed:[{why:'当前登录账号没有权限访问'}],halted:'当前登录账号没有权限访问'};});
 const result=await h.jobs.run({items});assert.equal(calls,1);assert.equal(result.status,'paused');assert.equal(result.added,2);assert.equal(result.remaining,10);assert.match(result.reason,/权限/);
});

test('恢复先查询未核验批次，目标已存在则不重复写，查询失败保持暂停',async()=>{
 let disk=null,writes=0,checks=0,deny=false;
 const jobs=createXhsClassifyJobs({load:()=>disk,save:value=>disk=structuredClone(value),resumeTraffic(){},
  apply:async()=>{writes++;return {verifiedIds:[],failed:[{why:'等待核验'}]};},
  verify:async batch=>{checks++;if(deny)throw Error('读取失败');return batch.map(item=>item.noteId);},
 });
 const first=await jobs.run({items:items.slice(0,2)});assert.equal(first.status,'paused');
 deny=true;const blocked=await jobs.run({jobId:first.jobId});assert.equal(blocked.status,'paused');assert.equal(writes,1);
 deny=false;const done=await jobs.run({jobId:first.jobId});assert.equal(done.status,'completed');assert.equal(done.added,2);assert.equal(writes,1);assert.equal(checks,2);
});

test('未完成任务禁止重复启动，结束只停止后续工作，已处理记录保留',async()=>{
 const h=harness(async()=>{throw Error('验证码');});
 await h.jobs.run({items});await assert.rejects(()=>h.jobs.run({items}),/未完成整理/);
 const ended=h.jobs.control('cancel');assert.equal(ended.status,'cancelled');assert.equal(ended.remaining,12);
});

test('账号风险拦截后请求必须人工恢复，普通网络错误不误判风控',()=>{
 try{
  assert.equal(isXhsRiskError({code:403,message:'失败'}),true);assert.equal(isXhsRiskError('网络断开'),false);
  assert.equal(isXhsRiskError('目标专辑未确认笔记 67e7403abcd401abcd4290000'),false);
  stopXhsTraffic('验证码');assert.throws(assertXhsTraffic,/已暂停/);resumeXhsTraffic();assert.doesNotThrow(assertXhsTraffic);
 }finally{resumeXhsTraffic();}
});
