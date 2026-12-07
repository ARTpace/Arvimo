import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiscoveryFeed} from '../src/library/discovery-feed.js';

const wait = async fn => {
 for(let i=0;i<200&&!fn();i++)await new Promise(r=>setTimeout(r,5));
 assert.ok(fn());
};

test('discovery restores only a matching public snapshot and ignores stale responses',async t=>{
 const pending=[];
 t.mock.method(globalThis,'fetch',(_url,{body})=>new Promise(resolve=>pending.push({body:JSON.parse(body),resolve})));
 const finish=(req,models,status=200)=>req.resolve(new Response(JSON.stringify({models,error:'offline'}),{status}));
 const storage=new Map();
 function boot(id='account-A',scope=['all','models'],enabled=true){
  const row={rows:[],pending:[],visited:new Set(),token:0};
  const frames=[];
  const feed=createDiscoveryFeed({state:{feeds:{search:row},selected:new Set()},resultIdentity:()=>id,resultScope:()=>scope,
   resultStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},feedEnabled:()=>enabled,
   showsFeed:()=>true,renderGrid:()=>frames.push({busy:row.busy,ids:row.rows.map(m=>m.uid)}),mergeModels:(a,b)=>[...a,...b],
   persist:()=>{},feedError:()=> 'offline'});
  const search=async (q='cat',sort='recent')=>{
   const run=feed.requestFeed('search',{q,sort});
   await wait(()=>pending.some(req=>req.body.q===q&&req.body.sort===sort));
   return {run,request:pending.splice(pending.findIndex(req=>req.body.q===q&&req.body.sort===sort),1)[0]};
  };
  return {feed,row,frames,search};
 }
 const cold=boot();const first=await cold.search();
 assert.deepEqual(cold.frames[0],{busy:true,ids:[]});
 finish(first.request,[{uid:'cat',name:'Cat',thumbnail:'https://media.sketchfab.com/cover.jpg?token=secret',url:'http://localhost/private',token:'secret'}]);
 await first.run;
 assert.doesNotMatch([...storage.values()][0],/secret|localhost|account-A/);
 const warm=boot();const hit=await warm.search();
 assert.deepEqual(warm.row.rows,[{uid:'cat',name:'Cat',thumbnail:''}]);
 finish(hit.request,[],500);await hit.run;
 assert.equal(warm.row.error,true);assert.equal(warm.row.rows[0].uid,'cat');
 for(const [id,scope,q,sort] of [['account-B',undefined,'cat','recent'],[null,undefined,'cat','recent'],['account-A',['all','images'],'cat','recent'],['account-A',undefined,'cat','popular'],['account-A',undefined,'dog','recent']]){
  const miss=boot(id,scope);const next=await miss.search(q,sort);
  assert.deepEqual(miss.row.rows,[]);
  finish(next.request,[],500);await next.run;
 }
 const race=boot();const old=await race.search();const current=await race.search('new');
 finish(current.request,[]);await current.run;
 finish(old.request,[{uid:'stale'}]);await old.run;
 assert.deepEqual(race.row.rows,[]);assert.equal(race.row.request.q,'new');assert.equal(race.row.error,false);
 const disabled=boot('account-A',undefined,false);
 await disabled.feed.requestFeed('search',{q:'cat',sort:'recent'});assert.equal(pending.length,0);
});
