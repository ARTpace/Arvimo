// 发现页的视图模型：把「当前平台有几个结果流」这件事收成一个只读投影与一组文案。
//
// 背景：一个搜索框要同时服务 Sketchfab、ArtStation 和链接解析。app.js 只该管状态与事件，
// 于是「多源怎么合并」「状态行怎么说」「分页按钮叫什么」这些规则全部收在这里，
// 它们不需要 DOM 也不需要网络，可以直接单元测试。

import {FEED_LABELS,feedLabel,ORIGIN_COPY,platformById,isPictureSite,pictureSiteSearchable} from './platforms.js';

export const SOURCE_LABELS=FEED_LABELS;
export const DEFAULT_STATUS='关键词直接搜索，不需要先复制官网网址。';

/** 小红书续载停顿时，内容已经有结果，提示应进灵动岛而不是另占一行。 */
export function isPictureContinuationWarning(ps){
 return !ps?.localIndex&&/小红书暂未返回后续.*可点击重试继续加载/.test(String(ps?.warning||''));
}

// 服务端的警告是「本页 N 个…」，一页一条；前端跨页去重后会越堆越长。结果区只留一行
// 摘要：同类按数量合并，其它警告只留最新一条，完整原文仍留在 title 里。
const WARNING_KINDS=[
 {key:'skipped',test:/成人内容|缺少作品标识/,copy:n=>`已跳过 ${n} 个成人/无标识作品`,fallback:'部分作品已跳过'},
 {key:'imageOnly',test:/没有内嵌 Marmoset|作品图片而不是 3D/,copy:n=>`${n} 个非 3D 作品仅图片`,fallback:'非 3D 作品仅图片'},
];
const IGNORED_WARNING=/本轮跳过|没有对应分类|没有匹配/;

/** 「本页 5 个作品…」里的数量。只取第一个正整数，避免把页码、3D 之类的数字算进去。 */
const warningCount=text=>{
 const found=String(text).match(/\d+/g)||[];
 for(const value of found){const n=Number(value);if(n>0)return n;}
 return 0;
};

/** 把一串警告压成一行摘要；没有可说的就返回空串。 */
export function compactWarnings(warnings=[]){
 const counts=new Map();
 const others=[];
 for(const raw of warnings){
  const text=String(raw||'').trim();
  if(!text||IGNORED_WARNING.test(text))continue;
  const kind=WARNING_KINDS.find(item=>item.test.test(text));
  if(kind){counts.set(kind.key,(counts.get(kind.key)||0)+warningCount(text));continue;}
  others.push(text);
 }
 const parts=WARNING_KINDS.filter(kind=>counts.has(kind.key)).map(kind=>{
  const n=counts.get(kind.key);
  return n?kind.copy(n):kind.fallback;
 });
 const latest=others.at(-1);
 if(latest)parts.push(latest.length>48?`${latest.slice(0,47)}…`:latest);
 return parts.join(' · ');
}

/** 图站 warning 只在没有更高优先级的错误/加载状态时才该出现，和状态行保持同一顺序。
 *  小红书续载提示由 library-view 的 surfacePictureWarning 单独送灵动岛，这里不重复。 */
function pictureWarning(ps){
 if(!ps?.warning||isPictureContinuationWarning(ps))return '';
 if(ps.localError||ps.syncError||ps.lastError||((ps.error||ps.updateError)&&ps.status))return '';
 const job=ps.sync?.job;
 if(job?.status==='failed')return '';
 if(ps.controller||ps.busy||ps.loadingMore||ps.syncStarting||['running','pausing'].includes(job?.status))return '';
 return compactWarnings([ps.warning]);
}

/** 当前该用灵动岛播报的警告摘要（与结果区状态行同一套过滤规则）。 */
export function discoveryWarningSummary({picture:ps, sources=[], feeds={}}){
 if(ps)return pictureWarning(ps);
 return compactWarnings(sources.flatMap(mode=>{
  const f=feeds[mode];
  return f&&!f.busy&&!f.error&&!f.aborted?f.warnings||[]:[];
 }));
}

/** 交错合并：否则第一个平台的长列表会把另一个平台整个压到看不见。 */
export function interleave(lists){
 const out=[],depth=Math.max(0,...lists.map(list=>list.length));
 for(let i=0;i<depth;i++)for(const list of lists)if(list[i])out.push(list[i]);
 return out;
}

