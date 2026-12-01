import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
import {parseXhsUrl,parseXhsApiItems,parseXhsDomCards,parseXhsFeed,parseXhsUser,parseXhsNote} from '../server/xhs-state.mjs';
import {collectPictureAssets} from '../server/picture-sites.mjs';
import {followingUsers} from '../server/xhs-browser.mjs';
import {CdpPage} from '../server/cdp.mjs';

const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');

test('收藏响应等待正文完成再预取，失效正文不在各页反复重试',async()=>{
 const fn=source.match(/function collectionBuffer\([\s\S]*?\n\}/)[0];const listeners=new Map();let reads=0;
 const context=vm.createContext({collectionBuffers:new WeakMap(),readBody:async()=>{reads++;return null;}});
 vm.runInContext(fn+';this.buffer=collectionBuffer;',context);
 const buffer=context.buffer({on:(event,handler)=>listeners.set(event,handler)});
 listeners.get('Network.responseReceived')({requestId:'one',response:{url:'https://edith.xiaohongshu.com/api/sns/web/v2/note/collect/page',status:200}});
 assert.equal(reads,0);listeners.get('Network.loadingFinished')({requestId:'one'});assert.equal(reads,1);await buffer.hits[0].body;
 listeners.get('Network.loadingFinished')({requestId:'one'});assert.equal(reads,1);
});

test('收藏页面状态已达到目标时不因API条数滞后继续滚动',async()=>{
 const fn=source.match(/async function gatherMore\([\s\S]*?\n\}/)[0];let scrolls=0;
 const notes=Array.from({length:10},(_,i)=>({noteId:String(i)}));
 const context=vm.createContext({Date,scrollBottom:()=>{},readState:()=>{},readCards:()=>{},sleep:async()=>{},evaluate:async(_page,_expr,label)=>{if(label==='scroll'){scrolls++;return 1;}return {ok:true,payload:{}};},parseXhsUser:()=>({notes}),parseXhsFeed:()=>({feeds:[]}),parseXhsDomCards:()=>[]});
 vm.runInContext(fn+';this.gather=gatherMore;',context);
 const result=await context.gather({}, {kind:'collect',cardLimit:10,initial:notes.slice(0,1),initialApi:notes.slice(0,1),readApi:async()=>({notes:[],hasMore:null}),hasMore:true});
 assert.equal(result.notes.length,10);assert.equal(scrolls,1);assert.equal(result.hasMore,true);
});

test('收藏接口响应头先到、正文稍后就绪时仍保留并读到响应',async()=>{
 const fn=source.match(/async function readBody\([\s\S]*?\n\}/)[0];let attempts=0;
 const context=vm.createContext({Buffer,sleep:async()=>{}});vm.runInContext(fn+';this.read=readBody;',context);
 const result=await context.read({send:async()=>{if(++attempts<5)throw Error('No resource with given identifier found');return {body:JSON.stringify({data:{notes:[{id:'saved'}]}})};}},'id',0,7);
 assert.equal(attempts,5);assert.equal(result.data.notes[0].id,'saved');
});

