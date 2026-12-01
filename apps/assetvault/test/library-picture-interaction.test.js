import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiscoveryFeed,cancelPictureRequests,rememberPictureSnapshot,restorePictureSnapshot,resetDiscoveryFeeds,invalidateXhsCollectionSnapshots,invalidateXhsAlbumSnapshots} from '../src/library/discovery-feed.js';
import {mergePicturePage,PICTURE_FIRST_PAGE,pictureLocalSearchable,pictureSearchScope,filterPictureAlbumItems} from '../src/library/picture-page.js';

test('专辑搜索仅匹配已加载标题作者标签，清空恢复原数组与顺序',()=>{
 const items=[{key:'new',title:'AI 配色',author:'Alice',tags:[{name:'参考'}]},{key:'middle',title:'风景',author:'Bob'},{key:'old',title:'ai 教程',author:'Alice'}];
 assert.deepEqual(filterPictureAlbumItems(items,'AI alice').map(item=>item.key),['new','old']);
 assert.deepEqual(filterPictureAlbumItems(items,'参考').map(item=>item.key),['new']);
 assert.deepEqual(filterPictureAlbumItems(items,'没有的内容'),[]);
 assert.equal(filterPictureAlbumItems(items,'  '),items);
 assert.deepEqual(items.map(item=>item.key),['new','middle','old']);
 assert.equal(pictureLocalSearchable({platform:'xiaohongshu',mode:'images',url:'https://www.xiaohongshu.com/board/abc'}),true);
 assert.equal(pictureLocalSearchable({platform:'xiaohongshu',mode:'boards',url:'https://www.xiaohongshu.com/user/collect'}),true);
 assert.equal(pictureLocalSearchable({platform:'xiaohongshu',url:'https://www.xiaohongshu.com/explore'}),false);
});

test('小红书各页面使用对应搜索范围，关注与专辑按名称筛选，推荐仍走平台检索',()=>{
 const ps=path=>({platform:'xiaohongshu',url:`https://www.xiaohongshu.com/${path}`});
 assert.equal(pictureSearchScope({...ps('user/collect'),mode:'boards'}),'收藏专辑');
 assert.equal(pictureSearchScope({...ps('user/collect?tab=note'),mode:'images'}),'收藏笔记');
 assert.equal(pictureSearchScope(ps('user/following')),'关注用户');
 assert.equal(pictureSearchScope(ps('user/history')),'浏览记录');
 assert.equal(pictureSearchScope(ps('user/likes')),'赞过的笔记');
 assert.equal(pictureSearchScope(ps('board/abc')),'当前专辑');
 assert.equal(pictureSearchScope(ps('explore')),'');
 assert.equal(pictureSearchScope({platform:'huaban',url:'https://huaban.com/user/likes'}),'');
 const users=[{id:'one',title:'美术参考'},{id:'two',title:'AI 工具'}];
 assert.deepEqual(filterPictureAlbumItems(users,'ai').map(user=>user.id),['two']);
 assert.equal(filterPictureAlbumItems(users,''),users);
});

test('收藏完整窗口替换旧混合结果，清除自己发布的卡片并保留收藏顺序',()=>{
 const ps={platform:'xiaohongshu',mode:'images',items:[{key:'own',url:'own.jpg'},{key:'saved',url:'saved.jpg'}]};
 mergePicturePage(ps,{items:[{key:'new',url:'new.jpg'},{key:'saved',url:'saved.jpg'}],order:'collected-desc',truncated:false},84);
 assert.deepEqual(ps.items.map(item=>item.key),['new','saved']);
});
const response=data=>({ok:true,json:async()=>data});

