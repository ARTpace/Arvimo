import test from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {createLibraryServer} from '../server/library.mjs';
import {createClient} from '../server/ai-client.mjs';
import {createCanvasHandlers} from '../server/canvas-mcp.mjs';

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arvimo-canvas-mcp-'));
  const staticRoot=path.join(dir,'dist','library');
  const server=createLibraryServer({staticRoot,cacheDir:dir,downloads:{dataDir:dir,jobs:[],snapshot:()=>({jobs:[]})},collect:false,backup:false,lanSharing:{handle:async()=>false}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
    assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const baseUrl=`http://127.0.0.1:${server.address().port}`;
  const client=createClient({baseUrl});
  return {client,tools:createCanvasHandlers(client),baseUrl,staticRoot};
}

test('安装版从随包静态目录返回画布入口',async t=>{
  const {baseUrl,staticRoot}=await fixture(t);
  const artflow=path.join(staticRoot,'artflow');
  const html='<div id="root"></div>';
  await fs.mkdir(artflow,{recursive:true});
  await fs.writeFile(path.join(artflow,'index.html'),html);
  // 安装目录的旁边没有 Artflow 源码工程。
  const sourceIndex=fileURLToPath(new URL('../../artflow/dist/index.html',import.meta.url));
  const realExists=fsSync.existsSync;
  const mockedExists=t.mock.method(fsSync,'existsSync',file=>file!==sourceIndex&&realExists(file));
  syncBuiltinESMExports();
  try{
    const response=await fetch(baseUrl+'/artflow/index.html');
    assert.equal(response.status,200);
    assert.equal(await response.text(),html);
  }finally{
    mockedExists.mock.restore();
    syncBuiltinESMExports();
  }
});

test('画布 MCP 经真实 HTTP 存档创建、读取、编辑、分页和删除，保留其他画板',async t=>{
  const {client,tools}=await fixture(t);
  const initial=await tools.list_canvas_boards();
  assert.ok(initial.total>0);
  const created=await tools.manage_canvas_board({action:'create',boardId:'mcp-board',name:'MCP 参考',confirm:true});
  assert.equal(created.board.name,'MCP 参考');
  await tools.manage_canvas_board({action:'create',boardId:'mcp-board',name:'MCP 参考',confirm:true});
  assert.equal((await tools.list_canvas_boards()).total,initial.total+1);
  await tools.edit_canvas_nodes({boardId:'mcp-board',confirm:true,upsert:[
    {id:'note-one',nodeType:'text',x:30,y:50,properties:{text:'雪地与木屋'}},
    {id:'note-two',nodeType:'text',properties:{text:'第二张参考'}},
  ]});
  const page=await tools.get_canvas_board({boardId:'mcp-board',limit:1});
  assert.equal(page.total,2);assert.equal(page.nextOffset,1);
  await tools.edit_canvas_nodes({boardId:'mcp-board',confirm:true,upsert:[{id:'note-one',x:200,width:420,properties:{text:'冷色环境',fontSize:28}}]});
  const node=(await tools.get_canvas_board({boardId:'mcp-board'})).nodes.find(item=>item.id==='note-one');
  assert.equal(node.x,200);assert.equal(node.y,50);assert.equal(node.width,420);
  assert.equal(node.properties.text,'冷色环境');assert.equal(node.properties.fontColor,'#ffffff');
  await tools.manage_canvas_board({action:'rename',boardId:'mcp-board',name:'新名字',confirm:true});
  assert.equal((await tools.get_canvas_board({boardId:'mcp-board'})).board.name,'新名字');
  await tools.edit_canvas_nodes({boardId:'mcp-board',confirm:true,removeIds:['note-one']});
  assert.equal((await tools.get_canvas_board({boardId:'mcp-board'})).total,1);
  await tools.manage_canvas_board({action:'delete',boardId:'mcp-board',confirm:true});
  assert.deepEqual((await tools.list_canvas_boards()).boards,initial.boards);
  assert.ok((await client.readCanvasProject()).nodes.every(item=>item.boardId!=='mcp-board'));
});

test('无效批次和跨画板编辑不产生部分写入，既有资产通过合集联动进入画布',async t=>{
  const {client,tools}=await fixture(t);
  await tools.manage_canvas_board({action:'create',boardId:'target',name:'目标',confirm:true});
  await tools.manage_canvas_board({action:'create',boardId:'other',name:'其他',confirm:true});
  await tools.edit_canvas_nodes({boardId:'other',confirm:true,upsert:[{id:'other-node',nodeType:'text',properties:{text:'保留'}}]});
  await assert.rejects(tools.edit_canvas_nodes({boardId:'target',confirm:true,upsert:[
    {id:'first',nodeType:'text',properties:{text:'不应写入'}},{id:'other-node',x:1},
  ]}),/其他画板/);
  await assert.rejects(tools.edit_canvas_nodes({boardId:'target',confirm:true,upsert:[{id:'bad',nodeType:'text',width:-2,properties:{text:'错误'}}]}),/无效/);
  await assert.rejects(tools.manage_canvas_board({action:'delete',boardId:'other'}),/confirm/);
  assert.equal((await tools.get_canvas_board({boardId:'target'})).total,0);

  const base=await client.readCanvasProject(),document=structuredClone(base);
  document.assets.push({id:'fixture-image',kind:'image',sourceKind:'legacy-inline',locator:{previewRef:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',mimeType:'image/png'},metadata:{}});
  document.nodes.push({id:'fixture-image-node',boardId:'other',assetId:'fixture-image',nodeType:'image',x:0,y:0,width:200,height:200,properties:{name:'参考图'}});
  const saved=await client.saveCanvasProject({base,document});
  const uid=saved.nodes.find(item=>item.id==='fixture-image-node').assetId;
  await assert.rejects(tools.manage_canvas_board({action:'add_assets',boardId:'target',uids:[uid,'missing-asset'],confirm:true}),/尚未入库/);
  assert.equal((await tools.get_canvas_board({boardId:'target'})).total,0);
  await tools.manage_canvas_board({action:'add_assets',boardId:'target',uids:[uid],confirm:true});
  const added=await tools.get_canvas_board({boardId:'target'});
  assert.equal(added.total,1);assert.equal(added.assets[0].id,uid);
  await tools.manage_canvas_board({action:'remove_assets',boardId:'target',uids:[uid],confirm:true});
  assert.equal((await tools.get_canvas_board({boardId:'target'})).total,0);
  assert.ok((await tools.get_canvas_board({boardId:'other'})).nodes.some(node=>node.assetId===uid));
});

test('stdio 握手以 Arvimo 名称返回素材库与画布工具并完成画布读写',async t=>{
  const {baseUrl}=await fixture(t);
  const child=spawn(process.execPath,[fileURLToPath(new URL('../server/ai-mcp.mjs',import.meta.url))],{env:{...process.env,AV_BASE_URL:baseUrl},stdio:['pipe','pipe','pipe'],windowsHide:true});
  const lines=readline.createInterface({input:child.stdout}),pending=new Map();
  let sequence=0;
  lines.on('line',line=>{const message=JSON.parse(line);pending.get(message.id)?.(message);});
  const call=(method,params)=>new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('MCP timeout'));},8000);
    pending.set(id,value=>{clearTimeout(timer);pending.delete(id);resolve(value);});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
  });
  t.after(()=>{lines.close();child.kill();});
  const init=await call('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}});
  assert.equal(init.result.serverInfo.name,'arvimo');
  const listing=await call('tools/list',{});
  assert.ok(listing.result.tools.some(tool=>tool.name==='search_library'));
  assert.ok(listing.result.tools.some(tool=>tool.name==='edit_canvas_nodes'));
  const created=await call('tools/call',{name:'manage_canvas_board',arguments:{action:'create',name:'协议测试',boardId:'rpc-board',confirm:true}});
  assert.ok(!created.result.isError);assert.equal(JSON.parse(created.result.content[0].text).boardId,'rpc-board');
  const read=await call('tools/call',{name:'get_canvas_board',arguments:{boardId:'rpc-board'}});
  assert.equal(JSON.parse(read.result.content[0].text).board.name,'协议测试');
});