test('收藏解析转发超过200条的窗口，不再沿用通用200条限制',async()=>{
 const sites=readFileSync(new URL('../server/picture-sites.mjs',import.meta.url),'utf8');
 const resolver=sites.slice(sites.indexOf('const resolveXiaohongshu = {'),sites.indexOf('\n// 各站的「登录入口」'));
 const calls=[];
 const context=vm.createContext({parseXhsUrl:()=>({type:'collect',notes:true}),xhsCollectNotes:async({limit})=>{calls.push(limit);return {items:[]};}});
 vm.runInContext(resolver+';this.resolve=resolveXiaohongshu;',context);
 await context.resolve.resolveXhsAny({url:'https://www.xiaohongshu.com/user/collect?tab=note'},{maxItems:260});
 await context.resolve.resolveXhsAny({url:'https://www.xiaohongshu.com/user/collect?tab=note'},{maxItems:8000});
 assert.deepEqual(calls,[260,6000]);
});
test('CDP导航命令超时独立于整页load等待，短等待不截断导航命令',async()=>{
 let commandTimeout;
 const page={on:()=>()=>{},send:async(command,args,timeout)=>{commandTimeout=timeout;}};
 await CdpPage.prototype.goto.call(page,'https://www.xiaohongshu.com/explore',{timeout:15000,loadTimeout:0});
 assert.equal(commandTimeout,15000);
});
test('关注响应仅保留有账号ID与名字的用户，不接受推荐笔记',()=>{
 const result=followingUsers({data:{users:[{user_id:'a'.repeat(24),nickname:'关注用户',image:'https://sns-avatar-qc.xhscdn.com/avatar/test',xsec_token:'token'},{note_id:'b'.repeat(24),title:'推荐笔记'}]}});
 assert.equal(result.length,1);assert.equal(result[0].name,'关注用户');assert.equal(result[0].token,'token');
});
test('真实新版个人页笔记路径优先识别为笔记，并保留访问token',()=>{
 const result=parseXhsUrl('https://www.xiaohongshu.com/user/profile/'+'a'.repeat(24)+'/'+'b'.repeat(24)+'?xsec_token=test');
 assert.equal(result.type,'note');assert.equal(result.noteId,'b'.repeat(24));assert.match(result.query,/xsec_token=test/);
});
test('未完成真实适配的账号浏览历史立即提示不可用，不启动浏览器排队',async()=>{
 await assert.rejects(collectPictureAssets('xiaohongshu',{url:'https://www.xiaohongshu.com/user/history'},{maxItems:24}),/暂不支持读取小红书账号的浏览记录/);
});
function browser({history=false,collect=false,collectBlocked=false,collectAfterReload=false,staleCollect=false,login=true,noState=false,meLink=false,delayed=false,hydrating=false,empty=false}={}){
 const {document}=parseHTML(`<html><body><button>赞过</button>${collect?'<button>收藏 12</button>':''}${history?'<button>浏览记录</button>':''}<section><a href="/explore/${'b'.repeat(24)}"><img src="https://sns-img-qc.xhscdn.com/liked.jpg"></a><span class="title">个人内容</span></section></body></html>`);
 let selected='',now=0;const responseListeners=new Set();const respond=event=>{for(const fn of responseListeners)fn(event);};
 if(meLink)document.body.insertAdjacentHTML('afterbegin',`<a href="/user/profile/${'a'.repeat(24)}">我</a>`);
 for(const node of document.querySelectorAll('*'))node.getClientRects=()=>node.tagName==='A'&&node.textContent!=='我'&&(!selected||empty)?[]:[{}];
 if(collect){
  const button=[...document.querySelectorAll('button')].find(node=>node.textContent.includes('收藏'));
  button.innerHTML='<span>收藏 12</span>';
  button.getClientRects=button.firstElementChild.getClientRects=()=>collectAfterReload&&navigations<2?[]:[{}];
  button.parentElement.click=()=>{selected='发布';};
 }
 for(const button of document.querySelectorAll('button'))button.click=()=>{if((collectBlocked===true||collectBlocked==='first'&&navigations<2||collectBlocked==='hydrating'&&now<1000)&&button.textContent.includes('收藏'))return;selected=button.textContent;button.classList.add('active');if(collect){respond({requestId:'own',response:{url:'https://www.xiaohongshu.com/api/sns/web/v1/user_posted'}});respond({requestId:'saved',response:{url:'https://www.xiaohongshu.com/api/sns/web/v2/user/collect_posted'}});}};
 const state={user:{get loggedIn(){return login&&(!hydrating||now>=1000);},userInfo:{get userId(){return login&&(!delayed||now>=1000)?'a'.repeat(24):'';}},notes:[]},feed:{feeds:[{id:'wrong-recommendation'}]}};
 if(staleCollect)state.user.notes=[[],[{id:'c'.repeat(24),noteCard:{noteId:'c'.repeat(24),displayTitle:'自己发布',cover:{urlDefault:'https://sns-img-qc.xhscdn.com/own.jpg'}}}]];
 let navigations=0;
 const page={on:(_event,fn)=>{responseListeners.add(fn);return()=>responseListeners.delete(fn);},goto:async(url,options)=>{navigations++;if(noState){assert.equal(options.waitForQuiet,0);assert.ok(options.loadTimeout<=2000);selected='推荐';}},send:async(command,args)=>{
  if(command==='Network.getResponseBody')return {body:JSON.stringify({data:{has_more:false,notes:[{id:(args.requestId==='own'?'c':'b').repeat(24),cover:{url_default:'https://sns-img-qc.xhscdn.com/saved.jpg'}}]}})};
  if(command==='Page.navigate'){selected='推荐';return {};}
  if(command!=='Runtime.evaluate')return {};
  return {result:{value:vm.runInNewContext(args.expression,{URL,window:{__INITIAL_STATE__:noState?null:state,webpackChunkxhs_pc_web:[]},location:{hostname:'www.xiaohongshu.com',origin:'https://www.xiaohongshu.com'},document})}};
 }};
 const context=vm.createContext({console,parseXhsApiItems,parseXhsDomCards,parseXhsFeed,parseXhsUser,parseXhsNote,
  watchPage:fn=>fn(page),recordPlatformLogin:()=>{},Date:{now:()=>now},setTimeout:(fn,ms)=>{now+=ms;fn();}});
 vm.runInContext(source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+'\nthis.capture=xhsBrowserCapture;',context);
 return {capture:context.capture,get selected(){return selected;},get elapsed(){return now;},navigations:()=>navigations};
}

