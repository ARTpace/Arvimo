import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {isXhsRiskError,assertXhsTraffic,stopXhsTraffic,resumeXhsTraffic} from '../server/xhs-traffic.mjs';

test('只读分页诊断只允许30/50，透传当前账号并报告实际条数',async()=>{
 const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');
 const fn=source.match(/export function xhsReadCapabilities\([\s\S]*?\n\}/)[0].replace('export ','');let calls=0;
 const api=async input=>{calls++;assert.equal(input.params.userId,'a');assert.equal(input.params.num,30);const path='/note/collect/page';return {notes:Array.from({length:10},(_,i)=>({id:String(i)})),hasMore:true,cursor:'next'};};
 const req=()=>({read:api});req.m={read:function(){return '/note/collect/page';}};
 const context=vm.createContext({currentAccount:async()=>'a',watchPage:async handler=>handler({send:async(_command,args)=>({result:{value:await vm.runInNewContext(args.expression,{window:{webpackChunkxhs_pc_web:{push:item=>item[2](req)}},Date})}})})});
 vm.runInContext(fn+';this.inspect=xhsReadCapabilities;',context);
 assert.throws(()=>context.inspect({pageSize:100}),/只支持/);assert.equal(calls,0);
 const result=await context.inspect({pageSize:30});assert.equal(result.accountId,'a');assert.equal(result.probe.requested,30);assert.equal(result.probe.received,10);assert.equal(calls,1);
});

test('每批账号检查复用页面但仍重新核对身份，加载超时不冒充登录失效',async()=>{
 const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');
 const fn=source.match(/export function xhsMe\(\) \{[\s\S]*?\n\}/)[0].replace('export ','');let calls=0;const keys=[];
 const context=vm.createContext({currentAccount:async()=>++calls===1?'account-a':'account-b',watchPage:async(handler,options)=>{keys.push(options.sessionKey);return handler({});}});
 vm.runInContext(fn+';this.identify=xhsMe;',context);
 assert.equal(await context.identify(),'account-a');assert.equal(await context.identify(),'account-b');assert.deepEqual(keys,['xhs-account','xhs-account']);
 assert.ok(!source.includes('小红书页面没有准备好。点「登录」后再试。'));
 assert.equal(isXhsRiskError('小红书页面加载超时，任务进度已保留，请稍后继续'),false);
});

test('提示打开登录窗口或页面尚未就绪不是账号风控，真实认证错误仍暂停',()=>{
 for(const message of ['小红书页面没有准备好。点「登录」后再试。','小红书网页尚未确认登录状态，请检查登录窗口；不会自动清除本地收藏','浏览器登录窗口启动失败'])assert.equal(isXhsRiskError(message),false);
 for(const message of ['小红书登录已失效，请重新扫码登录','登录状态已过期','未登录','请先登录','[403] 操作失败','当前账号没有权限访问','请完成人机验证'])assert.equal(isXhsRiskError(message),true);
});

test('个人专辑读取复用账号页并携带身份，普通签名调用保持返回形状',async()=>{
 const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');
 const fn=source.match(/export function xhsSigned\([\s\S]*?\n\}/)[0].replace('export ','');
 let identities=0,ready=0;const keys=[];
 const context=vm.createContext({currentAccount:async()=>{identities++;return 'a';},pageReady:async()=>ready++,watchPage:async(handler,options)=>{keys.push(options.sessionKey);return handler({send:async()=>({result:{value:JSON.stringify({data:{notes:[]}})}})});}});
 vm.runInContext(fn+';this.read=xhsSigned;',context);
 const result=await context.read('web专辑笔记列表',{}, {verifyAccount:true});assert.equal(result.accountId,'a');assert.deepEqual(Array.from(result.data.notes),[]);assert.equal(identities,1);assert.equal(ready,0);
 const normal=await context.read('web专辑笔记列表',{});assert.ok(Array.isArray(normal.notes));assert.equal(normal.accountId,undefined);assert.equal(ready,1);assert.deepEqual(keys,['xhs-account','xhs-album-actions']);
});

test('小红书操作共用浏览器串行队列与1500ms间隔，风险后在排队前拦截',async()=>{
 const source=readFileSync(new URL('../server/xhs-session.mjs',import.meta.url),'utf8').replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'');
 const scheduled=[];
 const context=vm.createContext({assertXhsTraffic,isXhsRiskError,stopXhsTraffic,browserWatchPage:async(fn,options)=>{scheduled.push(options);return fn({});}});
 vm.runInContext(source+';this.watch=watchPage;',context);
 try{
  resumeXhsTraffic();await context.watch(async()=>({ok:1}),{sessionKey:'xhs-test'});
  assert.equal(scheduled[0].minGapMs,1500);assert.equal(scheduled[0].sessionKey,'xhs-test');
  await context.watch(async()=>({verifiedIds:['done'],failed:['当前账号没有权限访问']}));
  assert.throws(()=>context.watch(async()=>({ok:1})),/已暂停/);assert.equal(scheduled.length,2);
  resumeXhsTraffic();await context.watch(async()=>({ok:1}));assert.equal(scheduled.length,3);
 }finally{resumeXhsTraffic();}
});
