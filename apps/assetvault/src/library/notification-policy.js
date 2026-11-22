// Platform adapters describe meaning; only this policy decides presentation defaults.
export const NOTIFICATION_KINDS=Object.freeze({
 info:{label:'提示',priority:30,duration:3200},
 progress:{label:'处理中',priority:35,duration:15000},
 success:{label:'成功',priority:40,duration:3200},
 warning:{label:'注意',priority:55,duration:6500},
 error:{label:'失败',priority:65,duration:8000},
 action:{label:'需操作',priority:70,duration:0},
});
const categories=new Set(['general','search','sync','collection','organize','download','storage','account','update']);
const key=value=>String(value||'').replace(/[^a-zA-Z0-9_.:-]/g,'_').slice(0,96);
export function notificationMessage(input={}){
 const kind=Object.hasOwn(NOTIFICATION_KINDS,input.kind)?input.kind:'info';
 const category=categories.has(input.category)?input.category:'general';
 const source=key(input.source)||'app',code=key(input.code)||'notice',taskId=key(input.taskId);
 const detail=String(input.detail||input.text||'').trim();
 const text=String(input.text||'').replace(/\s+/g,' ').trim();
 if(!text)return null;
 const chars=Array.from(text),defaults=NOTIFICATION_KINDS[kind];
 return {id:`notice:${source}:${category}:${taskId||code}`,kind,category,source,code,taskId,
  text:chars.length>36?chars.slice(0,35).join('')+'…':text,title:detail,
  priority:defaults.priority,duration:defaults.duration,force:true,
  actions:(input.actions||[]).filter(action=>typeof action?.run==='function'&&action.label).slice(0,2),
 };
}
// Transitional boundary for old toast(string) callers only. New platforms must set kind.
export function legacyNotification(text){
 const kind=/失败|错误|不可用|超时/.test(text)?'error':/验证码|请.*登录|需要.*确认|已暂停|不足/.test(text)?'warning':/^正在|处理中|已加入.*队列/.test(text)?'progress':/已|成功|完成/.test(text)?'success':'info';
 return notificationMessage({source:'app',code:'legacy-'+kind,kind,text});
}