test('个人列表地址与主页、收藏、笔记分开识别',()=>{
 for(const kind of ['likes','history','following'])assert.equal(parseXhsUrl(`https://www.xiaohongshu.com/user/${kind}`).type,kind);
 assert.equal(parseXhsUrl('https://www.xiaohongshu.com/user/collect').type,'collect');
 assert.equal(parseXhsUrl('https://www.xiaohongshu.com/user/profile/'+'a'.repeat(24)).type,'profile');
 assert.equal(parseXhsUrl('https://www.xiaohongshu.com/explore/'+'b'.repeat(24)).type,'note');
});

test('推荐页状态缺失但DOM已有卡片时立即返回，不等15秒兜底',async()=>{
 const b=browser({noState:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/explore',kind:'home',cardLimit:1});
 assert.equal(result.notes.length,1);assert.equal(result.source,'dom');assert.equal(b.elapsed,0);
});

test('推荐适配器向浏览器透传24张，不再强制扩到60张',async()=>{
 const sites=readFileSync(new URL('../server/picture-sites.mjs',import.meta.url),'utf8');
 const home=sites.match(/async function xhsHome\([\s\S]*?\n\}/)[0];
 let requested;
 const context=vm.createContext({XHS_ORIGIN:'https://www.xiaohongshu.com',xhsBrowserCapture:async options=>{requested=options;return {notes:[{noteId:'test'}],hasMore:true,warning:'暂未返回后续推荐'};},xhsListResult:notes=>({items:notes})});
 vm.runInContext(home+';this.home=xhsHome;',context);
 const result=await context.home({limit:24,refresh:true});assert.equal(requested.cardLimit,24);assert.equal(requested.refresh,true);
 assert.equal(result.truncated,true);assert.equal(result.personalPaging,1);assert.match(result.warning,/推荐/);
});

test('收藏入口带数量时仍能选择并读取个人笔记',async()=>{
 const b=browser({collect:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:1});
 assert.equal(b.selected,'收藏 12');assert.equal(result.notes[0].noteId,'b'.repeat(24));
});

test('收藏入口首次未显示时重新打开个人页并读取收藏',async()=>{
 const b=browser({collect:true,collectAfterReload:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:1,refresh:true,expectedAccount:'a'.repeat(24)});
 assert.equal(b.navigations(),2);
 assert.equal(result.notes[0].noteId,'b'.repeat(24));
});

test('收藏不采用旧索引中的自己发布内容，嵌套标签只点击收藏按钮',async()=>{
 const b=browser({collect:true,staleCollect:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:1});
 assert.equal(b.selected,'收藏 12');assert.equal(result.notes[0].noteId,'b'.repeat(24));
 assert.equal(result.source,'api');
});

test('收藏点击未激活时拒绝返回主页笔记',async()=>{
 const b=browser({collect:true,collectBlocked:true,staleCollect:true});
 await assert.rejects(b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:1}),/收藏标签未成功切换/);
});

