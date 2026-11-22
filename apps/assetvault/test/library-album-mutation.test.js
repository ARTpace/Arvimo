import test from 'node:test';
import assert from 'node:assert/strict';
import {mutateAlbumImmediately} from '../src/library/album-mutation.js';

test('新建立即出现并在成功后替换真实专辑，不等待整表刷新',async()=>{
 const ps={boards:[]};let finish,saved=0;
 const pending=mutateAlbumImmediately(ps,{action:'create',name:'工具'},{request:()=>new Promise(resolve=>finish=resolve),render(){},save:()=>saved++,token:()=> 'one'});
 assert.equal(ps.boards[0].title,'工具');assert.equal(ps.boards[0].pending,true);assert.equal(saved,0);
 finish({board:{id:'real',title:'工具',url:'/board/real'}});await pending;
 assert.equal(ps.boards.length,1);assert.equal(ps.boards[0].id,'real');assert.equal(saved,1);
});
test('删除立即移除，失败按原位置恢复，不覆盖期间的新建专辑',async()=>{
 const first={id:'one'},second={id:'two'},ps={boards:[first,second]};let fail;
 const pending=mutateAlbumImmediately(ps,{action:'remove',boardId:'one'},{request:()=>new Promise((_resolve,reject)=>fail=reject),render(){},save(){}});
 assert.deepEqual(ps.boards,[second]);ps.boards.push({id:'new'});fail(Error('offline'));
 await assert.rejects(pending,/offline/);assert.deepEqual(ps.boards.map(board=>board.id),['one','two','new']);
});
test('创建失败只移除临时卡片，成功但缺少ID保留待同步状态',async()=>{
 const ps={boards:[]};
 await assert.rejects(mutateAlbumImmediately(ps,{action:'create',name:'失败'},{request:async()=>{throw Error('拒绝');},render(){},save(){},token:()=> 'fail'}),/拒绝/);
 assert.equal(ps.boards.length,0);
 await mutateAlbumImmediately(ps,{action:'create',name:'成功'},{request:async()=>({ok:true}),render(){},save(){},token:()=> 'ok'});
 assert.equal(ps.boards[0].unresolved,true);assert.equal(ps.boards[0].pending,false);
});
