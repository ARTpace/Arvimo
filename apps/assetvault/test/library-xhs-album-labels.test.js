import test from 'node:test';
import assert from 'node:assert/strict';
import {withXhsAlbumLabels} from '../server/xhs-classify-service.mjs';

test('收藏卡片只标记已核验且名称可确认的专辑，清除失效旧标记',()=>{
 const data={albums:[{id:'ai',title:'AI 工具'}],items:[{pid:'saved'},{pid:'unknown',albumName:'旧名称'},{pid:'deleted'}]};
 const result=withXhsAlbumLabels(data,{saved:'ai',deleted:'removed'},{});
 assert.equal(result.items[0].albumName,'AI 工具');assert.equal(result.items[0].albumId,'ai');
 assert.equal(result.items[1].albumName,'');assert.equal(result.items[2].albumName,'');
 assert.equal(result.items[2].albumId,'removed');assert.equal(result.items[2].albumMembership,'filed');
 assert.equal(data.items[0].albumName,undefined);
});

test('已有缓存标签完整提供给收藏筛选和整理，超过12个不截断',()=>{
 const tags=Array.from({length:26},(_,i)=>'标签'+i);
 const result=withXhsAlbumLabels({items:[{pid:'note',tags:['标签0']}],albums:[]},{},{note:{tags,at:Date.now()}});
 assert.deepEqual(result.items[0].tags,tags);assert.equal(result.items[0].albumMembership,'unknown');
});

test('专辑页面以当前真实专辑为准，不使用过时整理归属',()=>{
 const result=withXhsAlbumLabels({boardId:'current',albums:[{id:'current',title:'参考'}],items:[{key:'note'}]},{note:'old'});
 assert.equal(result.items[0].albumName,'参考');assert.equal(result.items[0].albumId,'current');
});
