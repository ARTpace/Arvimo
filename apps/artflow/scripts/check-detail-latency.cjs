require('./register-typescript.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const source=fs.readFileSync(require('node:path').join(__dirname,'../components/ImageDetailLayer.tsx'),'utf8');
const start=source.indexOf('const schedule=(delay=80)=>');
const end=source.indexOf('const unsubscribe=',start);
assert.ok(start>=0&&end>start);
const code=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
let clock=0,sequence=0;
const timers=new Map(),plans=[];
const schedule=new Function('setTimeout','clearTimeout','plan','let live=true,timer;'+code+';return schedule;')(
 (fn,delay)=>{const id=++sequence;timers.set(id,{at:clock+delay,fn});return id;},id=>timers.delete(id),()=>plans.push(clock));
function advance(to){
 while(true){const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>to)break;clock=next[1].at;timers.delete(next[0]);next[1].fn();}
 clock=to;
}
for(let i=0;i<=18;i++){advance(i*10);schedule();}
assert.deepEqual(plans,[80,160],'continuous camera input must not postpone detail planning until gesture end');
schedule(0);advance(clock);
assert.equal(plans.at(-1),180,'ready metadata must preempt the remaining throttle delay');
assert.doesNotMatch(source,/getImagePreparationQueue/,'tiles must be decoded once by the bounded worker, not predecoded a second time');
assert.doesNotMatch(source,/viewportStore\?\.isTransient\(\)/,'a ready detail surface must not wait for the entire camera gesture to finish');
console.log('detail latency checks: continuous input is throttled, metadata schedules immediately, one worker decode path, no gesture-end display gate: ok');