test('收藏首次点击未激活时重新打开个人页并确认收藏已激活',async()=>{
 const b=browser({collect:true,collectBlocked:'first',staleCollect:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:1});
 assert.equal(b.navigations(),2);
 assert.equal(result.notes[0].noteId,'b'.repeat(24));
});

test('收藏标签先显示后绑定点击时在当前页恢复刷新',async()=>{
 const b=browser({collect:true,collectBlocked:'hydrating'});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:1});
 assert.equal(b.navigations(),1);
 assert.equal(result.notes[0].noteId,'b'.repeat(24));
});

test('赞过使用当前账号与实际标签，读取个人卡片而不是推荐状态',async()=>{
 const b=browser();
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:1});
 assert.equal(b.selected,'赞过');assert.equal(result.notes.length,1);
 assert.equal(result.notes[0].noteId,'b'.repeat(24));
});

test('网页有浏览历史入口时读取历史列表',async()=>{
 const b=browser({history:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/history',kind:'history',cardLimit:1});
 assert.equal(b.selected,'浏览记录');assert.equal(result.notes.length,1);
});

test('浏览续页复用已验证历史页，不再重复导航和点击标签',async()=>{
 const b=browser({history:true}),options={url:'https://www.xiaohongshu.com/user/history',kind:'history',cardLimit:1};
 await b.capture(options);await b.capture(options);assert.equal(b.navigations(),1);assert.equal(b.selected,'浏览记录');
 await b.capture({...options,refresh:true});assert.equal(b.navigations(),2);
});

test('赞过和浏览直达已绑定个人页且仍检查实际账号',async()=>{
 for(const kind of ['likes','history']){
  const b=browser({history:true}),options={url:'https://www.xiaohongshu.com/user/'+kind,kind,cardLimit:1,expectedAccount:'a'.repeat(24)};
  await b.capture(options);assert.equal(b.navigations(),1);
  await assert.rejects(b.capture({...options,refresh:true,expectedAccount:'b'.repeat(24)}),/账号已切换/);
 }
});

test('没有网页版历史入口时明确失败，不返回推荐内容充当历史',async()=>{
 const b=browser();
 await assert.rejects(b.capture({url:'https://www.xiaohongshu.com/user/history',kind:'history'}),/没有可用的浏览记录入口/);
 assert.equal(b.selected,'');
});

test('未登录时返回登录状态，不读取其它用户的内容',async()=>{
 const b=browser({login:false});
 await assert.rejects(b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes'}),/未确认登录状态/);
});

test('webpack先就绪、账号延迟写入时等待账号，不误报登录失效',async()=>{
 const b=browser({delayed:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:1});
 assert.equal(result.notes.length,1);assert.equal(b.elapsed,1500); // 账号在1000ms就绪，再等待500ms标签切换。
});
test('页面初始化短暂loggedIn=false时等待就绪，不立即误判强制下线',async()=>{
 const b=browser({hydrating:true});const result=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:1});assert.equal(result.notes.length,1);assert.equal(b.elapsed,1500);
});

test('账号状态缺失时复用侧栏我链接，仍可读取已登录用户点赞',async()=>{
 const b=browser({noState:true,meLink:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:1});
 assert.equal(result.notes.length,1);assert.equal(b.selected,'赞过');
});

test('有登录账号但列表抓取为空时明确报读取失败，不返回0张或强制重登',async()=>{
 const b=browser({empty:true});
 await assert.rejects(b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:1}),/未读到笔记/);
});

test('专辑接口失效不阻断收藏笔记，也不再次请求失效专辑接口',async()=>{
 const sites=readFileSync(new URL('../server/picture-sites.mjs',import.meta.url),'utf8');
 const collect=sites.match(/async function xhsCollect\([\s\S]*?\n\}/)[0];
 let attempts=0;
 const context=vm.createContext({XHS_ORIGIN:'https://www.xiaohongshu.com',xhsAlbums:async()=>{attempts++;throw Error('专辑接口已变化');},xhsCollectNotes:async options=>{assert.equal(options.includeAlbums,false);return {items:[{key:'saved-note'}]};}});
 vm.runInContext(collect+';this.collect=xhsCollect;',context);
 const result=await context.collect({limit:24});assert.equal(result.items[0].key,'saved-note');assert.equal(attempts,1);
});

