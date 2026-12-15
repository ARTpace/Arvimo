import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {createCanvasRuntimeApi} from '../server/canvas-runtime-api.mjs';
import {CANVAS_RUNTIME_TOOLS,createCanvasRuntimeHandlers} from '../server/canvas-runtime-mcp.mjs';
import {createClient} from '../server/ai-client.mjs';
import {createAuth} from '../server/auth.mjs';
import {createLibraryServer} from '../server/library.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const preview={mimeType:'image/png',data:png,width:1,height:1};

async function fixture(t,{full=false,authenticated=false,...options}={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arvimo-runtime-'));
  const auth=authenticated?createAuth({file:path.join(dir,'auth-users.json')}):null;
  const api=createCanvasRuntimeApi({auth,pollMs:30,sessionMs:5000,requestMs:2000,...options});
  const server=full?createLibraryServer({cacheDir:dir,auth,downloads:{dataDir:dir,jobs:[],snapshot:()=>({jobs:[]})},
    collect:false,backup:false,lanSharing:{handle:async()=>false}}):http.createServer(async(req,res)=>{
    const url=new URL(req.url,`http://${req.headers.host}`);
    if(auth&&await auth.handle(req,res,url))return;
    if(await api.handle(req,res,url))return;
    res.writeHead(404,{'Content-Type':'application/json'});res.end('{"error":"not found"}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    api.dispose();
    await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
    assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const baseUrl=`http://127.0.0.1:${server.address().port}`;
  const machine=auth?{'x-av-token':await fs.readFile(path.join(dir,'auth-token'),'utf8')}:{};
  const rendererHeaders={'x-sfx-local':'1',origin:baseUrl,'sec-fetch-site':'same-origin','sec-fetch-mode':'cors'};
  async function request(endpoint,{body,headers={},method=body===undefined?'GET':'POST',renderer=false}={}) {
    const res=await fetch(`${baseUrl}/api/canvas-runtime/${endpoint}`,{method,
      headers:{'x-sfx-local':'1','Content-Type':'application/json',...(renderer?rendererHeaders:machine),...headers},
      body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
    return {status:res.status,data:await res.json()};
  }
  if(auth) {
    const res=await fetch(`${baseUrl}/api/auth/register`,{method:'POST',headers:rendererHeaders,
      body:JSON.stringify({name:'runtime-test',password:'test-pass-123'})});
    assert.equal(res.status,201);
    rendererHeaders.cookie=res.headers.get('set-cookie').split(';')[0];
    await res.json();
  }
  async function register(sessionId='renderer-one',headers={}) {
    const result=await request('register',{renderer:true,body:{sessionId},headers});
    assert.equal(result.status,200,JSON.stringify(result.data));
    const token={'x-canvas-runtime-token':result.data.rendererToken};
    return {
      sessionId,token,
      poll:(extra={})=>request(`poll?sessionId=${sessionId}`,{renderer:true,headers:{...token,...extra}}),
      result:(id,result)=>request('result',{renderer:true,headers:token,body:{sessionId,id,result}}),
      unregister:()=>request('unregister',{renderer:true,headers:token,body:{sessionId}}),
    };
  }
  const client=createClient({baseUrl,env:{SFX_ACCOUNTS_DIR:dir}});
  return {api,server,dir,baseUrl,client,request,register,rendererHeaders,machine,tools:createCanvasRuntimeHandlers(client)};
}

test('离线明确报错，HTTP 与 MCP handler 在 dispatch 前校验确认、参数与数量',async t=>{
  const f=await fixture(t);
  assert.deepEqual(await f.client.canvasRuntimeStatus(),{online:false,sessionId:null});
  await assert.rejects(f.tools.get_canvas_context({}),err=>err.status===503);
  const invalid=[
    ['execute_canvas_command',{commandId:'safe',boardId:'b',confirm:false}],
    ['canvas_history',{boardId:'b',action:'undo'}],
    ['get_canvas_context',{unexpected:true}],
    ['process_canvas_images',{boardId:'b',ids:['a'],action:'replace',confirm:true}],
    ['select_canvas_nodes',{boardId:'b',ids:['a','a'],mode:'replace',confirm:true}],
    ['select_canvas_nodes',{boardId:'b',ids:Array.from({length:101},(_,i)=>String(i)),mode:'replace',confirm:true}],
    ['update_canvas_view',{boardId:'b',panOffset:{x:0,y:1,other:2},confirm:true}],
    ['unknown',{}],
  ];
  for(const [operation,args] of invalid)assert.equal((await f.request('call',{body:{operation,args}})).status,400,operation);
  for(const tool of CANVAS_RUNTIME_TOOLS)assert.equal(tool.inputSchema.additionalProperties,false,tool.name);
  const renderer=await f.register();
  const history=f.client.callCanvasRuntime('canvas_history',{boardId:'b',action:'status'});
  const {data}=await renderer.poll();
  assert.equal(data.request.operation,'canvas_history');
  await renderer.result(data.request.id,{canUndo:false});
  assert.deepEqual(await history,{canUndo:false});
  assert.deepEqual((await renderer.poll()).data,{request:null});
});

test('真实 HTTP 并发乱序结果关联，重复请求和重复结果拒绝，内部 edit 不重复注册',async t=>{
  const f=await fixture(t),renderer=await f.register();
  const first=f.client.callCanvasRuntime('get_canvas_context',{}, {requestId:'first'});
  const second=f.client.callCanvasRuntime('list_canvas_commands',{}, {requestId:'second'});
  const requests=[(await renderer.poll()).data.request,(await renderer.poll()).data.request];
  assert.deepEqual(new Set(requests.map(item=>item.id)),new Set(['first','second']));
  assert.equal((await f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'first'}})).status,409);
  await renderer.result('second',{commands:[]});
  await renderer.result('first',{boardId:'b',selectedIds:['a']});
  assert.deepEqual(await first,{boardId:'b',selectedIds:['a']});
  assert.deepEqual(await second,{commands:[]});
  assert.equal((await renderer.result('first',{})).status,409);
  const edit=f.client.callCanvasRuntime('edit_canvas_nodes',{boardId:'b',upsert:[{id:'a',x:10}],confirm:true});
  const message=(await renderer.poll()).data.request;
  assert.equal(message.operation,'edit_canvas_nodes');
  await renderer.result(message.id,{ok:true,revision:2});
  assert.equal((await edit).revision,2);
  assert.ok(!CANVAS_RUNTIME_TOOLS.some(tool=>tool.name==='edit_canvas_nodes'));
});

test('renderer 需要同源登录和独立 token，机器令牌只可调用，在线 session 不被抢占',async t=>{
  const f=await fixture(t,{authenticated:true});
  assert.equal((await f.request('register',{body:{sessionId:'machine'}})).status,403);
  assert.equal((await f.request('status',{headers:{'x-av-token':'bad'}})).status,401);
  assert.equal((await f.request('status',{headers:{'x-sfx-local':'0'}})).status,403);
  assert.equal((await f.request('status',{headers:{origin:'https://evil.example'}})).status,403);
  // Undici replaces Host, so exercise the HTTP authority guard with node:http.
  const hostileHost=await new Promise((resolve,reject)=>{
    const req=http.get(`${f.baseUrl}/api/canvas-runtime/status`,{headers:{host:'evil.example','x-sfx-local':'1',...f.machine}},res=>{
      res.resume();res.on('end',()=>resolve(res.statusCode));
    });
    req.on('error',reject);
  });
  assert.equal(hostileHost,403);
  assert.equal((await f.request('register',{renderer:true,headers:{cookie:''},body:{sessionId:'guest'}})).status,403);
  const renderer=await f.register();
  const status=await f.client.canvasRuntimeStatus();
  assert.equal(status.online,true);assert.equal(status.rendererToken,undefined);
  assert.equal((await f.request('register',{renderer:true,body:{sessionId:'intruder'}})).status,409);
  assert.equal((await f.request('register',{renderer:true,body:{sessionId:renderer.sessionId}})).status,403);
  assert.equal((await f.request(`poll?sessionId=${renderer.sessionId}`,{renderer:true})).status,403);
  assert.equal((await renderer.poll({'x-canvas-runtime-token':'wrong'})).status,403);
  assert.equal((await renderer.poll(f.machine)).status,200);
  assert.equal((await renderer.poll({...f.machine,cookie:''})).status,403);
  assert.equal((await f.request('result',{renderer:true,body:{sessionId:renderer.sessionId,id:'forged',result:{}}})).status,403);
  assert.equal((await renderer.poll()).status,200);
  assert.equal((await f.client.canvasRuntimeStatus()).online,true);
  assert.equal((await renderer.unregister()).status,200);
  assert.equal((await f.client.canvasRuntimeStatus()).online,false);
  assert.equal((await f.request('register',{renderer:true,body:{sessionId:renderer.sessionId}})).status,409);
  const next=await f.register('renderer-two');
  assert.equal((await next.poll(renderer.token)).status,403);
  assert.equal((await renderer.result('old',{})).status,403);
});

test('会话过期解除等待，新会话拒绝旧 id/token，poll 间隙仍在线',async t=>{
  const f=await fixture(t,{sessionMs:150,pollMs:20,requestMs:1500}),renderer=await f.register();
  const pending=f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'expires'}});
  assert.equal((await renderer.poll()).data.request.id,'expires');
  assert.equal((await f.client.canvasRuntimeStatus()).online,true);
  assert.equal((await pending).status,503);
  assert.equal((await f.client.canvasRuntimeStatus()).online,false);
  assert.equal((await renderer.poll()).status,409);
  const next=await f.register('replacement');
  assert.equal((await renderer.result('expires',{})).status,403);
  assert.equal((await f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'expires'}})).status,409);
  assert.deepEqual((await next.poll()).data,{request:null});
});

