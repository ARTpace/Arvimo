import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
import {parseXhsNote,parseXhsApiItems,xhsVideoSources} from '../server/xhs-state.mjs';

const id='a'.repeat(24);
const main='https://sns-video-bd.xhscdn.com/202611201234/aabb/stream.mp4?sign=a%2Fb&key=1';
const backup='https://sns-video-qc.xhscdn.com/202611201234/aabb/backup.mp4?sign=keep';
const note=video=>({note:{noteDetailMap:{[id]:{note:{noteId:id,type:'video',title:'video',imageList:[{url:'https://sns-img-qc.xhscdn.com/cover.jpg'}],video}}}}});
const video={media:{stream:{h265:[{masterUrl:'https://sns-video-bd.xhscdn.com/hevc.mp4',avgBitrate:9000}],h264:[{masterUrl:main,backupUrls:[backup,main],avgBitrate:1000}]}},consumer:{originVideoKey:'original.mp4'}};

test('blob播放器从实际MP4响应补齐视频，错误笔记页面不能挂入视频',async()=>{
 const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');
 for(const matches of [true,false]){
  const {document}=parseHTML('<html><body><h1 id="detail-title">视频标题</h1><video src="blob:current"></video></body></html>');
  for(const node of document.querySelectorAll('*'))node.getClientRects=()=>[{}];
  let listener;
  const page={on:(_,fn)=>{listener=fn;return ()=>{};},send:async(command,args)=>{
   if(command==='Page.navigate'){listener({response:{url:main,status:206,mimeType:'video/mp4'}});return {};}
   if(command==='Runtime.evaluate')return {result:{value:vm.runInNewContext(args.expression,{document,window:{__INITIAL_STATE__:note({})},location:{pathname:'/explore/'+(matches?id:'b'.repeat(24))}})}};
   return {};
  }};
  const context=vm.createContext({parseXhsNote,watchPage:fn=>fn(page),Date,setTimeout,console});
  vm.runInContext(source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+';this.capture=xhsBrowserCapture;',context);
  const result=await context.capture({url:'https://www.xiaohongshu.com/explore/'+id,kind:'note',noteId:id});
  assert.equal(result.note.videoUrl,matches?main:'');
 }
});

test('视频保留签名路径，H264优先于更高码率H265，并保留去重备用源',()=>{
 const result=parseXhsNote(note(video),id);
 assert.equal(result.videoUrl,main);assert.equal(result.videoAlternates[0],backup);
 assert.deepEqual(xhsVideoSources(video),[main,backup,'https://sns-video-bd.xhscdn.com/hevc.mp4','https://sns-video-bd.xhscdn.com/original.mp4']);
});

test('HEIC封面路径不作为视频源，明确图片不因残留play字段进入播放器',()=>{
 const cover='https://sns-na-i4.xhscdn.com/notes_pre_post/example?sign=keep';
 assert.deepEqual(xhsVideoSources({consumer:{originVideoKey:cover}}),[]);
 const source=readFileSync(new URL('../src/library/local-files.js',import.meta.url),'utf8');
 const expression=source.match(/const isVideoItem=.*;/)[0];
 const context=vm.createContext({});vm.runInContext(expression+';this.video=isVideoItem;',context);
 assert.equal(context.video({type:'image',play:cover,url:cover}),false);
 assert.equal(context.video({type:'video',videoPending:true}),true);
});

test('只有H265或原始视频key时仍能解析视频，API列表保留视频类型',()=>{
 assert.equal(parseXhsNote(note({media:{stream:{h265:[{masterUrl:main}]}}}),id).videoUrl,main);
 assert.equal(parseXhsNote(note({consumer:{originVideoKey:'origin.mp4'}}),id).videoUrl,'https://sns-video-bd.xhscdn.com/origin.mp4');
 assert.equal(parseXhsApiItems({data:{notes:[{id,type:'video',cover:{url_default:'https://sns-img-qc.xhscdn.com/cover.jpg'}}]}})[0].type,'video');
});

test('浏览器状态序列化保留编码、备用源、码率与原始key，未就绪视频继续等待',()=>{
 const source=readFileSync(new URL('../server/xhs-browser.mjs',import.meta.url),'utf8');
 const read=source.match(/const readState = function[\s\S]*?\n\};/)[0];
 const context=vm.createContext({window:{__INITIAL_STATE__:note(video)}});
 vm.runInContext(read+';this.read=readState;',context);
 const result=JSON.parse(context.read('note',id));
 assert.equal(parseXhsNote(result.payload,id).videoUrl,main);
 assert.equal(parseXhsNote(result.payload,id).type,'video');
 assert.equal(result.payload.note.noteDetailMap[id].note.video.media.stream.h264[0].backupUrls[0],backup);
 assert.equal(result.payload.note.noteDetailMap[id].note.video.consumer.originVideoKey,'original.mp4');
 context.window.__INITIAL_STATE__=note({});
 assert.equal(JSON.parse(context.read('note',id)).ok,false);
});