test('推荐首次只取十条，续页设置保留，当天切回复用缓存',async t=>{
 const {state,feed}=harness(),url='https://www.xiaohongshu.com/explore';state.pageSize=96;let calls=0;
 t.mock.method(globalThis,'fetch',async request=>{calls++;const parsed=new URL(request,'http://localhost');assert.equal(parsed.searchParams.get('limit'),'10');return response({items:Array.from({length:10},(_,i)=>({pid:String(i),url:`cover${i}.jpg`})),truncated:true,personalPaging:2});});
 await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(calls,1);assert.equal(state.pictureSite.items.length,10);assert.equal(state.pictureSite.limit,10);assert.equal(state.pictureSite.loadSize,96);
 await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(calls,1);assert.equal(state.pictureSite.truncated,true);
});

test('关注浏览赞过先取十条，切回复用缓存，手动刷新才重新取数',async t=>{
 for(const kind of ['following','history','likes']){
  const {state,feed}=harness(),url=`https://www.xiaohongshu.com/user/${kind}?first-page-optimized=1`;let calls=0;
  t.mock.method(globalThis,'fetch',async request=>{calls++;const parsed=new URL(request,'http://localhost');if(calls===1){assert.equal(parsed.searchParams.get('limit'),'10');assert.equal(parsed.searchParams.has('refresh'),false);}else assert.equal(parsed.searchParams.get('refresh'),'1');return response({mode:kind==='following'?'boards':'images',boards:kind==='following'?[{id:'user',title:'用户'}]:[],items:kind==='following'?[]:[{pid:'note',url:'cover.jpg'}],personalPaging:1,truncated:true});});
  await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(calls,1);assert.equal(state.pictureSite.limit,10);
  await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(calls,1);
  await feed.reloadPictureSite();assert.equal(calls,2);
  t.mock.restoreAll();
 }
});
test('个人页来回切换复用缓存和新分页版本，手动刷新才请求，同页保留状态对象',async t=>{
 const {state,feed}=harness();let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return response({items:[{key:'note',url:'one.jpg'}],order:'liked-desc',personalPaging:2,truncated:false});});
 const url='https://www.xiaohongshu.com/user/likes?quiet-switch=1';
 await feed.openPictureUrl(url,'xiaohongshu');const first=state.pictureSite;
 await feed.openPictureUrl(url,'xiaohongshu');assert.equal(calls,1);assert.equal(state.pictureSite,first);
 await feed.reloadPictureSite();assert.equal(calls,2);assert.equal(state.pictureSite,first);
});