test('排队与已领取请求超时不重放，迟到结果拒绝，生成 requestId 去重',async t=>{
  const f=await fixture(t,{requestMs:80}),renderer=await f.register();
  const body={operation:'start_canvas_generation',args:{boardId:'b',providerId:'p',prompt:'test',requestId:'gen-1',confirm:true}};
  assert.equal((await f.request('call',{body})).status,504);
  assert.deepEqual((await renderer.poll()).data,{request:null});
  assert.equal((await f.request('call',{body})).status,504);
  const running=f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'delivered'}});
  assert.equal((await renderer.poll()).data.request.id,'delivered');
  assert.equal((await running).status,504);
  assert.equal((await renderer.result('delivered',{})).status,409);
  assert.deepEqual((await renderer.poll()).data,{request:null});
});

test('生成任务相同参数重试共享结果，异参数拒绝，已投递超时保留 indeterminate',async t=>{
  const f=await fixture(t,{requestMs:200}),renderer=await f.register();
  const body={operation:'start_canvas_generation',args:{boardId:'b',providerId:'p',prompt:'test',params:{seed:1,size:'small'},requestId:'charged-once',confirm:true}};
  const first=f.request('call',{body});
  const message=(await renderer.poll()).data.request;
  assert.ok(message.expiresAt>Date.now());
  const retry=f.request('call',{body:{...body,args:{...body.args,params:{size:'small',seed:1}}}});
  assert.equal((await f.request('call',{body:{...body,args:{...body.args,prompt:'different'}}})).status,409);
  await renderer.result(message.id,{taskId:'task-once'});
  assert.deepEqual(await first,{status:200,data:{taskId:'task-once'}});
  assert.deepEqual(await retry,await first);
  assert.deepEqual(await f.request('call',{body}),await first);
  assert.deepEqual((await renderer.poll()).data,{request:null});
  const timeoutBody={...body,args:{...body.args,requestId:'indeterminate'}};
  const timed=f.request('call',{body:timeoutBody});
  assert.equal((await renderer.poll()).data.request.id,'indeterminate');
  const failure=await timed;
  assert.equal(failure.status,504);
  assert.equal(failure.data.indeterminate,true);
  assert.equal(failure.data.code,'CANVAS_RUNTIME_INDETERMINATE');
  assert.deepEqual(await f.request('call',{body:timeoutBody}),failure);
  assert.equal((await renderer.result('indeterminate',{taskId:'late'})).status,409);
  assert.deepEqual((await renderer.poll()).data,{request:null});
});

