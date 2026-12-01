import {planWrites} from './xhs-classify.mjs';

/** 一次只运行一个任务；每批成功即落盘，暂停只在批次边界生效。 */
export function createXhsClassifyJobs({apply,load,save,verify,resumeTraffic=()=>{}}){
 let job=null,running=false;
 function current(){
  if(!job){job=load();if(job&&['running','pausing'].includes(job.status)){job.status='paused';job.reason='上次任务中断，已保留确认成功的记录。继续前请确认账号状态。';save(job);}}
  return job;
 }
 const snapshot=()=>{const value=current();return value?{jobId:value.id,planId:value.id,status:value.status,added:value.done.length,remaining:value.queue.length-value.done.length,reason:value.reason||'',created:value.created,failed:value.failed,verifiedItems:value.queue.filter(item=>value.done.includes(item.noteId))}:null;};
 function control(action){
  if(action==='resume'){resumeTraffic();return snapshot();}
  const value=current();if(!value)return null;
  if(action==='cancel'){value.status='cancelled';value.reason='已结束任务，已完成的整理保留。';}
  else if(action==='pause'){value.status=running?'pausing':'paused';value.reason='已请求暂停，当前批次完成后停止。';}
  else throw Error('不支持的任务操作');
  save(value);return snapshot();
 }
 async function run({items=[],jobId=''}={},onProgress=()=>{}){
  if(running)throw Error('已有整理任务正在运行，请先暂停');
  current();
  if(jobId){
   if(!job||job.id!==jobId)throw Error('找不到待继续的整理任务');
   if(!['paused','pausing'].includes(job.status))throw Error('此任务当前不能继续');
   resumeTraffic();
  }else{
   if(job&&['paused','pausing','running'].includes(job.status))throw Error('已有未完成整理，请先继续或结束该任务');
   const picked=items.filter(item=>item&&item.checked!==false);
   const byId=new Map(picked.map(item=>[item.noteId,item]));
   const queue=planWrites(picked,{batchSize:6000}).adds.flatMap(add=>add.noteIds.map(id=>({...byId.get(id)})));
   if(!queue.length)throw Error('没有要整理的笔记');
   job={id:'xc-'+Date.now().toString(36),queue,done:[],created:[],failed:[],status:'paused',reason:''};
  }
  running=true;job.status='running';job.reason='';job.failed=[];save(job);
  const emit=event=>{try{onProgress(event);}catch{}};
  try{
   if(job.inflight?.length&&verify){
    try{
     const ids=await verify(job.inflight,job.id);
     job.done=[...new Set([...job.done,...ids])];job.inflight=[];save(job);
    }catch(error){job.status='paused';job.reason='查询上次移动结果失败，未重发移动：'+error.message;save(job);return snapshot();}
   }
   while(job.status==='running'){
    const done=new Set(job.done),pending=job.queue.filter(item=>!done.has(item.noteId));
    if(!pending.length){job.status='completed';break;}
    const target=item=>item.albumId?'id:'+item.albumId:'name:'+String(item.albumName||'').trim();
    const batch=pending.filter(item=>target(item)===target(pending[0])).slice(0,5);
    job.inflight=batch;save(job);
    emit({stage:'add',done:job.done.length,total:job.queue.length,jobId:job.id,text:`正在整理 ${job.done.length}/${job.queue.length} 条（每批最多5条）`});
    try{
     // apply 内部按平台置顶语义反转；此处传回新到旧，保持跨批次的时间顺序。
     const result=await apply({items:[...batch].reverse(),planId:job.id});
     for(const entry of result.verifiedItems||[]){const item=job.queue.find(item=>item.noteId===entry.noteId);if(item)Object.assign(item,{albumId:entry.albumId,albumName:entry.albumName||item.albumName});}
     const verified=new Set([...(result.verifiedIds||[]),...(result.skippedIds||[])]);
     job.done=[...new Set([...job.done,...batch.filter(item=>verified.has(item.noteId)).map(item=>item.noteId)])];
     job.created.push(...(result.created||[]));
     job.failed=result.failed||[];
     job.inflight=batch.filter(item=>!verified.has(item.noteId)).map(item=>({...item,albumId:result.failed?.find(failure=>(failure.noteIds||[]).includes(item.noteId))?.albumId||item.albumId}));
     if(job.status!=='cancelled'&&(result.halted||job.failed.length||batch.some(item=>!verified.has(item.noteId)))){
      job.status='paused';job.reason=result.halted||job.failed[0]?.why||'当前批次尚未全部确认，已停止后续写入。';
     }
    }catch(error){if(job.status!=='cancelled'){job.status='paused';job.reason=error.message||'整理失败，已暂停';}}
    save(job);
   }
  }finally{
   running=false;if(job.status==='pausing')job.status='paused';save(job);
  }
  return snapshot();
 }
 return {snapshot,control,run};
}
