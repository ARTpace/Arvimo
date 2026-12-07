import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../src/library/app.js',import.meta.url),'utf8');
const binding=source.slice(source.indexOf(" $('#select-all').onclick="),source.indexOf(' const handleSelectionAction='));
function setup({catalogReady=Promise.resolve()}={}){
 const response=Promise.withResolvers(),requested=Promise.withResolvers(),buttons={'#select-all':{},'#deselect':{}};
 const state={route:'library',filter:'all',selected:new Set()};let synced=0;
 const context=vm.createContext({state,$:id=>buttons[id],storage:{catalogReady},selectAllRequest:0,filtered:()=>[{uid:'a'},{uid:'b'}],fetch:()=>{requested.resolve();return response.promise;},rangeSelect:{exitSelectionMode(){}},syncSelectionUI:()=>synced++});
 vm.runInContext(binding,context);
 return {state,context,response,requested,buttons,start:()=>buttons['#select-all'].onclick(),synced:()=>synced};
}
for(const change of ['route','category','search','replace','cancel']){
 test(`late select-all is ignored after ${change}`,async()=>{
  const f=setup(),pending=f.start();await f.requested.promise;
  if(change==='cancel')f.buttons['#deselect'].onclick();
  else {f.context.selectAllRequest++;f.state.selected.add('new');}
  if(change==='replace')f.response.reject(Error('stale failure'));
  else f.response.resolve({ok:true,json:async()=>({uids:['a','b']})});
  await pending;
  assert.deepEqual([...f.state.selected],change==='cancel'?[]:['new']);
  assert.equal(f.synced(),change==='cancel'?1:0);
 });
}
test('current select-all waits for catalog then intersects server UIDs with the view',async()=>{
 const catalog=Promise.withResolvers(),f=setup({catalogReady:catalog.promise}),pending=f.start();
 assert.equal(f.synced(),0);catalog.resolve();
 f.response.resolve({ok:true,json:async()=>({uids:['b','hidden']})});await pending;
 assert.deepEqual([...f.state.selected],['b']);assert.equal(f.synced(),1);
});
