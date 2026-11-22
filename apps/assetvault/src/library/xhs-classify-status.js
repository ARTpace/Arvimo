import {ORGANIZE_TITLE} from './organize-copy.js';
let timer,pending=false,last=0,state={},button;
const headers={'X-SFX-Local':'1'};
function paint(){
 if(!button?.isConnected)return;
 const running=['running','pausing'].includes(state.job?.status)||!!state.schedule?.busy;
 const scheduled=!!state.schedule?.enabled&&!state.schedule?.paused;
 button.classList.toggle('classify-running',running);
 button.classList.toggle('classify-scheduled',scheduled);
 button.setAttribute('aria-label',running?'整理中，查看任务':scheduled?'定时整理已开启':ORGANIZE_TITLE);
 button.title=running?'整理中，点击查看进度或暂停':scheduled?`定时整理已开启 · ${state.schedule.cycle||`每天 ${state.schedule.time||'09:00'}`}；点击查看设置`:state.schedule?.paused?'定时整理已暂停，点击查看原因':`${ORGANIZE_TITLE}：预览方案、查看任务及定时整理设置`;
}
async function refresh(){
 if(pending||!button?.isConnected||document.hidden)return;
 pending=true;
 try{const results=await Promise.all(['/api/xhs/classify/job','/api/xhs/classify/schedule'].map(async url=>{const r=await fetch(url,{headers});return r.ok?r.json():null;}));if(results[0])state.job=results[0].job;if(results[1])state.schedule=results[1];last=Date.now();paint();}catch{}finally{pending=false;}
}
export function mountClassifyStatus(node){
 button=node;clearInterval(timer);if(!node)return;
 paint();if(Date.now()-last>3000)void refresh();
 timer=setInterval(()=>void refresh(),5000);
}
if(typeof document!=='undefined')document.addEventListener('xhs-classify-status',event=>{
 if(event.detail?.job)state.job=event.detail.job;
 if(!event.detail?.job&&!event.detail?.schedule)void refresh();
 if(event.detail?.schedule)state.schedule=event.detail.schedule;
 paint();
});
