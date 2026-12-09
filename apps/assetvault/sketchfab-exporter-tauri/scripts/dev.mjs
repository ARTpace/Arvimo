// Source-backed desktop development: rebuild web assets, never an installer.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {sourceStamp,needsBuild} from './dev-cache.mjs';
const startedAt=Date.now();
const desktop=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const library=path.resolve(desktop,'..');
const canvas=path.resolve(library,'../artflow');
const env={...process.env,PATH:path.join(os.homedir(),'.cargo/bin')+path.delimiter+process.env.PATH};
const toolsRoot=path.resolve(env.ARVIMO_DEV_TOOLS_ROOT||path.resolve(library,'../..'));
const toolsDesktop=path.join(toolsRoot,'apps/assetvault/sketchfab-exporter-tauri');
const toolsCanvas=path.join(toolsRoot,'apps/artflow');
const instanceDir=path.resolve(env.ARVIMO_DEV_APP_DATA||path.resolve(library,'../../_local/desktop-dev'));
const instanceFile=path.join(instanceDir,'dev-instance.json');
const bootState=path.join(os.tmpdir(),`arvimo-dev-start-${process.pid}.json`);
const restartFile=path.join(os.tmpdir(),`arvimo-dev-restart-${process.pid}`);
env.ARVIMO_DEV_RESTART_FILE=restartFile;
function processIsRunning(pid){
 if(!Number.isInteger(pid)||pid<=0)return false;
 try{process.kill(pid,0);return true;}catch{return false;}
}
function acquireInstanceLock(){
 fs.mkdirSync(instanceDir,{recursive:true});
 const temporary=path.join(instanceDir,`dev-instance-${process.pid}.tmp`);
 fs.writeFileSync(temporary,JSON.stringify({pid:process.pid,sourceRoot:library}));
 try{
  for(let attempt=0;attempt<3;attempt++){
   try{fs.linkSync(temporary,instanceFile);return true;}
   catch(error){
    if(error.code!=='EEXIST')throw error;
    let owner;
    try{owner=JSON.parse(fs.readFileSync(instanceFile,'utf8'));}catch{}
    if(processIsRunning(owner?.pid)){
     console.log(`[dev] already running (pid ${owner.pid}); duplicate launch ignored`);
     return false;
    }
    fs.rmSync(instanceFile,{force:true});
   }
  }
  throw new Error('Unable to acquire the Arvimo development instance lock');
 }finally{fs.rmSync(temporary,{force:true});}
}
if(!acquireInstanceLock())process.exit(0);
process.once('exit',()=>fs.rmSync(instanceFile,{force:true}));
const bootStatus=(message,done=false)=>fs.writeFileSync(bootState,JSON.stringify({message,done}));
bootStatus('正在准备开发环境…');
let bootWindow;
if(process.platform==='win32'){
 bootWindow=spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',path.join(desktop,'scripts/dev-splash.ps1'),'-StateFile',bootState,'-ImagePath',path.join(library,'src/library/mascot.png')],{windowsHide:true,stdio:'ignore'});
 bootWindow.on('error',error=>console.error('Startup window:',error.message));
}
const clients=new Set();
const server=http.createServer((request,response)=>{
 if(request.url!=='/events'){response.writeHead(404);response.end();return;}
 response.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Access-Control-Allow-Origin':'*'});
 console.log(`[dev] loading window connected after ${Date.now()-startedAt}ms`);
 bootStatus('',true);
 response.write(': connected\n\n');clients.add(response);
 request.on('close',()=>clients.delete(response));
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
env.ARVIMO_DEV_RELOAD_PORT=String(server.address().port);
const reload=()=>{for(const client of clients)client.write('data: reload\n\n');};
const run=(script,args,cwd)=>new Promise((resolve,reject)=>{
 const child=spawn(process.execPath,[script,...args],{cwd,env,stdio:'inherit',windowsHide:true});
 child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(`Build failed (${code}): ${script}`)));
});
const stateFile=path.resolve(library,'../../_local/desktop-dev/build-cache.json');
let cache={};try{cache=JSON.parse(fs.readFileSync(stateFile,'utf8'));}catch{}
const saveCache=()=>{fs.mkdirSync(path.dirname(stateFile),{recursive:true});fs.writeFileSync(stateFile,JSON.stringify(cache));};
const canvasStamp=()=>sourceStamp([canvas]);
const libraryStamp=()=>sourceStamp([path.join(library,'src'),path.join(library,'scripts'),path.join(library,'package.json'),path.join(library,'package-lock.json')]);
const canvasOutputs=[path.join(canvas,'dist/index.html')];
const libraryOutputs=[path.join(library,'dist/library/index.html'),path.join(library,'dist/library/app.js'),path.join(library,'sketchfab-exporter-tauri/src/artflow/index.html')];
// 拷贝是否落后，只看产物本身：手工跑过 `vite build`（或另一处 dev 实例构建过）时，
// 源码戳不会变，但 dist/index.html 已经是新的 —— 原来只比 stamp，于是画布新包
// 停在 apps/artflow/dist 里，窗口一直加载拷贝目录里的旧包。
const canvasCopyStale=()=>{
 try{
  const built=fs.readFileSync(path.join(canvas,'dist/index.html'));
  const copied=fs.readFileSync(path.join(library,'sketchfab-exporter-tauri/src/artflow/index.html'));
  return !built.equals(copied);
 }catch{return true;}
};
let rebuilding=false,pending=false,canvasDirty=false,timer;
async function rebuild(){
 if(rebuilding){pending=true;return;}
 rebuilding=true;
 try{
  do{
   pending=false;
   const canvasBefore=canvasStamp();
   if(canvasDirty||needsBuild(canvasBefore,cache.canvas,canvasOutputs)){bootStatus('正在准备画布资源…');canvasDirty=false;await run(path.join(toolsCanvas,'node_modules/vite/bin/vite.js'),['build'],canvas);}
   cache.canvas=canvasBefore.key;
   const libraryBefore=libraryStamp();
   if(needsBuild(libraryBefore,cache.library,libraryOutputs)||cache.copiedCanvas!==cache.canvas||canvasCopyStale()){
    bootStatus('正在准备资产库界面…');
    await run(path.join(library,'scripts/build-library.mjs'),[],library);
   }
   cache.library=libraryBefore.key;cache.copiedCanvas=cache.canvas;saveCache();
  }while(pending);
  reload();
 }finally{rebuilding=false;}
}
const watchers=[];
let appProcess,nativeRestartTimer,nativeRestartInFlight=false;
/* Rust 热重启：以前只要 src-tauri/src 下有任何 .rs 写盘就重启窗口 —— 编辑器保存一下、
   格式化、git 切分支、另一个 agent 动文件都会命中，看起来就是「工具自己重启了」。
   现在三层收口：
   1) 内容 sha1 比对，内容没变直接忽略；
   2) 防抖 350ms → 1200ms，避开保存瞬间的连续写；
   3) ARVIMO_NO_HOT_RESTART=1 可整体关掉（关掉后改 Rust 需自己重跑启动脚本）；
   每次请求/被抑制都记一行到 _local/desktop-dev/restart.log，事后能查是谁触发的。 */
