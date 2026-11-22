import {xhsNoteId} from './xhs-note-collection.js';

/** 复用卡片与现有写入/下载管线；选中按笔记去重，不占用本地资产的 selected。 */
export function createXhsCardSelection({root,getPage,isActive,toast,collect,move,download,albums,organize,moveTask,createAlbum}){
 const doc=root.ownerDocument,selected=new Map();
 const bar=doc.createElement('div');bar.className='xhs-selection-bar';bar.hidden=true;
 bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','小红书批量操作');
 bar.innerHTML='<strong data-count></strong><button type="button" data-bulk="all">全选当前结果</button><button type="button" data-bulk="move">移动到专辑</button><button type="button" data-bulk="organize">智能整理</button><button type="button" data-bulk="collect">收藏</button><button type="button" data-bulk="uncollect">取消收藏</button><button type="button" data-bulk="download">下载</button><button type="button" data-bulk="exit">退出多选</button>';
 if(!organize)bar.querySelector('[data-bulk="organize"]').hidden=true;
 doc.body.append(bar);
 let page=null,active=false,busy=false,timer=0,start=null,suppressClick=false,dialog=null;
 const cards=()=>[...root.querySelectorAll('.model-card[data-pid]')];
 const itemOf=card=>getPage()?.items?.find(item=>xhsNoteId(item)===card?.dataset.pid);
 const paint=()=>{
  bar.hidden=!active||!isActive();
  bar.querySelector('[data-count]').textContent=`${busy?'正在处理… ':''}已选 ${selected.size} 条`;
  bar.setAttribute('aria-busy',String(busy));
  for(const card of cards()){
   const checked=active&&selected.has(card.dataset.pid);
   card.classList.toggle('xhs-selected',checked);card.classList.toggle('xhs-selecting',active);
   card.setAttribute('aria-selected',String(checked));
  }
  for(const button of bar.querySelectorAll('button'))button.disabled=busy||(!selected.size&&!['all','exit'].includes(button.dataset.bulk));
 };
 const cancelHold=()=>{clearTimeout(timer);timer=0;start=null;};
 const exit=()=>{active=false;selected.clear();cancelHold();dialog?.remove();dialog=null;paint();};
 function sync(){
  const current=getPage();
  if(current!==page||!isActive()){page=current;exit();}
  const available=new Set((current?.items||[]).map(xhsNoteId));
  for(const id of selected.keys())if(!available.has(id))selected.delete(id);
  paint();
 }
 function begin(item){sync();if(!item||!xhsNoteId(item)||busy)return;active=true;selected.set(xhsNoteId(item),item);paint();}
 async function run(action,items=[...selected.values()],boardId=''){
  if(busy||!items.length)return;
  const origin=getPage();active=true;for(const item of items)selected.set(xhsNoteId(item),item);busy=true;paint();let success=0,failed=0,error='';
  try{
   if(action==='download'){
    await download(items,origin);success=items.length;
    for(const item of items)selected.delete(xhsNoteId(item));
   }else if(action==='move'){
    const rank=new Map((origin.items||[]).map((item,index)=>[xhsNoteId(item),index]));
    items=[...items].sort((a,b)=>(rank.get(xhsNoteId(b))||0)-(rank.get(xhsNoteId(a))||0));
    // 与整理任务统一为每批5条，给限速与账号异常留出停止边界。
    for(let offset=0;offset<items.length;offset+=5){
     const batch=items.slice(offset,offset+5);
     try{
      const verified=new Set(await move(batch,boardId,origin));
      for(const item of batch){const id=xhsNoteId(item);if(verified.has(id)){success++;selected.delete(id);}else failed++;}
      if(failed)break;
     }catch(cause){failed+=batch.length;error=cause.message;break;}
    }
   }else{
    for(const item of items){
     try{if(!await collect(item,action==='collect',origin))throw Error('网站未确认收藏操作');success++;selected.delete(xhsNoteId(item));}
     catch(cause){failed++;error=cause.message;break;}
    }
   }
   toast(`${action==='download'?'下载任务已处理':action==='move'?'已移动':'已处理'} ${success} 条${failed?`，失败 ${failed} 条${error?'：'+error:''}`:''}`);
  }catch(cause){failed=items.length-success;error=cause.message||'操作失败，请重试';toast(error);}
  finally{busy=false;if(!selected.size)active=false;paint();}
  return {success,failed,error};
 }
 async function pickAlbum(items){
  if(busy||!items.length)return;
  const origin=getPage();
  dialog?.remove();dialog=doc.createElement('dialog');dialog.className='xhs-move-dialog';
  dialog.innerHTML='<header><strong>移动到专辑</strong><button type="button" data-close aria-label="关闭">×</button></header><p role="status">正在读取专辑…</p><input type="search" data-album-search placeholder="搜索专辑名称" aria-label="搜索目标专辑"><div data-albums></div>';
  doc.body.append(dialog);if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');
  const current=dialog;
  current.querySelector('[data-close]').onclick=()=>{current.remove();if(dialog===current)dialog=null;};
  current.addEventListener('cancel',()=>{current.remove();if(dialog===current)dialog=null;});
  try{
   const boards=await albums(origin);
   if(dialog!==current||origin!==getPage())return;
   current.querySelector('p').textContent=boards.length?'点击目标专辑立即移动，账号收藏会保留。':'没有可用专辑，请先在收藏页新建专辑。';
   let recent=[];try{recent=JSON.parse(doc.defaultView.localStorage.getItem('av-xhs-recent-albums')||'[]');if(!Array.isArray(recent))recent=[];}catch{}
   const sorted=[...boards].sort((a,b)=>{const rank=id=>recent.includes(id)?recent.indexOf(id):-1;return (rank(a.id)<0?99:rank(a.id))-(rank(b.id)<0?99:rank(b.id));});
   current.querySelector('[data-album-search]').oninput=event=>{
    const query=event.target.value.trim().toLocaleLowerCase();
    for(const button of current.querySelectorAll('[data-albums] button'))button.hidden=!button.dataset.title.toLocaleLowerCase().includes(query);
   };
   if(createAlbum){
    const form=doc.createElement('form');form.innerHTML='<input name="name" maxlength="20" placeholder="新专辑名称" aria-label="新专辑名称" required><button type="submit">新建专辑</button>';
    form.onsubmit=async event=>{event.preventDefault();const name=form.querySelector('input').value.trim();if(!name)return;
     const button=form.querySelector('button');button.disabled=true;
     try{await createAlbum(name,origin);await pickAlbum(items);}catch(error){current.querySelector('p').textContent=error.message;button.disabled=false;}
    };current.append(form);
   }
   for(const board of sorted){
    if(!board.id||board.id==='all'||board.pending||board.unresolved||board.id===origin.boardId)continue;
    const button=doc.createElement('button');button.type='button';button.dataset.title=board.title||'未命名专辑';button.textContent=(recent.includes(board.id)?'最近 · ':'')+button.dataset.title;
    button.onclick=async()=>{
     if(busy||origin!==getPage())return;
     try{doc.defaultView.localStorage.setItem('av-xhs-recent-albums',JSON.stringify([board.id,...recent.filter(id=>id!==board.id)].slice(0,6)));}catch{}
     for(const target of current.querySelectorAll('[data-albums] button'))target.disabled=true;
     current.querySelector('p').textContent=`正在移动 ${items.length} 条到「${board.title||'目标专辑'}」，等待平台核验…`;
     current.setAttribute('aria-busy','true');
     if(moveTask){current.remove();dialog=null;moveTask(items,board,origin);return;}
     const result=await run('move',items,board.id);
     if(dialog!==current)return;
     current.setAttribute('aria-busy','false');
     if(result?.success===items.length){current.remove();dialog=null;return;}
     current.querySelector('p').textContent=`移动成功 ${result?.success||0} 条，失败 ${result?.failed||items.length} 条：${result?.error||'目标专辑尚未确认收到笔记，可重试失败项。'}`;
     for(const target of current.querySelectorAll('[data-albums] button'))target.disabled=false;
     // 部分成功后只重试失败项，避免已成功的笔记再次被移动置顶。
     items=items.filter(item=>selected.has(xhsNoteId(item)));
    };
    current.querySelector('[data-albums]').append(button);
   }
  }catch(error){if(dialog===current)current.querySelector('p').textContent=error.message||'读取专辑失败';}
 }
 root.addEventListener('pointerdown',event=>{
  cancelHold();suppressClick=false;
  if(event.button!==0||busy||!isActive()||getPage()?.platform!=='xiaohongshu'||event.target.closest('button,a,input,audio'))return;
  const card=event.target.closest('.model-card[data-pid]'),item=itemOf(card);if(!item)return;
  start={x:event.clientX,y:event.clientY};
  timer=setTimeout(()=>{cancelHold();suppressClick=true;begin(item);},550);
 });
 root.addEventListener('pointermove',event=>{if(start&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>8)cancelHold();});
 for(const type of ['pointerup','pointercancel','pointerleave','dragstart'])root.addEventListener(type,cancelHold);
 root.addEventListener('click',event=>{
  const card=event.target.closest('.model-card[data-pid]');if(!card||!active)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(suppressClick){suppressClick=false;return;}if(busy)return;
  const item=itemOf(card);if(!item)return;const id=xhsNoteId(item);
  if(selected.has(id))selected.delete(id);else selected.set(id,item);paint();
 },true);
 bar.addEventListener('click',event=>{
  const action=event.target.closest('[data-bulk]')?.dataset.bulk;if(!action||busy)return;
  if(action==='exit'){exit();return;}
  if(action==='all'){for(const card of cards()){const item=itemOf(card);if(item)selected.set(xhsNoteId(item),item);}paint();return;}
  if(action==='move'){void pickAlbum([...selected.values()]);return;}
  if(action==='organize'){organize?.([...selected.values()]);return;}
  void run(action);
 });
 doc.addEventListener('keydown',event=>{if(event.key==='Escape'&&active&&!busy&&!dialog)exit();});
 return {sync,begin,selectedItems:()=>[...selected.values()],move:item=>pickAlbum([item]),download:item=>run('download',[item])};
}
