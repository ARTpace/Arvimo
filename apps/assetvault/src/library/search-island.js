const MODE_KEY='av-search-layout';

export function showIslandNotice(text,retry){
 const panel=document.getElementById('search-panel');
 if(!panel||panel.hidden||panel.closest('.search-sticky')?.dataset.searchLayout!=='island')return false;
 panel.dispatchEvent(new CustomEvent('search-island-notice',{detail:{text,retry}}));
 return true;
}

// ponytail: move the existing panel, never clone its inputs or business handlers.
export function initSearchIsland(panel,{storage}={}){
 if(!panel||panel.dataset.islandReady)return;
 panel.dataset.islandReady='1';
 const doc=panel.ownerDocument,form=panel.querySelector('#asset-search-form');
 const input=panel.querySelector('#asset-query'),search=panel.querySelector('#search-button');
 const sticky=panel.closest('.search-sticky');
 if(!form||!input||!search||!sticky)return;
 const slot=doc.createElement('div');slot.className='search-island-slot';
 panel.before(slot);slot.append(panel);
 const toggle=panel.querySelector('#search-layout-toggle');
 if(!toggle)return;
 toggle.setAttribute('aria-controls',panel.id);
 const status=doc.createElement('div');status.className='search-island-status';
 status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;
 panel.append(status);
 const notice=doc.createElement('div');notice.className='search-island-task search-island-notice';notice.hidden=true;
 const noticeText=doc.createElement('span');noticeText.setAttribute('role','status');
 const retryButton=doc.createElement('button');retryButton.type='button';retryButton.dataset.taskPause='';retryButton.textContent='重试';
 notice.append(noticeText,retryButton);panel.append(notice);
 let noticeTimer;
 panel.addEventListener('search-island-notice',({detail:{text,retry}})=>{
  if(!notice.hidden&&!retryButton.hidden&&!retry)return;
  clearTimeout(noticeTimer);
  notice.hidden=false;
  noticeText.textContent=text;
  retryButton.hidden=!retry;
  retryButton.disabled=false;
  retryButton.onclick=retry?async()=>{
   retryButton.disabled=true;
   try{if(await retry()!==false&&retryButton.onclick===runRetry)notice.hidden=true;}
   finally{if(retryButton.onclick===runRetry)retryButton.disabled=false;}
  }:null;
  const runRetry=retryButton.onclick;
  noticeTimer=setTimeout(()=>{notice.hidden=true;},retry?8000:3500);
 });
 const line=doc.createElement('button');line.type='button';line.className='island-rest-line';
 line.setAttribute('aria-label','展开搜索');line.title='展开搜索';
 line.addEventListener('click',()=>{
  clearTimeout(collapseTimer);
  panel.classList.add('island-open');
  input.focus();
 });
 const field=panel.querySelector('.search-field');
 if(field)field.insertBefore(line,field.querySelector('.global-search'));
 else form.prepend(line);
 const searchLabel=doc.createElement('span');searchLabel.className='search-button-label';
 // Keep the original submit button and its icon; only give its existing text a styling hook.
 for(const node of [...search.childNodes])if(node.nodeType===3)searchLabel.append(node);
 search.append(searchLabel);search.setAttribute('aria-label','搜索 / 解析');
 let island=false,requestedIsland=false,modeRevision=0,modeTransition=null;
 const modeAnimations=new Map();
 const reduced=doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
 // 宽度弹簧：CSS 过渡一旦启动就锁死参数，中途反向只能重新计时，速度也丢。
 // 这里每帧积分一次：展开欠阻尼（允许过冲），收起临界阻尼（干脆不回弹），
 // 目标变了只换 target、保留当前速度 —— 所以展开到一半收手会顺着惯性拐弯，不会顿一下。
 const ISLAND_WIDTH={base:320,near:332,hover:340,notice:460,open:720,tasks:{2:470,3:560,4:650}};
 // 悬停意图：停留 200ms 才展开（不抢焦点，输入法不会弹），期间先胀大做预告；离开 120ms 就收。
 const HOVER_INTENT=200,LEAVE_DELAY=120;
 const SPRING_OPEN={k:330,zeta:.70},SPRING_CLOSE={k:620,zeta:1};
 let springX=0,springV=0,springTarget=0,springFrame=0,springLast=0,springSlot=null,springMax=0;
 const slotWatch=doc.defaultView?.ResizeObserver?new doc.defaultView.ResizeObserver(()=>syncIslandWidth(true)):null;
 function watchIslandSlot(){
  const box=panel.parentElement;
  if(!slotWatch||!box||box===springSlot)return false;
  if(springSlot)slotWatch.unobserve(springSlot);
  springSlot=box;slotWatch.observe(box);
  return true;
 }
 function islandMaxWidth(){
  const box=panel.parentElement;
  return Math.max(180,box?.clientWidth||doc.documentElement.clientWidth||360);
 }
 function islandTargetWidth(){
  const max=springMax||islandMaxWidth();
  if(panel.classList.contains('island-open'))return Math.min(ISLAND_WIDTH.open,max);
  // 进度槽位在胶囊里并排，条数越多岛体越宽；class 由 island-progress 维护，面板的 MutationObserver 会跟着重算。
  for(const size of [4,3,2])if(panel.classList.contains(`island-tasks-${size}`))return Math.min(ISLAND_WIDTH.tasks[size],max);
  if(panel.classList.contains('island-busy')||panel.classList.contains('island-fail'))return Math.min(ISLAND_WIDTH.notice,max);
  if(panel.classList.contains('island-hover'))return Math.min(ISLAND_WIDTH.hover,max);
  return Math.min(panel.classList.contains('island-near')?ISLAND_WIDTH.near:ISLAND_WIDTH.base,max);
 }
 function paintIslandWidth(){
  panel.style.width=`${springX.toFixed(2)}px`;
 }
 function springTick(now){
  springFrame=0;
  const dt=Math.min(Math.max((now-(springLast||now))/1000,0),.1);
  springLast=now;
  const cfg=springTarget>springX?SPRING_OPEN:SPRING_CLOSE;
  const omega=Math.sqrt(cfg.k),damp=2*cfg.zeta*omega;
  // 子步长 ≤1/480 s：30 Hz 与 144 Hz 走同一条轨迹，掉一帧也不会一步跨太远。
  const steps=Math.min(48,Math.max(1,Math.ceil(dt*480))),h=dt/steps;
  for(let i=0;i<steps;i++){
   springV+=(-cfg.k*(springX-springTarget)-damp*springV)*h;
   springX+=springV*h;
  }
  // 每帧只写 width，不再读布局（容器宽度缓存在 springMax，尺寸变化时刷新）。
  const max=springMax||springX;
  if(springX>max){springX=max;springV=0;}
  else if(springX<0){springX=0;springV=0;}
  paintIslandWidth();
  // 收敛阈值按目标宽度取相对值（2% 位置 / 2%·宽度每秒），大小屏停下来的手感一致。
  const eps=Math.max(.35,springTarget*.002);
  if(Math.abs(springTarget-springX)<eps&&Math.abs(springV)<Math.max(6,springTarget*.02)){springX=springTarget;springV=0;paintIslandWidth();return;}
  springFrame=doc.defaultView.requestAnimationFrame(springTick);
 }
 function syncIslandWidth(immediate){
  // 换了容器（预览借用 / 还回首页）就直接跳到位，别让弹簧做一次横跨屏幕的滑行。
  const moved=watchIslandSlot();
  if(panel.closest('.search-sticky')?.dataset.searchLayout!=='island'){
   if(springFrame)doc.defaultView.cancelAnimationFrame(springFrame);
   springFrame=0;springX=0;springV=0;
   panel.style.removeProperty('width');
   return;
  }
  springMax=islandMaxWidth();
  springTarget=islandTargetWidth();
  if(immediate||moved||reduced?.matches||doc.hidden){
   if(springFrame)doc.defaultView.cancelAnimationFrame(springFrame);
   springFrame=0;springX=springTarget;springV=0;paintIslandWidth();
   return;
  }
  if(!springX)springX=springTarget;
  if(!springFrame){springLast=0;springFrame=doc.defaultView.requestAnimationFrame(springTick);}
 }
 new MutationObserver(()=>syncIslandWidth(false)).observe(panel,{attributes:true,attributeFilter:['class']});
 // 预览借用 / 还回同一个岛时父容器会变，类名不一定变，这里给个明确的重新定宽入口。
 panel.addEventListener('search-island-relayout',()=>syncIslandWidth(true));
 doc.defaultView?.addEventListener?.('resize',()=>syncIslandWidth(true));
 reduced?.addEventListener?.('change',()=>syncIslandWidth(true));
 function stopModeMotion(){
  modeTransition?.skipTransition();
  for(const animation of [...modeAnimations.values()])animation.cancel();
  modeAnimations.clear();sticky.classList.remove('search-layout-morphing');delete sticky.dataset.layoutMotion;
 }
 function commitMode(next,event){
  setMode(next);
  if(event.detail)toggle.blur();
  try{storage?.setItem(MODE_KEY,next);}catch{}
 }
 function switchMode(event){
  const next=requestedIsland?'normal':'island';requestedIsland=next==='island';
  const revision=++modeRevision;
  // Capture the old presentation before changing display/layout, so its controls don't hard-cut.
  if(doc.startViewTransition&&!reduced?.matches&&!doc.hidden){
   stopModeMotion();
   doc.documentElement.dataset.searchLayoutTransition='true';
   const transition=doc.startViewTransition(()=>{
    if(revision===modeRevision)commitMode(next,event);
   });
   modeTransition=transition;
   const finish=()=>{
    if(modeTransition!==transition)return;
    modeTransition=null;delete doc.documentElement.dataset.searchLayoutTransition;
   };
   transition.finished.then(finish,finish);
   return;
  }
  const nodes=[panel,doc.getElementById('content-kind-tabs'),doc.getElementById('library-view')].filter(node=>node?.animate);
  const moving=!reduced?.matches&&!doc.hidden;
  // Read the currently displayed geometry before cancelling an interrupted transition.
  const starts=moving?nodes.map(node=>node.getBoundingClientRect()):[];
  stopModeMotion();
  sticky.classList.add('search-layout-morphing');
  commitMode(next,event);
  const ends=moving?nodes.map(node=>node.getBoundingClientRect()):[];
  nodes.forEach((node,index)=>{
   const from=starts[index],to=ends[index];
   if(!from?.width||!from.height||!to?.width||!to.height)return;
   const scale=node===panel?` scale(${from.width/to.width},${from.height/to.height})`:'';
   const animation=node.animate([
    {transform:`translate(${from.left-to.left}px,${from.top-to.top}px)${scale}`,transformOrigin:'0 0'},
    {transform:'none',transformOrigin:'0 0'},
   ],{duration:island?440:520,easing:'cubic-bezier(.22,.8,.2,1)'});
   modeAnimations.set(node,animation);
   const finish=()=>{
    if(modeAnimations.get(node)!==animation)return;
    modeAnimations.delete(node);
    if(!modeAnimations.size){sticky.classList.remove('search-layout-morphing');delete sticky.dataset.layoutMotion;}
   };
   animation.onfinish=finish;animation.oncancel=finish;
  });
  if(modeAnimations.size)sticky.dataset.layoutMotion='true';
  else sticky.classList.remove('search-layout-morphing');
 }
 // 灵动岛下把模式轨并进结果标题行：左计数 / 中类别 / 右「每批条数 + 视图键」。
 // 搬的是原节点，不是副本 —— content-kind-tabs 的渲染器与事件都还挂在同一个 host 上；
 // 退出岛模式再放回搜索卡片上方，普通布局一个字节都不变。
 const tabs=doc.getElementById('content-kind-tabs');
 const heading=doc.querySelector('#library-view .library-heading');
 const headingRight=heading?.querySelector('.heading-right');
 const stickySlot=sticky.querySelector('.search-island-slot');
 const tabsHome=tabs&&heading&&headingRight&&stickySlot?{parent:sticky,next:stickySlot}:null;
 function placeTabs(inIsland){
  if(!tabsHome)return;
  if(inIsland){if(tabs.parentElement!==headingRight)headingRight.before(tabs);}
  else if(tabs.parentElement!==sticky)tabsHome.parent.insertBefore(tabs,tabsHome.next);
 }
 function setMode(value){
  island=value==='island';sticky.dataset.searchLayout=island?'island':'normal';
  placeTabs(island);
  toggle.title=island?'恢复完整搜索':'切换为灵动岛模式';
  toggle.setAttribute('aria-label',toggle.title);toggle.setAttribute('aria-pressed',String(island));
  syncIslandWidth(true);
 }
 let saved='normal';try{storage??=globalThis.localStorage;saved=storage?.getItem(MODE_KEY);}catch{}
 setMode(saved);
 requestedIsland=island;
 toggle.addEventListener('click',event=>{
  switchMode(event);
 });
 reduced?.addEventListener?.('change',()=>{if(reduced.matches)stopModeMotion();});
 doc.addEventListener('visibilitychange',()=>{if(doc.hidden)stopModeMotion();});
 let failTimer=0,collapseTimer=0;
 // 收起态带上「上一次搜的词」，比一句固定的「搜索完成」有信息量。
 let lastQuery='';
 form.addEventListener('submit',()=>{
  const value=input.value.trim().replace(/\s+/g,' ');
  lastQuery=value?value.slice(0,24):'';
  setTimeout(paintLine,0);
 },true);
 const theme=panel.querySelector('#theme-results');
 const bubble=panel.querySelector('#search-mascot-bubble');
 function paintLine(){
  // 预览弹窗借用同一个岛显示 AI 解析文案时，不让搜索状态把自己覆盖回去。
  const aiLine=panel.dataset.aiInsightLine;
  const hint=bubble?.classList.contains('show')?bubble.querySelector('.update-bubble-text')?.textContent?.trim():'';
  const last=lastQuery?`「${lastQuery}」`:'';
  const next=aiLine||(panel.classList.contains('island-busy')?status.textContent||`正在搜${last}…`:panel.classList.contains('island-fail')?doc.getElementById('scan-status')?.textContent?.trim()||status.textContent||'搜索未完成':hint||(last?`${last} · 点开继续`:'想找什么素材？告诉我吧'));
  if(line.textContent!==next){
   line.textContent=next;
   if(!reduced?.matches){
    line.getAnimations?.().forEach(animation=>animation.cancel());
    line.animate([{opacity:0,transform:'translateY(2px)'},{opacity:1,transform:'none'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});
   }
  }
  // The island already displays this text; repeating it in a tooltip covers the tabs.
  line.removeAttribute('title');
 }
 let hoverTimer=0,hoverHold=false;
 function wantsOpen(){
  return hoverHold||panel.contains(doc.activeElement)||!!panel.querySelector('.search-image-query:not([hidden])')||!!panel.querySelector('#filter-drawer:not([hidden])');
 }
 function scheduleCollapse(){
  clearTimeout(collapseTimer);
  collapseTimer=setTimeout(()=>{if(!wantsOpen())panel.classList.remove('island-open');},LEAVE_DELAY);
 }
 // 悬停意图：岛上停够 200ms 才自动展开，但不 focus 输入框（自绘面板没有焦点，Web 上抢焦点会弹输入法）；
 // 等待期间先给一点胀大做预告，所以「路过」不会突然张开一大片。
 panel.addEventListener('pointerenter',event=>{
  // 预览里借用同一个岛只展示解析文案，悬停别再把它张开成搜索框。
  if(panel.dataset.aiInsight||event.pointerType==='touch'||reduced?.matches)return;
  panel.classList.add('island-hover');
  clearTimeout(collapseTimer);clearTimeout(hoverTimer);
  if(panel.classList.contains('island-open'))return;
  hoverTimer=setTimeout(()=>{
   if(panel.dataset.aiInsight||!panel.matches(':hover'))return;
   hoverHold=true;
   panel.classList.add('island-open');
  },HOVER_INTENT);
 });
 panel.addEventListener('pointerleave',()=>{
  clearTimeout(hoverTimer);
  panel.classList.remove('island-hover');
  hoverHold=false;
  scheduleCollapse();
 });
 panel.addEventListener('focusin',event=>{
  if(event.target===input)panel.classList.add('island-open');
 });
 // 悬停展开时刻意不抢焦点（Web 上抢焦点会弹输入法），所以补两条兜底：
 // 点岛体空白就把光标交给输入框，直接敲字也不会被吞。
 panel.addEventListener('click',event=>{
  if(!panel.classList.contains('island-open')||doc.activeElement===input)return;
  if(event.target.closest?.('button,a,input,select,label,textarea,[contenteditable],[role="button"]'))return;
  input.focus();
 });
 panel.addEventListener('keydown',event=>{
  if(!panel.classList.contains('island-open')||event.isComposing)return;
  if(event.target===input||event.target.closest?.('input,textarea,select,[contenteditable]'))return;
  if(event.metaKey||event.ctrlKey||event.altKey||event.key.length!==1)return;
  event.preventDefault();
  input.focus();
  const start=input.selectionStart??input.value.length,end=input.selectionEnd??start;
  input.setRangeText(event.key,start,end,'end');
  input.dispatchEvent(new Event('input',{bubbles:true}));
 });
 // ponytail: use the existing slot for proximity feedback; never move the click targets.
 slot.addEventListener('pointermove',event=>{
  if(!island||event.pointerType==='touch'||reduced?.matches)return;
  const bounds=panel.getBoundingClientRect();
  const distance=Math.max(bounds.left-event.clientX,0,event.clientX-bounds.right);
  panel.classList.toggle('island-near',distance<56);
 });
 slot.addEventListener('pointerleave',()=>panel.classList.remove('island-near'));
 panel.addEventListener('focusout',scheduleCollapse);
 panel.addEventListener('search-motion-state',event=>{
  const {busy,reset,ok}=event.detail||{};
  panel.classList.toggle('island-busy',!!busy);
  if(busy)panel.classList.remove('island-fail');
  const terms=theme?[...theme.querySelectorAll('.theme-chip')].map(node=>node.dataset.term).filter(Boolean):[];
  status.hidden=!!reset;status.textContent=reset?'':busy?`正在搜 · ${(terms.length?terms:[input.value.trim()]).filter(Boolean).join(' / ')||'…'}`:ok?'搜索完成':'搜索未完成';
  clearTimeout(failTimer);
  if(!busy&&ok===false){panel.classList.add('island-fail');failTimer=setTimeout(()=>{panel.classList.remove('island-fail');paintLine();},2600);}
  paintLine();
 });
 input.addEventListener('input',()=>{if(!panel.classList.contains('island-busy')){status.hidden=true;paintLine();}});
 const watch=new doc.defaultView.MutationObserver(()=>paintLine());
 if(bubble)watch.observe(bubble,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
 const scan=doc.getElementById('scan-status'),grid=doc.getElementById('library-view');
 if(scan)watch.observe(scan,{childList:true,subtree:true,characterData:true});
 if(grid)watch.observe(grid,{childList:true});
 if(theme)watch.observe(theme,{childList:true});
 paintLine();
 doc.addEventListener('pointerdown',event=>{
  if(!island||!panel.contains(doc.activeElement)||panel.contains(event.target))return;
  if(event.target.closest('#history-pop,[data-picker-menu],#filter-drawer'))return;
  doc.activeElement?.blur();
 });
 // 主题词条从岛底滑出而不是硬闪：只做位移与透明度，不搬 DOM、不改高度（长高会盖住结果首行）。
 const breakdown=theme?.closest('#theme-breakdown');
 if(breakdown){
  let shown=!breakdown.hidden;
  const reveal=()=>{
   const now=!breakdown.hidden;
   if(now&&!shown&&!reduced?.matches&&!doc.hidden&&breakdown.offsetHeight){
    breakdown.getAnimations?.().forEach(animation=>animation.cancel());
    breakdown.animate([
     {opacity:0,transform:'translateY(-8px) scale(.985)'},
     {opacity:1,transform:'none'},
    ],{duration:280,easing:'cubic-bezier(.24,1.06,.32,1)'});
   }
   shown=now;
  };
  new MutationObserver(reveal).observe(breakdown,{attributes:true,attributeFilter:['hidden'],childList:true});
 }
 // Esc：直接收起再失焦，不用等 120ms 的离开延迟；岛被预览借用时让给弹窗自己处理。
 doc.addEventListener('keydown',event=>{
  if(event.isComposing||event.key!=='Escape')return;
  if(!island||panel.dataset.aiInsight||!panel.classList.contains('island-open'))return;
  if(doc.querySelector('dialog[open]'))return;
  if(!panel.contains(doc.activeElement)&&!panel.matches(':hover'))return;
  event.preventDefault();
  hoverHold=false;
  clearTimeout(collapseTimer);
  panel.classList.remove('island-open');
  doc.activeElement?.blur();
 });
 // ⌘/Ctrl+K：任何地方唤起岛（必要时先切到岛模式、带原有过渡）并聚焦输入框。
 doc.addEventListener('keydown',event=>{
  if(event.isComposing||(event.key!=='k'&&event.key!=='K'))return;
  if(!(event.metaKey||event.ctrlKey)||event.altKey||event.shiftKey)return;
  if(doc.querySelector('dialog[open]'))return;
  event.preventDefault();
  if(!island)switchMode({detail:1});
  hoverHold=true;
  panel.classList.add('island-open');
  input.focus();input.select();
 });
}
