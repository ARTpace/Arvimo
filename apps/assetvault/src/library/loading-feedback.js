const installed=new WeakSet();
let activity;

/** ponytail: one pending counter; concurrent requests cannot hide each other's feedback. */
export function createLoadingActivity({show,hide,setTimer=setTimeout,clearTimer=clearTimeout}){
 let count=0,timer,shown=false,finishTimer;
 return {
  begin(label='正在加载…'){
   count++;clearTimer(finishTimer);
   if(!timer&&!shown)timer=setTimer(()=>{timer=null;if(count){shown=true;show(label);}},150);
   let ended=false;
   return ()=>{
    if(ended)return;ended=true;
    if(--count)return;
    clearTimer(timer);timer=null;
    // Allow the response's JSON and synchronous render to finish before fading out.
    finishTimer=setTimer(()=>{if(!count){shown=false;hide();}},180);
   };
  },
 };
}

export function foregroundRequest(input,base,recent){
 if(!recent)return false;
 try{
  const url=new URL(typeof input==='string'?input:input?.href||input?.url,base);
  if(url.origin!==new URL(base).origin||!url.pathname.startsWith('/api/'))return false;
  // Polling, heartbeats, thumbnail residency and autosave keep their existing local status.
  return !/\/(?:events|health|heartbeat|status|progress|image|video|audio|thumbnail|artflow-board)(?:\/|$)/.test(url.pathname)
   &&!/^\/api\/(?:downloads|canvas|boards\/sync)(?:\/|$)/.test(url.pathname);
 }catch{return false;}
}

export function trackLoading(work,label){
 const end=activity?.begin(label)||(()=>{});
 try{return Promise.resolve(work()).finally(end);}catch(error){end();return Promise.reject(error);}
}

/** User actions across all platform APIs share feedback; background polling stays quiet. */
export function bindLoadingFeedback(doc=document){
 if(installed.has(doc)||!doc.defaultView)return;
 activity=createLoadingActivity({
  show:label=>{doc.body.dataset.loadingStatus=label;},
  hide:()=>{delete doc.body.dataset.loadingStatus;},
 });
 let actionAt=-Infinity;
 const install=target=>{
  if(!target?.defaultView||installed.has(target))return;
  installed.add(target);
  const win=target.defaultView;
  const mark=()=>{actionAt=Date.now();};
  for(const event of ['pointerdown','keydown','change','submit','wheel'])target.addEventListener(event,mark,{capture:true,passive:true});
  const original=win.fetch;
  if(typeof original==='function')win.fetch=function(input,init){
   if(!foregroundRequest(input,win.location.href,Date.now()-actionAt<1800))return original.call(this,input,init);
   const end=activity.begin();
   try{return Promise.resolve(original.call(this,input,init)).finally(end);}catch(error){end();throw error;}
  };
  const frames=new WeakSet();
  const scan=node=>{
   if(node.nodeType!==1)return;
   for(const frame of [...(node.matches('iframe')?[node]:[]),...node.querySelectorAll('iframe')]){
    if(frames.has(frame))continue;frames.add(frame);
    const connect=()=>{try{install(frame.contentDocument);}catch{/* External frames keep their own loading UI. */}};
    frame.addEventListener('load',connect);connect();
   }
  };
  new win.MutationObserver(records=>{for(const record of records)record.addedNodes.forEach(scan);}).observe(target.documentElement,{childList:true,subtree:true});
  scan(target.documentElement);
 };
 install(doc);
}