test('视频笔记优先返回视频，即使预览只请求一项也不能只给封面',()=>{
 const source=readFileSync(new URL('../server/picture-sites.mjs',import.meta.url),'utf8');
 const fn=source.match(/function xhsNoteResult\([\s\S]*?\n\}/)[0];
 const context=vm.createContext({XHS_ORIGIN:'https://www.xiaohongshu.com'});
 vm.runInContext(fn+';this.result=xhsNoteResult;',context);
 const result=context.result(parseXhsNote(note(video),id),'https://www.xiaohongshu.com/explore/'+id,1);
 assert.equal(result.items.length,1);assert.equal(result.items[0].type,'video');assert.equal(result.items[0].url,main);
 assert.equal(result.items[0].alternates[0],backup);
 // 视频条目必须带正文，否则预览右侧「内容」栏在视频笔记上是空的。
 const described=context.result({...parseXhsNote(note(video),id),desc:'视频正文'},'https://www.xiaohongshu.com/explore/'+id,1);
 assert.equal(described.items[0].description,'视频正文');
 const full=context.result(parseXhsNote(note(video),id),'https://www.xiaohongshu.com/explore/'+id,24);
 assert.equal(full.items.length,1,'视频封面只用作poster，不再成为第二个图片条目');
 assert.throws(()=>context.result(parseXhsNote(note({}),id),'https://www.xiaohongshu.com/explore/'+id,24),/未取得有效视频地址/);
});

test('远程视频预览完整透传备用源，主源失败后切换并在耗尽时停止',()=>{
 const source=readFileSync(new URL('../src/library/local-files.js',import.meta.url),'utf8');
 const open=source.match(/ function openImageGallery\([\s\S]*?\n \}/)[0];
 let pkg,items;
 const context=vm.createContext({openGallery:(options,entries)=>{pkg=options;items=entries;}});
 vm.runInContext(open+';this.open=openImageGallery;',context);
 context.open({title:'video',images:[{type:'video',url:main,alternates:[backup,main]}]});
 const urls=pkg.videoUrls('0');assert.equal(urls.length,2);
 assert.equal(new URL(pkg.imageUrl('0'),'http://localhost').searchParams.get('preview'),'1');
 assert.equal(new URL(urls[0],'http://localhost').searchParams.get('url'),main);
 const error={hidden:true},player={hidden:false,src:'',getAttribute(){return this.src;},load(){},play:()=>Promise.resolve()};
 const stage={querySelector:selector=>selector==='.local-gallery-video'?player:selector==='.local-gallery-error'?error:null};
 const render=source.match(/function showGalleryImage\([\s\S]*?\n\}/)[0];
 const runtime=vm.createContext({galleryImages:items,galleryIndex:0,galleryPkg:pkg,isVideoItem:item=>item.type==='video',
  $:selector=>selector==='#file-preview-stage'?stage:null,preloadGallery(){},galleryZoom:null});
 vm.runInContext(render+';this.show=showGalleryImage;',runtime);
 runtime.show(0);assert.equal(player.src,urls[0]);
 player.onerror();assert.equal(player.src,urls[1]);
 player.onerror();assert.equal(error.hidden,false);assert.match(error.textContent,/视频暂时无法播放/);
 runtime.galleryImages=[];player.src='new-video';player.onerror();assert.equal(player.src,'new-video');
});

test('小红书视频从首帧进入视频预览，封面不冒充播放地址；已有视频地址立即复用',async()=>{
 const source=readFileSync(new URL('../src/library/library-view.js',import.meta.url),'utf8');
 const fn=source.match(/async function openXhsNote\([\s\S]*?\n\}/)[0];
 for(const play of ['',main]){
  const opened=[];let finish;
  const context=vm.createContext({picturePreviewToken:0,xhsCollected:()=>false,toast(){},fetch:()=>new Promise(resolve=>{finish=resolve;}),
   openPicturePreview:(item,ps)=>{opened.push({item,ps});context.picturePreviewToken++;}});
  vm.runInContext(fn+';this.open=openXhsNote;',context);
  const pageUrl='https://www.xiaohongshu.com/explore/'+'a'.repeat(24);
  const pending=context.open({type:'video',url:'https://sns-img-qc.xhscdn.com/cover.jpg',play,pageUrl},{platform:'xiaohongshu',source:'https://www.xiaohongshu.com/explore'});
  assert.equal(opened[0].item.type,'video');assert.equal(opened[0].item.url,play);assert.match(opened[0].item.thumb,/cover.jpg/);assert.equal(opened[0].item.videoPending,!play);
  finish({ok:true,json:async()=>({items:[{type:'video',url:main,pageUrl}]})});await pending;
  assert.equal(opened.length,2);assert.ok(opened.every(entry=>entry.item.type==='video'));
 }
});