test('权限失败后的自动进入遵守退避，手动刷新仍可重试',async t=>{
 const {feed}=harness();const url='https://www.xiaohongshu.com/user/likes?denied-cooldown=1';let calls=0;
 rememberPictureSnapshot({platform:'xiaohongshu',url,items:[{url:'cached.jpg'}],personalPaging:2,collectionInvalidated:true});
 t.mock.method(globalThis,'fetch',async()=>{calls++;return {ok:false,json:async()=>({error:'当前账号没有权限访问'})};});
 await feed.openPictureUrl(url,'xiaohongshu');assert.equal(calls,1);
 await feed.openPictureUrl(url,'xiaohongshu');assert.equal(calls,1);
 await feed.reloadPictureSite();assert.equal(calls,2);
});
test('移动专辑更新源与目标缓存，保留全部收藏，不把移动当成取消账号收藏',()=>{
 const note={pid:'a'.repeat(24),key:'a'.repeat(24),url:'moved.jpg',albumName:'目标专辑'};
 const origin={platform:'xiaohongshu',url:'https://www.xiaohongshu.com/board/source-move',boardId:'source-move',items:[note],total:1};
 rememberPictureSnapshot(origin);
 rememberPictureSnapshot({platform:'xiaohongshu',url:'https://www.xiaohongshu.com/board/target-move',boardId:'target-move',items:[],total:0});
 const all={platform:'xiaohongshu',url:'https://www.xiaohongshu.com/user/collect?tab=note&move-test=1',items:[note],total:1};
 rememberPictureSnapshot(all);
 invalidateXhsAlbumSnapshots([note],'target-move',origin);
 assert.equal(origin.items.length,0);
 assert.equal(origin.localCollectionChanges[note.pid].collected,false);
 assert.equal(restorePictureSnapshot('xiaohongshu').items.length,1);
 assert.equal(all.items.length,1);
 const restored=restorePictureSnapshot('xiaohongshu');
 assert.equal(restored.items[0].albumName,'目标专辑');assert.equal(restored.items[0].albumId,'target-move');
});
test('旧专辑首屏与200条截断缓存重新读取，不继续恢复成已到底',async t=>{
 let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return response({mode:'images',items:[{url:'fresh.jpg'}],personalPaging:2,truncated:true});});
 for(const [url,extra,count] of [['https://www.xiaohongshu.com/board/paging-version',{boardId:'paging-version'},30],['https://www.xiaohongshu.com/explore?old-window=200',{},200]]){
  const {feed,state}=harness();
  rememberPictureSnapshot({platform:'xiaohongshu',url,mode:'images',items:Array.from({length:count},(_,i)=>({url:`old-${i}`})),personalPaging:1,truncated:false,...extra});
  await feed.openPictureAuthor(url,'xiaohongshu');
  assert.equal(state.pictureSite.items[0].url,'fresh.jpg');assert.equal(state.pictureSite.truncated,true);
 }
 assert.equal(calls,2);
});
function harness(){
 const state={route:'discover',platform:'wallhaven',source:'search',selected:new Set(),history:[],feeds:{}};
 const input={value:''};let renders=0,statusUpdates=0;
 const feed=createDiscoveryFeed({$:()=>input,state,toast:()=>{},persist:()=>{},renderGrid:()=>renders++,refreshPictureStatus:()=>statusUpdates++,mergeModels:()=>{},describeArt:()=>'',activeModes:()=>[],showsFeed:()=>false,searchHistoryUI:()=>({refresh(){}}),routeTo:name=>state.route=name,adoptPlatform:id=>state.platform=id});
 return {state,feed,renders:()=>renders,statusUpdates:()=>statusUpdates};
}

test('关注续页按用户ID去重并保留下一页状态',()=>{
 const ps={mode:'boards',boards:[{id:'one',url:'one'}],limit:24};
 const fresh=mergePicturePage(ps,{boards:[{id:'one',url:'one?new-token'},{id:'two',url:'two'}],truncated:true,personalPaging:1},84);
 assert.equal(fresh.length,1);assert.equal(ps.boards.length,2);assert.equal(ps.limit,84);assert.equal(ps.truncated,true);
});

test('赞过续页出现新点赞时按新前缀更新，不能把最新点赞追加到最后',()=>{
 const ps={platform:'xiaohongshu',items:[{key:'old',url:'old.jpg'},{key:'older',url:'older.jpg'}]};
 mergePicturePage(ps,{items:[{key:'new',url:'new.jpg'},...ps.items],order:'liked-desc',truncated:false},84);
 assert.deepEqual(ps.items.map(item=>item.key),['new','old','older']);
});

