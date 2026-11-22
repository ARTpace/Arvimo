import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('watch托管后台重启由监视器接管，普通独立后台仍自行重启',async()=>{
 const source=readFileSync(new URL('../server/library.mjs',import.meta.url),'utf8');
 const start=source.indexOf('  const restartServer=async()=>{'),end=source.indexOf("    const log=path.join(downloads.dataDir,'library-server.log');",start);
 const fn=source.slice(start,end)+'return "spawn";};this.restart=restartServer;';
 for(const [watch,connected,expected]of [['1',true,undefined],['1',false,'spawn'],[undefined,false,'spawn']]){
  let touched=0,closed=0;
  const context=vm.createContext({process:{env:{WATCH_REPORT_DEPENDENCIES:watch},connected},server:{close(){closed++;},closeAllConnections(){}},lanListener:{close:async()=>{}},downloads:{close:async()=>{}},Date,fs:{utimes:async()=>{touched++;}},fileURLToPath:()=>'/server/library.mjs'});
  vm.runInContext(fn.replace('import.meta.url','"file:///server/library.mjs"'),context);
  assert.equal(await context.restart(),expected);assert.equal(touched,expected===undefined?1:0);assert.equal(closed,1);
 }
});
