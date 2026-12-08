import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('shared canvas preview accepts only its same-origin parent and disposes on exit',async()=>{
 const handlers={},loads=[],parent={postMessage:()=>{}},origin='http://localhost:4179';
 let resized=0,closed=0,disconnected=0;
 const preview={loadLocalModel:value=>loads.push(value),resize:()=>resized++,close:()=>closed++};
 const source=fs.readFileSync(new URL('../src/library/model-preview.js',import.meta.url),'utf8').replace(/const \{createGltfPreview\}=await import[\s\S]*?\n\}\);/,'');
 const win={parent,addEventListener:(name,fn)=>handlers[name]=fn};
 const stage={clientWidth:0,clientHeight:0};let onResize;
 new Function('createGltfPreview','document','window','location','ResizeObserver',source)(()=>preview,{body:{},getElementById:()=>({parentElement:stage,setAttribute:()=>{}})},win,{origin,href:origin+'/model-preview.html'},class{constructor(fn){onResize=fn;}observe(){}disconnect(){disconnected++;}});
 const send=(source,origin,url)=>handlers.message({source,origin,data:{type:'assetvault:model-preview',url,name:'model.glb'}});
 send({},origin,'/model.glb');send(parent,'https://other.test','/model.glb');send(parent,origin,'javascript:alert(1)');
 assert.equal(loads.length,0);
 send(parent,origin,'/model.glb');
 send(parent,origin,'/model.glb');
 await Promise.resolve();assert.equal(loads.length,0,'hidden viewer retains pending model');
 stage.clientWidth=400;stage.clientHeight=300;onResize();
 await Promise.resolve();
 assert.deepEqual(loads,[{url:origin+'/model.glb',name:'model.glb'}]);
 assert.equal(resized,1);handlers.pagehide();assert.equal(closed,1);assert.equal(disconnected,1);
});

test('iframe load cannot swallow the later viewer-ready notification',()=>{
 const source=fs.readFileSync(new URL('../../artflow/components/cards/Model3DCanvasCard.tsx',import.meta.url),'utf8');
 const embedded=source.slice(source.indexOf('export const Model3DCanvasCard:'));
 const updates=[...embedded.matchAll(/setReady\(value => value \+ 1\)/g)];
 assert.equal(updates.length,2,'load and ready must both trigger model delivery');
});

test('built canvas page uses the exact library viewer markup and shared module',()=>{
 const index=fs.readFileSync(new URL('../src/library/index.html',import.meta.url),'utf8');
 const page=fs.readFileSync(new URL('../dist/library/model-preview.html',import.meta.url),'utf8');
 const dialog=index.match(/<dialog id="preview-dialog"[\s\S]*?<\/dialog>/)[0];
 assert.ok(page.includes(dialog));
 assert.ok(page.includes('model-preview.js'));
 const entry=fs.readFileSync(new URL('../src/library/model-preview.js',import.meta.url),'utf8');
 assert.ok(entry.includes("import('./gltf-preview.js')"));
});


test('HTTP shared preview allows same-origin canvas embedding while the home page stays protected',async()=>{
 const {createLibraryServer}=await import('../server/library.mjs');
 const {fileURLToPath}=await import('node:url');
 const server=createLibraryServer({staticRoot:fileURLToPath(new URL('../dist/library',import.meta.url))});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const page=await fetch(base+'/model-preview.html');
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'self'/);
  assert.ok((await page.text()).includes('id="viewer-canvas"'));
  const entry=await fetch(base+'/model-preview.js');assert.equal(entry.status,200);
  const module=await fetch(base+'/gltf-preview.js');assert.equal(module.status,200);
  const home=await fetch(base+'/');
  assert.match(home.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
