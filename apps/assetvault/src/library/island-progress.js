// 通用灵动岛进度胶囊：业务只发事件，视觉、节奏与槽位排布全在这里。
// panel.dispatchEvent(new CustomEvent('island-progress', {detail:{...}}))
// detail:
//   id         任务标识，同一 id 反复发就是更新同一任务；默认 'default'
//   state      'running'（默认）| 'done' | 'hidden'（hidden 只移除自己这条）
//   name       左侧应用名，默认 AssetVault
//   label      进度文字
//   value      0..1 的真实进度，或 'rolling'（0→90% 缓动，等 done 跳 100）
//   doneLabel  完成态文字，默认「已完成」
//   action     右侧按钮 {label, onClick}
//   icon       自定义图标 SVG；done 未给时自动换对勾
// 并排常驻：借鉴岛仔 bar_layout 的固定槽位思路，最多 4 条同屏、不轮播，超出折叠成 +N；
// 正在跑的任务优先占位，完成的任务停留几秒后自己退场。
// 只认 island 模式；小红书 dock 显示时 CSS 自动让位，两边不会叠。
const EVENT='island-progress';
const ROLL_CAP=0.9;
const TICK_MS=120;        // 统一节拍：滚动进度与过期清理都靠它
const DONE_HOLD_MS=5200;  // 完成态停留时长
const MAX_TASKS=8;        // 防御：异常调用别把表撑爆
const MAX_SLOTS=4;        // 同屏槽位上限，超出的折叠成 +N
const BOLT='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>';
const CHECK='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"/></svg>';
const clamp=v=>Math.max(0,Math.min(1,v));

export function showIslandProgress(detail){
 const panel=document.getElementById('search-panel');
 if(!panel)return false;
 panel.dispatchEvent(new CustomEvent(EVENT,{detail:detail||{}}));
 return true;
}
export function hideIslandProgress(id){return showIslandProgress({id,state:'hidden'});}