test('旧的20人个人列表缓存先展示后重新请求，不再被当成已加载完',async t=>{
 const {state,feed}=harness();const url='https://www.xiaohongshu.com/user/following?paging-regression=1';
 rememberPictureSnapshot({platform:'xiaohongshu',url,mode:'boards',boards:[{id:'old',url:'old'}],items:[],limit:24,truncated:false});
 let calls=0;
 t.mock.method(globalThis,'fetch',async request=>{calls++;assert.match(request,/refresh=1/);return response({mode:'boards',boards:[{id:'new',url:'new'}],items:[],truncated:true,personalPaging:1});});
 await feed.openPictureAuthor(url,'xiaohongshu');
 assert.equal(calls,1);assert.equal(state.pictureSite.personalPaging,1);assert.equal(state.pictureSite.boards[0].id,'new');
 await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(calls,1);
});
test('new picture queries abort old fetches and stale results cannot replace the active view',async t=>{
 const {state,feed}=harness();const requests=[];
 t.mock.method(globalThis,'fetch',(url,options)=>new Promise(resolve=>requests.push({url,options,resolve})));
 const old=feed.openPictureUrl('https://wallhaven.cc/search?q=old','wallhaven');
 const current=feed.openPictureUrl('https://wallhaven.cc/search?q=new','wallhaven');
 assert.equal(requests[0].options.signal.aborted,true);assert.ok(requests[1].url.includes(`limit=${PICTURE_FIRST_PAGE}`));
 requests[1].resolve(response({items:[{url:'new.jpg'}],truncated:true}));await current;
 requests[0].resolve(response({items:[{url:'old.jpg'}]}));await old;
 assert.equal(state.pictureSite.items[0].url,'new.jpg');assert.equal(state.pictureSite.busy,false);
});
test('resetting navigation aborts first/next requests without an error or retry',async t=>{
 const {state,feed}=harness();let calls=0;
 t.mock.method(globalThis,'fetch',(url,{signal})=>{calls++;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));});
 const pending=feed.openPictureUrl('https://wallhaven.cc/search?q=cancel','wallhaven');
 const more=new AbortController();state.pictureSite.moreController=more;
 resetDiscoveryFeeds(state);await pending;
 assert.equal(more.signal.aborted,true);assert.equal(state.pictureSite,null);assert.equal(calls,1);
});
test('warm picture snapshots retain appended items and limit without another request',async t=>{
 const {state,feed}=harness();const ps={platform:'wallhaven',url:'https://wallhaven.cc/search?q=cached',items:[{url:'one.jpg'},{url:'two.jpg'}],boards:[],limit:84,truncated:true,scrollTop:500};
 rememberPictureSnapshot(ps);let requests=0;t.mock.method(globalThis,'fetch',async()=>{requests++;throw Error('must use cache');});
 await feed.openPictureAuthor(ps.url,'wallhaven');
 assert.equal(requests,0);assert.equal(state.pictureSite.items.length,2);assert.equal(state.pictureSite.limit,84);assert.equal(state.pictureSite.scrollTop,500);assert.equal(restorePictureSnapshot('wallhaven').limit,84);
});
test('a temporary empty continuation preserves more state and retries the same limit',()=>{
 const ps={items:[{url:'a'}],limit:24,truncated:true};
 assert.deepEqual(mergePicturePage(ps,{items:[{url:'a'}],truncated:true,total:0},84),[]);
 assert.equal(ps.truncated,true);assert.equal(ps.limit,24);
 const fresh=mergePicturePage(ps,{items:[{url:'a'},{url:'b'},{url:'b'}],truncated:true},84);
 assert.equal(fresh.length,1);assert.equal(ps.limit,84);assert.equal(ps.items.length,2);
 mergePicturePage(ps,{items:ps.items,truncated:false,total:2},144);assert.equal(ps.truncated,false);assert.equal(ps.total,2);
});

test('refreshing a browsed picture window retains its extent and persisted scroll',async t=>{
 for(const changed of [false,true]){
  const {state,feed}=harness();const url=`https://wallhaven.cc/search?q=refresh-${changed}`;
  const items=Array.from({length:84},(_,i)=>({url:`https://img.test/${i}.jpg`}));
  rememberPictureSnapshot({platform:'wallhaven',url,items,limit:84,truncated:true,scrollTop:900});
  let requestedLimit;
  const updated=changed?[...items.slice(0,-1),{url:'https://img.test/new.jpg'}]:items;
  t.mock.method(globalThis,'fetch',async request=>{requestedLimit=Number(new URL(request,'https://local.test').searchParams.get('limit'));return response({items:updated,truncated:true});});
  await feed.openPictureUrl(url,'wallhaven');
  assert.equal(requestedLimit,84);assert.equal(state.pictureSite.items.length,84);assert.equal(state.pictureSite.limit,84);
  assert.equal(state.pictureSite.scrollTop,900);assert.equal(restorePictureSnapshot('wallhaven').scrollTop,900);
  assert.equal(state.pictureSite.items.at(-1).url,updated.at(-1).url);
 }
});