test('同 session/token register 心跳续租，重复注册不泄漏 token',async t=>{
  const f=await fixture(t,{sessionMs:160,pollMs:20,requestMs:1200}),renderer=await f.register();
  const call=f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'heartbeat'}});
  const request=(await renderer.poll()).data.request;
  for(let i=0;i<3;i++) {
    await delay(65);
    const renewed=await f.request('register',{renderer:true,headers:renderer.token,body:{sessionId:renderer.sessionId}});
    assert.equal(renewed.status,200);
    assert.equal(renewed.data.rendererToken,renderer.token['x-canvas-runtime-token']);
  }
  assert.equal((await f.client.canvasRuntimeStatus()).online,true);
  await renderer.result(request.id,{ok:true});
  assert.equal((await call).status,200);
});

test('队列、速率、重复长轮询有界，disposal 关闭等待中的 HTTP',async t=>{
  const f=await fixture(t,{maxPending:1,rateLimit:2,pollMs:1000}),renderer=await f.register();
  const pending=f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'one'}});
  assert.equal((await renderer.poll()).data.request.id,'one');
  assert.equal((await f.request('call',{body:{operation:'get_canvas_context',args:{}}})).status,429);
  await renderer.result('one',{});assert.equal((await pending).status,200);
  const next=f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'two'}});
  assert.equal((await renderer.poll()).data.request.id,'two');
  const arrived=once(f.server,'request');
  const poll=renderer.poll();
  await arrived;
  assert.equal((await renderer.poll()).status,409);
  f.api.dispose();
  assert.equal((await next).status,503);
  assert.deepEqual((await poll).data,{request:null});
  assert.equal((await f.request('status')).status,503);
  const limited=await fixture(t,{rateLimit:1});
  const consumer=await limited.register();
  const call=limited.request('call',{body:{operation:'get_canvas_context',args:{}}});
  await consumer.result((await consumer.poll()).data.request.id,{});
  assert.equal((await call).status,200);
  assert.equal((await limited.request('call',{body:{operation:'get_canvas_context',args:{}}})).status,429);
});

