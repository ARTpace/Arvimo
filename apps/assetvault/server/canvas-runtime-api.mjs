import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {validateCanvasRuntimeCall,finishCanvasRuntimeResult} from './canvas-runtime-mcp.mjs';

const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const error=(status,message)=>Object.assign(Error(message),{status});
const reply=(res,status,value)=>{
  if(res.destroyed||res.writableEnded)return;
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
};
const equal=(a,b)=>{
  const actual=Buffer.from(a),expected=Buffer.from(b);
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
};

async function readBody(req,limit) {
  let size=0;
  const chunks=[];
  for await(const chunk of req) {
    size+=chunk.length;
    if(size>limit)throw error(413,'画布请求过大');
    chunks.push(chunk);
  }
  try {
    const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error();
    return value;
  } catch {throw error(400,'无效的 JSON 请求');}
}

function fields(value,allowed) {
  if(Object.keys(value).some(key=>!allowed.includes(key)))throw error(400,'请求包含不支持的字段');
}

function canonical(value) {
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}

export function createCanvasRuntimeApi({auth=null,pollMs=20_000,sessionMs=45_000,requestMs=120_000,
  maxPending=32,maxRequests=100_000,maxSessions=4096,maxGenerations=256,rateLimit=120,rateWindowMs=60_000}={}) {
  let session=null,leaseTimer=null,waiter=null,disposed=false;
  let rateStart=Date.now(),rateCount=0;
  const pending=new Map(),seen=new Set(),retired=new Set(),generations=new Map();
  let queue=[];

  function finish(id,err,result) {
    const item=pending.get(id);
    if(!item)return;
    pending.delete(id);
    queue=queue.filter(queued=>queued!==id);
    clearTimeout(item.timer);
    const indeterminate=!!err&&item.delivered&&[499,503,504].includes(err.status);
    const response={status:err?.status|| (err?400:200),data:err?{error:err.message,
      ...(indeterminate?{code:'CANVAS_RUNTIME_INDETERMINATE',indeterminate:true,requestId:id}:{}),
    }:result??null};
    if(indeterminate)response.data.error+='（indeterminate：已投递，执行结果不确定，请勿换 requestId 重试）';
    const generation=generations.get(id);
    if(generation)generation.response=response;
    for(const [res,onClose] of item.clients) {
      res.off('close',onClose);
      reply(res,response.status,response.data);
    }
    item.clients.clear();
  }

  function attachClient(id,res) {
    const item=pending.get(id);
    if(item.clients.size>=8)throw error(429,'同一生成请求等待客户端过多');
    const onClose=()=>{
      item.clients.delete(res);
      if(!item.clients.size&&(!generations.has(id)||!item.delivered))finish(id,error(499,'调用客户端已断开'));
    };
    item.clients.set(res,onClose);
    res.once('close',onClose);
  }

  function finishPoll(request=null) {
    if(!waiter)return;
    const current=waiter;
    waiter=null;
    clearTimeout(current.timer);
    current.res.off('close',current.onClose);
    reply(current.res,200,{request});
  }

  function expire() {
    if(!session)return;
    retired.add(session.id);
    session=null;
    clearTimeout(leaseTimer);
    finishPoll();
    for(const id of pending.keys())finish(id,error(503,'画布会话已离线或过期'));
  }

  function touch() {
    session.expires=Date.now()+sessionMs;
    clearTimeout(leaseTimer);
    leaseTimer=setTimeout(expire,sessionMs);
    leaseTimer.unref?.();
  }

  function status() {
    if(session&&Date.now()>=session.expires)expire();
    return {online:!!session,sessionId:session?.id??null};
  }

  function guard(req,renderer) {
    if(req.lanVisitor||!loopback.has(req.socket.remoteAddress)||req.headers['x-sfx-local']!=='1')throw error(403,'仅本机请求可以访问画布运行时');
    const host=new URL(`http://${req.headers.host}`);
    if(!['127.0.0.1','localhost','[::1]'].includes(host.hostname))throw error(403,'无效的本机 Host');
    const origin=req.headers.origin;
    if(origin&&origin!==host.origin||['cross-site','same-site','none'].includes(req.headers['sec-fetch-site']))throw error(403,'画布运行时要求同源请求');
    if(!renderer)return;
    // Fetch Metadata cannot be set by a browser script. GET fetch uses Referer instead of Origin.
    let source=origin;
    if(!source&&req.headers.referer)try{source=new URL(req.headers.referer).origin;}catch{}
    if(source!==host.origin||req.headers['sec-fetch-site']!=='same-origin'
      ||!['cors','same-origin'].includes(req.headers['sec-fetch-mode'])
      ||auth&&!auth.currentUser(req))throw error(403,'仅已登录的同源 renderer 可以领取和提交请求');
  }

  function owns(req,id) {
    status();
    if(!session||id!==session.id)throw error(409,'画布会话已过期');
    if(!equal(String(req.headers['x-canvas-runtime-token']||''),session.secret)||session.owner!==(auth?.currentUser(req)?.name??''))throw error(403,'画布会话不属于当前客户端');
  }

  function deliver() {
    if(!waiter)return;
    while(queue.length) {
      const id=queue.shift(),item=pending.get(id);
      if(Date.now()>=item.expiresAt){finish(id,error(504,'画布运行时请求超时，未自动重试'));continue;}
      item.delivered=true;
      const {path:exportPath,...rendererArgs}=item.args;
      finishPoll({id,operation:item.operation,args:item.operation==='export_canvas_preview'?rendererArgs:item.args,expiresAt:item.expiresAt});
      break;
    }
  }

  async function handle(req,res,url) {
    if(!url.pathname.startsWith('/api/canvas-runtime/'))return false;
    try {
      if(disposed)throw error(503,'画布运行时已关闭');
      const endpoint=url.pathname.slice('/api/canvas-runtime/'.length);
      const renderer=['register','poll','result','unregister'].includes(endpoint);
      guard(req,renderer);
      if(auth&&auth.gate(req,res,url))return true;
      const methods={register:'POST',poll:'GET',result:'POST',unregister:'POST',call:'POST',status:'GET'};
      if(!Object.hasOwn(methods,endpoint))throw error(404,'未知画布运行时接口');
      if(req.method!==methods[endpoint])throw error(405,'请求方法不支持');
      status();
      if(endpoint==='status') {reply(res,200,status());return true;}
      if(endpoint==='poll') {
        owns(req,url.searchParams.get('sessionId'));
        if(waiter)throw error(409,'当前会话已有长轮询');
        touch();
        const onClose=()=>{if(waiter?.res===res){clearTimeout(waiter.timer);waiter=null;}};
        waiter={res,onClose,timer:setTimeout(()=>finishPoll(),pollMs)};
        res.once('close',onClose);
        deliver();
        return true;
      }
      // Reject a forged result before accepting a potentially large PNG body.
      if(endpoint==='result'||endpoint==='unregister')owns(req,session?.id);
      const input=await readBody(req,endpoint==='result'?90*1024*1024:endpoint==='call'?9*1024*1024:4096);
      if(disposed||res.destroyed)return true;
      if(endpoint==='register') {
        fields(input,['sessionId']);
        if(!identifier(input.sessionId))throw error(400,'sessionId 无效');
        status();
        if(session) {
          if(input.sessionId!==session.id)throw error(409,'已有在线画布会话，不能抢占');
          owns(req,input.sessionId);
        } else {
          if(retired.has(input.sessionId))throw error(409,'不能复用已过期 sessionId');
          if(retired.size>=maxSessions)throw error(429,'画布会话数量已达上限');
          session={id:input.sessionId,secret:randomBytes(32).toString('hex'),owner:auth?.currentUser(req)?.name??''};
        }
        touch();
        reply(res,200,{sessionId:session.id,rendererToken:session.secret});
      } else if(endpoint==='unregister') {
        fields(input,['sessionId']);
        owns(req,input.sessionId);
        expire();
        reply(res,200,{ok:true});
      } else if(endpoint==='result') {
        fields(input,['sessionId','id','result','error']);
        owns(req,input.sessionId);
        if(!identifier(input.id))throw error(400,'请求 id 无效');
        const item=pending.get(input.id);
        if(!item||!item.delivered||item.settling)throw error(409,'请求已完成、过期或尚未领取');
        if(Date.now()>=item.expiresAt){finish(input.id,error(504,'画布运行时请求超时，未自动重试'));throw error(409,'请求已过期');}
        if(Object.hasOwn(input,'result')===Object.hasOwn(input,'error'))throw error(400,'必须提供 result 或 error 其中一项');
        if(Object.hasOwn(input,'error')&&(typeof input.error!=='string'||!input.error||input.error.length>4000))throw error(400,'error 必须为错误消息字符串');
        if(generations.has(input.id)&&JSON.stringify(input.result??null).length>65536)throw error(413,'生成任务响应超过 64 KiB');
        touch();
        item.settling=true;
        try {
          if(input.error)finish(input.id,error(422,input.error));
          else {
            const result=await finishCanvasRuntimeResult(item.operation,item.args,input.result);
            finish(input.id,null,result);
          }
          reply(res,200,{ok:true});
        } catch(err) {finish(input.id,err);throw err;}
      } else {
        fields(input,['operation','args','requestId']);
        validateCanvasRuntimeCall(input.operation,input.args);
        const id=input.requestId??input.args.requestId??randomUUID();
        if(!identifier(id)||input.args.requestId&&input.args.requestId!==id)throw error(400,'requestId 无效或不一致');
        const isGeneration=input.operation==='start_canvas_generation';
        const fingerprint=isGeneration?createHash('sha256').update(JSON.stringify(canonical(input.args))).digest('hex'):null;
        const generation=generations.get(id);
        if(generation) {
          if(!isGeneration||generation.fingerprint!==fingerprint)throw error(409,'requestId 已用于不同参数');
          if(generation.response)reply(res,generation.response.status,generation.response.data);
          else attachClient(id,res);
          return true;
        }
        if(seen.has(id))throw error(409,'requestId 已使用，不会重放');
        if(!status().online)throw error(503,'画布运行时离线，请打开桌面画布');
        if(Date.now()-rateStart>=rateWindowMs){rateStart=Date.now();rateCount=0;}
        if(pending.size>=maxPending||seen.size>=maxRequests||rateCount>=rateLimit||isGeneration&&generations.size>=maxGenerations)throw error(429,'画布请求队列或速率已达上限');
        rateCount++;
        // ponytail: bounded process-lifetime IDs fail closed at capacity; never evict and replay a timed-out write.
        seen.add(id);
        if(isGeneration)generations.set(id,{fingerprint,response:null});
        const timer=setTimeout(()=>finish(id,error(504,'画布运行时请求超时，未自动重试')),requestMs);
        pending.set(id,{clients:new Map(),timer,operation:input.operation,args:input.args,delivered:false,settling:false,expiresAt:Date.now()+requestMs});
        attachClient(id,res);
        queue.push(id);
        deliver();
      }
    } catch(err) {reply(res,err.status||400,{error:err.message||'画布运行时请求失败'});}
    return true;
  }

  function dispose() {
    if(disposed)return;
    disposed=true;
    expire();
    clearTimeout(leaseTimer);
    seen.clear();
    retired.clear();
    generations.clear();
  }
  return {handle,status,dispose};
}