test('visiting and saving an expired snapshot cannot extend its response freshness',async t=>{
 const {state,feed}=harness();const url='https://wallhaven.cc/search?q=expired';
 const fetchedAt=Date.now()-11*60*1000;
 rememberPictureSnapshot({platform:'wallhaven',url,items:[{url:'old.jpg'}],limit:24,fetchedAt});
 state.pictureSite=restorePictureSnapshot('wallhaven');cancelPictureRequests(state);
 assert.equal(restorePictureSnapshot('wallhaven').fetchedAt,fetchedAt);
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return response({items:[{url:'fresh.jpg'}],truncated:false});});
 await feed.openPictureHome('wallhaven');
 assert.equal(calls,1);assert.equal(state.pictureSite.items[0].url,'fresh.jpg');
 assert.ok(state.pictureSite.fetchedAt>fetchedAt);
});

test('未变化专辑过期仍直接复用，数量变化才重新检查；手动刷新失败保留旧结果',async t=>{
 const {state,feed}=harness();const url='https://www.xiaohongshu.com/board/stable-album';
 rememberPictureSnapshot({platform:'xiaohongshu',url,items:[{url:'saved.jpg'}],limit:24,total:30,boardCount:43,truncated:true,fetchedAt:Date.now()-24*60*60*1000});
 let calls=0;t.mock.method(globalThis,'fetch',async request=>{calls++;assert.match(request,/refresh=1/);return {ok:false,json:async()=>({error:'temporarily offline'})};});
 await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(calls,0);assert.equal(state.pictureSite.items[0].url,'saved.jpg');
 state.pictureSite.mode='boards';await feed.openPictureBoard({url,count:43});assert.equal(calls,0);
 state.pictureSite.mode='boards';await feed.openPictureBoard({url,count:44});assert.equal(calls,1);assert.equal(state.pictureSite.items[0].url,'saved.jpg');
 await feed.reloadPictureSite();assert.equal(calls,2);assert.equal(state.pictureSite.error,false);assert.equal(restorePictureSnapshot('xiaohongshu').items[0].url,'saved.jpg');
});

test('普通过期页面检查失败后短暂退避，不在每次进入时重复解析',async t=>{
 const {state,feed}=harness();const url='https://wallhaven.cc/search?q=failure-backoff';
 rememberPictureSnapshot({platform:'wallhaven',url,items:[{url:'saved.jpg'}],fetchedAt:Date.now()-24*60*60*1000});
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return {ok:false,json:async()=>({error:'offline'})};});
 await feed.openPictureAuthor(url,'wallhaven');await feed.openPictureAuthor(url,'wallhaven');
 assert.equal(calls,1);assert.equal(state.pictureSite.items[0].url,'saved.jpg');
});

test('手动收藏变化使专辑缓存重新检查，失败仍保留原内容',async t=>{
 const {state,feed}=harness(),url='https://www.xiaohongshu.com/board/collection-write-cache';
 rememberPictureSnapshot({platform:'xiaohongshu',url,items:[{pid:'a'.repeat(24),url:'saved.jpg'}],truncated:false});
 invalidateXhsCollectionSnapshots('a'.repeat(24),false);
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return {ok:false,json:async()=>({error:'offline'})};});
 await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(calls,1);assert.equal(state.pictureSite.items.length,0);
});