test('客户端断开后从队列移除且不可重试，已领取错误直接回传',async t=>{
  const f=await fixture(t),renderer=await f.register();
  const controller=new AbortController();
  const arrived=once(f.server,'request');
  const call=fetch(`${f.baseUrl}/api/canvas-runtime/call`,{method:'POST',headers:{'x-sfx-local':'1','Content-Type':'application/json'},
    body:JSON.stringify({operation:'get_canvas_context',args:{},requestId:'aborted'}),signal:controller.signal}).catch(error=>error);
  await arrived;
  // Consume once to ensure the call entered the transport before disconnecting.
  assert.equal((await renderer.poll()).data.request.id,'aborted');
  controller.abort();await call;
  await delay(20);
  assert.equal((await renderer.result('aborted',{})).status,409);
  assert.equal((await f.request('call',{body:{operation:'get_canvas_context',args:{},requestId:'aborted'}})).status,409);
  const failure=f.request('call',{body:{operation:'get_canvas_context',args:{}}});
  const id=(await renderer.poll()).data.request.id;
  assert.equal((await f.request('result',{renderer:true,headers:renderer.token,body:{sessionId:renderer.sessionId,id,error:'target changed'}})).status,200);
  assert.deepEqual(await failure,{status:422,data:{error:'target changed'}});
});

