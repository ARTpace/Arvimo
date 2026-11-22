const dayAt=now=>new Date(now+8*3600000).toISOString().slice(0,10);
const clockAt=now=>new Date(now+8*3600000).toISOString().slice(11,16);
const idOf=item=>String(item.pid||item.noteId||item.key||'');

/** 应用后台存活时按设定频率整理（每天定时，或每隔 N 小时）；先建立基线，绝不把旧收藏当作新增批量移动。 */
export function createXhsClassifySchedule({load,save,read,plan,jobs,traffic,enabled=()=>true,now=Date.now,onChanged=()=>{}}){
 let state={enabled:false,time:'09:00',intervalHours:0,seen:[],accountId:'',baseline:false,lastDay:'',message:'尚未开启',...load()},busy=false;
 const persist=()=>save(state);
 const cycle=()=>state.intervalHours>0?`每隔 ${state.intervalHours} 小时整理一次`:`每天 ${state.time} 整理一次`;
 const status=()=>({enabled:state.enabled,time:state.time,intervalHours:Number(state.intervalHours)||0,cycle:cycle(),baseline:state.baseline,lastRun:state.lastRun||0,message:state.message,busy,paused:!!state.paused,timezone:'Asia/Singapore'});
 function configure(input){
  const raw=input.intervalHours;
  const interval=(raw===undefined||raw===null||raw==='')?0:Number(raw);
  if(!Number.isInteger(interval)||interval<0||interval>24)throw Error('自动整理间隔需是 1–24 的整数小时');
  if(!interval&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time||''))throw Error('请设置有效的每日整理时间');
  if(typeof input.enabled!=='boolean')throw Error('请选择是否开启自动整理');
  if(input.enabled&&!state.enabled){state.baseline=false;state.accountId='';state.seen=[];state.lastDay='';state.lastRun=0;}
  state.enabled=input.enabled;
  if(/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time||''))state.time=input.time;
  state.intervalHours=interval;state.paused=false;
  state.message=state.enabled?(state.baseline?`定时整理已开启，${cycle()}，只处理新增收藏`:'等待首次建立收藏基线，首次不移动旧收藏'):'定时整理已关闭';persist();return status();
 }
 async function tick({checkNow=false}={}){
  if(busy||!state.enabled||state.paused||!enabled())return status();
  const stamp=now(),day=dayAt(stamp),gap=(Number(state.intervalHours)||0)*3600000;
  // 间隔模式看「离上次跑够没够 N 小时」；每天模式看「今天还没跑过且过了设定时间」。
  const due=gap>0?stamp-(Number(state.lastRun)||0)>=gap:(state.lastDay!==day&&clockAt(stamp)>=state.time);
  if(!checkNow&&state.baseline&&!due)return status();
  if(traffic().paused){state.paused=true;state.message='账号请求已暂停，请确认账号正常后重新保存定时设置';persist();return status();}
  const task=jobs.snapshot();
  if(task&&['running','pausing','paused'].includes(task.status)){state.message='已有未结束整理任务，本次定时检查等待';return status();}
  busy=true;state.lastRun=stamp;state.lastDay=day;persist();
  try{
   const snapshot=await read();
   if(!snapshot.accountId)throw Error('未确认登录账号，未执行自动整理');
   if(state.accountId&&state.accountId!==snapshot.accountId)throw Error('当前登录账号已变化，请关闭并重新开启定时整理建立新基线');
   const notes=snapshot.items||[],ids=notes.map(idOf).filter(Boolean);
   if(!ids.length&&snapshot.truncated)throw Error('本次未取得可靠的收藏列表');
   if(!state.baseline){state.accountId=snapshot.accountId;state.seen=ids;state.baseline=true;state.message=`已建立收藏基线（${ids.length}条），之后${cycle()}，只整理新增收藏`;persist();return status();}
   const known=new Set(state.seen),boundary=notes.findIndex(item=>known.has(idOf(item)));
   if(boundary<0&&snapshot.truncated)throw Error('新增收藏超出本次读取窗口，无法确认新旧边界，已暂停以避免移动旧收藏');
   const fresh=notes.slice(0,boundary<0?notes.length:boundary).filter(item=>!known.has(idOf(item)));
   if(!fresh.length){state.message='没有新增收藏';persist();return status();}
   const result=await plan({scope:'collect',notes:fresh,albums:snapshot.albums||[],limit:fresh.length,useAI:false,useTags:false});
   const picked=(result.items||[]).filter(item=>item.checked!==false&&item.level==='high'&&item.albumId);
   // 仅已有专辑的高置信结果自动写入；待定条目留给人工，不反复调用AI。
   if(picked.length){
    const taskResult=await jobs.run({items:picked});onChanged(taskResult);
    state.message=`新增 ${fresh.length} 条，确认处理 ${taskResult.added} 条，其余留待手动整理`;
    if(taskResult.status!=='completed'){state.paused=true;state.message='自动整理已暂停：'+(taskResult.reason||'部分条目未确认');}
   }else state.message=`新增 ${fresh.length} 条，暂无可高置信归入的去处，留待手动整理`;
   state.seen=[...new Set([...ids,...state.seen])].slice(0,6000);persist();
  }catch(error){state.paused=true;state.message=error.message||'定时整理失败，已暂停';persist();}
  finally{busy=false;}
  return status();
 }
 return {status,configure,tick};
}