test('取消收藏同步到单个专辑，刷新与续页返回旧条目也不能重新补回',async t=>{
 const {state,feed}=harness(),url='https://www.xiaohongshu.com/board/uncollect-album';
 const note={pid:'f'.repeat(24),key:'f'.repeat(24),url:'removed.jpg'},keep={pid:'keep',key:'keep',url:'keep.jpg'};
 rememberPictureSnapshot({platform:'xiaohongshu',url,items:[note,keep],total:2,truncated:false});
 invalidateXhsCollectionSnapshots(note.pid,false,note);
 assert.deepEqual(restorePictureSnapshot('xiaohongshu').items.map(item=>item.url),['keep.jpg']);
 t.mock.method(globalThis,'fetch',async()=>response({items:[note,keep],total:2,truncated:false}));
 await feed.openPictureAuthor(url,'xiaohongshu');assert.deepEqual(state.pictureSite.items.map(item=>item.url),['keep.jpg']);
 const fresh=mergePicturePage(state.pictureSite,{items:[note,keep],total:2,truncated:false},84);
 assert.equal(fresh.length,0);assert.equal(state.pictureSite.items.length,1);assert.equal(state.pictureSite.total,1);
});

test('收藏成功立即置顶缓存，站方列表延迟时刷新不抹掉新收藏，取消后立即移除',async t=>{
 const {state,feed}=harness(),url='https://www.xiaohongshu.com/user/collect?tab=note&instant=1';
 rememberPictureSnapshot({platform:'xiaohongshu',url,items:[{pid:'old',url:'old.jpg'}],total:82,order:'collected-desc',personalPaging:2,truncated:true});
 const note={pid:'a'.repeat(24),url:'new.jpg',title:'new'};
 invalidateXhsCollectionSnapshots(note.pid,true,note);
 const cached=restorePictureSnapshot('xiaohongshu');assert.equal(cached.items[0].url,'new.jpg');assert.equal(cached.total,83);
 t.mock.method(globalThis,'fetch',async()=>response({items:[{pid:'old',url:'old.jpg'}],order:'collected-desc',personalPaging:2,total:82,truncated:true}));
 await feed.openPictureAuthor(url,'xiaohongshu');assert.equal(state.pictureSite.items[0].url,'new.jpg');
 invalidateXhsCollectionSnapshots(note.pid,false,note);
 assert.equal(restorePictureSnapshot('xiaohongshu').items.some(item=>item.pid===note.pid),false);
});

test('unchanged cards update paging metadata without a second refresh redraw; changed covers redraw',async t=>{
 const h=harness();const url='https://wallhaven.cc/search?q=metadata';let thumb='one.jpg',total=100;
 t.mock.method(globalThis,'fetch',async()=>response({items:[{url:'image.jpg',thumb}],truncated:true,total}));
 await h.feed.openPictureUrl(url,'wallhaven');
 const before=h.renders();total=120;
 await h.feed.openPictureUrl(url,'wallhaven');
 assert.equal(h.renders(),before+1);assert.equal(h.state.pictureSite.total,120);assert.ok(h.statusUpdates()>0);
 const stable=h.renders();thumb='two.jpg';
 await h.feed.openPictureUrl(url,'wallhaven');
 assert.equal(h.renders(),stable+2);assert.equal(h.state.pictureSite.items[0].thumb,'two.jpg');
});

test('continuation clears stale totals and carries a recoverable crawl warning',()=>{
 const ps={items:[{url:'a'}],total:300,limit:24};
 mergePicturePage(ps,{items:ps.items,truncated:true,total:0,warning:'upstream failed'},84);
 assert.equal(ps.total,0);assert.equal(ps.warning,'upstream failed');assert.equal(ps.limit,24);
 mergePicturePage(ps,{items:[{url:'a'},{url:'b'}],truncated:false,total:2},84);
 assert.equal(ps.warning,'');assert.equal(ps.total,2);
});