test('PNG 只在明确绝对路径下保存，不覆盖，不接受伪造格式，路径不传给 renderer',async t=>{
  const f=await fixture(t),renderer=await f.register();
  const target=path.join(f.dir,'preview.png');
  for(const unsafe of ['relative.png',path.join(f.dir,'preview.jpg')]) {
    assert.equal((await f.request('call',{body:{operation:'export_canvas_preview',args:{boardId:'b',path:unsafe}}})).status,400);
  }
  const result=f.request('call',{body:{operation:'export_canvas_preview',args:{boardId:'b',path:target}}});
  const request=(await renderer.poll()).data.request;
  assert.equal(request.args.path,undefined);
  await renderer.result(request.id,preview);
  assert.equal((await result).data.path,target);
  assert.deepEqual(await fs.readFile(target),Buffer.from(png,'base64'));
  const duplicate=f.request('call',{body:{operation:'export_canvas_preview',args:{boardId:'b',path:target}}});
  await renderer.result((await renderer.poll()).data.request.id,preview);
  assert.equal((await duplicate).status,400);
  assert.deepEqual(await fs.readFile(target),Buffer.from(png,'base64'));
  const invalid=f.request('call',{body:{operation:'export_canvas_preview',args:{boardId:'b'}}});
  assert.equal((await renderer.result((await renderer.poll()).data.request.id,{mimeType:'image/png',data:'abcd'})).status,400);
  assert.equal((await invalid).status,400);
});

test('旧后端只有 status 404 回离线，网络失败不重试运行时写入',async()=>{
  let count=0;
  const old=createClient({baseUrl:'http://127.0.0.1:1',fetch:async()=>new Response('{"error":"old"}',{status:404})});
  assert.deepEqual(await old.canvasRuntimeStatus(),{online:false,unsupported:true});
  const denied=createClient({baseUrl:'http://127.0.0.1:1',fetch:async()=>new Response('{"error":"denied"}',{status:403})});
  await assert.rejects(denied.canvasRuntimeStatus(),error=>error.status===403);
  const disconnected=createClient({env:{AV_BASE_URL:'http://127.0.0.1:1'},fetch:async url=>{
    if(url.endsWith('/api/health'))return new Response('{"name":"assetvault-local-library"}');
    count++;throw new TypeError('connection lost');
  }});
  await assert.rejects(disconnected.callCanvasRuntime('canvas_history',{boardId:'b',action:'undo',confirm:true}),/connection lost/);
  assert.equal(count,1);
  await assert.rejects(disconnected.canvasRuntimeStatus(),/connection lost/);
  assert.equal(count,2);
});

function stdio(t,env) {
  const child=spawn(process.execPath,[fileURLToPath(new URL('../server/ai-mcp.mjs',import.meta.url))],
    {env:{...process.env,...env},stdio:['pipe','pipe','pipe'],windowsHide:true});
  const lines=readline.createInterface({input:child.stdout}),pending=new Map();
  let sequence=0;
  child.stderr.resume();
  lines.on('line',line=>{const message=JSON.parse(line);pending.get(message.id)?.(message);});
  t.after(async()=>{lines.close();const exited=once(child,'exit');child.kill();await exited;});
  return (method,params={})=>new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('stdio timeout'));},8000);
    pending.set(id,value=>{clearTimeout(timer);pending.delete(id);resolve(value);});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
  });
}

