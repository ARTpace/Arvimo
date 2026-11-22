export const isXhsRiskError=value=>/(?:登录|登陆)(?:状态)?.{0,4}(?:失效|过期|已退出)|(?:未|没有|需要|请先)登录|not logged in|验证码|人机|权限|频繁|频率|风控|账号.{0,6}异常|帐号.{0,6}异常|未授权|unauthori[sz]ed|forbidden|captcha|rate.?limit|(?:^|[^0-9a-f])(?:429|401|403|300011)(?:$|[^0-9a-f])/i.test(`${value?.code||value?.status||''} ${value?.message||value||''}`);
let reason='';
export function assertXhsTraffic(){if(reason)throw Error('小红书请求已暂停：'+reason+'。请确认账号正常后手动继续整理。');}
export function stopXhsTraffic(value){reason=String(value?.message||value||'账号状态需确认');}
export function resumeXhsTraffic(){reason='';}
export function xhsTrafficStatus(){return {paused:!!reason,reason};}
