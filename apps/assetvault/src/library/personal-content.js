const localUrl=url=>{try{const u=new URL(url);return /^(www\.)?xiaohongshu\.com$/i.test(u.hostname)&&(/^\/user\/collect\/?$/.test(u.pathname)||/^\/board\/[a-f\d]{16,32}\/?$/i.test(u.pathname));}catch{return false;}};
export const isPersonalCollection=(platform,url)=>platform==='xiaohongshu'&&localUrl(url);
import {showIslandNotice} from './search-island.js';
import {askConfirm} from './ask-dialog.js';

const headers={'X-SFX-Local':'1','Content-Type':'application/json'};
const pending=new WeakMap(),refreshes=new WeakMap();let poll;
export async function readPersonalPage(ps,{render,isCurrent=()=>true,offset=ps.offset||0,query=ps.albumSearch||'',unfiled=!!ps.onlyUnfiled,quiet=false}={}){
 const token={};pending.set(ps,token);if(!quiet){ps.loadingMore=true;if(isCurrent())render?.();}
 try{
  const params=new URLSearchParams({platform:'xiaohongshu',url:ps.url,offset:String(offset),pageSize:String(Number(ps.loadSize)||48),query,unfiled:unfiled?'1':'0'});
  const request=()=>fetch('/api/picture-site/resolve?'+params,{headers});let response;
  try{response=await request();}catch(error){
   if(!(error instanceof TypeError)&&error?.name!=='TypeError')throw error;
   await new Promise(resolve=>setTimeout(resolve,700));
   if(pending.get(ps)!==token||!isCurrent())return;
   response=await request();
  }
  const data=await response.json();if(!response.ok)throw Error(data.error||'本地收藏查询失败');
  if(pending.get(ps)!==token||!isCurrent())return;
  const refresh=refreshes.get(ps),job=data.sync?.job;
  if(refresh&&job?.id===refresh.id&&job.status==='completed'){
   const added=Math.max(0,data.sync.saved-refresh.saved);
   showIslandNotice(added?`新增 ${added} 张收藏`:job.warnings?.length?'收藏刷新有待校对':'收藏已更新');
   refreshes.delete(ps);
  }
  Object.assign(ps,data,{albumSearch:query,onlyUnfiled:unfiled,busy:false,error:false,status:'',localError:'',loadingMore:false});render?.();
 }catch(error){if(pending.get(ps)===token&&isCurrent()){ps.localError=error?.name==='TypeError'?'暂时无法连接本地服务，请重新读取；已保存的收藏不会丢失':error.message;ps.busy=false;ps.loadingMore=false;render?.();}}
}
export function mountPersonalControls(ps,{toolbar,footer,render,isCurrent=()=>true,toast=()=>{}}){
 if(!ps.localIndex)return;
 const reload=()=>readPersonalPage(ps,{render,isCurrent});
 const action=async(action,mode=ps.boardId||ps.mode==='boards'?'full':'incremental')=>{
  if(ps.syncStarting)return;
  const saved=ps.sync?.saved||0;
  ps.syncStarting=true;render();
  try{const response=await fetch('/api/personal-content/sync',{method:'POST',headers,body:JSON.stringify({action,mode,scope:ps.boardId?'album:'+ps.boardId:ps.mode==='boards'?'albums':'collect'})});const result=await response.json();if(!response.ok)throw Error(result.error||'同步失败');if(!isCurrent())return;
   if(action!=='pause'&&result.job?.id&&!ps.boardId&&ps.mode!=='boards')refreshes.set(ps,{id:result.job.id,saved});
   ps.sync=result;toast(action==='pause'?'当前页保存后暂停':'正在刷新收藏与专辑，读取结果会自动保存');await reload();
  }
  catch(error){toast(error.message);}
  finally{ps.syncStarting=false;if(isCurrent())render();}
 };
 const job=ps.sync?.job||{},running=['running','pausing'].includes(job.status);
 if(toolbar){
  // ponytail: reuse the existing refresh button and sync job; no second save/refresh flow.
  const refresh=document.querySelector('#picture-site-refresh');
  if(refresh){
   refresh.disabled=job.status==='pausing'||!!ps.syncStarting;
   refresh.classList.toggle('personal-refresh-running',running||!!ps.syncStarting||!!ps.loadingMore);
   const hint=document.querySelector('#picture-site-hint');
   if(hint){hint.classList.add('personal-refresh-status');hint.prepend(refresh);}
   const refreshLatest=!ps.boardId&&ps.mode!=='boards'&&(!running||job.background);
   const label=ps.syncStarting?'正在开始刷新':job.status==='pausing'?'正在暂停刷新':refreshLatest?'刷新收藏':running?'暂停刷新':job.status==='paused'?'继续刷新':'刷新收藏';
   refresh.setAttribute('aria-label',label);refresh.title=refreshLatest?'从最新收藏开始检查，右键可完整校对':running?'正在检查更新并自动保存，点击暂停':job.status==='paused'?'继续上次未完成的读取，自动保存到本地':'核对当前专辑并保存到本地';
   refresh.onclick=()=>refreshLatest?action('start','incremental'):action(running?'pause':job.status==='paused'?'resume':'start',job.status==='paused'?job.mode:undefined);
  }
  toolbar.querySelector('.personal-sync-controls')?.remove();
  const group=document.createElement('span');group.className='psb-switch personal-sync-controls';group.setAttribute('aria-label','本地收藏同步');
  group.hidden=true;group.style.display='none';
  let target=group;const button=(text,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;target.append(b);return b;};
  const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='设置';summary.title='自动刷新、完整校对与本地数据管理';details.append(summary);target=document.createElement('div');target.className='personal-sync-menu';details.append(target);group.append(details);
  const full=button('完整校对',()=>action('start','full'));full.disabled=running||!!ps.syncStarting;full.title='重新核对遗漏、取消收藏及专辑归属；访问平台较多，无需日常执行';
  const automatic=button(ps.sync?.settings?.automatic?'每日自动刷新 ✓':'每日自动刷新',async()=>{try{const r=await fetch('/api/personal-content/settings',{method:'POST',headers,body:JSON.stringify({automatic:!ps.sync?.settings?.automatic})});const d=await r.json();if(!r.ok)throw Error(d.error);ps.sync=d;render();}catch(e){toast(e.message);}});automatic.setAttribute('aria-pressed',String(!!ps.sync?.settings?.automatic));automatic.title='应用运行时每天检查一次新增收藏，读取后自动保存；默认关闭';
  summary.onclick=async()=>{try{const r=await fetch('/api/personal-content/status',{headers});const d=await r.json();if(r.ok){let usage=target.querySelector('.personal-storage-usage');if(!usage){usage=document.createElement('small');usage.className='personal-storage-usage';target.prepend(usage);}usage.textContent=`索引 ${((d.storage?.indexBytes||0)/1048576).toFixed(1)} MB · 缩略图 ${((d.media?.bytes||0)/1048576).toFixed(1)} MB`;}}catch{}};
  button('清理缩略图',async()=>{try{const r=await fetch('/api/personal-content/media/clear',{method:'POST',headers,body:'{}'});if(!r.ok)throw Error((await r.json()).error);toast('已清理缩略图，收藏索引和原文件保留');}catch(e){toast(e.message);}});
  button('导入旧收藏',async()=>{try{const entries=JSON.parse(localStorage.getItem('assetvault-picture-cache-v1')||'[]').filter(e=>e.platform==='xiaohongshu'&&localUrl(e.url)&&!e.data?.localIndex&&(!e.data?.accountId||e.data.accountId===ps.accountId));if(!entries.length){toast('没有可迁入的旧收藏快照');return;}if(!await askConfirm({title:'导入旧收藏',message:`找到 ${entries.length} 份旧收藏快照。请确认这些收藏属于当前小红书账号；导入仅保存部分本地记录，不会标记全量完成。`,confirmText:'导入'}))return;let imported=0;for(const e of entries){const r=await fetch('/api/personal-content/import',{method:'POST',headers,body:JSON.stringify({claim:true,source:e.url,snapshot:{...e.data,platform:e.platform,url:e.url}})});const d=await r.json();if(!r.ok)throw Error(d.error);if(d.imported)imported++;}toast(`已迁入 ${imported} 份旧收藏快照`);await reload();}catch(e){toast(e.message);}});
  button('导出',async()=>{try{const r=await fetch('/api/personal-content/export',{headers});if(!r.ok)throw Error((await r.json()).error);const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download='collections.ndjson';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){toast(e.message);}});
  button('清除本地',async()=>{if(!await askConfirm({title:'清除本地记录',message:'仅清除当前账号的本地收藏索引和任务记录，不取消平台收藏，也不删除已下载的原文件。确认清除？',confirmText:'清除',danger:true}))return;try{const r=await fetch('/api/personal-content',{method:'DELETE',headers,body:JSON.stringify({confirm:true})});const d=await r.json();if(!r.ok)throw Error(d.error);await reload();}catch(e){toast(e.message);}}).disabled=running;
  toolbar.prepend(group);
 }
 if(footer&&ps.mode!=='boards'){
  footer.hidden=false;footer.replaceChildren();
  const count=document.createElement('span');count.textContent=`本地匹配 ${ps.total||0} 条 · 第 ${Math.floor((ps.offset||0)/(Number(ps.loadSize)||48))+1} 页`;footer.append(count);
  for(const [text,offset,disabled]of [['上一页',Math.max(0,(ps.offset||0)-(Number(ps.loadSize)||48)),!ps.offset],['下一页',(ps.offset||0)+(Number(ps.loadSize)||48),!ps.truncated]]){const b=document.createElement('button');b.type='button';b.textContent=text;b.disabled=disabled;b.onclick=()=>readPersonalPage(ps,{render,isCurrent,offset});footer.append(b);}
 }
 const hint=document.querySelector('#picture-site-hint');if(hint){
  const count=hint.querySelector('.psb-count');if(count)count.textContent=String(ps.total||0);
  const busy=running||!!ps.loadingMore||!!ps.syncStarting;hint.setAttribute('aria-busy',String(busy));
  // aria-busy already draws the shared indicator; do not add a second ring.
  hint.querySelectorAll('.picture-loading-ring').forEach(node=>node.remove());
  const collection=ps.sync?.scopes?.find(s=>s.scope==='collect');hint.title=`本地已保存 ${ps.sync?.saved||0} 条；平台总数 ${collection?.platformTotal??'未知'}；收藏搜索覆盖本地数据库。${ps.localError||job.reason||ps.warning||''}${collection?.lastSuccessAt?'；上次更新 '+new Date(collection.lastSuccessAt).toLocaleString():''}`;
  let status=hint.querySelector('.personal-sync-status');if(!status){status=document.createElement('span');status.className='personal-sync-status';hint.append(status);}
  status.textContent=ps.localError?'读取失败':job.status==='pausing'?'正在暂停':running&&job.phase==='reconciling'?'后台校对':running||ps.syncStarting?'更新中':ps.loadingMore?'加载中':job.backgroundWaiting?'稍后校对':job.status==='paused'?'已暂停':ps.warning?'尚未读完':job.status==='completed'?'已更新':'本地收藏';
 }
 clearTimeout(poll);if(running||job.backgroundWaiting||ps.sync?.settings?.reconcileAfter)poll=setTimeout(async()=>{if(isCurrent()&&!document.hidden)await readPersonalPage(ps,{render,isCurrent,quiet:true});},running?3000:15000);
}
