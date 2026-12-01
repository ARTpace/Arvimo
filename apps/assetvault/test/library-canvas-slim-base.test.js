// 宿主发给服务端的 base 只带 assets 的 id（不发 900KB 资产表）。
// 这条用例锁住语义：slim base 仍然算得出「哪些资产是新增」、仍然参与 boards/nodes 三方合并。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {createLibraryStorage} from '../server/library-storage.mjs';
import {createImportRoots} from '../server/import-roots.mjs';
import {createLocalFileImporter} from '../server/local-file-import.mjs';
import {createDropImporter} from '../server/drop-import.mjs';
import {createCanvasBoards} from '../server/canvas-boards.mjs';

const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const board=(id,name)=>({id,name,panOffset:{x:0,y:0},zoom:1,canvasBackgroundColor:'#18181b',operationHistory:[],operationHistoryIndex:-1});
// 不带 locator 的资产走「无源」分支，id 原样保留；data: 源的会被服务端重映射成库 uid，不适合当
// 「有没有算错 oldAssets」的探针。
const asset=(id,name)=>({id,kind:'image',sourceKind:'legacy-inline',metadata:{name}});
const doc=()=>({
  format:'artflow-project',version:2,
  boards:[board('canvas-one','参考图')],
  assets:[asset('asset-1','参考.png')],
  nodes:[{id:'node-1',boardId:'canvas-one',assetId:'asset-1',nodeType:'image',x:10,y:20,width:200,height:200,zIndex:0,properties:{name:'参考.png'}}],
});
const slimBase=base=>({...base,assets:(base.assets||[]).map(item=>({id:item.id}))});

async function fixture(t){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'arvimo-slim-base-'));
  const storage=createLibraryStorage(dataDir),importRoots=createImportRoots(dataDir);
  const localImporter=createLocalFileImporter({storage,importRoots,dataDir});
  const dropImporter=createDropImporter({dataDir,importRoots,localImporter});
  const service=createCanvasBoards({storage,dataDir,dropImporter,localImporter});
  t.after(async()=>{await storage.close();await fs.rm(dataDir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  return {service};
}

test('只带 id 的 base 仍能完成合并，新增资产不会被当成「已在档」',async t=>{
  const f=await fixture(t);
  const initial=await f.service.read();
  await f.service.save({document:doc(),base:initial});

  const base=await f.service.read();
  const next=structuredClone(base);
  // 新增一个资产 + 一个节点；base 只保留 id。
  next.assets.push(asset('asset-2','新图.png'));
  next.nodes.push({id:'node-2',boardId:'canvas-one',assetId:'asset-2',nodeType:'image',x:300,y:20,width:200,height:200,zIndex:1,properties:{name:'新图.png'}});
  next.boards[0].zoom=2;

  const saved=await f.service.save({document:next,base:slimBase(base)});
  assert.equal(saved.ok,true);
  assert.equal(saved.document.boards[0].zoom,2,'boards 的三方合并仍然生效');
  assert.deepEqual(saved.document.assets.map(item=>item.id).sort(),['asset-1','asset-2'],'两个资产都在档');
  // 节点可见性由「库集合成员」决定（reconcile 会按 collectionUids 过滤），这里只验资产与画板，
  // 不去断言节点——那需要先把资产真的登记进库集合，与本用例要锁的语义无关。
  const reread=await f.service.read();
  assert.equal(reread.assets.length,2);
});
