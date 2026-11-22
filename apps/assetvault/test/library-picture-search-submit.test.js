import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {pictureLocalSearchable} from '../src/library/picture-page.js';

test('普通搜索可访问共享拆词回调，不再抛expandSearchQuery未定义',async()=>{
 const source=readFileSync(new URL('../src/library/app.js',import.meta.url),'utf8');
 const initialize=source.split('\n').find(line=>line.startsWith('let expandSearchQuery='));
 assert.ok(initialize);
 const search=source.match(/async function startSearch\(options\)\{[\s\S]*?\n\}/)[0];
 let called=0;
 const context=vm.createContext({state:{route:'discover'},pictureLocalSearchable,clearTimeout,searchTimer:0,searchMotionToken:0,$:selector=>selector==='#asset-query'?{value:'skill'}:{dispatchEvent(){}},updateRelatedTopics(){},CustomEvent:class{},runSearch:async()=>{called++;return true;},activeModes:()=>[],composite:()=>({rows:[]}),assistant:null});
 vm.runInContext(initialize+'\n'+search+';this.search=startSearch;',context);
 await context.search({record:true});assert.equal(called,1);
});

test('全部收藏搜索优先走本页筛选，不被残留以图搜索任务吞掉',()=>{
 const source=readFileSync(new URL('../src/library/app.js',import.meta.url),'utf8');
 const bind=source.split('\n').find(line=>line.includes("$('#asset-search-form').addEventListener('submit'"));
 let handler,searches=0,imageSubmits=0;
 const input={value:'skill'};
 const context=vm.createContext({$:selector=>selector==='#asset-query'?input:{addEventListener:(_,fn)=>handler=fn},state:{route:'discover',pictureSite:{platform:'xiaohongshu',url:'https://www.xiaohongshu.com/user/collect?tab=note',mode:'images'}},pictureLocalSearchable,imageSearch:{submit:()=>{imageSubmits++;return true;}},startSearch:()=>searches++});
 vm.runInContext(bind,context);
 handler({preventDefault(){}});
 assert.equal(searches,1);assert.equal(imageSubmits,0);
 context.state.pictureSite.url='https://www.xiaohongshu.com/explore';handler({preventDefault(){}});
 assert.equal(imageSubmits,1);
});
