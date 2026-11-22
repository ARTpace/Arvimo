import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

test('前台操作使后台同步协作让出队列，但不会并发操作同一profile',async()=>{
 const source=readFileSync(new URL('../server/browser-session.mjs',import.meta.url),'utf8');
 const serialize=source.match(/function serialize\([\s\S]*?\n\}/)[0];
 const watch=source.match(/export function watchPage\([\s\S]*?\n\}/)[0].replace('export ','');
 const calls=[];let entered,release;const started=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
 const page={send:async()=>({})};const context=vm.createContext({Date,Promise,setTimeout,clearTimeout,alive:()=>true,openPageTarget:async()=>({page,close:async()=>{calls.push('closed');}})});
 vm.runInContext('let chain=Promise.resolve(),interactionVersion=0,lastPacedFinish=0;let active={lastUsed:0};'+serialize+watch+';this.watch=watchPage;',context);
 const background=context.watch(async(_page,_instance,check)=>{calls.push('sync');entered();await gate;check();calls.push('should-not-run');},{background:true});
 await started;const foreground=context.watch(async()=>{calls.push('detail');return 'opened';});
 assert.deepEqual(calls,['sync']);release();await assert.rejects(background,/让出浏览器/);assert.equal(await foreground,'opened');assert.ok(!calls.includes('should-not-run'));assert.ok(calls.indexOf('closed')<calls.indexOf('detail'));
});

test('登录等待已有浏览器任务完成，不并发释放正在抓取的profile',async()=>{
 const source=readFileSync(new URL('../server/browser-session.mjs',import.meta.url),'utf8');
 const serialize=source.match(/function serialize\([\s\S]*?\n\}/)[0];
 const start=source.match(/export function startLogin\([\s\S]*?\n\}/)[0].replace('export ','');
 let finish;const calls=[];
 const context=vm.createContext({startLoginSession:async options=>{calls.push(options.platform);return {ok:true};}});
 vm.runInContext('let chain=Promise.resolve(),interactionVersion=0;'+serialize+start+';this.login=startLogin;this.enqueue=serialize;',context);
 const reading=context.enqueue(()=>new Promise(resolve=>{calls.push('reading');finish=resolve;}));
 await Promise.resolve();const login=context.login({platform:'xiaohongshu'});await Promise.resolve();
 assert.deepEqual(calls,['reading']);finish();await reading;await login;assert.deepEqual(calls,['reading','xiaohongshu']);
});

test('登录启动失败保留具体原因供状态接口读取，队列仍能继续',async()=>{
 const source=readFileSync(new URL('../server/browser-session.mjs',import.meta.url),'utf8');
 const serialize=source.match(/function serialize\([\s\S]*?\n\}/)[0];
 const start=source.match(/export function startLogin\([\s\S]*?\n\}/)[0].replace('export ','');
 let tries=0;
 const context=vm.createContext({startLoginSession:async()=>{if(!tries++)throw Error('浏览器启动失败：profile被占用');return {ok:true};}});
 vm.runInContext('let chain=Promise.resolve(),interactionVersion=0,lastLoginError="";'+serialize+start+';this.login=startLogin;this.error=()=>lastLoginError;',context);
 await assert.rejects(context.login(),/profile被占用/);assert.match(context.error(),/profile被占用/);
 assert.equal((await context.login()).ok,true);
});