test('全部收藏使用真实总数，未知时不伪造0或累加专辑数量',async()=>{
 const sites=readFileSync(new URL('../server/picture-sites.mjs',import.meta.url),'utf8');
 const collect=sites.match(/async function xhsCollect\([\s\S]*?\n\}/)[0];
 for(const collectionCount of [null,0,52]){
  const context=vm.createContext({XHS_ORIGIN:'https://www.xiaohongshu.com',xhsAlbums:async()=>({collectionCount,boards:[{count:100}]}),withCollectionCaps:value=>value});
  vm.runInContext(collect+';this.collect=xhsCollect;',context);
  const result=await context.collect({limit:24});
  assert.equal(result.boards[0].count,collectionCount);
  assert.equal(result.boards[0].countLabel,collectionCount===null?'查看全部':'');
 }
});

test('返回收藏专辑页同步真实数量，不继续展示旧缓存的未知数量',()=>{
 const feed=readFileSync(new URL('../src/library/discovery-feed.js',import.meta.url),'utf8');
 const fn=feed.match(/function backToPictureBoards\([\s\S]*?\n\}/)[0];
 for(const [total,truncated,expected] of [[52,true,52],[0,false,2],[0,true,null]]){
  const state={pictureSite:{platform:'xiaohongshu',order:'collected-desc',total,truncated,items:[{},{}]}};
  let saved;
  const context=vm.createContext({$:()=>null,state,boardTrail:[{boards:[{id:'all',count:null,countLabel:'查看全部'}]}],cancelPictureRequests(){},renderGrid(){},rememberPictureSnapshot:ps=>{saved=ps;}});
  vm.runInContext(fn+';backToPictureBoards();',context);
  assert.equal(state.pictureSite.boards[0].count,expected);assert.equal(saved,state.pictureSite);
 }
});

function pagedBrowser(kind,pages,{stateOnly=false,snakeState=false,delayedState=false}={}){
 const {document}=parseHTML(`<html><body><span>3219 关注</span><button>${kind==='collect'?'收藏':'赞过'}</button><section></section></body></html>`);
 const listeners=new Set(),bodies=new Map();let index=-1,now=0,navigations=0;
 const id=n=>n.toString(16).padStart(24,'0');
 const emit=()=>{
  if(index+1>=pages.length)return;
  index++;
  const payload=pages[index];
  bodies.set(String(index),payload);
  const notes=payload.data.notes||[];
  if(stateOnly){window.__INITIAL_STATE__.user.notes=[[likedNote(9999)],[likedNote(9998),...notes.map(note=>snakeState?{note_id:note.id,display_title:note.display_title,cover:note.cover,interact_info:{collected:true}}:{...note,interactInfo:{collected:true}})]];if(!delayedState)return;}
  document.querySelector('section').innerHTML=notes.slice().reverse().map(note=>`<a href="/explore/${note.id}"><img src="${note.cover.url_default}"></a>`).join('');
  for(const node of document.querySelectorAll('*'))node.getClientRects=()=>[{}];
  for(const listener of listeners)listener({requestId:String(index),response:{url:`https://www.xiaohongshu.com/api/sns/web/v1/${kind==='home'?'homefeed':'user/'+(kind==='following'?'following':kind==='collect'?'collect_posted':'like')}?cursor=${index}`}});
 };
 for(const node of document.querySelectorAll('*'))node.getClientRects=()=>[{}];
 document.querySelector('span').click=emit;document.querySelector('button').click=()=>{document.querySelector('button').classList.add('active');emit();};
 const window={__INITIAL_STATE__:{user:{userInfo:{userId:id(999)},notes:[]},feed:{feeds:[{id:'wrong-recommendation'}]}},webpackChunkxhs_pc_web:[],scrollTo:emit};
 if(delayedState){let notes=[];Object.defineProperty(window.__INITIAL_STATE__.user,'notes',{get:()=>now>=5000?notes:[],set:value=>{notes=value;}});}
 const page={on:(_event,fn)=>{listeners.add(fn);return()=>listeners.delete(fn);},goto:async()=>{navigations++;index=-1;document.querySelector('section').innerHTML='';if(kind==='home')emit();},send:async(command,args)=>{
  if(command==='Network.getResponseBody'){if(delayedState)throw Error('No resource with given identifier found');return {body:JSON.stringify(bodies.get(args.requestId))};}
  if(command!=='Runtime.evaluate')return {};
  return {result:{value:vm.runInNewContext(args.expression,{URL,window,document,location:{hostname:'www.xiaohongshu.com',origin:'https://www.xiaohongshu.com'}})}};
 }};
 const context=vm.createContext({console,Buffer,recordPlatformLogin:()=>{},parseXhsApiItems,parseXhsDomCards,parseXhsFeed,parseXhsUser,parseXhsNote,
  watchPage:fn=>fn(page),Date:{now:()=>now},setTimeout:fn=>{now+=1000;fn();}});
 vm.runInContext(source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+'\nthis.capture=xhsBrowserCapture;this.followings=xhsFollowings;this.collectionTotal=knownCollectionCount;',context);
 return {capture:context.capture,followings:context.followings,advance:emit,navigations:()=>navigations,count:(user=id(999))=>context.collectionTotal(user)};
}
const fixtureId=n=>n.toString(16).padStart(24,'0');
const likedNote=n=>({id:fixtureId(n),display_title:`liked ${n}`,cover:{url_default:`https://sns-img-qc.xhscdn.com/${n}.jpg`}});

