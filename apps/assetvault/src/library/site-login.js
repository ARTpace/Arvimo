// 图站登录入口：把「开一个可见登录窗口 → 轮询到窗口关闭 → 回来重跑刚才那一次解析」
// 收成一处，登录入口出现在几个地方（展示区空状态卡 / 解析失败卡 / 结果工具条）都调它。
//
// 为什么不各自内联一段：登录窗口可能开很久（扫码、过人机验证），「窗口还开着吗」这件事
// 只能靠轮询问服务端；每加一个入口就复制一遍 POST + 轮询，早晚会长成几套不一致的行为。
//
// 两条登录通道，优先第一条：
//   1. **工具内扫码**（site-login-qr.js）：二维码直接画在弹窗里，手机扫完就登上了，不用开窗口；
//   2. **可见浏览器窗口**：站点没登记二维码通道、或后台读不出码时的老路。
// 两条都遵守同一个对外契约：登录完成时调 onClosed，调用方据此原地重跑刚才那次解析。
//
// 服务端约定（见 server/browser-session.mjs）：
//   POST /api/browser/login {platform} → 打开可见窗口，窗口里每 2.5 秒同步一次 cookie
//   GET  /api/browser/login            → {open:boolean}
// 用户关掉窗口就等于「登录完成」（不需要点任何「完成」键），所以轮询到 open:false 再重试。
import {openQrLogin} from './site-login-qr.js';
const POLL_MS = 2500;
// 一轮登录最长等 15 分钟：超过就当作「这次不登了」，别让定时器在后台永远转。
const MAX_WAIT_MS = 15 * 60 * 1000;

/**
 * 打开某个图站的登录入口，并在登录完成后回调。
 * 先试工具内扫码（二维码画在弹窗里），站点没这条通道或用户选了备用再走可见浏览器窗口。
 * @param {string} platform 图站 id（也是服务端 PICTURE_LOGIN_URLS 的键）
 * @param {{onClosed?:() => void, toast?:(message:string)=>void}} options
 * @returns {Promise<boolean>} 登录流程是否正常走完（打开失败会抛错，由调用方 toast）
 */
export async function openSiteLogin(platform,{onClosed,toast}={}){
 if(!platform)return false;
 if(await qrLoginable(platform)){
  const result=await openQrLogin(platform,{toast,onDone:()=>onClosed?.()});
  if(result==='fallback')return openSiteLoginWindow(platform,{onClosed,toast});
  return result==='done';
 }
 return openSiteLoginWindow(platform,{onClosed,toast});
}

/** 可见浏览器窗口那条老路：登录（或完成验证）后关掉窗口，cookie 自动保存。 */
async function openSiteLoginWindow(platform,{onClosed,toast}={}){
 const response=await fetch('/api/browser/login',{
  method:'POST',
  headers:{'Content-Type':'application/json','x-sfx-local':'1'},
  body:JSON.stringify({platform}),
 });
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.error||'打开登录窗口失败');
 toast?.('已打开登录窗口：登录（或完成验证）后直接关掉窗口，cookie 会自动保存');
 const started=Date.now();
 let timer=0;
 const poll=async()=>{
  let open=false;
  try{
   const status=await fetch('/api/browser/login',{headers:{'x-sfx-local':'1'}});
   open=Boolean((await status.json())?.open);
  }catch{ open=false; }
  // 还开着（且没超时）就继续等；窗口没了 = 用户登完了。
  if(open&&Date.now()-started<MAX_WAIT_MS)return;
  clearInterval(timer);
  onClosed?.();
 };
 timer=setInterval(()=>{poll().catch(()=>{});},POLL_MS);
 return true;
}

/**
 * 绑一颗「登录」按钮：点一下开窗口，窗口关掉后跑 callback。
 * 按钮在等待期间禁用，避免连点开出第二个窗口；失败时立刻恢复可点并把原因说出来。
 */
const bareHost=value=>String(value||'').replace(/^\./,'').toLowerCase().replace(/^www\./,'');
const sameSite=(cookieHost,cardHost)=>{
 const a=bareHost(cookieHost),b=bareHost(cardHost);
 return !!a&&!!b&&(a===b||a.endsWith('.'+b)||b.endsWith('.'+a));
};