const rustDir=path.join(desktop,'src-tauri/src');
const restartLogFile=path.join(instanceDir,'restart.log');
const hotRestartDisabled=env.ARVIMO_NO_HOT_RESTART==='1';
const rustHashes=new Map();
const hashFile=file=>{try{return createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0,12);}catch{return '';}};
const primeRustHashes=()=>{
 try{
  for(const rel of fs.readdirSync(rustDir,{recursive:true})){
   const name=String(rel).replaceAll('\\','/');
   if(!/\.rs$/.test(name))continue;
   rustHashes.set(name,hashFile(path.join(rustDir,name)));
  }
 }catch{}
};
const appendRestartLog=(kind,reason,detail)=>{
 try{
  fs.mkdirSync(instanceDir,{recursive:true});
  fs.appendFileSync(restartLogFile,`${new Date().toISOString()}\t${kind}\t${reason}\t${detail||''}\n`);
 }catch{}
};
function restartDesktop(reason,detail){
 if(!appProcess)return;
 if(hotRestartDisabled){
  console.log(`[dev] ${reason} changed; hot restart disabled (ARVIMO_NO_HOT_RESTART=1)`);
  appendRestartLog('suppressed',reason,detail);
  return;
 }
 if(nativeRestartInFlight)return;
 nativeRestartInFlight=true;
 console.log(`[dev] ${reason} changed${detail?` (${detail})`:''}; restarting desktop`);
 appendRestartLog('restart',reason,detail);
 try{fs.writeFileSync(restartFile,'restart');}
 catch(error){nativeRestartInFlight=false;console.error('[dev] unable to request desktop restart:',error);}
}
const pendingRustFiles=new Set();
const rustContentChanged=()=>{
 let changed=null;
 for(const rel of pendingRustFiles){
  const next=hashFile(path.join(rustDir,rel));
  // 读不到（删除中/半写）就不算变化，等下一次保存
  if(!next)continue;
  if(rustHashes.get(rel)!==next){rustHashes.set(rel,next);changed=rel;}
 }
 pendingRustFiles.clear();
 return changed;
};
function watch(dir,isCanvas=false){
 watchers.push(fs.watch(dir,{recursive:true},(_event,file)=>{
  const rel=String(file||'').replaceAll('\\','/');
  if(/(^|\/)(node_modules|dist|\.git|target|\.cache)(\/|$)/.test(rel)||! /\.(?:[cm]?[jt]sx?|html|css|json|svg|png)$/.test(rel))return;
  if(isCanvas)canvasDirty=true;
  clearTimeout(timer);timer=setTimeout(()=>rebuild().catch(console.error),350);
 }));
}
function watchRust(){
 primeRustHashes();
 watchers.push(fs.watch(rustDir,{recursive:true},(_event,file)=>{
  const rel=String(file||'').replaceAll('\\','/');
  if(!/\.rs$/.test(rel))return;
  // 先把事件攒起来，防抖结束后按内容哈希判断到底变没变
  pendingRustFiles.add(rel);
  clearTimeout(nativeRestartTimer);
  nativeRestartTimer=setTimeout(()=>{
   const changed=rustContentChanged();
   if(changed)restartDesktop('Rust source',changed);
  },1200);
 }));
}
try{
 await rebuild();
 watch(path.join(library,'src/library'));watch(canvas,true);
 watchRust();
 watchers.push(fs.watch(path.join(desktop,'src-tauri/src/desktop-chrome.js'),reload));
 bootStatus('正在打开开发版…');
 // The debug executable embeds the CLI's dev-server URL (including waiting.html).
 // Always keep that server alive; Cargo already reuses unchanged native builds.
 console.log('[dev] starting Tauri development server (incremental native build)');
 do{
 fs.rmSync(restartFile,{force:true});
 const app=spawn(process.execPath,[path.join(toolsDesktop,'node_modules/@tauri-apps/cli/tauri.js'),'dev','--no-watch','--config','src-tauri/tauri.dev.conf.json'],{cwd:desktop,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
 appProcess=app;
 nativeRestartInFlight=false;
 app.stdout.on('data',chunk=>{process.stdout.write(chunk);if(chunk.toString().includes('ASSETVAULT_READY_PORT=')){console.log(`[dev] backend ready after ${Date.now()-startedAt}ms`);}});
 app.stderr.pipe(process.stderr);
 const code=await new Promise((resolve,reject)=>{app.once('error',reject);app.once('exit',resolve);});
 appProcess=undefined;
 if(!fs.existsSync(restartFile)&&code!==0)throw Error(`Desktop exited (${code})`);
 }while(fs.existsSync(restartFile));
}finally{
 fs.rmSync(restartFile,{force:true});
 bootStatus('',true);
 bootWindow?.once('exit',()=>{try{fs.unlinkSync(bootState);}catch{}});
 clearTimeout(timer);clearTimeout(nativeRestartTimer);for(const watcher of watchers)watcher.close();
 for(const client of clients)client.end();server.close();
}