test('关注直达绑定个人页省去重复导航，仍拒绝实际账号不匹配',async()=>{
 const b=pagedBrowser('following',[{data:{users:[{user_id:fixtureId(1),nickname:'关注用户'}],has_more:false}}]);
 const result=await b.followings({limit:1,expectedAccount:fixtureId(999)});assert.equal(result.users.length,1);assert.equal(b.navigations(),1);
 await assert.rejects(b.followings({limit:1,refresh:true,expectedAccount:fixtureId(998)}),/账号已切换/);
});

test('收藏响应头已到但正文不可读时等待稍后状态，不能立即判空',async()=>{
 const b=pagedBrowser('collect',[{data:{notes:Array.from({length:10},(_,i)=>likedNote(i+1))}}],{stateOnly:true,delayedState:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:10});
 assert.equal(result.notes.length,10);assert.equal(result.warning,'');assert.equal(result.hasMore,true);
});

test('收藏两次读取间到达的后台分页不会丢失',async()=>{
 const b=pagedBrowser('collect',Array.from({length:3},(_,i)=>({data:{has_more:i<2,notes:[likedNote(i+1)]}})));
 const options={url:'https://www.xiaohongshu.com/user/collect',kind:'collect'};
 const first=await b.capture({...options,cardLimit:1});assert.equal(first.notes.length,1);
 b.advance();
 const next=await b.capture({...options,cardLimit:3});
 assert.deepEqual(Array.from(next.notes,n=>n.noteId),[fixtureId(1),fixtureId(2),fixtureId(3)]);
 assert.equal(next.hasMore,false);assert.equal(b.navigations(),1);
});

test('收藏状态蛇形字段可降级读取，仍排除自己的发布内容',async()=>{
 const b=pagedBrowser('collect',[{data:{notes:[likedNote(1)]}}],{stateOnly:true,snakeState:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:1});
 assert.deepEqual(Array.from(result.notes,n=>n.noteId),[fixtureId(1)]);
 assert.equal(result.notes[0].title,'liked 1');
});

test('收藏首屏十条已有状态时立即返回，不为凑更多内容继续滚动',async()=>{
 const b=pagedBrowser('collect',[{data:{notes:Array.from({length:10},(_,i)=>likedNote(i+1))}},{data:{notes:[likedNote(11)]}}],{stateOnly:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:10});
 assert.deepEqual(Array.from(result.notes,n=>n.noteId),Array.from({length:10},(_,i)=>fixtureId(i+1)));
 assert.equal(result.hasMore,true);assert.equal(result.warning,'');
});