test('完整 library HTTP + stdio 保留 25 工具，新增 15 工具，能力状态、PNG image 与所有操作可调用',async t=>{
  const f=await fixture(t,{full:true,authenticated:true});
  const rpc=stdio(t,{AV_BASE_URL:f.baseUrl,SFX_ACCOUNTS_DIR:f.dir});
  const initialize=await rpc('initialize',{protocolVersion:'2025-06-18'});
  assert.equal(initialize.result.serverInfo.name,'arvimo');
  assert.match(initialize.result.instructions,/get_canvas_context.*list_canvas_ai_providers.*requestId/);
  const listing=(await rpc('tools/list')).result.tools;
  const old=['get_capabilities','search_assets','list_media_platforms','search_media_assets','get_asset','enqueue_download','get_jobs',
    'manage_job','list_library','search_library','semantic_search','search_images','list_collections','manage_collection','tag_assets',
    'organize','scan_library','delete_assets','library_audit','manage_import_roots','send_to_blender',
    'list_canvas_boards','get_canvas_board','manage_canvas_board','edit_canvas_nodes'];
  assert.deepEqual(new Set(listing.map(item=>item.name)),new Set([...old,...CANVAS_RUNTIME_TOOLS.map(item=>item.name)]));
  assert.equal(listing.length,40);
  const applyTool=listing.find(item=>item.name==='apply_canvas_generation');
  assert.equal(applyTool.annotations.readOnlyHint,false);
  assert.equal(applyTool.inputSchema.additionalProperties,false);
  assert.deepEqual(applyTool.inputSchema.required,['taskId','boardId','confirm']);
  const generationTool=listing.find(item=>item.name==='get_canvas_generation');
  assert.equal(generationTool.inputSchema.properties.includeArtifacts.type,'boolean');
  assert.deepEqual(generationTool.inputSchema.required,['taskId']);
  const caps=await rpc('tools/call',{name:'get_capabilities'});
  const before=JSON.parse(caps.result.content[0].text);
  assert.equal(before.canvas.available,true);assert.equal(before.canvas.runtime.online,false);
  assert.equal((await rpc('tools/call',{name:'get_canvas_context'})).result.isError,true);
  assert.equal((await rpc('tools/call',{name:'select_canvas_nodes',arguments:{boardId:'b',ids:['a'],mode:'replace'}})).result.isError,true);
  const renderer=await f.register();
  const ready=JSON.parse((await rpc('tools/call',{name:'get_capabilities'})).result.content[0].text);
  assert.equal(ready.canvas.runtime.online,true);
  assert.equal((await rpc('tools/call',{name:'get_canvas_generation',arguments:{taskId:'task-1',includeArtifacts:'true'}})).result.isError,true);
  for(const input of [{taskId:'task-1',boardId:'b'},{taskId:'task-1',boardId:'b',confirm:false},
    {taskId:'task-1',confirm:true},{boardId:'b',confirm:true},{taskId:'task-1',boardId:'b',confirm:true,extra:1}]) {
    assert.equal((await rpc('tools/call',{name:'apply_canvas_generation',arguments:input})).result.isError,true);
  }
  const args={
    get_canvas_context:{},select_canvas_nodes:{boardId:'b',ids:[],mode:'replace',confirm:true},
    focus_canvas_nodes:{boardId:'b',confirm:true},arrange_canvas_nodes:{boardId:'b',ids:['a'],action:'random',confirm:true},
    export_canvas_preview:{boardId:'b',ids:Array.from({length:1000},(_,i)=>`text-${i}`)},update_canvas_view:{boardId:'b',theme:'light',background:null,gridSize:16,confirm:true},
    canvas_history:{boardId:'b',action:'undo',confirm:true},list_canvas_commands:{},
    execute_canvas_command:{boardId:'b',commandId:'safe',confirm:true},
    process_canvas_images:{boardId:'b',ids:['a'],action:'downscale',maxEdge:1024,confirm:true},
    start_canvas_generation:{boardId:'b',providerId:'p',prompt:'test',params:{op:'text-to-image',nested:{value:[1,null,'']}},inputIds:[],requestId:'stdio-gen',confirm:true},
    get_canvas_generation:{taskId:'task-1',includeArtifacts:true},cancel_canvas_generation:{taskId:'task-1',confirm:true},list_canvas_ai_providers:{},
    apply_canvas_generation:{taskId:'task-1',boardId:'b',confirm:true},
    edit_canvas_nodes:{boardId:'b',upsert:[{id:'a',x:20}],confirm:true},
  };
  for(const [operation,input] of Object.entries(args)) {
    const result=rpc('tools/call',{name:operation,arguments:input});
    const message=(await renderer.poll()).data.request;
    assert.equal(message.operation,operation);
    assert.deepEqual(message.args,input);
    assert.equal((await renderer.result(message.id,operation==='export_canvas_preview'?preview:{ok:true,operation})).status,200);
    const response=(await result).result;
    assert.ok(!response.isError,operation);
    if(operation==='export_canvas_preview') {
      assert.deepEqual(response.content[1],{type:'image',mimeType:'image/png',data:png});
      assert.equal(JSON.parse(response.content[0].text).data,undefined);
    } else assert.equal(JSON.parse(response.content[0].text).operation,operation);
  }
  const poll=renderer.poll();
  await delay(20);
  await new Promise(resolve=>f.server.close(resolve));
  assert.deepEqual((await poll).data,{request:null});
});
