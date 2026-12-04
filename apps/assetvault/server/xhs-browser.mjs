// 小红书「浏览器通道」：让页面自己去请求，我们从旁边读。
//
// 为什么必须有这一条：
//   2026-11-09 实测 web build 6.61.3 —— 搜索页、推荐流、笔记详情**全部改成客户端渲染**，
//   SSR 里连 `window.__INITIAL_STATE__` 都不给了（笔记详情页实测 hasState:false）；而那批 JSON
//   必须带 `x-s` 签名，纯 HTTP 直接调会被判 `300011 当前账号存在异常`。
//
// 解法不是去逆向签名，而是**借浏览器**：登录窗口和这里共用同一个 profile（同一份登录态），
// 页面在浏览器里会自己算签名、发请求、把结果写回它自己的响应式 store。于是我们有了三档取材，
// 按可靠性排序，前两档拿不到才退下一档：
//   1. **hydration 后的页面状态**（最可靠）：`search.feeds` / `feed.feeds` / `note.noteDetailMap`
//      —— 实测搜索页 44 条、explore 31 条，字段齐全（标题/作者/封面/尺寸）；
//   2. **页面发出的接口响应体**（补充）：能拿到 `xsec_token`（详情页 URL 要用它），但大页面下
//      响应体会被浏览器回收，所以只当增强、不当主力；
//   3. **渲染后的 DOM 卡片**（兜底）：状态形状哪天再变，DOM 上至少有标题和封面。
//
// 页面状态里的对象带 Vue 的响应式包装、还可能有循环引用（直接 JSON.stringify 会整段失败），
// 所以取状态的是**页面内的一段小程序**：自己解包、只挑我们解析器认得的字段、压成扁平 JSON 再吐出来。
// 这样既躲开循环引用，也只传几百字节回来。
import { watchPage } from './xhs-session.mjs';
import { recordPlatformLogin } from './cookie-jar.mjs';
import { parseXhsApiItems, parseXhsDomCards, parseXhsFeed, parseXhsUser, parseXhsNote } from './xhs-state.mjs';

const HIT_CAP = 3;
const CARD_WAIT_MS = 15000;
const POLL_MS = 600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cachedUserId = '';
let boardCache = { at: 0, userId: '', boards: null };
let personalPages=new WeakMap();
const collectionBuffers=new WeakMap();
let collectionCount={userId:'',count:null,at:0};
const knownCollectionCount=userId=>collectionCount.userId===userId&&Date.now()-collectionCount.at<45000?collectionCount.count:null;

/** 页面已经在小红书并且脚本就绪时不再整页重载。重载会一直等图片，收藏页会因此卡很久。 */
async function pageReady(page, { stayOnPage = false } = {}) {
  const ready = async () => {
    const probe = await page.send('Runtime.evaluate', {
      expression: '!!(location.hostname.endsWith("xiaohongshu.com") && window.webpackChunkxhs_pc_web)',
      returnByValue: true,
    }, 4000).catch(() => null);
    return !!probe?.result?.value;
  };
  if (await ready()) return;
  if(!stayOnPage)await page.send('Page.navigate', { url: 'https://www.xiaohongshu.com/explore' }, 8000).catch(() => {});
  const start = Date.now();
  while (Date.now() - start < 8000) {
    if (await ready()) return;
    await sleep(200);
  }
  throw new Error('小红书页面加载超时，任务进度已保留，请稍后继续');
}

// 账号状态可能晚于webpack就绪；只认登录用户或侧栏「我」，不取正在浏览的作者ID。
const readAccount = function () {
  const unwrap=v=>v&&typeof v==='object'&&('_value' in v||'_rawValue' in v)?unwrap(v._value??v._rawValue):v;
  const user=unwrap(window.__INITIAL_STATE__?.user)||{};
  const info=unwrap(user.userInfo)||{};
  const self=[...document.querySelectorAll('a[href*="/user/profile/"]')].find(a=>a.getClientRects().length&&/^(我|我的|个人主页)$/.test(String(a.textContent||'').trim()));
  const userId=info.userId||info.user_id||(self?.getAttribute('href')?.match(/\/user\/profile\/([a-z0-9]{16,32})/i)||[])[1]||'';
  return JSON.stringify({userId,guest:!self&&(user.loggedIn===false||info.guest===true)});
};
async function currentAccount(page, options) {
  await pageReady(page, options);
  const deadline=Date.now()+4000;
  let guest=false;
  do{
    const me=await evaluate(page,`(${readAccount.toString()})()`,'account');
    guest=me?.guest===true;
    if(!guest&&me?.userId){recordPlatformLogin('xiaohongshu.com',true);cachedUserId=me.userId;return me.userId;}
    await sleep(200);
  }while(Date.now()<deadline);
  cachedUserId='';
  if(guest)recordPlatformLogin('xiaohongshu.com',false);
  throw Error(guest?'小红书网页尚未确认登录状态，请检查登录窗口；不会自动清除本地收藏':'小红书页面已打开，但未读到当前账号标识；请在登录窗口打开「我」后重试');
}

/**
 * 页面内取状态（会被 toString() 后 Runtime.evaluate，所以不能用外部变量）。
 * 三件事：解 Vue 包装、按 kind 挑出要的那份、压成解析器认得的扁平形状。
 * 返回 JSON 字符串；取不到就 `{"ok":false}`。
 */
