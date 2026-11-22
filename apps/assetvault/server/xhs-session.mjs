import {watchPage as browserWatchPage} from './browser-session.mjs';
import {assertXhsTraffic,isXhsRiskError,stopXhsTraffic} from './xhs-traffic.mjs';
export function watchPage(handler,options={}){
 assertXhsTraffic();
 return browserWatchPage(async(...args)=>{
  assertXhsTraffic();
  try{
   const result=await handler(...args);
   const message=Array.isArray(result?.failed)?result.failed.join('；'):'';
   if(result?.payload?.login)stopXhsTraffic('小红书登录状态已失效');
   if(isXhsRiskError(message))stopXhsTraffic(message);
   return result;
  }catch(error){if(isXhsRiskError(error))stopXhsTraffic(error);throw error;}
 },{...options,minGapMs:1500});
}