test('收藏直达绑定个人页只导航一次，仍拒绝实际登录账号不匹配',async()=>{
 const b=pagedBrowser('collect',[{data:{notes:Array.from({length:10},(_,i)=>likedNote(i+1))}}],{stateOnly:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:10,refresh:true,expectedAccount:fixtureId(999)});
 assert.equal(result.accountId,fixtureId(999));assert.equal(b.navigations(),1);
 await assert.rejects(b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:10,refresh:true,expectedAccount:fixtureId(998)}),/账号已切换/);
});

test('收藏无首批网络响应时读取收藏栏缓存，续页不混入本人发布内容',async()=>{
 const b=pagedBrowser('collect',[{data:{notes:[likedNote(1)]}},{data:{notes:[likedNote(1),likedNote(2)]}}],{stateOnly:true});
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:10});
 assert.deepEqual(Array.from(result.notes,n=>n.noteId),[fixtureId(1),fixtureId(2)]);
 assert.equal(result.hasMore,true);
 assert.equal(result.total,null);
});

test('推荐续页复用页面、保留首批并按真实has_more结束',async()=>{
 const pages=Array.from({length:3},(_,page)=>({data:{has_more:page<2,notes:Array.from({length:15},(_,n)=>likedNote(page*15+n+1))}}));
 const b=pagedBrowser('home',pages);
 const options={url:'https://www.xiaohongshu.com/explore',kind:'home'};
 const first=await b.capture({...options,cardLimit:24});
 assert.equal(first.notes.length,24);assert.equal(first.hasMore,true);
 const more=await b.capture({...options,cardLimit:84});
 assert.equal(more.notes.length,45);assert.equal(more.hasMore,false);
 assert.equal(more.notes[0].noteId,fixtureId(1));assert.equal(b.navigations(),1);
});

test('推荐暂时停更仍返回续页标记与重试提示',async()=>{
 const b=pagedBrowser('home',[{data:{notes:Array.from({length:15},(_,n)=>likedNote(n+1)),has_more:true}}]);
 const result=await b.capture({url:'https://www.xiaohongshu.com/explore',kind:'home',cardLimit:24});
 assert.equal(result.notes.length,15);assert.equal(result.hasMore,true);assert.match(result.warning,/推荐.*重试/);
});

test('关注读取多页、去重并越过60人，续页不重新打开个人页',async()=>{
 const pages=Array.from({length:4},(_,page)=>({data:{has_more:page<3,users:Array.from({length:20},(_,n)=>({user_id:fixtureId(page*20+n+1),nickname:`user ${page*20+n+1}`}))}}));
 pages[1].data.users.unshift(pages[0].data.users[19]);
 const b=pagedBrowser('following',pages);
 const first=await b.followings({limit:25});assert.equal(first.users.length,25);assert.equal(first.hasMore,true);
 const more=await b.followings({limit:90});assert.equal(more.users.length,80);assert.equal(more.hasMore,false);
 assert.equal(new Set(more.users.map(user=>user.id)).size,80);assert.equal(b.navigations(),1);
});

test('赞过消费同路径的全部API分页，data.notes顺序优先于DOM且续页不重开',async()=>{
 const pages=Array.from({length:3},(_,page)=>({data:{has_more:page<2,notes:Array.from({length:15},(_,n)=>likedNote(page*15+n+1))}}));
 pages[1].data.notes.unshift(pages[0].data.notes[14]);
 const b=pagedBrowser('likes',pages);
 const first=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:25});
 assert.equal(first.notes.length,25);assert.equal(first.notes[0].noteId,fixtureId(1));
 const more=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:60});
 assert.equal(more.notes.length,45);assert.equal(more.hasMore,false);assert.equal(b.navigations(),1);
 assert.deepEqual(Array.from(more.notes,note=>note.noteId),Array.from({length:45},(_,n)=>fixtureId(n+1)));
});

test('明确点赞时间按新到旧排列，混合秒与毫秒不按笔记ID或发布时间猜测',async()=>{
 const notes=[{...likedNote(1),like_time:1700000000},{...likedNote(2),liked_at:1800000000000},{...likedNote(3),liked_time:1750000000}];
 const b=pagedBrowser('likes',[{data:{notes,has_more:false}}]);
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:10});
 assert.deepEqual(Array.from(result.notes,note=>note.noteId),[fixtureId(2),fixtureId(3),fixtureId(1)]);
});