/** 给登录键标上当前站点的登录态：ok 已登录，have 只有 cookie，warn 明确未登录。 */
export async function markSiteLogin(button,host){
 if(!button||!host)return;
 try{
  const response=await fetch('/api/browser/cookies',{headers:{'x-sfx-local':'1'}});
  if(!response.ok)return;
  const data=await response.json();
  const rows=(data.hosts||[]).filter(row=>sameSite(row.domain,host));
  const known=rows.some(row=>row.login===true)?true:(rows.some(row=>row.login===false)?false:null);
  const count=rows.reduce((sum,row)=>sum+Number(row.count||0),0);
  button.dataset.state=known===true?'ok':known===false&&count?'warn':count?'have':'';
  const name=button.dataset.label||'这个站';
  button.title=known===true?`${name} 已登录，点一下可换账号`:count?`${name} 还没确认登录，点一下登录`:`登录 ${name}`;
 }catch{/* 登录态读不到就保持默认可点 */}
}

export function bindSiteLogin(button,platform,{onClosed,toast}={}){
 if(!button)return;
 button.onclick=async()=>{
  button.disabled=true;
  // 登录流程结束（扫码完 / 窗口关掉）才恢复可点，并把焦点还给这颗键：
  // 键盘用户不该被丢在一个已经消失的弹窗上。wait 期间保持禁用，避免连点开出第二路登录。
  const restore=()=>{button.disabled=false;button.focus?.();};
  try{
   await openSiteLogin(platform,{onClosed:()=>{restore();onClosed?.();},toast});
  }catch(error){
   restore();
   toast?.(error.message||'打开登录窗口失败');
  }
 };
}

// ── 平台菜单里的账号登录（2026-11-18）──────────────────────────────────────────
// 平台下拉每一项右侧的「登录」图标靠这两个函数：先问服务端哪些平台登记了登录入口
// （权威名单在 server/picture-sites.mjs 的 PICTURE_LOGIN_URLS），再看 cookie 仓判断是否已登录。
// 不在前端硬编码名单，否则新接一个站要改两处、迟早对不上。

let targetCache = null;
let qrCache = null;

/** 能「工具内扫码登录」的平台 id。读不到就返回空表，登录入口退回可见窗口，不会卡住用户。 */
export async function qrLoginSites(){
 if(qrCache)return qrCache;
 try{
  const response=await fetch('/api/browser/logins',{headers:{'x-sfx-local':'1'}});
  if(!response.ok)throw new Error('登录入口读取失败');
  const data=await response.json().catch(()=>({}));
  if(!targetCache)targetCache=data?.platforms||null;
  qrCache=Array.isArray(data?.qr)?data.qr:[];
 }catch{ qrCache=null; }
 return qrCache||[];
}

async function qrLoginable(platform){
 return (await qrLoginSites()).includes(platform);
}

/** 平台 → 登录入口地址。成功后整页复用；失败不缓存，下次调用再试。 */
export async function loginTargets(){
 if(targetCache)return targetCache;
 try{
  const response=await fetch('/api/browser/logins',{headers:{'x-sfx-local':'1'}});
  if(!response.ok)throw new Error('登录入口读取失败');
  targetCache=(await response.json())?.platforms||{};
 }catch{ targetCache=null; }
 return targetCache||{};
}

/**
 * 各平台当前登录态：'ok' 已登录、'have' 有 cookie 但站点没确认、不出现＝未登录。
 * 判定口径与 markSiteLogin 一致：同一站点域下存在 login===true 的 cookie 记录即算已登录。
 * 读不到 cookie 仓时返回空表（菜单就不显示登录标识，而不是乱标）。
 */
export async function loginStates(){
 const targets=await loginTargets();
 const ids=Object.keys(targets);
 const out={};
 if(!ids.length)return out;
 let rows=[];
 try{
  const response=await fetch('/api/browser/cookies',{headers:{'x-sfx-local':'1'}});
  if(!response.ok)return out;
  rows=(await response.json())?.hosts||[];
 }catch{ return out; }
 for(const id of ids){
  let host='';
  try{ host=new URL(targets[id]).hostname; }catch{ continue; }
  const hit=rows.filter(row=>sameSite(row.domain,host));
  if(!hit.length)continue;
  out[id]=hit.some(row=>row.login===true)?'ok':'have';
 }
 return out;
}