/**
 * 把若干结果流投影成一个 feed 形状的对象，供网格/状态行/分页共用。
 * 单源时原样透传（保留 request/cursor 等字段），多源时只保留能合并的部分。
 */
export function combine({sources,feeds}){
 const list=sources.map(mode=>feeds[mode]);
 if(list.length===1)return {...list[0],sources};
 return {
  sources,rows:interleave(list.map(feed=>feed.rows)),request:null,
  pages:Math.max(0,...list.map(feed=>feed.pages)),
  next:list.some(feed=>feed.next||feed.pending.length),pending:list.flatMap(feed=>feed.pending),
  busy:list.some(feed=>feed.busy),error:list.length>0&&list.every(feed=>feed.error),
  warnings:[...new Set(list.flatMap(feed=>feed.warnings))].slice(0,24),status:'',
  controller:{abort:()=>list.forEach(feed=>feed.controller?.abort())},
 };
}

/** 多平台时逐源报进度，否则第二个平台的失败会被第一个平台的「已加载」盖住。 */
export function statusText({sources,feeds,platform}){
 if(!sources.length){
  // 图站没有检索流。能搜的站要先说「输入关键词」，只说「粘链接」会让小红书这类站
  // 看起来根本搜不了（展示区同样按这个判据分文案，两处别长成两套说法）。
  if(isPictureSite(platform)&&pictureSiteSearchable(platform)){
   return `在 ${platformById(platform).label} 里输入关键词回车即可搜索；也可以粘作品页 / 博主主页地址。`;
  }
  return '这个平台按链接解析：把作品页 / 标签页地址粘到搜索框，回车即可。';
 }
 if(sources.length===1)return feeds[sources[0]].status||DEFAULT_STATUS;
 return sources.map(mode=>`${SOURCE_LABELS[mode]}：${feeds[mode].busy?'检索中…':feeds[mode].status||'待检索'}`).join(' · ');
}

/** 副标题要说清「现在是哪几个平台、各拿到多少」，否则全平台搜索会像只有一个来源。 */
export function subtitleText({source,platform,feeds,count,pages,request,categories}){
 if(source==='link')return count?`从这个链接解析出 ${count} 个资产 · 不会自动下载，点卡片上的「下载」开始`:'正在解析链接中的资产…';
 if(platform==='all'){
  const parts=Object.keys(feeds).filter(mode=>feeds[mode].request||feeds[mode].rows.length).map(mode=>`${SOURCE_LABELS[mode]} ${feeds[mode].rows.length} 个`);
  return parts.length?`已加载 ${parts.join(' · ')} · 第 ${pages} 页 · 未自动入库`:`同时检索全部平台的公开资产 · 收藏或加入后才存入模型库`;
 }
 if(!request)return `来自 ${ORIGIN_COPY[platform]||feedLabel(platformById(platform).feeds[0])||platformById(platform).label} · 收藏或加入后才存入模型库`;
 const category=request.category?` · ${categories.find(([key])=>key===request.category)?.[1]||''}`:'';
 return `已加载 ${count} 个${platform==='artstation'?' Marmoset 作品':'公开模型'} · 第 ${pages} 页${category} · 未自动入库`;
}