const readState = function (kind, id) {
  const unwrap = (value) => {
    let node = value;
    let guard = 0;
    while (node && !Array.isArray(node) && typeof node === 'object' && ('_rawValue' in node || '_value' in node) && guard++ < 6) {
      node = node._rawValue !== undefined ? node._rawValue : node._value;
    }
    return node;
  };
  const list = (...candidates) => {
    for (const candidate of candidates) {
      const value = unwrap(candidate);
      if (Array.isArray(value)) return value;
      if (value && typeof value === 'object') {
        for (const key of ['list', 'feeds', 'items', 'data', 'notes']) {
          const inner = unwrap(value[key]);
          if (Array.isArray(inner)) return inner;
        }
      }
    }
    return [];
  };
  const streamOut = node => {
    const streams=unwrap(node)||{};
    return Object.fromEntries(['h264','h265'].map(codec=>{
      const entries=unwrap(streams[codec]);
      return [codec,(Array.isArray(entries)?entries:[]).map(item=>{
        const entry=unwrap(item)||{};
        return {masterUrl:entry.masterUrl||entry.master_url||'',backupUrls:entry.backupUrls||entry.backup_urls||[],avgBitrate:entry.avgBitrate||entry.videoBitrate||0};
      })];
    }));
  };
  const imageOut = (node) => {
    const value = unwrap(node) || {};
    const info = unwrap(value.infoList) || unwrap(value.info_list);
    return {
      width: value.width || 0,
      height: value.height || 0,
      urlDefault: value.urlDefault || value.url_default || '',
      urlPre: value.urlPre || value.url_pre || '',
      url: value.url || '',
      stream:streamOut(value.stream),
      infoList: (Array.isArray(info) ? info : []).map((item) => ({
        imageScene: unwrap(item)?.imageScene || '',
        url: unwrap(item)?.url || '',
      })),
    };
  };
  const cardOut = (item) => {
    const tupleId = Array.isArray(item) && typeof item[0] === 'string' ? item[0] : '';
    const raw = unwrap(Array.isArray(item) ? item[1] : item) || {};
    const card = unwrap(raw.noteCard) || unwrap(raw.note_card) || raw;
    const user = unwrap(card.user) || {};
    return {
      id: tupleId || card.noteId || card.note_id || card.id || raw.id || raw.noteId || raw.note_id || '',
      noteCard: {
        noteId: card.noteId || card.note_id || card.id || raw.noteId || raw.note_id || raw.id || '',
        displayTitle: card.displayTitle || card.display_title || card.title || '',
        type: card.type || '',
        xsecToken: card.xsecToken || raw.xsecToken || raw.xsec_token || '',
        user: { nickname: user.nickname || user.nickName || '', userId: user.userId || '', xsecToken: user.xsecToken || '' },
        cover: imageOut(card.cover || card.image),
        interactInfo: { likedCount: (unwrap(card.interactInfo) || unwrap(card.interact_info) || {}).likedCount || '',collected:(unwrap(card.interactInfo)||unwrap(card.interact_info))?.collected },
      },
    };
  };
  try {
    const state = window.__INITIAL_STATE__;
    if (!state) return JSON.stringify({ ok: false, why: 'no-state' });
    // 赞过在主页 state.user.notes 的第 3 栏（笔记 / 收藏 / 赞过）。只取这一栏，不把「笔记」栏当成赞过。
    if (kind === 'likes') {
      const user = unwrap(unwrap(state.user)) || {};
      const notes = unwrap(user.notes) || unwrap(user.likedNotes) || unwrap(user.likeNotes) || [];
      const buckets = Array.isArray(notes) && notes.some(entry => Array.isArray(unwrap(entry)) && typeof unwrap(entry)[0] !== 'string');
      const list = buckets ? (unwrap(notes[2]) || []) : notes;
      const feeds = (Array.isArray(list) ? list : []).map(cardOut).filter(card => card.noteCard.noteId && (card.noteCard.cover.urlDefault || card.noteCard.cover.urlPre || card.noteCard.cover.url));
      if (feeds.length) return JSON.stringify({ ok: true, payload: { user: { notes: feeds } } });
      return JSON.stringify({ ok: false, why: 'personal-dom' });
    }
    if (kind === 'history') return JSON.stringify({ok:false,why:'personal-dom'});
    if (kind === 'note') {
      const map = unwrap(unwrap(state.note)?.noteDetailMap) || {};
      const entry = unwrap(map[id]) || unwrap(map[unwrap(unwrap(state.note)?.currentNoteId)]) || null;
      const note = unwrap(entry?.note) || unwrap(entry?.noteData) || unwrap(entry);
      if (!note || !note.noteId) return JSON.stringify({ ok: false, why: 'no-note' });
      const rawVideo=unwrap(note.video)||{};
      const video={media:{stream:streamOut(unwrap(rawVideo.media)?.stream)},consumer:{originVideoKey:unwrap(rawVideo.consumer)?.originVideoKey||''}};
      const videoReady=note.type!=='video'||!!video.consumer.originVideoKey||Object.values(video.media.stream).some(entries=>entries.some(entry=>entry.masterUrl||entry.backupUrls.length));
      return JSON.stringify({ ok: videoReady, payload: { note: { noteDetailMap: { [note.noteId]: { note: {
        noteId: note.noteId,
        type:note.type||'',
        title: note.title || '',
        desc: note.desc || '',
        time: unwrap(note.time),
        user: (() => { const u = unwrap(note.user) || {}; return { nickname: u.nickname || u.nickName || '', userId: u.userId || '' }; })(),
        imageList: (unwrap(note.imageList) || []).map(imageOut),
        tagList: (unwrap(note.tagList) || []).map((tag) => ({ name: unwrap(tag)?.name || '' })),
        video,interactInfo:{collected:unwrap(note.interactInfo)?.collected},
      } } } } } });
    }
    if (kind === 'collect' || kind === 'profile') {
      const user = unwrap(state.user) || {};
      const basic = unwrap(unwrap(user.userPageData)?.basicInfo) || unwrap(user.basicInfo) || {};
      // `user.notes` 是按 tab 分的二维数组（[29,0,0,0,0]）：元素都是数组、且首项不是字符串 id
      // （元组卡片 `[id, card]` 的首项才是字符串）时，拍平一层。
      let notes = list(user.notes, user.noteList, unwrap(user.userPageData)?.notes);
      const tabbed = notes.length && notes.every((entry) => Array.isArray(unwrap(entry)) && typeof unwrap(entry)[0] !== 'string');
      if (kind === 'collect') notes = tabbed ? (unwrap(notes[1]) || []) : [];
      else if (tabbed) notes = notes.flat();
      const cards = notes.map(cardOut).filter((card) => (card.noteCard.noteId || card.id)&&
        (kind!=='collect'||card.noteCard.interactInfo.collected===true));
      return JSON.stringify({ ok: kind === 'collect' ? cards.length > 0 : true, payload: {
        user: { basicInfo: { nickname: basic.nickname || basic.nickName || '', userId: basic.userId || '' }, notes: cards },
      } });
    }
    // 搜索页与 explore：两张卡表先试，谁有数据用谁。
    const search = list(unwrap(state.search)?.feeds, unwrap(state.search)?.searchFeedsWrapper);
    const feed = list(unwrap(state.feed)?.feeds);
    const cards = search.length ? search : feed;
    if (!cards.length) return JSON.stringify({ ok: false, why: 'no-feeds' });
    return JSON.stringify({ ok: true, payload: { feed: { feeds: cards.map(cardOut) } } });
  } catch (error) {
    return JSON.stringify({ ok: false, why: String(error && error.message || error).slice(0, 120) });
  }
};