test('page exit flushes the latest scroll synchronously and clips large persisted windows safely',t=>{
 const previous={document:globalThis.document,localStorage:globalThis.localStorage,requestAnimationFrame:globalThis.requestAnimationFrame};
 t.after(()=>{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}});
 let saved,restored;const scroller={scrollTop:1200,scrollTo:options=>restored=options.top};
 globalThis.document={getElementById:()=>scroller};
 globalThis.localStorage={setItem:(key,value)=>saved=JSON.parse(value)};
 globalThis.requestAnimationFrame=run=>run();
 const {state,feed}=harness();const url='https://wallhaven.cc/search?q=page-exit';
 state.pictureSite={platform:'wallhaven',url,items:[{url:'one.jpg'}],limit:24,truncated:true,scrollTop:600};
 feed.restorePictureScroll();assert.equal(restored,600);
 feed.savePictureSession();
 let entry=saved.find(item=>item.url===url);assert.equal(entry.data.scrollTop,1200);assert.equal(entry.data.items.length,1);assert.equal(entry.data.moreController,undefined);
 state.pictureSite.items=Array.from({length:300},(_,i)=>({url:`${i}.jpg`}));state.pictureSite.limit=324;
 feed.savePictureSession();entry=saved.find(item=>item.url===url);
 assert.equal(entry.data.items.length,240);assert.equal(entry.data.limit,240);assert.equal(entry.data.scrollTop,0);assert.equal(entry.data.truncated,true);
});

test('snapshots saved in the same millisecond restore the last visited result',t=>{
 t.mock.method(Date,'now',()=>2000000000000);
 for(const name of ['same-time-first','same-time-last'])rememberPictureSnapshot({platform:'wallhaven',url:name,items:[{url:name}]});
 assert.equal(restorePictureSnapshot('wallhaven').url,'same-time-last');
});

test('推荐切换当天复用缓存，隔天只自动更新一次，失败保留旧图且手动刷新仍生效',async t=>{
 const {state,feed}=harness(),url='https://www.xiaohongshu.com/explore';
 let now=new Date(2026,10,21,12).getTime();t.mock.method(Date,'now',()=>now);
 // sameLocalDay使用当前真实日期，测试只模拟缓存时间与跨天。
 const today=new Date();now=today.getTime();
 rememberPictureSnapshot({platform:'xiaohongshu',url,items:[{url:'old.jpg'}],fetchedAt:now-1000,personalPaging:1});
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return {ok:false,json:async()=>({error:'offline'})};});
 await feed.openPictureUrl(url,'xiaohongshu');assert.equal(calls,0);
 Object.assign(state.pictureSite,{fetchedAt:now-86400000,homeCheckedAt:now-86400000});
 rememberPictureSnapshot(state.pictureSite);
 await feed.openPictureUrl(url,'xiaohongshu');assert.equal(calls,1);
 await feed.openPictureUrl(url,'xiaohongshu');assert.equal(calls,1);assert.equal(state.pictureSite.items[0].url,'old.jpg');
 await feed.reloadPictureSite();assert.equal(calls,2);
});

test('跨重启缓存保留超过4个已解析专辑，并继续限制单页条数与总容量',()=>{
 const previous=globalThis.localStorage;let saved;
 globalThis.localStorage={setItem:(_key,value)=>{assert.ok(value.length<=1500000);saved=JSON.parse(value);}};
 try{
  for(let n=0;n<8;n++)rememberPictureSnapshot({platform:'huaban',url:`https://huaban.com/boards/persist-${n}`,items:[{url:`saved-${n}.jpg`}],limit:24});
  harness().feed.savePictureSession();
  assert.equal(saved.filter(entry=>entry.url.includes('/boards/persist-')).length,8);
 }finally{globalThis.localStorage=previous;}
});

test('浏览器剩余配额不足时缩减旧缓存，仍保存最近访问的专辑',()=>{
 const previous=globalThis.localStorage;let saved;
 globalThis.localStorage={setItem:(_key,value)=>{const entries=JSON.parse(value);if(entries.length>3)throw Error('QuotaExceededError');saved=entries;}};
 try{
  const {state,feed}=harness();state.pictureSite={platform:'huaban',url:'https://huaban.com/boards/latest-quota',items:[{url:'latest.jpg'}]};
  feed.savePictureSession();assert.ok(saved.length<=3);assert.equal(saved.at(-1).url,state.pictureSite.url);
 }finally{globalThis.localStorage=previous;}
});