export function initIslandProgress(panel,{now=Date.now,setTimer=(fn,ms)=>setInterval(fn,ms),clearTimer=id=>clearInterval(id)}={}){
 if(!panel||panel.dataset.progressReady)return;
 panel.dataset.progressReady='1';
 const pill=document.createElement('div');
 pill.className='island-progress-pill';
 pill.hidden=true;
 pill.setAttribute('role','status');
 pill.setAttribute('aria-live','polite');
 const slots=document.createElement('span');
 slots.className='ipp-slots';
 const more=document.createElement('span');
 more.className='ipp-more';
 more.hidden=true;
 pill.append(slots,more);
 panel.append(pill);

 const reduced=globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)');
 const tasks=new Map();      // id -> task，Map 保留插入顺序，槽位就按这个顺序排
 const nodes=new Map();      // id -> 已建好的槽位节点，更新时只改文字，不重建
 let focusId='';             // 最近更新的那条：只有它显示 action 按钮，宽度才收得住
 let ticker=0,hovering=false;

 const progressOf=task=>task.state==='done'?1:(Number.isFinite(task.progress)?clamp(task.progress):0);

 // 业务只发事件，节点在这里建一次；action 的点击回调每次现读 task.action，换回调不用重建节点。
 const nodeFor=id=>{
  const cached=nodes.get(id);
  if(cached)return cached;
  const slot=document.createElement('span');
  slot.className='ipp-slot';
  const icon=document.createElement('span');icon.className='ipp-icon';
  const name=document.createElement('span');name.className='ipp-name';
  const label=document.createElement('span');label.className='ipp-label';
  const pct=document.createElement('span');pct.className='ipp-pct';
  const action=document.createElement('button');
  action.type='button';action.className='ipp-action';action.hidden=true;
  const track=document.createElement('span');track.className='ipp-track';
  const fill=document.createElement('i');
  track.append(fill);
  slot.append(icon,name,label,pct,action,track);
  action.addEventListener('click',()=>{
   const task=tasks.get(id),fn=task?.action?.onClick;
   if(typeof fn==='function')fn();
  });
  slot.classList.add('ipp-enter');
  slot.addEventListener('animationend',()=>slot.classList.remove('ipp-enter'),{once:true});
  const node={slot,icon,name,label,pct,action,track,fill};
  nodes.set(id,node);
  return node;
 };

 const paint=(node,task)=>{
  const pct=Math.round(progressOf(task)*100);
  node.pct.textContent=pct+'%';
  node.fill.style.width=pct+'%';
 };

 const apply=(node,task)=>{
  node.slot.dataset.state=task.state;
  node.icon.innerHTML=task.icon||(task.state==='done'?CHECK:BOLT);
  node.name.textContent=task.name||'AssetVault';
  node.label.textContent=task.state==='done'?(task.doneLabel||'已完成'):(task.label||'');
  const act=task.action&&task.id===focusId?task.action:null;
  node.action.hidden=!act;
  if(act){
   node.action.textContent=act.label||'导出';
   node.action.setAttribute('aria-label',`${task.state==='done'?(task.doneLabel||'已完成'):(task.label||'')} ${act.label||'导出'}`.trim());
  }
  node.slot.title=[task.name||'AssetVault',task.state==='done'?(task.doneLabel||'已完成'):(task.label||'')].filter(Boolean).join(' · ');
  paint(node,task);
 };

 // 槽位数决定岛体目标宽度：改的是面板 class，宽度仍由 search-island 的弹簧逐帧积分。
 const syncWidth=count=>{
  for(const size of [2,3,4])panel.classList.toggle(`island-tasks-${size}`,count===size);
 };

 const clearSlots=()=>{
  for(const node of nodes.values())node.slot.remove();
  nodes.clear();
 };

 const render=()=>{
  const all=[...tasks.values()];
  if(!all.length){
   pill.hidden=true;more.hidden=true;
   clearSlots();
   delete pill.dataset.state;
   pill.removeAttribute('data-multi');
   syncWidth(0);
   return;
  }
  // 超上限时先丢完成态，别把还在跑的任务挤下线
  const visible=all.length>MAX_SLOTS
   ?[...all.filter(task=>task.state!=='done'),...all.filter(task=>task.state==='done')].slice(0,MAX_SLOTS)
   :all;
  pill.hidden=false;
  visible.forEach((task,index)=>{
   const node=nodeFor(task.id);
   if(slots.children[index]!==node.slot)slots.insertBefore(node.slot,slots.children[index]||null);
   apply(node,task);
  });
  while(slots.children.length>visible.length)slots.lastElementChild.remove();
  for(const id of [...nodes.keys()])if(!visible.some(task=>task.id===id))nodes.delete(id);
  const folded=all.length-visible.length;
  more.hidden=folded<=0;
  if(folded>0){
   const names=all.filter(task=>!visible.includes(task)).map(task=>task.state==='done'?(task.doneLabel||'已完成'):(task.label||task.id));
   more.textContent=`+${folded}`;
   more.title=names.join(' · ');
   more.setAttribute('aria-label',`还有 ${folded} 项任务：${names.join('、')}`);
  }
  if(visible.length>1)pill.setAttribute('data-multi','');else pill.removeAttribute('data-multi');
  // 单条时把状态挂回胶囊本身，沿用原来的整条绿色完成态
  if(visible.length===1)pill.dataset.state=visible[0].state;
  else delete pill.dataset.state;
  syncWidth(visible.length);
 };

 const stopTicker=()=>{if(ticker){clearTimer(ticker);ticker=0;}};

 const tick=()=>{
  if(!tasks.size){stopTicker();render();return;}
  const stamp=now();
  let dirty=false;
  for(const [id,task] of [...tasks]){
   if(task.state==='done'&&task.expire&&stamp>=task.expire&&!hovering){
    tasks.delete(id);
    if(focusId===id)focusId='';
    dirty=true;
    continue;
   }
   if(task.state==='running'&&task.rolling&&!reduced?.matches){
    task.progress=Math.min(ROLL_CAP,task.progress+Math.max(0.006,(ROLL_CAP-task.progress)*0.09));
    if(task.progress>=ROLL_CAP)task.rolling=false;
    dirty=true;
   }
  }
  if(dirty)render();
  if(!tasks.size)stopTicker();
 };

 const ensureTicker=()=>{if(!ticker)ticker=setTimer(tick,TICK_MS);};

 const upsert=detail=>{
  const id=String(detail.id||'default');
  const state=detail.state||'running';
  const existing=tasks.get(id);
  if(state==='hidden'){
   if(!existing)return;
   // 完成态正在展示时忽略收岛请求：业务侧常在同一批回调里先发 done 再发 hidden，
   // 直接删会让绿色完成态一闪就没，反正它自己会过期。
   if(existing.state==='done')return;
   tasks.delete(id);
   if(focusId===id)focusId='';
   render();
   if(!tasks.size)stopTicker();
   return;
  }
  let task=existing;
  if(!task){
   if(tasks.size>=MAX_TASKS){
    const oldest=tasks.keys().next().value;
    tasks.delete(oldest);
    if(focusId===oldest)focusId='';
   }
   task={id,state:'running',progress:0,rolling:false,name:'AssetVault'};
   tasks.set(id,task);
  }
  task.state=state;
  if(detail.name!==undefined)task.name=detail.name;
  if(detail.label!==undefined)task.label=detail.label;
  if(detail.doneLabel!==undefined)task.doneLabel=detail.doneLabel;
  if(detail.action!==undefined)task.action=detail.action;
  if(detail.icon!==undefined)task.icon=detail.icon;
  // 最近更新的一条接管焦点：用来决定哪个槽位露 action，同时保证新任务一定在可见槽位里
  focusId=id;
  if(state==='done'){
   task.rolling=false;
   task.progress=1;
   task.expire=now()+DONE_HOLD_MS;
   render();
   ensureTicker();
   return;
  }
  task.expire=0;
  const value=detail.value;
  if(value==='rolling'){
   // 减弱动画时不做缓动爬升，直接显示上限，否则会一直停在 0%
   if(!task.rolling){task.rolling=true;task.progress=reduced?.matches?ROLL_CAP:0;}
  }else if(Number.isFinite(value)){
   task.rolling=false;
   task.progress=clamp(value);
  }
  render();
  ensureTicker();
 };

 // 悬停时先别让完成态过期，不然要点按钮那一瞬间可能就退场了
 pill.addEventListener('mouseenter',()=>{hovering=true;});
 pill.addEventListener('mouseleave',()=>{hovering=false;});
 panel.addEventListener(EVENT,event=>upsert(event.detail||{}));
 panel.addEventListener('search-motion-state',event=>{if(event.detail.reset)upsert({id:'search',state:'hidden'});});
}
