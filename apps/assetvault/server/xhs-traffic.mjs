export const isXhsRiskError=value=>/(?:登录|登陆)(?:状态)?.{0,4}(?:失效|过期|已退出)|(?:未|没有|需要|请先)登录|not logged in|验证码|人机|权限|频繁|频率|风控|账号.{0,6}异常|帐号.{0,6}异常|未授权|unauthori[sz]ed|forbidden|captcha|rate.?limit|(?:^|[^0-9a-f])(?:429|401|403|300011)(?:$|[^0-9a-f])/i.test(`${value?.code||value?.status||''} ${value?.message||value||''}`);
// 「登录失效」必须人工扫码；验证码/限流/403 这类是瞬时风控，等一会儿再试通常就好。
// 以前两种都永久置位，一次 429 就让后面所有小红书请求全部报错，用户看到的就是「同步一阵就再也同步不了」。
const LOGIN_LIKE=/(?:登录|登陆)(?:状态)?.{0,4}(?:失效|过期|已退出)|(?:未|没有|需要|请先)登录|not logged in|web_session|unauthori[sz]ed|(?:\b401\b)/i;
const RISK_COOLDOWN_MS=5*60*1000;
let reason='',at=0,kind='';
const expired=()=>reason&&kind==='risk'&&Date.now()-at>=RISK_COOLDOWN_MS;
export function assertXhsTraffic(){
 if(expired()){reason='';at=0;kind='';}
 if(reason)throw Error('小红书请求已暂停：'+reason+'。请确认账号正常后手动继续整理。');
}
export function stopXhsTraffic(value){
 const message=String(value?.message||value||'账号状态需确认');
 reason=message;at=Date.now();kind=LOGIN_LIKE.test(message)?'login':'risk';
}
export function resumeXhsTraffic(){reason='';at=0;kind='';}
/** paused / reason / kind(login|risk) / retryAt：前端据此决定是「等人扫码」还是「等一会儿自动重试」。 */
export function xhsTrafficStatus(){
 if(expired()){reason='';at=0;kind='';}
 return {paused:!!reason,reason,kind,retryAt:reason&&kind==='risk'?at+RISK_COOLDOWN_MS:0};
}