test('收藏只消费收藏接口并按收藏时间排序，发布时间不参与排序',async()=>{
 const notes=[{...likedNote(1),collect_time:1700000000,time:1900000000},{...likedNote(2),collected_at:1800000000000},{...likedNote(3),collected_time:1750000000}];
 const b=pagedBrowser('collect',[{data:{notes,has_more:false}}]);
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:10});
 assert.deepEqual(Array.from(result.notes,note=>note.noteId),[fixtureId(2),fixtureId(3),fixtureId(1)]);
 assert.equal(result.source,'api');assert.equal(result.hasMore,false);
});

test('收藏缺少时间字段时保留接口顺序，续页不会合并倒序DOM',async()=>{
 const b=pagedBrowser('collect',[{data:{notes:[likedNote(3),likedNote(1)],has_more:true}},{data:{notes:[likedNote(2)],has_more:false}}]);
 const first=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:2});
 assert.deepEqual(Array.from(first.notes,note=>note.noteId),[fixtureId(3),fixtureId(1)]);
 const more=await b.capture({url:'https://www.xiaohongshu.com/user/collect',kind:'collect',cardLimit:10});
 assert.deepEqual(Array.from(more.notes,note=>note.noteId),[fixtureId(3),fixtureId(1),fixtureId(2)]);
 assert.equal(b.navigations(),1);
});

test('全部收藏数量只认真实接口总数或完整列表，不把首批数量当总数且按账号隔离',async()=>{
 const partial=pagedBrowser('collect',[{data:{notes:[likedNote(1)],has_more:true}}]);
 const url='https://www.xiaohongshu.com/user/collect';
 await partial.capture({url,kind:'collect',cardLimit:1});assert.equal(partial.count(),null);
 const counted=pagedBrowser('collect',[{data:{notes:[likedNote(1)],has_more:true,total_count:52}}]);
 await counted.capture({url,kind:'collect',cardLimit:1});assert.equal(counted.count(),52);assert.equal(counted.count('another-account'),null);
 const complete=pagedBrowser('collect',[{data:{notes:[likedNote(1),likedNote(2)],has_more:false}}]);
 await complete.capture({url,kind:'collect',cardLimit:10});assert.equal(complete.count(),2);
});

test('后续接口暂不返回内容时保留已加载列表与重试标记，不谎报到底',async()=>{
 const b=pagedBrowser('likes',[{data:{notes:Array.from({length:15},(_,n)=>likedNote(n+1)),has_more:true}}]);
 const result=await b.capture({url:'https://www.xiaohongshu.com/user/likes',kind:'likes',cardLimit:25});
 assert.equal(result.notes.length,15);assert.equal(result.hasMore,true);assert.match(result.warning,/重试/);
});

test('具名浏览器分页会话复用页面，闲置关闭；普通调用仍立即关闭',async()=>{
 const file=readFileSync(new URL('../server/browser-session.mjs',import.meta.url),'utf8');
 const fn=file.match(/export function watchPage\([\s\S]*?\n\}/)[0].replace('export ','');
 let opened=0,closed=0,timerId=0;const timers=new Map();
 const context=vm.createContext({active:{},alive:()=>true,serialize:run=>run(),Date,
  openPageTarget:async()=>{opened++;return {page:{send:async()=>({})},close:async()=>{closed++;}};},
  setTimeout:run=>{timers.set(++timerId,run);return timerId;},clearTimeout:id=>timers.delete(id)});
 vm.runInContext(fn+';this.watch=watchPage;',context);
 let first;
 await context.watch(page=>{first=page;},{sessionKey:'xhs-following'});
 await context.watch(page=>assert.equal(page,first),{sessionKey:'xhs-following'});
 assert.equal(opened,1);assert.equal(closed,0);assert.equal(timers.size,1);
 [...timers.values()][0]();assert.equal(closed,1);
 await context.watch(()=>{});assert.equal(opened,2);assert.equal(closed,2);
});