test('笔记预览10分钟内复用成功结果，过期后才重新请求',async()=>{
 const source=readFileSync(new URL('../src/library/library-view.js',import.meta.url),'utf8');
 const fn=source.match(/async function openXhsNote\([\s\S]*?\n\}/)[0];let calls=0,now=1000;
 const pageUrl='https://www.xiaohongshu.com/explore/'+'a'.repeat(24);
 const context=vm.createContext({picturePreviewToken:0,Date:{now:()=>now},xhsCollected:()=>true,toast(){},fetch:async()=>{calls++;return {ok:true,json:async()=>({items:[{type:'image',url:'cover.jpg',pageUrl}]})};},openPicturePreview:()=>context.picturePreviewToken++});
 vm.runInContext(fn+';this.open=openXhsNote;',context);
 const item={pageUrl,url:'cover.jpg'},ps={platform:'xiaohongshu',source:'https://www.xiaohongshu.com/user/collect'};
 await context.open(item,ps);await context.open(item,ps);assert.equal(calls,1);
 now+=11*60*1000;await context.open(item,ps);assert.equal(calls,2);
});

test('等待笔记详情的视频占位不重复解析，其他平台仍按需解析',async()=>{
 const source=readFileSync(new URL('../src/library/library-view.js',import.meta.url),'utf8');
 const start=source.indexOf(' async function openPicturePreview(');
 const fn=source.slice(start,source.indexOf("  const dlg=$('#file-preview-dialog')",start))+'\n return "preview";\n}';
 let calls=0;
 const context=vm.createContext({picturePreviewToken:0,isSocialMediaSite:()=>true,URLSearchParams,toast(){},fetch:async()=>{calls++;return {ok:false,json:async()=>({error:'offline'})};}});
 vm.runInContext(fn+';this.open=openPicturePreview;',context);
 assert.equal(await context.open({type:'video',url:''},{platform:'xiaohongshu',noteLoading:true}),'preview');
 assert.equal(calls,0);
 await context.open({type:'video',url:'',pageUrl:'video'},{platform:'douyin'});
 assert.equal(calls,1);
});

test('详情等待时复用磁盘封面，完成后仍加载高清原图',()=>{
 const source=readFileSync(new URL('../src/library/local-files.js',import.meta.url),'utf8');
 const start=source.indexOf(' function openImageGallery(');
 const fn=source.slice(start,source.indexOf(' /**',start));
 let gallery;
 const context=vm.createContext({openGallery:pkg=>{gallery=pkg;}});
 vm.runInContext(fn+';this.open=openImageGallery;',context);
 const localThumb='/api/personal-content/media?note=abc',url='https://example.com/full.jpg';
 const input={images:[{url,thumb:'https://example.com/thumb.jpg',localThumb}],noteLoading:true};
 context.open(input);assert.equal(gallery.imageUrl('0',false),localThumb);
 context.open({...input,noteLoading:false});
 assert.equal(gallery.imageUrl('0',true),localThumb);
 assert.match(gallery.imageUrl('0',false),/full\.jpg.*full=1/);
});

test('等待视频地址时显示video封面并清除上一条视频，不请求封面图片作为视频',()=>{
 const source=readFileSync(new URL('../src/library/local-files.js',import.meta.url),'utf8');
 const fn=source.match(/function showGalleryImage\([\s\S]*?\n\}/)[0];
 const item={type:'video',rel:'0',thumb:'cover.jpg',videoPending:true};let paused=0,loaded=0;
 const player={hidden:true,src:'old-video',pause(){paused++;},load(){loaded++;},removeAttribute(name){if(name==='src')this.src='';},setAttribute(name,value){this[name]=value;}};
 const image={hidden:false,dataset:{},removeAttribute(){}};
 const stage={querySelector:selector=>selector==='.local-gallery-video'?player:selector==='img'?image:null};
 const context=vm.createContext({galleryImages:[item],galleryIndex:0,galleryPkg:{videoUrl:()=>'',imageUrl:()=>'/api/image?url=cover.jpg'},isVideoItem:()=>true,
  $:selector=>selector==='#file-preview-stage'?stage:null,preloadGallery(){},galleryZoom:null});
 vm.runInContext(fn+';showGalleryImage(0);',context);
 assert.equal(player.hidden,false);assert.equal(image.hidden,true);assert.equal(player.src,'');assert.equal(player.poster,'/api/image?url=cover.jpg');assert.equal(player['aria-busy'],'true');assert.equal(paused,1);assert.equal(loaded,1);
});
