import path from 'node:path';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {openPersonalContentDb,personalScope} from './personal-content-db.mjs';
import {createPersonalContentSync} from './personal-content-sync.mjs';
import {resolveUserPaths} from './data-dir.mjs';
import {xhsMe,xhsReadCapabilities,xhsBrowserCapture} from './xhs-browser.mjs';
import {xhsAlbums,xhsCollectNotes,xhsBoard} from './picture-sites.mjs';
import {xhsTrafficStatus} from './xhs-traffic.mjs';
import {createPersonalMedia} from './personal-content-media.mjs';
import {collectionCaps} from './platform-collections.mjs';

export function createPersonalContentApi({auth,onChanged=()=>{},file=path.join(resolveUserPaths().accountsDir,'personal-content.sqlite'),identify=xhsMe,readAlbums=xhsAlbums,readCollect=xhsCollectNotes,readAlbum=xhsBoard,openDb=openPersonalContentDb,fetchImage=null}={}){
 let ready,service,store;
 const media=fetchImage?createPersonalMedia({dir:path.join(path.dirname(file),'personal-thumbnails'),fetchImage}):null;
 const owner=req=>{if(req.lanVisitor)throw Error('个人收藏仅当前本地用户可访问');return auth?.requestOwner?auth.requestOwner(req):auth?(()=>{throw Error('无法确认当前用户');})():'internal';};
 async function get(){return ready??=openDb({file}).then(db=>{
  store=db;service=createPersonalContentSync({store,identify,readVerifiesAccount:true,traffic:xhsTrafficStatus,onChanged,verifyRemoval:async(note,expectedAccount)=>{
   const noteId=note.pid;
   if(!/^[a-f\d]{24}$/i.test(noteId)||!note.pageUrl)return false;
   const url=new URL(note.pageUrl);
   if(url.origin!=='https://www.xiaohongshu.com'||url.pathname!=='/explore/'+noteId)return false;
   const result=await xhsBrowserCapture({url:url.href,kind:'note',noteId,expectedAccount,background:true,waitMs:5000});
   return result.accountId===expectedAccount&&result.note?.noteId===noteId&&result.note.collected===false;
  },read:async({scope,offset,limit,refresh,anchors=[],pageState,expectedAccount,background=true})=>{
   if(scope==='albums'){const result=await readAlbums({refresh});return {boards:result.boards||[],accountId:result.userId,complete:result.complete===true,warning:result.complete===true?'':'专辑列表接口未确认全部读取，保留已有专辑'};}
   if(limit<=0||offset+limit>6000)throw Error('平台读取窗口达到6000条，本地数据已保留，暂不宣称全量完成');
   if(!pageState.has(scope))pageState.set(scope,{});
   const data=scope==='collect'?await readCollect({limit:Math.min(6000,offset+limit),includeAlbums:false,refresh,background,expectedAccount}):await readAlbum({boardId:scope.slice(6)},{limit:Math.min(6000,offset+limit+20),includeAlbums:false,pagination:pageState.get(scope),verifyAccount:true});
   const all=data.items||[];let start=offset;
   if(offset&&anchors.length){const known=new Set(anchors);let found=-1;for(let i=0;i<all.length;i++)if(known.has(all[i].pid||all[i].noteId||all[i].key))found=i;if(found<0)throw Object.assign(Error('续页锚点已失效，已保留本地数据'),{code:'PERSONAL_ANCHOR_EXPIRED'});start=found+1;}
   const items=all.slice(start,start+limit),complete=data.truncated===false&&!data.warning&&start+items.length>=all.length;
   return {items,complete,canContinue:items.length>0&&data.truncated!==false&&/暂未返回后续/.test(data.warning||''),warning:data.warning||'',accountId:data.accountId,nextOffset:start+items.length,shifted:start!==offset,platformTotal:Number.isInteger(data.total)&&data.total>=0?data.total:null,readDiagnostics:data.readDiagnostics};
  }});return service;
 }).catch(error=>{ready=null;throw Error('收藏数据库不可用：'+error.message);});}
 async function context(req,{verify=false}={}){const s=await get(),o=owner(req),a=verify?await s.confirm(o,s.current(o)?.remote||''):s.current(o);return {store,service:s,owner:o,account:a};}
 async function query(req,url,options){const s=await get(),result={...s.list(owner(req),url,options),...collectionCaps('xiaohongshu')};if(media)for(const item of result.items||[])item.localThumb='/api/personal-content/media?note='+encodeURIComponent(item.pid);return result;}
 async function mutation(req,event){const c=await context(req);if(!c.account)throw Error('请先同步以确认收藏账号');c.store.mutate(c.account.id,event);onChanged({kind:'personal-content',scope:'collect',accountId:c.account.remote,owner:c.owner});}
 async function decorate(req,data){const c=await context(req);if(!c.account)return data;return {...data,accountId:c.account.remote,items:(data.items||[]).map(item=>{
  const id=item.pid||item.key,members=c.store.db.prepare("SELECT b.id,b.title FROM personal_album_notes m JOIN personal_albums b ON b.account=m.account AND b.id=m.album WHERE m.account=? AND m.id=? AND m.state='present' AND b.active=1").all(c.account.id,id);
  return {...item,...(members.length&&item.collected!==false?{albumId:members[0].id,albumName:members.map(b=>b.title).join('、'),albumMembership:'filed'}:{})};
 })};}
 const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
 async function handle(req,res,u,body){
  if(!u.pathname.startsWith('/api/personal-content'))return false;
  if((req.headers['x-sfx-local']!=='1'&&!(req.method==='GET'&&u.pathname==='/api/personal-content/media'))||req.lanVisitor){json(res,403,{error:'仅本地用户可访问收藏索引'});return true;}
  try{
   const c=await context(req),s=c.service;
   if(req.method==='GET'&&u.pathname==='/api/personal-content/diagnostics'){if(['running','pausing'].includes(s.status(c.owner).job?.status)||c.account&&['running','pausing'].includes(store.job(c.account.id,'classify').status))throw Error('同步或整理正在运行，请稍后进行只读诊断');const data=await xhsReadCapabilities({pageSize:Number(u.searchParams.get('pageSize')||0)});if(c.account&&data.accountId!==c.account.remote)throw Error('当前账号不匹配');json(res,200,data);}
   else if(req.method==='GET'&&u.pathname==='/api/personal-content/status'){const sizes=await Promise.all([file,file+'-wal',file+'-shm'].map(p=>fs.stat(p).then(s=>s.size).catch(()=>0)));json(res,200,{...s.status(c.owner),media:media?.usage(c.store),storage:{indexBytes:sizes.reduce((a,b)=>a+b,0)}});}
   else if(req.method==='GET'&&u.pathname==='/api/personal-content/media'){
    if(!c.account||!media)throw Error('缩略图不可用');const bytes=await media.image(c.store,c.account.id,u.searchParams.get('note'));
    const etag='"'+createHash('sha256').update(String(c.account.id)).update(bytes).digest('hex')+'"',headers={'Content-Type':'image/webp','Cache-Control':'private, no-cache',ETag:etag,'X-Content-Type-Options':'nosniff'};
    if(String(req.headers['if-none-match']||'').split(',').some(value=>value.trim()===etag||value.trim()==='W/'+etag)){res.writeHead(304,headers);res.end();}else{res.writeHead(200,{...headers,'Content-Length':bytes.length});res.end(bytes);}
   }else if(req.method==='POST'&&u.pathname==='/api/personal-content/media/clear'){if(c.account&&media)await media.clear(c.store,c.account.id);json(res,200,{cleared:true});}
   else if(req.method==='POST'&&u.pathname==='/api/personal-content/sync'){const input=await body(req);json(res,202,input.action==='pause'?s.pause(c.owner):await s.start(c.owner,{mode:input.mode||'incremental',scope:input.scope||'all',resume:input.action==='resume'}));}
   else if(req.method==='POST'&&u.pathname==='/api/personal-content/settings'){const input=await body(req);if(!c.account)throw Error('请先同步以确认账号');if(typeof input.automatic!=='boolean')throw Error('自动同步设置无效');c.store.saveJob(c.account.id,'settings',{...c.store.job(c.account.id,'settings'),automatic:input.automatic,paused:false,error:''});json(res,200,s.status(c.owner));}
   else if(req.method==='POST'&&u.pathname==='/api/personal-content/import'){const input=await body(req);if(!c.account)throw Error('请先同步以确认账号');if(input.claim===true){await s.confirm(c.owner,c.account.remote);if(input.snapshot&&!input.snapshot.accountId)input.snapshot.accountId=c.account.remote;}json(res,200,{imported:c.store.importSnapshot(c.account,input.snapshot,'snapshot:'+String(input.source||''))});}
   else if(req.method==='GET'&&u.pathname==='/api/personal-content/export'){
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Content-Disposition':'attachment; filename="collections.ndjson"'});
    const write=async data=>{if(res.destroyed)return;if(!res.write(JSON.stringify(data)+'\n'))await new Promise(resolve=>{const finish=()=>{res.off('drain',finish);res.off('close',finish);resolve();};res.once('drain',finish);res.once('close',finish);});};
    await write({kind:'metadata',version:1,status:s.status(c.owner),albums:s.list(c.owner,'https://www.xiaohongshu.com/user/collect').boards});
    for(let offset=0;!res.destroyed;offset+=120){const page=c.store.list(c.account,'collect',{offset,limit:120});for(const item of page.items)await write({kind:'note',item});if(!page.truncated)break;}res.end();
   }else if(req.method==='DELETE'&&u.pathname==='/api/personal-content'){
    const input=await body(req);if(input.confirm!==true)throw Error('清除本地收藏需要明确确认');if(['running','pausing'].includes(s.status(c.owner).job?.status)||c.account&&['running','pausing'].includes(c.store.job(c.account.id,'classify').status))throw Error('请先暂停同步及整理，等待当前批次保存');
    if(c.account){if(media)await media.clear(c.store,c.account.id);c.store.clear(c.owner,c.account.id);}json(res,200,{cleared:true});
   }else json(res,404,{error:'未知的收藏索引操作'});
  }catch(error){if(!res.headersSent)json(res,400,{error:error.message});else res.destroy();}return true;
 }
 async function tick(){
  const s=await get();for(const account of store.db.prepare('SELECT * FROM personal_accounts WHERE active=1').all()){
   const settings=store.job(account.id,'settings'),day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
   const job=s.status(account.owner).job||{};
   if(!settings.paused&&!['running','pausing','paused'].includes(store.job(account.id,'classify').status)&&!xhsTrafficStatus().paused){
    if(job.status==='paused'&&job.backgroundWaiting&&Date.now()>=job.continueAt){try{await s.start(account.owner,{scope:job.requestedScope||'all',mode:'full',resume:true,background:true,expectedAccount:account.remote});}catch(error){store.saveJob(account.id,'sync',{...job,backgroundWaiting:false,reason:error.message});}continue;}
    if(settings.reconcileAfter&&Date.now()>=settings.reconcileAfter&&!['running','pausing','paused'].includes(job.status)){
     store.saveJob(account.id,'settings',{...settings,reconcileAfter:0});
     try{await s.start(account.owner,{scope:'all',mode:'full',background:true,expectedAccount:account.remote});}catch(error){store.saveJob(account.id,'settings',{...settings,reconcileAfter:0,paused:true,error:error.message});}continue;
    }
   }
   if(!settings.automatic||settings.paused||settings.lastDay===day||['running','pausing','paused'].includes(store.job(account.id,'classify').status)||['running','pausing','paused'].includes(s.status(account.owner).job?.status))continue;
   store.saveJob(account.id,'settings',{...settings,lastDay:day});try{await s.start(account.owner,{scope:'collect',expectedAccount:account.remote});}catch(error){store.saveJob(account.id,'settings',{...settings,lastDay:day,paused:true,error:error.message});}
  }
 }
 async function contexts(){const s=await get();return store.db.prepare('SELECT * FROM personal_accounts WHERE active=1').all().map(account=>({store,service:s,owner:account.owner,account}));}
 return {handle,context,contexts,query,mutation,decorate,tick,close:async()=>{await service?.close();await media?.close();store?.close();},personalScope};
}
