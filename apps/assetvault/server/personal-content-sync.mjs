import {personalScope} from './personal-content-db.mjs';

export function createPersonalContentSync({store,identify,read,verifyRemoval,readVerifiesAccount=false,traffic=()=>({paused:false}),onChanged=()=>{},now=Date.now,pageSize=60,maxPages=20}){
 const running=new Map(),live=new Map(),starting=new Map();let closed=false;
 async function confirm(owner,expected=''){
  const remote=String(await identify());if(!remote)throw Error('尚未确认小红书账号');
  if(expected&&remote!==expected)throw Error('小红书账号已切换，已暂停原账号任务');
  return store.bind(owner,remote);
 }
 function current(owner){return store.active(owner);}
 function notify(a,scope){try{onChanged({kind:'personal-content',accountId:a.remote,owner:a.owner,scope});}catch{}}
 function pending(a){const j=store.job(a.id,'sync');if(['running','pausing'].includes(j.status)&&!running.has(a.owner)){j.status='paused';j.reason='上次同步中断，已保存进度';store.saveJob(a.id,'sync',j);}return j;}
 async function startInternal(owner,{mode:requestedMode,scope='all',resume=false,expectedAccount='',background=false}={}){
  let mode=requestedMode??'incremental';
  const refreshLatest=scope==='collect'&&requestedMode==='incremental'&&!background&&!resume;
  if(!['incremental','full'].includes(mode)||!(scope==='all'||scope==='collect'||scope==='albums'||/^album:[a-f\d]{16,32}$/i.test(scope)))throw Error('不支持的收藏同步范围');
  if(running.has(owner)){
   if(!refreshLatest||!live.get(owner)?.background)return store.status(current(owner));
   pause(owner);
   await running.get(owner);
  }
  if(traffic().paused)throw Error(traffic().reason||'小红书请求已暂停');
  const identifyStarted=now(),bound=current(owner);
  // A personal album response verifies its browser account before any page is saved.
  // Keep the bound account as the expected identity instead of making a second browser trip.
  const a=bound&&readVerifiesAccount&&(scope==='collect'||scope.startsWith('album:'))?bound:await confirm(owner,expectedAccount||(resume?bound?.remote||'':''));
  if(expectedAccount&&a.remote!==expectedAccount)throw Error('小红书账号已切换，已暂停原账号任务');
  const identityMs=now()-identifyStarted;if(['running','pausing'].includes(store.job(a.id,'classify').status))throw Error('整理任务正在执行，请暂停整理后再同步');const prior=pending(a);let job;
  const restartIncrementalCollection=prior.mode==='incremental'&&prior.scopes?.[prior.index]==='collect';
  if(resume&&!background&&scope==='collect'&&prior.background){resume=false;mode='incremental';}
  if(resume&&!background&&/^续页锚点已失效/.test(prior.reason||''))resume=false;
  if(resume&&!restartIncrementalCollection&&prior.scopes?.length&&(mode!=='full'||prior.mode==='full')&&(scope==='all'||prior.requestedScope===scope||prior.scopes[prior.index]===scope)){job={...prior,status:'running',reason:''};}
  else{
   const priorComplete=store.state(a.id,'collect').complete;
   job={id:'pc-'+now(),status:'running',requestedScope:scope,mode:priorComplete||refreshLatest?mode:'full',includeAlbumContents:scope==='all'||mode==='full'&&!scope.startsWith('album:'),scopes:scope==='all'||scope==='collect'&&mode==='full'?['collect','albums']: [scope],index:0,offset:0,generation:now(),watermark:store.watermark(a.id),reason:'',seenAnchors:[],anchors:[],warnings:[],accountId:a.remote};
  }
  job.timings={identityMs,readMs:0,writeMs:0,pages:0};
  job.background=background||!!job.background;job.backgroundWaiting=false;
  if(job.mode==='full'&&job.scopes.includes('collect')){const settings=store.job(a.id,'settings');if(settings.reconcileAfter)store.saveJob(a.id,'settings',{...settings,reconcileAfter:0});}
  store.saveJob(a.id,'sync',job);
  live.set(owner,job);
  const operation=run(a,job).catch(error=>{
   const message=error.message||'同步失败';job.status='paused';job.reason=message;if(error.details)job.diagnostics=error.details;
   // 后台任务被前台操作「让出浏览器」时不该就此停死：记下继续点，下一轮 tick 自动接着跑。
   // 以前这里只写 status/reason，backgroundWaiting 保持 false，tick 永远不会续 → 表现为「同步一阵就不动了」。
   if(/让出浏览器/.test(message)&&job.background){job.backgroundWaiting=true;job.continueAt=now()+5000;job.reason='已为当前操作让出浏览器，稍后自动继续';}
   store.saveJob(a.id,'sync',job);notify(a,job.scopes[job.index]);
  }).finally(()=>{running.delete(owner);live.delete(owner);});
  running.set(owner,operation);return store.status(a);
 }
 function start(owner,options){if(starting.has(owner))return starting.get(owner);const operation=startInternal(owner,options).finally(()=>starting.delete(owner));starting.set(owner,operation);return operation;}
 async function run(a,j){
  let pages=0;const pageState=new Map();
  while(j.status==='running'&&j.index<j.scopes.length&&!closed){
   if(++pages>(j.background?Math.min(6,maxPages):maxPages)){j.status='paused';j.backgroundWaiting=!!j.background;j.continueAt=now()+15000;j.reason=j.background?'后台校对已保存，稍后继续':'本批读取预算已用完，点击继续同步';break;}
   if(traffic().paused)throw Error(traffic().reason||'小红书请求已暂停');
   if(!readVerifiesAccount)await confirm(a.owner,a.remote);
   const scope=j.scopes[j.index],offset=j.offset;
   const readStarted=now();
   const checkingRemovals=scope==='collect'&&j.mode==='full'&&!!j.reconcileReason;
   const limit=scope==='collect'&&offset===0?Math.min(10,pageSize):checkingRemovals?Math.min(pageSize*3,6000-offset):pageSize;
   let page;
   try{
    page=await read({scope,offset,limit,refresh:offset===0,mode:j.mode,anchors:j.anchors||[],pageState,expectedAccount:a.remote,background:!!j.background});
   }catch(error){
    if(error.code!=='PERSONAL_ANCHOR_EXPIRED'||!offset||j.anchorRestarted||j.status!=='running'||closed)throw error;
    pageState.delete(scope);
    Object.assign(j,{offset:0,anchors:[],seenAnchors:[],anchorRestarted:true,shifted:true});
    store.saveJob(a.id,'sync',j);
    continue;
   }
   if(readVerifiesAccount&&!page.accountId)await confirm(a.owner,a.remote);
   if(page.accountId&&page.accountId!==a.remote)throw Error('返回的收藏账号不匹配，未写入数据');
   const items=page.items||[],boards=page.boards||[];
   if(verifyRemoval&&scope==='collect'&&!offset&&j.mode==='incremental'&&!j.background&&page.platformTotal<store.status(a).saved&&Number.isInteger(page.platformTotal)){
    const remoteIds=new Set(items.map(note=>note.pid||note.noteId||note.key));
    const candidates=store.list(a,'collect',{limit:items.length}).items.filter(note=>!remoteIds.has(note.pid)).slice(0,3);
    for(const note of candidates){
     if(closed||j.status!=='running'||traffic().paused)break;
     const removed=await verifyRemoval(note,a.remote);
     const current=store.db.prepare("SELECT version FROM personal_collections WHERE account=? AND id=? AND state='present'").get(a.id,note.pid);
     if(removed&&current&&current.version<=j.watermark&&j.status==='running'&&!closed){
      store.mutate(a.id,{noteIds:[note.pid],collected:false});
      notify(a,scope);
     }
    }
   }
   if(scope==='collect'&&j.mode==='incremental'&&Number.isInteger(page.platformTotal)&&page.platformTotal>=0&&page.platformTotal<store.status(a).saved){
    // A lower total is only a reason to scan, never evidence for deleting a note.
    j.mode='full';j.phase='reconciling';j.reconcileReason='平台收藏数量减少，正在核对取消收藏';
    j.scopes=['collect'];j.includeAlbumContents=false;
   }
   if(page.shifted)j.shifted=true;
   const reachedEnd=page.complete===true&&!page.warning;
   const complete=reachedEnd&&!j.shifted;
   const nextOffset=page.nextOffset??offset+items.length;
   const known=j.mode==='incremental'&&scope==='collect'?items.filter(n=>store.db.prepare("SELECT 1 FROM personal_collections WHERE account=? AND id=? AND state='present'").get(a.id,n.pid||n.noteId||n.key)).map(n=>n.pid||n.noteId||n.key):[];
   j.seenAnchors=[...new Set([...(j.seenAnchors||[]),...known])];
   // Multiple overlapping IDs are a boundary hint, never a claim that old records were fully reconciled.
   const knownIds=new Set(known);let overlap=0;
   for(const item of items){overlap=knownIds.has(item.pid||item.noteId||item.key)?overlap+1:0;if(overlap>=5)break;}
   const boundary=j.mode==='incremental'&&scope==='collect'&&overlap>=5;
   const checkpoint={status:complete?'complete':'partial',complete,offset:nextOffset,generation:j.generation,watermark:j.watermark,lastSuccessAt:now(),reason:j.shifted?'列表在同步期间变化，请再次校对':page.warning||'',mode:j.mode,platformTotal:Number.isInteger(page.platformTotal)?page.platformTotal:store.state(a.id,scope).platformTotal??null};
   if(j.mode==='incremental'&&!complete)checkpoint.complete=!!store.state(a.id,scope).complete;
   checkpoint.lastReconciledAt=complete&&j.mode==='full'?now():store.state(a.id,scope).lastReconciledAt||0;
   if(page.readDiagnostics)checkpoint.readDiagnostics=page.readDiagnostics;
   const writeStarted=now();
   store.savePage(a.id,scope,{items,boards,offset:j.mode==='incremental'&&scope==='collect'?offset-j.generation:offset,generation:j.generation,watermark:j.watermark,complete:complete&&(j.mode==='full'||scope!=='collect'),authoritative:true,checkpoint});
   const missingCollections=scope==='collect'&&Number.isInteger(page.platformTotal)&&page.platformTotal>store.status(a).saved;
   if(!j.background&&(page.accountId===a.remote||scope==='collect'&&complete)){const settings=store.job(a.id,'settings');if(settings.paused&&/网页尚未确认登录状态|未读到当前账号标识/.test(settings.error||''))store.saveJob(a.id,'settings',{...settings,paused:false,error:''});}
   j.timings.readMs+=writeStarted-readStarted;j.timings.writeMs+=now()-writeStarted;j.timings.pages++;
   if(scope==='collect'&&offset===0&&items.length){j.firstBatchMs=now()-j.generation;j.phase=j.mode==='full'?'reconciling':'checking-new';}
   if(scope==='albums'&&j.includeAlbumContents&&!j.scopes.some(s=>s.startsWith('album:'))){j.scopes.push(...boards.filter(b=>b.id&&b.id!=='all').map(b=>'album:'+b.id));}
   notify(a,scope);
   if(scope==='albums'&&!complete)j.warnings=[...new Set([...(j.warnings||[]),page.warning||'专辑列表尚未确认完整'])];
   if(j.status!=='running'||closed){j.status='paused';j.reason='同步已暂停，当前页已保存';}
   else if(reachedEnd||boundary&&!missingCollections||scope==='albums'){if(j.shifted)j.warnings=[...(j.warnings||[]),'列表变化，部分范围需要再次校对'];if(missingCollections)j.warnings=[...(j.warnings||[]),'本地收藏仍少于平台总数'];j.index++;j.offset=0;j.seenAnchors=[];j.anchors=[];j.shifted=false;j.anchorRestarted=false;}
   else if(!items.length||nextOffset<=offset||page.warning&&!page.canContinue){j.status='paused';j.offset=nextOffset;j.reason=page.warning||'平台暂未返回后续内容，已保留进度';}
   else j.offset=nextOffset;
   if(j.offset&&items.length)j.anchors=items.slice(-10).map(n=>n.pid||n.noteId||n.key);
   store.saveJob(a.id,'sync',j);
  }
  if(j.index>=j.scopes.length){j.status='completed';j.reason=j.warnings?.length?j.warnings.join('；'):j.mode==='incremental'?'新增检查完成':'本次同步完成';
   if(j.mode==='incremental'&&j.requestedScope==='collect'&&now()-(store.state(a.id,'collect').lastReconciledAt||0)>=86400000){const settings=store.job(a.id,'settings');if(!settings.reconcileAfter)store.saveJob(a.id,'settings',{...settings,reconcileAfter:now()+60000});}
  }else if(closed){j.status='paused';j.reason='应用已关闭，进度已保存';}
  store.saveJob(a.id,'sync',j);notify(a,j.scopes[j.index]||'collect');return store.status(a);
 }
 function pause(owner){const a=current(owner);if(!a)return null;const j=live.get(owner)||pending(a);j.backgroundWaiting=false;if(j.status==='running')j.status='pausing';store.saveJob(a.id,'sync',j);return store.status(a);}
 function list(owner,url,options={}){const a=current(owner);if(a)pending(a);return store.list(a,personalScope(url)||'collect',options);}
 return {start,pause,list,confirm,current,status:owner=>{const a=current(owner);if(a)pending(a);return store.status(a);},wait:owner=>running.get(owner)||Promise.resolve(),close:async()=>{closed=true;for(const owner of running.keys())pause(owner);await Promise.allSettled([...running.values()]);}};
}