/** DOM 兜底：只认笔记卡片锚点，够撑住"至少有标题和封面"。 */
const readCards = function (limit, visibleOnly = false) {
  const out = [];
  const seen = new Set();
  for (const anchor of document.querySelectorAll('a[href*="/explore/"],a[href*="/discovery/item/"],a[href*="/user/profile/"]')) {
    if (visibleOnly && !anchor.getClientRects().length) continue;
    const href = anchor.getAttribute('href') || '';
    const id = (href.match(/(?:explore|discovery\/item)\/([0-9a-f]{16,32})/i) || href.match(/user\/profile\/[a-z0-9]{8,32}\/([a-z0-9]{16,32})(?:[/?#]|$)/i) || [])[1] || '';
    if (!id || seen.has(id)) continue;
    const box = anchor.closest('section') || anchor.parentElement || anchor;
    const img = box.querySelector('img[src*="xhscdn.com"]') || anchor.querySelector('img');
    const titleNode = box.querySelector('[class*=title], .title');
    const nameNode = box.querySelector('[class*=author] [class*=name], [class*=user] [class*=name]');
    seen.add(id);
    out.push({
      id,
      src: img ? (img.currentSrc || img.getAttribute('src') || '') : '',
      title: titleNode ? String(titleNode.textContent || '').trim() : String(img?.getAttribute('alt') || '').trim(),
      author: nameNode ? String(nameNode.textContent || '').trim() : '',
      xsecToken: new URL(href,location.origin).searchParams.get('xsec_token')||'',
      type:box.querySelector('video, [class*="video"], use[href*="play"], use[xlink\\:href*="play"]')?'video':'normal',
    });
    if (out.length >= limit) break;
  }
  return JSON.stringify(out);
};

async function evaluate(page, expression, label) {
  try {
    const r = await page.send('Runtime.evaluate', { expression, returnByValue: true }, 25000);
    return JSON.parse(String(r?.result?.value ?? 'null'));
  } catch {
    // 表达式在页面里抛错 / 返回不能序列化的东西：当作"取不到"，交给下一档。
    return null;
  }
}

/**
 * 页面内滚动：瀑布流可能挂在 window 或某个 overflow 容器上，逐个滚到底触发懒加载。
 * 用 toString 注入页面执行，不能引用外部变量。返回总位移（0 表示没scrollable容器，仍会滚 window）。
 */
const scrollBottom = function () {
  const nodes = [document.scrollingElement, document.body, document.documentElement,
    ...document.querySelectorAll('main,section,[class*=scroll],[class*=feed],[class*=container],[class*=waterfall],[class*=follow],[class*=list],[role=dialog] *')];
  let moved = 0;
  for (const el of nodes) {
    if (!el) continue;
    const max = (el.scrollHeight || 0) - (el.clientHeight || 0);
    if (max > 40) {
      const before = el.scrollTop || 0;
      try { el.scrollTop = max; } catch (e) { /* 只读容器赋值会抛，忽略 */ }
      moved += Math.abs((el.scrollTop || 0) - before);
    }
  }
  window.scrollTo(0, document.body.scrollHeight);
  return moved;
};

/**
 * 首屏之后模拟滚动，触发瀑布流继续吐卡片，按 noteId 累积去重，直到够 cardLimit 或真到底。
 * 只用于列表类页面（home / list / profile / collect），笔记详情不需要。
 * state 那份带 xsecToken，优先保留；DOM 那份兜底补标题和封面。
 */
async function gatherMore(page, { kind, noteId, cardLimit, initial, readApi, initialApi=[], hasMore=null,check=()=>{} }) {
  const byId = new Map();
  const apiOrder=new Map((kind==='home'?[...(initial||[]),...initialApi]:initialApi).map(note=>[note.noteId,note]));
  const put = (n) => {
    if (!n?.noteId) return false;
    const ex = byId.get(n.noteId);
    if (!ex) { byId.set(n.noteId, n); return true; }
    if (!ex.xsecToken && n.xsecToken) byId.set(n.noteId, n);
    return false;
  };
  for (const n of initial || []) put(n);
  let stagnant = 0;
  // 每轮滚到底 → 等 700ms 让页面发懒加载请求 → 重读 state + DOM 两套卡片补齐。
  const personal=kind==='likes'||kind==='history';
  const paged=kind!=='note';
  const until=Date.now()+15000;
  for (let round = 0; round < (paged?Math.ceil(cardLimit/10)+5:14) && Math.max(apiOrder.size,byId.size) < cardLimit && stagnant < (paged?5:3); round++) {
    check();if(Date.now()>=until)break;
    if(paged&&hasMore===false)break;
    await evaluate(page, `(${scrollBottom.toString()})()`, 'scroll');
    await sleep(1500);check();
    const state = await evaluate(page, `(${readState.toString()})(${JSON.stringify(kind)},${JSON.stringify(noteId)})`, 'state-scroll');
    let batch = [];
    const api=readApi?await readApi():null;
    if(api){
      for(const note of api.notes)apiOrder.set(note.noteId,note);
      batch.push(...api.notes);
      if(api.hasMore!==null)hasMore=api.hasMore;
    }
    if (state?.ok) {
      batch.push(...(['profile','collect'].includes(kind) ? parseXhsUser(state.payload).notes : parseXhsFeed(state.payload).feeds));
    }
    const raw = kind==='collect'?[]:await evaluate(page, `(${readCards.toString()})(${cardLimit},${['likes','history'].includes(kind)})`, 'dom-scroll');
    if (Array.isArray(raw)) batch.push(...parseXhsDomCards(raw));
    let added = 0;
    for (const n of batch) if (put(n)) added++;
    stagnant = added ? 0 : stagnant + 1;
  }
  let notes=paged&&apiOrder.size>byId.size?[...apiOrder.values()]:[...byId.values()];
  // Only explicit like timestamps can override the website's own liked-list order.
  if(personal&&notes.length&&notes.every(note=>note.likedAt>0))notes.sort((a,b)=>b.likedAt-a.likedAt);
  if(kind==='collect'&&notes.length&&notes.every(note=>note.collectedAt>0))notes.sort((a,b)=>b.collectedAt-a.collectedAt);
  const pending=paged&&(notes.length>cardLimit||hasMore!==false);
  return {notes:notes.slice(0,cardLimit),allNotes:notes,sourceHasMore:hasMore,hasMore:paged?pending:null,
    warning:paged&&pending&&notes.length<cardLimit?`小红书暂未返回后续${kind==='collect'?'收藏':personal?'点赞':'推荐'}内容，可点击重试继续加载。`:''};
}

export function xhsHasMore(payload){
  const data=payload?.data||payload||{};
  const value=data.has_more??data.hasMore;
  return value===true||value===1?true:value===false||value===0?false:null;
}

async function readBody(page, requestId, attempt = 0, maxAttempts = 1, onFailure = null) {
  try {
    const body = await page.send('Network.getResponseBody', { requestId }, 15000);
    const text = body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body;
    return JSON.parse(text);
  } catch (error) {
    if (attempt < maxAttempts) { await sleep(350); return readBody(page, requestId, attempt+1,maxAttempts,onFailure); }
    onFailure?.(String(error?.message||error).slice(0,120));
    return null;
  }
}

// Collection requests may finish between two foreground read windows. Keep a bounded
// response queue attached to the reused tab instead of dropping those pages on return.
function collectionBuffer(page){
 let buffer=collectionBuffers.get(page);if(buffer)return buffer;
 buffer={hits:[],seen:new Set(),overflow:false,risk:''};collectionBuffers.set(page,buffer);
 page.on('Network.loadingFinished',event=>{
  const hit=buffer.hits.find(hit=>hit.requestId===event.requestId);
  if(hit&&!hit.body)hit.body=readBody(page,hit.requestId,0,1,message=>{buffer.lastBodyError=message;});
 });
 page.on('Network.responseReceived',event=>{
  const url=String(event?.response?.url||'');if(!/\/api\/sns\/web\/.*(?:collect|faved)/.test(url))return;
  if([401,403,429].includes(event.response.status))buffer.risk='['+event.response.status+'] 小红书收藏请求被拒绝';
  if(buffer.seen.has(event.requestId))return;buffer.seen.add(event.requestId);if(buffer.seen.size>512)buffer.seen.delete(buffer.seen.values().next().value);
  if(buffer.hits.length>=32){buffer.overflow=true;return;}
  buffer.hits.push({requestId:event.requestId,url:url.replace(/\?.*/,''),body:null,receivedAt:Date.now()});
 });return buffer;
}

/**
 * 打开一个页面，把「状态 / 接口体 / DOM」三档素材一次带回，并按可靠性归一成笔记卡片。
 *
 * @param {{url:string, kind?:'list'|'profile'|'home'|'note', noteId?:string, apiMatch?:RegExp, cardLimit?:number, waitMs?:number}} options
 * @returns {Promise<{notes:object[], note:object|null, source:'state'|'api'|'dom', payload:object|null}>}
 */
export async function xhsBrowserCapture({ url, kind = 'list', noteId = '', apiMatch = /\/api\/sns\/web\//, cardLimit = 60, waitMs = CARD_WAIT_MS, refresh=false,background=false,expectedAccount='',httpsOnly=false } = {}) {
  if (!url) throw new Error('缺少要打开的小红书地址');
  return watchPage(async (page,_instance,check=()=>{}) => {
    if(httpsOnly)await page.send('Network.setBlockedURLs',{urls:['http://*']});
    const buffered=kind==='collect'?collectionBuffer(page):null;
    const hits = buffered?.hits||[];
    const listDiagnostics=[],responsePaths=new Set(),bodyErrors=[];
    const videoRequests=[];
    let apiHasMore=null,apiRisk='';
    let previous=null,personalUserId='',apiTotal=null;
    const readApi=async()=>{
      if(buffered?.risk)throw Error(buffered.risk);
      if(apiRisk)throw Error(apiRisk);
      const payloads=[];
      check();
      for(const hit of [...hits]){
        check();
        if(kind==='collect'&&!hit.body&&Date.now()-hit.receivedAt<1000)continue;
        hits.splice(hits.indexOf(hit),1);
        const data=await(hit.body||readBody(page,hit.requestId,0,1,message=>bodyErrors.push({path:hit.url,message})));
        // A reclaimed response cannot become readable again. Never requeue it on
        // every page; the verified collection state remains the content fallback.
        if(!data)continue;
        if(kind==='collect'){
          const rows=data.data?.items||data.data?.notes||data.items||data.notes||[];
          const parsed=parseXhsApiItems(data),ids=new Set(parsed.map(n=>n.noteId));
          listDiagnostics.push({path:hit.url,keys:Object.keys(data.data||data),rawCount:Array.isArray(rows)?rows.length:0,count:parsed.length,unparsed:Array.isArray(rows)?rows.filter(n=>!ids.has(String(n.note_card?.note_id||n.noteCard?.noteId||n.note_id||n.id||''))).slice(0,3).map(n=>({keys:Object.keys(n),cardKeys:Object.keys(n.note_card||n.noteCard||n.note||n)})):[]});
        }
        const message=data.msg||data.message||'';
        if([401,403,429,300011].includes(Number(data.code))||/登录|验证码|人机|频繁|权限|账号.*异常/.test(message))throw Error('['+(data.code||'unknown')+'] '+(message||'小红书账号状态异常'));
        payloads.push(data);
        const more=xhsHasMore(data);if(more!==null)apiHasMore=more;
        if(kind==='collect'){
          const total=data?.data?.total_count??data?.data?.total;
          if(Number.isInteger(total)&&total>=0)apiTotal=total;
        }
      }
      return {payloads,notes:payloads.flatMap(parseXhsApiItems),hasMore:apiHasMore};
    };
    const off = page.on('Network.responseReceived', (p) => {
      const target = String(p?.response?.url || '');
      if(kind==='collect'){if(/\/api\/sns\/web\/.*(?:collect|faved)/.test(target))responsePaths.add(target.replace(/\?.*/,''));return;}
      if(kind==='collect'&&!/\/api\/sns\/web\/.*(?:collect|faved)/.test(target))return;
      if(kind==='note'&&p?.response?.status>=200&&p.response.status<300&&/^https?:\/\/[^/]*\.xhscdn\.com\//i.test(target)&&(/\.mp4(?:[?#]|$)/i.test(target)||/^video\//i.test(p.response.mimeType||''))&&!videoRequests.includes(target))videoRequests.push(target);
      if (!apiMatch.test(target)) return;
      if(kind==='collect')responsePaths.add(target.replace(/\?.*/,''));
      if([401,403,429].includes(p?.response?.status))apiRisk='['+p.response.status+'] 小红书请求被拒绝，请确认登录状态及账号权限';
      const clean = target.replace(/\?.*/, '');
      if (hits.some((hit) => hit.requestId === p.requestId)) return;
      hits.push({ requestId: p.requestId, url: clean });
    });
    try {
      // 笔记详情不等 load、也不等「网络安静 3 秒」。小红书会一直拉图，安静条件往往要拖到超时；
      // 状态里的 imageList 一出现就可以收工。列表页仍走原来的安静等待。
      const fast = kind === 'note';
      if (kind === 'collect' || kind === 'likes' || kind === 'history') {
        let directProfile=(refresh||!personalPages.has(page))&&/^[a-f\d]{16,32}$/i.test(expectedAccount);
        if(directProfile)await page.goto(`https://www.xiaohongshu.com/user/profile/${expectedAccount}`, { timeout: 15000, loadTimeout: 2000, waitForQuiet: 0 });
        let userId;
        try{
          userId=await currentAccount(page,{stayOnPage:kind==='collect'&&directProfile});
        }catch(error){
          if(kind!=='collect'||!directProfile||!/尚未确认登录状态|未读到当前账号标识|页面加载超时/.test(error.message))throw error;
          check();
          await page.goto('https://www.xiaohongshu.com/explore',{timeout:15000,loadTimeout:2000,waitForQuiet:0});
          userId=await currentAccount(page);
          directProfile=false;
        }
        if(expectedAccount&&userId!==expectedAccount)throw Error('小红书账号已切换，已停止读取原账号收藏');
        personalUserId=userId;
        const cached=personalPages.get(page);
        if(['collect','likes','history'].includes(kind)&&!refresh&&cached?.kind===kind&&cached.userId===userId){previous=cached;apiHasMore=cached.hasMore;}
        if(!previous){
        if(buffered){buffered.hits.length=0;buffered.seen.clear();buffered.overflow=false;buffered.risk='';}
        if(!directProfile)await page.goto(`https://www.xiaohongshu.com/user/profile/${userId}`, { timeout: 15000, loadTimeout: 2000, waitForQuiet: 0 });
        if(kind!=='collect')hits.length=0;
        let selected=false;
        const labels=kind==='likes'?['点赞','赞过']:kind==='history'?['浏览记录','浏览历史','最近浏览','足迹']:['收藏'];
        let clicked=false;
        for(let attempt=0;!selected&&attempt<(kind==='collect'?2:1);attempt++){
        if(attempt){
          check();
          await page.goto(`https://www.xiaohongshu.com/user/profile/${userId}`,{timeout:15000,loadTimeout:2000,waitForQuiet:0});
          if(await currentAccount(page,{stayOnPage:true})!==userId)throw Error('小红书账号已切换，已停止读取原账号收藏');
        }
        const clickTab=`(() => {
          const labels=${JSON.stringify(labels)};
          const nodes=[...document.querySelectorAll('div,span,a,button')].filter(node=>node.getClientRects().length);
          const matches=node=>{
            const text=String(node.textContent||'').replace(/\\s+/g,'').trim();
            return labels.some(label=>(text===label||text.startsWith(label))&&text.length<=label.length+6);
          };
          const tab=nodes.filter(matches).find(node=>![...node.children].some(matches));
          const profileTab=nodes.find(node=>node.matches('[role="tab"],.reds-tab-item,.tab-item')&&matches(node));
          const target=profileTab||tab?.closest('[role="tab"],.reds-tab-item,.tab-item,button,a')||tab;
          if(target){target.click();return true;}
          return false;
        })()`;
        const tabDeadline=Date.now()+8000;
        while(!selected&&Date.now()<tabDeadline){
        check();
        // 点击前丢弃主页响应，保留点击后立即返回的个人列表首批数据。
        if(kind!=='collect')hits.length=0;
        selected=await evaluate(page,clickTab,'fav-tab');
        if(!selected)await sleep(POLL_MS);
        }
        if(!selected)continue;
        clicked=true;
        if(kind!=='collect')await sleep(500);
        if(kind==='collect'){
          const deadline=Date.now()+4000;
          let nextClick=Date.now()+600;
          let active=false;
          do{
            check();
            active=await evaluate(page,`(() => {
              const unwrap=v=>v&&typeof v==='object'&&('_value' in v||'_rawValue' in v)?unwrap(v._value??v._rawValue):v;
              const tabState=unwrap(unwrap(window.__INITIAL_STATE__?.user)?.activeTab);
              if(tabState?.query==='fav'&&tabState?.label==='收藏')return true;
              const tabs=[...document.querySelectorAll('[role="tab"],.reds-tab-item,.tab-item,button,a')];
              return tabs.some(tab=>tab.getClientRects().length&&/^收藏(?:\\s*\\d+)?$/.test(tab.textContent.trim())&&(tab.getAttribute('aria-selected')==='true'||tab.classList.contains('active')||tab.classList.contains('selected')));
            })()`,'collect-active');
            if(!active){
              // The tab can render before its click handler is attached.
              if(Date.now()>=nextClick&&!hits.length){
                await evaluate(page,clickTab,'fav-tab');
                nextClick=Date.now()+1000;
              }
              await sleep(200);
            }
          }while(!active&&Date.now()<deadline);
          selected=active;
        }
        }
        if(!selected&&clicked)throw Error('小红书收藏标签未成功切换，已停止读取，避免显示自己发布的笔记');
        if(!selected)throw Error(kind==='history'?'当前小红书网页版没有可用的浏览记录入口，无法读取手机端浏览历史；不会用推荐或本地预览记录代替。':`小红书个人页未显示「${labels[0]}」入口，已保留同步进度，请稍后重试。`);
        }
      } else if(['home','profile','list'].includes(kind)){
        const cached=personalPages.get(page);
        if(!refresh&&cached?.kind===kind&&(!cached.url||cached.url===url)){previous=cached;apiHasMore=cached.hasMore;}
        else await page.goto(url,{timeout:15000,loadTimeout:2000,waitForQuiet:0});
      } else if (fast) page.send('Page.navigate', { url }, 15000).catch(() => {});
      // 导航仅短暂等待load；图片没加载完也继续检查卡片，不再等网络安静。
      else await page.goto(url, { timeout: 15000, loadTimeout: 2000, waitForQuiet: 0 });
      if(kind==='collect'){
        const declared=await evaluate(page,`(() => {const tab=[...document.querySelectorAll('.reds-tab-item,[role="tab"],.tab-item')].find(n=>n.getClientRects().length&&(n.classList.contains('active')||n.getAttribute('aria-selected')==='true')&&/^笔记[·・\\s]*\\d+/.test(n.textContent.trim()));const count=tab?.textContent.match(/^笔记[·・\\s]*(\\d+)/)?.[1];return JSON.stringify(count===undefined?null:Number(count));})()`,'collect-total');
        if(Number.isInteger(declared)&&declared>=0)apiTotal=declared;
      }
      const deadline = Date.now() + (fast ? Math.min(waitMs, 12000) : ['collect','likes','history'].includes(kind)?Math.min(waitMs,6000):waitMs);
      let state = null;
      // 视频笔记的直链只能从真实 mp4 请求里认出来，而页面不点播放就不发这个请求 ——
      // 之前只能干等到 12 秒上限，用户看到的就是「封面已经到了，视频迟迟不来」。
      // 轮询里每 700ms 轻推一次播放器：静音 + preload=auto + play()，还是暂停就点一下封面容器。
      let lastKickAt = 0;
      const kickNoteVideo = async () => {
        lastKickAt = Date.now();
        try {
          return await evaluate(page, `(() => {
            const node=[...document.querySelectorAll('video')].find(n=>n.getClientRects().length);
            if(!node)return 'no-video';
            try{node.muted=true;if(node.preload!=='auto')node.preload='auto';}catch{}
            if(node.paused){const started=node.play?.();if(started&&started.catch)started.catch(()=>{});}
            if(node.paused){const box=node.closest('.note-video-container,.video-container,.media-container,figure')||node.parentElement;try{box.click();}catch{}}
            return node.paused?'paused':'playing';
          })()`, 'kick-video');
        } catch { return ''; }
      };
      // 状态是客户端渲染后才写进去的：轮询到有数据为止（笔记详情与列表页都在这一档）。
      while (Date.now() < deadline) {
        check();
        if(kind==='collect'){
          if(previous||hits.some(hit=>hit.body||Date.now()-hit.receivedAt>=1000))break;
          state=await evaluate(page, `(${readState.toString()})("collect","")`, 'collect-state');
          if(state?.ok)break;
          await sleep(200);continue;
        }
        state = await evaluate(page, `(${readState.toString()})(${JSON.stringify(kind)},${JSON.stringify(noteId)})`, 'state');
        if(kind==='note'&&!state?.ok&&!videoRequests.length&&Date.now()-lastKickAt>700)await kickNoteVideo();
        if ((kind!=='collect'&&state?.ok) || (fast&&videoRequests.length)) break;
        if(!fast){
          const cards=await evaluate(page,`(${readCards.toString()})(${cardLimit},true)`,'personal-cards');
          if(Array.isArray(cards)&&cards.length)break;
        }
        await sleep(fast ? 200 : POLL_MS);
      }
      // 接口体当作增强（token 只在它那里），但响应体可能已被回收，取不到就算了。
      // 笔记已经从页面状态拿到图，就不必再把接口体读回来。
      let payloads = [],initialApi={notes:[],hasMore:null};
      // The verified collection tab already has its first page in state. Publish it
      // without scrolling for extra cards or waiting for optional CDP response bodies.
      if(kind==='collect'&&!previous){
        state=await evaluate(page, `(${readState.toString()})("collect","")`, 'collect-first-page');
      }
      const readyCollection=kind==='collect'&&state?.ok&&parseXhsUser(state.payload).notes.length>=cardLimit;
      if (!(fast && state?.ok)) {
        if(kind!=='note'&&!readyCollection){
          initialApi=await readApi();payloads=initialApi.payloads;
        }else if(kind==='note')for (const hit of hits.slice(0, HIT_CAP)) {
          const data = await readBody(page, hit.requestId);
          if (data?.data || data?.items) payloads.push(data);
        }
      }

      if(kind==='collect'&&!previous&&!payloads.some(p=>parseXhsApiItems(p).length)&&!state?.ok){
        while(Date.now()<deadline){
          check();await sleep(200);
          state=await evaluate(page, `(${readState.toString()})("collect","")`, 'collect-state-pending');
          const next=await readApi();payloads.push(...next.payloads);initialApi={...next,payloads};
          if(state?.ok||next.notes.length)break;
        }
      }

      if (kind === 'note') {
        let note = state?.payload ? parseXhsNote(state.payload, noteId) : null;
        if(expectedAccount){
          if(note?.collected!==false)return {note:null};
          let accountId;
          try{
            accountId=await currentAccount(page,{stayOnPage:true});
          }catch(error){
            if(!/尚未确认登录状态|未读到当前账号标识|页面加载超时/.test(error.message))throw error;
            return {note:null};
          }
          if(accountId!==expectedAccount)throw Error('小红书账号已切换，已停止核对收藏');
          return {note,accountId};
        }
        if(videoRequests.length){
          // The current website plays a blob-backed video; the real MP4 request is
          // authoritative even when its reactive store no longer exposes media.stream.
          const current=await evaluate(page,`(() => {
            const id=${JSON.stringify(noteId)},title=document.querySelector('#detail-title');
            const video=[...document.querySelectorAll('video')].find(node=>node.getClientRects().length);
            if(!title||!video||!location.pathname.includes(id))return null;
            return JSON.stringify({noteId:id,title:title.textContent.trim(),desc:document.querySelector('#detail-desc')?.textContent?.trim()||'',author:'',authorId:'',tags:[],images:[]});
          })()`,'playing-note');
          if(current?.noteId===noteId){
            note=note||current;
            const urls=[...new Set([note.videoUrl,...(note.videoAlternates||[]),...videoRequests].filter(Boolean))];
            note={...note,videoUrl:urls[0],videoAlternates:urls.slice(1)};
          }
        }
        if (!note || (!note.images.length && !note.videoUrl)) {
          const raw = await evaluate(page, `(${readCards.toString()})(1)`, 'dom');
          const fallback = Array.isArray(raw) ? parseXhsDomCards(raw) : [];
          if (fallback.length) {
            return { notes: fallback, note: null, source: 'dom', payload: null };
          }
        }
        return { notes: [], note, source: note ? 'state' : 'none', payload: state?.payload || null };
      }

      if(kind==='collect'&&!payloads.length&&!state?.ok)state=await evaluate(page, `(${readState.toString()})("collect","")`, 'collect-state-fallback');
      const fromState = Array.isArray(state?.payload?.feed?.feeds) && state.payload.feed.feeds.length
        ? parseXhsFeed(state.payload).feeds
        : [];
      const fromProfile = Array.isArray(state?.payload?.user?.notes) && state.payload.user.notes.length
        ? parseXhsUser(state.payload).notes
        : [];
      const profile = state?.payload?.user ? parseXhsUser(state.payload) : null;
      const fromApi = [...(previous?.notes||[]),...payloads.flatMap((payload) => parseXhsApiItems(payload))];
      const fromDom = async () => {
        const raw = await evaluate(page, `(${readCards.toString()})(${cardLimit},${['collect','likes','history'].includes(kind)})`, 'dom');
        return Array.isArray(raw) ? parseXhsDomCards(raw) : [];
      };
      // 收藏状态已经由 readState 严格限定为 user.notes[1]，接口存在时仍优先保留接口顺序。
      let notes = ['home','collect'].includes(kind)&&fromApi.length?fromApi:fromProfile.length ? fromProfile : fromState;
      let source = ['home','collect'].includes(kind)&&fromApi.length?'api':fromProfile.length ? 'state' : (fromState.length ? 'state' : 'none');
      if (!notes.length && fromApi.length) { notes = fromApi; source = 'api'; }
      if (!notes.length&&kind!=='collect') {
        notes = await fromDom();
        if (notes.length) source = 'dom';
      }
      if(!notes.length&&['collect','likes','history'].includes(kind)){
        if(kind==='collect'){
          const diagnostic=await evaluate(page,`(() => {const unwrap=v=>v&&typeof v==='object'&&('_value' in v||'_rawValue' in v)?unwrap(v._value??v._rawValue):v;const user=unwrap(window.__INITIAL_STATE__?.user)||{};const notes=unwrap(user.notes);return JSON.stringify({userKeys:Object.keys(user),activeTab:unwrap(user.activeTab),sampleKeys:Array.isArray(notes?.[1])?Object.keys(unwrap(notes[1][0])||{}):[],sampleCardKeys:Object.keys(unwrap(notes?.[1]?.[0]?.noteCard)||{}),buckets:Array.isArray(notes)?notes.map(n=>Array.isArray(unwrap(n))?unwrap(n).length:typeof n):null,tabs:[...document.querySelectorAll('.reds-tab-item,[role="tab"],.tab-item')].filter(n=>n.getClientRects().length).map(n=>({text:n.textContent.trim().slice(0,20),active:n.classList.contains('active')||n.getAttribute('aria-selected')==='true'}))});})()`,'collect-diagnostic');
          const details={responses:listDiagnostics,observed:[...responsePaths],bodyErrors,lastBodyError:buffered?.lastBodyError,state:diagnostic};
          console.warn('[xhs-collect-read]',JSON.stringify(details));
          throw Object.assign(Error('已打开小红书个人列表，但未读到收藏笔记；已保留本地数据，请查看读取诊断'),{details});
        }
        throw Error('已打开小红书个人列表，但未读到笔记；请确认网页对应标签有内容，或页面结构是否发生变化');
      }
      // token / 作者 id 富化：状态那份不一定带（token 只在接口那份里），按笔记 id 补上。
      if (notes.length && fromApi.length) {
        const extra = new Map(fromApi.map((item) => [item.noteId, item]));
        notes = notes.map((item) => {
          const hit = extra.get(item.noteId);
          if (!hit) return item;
          return { ...item, xsecToken: item.xsecToken || hit.xsecToken, authorId: item.authorId || hit.authorId };
        });
      }
      // 首屏不够就模拟滚动补：小红书瀑布流首屏只渲染约 31 条，不滚就拿不到「加载更多」。
      // 前端 limit 递增续页时 cardLimit 跟着涨，这里滚到够数或真到底，服务端才能返回足额卡片、
      // truncated 才判得出「还有更多」。collect 的收藏流 / home 推荐 / 搜索都吃这一档。
      let paging={hasMore:kind!=='note'?notes.length>cardLimit||initialApi.hasMore!==false:null,warning:''};
      if (kind !== 'note' && notes.length && notes.length < cardLimit) {
        paging = await gatherMore(page, { kind, noteId, cardLimit, initial: notes,
          check,...(kind!=='note'?{readApi,initialApi:fromApi,hasMore:initialApi.hasMore}:{}) });
        notes=paging.notes;
      }
      if(kind==='likes'&&notes.length&&notes.every(note=>note.likedAt>0))notes.sort((a,b)=>b.likedAt-a.likedAt);
      // 收藏接口本身按收藏时间倒序；只有明确的收藏时间能覆盖其顺序，不能使用发布时间。
      if(kind==='collect'&&notes.length&&notes.every(note=>note.collectedAt>0))notes.sort((a,b)=>b.collectedAt-a.collectedAt);
      if(kind==='collect'){
        const all=paging.allNotes||notes;
        const complete=(paging.sourceHasMore??initialApi.hasMore)===false;
        const count=Number.isInteger(apiTotal)&&apiTotal>=all.length?apiTotal:complete?all.length:null;
        if(count!==null)collectionCount={userId:personalUserId,count,at:Date.now()};
        if(complete&&apiTotal!==null&&all.length<apiTotal)paging.warning=`平台显示 ${apiTotal} 条收藏，当前可解析 ${all.length} 条，尚未确认完整；已保存本地内容`;
        if(buffered?.overflow){paging.hasMore=true;paging.warning='收藏分页响应超过临时缓冲上限，已保留本地数据，请重新完整校对';}
      }
      if(['collect','likes','history','home','profile','list'].includes(kind))personalPages.set(page,{kind,url,userId:personalUserId,notes:paging.allNotes||notes,hasMore:paging.sourceHasMore??initialApi.hasMore});
      return { notes, note: null, source, payload: state?.payload || null, profile,hasMore:paging.hasMore,warning:paging.warning,...(kind==='collect'?{total:knownCollectionCount(personalUserId),accountId:personalUserId,readDiagnostics:listDiagnostics}:{}) };
    } finally {
      off();
      if(httpsOnly)await page.send('Network.setBlockedURLs',{urls:[]}).catch(()=>{});
    }
  },{background,sessionKey:kind==='collect'?'xhs-collect':kind==='likes'?'xhs-likes':kind==='history'?'xhs-history':kind==='home'?'xhs-home':['profile','list'].includes(kind)?'xhs-list':''});
}

export function xhsMe() {
  // Keep the verified page between batches instead of opening and navigating a
  // fresh tab for every identity check. Identity itself is still checked each time.
  return watchPage(currentAccount, {timeout:20000,sessionKey:'xhs-account'});
}

/** Local read diagnostics: inspect the website's current client, never invent an endpoint. */
export function xhsReadCapabilities({pageSize=0}={}){
 if(![0,30,50].includes(pageSize))throw Error('只支持只读检查或30/50条分页验证');
 return watchPage(async page=>{
  const accountId=await currentAccount(page);
  const result=await page.send('Runtime.evaluate',{expression:`(async () => {
   let req;window.webpackChunkxhs_pc_web.push([[Date.now()],{},r=>{req=r;}]);
   const matches=[];
   for(const [id,module]of Object.entries(req.m)){
    const source=String(module),at=source.indexOf('/note/collect/page');if(at<0)continue;
    const functions=[];for(const [name,value]of Object.entries(req(id)||{}))if(typeof value==='function'&&String(value).includes('/note/collect/page'))functions.push({name,source:String(value).slice(0,1800)});
    matches.push({functions,excerpt:source.slice(Math.max(0,at-700),at+700)});if(matches.length>=3)break;
   }
   const names=matches.flatMap(m=>m.functions.map(f=>f.name)),callers=[];
   for(const module of Object.values(req.m)){const source=String(module);for(const name of names){const at=source.indexOf('.'+name+ ')');const other=source.indexOf('.'+name+'(');const index=at>=0?at:other;if(index>=0){callers.push(source.slice(Math.max(0,index-700),index+700));break;}}if(callers.length>=6)break;}
   let probe=null;
   if(${pageSize}){
    const module=Object.entries(req.m).find(([,value])=>String(value).includes('/note/collect/page'));
    const fn=module&&Object.values(req(module[0])).find(value=>typeof value==='function'&&String(value).includes('/note/collect/page'));
    if(!fn)throw Error('网页收藏分页函数未找到');
    const start=Date.now(),raw=await fn({params:{cursor:'',num:${pageSize},userId:${JSON.stringify(accountId)}}}),data=raw?.data||raw;
    const rows=data?.notes||data?.items;if(!Array.isArray(rows))throw Error('分页未返回笔记数组');
    probe={requested:${pageSize},received:rows.length,ms:Date.now()-start,hasMore:data.hasMore??data.has_more,ids:rows.map(n=>n.noteCard?.noteId||n.note_card?.note_id||n.noteId||n.note_id||n.id),cursor:data.cursor||data.next_cursor||'',keys:Object.keys(data)};
   }
   return JSON.stringify({matches,callers,probe});
  })()`,returnByValue:true,awaitPromise:true},20000);
  if(result?.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text||'网页只读诊断失败');
  return {accountId,...JSON.parse(result?.result?.value||'{}')};
 },{sessionKey:'xhs-account'});
}

/** Read every page emitted by the real following dialog; no signed endpoint is fabricated. */
export function xhsFollowings({limit=25,refresh=false,expectedAccount=''}={}) {
  return watchPage(async page=>{
    const directProfile=(refresh||!personalPages.has(page))&&/^[a-f\d]{16,32}$/i.test(expectedAccount);
    if(directProfile)await page.goto(`https://www.xiaohongshu.com/user/profile/${expectedAccount}`,{timeout:15000,loadTimeout:2000,waitForQuiet:0});
    const userId=await currentAccount(page),hits=[];
    if(expectedAccount&&userId!==expectedAccount)throw Error('小红书账号已切换，已停止读取原账号关注');
    const cached=personalPages.get(page);
    const previous=!refresh&&cached?.kind==='following'&&cached.userId===userId?cached:null;
    const users=previous?.users||[],seen=new Set(users.map(user=>user.id));
    const off=page.on('Network.responseReceived',event=>{
      if(/\/api\/sns\/web\/.*(?:follow|relation)/i.test(event?.response?.url||''))hits.push(event.requestId);
    });
    try{
      if(!previous){
      if(!directProfile)await page.goto(`https://www.xiaohongshu.com/user/profile/${userId}`,{timeout:15000,loadTimeout:2000,waitForQuiet:0});
      let opened=false;
      const deadline=Date.now()+6000;
      while(Date.now()<deadline&&!opened){
        opened=await evaluate(page,`(() => {
          const nodes=[...document.querySelectorAll('span,div,a')].filter(n=>n.getClientRects().length&&/^\\d[\\d.万+]*\\s*关注$/.test(n.textContent.trim()));
          const node=nodes.sort((a,b)=>a.textContent.length-b.textContent.length)[0];
          if(!node)return false;node.click();return true;
        })()`,'follow-open');
        if(!opened)await sleep(200);
      }
      if(!opened)throw Error('没有找到当前账号的关注列表入口');
      }
      const target=Math.min(6001,Math.max(1,Number(limit)||25));
      let hasMore=previous?.hasMore??null,stagnant=0,lastCount=-1;
      const until=Date.now()+6000;
      let round=0;
      while(round<Math.ceil(target/10)+5&&users.length<target&&stagnant<5){
        for(const id of hits.splice(0)){
          const data=await readBody(page,id);
          for(const user of followingUsers(data))if(!seen.has(user.id)){seen.add(user.id);users.push(user);}
          const more=xhsHasMore(data);if(more!==null)hasMore=more;
        }
        if(hasMore===false||users.length>=target)break;
        if(!users.length){if(Date.now()>=until)break;await sleep(200);continue;}
        stagnant=users.length===lastCount?stagnant+1:0;lastCount=users.length;
        await evaluate(page,`(${scrollBottom.toString()})()`,'following-scroll');
        await sleep(1500);
        round++;
      }
      if(!users.length)throw Error('关注列表已打开，但未读到用户数据；请确认关注列表正常显示');
      const pending=users.length>=target||hasMore!==false;
      personalPages.set(page,{kind:'following',userId,users,hasMore});
      return {users:users.slice(0,target),hasMore:pending,
        warning:pending&&users.length<target?'小红书暂未返回后续关注用户，可点击重试继续加载。':''};
    }finally{off();}
  },{sessionKey:'xhs-following'});
}

export function followingUsers(payload) {
  const data=payload?.data||payload||{};
  const list=data.users||data.user_list||data.followings||data.items||[];
  if(!Array.isArray(list))return [];
  return list.map(raw=>{
    const user=raw.user_info||raw.userInfo||raw.user||raw;
    return {id:String(user.user_id||user.userId||user.id||''),name:String(user.nickname||user.nick_name||user.nickName||''),avatar:String(user.image||user.avatar||user.avatar_url||''),token:String(user.xsec_token||user.xsecToken||raw.xsec_token||'')};
  }).filter(user=>/^[a-f0-9]{16,32}$/i.test(user.id)&&user.name);
}

/** 当前账号的专辑。短时间重复打开收藏页直接用上次结果。 */
export function xhsBoards() {
  if (boardCache.boards && Date.now() - boardCache.at < 45000) return Promise.resolve({...boardCache,collectionCount:knownCollectionCount(boardCache.userId)});
  return watchPage(async (page) => {
    const accountId=await currentAccount(page);
    const result = await page.send('Runtime.evaluate', {
      expression: `(async () => {
        try {
          const unwrap = (v) => v && typeof v === 'object' && ('_value' in v || '_rawValue' in v) ? unwrap(v._value ?? v._rawValue) : v;
          const info = unwrap(unwrap(window.__INITIAL_STATE__?.user)?.userInfo) || {};
          const userId = ${JSON.stringify(accountId)};
          if (!userId) return JSON.stringify({ error: '没有读到当前登录的小红书账号。先点「登录」。' });
          const chunk = window.webpackChunkxhs_pc_web;
          let req;
          chunk.push([[Date.now()], {}, (r) => { req = r; }]);
          const id = Object.keys(req.m).find((key) => String(req.m[key]).includes('web查询用户的专辑'));
          if(!id)return JSON.stringify({error:'当前小红书网页版专辑接口已变化，暂时无法读取专辑'});
          const exp = req(id);
          const fn = Object.entries(exp).find(([, item]) => typeof item === 'function' && String(item).includes('web查询用户的专辑'));
          if(!fn)return JSON.stringify({error:'当前小红书网页版专辑接口已变化，暂时无法读取专辑'});
          const data = await fn[1]({ params: { userId, page: 1, num: 30 } });
          return JSON.stringify({ userId, data });
        } catch (error) {
          return JSON.stringify({ error: String(error && (error.msg || error.message) || error).slice(0, 180) });
        }
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, 15000);
    const parsed = JSON.parse(result?.result?.value || '{"error":"小红书没有返回结果"}');
    if (parsed.error) throw new Error(parsed.error);
    cachedUserId = parsed.userId;
    const boards = (parsed.data?.boards || []).map((board) => ({
      id: board.id,
      name: board.name || '',
      total: board.total || 0,
      images: board.images || [],
    }));
    const more=parsed.data?.has_more??parsed.data?.hasMore,total=parsed.data?.total_count??parsed.data?.total;
    boardCache = { at: Date.now(), userId: parsed.userId, boards,complete:more===false||more===0||Number.isInteger(total)&&total>=0&&total===boards.length };
    return {...boardCache,collectionCount:knownCollectionCount(parsed.userId)};
  }, { timeout: 25000 });
}

export function forgetXhsBoards() {
  boardCache = { at: 0, userId: '', boards: null };
}

/** 账号级收藏，与放入/移出某个专辑分开；一次调用，不猜参数重试写操作。 */
export async function xhsSetNoteCollection({noteId,collected}={}){
 if(!/^[a-f0-9]{16,32}$/i.test(String(noteId||''))||typeof collected!=='boolean')throw Error('缺少有效笔记或收藏状态');
 const result=await watchPage(async page=>{
  await currentAccount(page);
  const response=await page.send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
   try{
    let req;window.webpackChunkxhs_pc_web.push([[Date.now()],{},r=>{req=r;}]);
    const collected=${collected},noteId=${JSON.stringify(String(noteId))};
    const path=collected?'/note/collect':'/note/uncollect';
    const names=collected?['web笔记收藏','web收藏笔记']:['web笔记取消收藏','web取消笔记收藏','web取消收藏'];
    const matches=fn=>typeof fn==='function'&&(String(fn).includes(path)||names.some(name=>String(fn).includes(name)));
    let write;
    for(const key of Object.keys(req.m)){
     const source=String(req.m[key]);
     if(!source.includes(path)&&!names.some(name=>source.includes(name)))continue;
     const exports=req(key);
     write=Object.values(exports).find(fn=>typeof fn==='function'&&String(fn).includes(path))||Object.values(exports).find(matches);
     if(write)break;
    }
    if(!write)return JSON.stringify({error:'当前小红书网页版没有可用的'+(collected?'收藏':'取消收藏')+'接口，请在网页登录后重试'});
    // 与网页按钮保持相同参数；关闭data提取，才能校验站方原始成功回执。
    const result=await write(collected?{noteId}:{noteIds:noteId},{extractData:false});
    if(!result||result.success===false||(typeof result.code==='number'&&result.code!==0)||!(result.success===true||result.code===0))return JSON.stringify({error:'小红书'+(collected?'收藏':'取消收藏')+'失败：'+String(result?.msg||result?.message||'网站未返回明确成功回执')});
    return JSON.stringify({ok:true,noteId,collected});
   }catch(error){return JSON.stringify({error:'小红书'+(${collected}?'收藏':'取消收藏')+'失败：'+String(error?.msg||error?.message||error)});}
  })()`},25000);
  const result=JSON.parse(response?.result?.value||'{}');
  if(result.ok!==true)throw Error(result.error||'小红书未确认操作成功');
  return result;
 },{timeout:40000,sessionKey:'xhs-note-actions'});
 forgetXhsBoards();collectionCount={userId:'',count:null,at:0};personalPages=new WeakMap();
 return result;
}

/** 一次打开页面，把多篇笔记放进同一个专辑。 */
export function xhsAddNotes(boardId, noteIds) {
  const ids = [...new Set((noteIds || []).map(id => String(id || '')).filter(Boolean))].slice(0, 50);
  if (!boardId || !ids.length) throw new Error('缺少笔记或专辑');
  return watchPage(async (page) => {
    await pageReady(page);
    const result = await page.send('Runtime.evaluate', {
      expression: `(async () => {
        try {
          const chunk = window.webpackChunkxhs_pc_web;
          let req;
          chunk.push([[Date.now()], {}, (r) => { req = r; }]);
          const id = Object.keys(req.m).find((key) => String(req.m[key]).includes('web专辑间移动笔记'));
          if(!id)return JSON.stringify({error:'小红书归入专辑接口不可用，未执行整理'});
          const exp = req(id);
          const fn = Object.entries(exp).find(([, item]) => typeof item === 'function' && String(item).includes('web专辑间移动笔记'));
          const readModule=Object.keys(req.m).find(key=>String(req.m[key]).includes('web专辑笔记列表'));
          const read=readModule&&Object.values(req(readModule)).find(item=>typeof item==='function'&&String(item).includes('web专辑笔记列表'));
          if(!fn||!read)return JSON.stringify({error:'小红书专辑写入或核验接口不可用，未执行整理'});
          const failed = [];
          const written=[];
          for (const noteId of ${JSON.stringify(ids)}) {
            try {
             if(written.length||failed.length)await new Promise(resolve=>setTimeout(resolve,1500));
             const receipt=await fn[1]({targetBoardId:${JSON.stringify(String(boardId))},notesId:noteId},{extractData:false});
             if(!receipt||receipt.success===false||(typeof receipt.code==='number'&&receipt.code!==0)||!(receipt.success===true||receipt.code===0))throw Error('['+(receipt?.code||'unknown')+'] '+(receipt?.msg||'网站未确认写入'));
             written.push(noteId);
            }
            catch (error) { const message=String(error&&(error.msg||error.message)||error).slice(0,180);failed.push(message);if(/登录|验证码|人机|权限|频繁|频率|账号.*异常|captcha|forbidden|unauthorized|429|401|403|300011/i.test(message))break; }
          }
          const verified=new Set();let checked=0;const verifyUntil=Date.now()+20000;
          if(written.length)for(let attempt=0;attempt<2&&verified.size<written.length;attempt++)try{
           if(attempt)await new Promise(resolve=>setTimeout(resolve,800));
           let cursor='';const cursors=new Set();
           for(let page=1;page<=20;page++){
            if(Date.now()>=verifyUntil)break;
            if(failed.some(message=>/登录|验证码|人机|权限|频繁|频率|账号.*异常|captcha|forbidden|unauthorized|429|401|403|300011/i.test(message)))break;
            await new Promise(resolve=>setTimeout(resolve,1500));
            const response=await read({params:{boardId:${JSON.stringify(String(boardId))},num:30,cursor},extractData:false});
            if(!response||response.success===false||(typeof response.code==='number'&&response.code!==0))throw Error(response?.msg||'读取专辑失败');
            const data=response.data||response,notes=data.notes||data.items||[];
            checked+=notes.length;
            for(const raw of notes){const note=raw.noteCard||raw.note_card||raw.note||raw;const id=String(note.note_id||note.noteId||note.id||raw.note_id||raw.noteId||raw.id||'');if(written.includes(id))verified.add(id);}
            if(verified.size===written.length||!(data.has_more??data.hasMore))break;
            const next=data.cursor||data.next_cursor||data.nextCursor;if(!next||next===cursor||cursors.has(next))break;cursors.add(next);cursor=next;
           }
          }catch(error){failed.push('专辑核验失败：'+String(error?.message||error));break;}
          for(const id of written)if(!verified.has(id))failed.push('移动请求已提交，但目标专辑尚未确认包含笔记 '+id+'（核验 '+checked+' 条）。请先查看目标专辑，避免重复移动。');
          return JSON.stringify({ok:verified.size,verifiedIds:[...verified],failed});
        } catch (error) {
          return JSON.stringify({ error: String(error && error.message || error).slice(0, 180) });
        }
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, 60000);
    const parsed = JSON.parse(result?.result?.value || '{"error":"小红书没有返回结果"}');
    if (parsed.error) throw new Error(parsed.error);
    forgetXhsBoards();
    return parsed;
  }, { timeout: 70000,sessionKey:'xhs-album-actions' });
}

/** 用页面自己的签名客户端做收藏专辑操作。导出名字每次构建都会变，所以按接口说明文字查找。 */
export function xhsSigned(summary, arg, {fullResponse=false,verifyAccount=false}={}) {
  return watchPage(async (page) => {
    const accountId=verifyAccount?await currentAccount(page):'';
    if(!verifyAccount)await pageReady(page);
    const result = await page.send('Runtime.evaluate', {
      expression: `(async () => {
        try {
          const chunk = window.webpackChunkxhs_pc_web;
          if (!chunk) return JSON.stringify({ error: '小红书页面还没准备好' });
          let req;
          chunk.push([[Date.now()], {}, (r) => { req = r; }]);
          const id = Object.keys(req.m).find((key) => String(req.m[key]).includes(${JSON.stringify(summary)}));
          if (!id) return JSON.stringify({ error: '没有找到小红书专辑接口' });
          const exp = req(id);
          const fn = Object.entries(exp).find(([, item]) => typeof item === 'function' && String(item).includes(${JSON.stringify(summary)}));
          if (!fn) return JSON.stringify({ error: '没有找到小红书专辑接口' });
          const data = await fn[1](${JSON.stringify(arg)}${fullResponse?',{extractData:false}':''});
          if(${fullResponse}&&(!data||data.success===false||(typeof data.code==='number'&&data.code!==0)||!(data.success===true||data.code===0)))return JSON.stringify({error:String(data?.msg||data?.message||'小红书未确认专辑操作成功')});
          return JSON.stringify({ data });
        } catch (error) {
          const code=error?.code||error?.status||error?.response?.status;
          return JSON.stringify({ error: (code?'['+code+'] ':'')+String(error && (error.msg || error.message) || error).slice(0, 180) });
        }
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, 25000);
    const parsed = JSON.parse(result?.result?.value || '{"error":"小红书没有返回结果"}');
    if (parsed.error) throw new Error(parsed.error);
    return verifyAccount?{data:parsed.data,accountId}:parsed.data;
  }, { timeout: 40000,sessionKey:verifyAccount?'xhs-account':'xhs-album-actions' });
}

export async function xhsAlbumWrite({action,name,boardId}={}){
 if(!['create','remove'].includes(action))throw Error('不支持的专辑操作');
 if(action==='remove'&&(!boardId||boardId==='all'))throw Error('缺少有效专辑，全部收藏不能删除');
 if(action==='create'&&!String(name||'').trim())throw Error('先写专辑名称');
 const data=await xhsSigned(action==='create'?'web创建专辑':'web删除专辑',action==='create'
  ?{name:String(name).trim().slice(0,20),desc:'',privacy:0}
  :{params:{boardId:String(boardId)},extractData:false},{fullResponse:true});
 forgetXhsBoards();
 const board=data?.data?.board||data?.data;
 return {ok:true,...(action==='create'&&board?.id?{board:{id:String(board.id),title:board.name||name,url:'https://www.xiaohongshu.com/board/'+board.id,count:0,thumb:''}}:{})};
}

// ── 收藏夹写操作：接口说明文字候选表 ───────────────────────────────────────────
// 小红书的签名接口按「接口说明文字」在 webpack 里查（见 xhsSigned）。不同 web 版本说明文字
// 会变，所以每种操作列多个候选；探测时找出页面里真实存在的那个，只有探测到的操作才开放按钮，
// 绝不凭空捏造接口。调用时再用探测到的真实文字 + 参数候选逐个尝试。
const WRITE_SIGNATURES = {
  create: ['web创建专辑'],
  add: ['web笔记收藏'],
  rename: ['web编辑专辑', 'web修改专辑', 'web更新专辑', 'web专辑改名', 'web编辑收藏夹'],
  remove: ['web删除专辑', 'web移除专辑', 'web解散专辑', 'web删除收藏夹'],
  removeItem: ['web取消收藏', 'web取消笔记收藏', 'web移除笔记', 'web从专辑移除', 'web取消笔记收藏到专辑'],
};
// 各操作的参数候选（按小红书常见 convention 排序，探测调用时逐个试到不报错为止）。
const WRITE_ARGS = {
  rename: [
    (a) => ({ boardId: a.boardId, name: a.name }),
    (a) => ({ board_id: a.boardId, name: a.name }),
    (a) => ({ id: a.boardId, title: a.name }),
  ],
  remove: [
    (a) => ({ boardId: a.boardId }),
    (a) => ({ board_id: a.boardId }),
    (a) => ({ id: a.boardId }),
  ],
  removeItem: [
    (a) => ({ noteId: a.noteId, boardId: a.boardId }),
    (a) => ({ note_id: a.noteId, board_id: a.boardId }),
    (a) => ({ noteId: a.noteId }),
  ],
};

/**
 * 运行时探测页面里真实存在的收藏夹写接口，返回可用 action 列表。
 * 只在页面内枚举 webpack 模块说明文字，不发写请求、无副作用。
 */
export function xhsProbeWriteOps() {
  return watchPage(async (page) => {
    await pageReady(page);
    const result = await page.send('Runtime.evaluate', {
      expression: `(async () => {
        try {
          const chunk = window.webpackChunkxhs_pc_web;
          if (!chunk) return JSON.stringify({ error: '页面还没准备好' });
          let req;
          chunk.push([[Date.now()], {}, (r) => { req = r; }]);
          const signatures = [];
          for (const key of Object.keys(req.m)) {
            const src = String(req.m[key]);
            const hits = src.match(/web[\\u4e00-\\u9fa5A-Za-z]{1,16}/g) || [];
            for (const h of hits) if (!signatures.includes(h)) signatures.push(h);
          }
          return JSON.stringify({ signatures });
        } catch (error) {
          return JSON.stringify({ error: String(error && error.message || error).slice(0, 180) });
        }
      })()`,
      returnByValue: true,
    }, 20000);
    const parsed = JSON.parse(result?.result?.value || '{"error":"小红书没有返回结果"}');
    if (parsed.error) throw new Error(parsed.error);
    const found = new Set(parsed.signatures || []);
    const ops = [];
    for (const [action, candidates] of Object.entries(WRITE_SIGNATURES)) {
      const hit = candidates.find((s) => found.has(s));
      if (hit) ops.push({ action, signature: hit });
    }
    return ops;
  }, { timeout: 30000 });
}

/**
 * 执行一次收藏夹写操作。summary 由探测阶段确定（真实存在的接口说明文字），
 * arg 从候选里逐个尝试直到接口不报错。create/add 用已验证的固定签名。
 */
export async function xhsCollectionWrite({ action, signature, boardId, name, noteId } = {}) {
  const argCandidates = WRITE_ARGS[action]
    ? WRITE_ARGS[action]({ boardId, name, noteId })
    : [{}];
  const summary = signature || WRITE_SIGNATURES[action]?.[0];
  if (!summary) throw new Error('没有找到小红书对应的接口');
  let lastError = '';
  for (const arg of argCandidates) {
    try {
      const data = await xhsSigned(summary, arg);
      const err = data?.error || data?.msg || (typeof data?.success === 'boolean' && !data.success ? '接口返回失败' : '');
      if (err) { lastError = String(err).slice(0, 120); continue; }
      forgetXhsBoards();
      return { ok: true, data };
    } catch (error) {
      lastError = String(error?.message || error).slice(0, 120);
    }
  }
  throw new Error(lastError || '操作失败，小红书接口参数可能已变化');
}