export function discoveryFeedback({picture:ps, sources=[], feeds={}, starting=false, includeWarnings=true}){
 const classify=(text, fallback)=>/429|限流|频繁|too many requests/i.test(text)?'平台限流':/401|未登录|请先登录|需要登录|登录已失效|扫码登录|login required/i.test(text)?'需要登录':fallback;
 const issue=(text,label='加载失败')=>`${classify(text,label)}：${text}`;
 if(ps){
  const rows=(ps.mode==='boards'?ps.boards:ps.items)?.length||0;
  const error=ps.localError||ps.syncError||ps.lastError||((ps.error||ps.updateError)&&ps.status);
  const job=ps.sync?.job;
  if(error)return [issue(error,ps.lastError?'加载更多失败':ps.updateError?'更新失败':'加载失败')];
  if(job?.status==='failed')return [issue(job.reason||'收藏未能更新','更新失败')];
  if(ps.controller||ps.busy)return [rows?'正在后台更新…':ps.status||'正在加载…'];
  if(ps.loadingMore)return [rows?'正在加载更多…':'正在读取首屏…'];
  if(ps.syncStarting||['running','pausing'].includes(job?.status))return ['正在后台更新收藏…'];
  const warning=pictureWarning(ps);
  if(warning)return includeWarnings?[warning]:[];
  if(job?.backgroundWaiting)return ['稍后后台校对'];
  if(job?.status==='paused')return ['收藏更新已暂停'];
  return !rows&&ps.url?['没有找到内容']:[];
 }
 const warnings=[];
 const active=sources.flatMap(mode=>{
  const f=feeds[mode], label=sources.length>1?`${feedLabel(mode)}：`:'';
  if(f.busy)return [label+(f.loadingMore?'正在加载更多…':f.rows.length?'正在后台更新…':f.status||'正在检索…')];
  if(f.error)return [label+issue(f.status||'请求失败',f.loadingMore?'加载更多失败':'检索失败')];
  if(f.aborted)return [label+f.status];
  warnings.push(...(f.warnings||[]));
  return [];
 });
 if(includeWarnings){
  const summary=compactWarnings(warnings);
  if(summary)active.push(summary);
 }
 if(active.length)return active;
 if(starting)return ['正在准备检索…'];
 if(sources.length&&sources.every(mode=>!feeds[mode].rows.length)&&sources.some(mode=>feeds[mode].request))return ['没有找到匹配的资产'];
 return [];
}

export const pageInfoNote=({source,platform})=>source==='link'?'链接解析结果':platform==='artstation'?'ArtStation 公开接口结果':platform==='all'?'两个平台合计，不是任一平台的总数':'数量不是平台总数';
export const loadMoreLabel=({source,platform})=>source==='link'?'解析下一页':platform==='artstation'?'加载更多 Marmoset 作品':platform==='all'?'加载更多（两个平台）':'加载更多资产';

/**
 * 一次结果流请求失败时，状态行该说什么。
 *
 * 本地服务端回 404 只有一种含义：正在跑的那个进程比前端旧，还没有这条接口——前端已经认识
 * 这个平台，进程却停在上一版。此时把服务端原文（「不存在的页面或接口」）照抄给用户，既漏了
 * 内部实现，又没给出路：用户不知道这句话意味着该去做什么。所以这里保证每一句都能照做。
 */
export function feedErrorMessage({mode,status,error}){
 if(status===429)return error?`HTTP 429：${error}`:'HTTP 429';
 if(status===401)return error?`HTTP 401：${error}`:'HTTP 401';
 if(status===404)return `后台服务还是旧版本，没有「${feedLabel(mode)}」的检索接口；重新打开 Arvimo · 艺团 更新后台服务后即可使用。`;
 return error||`检索失败 HTTP ${status}`;
}

/** 标题那句话：这次是「谁在回答」。链接解析结果不属于任何平台流，单独说。 */
export function describeRequest({source,platform,feeds,categories,describeArt}){
 // 链接解析结果要说清那到底是什么：粘作者页拿到的是「作者 · xxx 的模型」，
 // 粘单个模型页只有一个。服务端已经在 source 里给了这个说法，直接透出。
 if(source==='link'){
  const origin=feeds?.web?.origin;
  return origin?origin:'链接解析结果';
 }
 if(platform==='artstation')return describeArt(feeds.art.request);
 // 图站没有检索请求，标题直接写站名，别落到「发现好模型」这种和眼前内容不符的说法上。
 if(isPictureSite(platform))return platformById(platform).label;
 const request=feeds[platformById(platform).feeds[0]]?.request;
 // 浏览态（没有关键词）拿到的是平台的「最新精选」：默认榜单每天都在更新，所以标题不再说
 // 「热门资产」——那是旧行为（固定的历史点赞榜），现在说"精选"才对得上眼前这批卡片。
 if(platform==='all')return request?.q?`“${request.q}” 的跨平台结果`:'最新精选';
 if(!request)return '发现好模型';
 const category=categories.find(([key])=>key===request.category)?.[1];
 return request.q?`“${request.q}” 的搜索结果`:request.category?(category?`${category}资产`:'分类资产'):request.staffpicked?'精选资产':'发现好模型';
}
