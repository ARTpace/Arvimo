import test from 'node:test';
import assert from 'node:assert/strict';
import {filterXhsUnfiledItems,filterPictureAlbumItems} from '../src/library/picture-page.js';
import {matchAlbumByText} from '../server/xhs-classify.mjs';

test('全部收藏未整理筛选排除已确认归属，保留未知；清除后恢复原列表及顺序',()=>{
 const ps={platform:'xiaohongshu',mode:'images',url:'https://www.xiaohongshu.com/user/collect?tab=note',onlyUnfiled:true};
 const items=[{pid:'done',albumId:'known'},{pid:'unknown',tags:['Blender']},{pid:'recorded',albumMembership:'filed'},{pid:'older',title:'旧笔记'}];
 assert.deepEqual(filterXhsUnfiledItems(ps,items).map(item=>item.pid),['unknown','older']);
 assert.deepEqual(filterPictureAlbumItems(filterXhsUnfiledItems(ps,items),'blender').map(item=>item.pid),['unknown']);
 assert.equal(filterXhsUnfiledItems({...ps,onlyUnfiled:false},items),items);
 assert.equal(filterXhsUnfiledItems({...ps,url:'https://www.xiaohongshu.com/board/abc'},items),items);
});

test('第13个之后的标签仍可匹配专辑，依据明确显示为标签',()=>{
 const tags=[...Array.from({length:20},(_,i)=>'话题'+i),'三维建模'];
 const result=matchAlbumByText({title:'今天的分享',tags},[{id:'3d',title:'三维建模'}]);
 assert.equal(result.albumId,'3d');assert.match(result.reason,/标签/);
});
