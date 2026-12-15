import {listPager} from './platform-driver.mjs';
import {SHORT_VIDEO_RESOLVERS} from './short-videos.mjs';
import {MUSIC_RESOLVERS} from './music-sites.mjs';
// 图站抓取注册表（Picture Sites）。
//
// 与 image-sources.mjs 平行：image-sources 处理「1 个 3D 资产 → 它的图」，本注册表处理
// 「1 个图站 URL（画师主页 / 画板 / 单作品）→ 整站多作品多图」。两者返回同一形状
// `{items:[{url,title,width,height}], title, author, cover, source, rendition}`，下游的
// runImageJob / 下载队列 / 本地库预览完全复用，互不感知平台差异。
//
// 接入方式：collectImageAssets(platform,...) 已在此 dispatch——图站 platform id 命中本表就走这里，
// 否则回落 image-sources。downloadImage 经 image-store 的 IMAGE_CLIENTS 出域白名单放行图站 CDN。
import {readPublic} from './public-http.mjs';
import {resolvePinterest} from './pinterest-proxy.mjs';
import {THREEJS_CATEGORIES,THREEJS_GAME_CATEGORIES} from '../src/library/platforms.js';
import {extractReferences} from '../src/library/description-links.js';
import {renderDom, headlessAvailable} from './headless-dom.mjs';
import {renderHtml, capturePage, syncCookies, releaseProfile, harvestCookies} from './browser-session.mjs';
// 挑战 cookie 保活：站酷这类站的 cookie 一过期，纯 HTTP 就掉回挑战页，只能退回 15~20s 渲染。
// 解析这边只负责「报告用过 / 刚拿到过」，续期由 cookie-warmer 在后台做。
import {noteUse, noteHarvest} from './cookie-warmer.mjs';
import {browserProfileDir, cookieHeaderFor, hasCookiesFor} from './cookie-jar.mjs';
import {tagList} from './tag-list.mjs';
import {extractXhsState, parseXhsUrl, parseXhsNote, parseXhsUser, parseXhsFeed, detectXhsBlock, isXhsGuest} from './xhs-state.mjs';
import {xhsBrowserCapture, xhsSigned, xhsBoards, forgetXhsBoards, xhsAddNotes, xhsProbeWriteOps, xhsCollectionWrite, xhsFollowings,xhsAlbumWrite} from './xhs-browser.mjs';
import {registerCollectionPlatform, withCollectionCaps, collectionCommand} from './platform-collections.mjs';

/** Pixiv 游客态 AJAX 需要的伪装头；缺 Referer 会被站点以 403 打回。 */
const PIXIV_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Referer: 'https://www.pixiv.net/',
  Accept: 'application/json',
};

async function pixivJson(url, open, signal) {
  const r = await readPublic(url, { headers: PIXIV_HEADERS, signal, maxBytes: 8 * 1024 * 1024 });
  try {
    return JSON.parse(r.body.toString('utf8'));
  } catch {
    throw new Error('Pixiv 返回的不是有效 JSON（可能需登录或站点拒绝访问）');
  }
}

const parsePixivUrl = (url) => {
  const clean = String(url || '').trim();
  const illust = clean.match(/\/artworks\/(\d+)/i);
  if (illust) return { type: 'illust', id: illust[1] };
  const user = clean.match(/\/users\/(\d+)/i);
  if (user) return { type: 'user', id: user[1] };
  return { type: 'unknown', id: '' };
};

async function resolvePixiv({ url }, { open, signal, maxItems = Infinity } = {}) {
  const { type, id } = parsePixivUrl(url);
  if (type === 'unknown' || !id) {
    throw new Error('无法识别的 Pixiv 链接，需包含 /users/用户ID 或 /artworks/作品ID');
  }

  const items = [];
  let title = 'Pixiv';
  let author = 'Pixiv Artist';

  if (type === 'illust') {
    const json = await pixivJson(`https://www.pixiv.net/ajax/illust/${id}`, open, signal);
    if (json.error || !json.body) throw new Error(json.message || '获取 Pixiv 作品详情失败');
    const b = json.body;
    title = b.title || title;
    author = b.userName || author;

    let pages = [];
    try {
      const pj = await pixivJson(`https://www.pixiv.net/ajax/illust/${id}/pages`, open, signal);
      if (!pj.error && Array.isArray(pj.body)) pages = pj.body;
    } catch { /* 单页作品没有 pages 接口，忽略 */ }
    if (!pages.length && b.urls) {
      pages = [{ urls: { original: b.urls.original, regular: b.urls.regular }, width: b.width || 1920, height: b.height || 1080 }];
    }

    pages.forEach((p, i) => {
      const original = p.urls?.original;
      if (!original) return;
      const w = p.width || 1920;
      const h = p.height || 1080;
      // urls.regular 就是 pixiv 的 1200px 变体，正好当缩略图（图片墙只加载它）。
      items.push({
        url: original,
        thumb: p.urls?.regular || '',
        title: pages.length > 1 ? `${title} (p${i + 1})` : title,
        width: w, height: h,
        // pixiv 的作者主页能被本 resolver 直接解析（/users/{id} 会拉全量作品），所以给 authorUrl。
        author,
        authorUrl: b.userId ? `https://www.pixiv.net/users/${b.userId}` : '',
        pageUrl: `https://www.pixiv.net/artworks/${id}`,
        // 作品详情里的标签是 `tags.tags:[{tag,translation}]`，同一件作品的每一页共用一个标签组。
        tags: tagList(b.tags?.tags),
      });
    });
    return { items, skipped: [], title, author, cover: items[0]?.url || null, source: String(url), rendition: 'original' };
  }

  // type === 'user'：拉取公开作品库全量，逐张拼原图直链
  const json = await pixivJson(`https://www.pixiv.net/ajax/user/${id}/profile/all`, open, signal);
  if (json.error || !json.body) throw new Error(json.message || '获取 Pixiv 用户作品列表失败');
  const ids = [...Object.keys(json.body.illusts || {}), ...Object.keys(json.body.manga || {})];
  if (!ids.length) throw new Error('该 Pixiv 用户未发布任何公开作品');

  const BATCH = 48;
  for (let i = 0; i < ids.length && items.length < maxItems; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const q = chunk.map((w) => `ids[]=${w}`).join('&');
    const bj = await pixivJson(
      `https://www.pixiv.net/ajax/user/${id}/profile/illusts?${q}&work_category=illustManga&is_first_page=1`,
      open,
      signal
    );
    const works = bj.body?.works || {};
    for (const wid of chunk) {
      const w = works[wid];
      if (!w || !w.url) continue;
      const base = (w.url.match(/img\/\d{4}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d+/) || [])[0];
      if (!base) continue;
      const pc = w.pageCount || 1;
      title = w.title || title;
      author = w.userName || author;
      const w_ = w.width || 1920;
      const h_ = w.height || 1080;
      for (let p = 0; p < pc; p++) {
        const original = `https://i.pximg.net/img-original/${base}_p${p}.png`;
        // 缩略图变体：pixiv 的 master1200（长边 1200，约 200–400KB）；原图常常 2–8MB。
        // 图片墙只加载它，点开大图与下载仍用 original。
        const thumb = `https://i.pximg.net/img-master/${base}_p${p}_master1200.jpg`;
        items.push({
          url: original,
          thumb,
          title: pc > 1 ? `${w.title || title} (P${p + 1})` : (w.title || title),
          width: w_, height: h_,
          // 画师主页逐张给：一个用户的收藏里可能混着很多画师，按作品各自归属才不会张冠李戴。
          author: String(w.userName || '').trim(),
          authorUrl: w.userId ? `https://www.pixiv.net/users/${w.userId}` : '',
          pageUrl: wid ? `https://www.pixiv.net/artworks/${wid}` : '',
          // 画师主页的 illusts 接口每件作品都带 `tags:["…"]`，和单作品详情里的形状不同，
          // 归一交给 tagList，这里只递原始值。
          tags: tagList(w.tags),
        });
      }
    }
  }
  return { items, skipped: [], title, author, cover: items[0]?.url || null, source: String(url), rendition: 'original' };
}

// ---------- 共享 helper ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
/** 带伪装头的 JSON 读取；artstation:true 让 ArtStation 域名在 403 时降级 curl-impersonate。 */
async function fetchJson(url, { headers = {}, artstation = false, signal, maxBytes = 8 * 1024 * 1024 } = {}) {
  const r = await readPublic(url, { headers, artstation, signal, maxBytes });
  const text = r.body.toString('utf8');
  if (/^\s*</.test(text)) throw new Error('站点返回了网页而非数据，可能被反爬 / WAF 过滤拦截（当前网络无法抓取）');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('站点返回的不是有效 JSON（可能需要登录，或站点拒绝访问）');
  }
}
const MAX_PAGES = 10;

// ---------- booru 三站（Safebooru / Yande.re / Konachan）共用工厂 ----------
// 三者都是 Danbooru 风格：Safebooru 走 dapi（index.php?page=dapi&s=post&q=index&json=1），
// Yande.re / Konachan 走 /post.json。返回结构都是帖子数组，每张带 file_url / 宽高。
function makeBooruSite({ id, label, client, host, referer, dapi }) {
  return {
    id,
    label,
    client,
    search: true,                               // booru 的看家本领就是标签搜索，关键词直接当 tags
    async resolve({ url }, { signal, maxItems = Infinity } = {}) {
      // 纯关键词 → 标签（booru 用空格分隔多个标签，天然支持「city night」这种多词）。
      const raw = String(url || '').trim();
      // 单图详情页（safebooru 的 ?page=post&s=view&id=123、yande.re/konachan 的 /post/show/123）
      // 不是标签页：从它身上取不到 tags，落进下面的分页会把「下载这一张」变成「抓最新 1000 张」。
      // 按帖号精确取一条，标题用帖号，标签/作者照旧带回来。
      const postId = (raw.match(/[?&]id=(\d+)/) || raw.match(/\/post\/show\/(\d+)/) || [])[1] || '';
      if (postId) {
        const api = dapi
          ? `https://${host}/index.php?page=dapi&s=post&q=index&json=1&id=${postId}`
          : `https://${host}/post.json?tags=id%3A${postId}&limit=1`;
        let data;
        try {
          data = await fetchJson(api, { headers: { 'User-Agent': UA, Referer: referer }, signal });
        } catch (e) {
          throw new Error(`${label} 读取这张图失败：${e.message}`);
        }
        const posts = Array.isArray(data) ? data : (data && data.post) || [];
        const p = posts.find(row => String(row.id) === postId) || posts[0];
        const file = p && (p.file_url || p.jpeg_url || p.sample_url);
        if (!file) throw new Error(`${label} 这张图取不到原图地址（可能已删除或需要登录）`);
        const items = [{
          url: file,
          thumb: p.preview_url || '',
          title: `${label} #${postId}`,
          width: Number(p.width) || 0,
          height: Number(p.height) || 0,
          author: String(p.author || p.owner || '').trim(),
          pageUrl: dapi ? `https://${host}/index.php?page=post&s=view&id=${postId}` : `https://${host}/post/show/${postId}`,
          tags: tagList(p.tags, { max: 12 }),
          sourceUrl: String(p.source || '').trim(),
        }];
        return { items, skipped: [], title: items[0].title, author: items[0].author || label, cover: file, source: raw, rendition: 'original' };
      }
      let tags = '';
      if (raw && !/^https?:\/\//i.test(raw)) tags = raw;
      else {
        try {
          tags = new URL(raw).searchParams.get('tags') || '';
        } catch { /* 非标准链接也能进，默认抓最新 */ }
      }
      const items = [];
      const seen = new Set();
      // booru 的标签库只有英文：中文关键词发过去站点会回 HTML 错误页，不如直接说清楚。
      if (/[\u4e00-\u9fa5]/.test(tags)) {
        throw new Error(`${label} 只认英文标签，试试 landscape / city / sunset 这类词（多个标签用空格分隔）`);
      }
      for (let page = 0; page < MAX_PAGES && items.length < maxItems; page++) {
        const api = dapi
          ? `https://${host}/index.php?page=dapi&s=post&q=index&json=1&tags=${encodeURIComponent(tags)}&pid=${page * 100}`
          : `https://${host}/post.json?tags=${encodeURIComponent(tags)}&page=${page + 1}&limit=100`;
        let data;
        try {
          data = await fetchJson(api, { headers: { 'User-Agent': UA, Referer: referer }, signal });
        } catch (e) {
          if (page === 0) throw e;
          break;
        }
        const posts = Array.isArray(data) ? data : (data && data.post) || [];
        if (!posts.length) break;
        for (const p of posts) {
          const file = p.file_url || p.jpeg_url || p.sample_url;
          if (!file || seen.has(file)) continue;
          seen.add(file);
          // preview_url 是几十 KB 的小图，图片墙用它；没有就回退原图（前端 `thumb||url`）。
          items.push({
            url: file,
            thumb: p.preview_url || '',
            title: tags || label,
            width: Number(p.width) || 0,
            height: Number(p.height) || 0,
            // 作者只有 yande.re / konachan 的 post.json 里有（safebooru 常为 null）。
            // booru 站没有「作者主页」这种页面，所以只给作品详情页，不给 authorUrl。
            author: String(p.author || '').trim(),
            pageUrl: p.id ? (dapi ? `https://${host}/index.php?page=post&s=view&id=${p.id}` : `https://${host}/post/show/${p.id}`) : '',
            tags: tagList(p.tags, { max: 12 }),
            sourceUrl: String(p.source || '').trim(),
          });
        }
        if (items.length >= maxItems || posts.length < 100) break;
      }
      if (!items.length) throw new Error(`${label} 没有返回任何图片，可能该标签下无作品或站点拒绝访问`);
      return { items, skipped: [], title: tags || label, author: label, cover: items[0].url, source: raw, rendition: 'original' };
    },
  };
}

// ---------- 通用 HTML 图站工厂（站酷 / Designspiration / 花瓣） ----------
// 这些站没有公开 JSON 接口，但页面是服务端渲染、初始 HTML 里就带图片直链（已实测各站几百张）。
// 直接抓粘贴的页面、正则取图，按站点的图床域名过滤噪声，必要时升级缩略图尺寸。
function makeHtmlSite({ id, label, client, imgTest, dropTest, upgrade, cap = 300, searchUrl, singleTest }) {
  return {
    id,
    label,
    client,
    // searchUrl 存在 = 这个站能用关键词搜（前端据此把它标成可搜索）。
    ...(searchUrl ? { search: true } : {}),
    async resolve({ url }, { signal, maxItems = Infinity } = {}) {
      const raw = String(url || '').trim();
      // 纯关键词：有站内搜索地址就拼过去，没有就明确拒绝（前端不会派发，这里只是兜底）。
      if (raw && !/^https?:\/\//i.test(raw) && !searchUrl) {
        throw new Error(`${label} 暂不支持关键词搜索，请把页面链接粘到搜索框`);
      }
      const target = raw && !/^https?:\/\//i.test(raw) ? searchUrl(raw) : raw;
      const limit = Math.min(cap, maxItems);
      let html;
      try {
        const r = await readPublic(target, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*' }, signal, maxBytes: 6 * 1024 * 1024 });
        html = r.body.toString('utf8');
      } catch (e) {
        throw new Error(`抓取 ${label} 页面失败：${e.message}`);
      }
      const seen = new Set();
      const items = [];
      // 先把 Next.js 的 JSON 转义在整段 HTML 上还原：斜杠写成 `\/`、`&` 写成 `\u0026`、`=` 写成 `\u003d`。
      // 必须整段先还原再扫描 —— 否则正则会在 `\u0026` 处截断，站酷那种 `?k=签名&t=时间戳` 的图只剩 k，
      // 少一半签名直接 403（图片墙全裂就是这个原因）。
      const flat = html
        .replace(/\\u0026/gi, '&')
        .replace(/\\u003d/gi, '=')
        .replace(/\\u002f/gi, '/')
        .replace(/\\\//g, '/');
      // 整页标题（画板 / 合集名）作为这批图的共享「分类」标签；跳过站名本身这种无信息标题。
      const pageTitle = String((flat.match(/<title>([^<]*)<\/title>/i) || [])[1]
        || (flat.match(/property=["']og:title["'][^>]*content=["']([^"']*)["']/i) || [])[1] || '').trim();
      const pageTag = pageTitle && !/designspiration/i.test(pageTitle) ? pageTitle : '';
      // 作品页地址：图片外面那层 <a href> 就是「点进去的那一页」。缺了它调用方拿不到下载目标，
      // 整页图会变成「有图无句柄」——搜得出来、一张也点不动。取不到就退回这一页本身。
      const pageOf = (at) => {
        const anchorAt = at > 0 ? flat.lastIndexOf('<a ', at) : -1;
        const href = (anchorAt >= 0 ? (flat.slice(anchorAt, flat.indexOf('>', anchorAt) + 1).match(/href=["']([^"']+)["']/i) || [])[1] : '') || '';
        if (!href || /^(?:javascript:|#|mailto:)/i.test(href)) return target;
        try { return new URL(href.replace(/&amp;/g, '&'), target).href; } catch { return target; }
      };
      // 单张作品页：og:image 才是这一张作品，页面上其余几十张是「相关推荐」——
      // 整页收下来会变成 31 张别人的图。命中就只交这一张，尺寸走 upgrade。
      if (singleTest && singleTest.test(target)) {
        const og = (flat.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
          || flat.match(/content=["']([^"']+)["'][^>]*property=["']og:image["']/i) || [])[1] || '';
        if (og) {
          const img = upgrade ? upgrade(og.replace(/&amp;/g, '&')) : og.replace(/&amp;/g, '&');
          const heading = (flat.match(/property=["']og:title["'][^>]*content=["']([^"']*)["']/i) || [])[1] || label;
          return { items: [{ url: img, title: heading, width: 0, height: 0, tags: tagList([pageTag]), pageUrl: target }], skipped: [], title: heading, author: label, cover: img, source: target, rendition: 'original' };
        }
      }
      // 抓 <img> 标签（带 alt/title 才是能当标签的「关联信息」来源），不再只扫裸 URL。
      const imgRe = /<img\b[^>]*>/gi;
      let m;
      while ((m = imgRe.exec(flat))) {
        const tag = m[0];
        const src = (tag.match(/\bsrc=["']([^"']+)["']/i) || [])[1] || '';
        let u = src.replace(/&amp;/g, '&');
        if (!u || !imgTest.test(u)) continue;
        if (dropTest && dropTest.test(u)) continue;
        if (upgrade) u = upgrade(u);
        if (seen.has(u)) continue;
        seen.add(u);
        const alt = (tag.match(/\balt=["']([^"']*)["']/i) || [])[1] || '';
        const ttl = (tag.match(/\btitle=["']([^"']*)["']/i) || [])[1] || '';
        // alt/title 里的 #话题 是作者打的显式标签；整页标题是这批图的分类。两者合并归一。
        const hashtags = `${alt} ${ttl}`.match(/(?:^|\s)#([^\s#@]+)/g) || [];
        const tags = tagList([pageTag, ...hashtags.map((t) => t.trim().replace(/^#/, ''))].filter(Boolean));
        items.push({ url: u, title: alt || ttl || label, width: 0, height: 0, tags, pageUrl: pageOf(m.index) });
        if (items.length >= limit) break;
      }
      if (!items.length) throw new Error(`${label} 页面没有可识别的图片（可能需要登录或页面已改版）`);
      return { items, skipped: [], title: label, author: label, cover: items[0].url, source: target, rendition: 'original' };
    },
  };
}

// ---------- Wallhaven ----------
const resolveWallhaven = {
  id: 'wallhaven',
  label: 'Wallhaven 壁纸',
  client: 'wallhaven',
  search: true,
  async resolve({ url }, { signal, maxItems = Infinity, readJson = fetchJson, onProgress } = {}) {
    // 纯关键词 → 搜索词（Wallhaven 的 q 支持 `city night` 这种多词，也支持 @tag / id: 语法）。
    const raw = String(url || '').trim();
    // 单张壁纸页（/w/<id>、短链 whvn.cc/<id>）不是搜索：从它身上取不到 q，落进下面的分页会把
    // 「下载这一张」变成「抓最新 240 张」。详情接口直接给这张图的原图地址、上传者和标签。
    const single = raw.match(/(?:wallhaven\.cc\/w|whvn\.cc)\/([a-z0-9]+)/i);
    if (single) {
      const data = await readJson(`https://wallhaven.cc/api/v1/w/${single[1]}`, {
        headers: { 'User-Agent': UA, Referer: 'https://wallhaven.cc/' }, signal,
      });
      const it = data && data.data;
      if (!it || !it.path) throw new Error('Wallhaven 这张壁纸取不到原图地址（可能已删除或需要登录）');
      const items = [{
        url: it.path,
        thumb: (it.thumbs && (it.thumbs.small || it.thumbs.large)) || '',
        title: it.id || single[1],
        width: Number(it.dimension_x) || 0,
        height: Number(it.dimension_y) || 0,
        pageUrl: it.url || raw,
        tags: tagList([it.category, ...(it.tags || []).map(t => (t && t.name) || t)].filter(Boolean)),
        ...(it.category ? { category: String(it.category) } : {}),
      }];
      const author = it.uploader?.username || 'Wallhaven';
      return { items, skipped: [], title: items[0].title, author, cover: items[0].url, source: raw, rendition: 'original' };
    }
    let q = '';
    if (raw && !/^https?:\/\//i.test(raw)) q = raw;
    else {
      try {
        q = new URL(raw).searchParams.get('q') || '';
      } catch { /* 默认抓最新 */ }
    }
    const items = [];
    const seen = new Set();
    if (items.length < maxItems) await listPager({
      initialState: 1, maxPages: MAX_PAGES, partialOnError: true,
      fetchPage: page => readJson(`https://wallhaven.cc/api/v1/search?q=${encodeURIComponent(q)}&page=${page}`, {
        headers: { 'User-Agent': UA, Referer: 'https://wallhaven.cc/' }, signal,
      }),
      consume(data) {
        const arr = (data && data.data) || [];
        if (!arr.length) return;
        for (const it of arr) {
          if (!it.path || seen.has(it.path)) continue;
          seen.add(it.path);
          // thumbs.small 约 30KB（原图常常 5MB+）；缩略图域名 th.wallhaven.cc 已在 CDN 白名单里。
          items.push({
            url: it.path,
            thumb: (it.thumbs && (it.thumbs.small || it.thumbs.large)) || '',
            title: q || 'Wallhaven',
            width: Number(it.dimension_x) || 0,
            height: Number(it.dimension_y) || 0,
            // Wallhaven 不公开上传者，没有 author；it.url 是壁纸详情页（可看分辨率/标签/下载原图）。
            pageUrl: it.url || (it.id ? `https://wallhaven.cc/w/${it.id}` : ''),
            // 列表接口不回逐图标签（逐图标签要再打一次详情接口，48 张会被限流），但每图都带 `category`
            // （general / anime / people）—— 这是现成的「分类 → 标签」来源；搜索词 q 是这批图的关联意图，
            // 一并归一。两者都没有时（直链单图 + 非搜索）tags 为空数组，不影响其它字段。
            tags: tagList([it.category, ...(q ? [q] : [])].filter(Boolean)),
            // 同时留一份结构化分类：打标时「站点分类」和「作者标签」的权重不一样，
            // 混在一个数组里就分不出哪个更可信了。
            ...(it.category ? {category: String(it.category)} : {}),
          });
        }
      },
      onPage: () => onProgress?.(plan()),
      isLimitReached: () => items.length >= maxItems,
      nextState: (data, page) => data?.data?.length && (data.meta?.current_page != null && data.meta?.last_page != null
        ? Number(data.meta.current_page) < Number(data.meta.last_page)
        : data.meta?.next_page) ? page + 1 : null,
    });
    if (!items.length) throw new Error(`Wallhaven 没有返回任何图片${q ? `（关键词「${q}」无结果，换个词试试）` : ''}`);
    function plan() { return { items, skipped: [], title: q || 'Wallhaven', author: 'Wallhaven', cover: items[0].url, source: raw, rendition: 'original' }; }
    return plan();
  },
};

// ---------- Civitai ----------
const resolveCivitai = {
  id: 'civitai',
  label: 'Civitai 图库',
  client: 'civitai',
  async resolve({ url }, { signal, maxItems = Infinity, readJson = fetchJson, onProgress } = {}) {
    let user = '';
    try {
      const u = new URL(String(url));
      const seg = u.pathname.split('/').filter(Boolean);
      const head = seg[0] || '';
      // civitai 的作者页是 /user/{username}，第一段是固定前缀 `user`，不能直接当用户名。
      // 栏目路径（videos / images / posts / models）同样不能当用户名，否则 civitai.com/videos
      // 会变成「用户 videos 的图库为空」。
      const reserved = new Set(['videos', 'video', 'images', 'image', 'posts', 'post', 'models', 'model', 'api', 'tags', 'search']);
      if (head === 'user' || head === 'users') user = seg[1] || '';
      else if (head && !reserved.has(head)) user = head;
      else user = u.searchParams.get('username') || '';
      // 视频栏目交给视频解析：图片流里本来就没几条 mp4，按图片翻十页不如直接走视频接口。
      if (head === 'videos' || head === 'video') return resolveCivitaiVideo.resolve({ url: String(url) }, { signal, maxItems });
    } catch { /* 默认可不带用户名，抓公开流 */ }
    // 单张图片页 /images/<id> 不是作者页：`images` 在保留字里 → user 为空 → 会退化成抓整站公开流
    // （实测一次 970 张）。按 id 精确取一条，翻页也必须停在第一页。
    const singleId = (String(url || '').match(/\/images\/(\d+)/) || [])[1] || '';
    const items = [];
    await listPager({
      initialState: null, maxPages: MAX_PAGES, partialOnError: true,
      fetchPage: cursor => {
        const api = singleId
          ? `https://civitai.com/api/v1/images?imageId=${singleId}`
          : `https://civitai.com/api/v1/images?limit=100${user ? `&username=${encodeURIComponent(user)}` : ''}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        return readJson(api, { headers: { 'User-Agent': UA, Referer: 'https://civitai.com/' }, signal });
      },
      consume(data) {
        const arr = (data && data.items) || [];
        if (!arr.length) return;
        for (const it of arr) {
          if (!it.url) continue;
          // Civitai 的图库里混着视频投稿（type=video，url 是 .mp4）。视频不当缩略图用，
          // 前端拿 type 决定渲染 <video> 卡片，所以这里要带着类型往下传，不能当图片硬塞。
          const isVideo = it.type === 'video' || /\.(mp4|webm|mov)$/i.test(String(it.url));
          const title = (it.meta && it.meta.prompt) ? String(it.meta.prompt).slice(0, 60) : (user ? `Civitai · ${user}` : 'Civitai');
          const who = String(it.username || user || '').trim();
          // civitai 的图 URL 里 `original=true` 是原图档，换成 `width=450` 就是缩略图档（同一张图的服务端裁剪）。
          // 视频没有海报图（.jpeg 变体一样回 mp4），只给一档更小的播放源：450 宽转码，卡片与预览都用它。
          const small = String(it.url).replace('/original=true/', '/width=450/');
          // Civitai 没有独立的 tags 接口档，但图片对象自带三类可当标签用的信息：
          //   · it.tags            —— 提示词里提炼的标签（1girl / blue_hair …），最像「标签」
          //   · modelVersions[].model.type  —— 资源类型（LoRA / Checkpoint / Embedding …），是现成的分类
          //   · modelVersions[].model.name  —— 具体模型名，关联信息也算标签
          // 全部丢给 tagList 归一（去重 / 压空白 / 截断），缺哪类都不影响其它类。
          const modelTags = (it.modelVersions || [])
            .flatMap((mv) => { const m = mv && mv.model; return m ? [m.type, m.name].filter(Boolean) : []; });
          const tags = tagList([...(Array.isArray(it.tags) ? it.tags : []), ...modelTags]);
          items.push({
            url: it.url,
            thumb: isVideo ? '' : (small !== it.url ? small : ''),
            play: isVideo ? (small !== it.url ? small : '') : '',
            ...(isVideo ? { type: 'video' } : {}),
            title, width: Number(it.width) || 0, height: Number(it.height) || 0,
            author: who,
            // civitai 的 resolve 支持 /user/{username} 这种地址，所以作者可点。
            authorUrl: who ? `https://civitai.com/user/${encodeURIComponent(who)}` : '',
            pageUrl: it.id ? `https://civitai.com/images/${it.id}` : '',
            tags,
          });
        }
      },
      onPage: () => onProgress?.(plan()),
      isLimitReached: () => items.length >= maxItems,
      nextState: data => (singleId ? null : (data?.items?.length && data.metadata?.nextCursor) || null),
    });
    if (!items.length) throw new Error('Civitai 没有返回任何图片，可能该用户无公开作品');
    function plan() { return { items, skipped: [], title: user ? `Civitai · ${user}` : 'Civitai', author: user || 'Civitai', cover: items[0].url, source: String(url), rendition: 'original' }; }
    return plan();
  },
};

// ---------- 站酷 ZCOOL ----------
// 站酷各类页面的可抓性差别极大，这里的分支比代码本身值钱（2026-10 实测）：
//   · /discover/{频道}    服务端渲染，HTML 直接带作品卡（封面 + 标题 + 作者 /u/ 链接）→ 纯 HTTP 就够
//   · /work/Zxxx.html     躲在阿里云 WAF「无感验证」后面（几十 KB 混淆过的浏览器环境校验，
//                         curl、Googlebot UA、curl-impersonate 都过不去）→ 必须真浏览器渲染；
//                         渲染后 JSON-LD 的 VisualArtwork.author 是可靠的作者来源
//   · /u/Zxxx=            外壳是空的，作品列表靠 JS 拉 → 必须真浏览器渲染（JSON-LD ProfilePage/Person 给作者）
//   · /search/...         结果纯客户端异步拉，SSR 里只有 29 张分类封面；用浏览器渲染这个页面又永远结束不了
//                         → 不做关键词搜索（返回分类封面冒充搜索结果比报错更糟）
const ZCOOL_ORIGIN = 'https://www.zcool.com.cn';
// 站酷的缩略图不是独立地址，而是在原图后面挂阿里云 OSS 图片处理参数（实测 4.6MB 原图 → 48KB webp）。
const ZCOOL_RESIZE = 'x-oss-process=image/resize,m_fill,w_520,h_390,limit_1/auto-orient,1/sharpen,100/quality,q_80/format,webp';

/** 阿里云 WAF 挑战页的判据：体积小且没有任何作品图。带 cookie 的真页面是 500KB、几百个 img.zcool.cn。 */
function zcoolBlocked(html) {
  if (!html || html.length < 30000) return true;
  return !/img\.zcool\.cn/i.test(html);
}

/** 还原 Next.js 的 JSON 转义：`&`→\u0026、`=`→\u003d、`/`→\u002f、`\/`，必须整段先还原再扫描，
 *  否则正则会在转义处截断，签名少一半直接 403（站酷图片墙全裂就是这个原因）。 */
function zcoolFlat(html) {
  return String(html)
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
}
/** 原图：只去掉 x-oss-process 参数，k / t 签名必须保留。 */
function zcoolOriginal(u) {
  return String(u || '').replace(/[?&]x-oss-process=[^"'\s]*$/i, '').replace(/[?&]$/, '');
}
/** 缩略图：已经带处理参数就直接用，否则挂上 resize 参数。 */
function zcoolThumb(u) {
  const s = String(u || '');
  if (!s || /x-oss-process=/i.test(s)) return s;
  return s + (s.includes('?') ? '&' : '?') + ZCOOL_RESIZE;
}
function zcoolJsonLd(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1].trim());
      if (j) out.push(j);
    } catch { /* 不是合法 JSON 就跳过 */ }
  }
  return out;
}
/** 抽作品卡：站酷的频道页（SSR）和渲染后的个人主页用的是同一套卡片结构。 */
function zcoolCards(text, limit) {
  // 一张卡里有两三个都指向作品的 <a>（封面、标题…），只保留「后面紧跟着封面图」的那个当卡片起点，
  // 否则卡片区间会在标题链接处就被截断，作者名（在标题后面）就落不进这段区间。
  const anchors = [...text.matchAll(/<a\b[^>]*href="((?:https?:\/\/www\.zcool\.com\.cn)?\/work\/Z[\w=]+\.html)"[^>]*>/g)]
    .filter((a) => /<img\b/i.test(text.slice(a.index, a.index + 600)));
  const items = [];
  const seen = new Set();
  for (let i = 0; i < anchors.length && items.length < limit; i++) {
    const a = anchors[i];
    const href = a[1].startsWith('http') ? a[1] : ZCOOL_ORIGIN + a[1];
    if (seen.has(href)) continue;
    const seg = text.slice(a.index, anchors[i + 1] ? anchors[i + 1].index : Math.min(text.length, a.index + 4000));
    const img = seg.slice(a[0].length).match(/<img\b[^>]*>/i);
    const src = img ? (img[0].match(/\bsrc="([^"]+)"/i) || [])[1] || '' : '';
    if (!src || !/img\.zcool\.cn\//i.test(src)) continue;
    seen.add(href);
    const uid = (seg.match(/href="(?:https?:\/\/www\.zcool\.com\.cn)?\/u\/(Z[\w=]+)"/i) || [])[1] || '';
    // 作者名在 cardUserName 那个节点上，站酷把 title 写在 class 前面（`<span title="抓抓太" class="… cardUserName">`），
    // 所以不能按「class 在前 title 在后」去匹配，先把整个开始标签捞出来再各取所需。
    const nameTag = (seg.match(/<[a-z]+[^>]*cardUserName[^>]*>/i) || [''])[0];
    const author = (nameTag.match(/title="([^"]*)"/i) || [])[1]
      || (nameTag.match(/>([^<]+)</) || [])[1] || '';
    items.push({
      url: zcoolOriginal(src),
      thumb: src,
      title: (a[0].match(/title="([^"]*)"/i) || [])[1] || '站酷作品',
      author: author.trim(),
      authorUrl: uid ? `${ZCOOL_ORIGIN}/u/${uid}` : '',
      pageUrl: href,
    });
  }
  return items;
}
const resolveZcool = {
  id: 'zcool',
  label: '站酷 ZCOOL',
  client: 'zcool',
  async resolve({ url }, { signal, maxItems = Infinity } = {}) {
    const raw = String(url || '').trim();
    if (raw && !/^https?:\/\//i.test(raw)) {
      throw new Error('站酷的关键词搜索由浏览器端异步加载，抓不到稳定结果；请在站酷站内搜完后，把作品页 / 创作者主页（/u/…）/ 频道页（/discover/…）链接粘过来');
    }
    const limit = Math.min(300, maxItems);
    const kind = /\/work\//i.test(raw) ? 'work' : (/\/u\//i.test(raw) ? 'user' : 'other');
    const host = (() => { try { return new URL(raw).hostname; } catch { return ''; } })();
    if (host) noteUse(host);

    // 1) 先试纯 HTTP（会自动带上该域名的登录态 cookie）。用户在这个站登录过、或浏览器跑过一次
    //    挑战之后，作品页 / 创作者页都能直取 —— 实测作品页 23KB 挑战页 → 505KB 真页面，比渲染快一个数量级。
    let html = '';
    let via = '';
    try {
      const r = await readPublic(raw, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*' }, signal, maxBytes: 8 * 1024 * 1024 });
      const body = r.body.toString('utf8');
      if (!zcoolBlocked(body)) { html = body; via = 'http'; if (host) noteHarvest(host); }
    } catch (e) {
      if (signal?.aborted) throw e;      // 用户取消要如实抛出，不能当成「没抓到」继续开浏览器
    }

    // 2) 被 WAF 挡住（没 cookie 时必然如此）：交给本机浏览器跑完 JS。
    //    跑完的挑战 cookie 会自动落进 cookie 仓库，下次同一页面就走上面的快路径。
    if (!html) {
      if (!headlessAvailable()) {
        throw new Error('站酷作品页 / 创作者页有防爬验证（阿里云 WAF），需要本机装有 Chrome 或 Edge 才能渲染；也可以改用 /discover/ 频道页链接');
      }
      // 先走 CDP 常驻实例（快，顺带能抓网络图片）；被挑战卡住再换 --dump-dom + virtual-time。
      // 后者是唯一能跑完阿里云 WAF 的通道（CDP 普通模式会一直卡在 68KB 挑战页，加虚拟时间导航会挂死），
      // 跑完 cookie 留在共享 profile 里，靠 harvestCookies 读出来，下次同站请求就不用再渲染。
      html = await renderHtml(raw, { timeout: 22000, quiet: 1200 }).catch(() => '');
      if (!html || zcoolBlocked(html)) {
        const released = await releaseProfile().catch(() => null);
        // 扫码登录占着 profile 时 released.released=false：--dump-dom 是另起进程，会撞 profile 锁，跳过
        if (released?.released !== false) {
          html = await renderDom(raw, { timeout: 32000, budget: 9000, profileDir: browserProfileDir() }).catch(() => '');
          await harvestCookies({ host: new URL(raw).hostname }).catch(() => {});
        }
      }
      if (!html) throw new Error('站酷页面渲染超时（可能被 WAF 拦住），稍后重试或换频道页链接');
      via = 'browser';
      // 渲染这条路已经把 cookie 收割进仓库了，告诉续期器「现在这批是新的」，
      // 它就会按 acw_tc 的到期时间（约 30 分钟）提前 6 分钟再续一次。
      if (host) noteHarvest(host);
    }
    const flat = zcoolFlat(html);
    const lds = zcoolJsonLd(html);

    if (kind === 'work') {
      const work = lds.find((j) => String(j['@type']).includes('VisualArtwork')) || {};
      const author = String((work.author && work.author.name) || '').trim();
      const authorUrl = String((work.author && work.author.url) || '').trim();
      const crumb = lds.find((j) => String(j['@type']).includes('BreadcrumbList'));
      const tags = crumb && Array.isArray(crumb.itemListElement)
        ? crumb.itemListElement.map((x) => x && x.name).filter((n) => n && n !== '站酷首页').slice(0, 6)
        : [];
      const cover = String(work.image || '');
      // 同一个作品的多张图共用同一个 t= 签名时间戳；头像 / 导航图是别的签名，靠这个把它们筛掉。
      const stamp = (cover.match(/[?&]t=([^&"'\s]+)/) || [])[1] || '';
      const items = [];
      const seen = new Set();
      const push = (u) => {
        const orig = zcoolOriginal(String(u).replace(/&amp;/g, '&'));
        if (!orig || seen.has(orig)) return;
        if (!/img\.zcool\.cn\//i.test(orig) || /\/tubelocation\//i.test(orig)) return;
        seen.add(orig);
        items.push({
          url: orig,
          thumb: zcoolThumb(orig),
          title: String(work.name || '站酷作品'),
          author,
          authorUrl,
          pageUrl: raw,
          tags: tagList(tags, { max: 6 }),
        });
      };
      push(cover);
      for (const m of flat.matchAll(/https?:\/\/img\.zcool\.cn\/[^"'\s<>]+/g)) {
        const u = m[0];
        if (/x-oss-process=/i.test(u)) continue;          // 带处理参数的是缩略图 / 头像 / 导航图标
        if (stamp && !u.includes(`t=${stamp}`)) continue;  // 别的时间戳 = 推荐位、导航图
        push(u);
      }
      if (items.length > limit) items.length = limit;
      if (!items.length) throw new Error('站酷作品页里没解析到图片，页面可能已改版');
      return {
        items, skipped: [],
        title: String(work.name || '站酷作品'),
        author: author || '站酷',
        cover: items[0]?.thumb||items[0]?.url||'',
        source: raw,
        rendition: 'original',
      };
    }

    if (kind === 'user') {
      const person = lds.find((j) => String(j['@type']).includes('Person'))
        || (lds.find((j) => j.mainEntity) || {}).mainEntity || {};
      const author = String(person.name || '').trim();
      const authorUrl = String(person.url || raw).trim();
      const items = zcoolCards(flat, limit);
      // 创作者主页上的卡片刻意不重复显示作者名，这里统一回填页主，前端就能「点作者看他的作品」。
      for (const it of items) {
        if (author) it.author = author;
        it.authorUrl = authorUrl;
      }
      if (!items.length) throw new Error('该站酷创作者主页没有公开作品（或页面还没渲染出作品列表）');
      return { items, skipped: [], title: author ? `站酷 · ${author}` : '站酷创作者主页', author: author || '站酷', cover: items[0].url, source: raw, rendition: 'original' };
    }

    const items = zcoolCards(flat, limit);
    if (!items.length) throw new Error('这个站酷页面上没有解析到作品，换作品页 / 创作者主页 / 频道页链接试试');
    return { items, skipped: [], title: '站酷 ZCOOL', author: items[0].author || '站酷', cover: items[0].url, source: raw, rendition: 'original' };
  },
};
const resolveDesignspiration = makeHtmlSite({
  id: 'designspiration',
  label: 'Designspiration',
  client: 'designspiration',
  imgTest: /dspncdn\.com\/a1\/media\//i,
  dropTest: /favicon|apple-touch|logo|icon|\/a1\/webapp\//i,
  // 站点现在只给 236x（列表）和 692x（详情）两档，500x/736x 一律 404；单张作品页按 /save/<id>/ 认。
  upgrade: (u) => u.replace(/\/a1\/media\/(?:236|293|500)x\//, '/a1/media/692x/'),
  singleTest: /\/save\/\d+/i,
});
// ---------- 花瓣 Huaban ----------
// 网页本身已挂上 EdgeOne 的 JS 挑战（纯 HTTP 只拿到 ~1KB 的混淆脚本，算不出那个 cookie），
// 但 api.huaban.com/v3 没设防，所以改走接口：
//   · 画板 /v3/boards/{id}/pins：分页用 `max` 游标（上一页最后一张的 pin_id），
//     `page` 参数无效（永远回第一页），limit 上限 100。
//   · 搜索 /v3/search/pins?q=：一页 20 条，同样用 `max` 翻。
//   · 图片地址有三代形态，按「能取到原图」排序（2026-11 实测，别只留一条裸路径）：
//     1. `file.url`：接口现给的签名地址（gd-hbimg-edge + auth_key）。返回**原始尺寸**，
//        且不受裸路径的限流影响 —— 一次抓几百张时这是唯一稳定的那条。代价是 auth_key 小时级过期。
//     2. 裸路径 `https://gd-hbimg.huaban.com/{key}`：永不过期，但抓得急会被 EdgeOne 限流，
//        整批图从第 N 张开始连续回 **HTTP 567**（实测 294 张的板子在第 175 张被拦）。
//     3. 缩放档 `{裸路径}_fw1200` / `_fw960` / `_fw658` / `_fw480`：边缘缓存命中的变体，
//        限流时仍回 200，尺寸小一档 —— 用它兜底，总比整包少一半图强。
//   所以一张图带一串候选地址，下载层按顺序试（见 image-store.mjs 的 alternates）。
//
// ⚠️ 别拿 file.bucket 直接拼子域。bucket 只记录对象当初落在哪个桶：老 pin 的 bucket 是 `hbimg`，
// 而 `hbimg.huaban.com` 这个裸桶域名已经下线，新 pin 的 bucket 是 `gd-hbimg`。
// 所以这里做「bucket → 现役主机」的别名表，认不出的桶也一律落到唯一还活着的那个。
const HUABAN_CDN_FALLBACK = 'gd-hbimg';
const HUABAN_CDN_HOST = Object.freeze({
  'gd-hbimg': 'gd-hbimg',
  hbimg: 'gd-hbimg',            // 已下线的裸桶域名 → 现役主机
});
/** 花瓣的边缘缩放档，从大到小试。档位是按上传时的原始尺寸生成的，取不到就 404，代价只有几十毫秒。 */
const HUABAN_RENDITIONS = ['_fw1200', '_fw960', '_fw658', '_fw480'];
export function huabanImageUrl(file) {
  if (!file || !file.key) return '';
  const key = String(file.key);
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return '';
  const host = HUABAN_CDN_HOST[String(file.bucket || '')] || HUABAN_CDN_FALLBACK;
  return `https://${host}.huaban.com/${key}`;
}
/** 接口给的签名地址（带 auth_key）。只认「同一张 key + 花瓣自己的主机」这一种形态，
 *  别把任意 URL 当原图地址用；签名过期时下一个候选（裸路径）会接住。 */
function huabanSignedUrl(file) {
  const key = String(file?.key || '');
  if (!key) return '';
  let u;
  try { u = new URL(String(file?.url || '')); } catch { return ''; }
  if (!/^https?:$/i.test(u.protocol)) return '';
  if (!/(?:^|\.)huaban\.com$/i.test(u.hostname)) return '';
  if (!u.pathname.endsWith(`/${key}`)) return '';
  if (!u.searchParams.get('auth_key')) return '';
  return u.href;
}
/** 一张花瓣图的首选地址与缩略图变体。首选有签名就用签名原图（原尺寸、不怕限流），
 *  兜底顺序不写进条目，而由 `pictureUrlCandidates(url)` 从地址推导 —— 老卡片里的旧地址
 *  也走同一套推导，不会因为「存的时候还没有这套规则」而漏掉兜底。 */
export function huabanImageCandidates(file) {
  const plain = huabanImageUrl(file);
  if (!plain) return { url: '', thumb: '' };
  const signed = huabanSignedUrl(file);
  return { url: signed || plain, thumb: `${plain}_fw480` };
}
/** 图床「历史地址 → 现役地址」改写规则：加一个站只加一条，调用点不长 if。
 *  目前只有花瓣需要（老卡片里存的是已下线的 hbimg 主机，或必须带 auth_key 的 gd-hbimg-edge）。 */
const CDN_REWRITES = [
  {
    id: 'huaban',
    matches: (host) => /(?:^|\.)huaban\.com$/i.test(host) && /hbimg/i.test(host),
    rewrite: () => `${HUABAN_CDN_FALLBACK}.huaban.com`,
  },
];
/** 把库里存下来的旧图床地址换成现役主机；不需要改写（或不是图床地址）时返回空串。
 *  auth_key 与旧主机绑定且会过期，换域时必须一并丢掉。 */
export function canonicalPictureUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return ''; }
  if (!/^https?:$/i.test(u.protocol)) return '';
  const rule = CDN_REWRITES.find((item) => item.matches(u.hostname));
  if (!rule) return '';
  const host = rule.rewrite(u);
  if (host === u.hostname && !u.search && !u.hash) return '';
  u.hostname = host;
  u.search = '';
  u.hash = '';
  return u.href;
}
/** 已知连不通的图床主机：连上去要白等一次 45 秒超时，所以不能排在任何候选前面。 */
const DEAD_CDN_HOSTS = [/^hbimg\.huaban\.com$/i];
/** 一个图片地址「按什么顺序去要」：原地址 → 换域后的稳定地址 → 花瓣缩放档。
 *
 *  调用点（/api/image 代理、拖出前落盘、批量下载）共用这一份顺序，避免三条链路各自猜。
 *  不是图站 CDN 的地址原样返回一条，行为与从前一致。 */
export function pictureUrlCandidates(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return []; }
  if (!/^https?:$/i.test(u.protocol)) return [];
  const out = [];
  const stable = canonicalPictureUrl(u.href);
  // 小红书 webpic 时效段换到 sns-img 后是 404。原地址失败时再要一次去掉 `/日期/签名/` 的地址。
  if (/(?:^|\.)xhscdn\.com$/i.test(u.hostname)) {
    const stripped = u.href.replace(/(\.xhscdn\.com)\/\d{10,14}\/[0-9a-f]{8,}\//i, '$1/');
    if (stripped !== u.href) out.push(stripped);
  }
  if (DEAD_CDN_HOSTS.some((re) => re.test(u.hostname))) {
    // 主机已下线：直接拿稳定地址打头，别把超时留给一个已知死掉的域名。
    if (stable) out.push(stable);
  } else {
    out.push(u.href);
    if (stable) out.push(stable);
  }
  // Designspiration 现在只公开 236x 缩略图档：500x / 736x 一律 404（实测 2026-12）。
  // 上游按老规则升级到 736x 时用 236x 兜底，总比整包 404 全废强。
  if (/(?:^|\.)dspncdn\.com$/i.test(u.hostname)) {
    const small = u.href.replace(/(\/a1\/media\/)[^/]+\//i, (_all, head) => `${head}236x/`);
    if (small !== u.href && !out.includes(small)) out.push(small);
  }
  // 花瓣：限流（HTTP 567）时缩放档仍能从边缘缓存取到。
  // 先剥掉可能已经存在的 `_fw480` / `_sq235` 后缀，否则会拼出 `_fw480_fw1200` 这种不存在的路径。
  const base = stable || u.href;
  if (/hbimg/i.test(u.hostname) && /(?:^|\.)huaban\.com$/i.test(u.hostname)) {
    const stripped = base.replace(/_(?:fw|sq)\d+(?=$)/i, '');
    for (const suffix of HUABAN_RENDITIONS) {
      const candidate = `${stripped}${suffix}`;
      if (!out.includes(candidate)) out.push(candidate);
    }
  }
  return out;
}
// 作者主页（huaban.com/用户名）：网页挂了 EdgeOne 的 JS 挑战，普通 UA 只拿到 1KB 混淆脚本，
// 但爬虫 UA 走的是服务端渲染分支，HTML 里带完整的 __NEXT_DATA__（user + 首页画板）。
// 所以只有「urlname → user_id」这一步要读网页，之后全部走 api.huaban.com/v3。
const HUABAN_BOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
/** 这些一级路径不是用户名：画板 / 单图 / 搜索等都是站点自己的功能页。 */
const HUABAN_RESERVED = new Set([
  'boards', 'pins', 'search', 'explore', 'categories', 'topics', 'download', 'app',
  'about', 'login', 'signup', 'help', 'terms', 'privacy', 'u', 'user', 'users', 'me',
]);

/** 画板对象 → 前端卡片需要的最小字段（cover 用第一张图拼直链）。
 *  thumb 是 CDN 的 `_fw236` 变体：实测同一张图 3.7MB → 255KB，画板墙几十张卡也不会拖慢首屏。 */
function huabanBoardCard(board) {
  const pins = Array.isArray(board?.pins) ? board.pins : [];
  const coverPin = pins.find((pin) => pin && pin.file && huabanImageUrl(pin.file));
  const id = String(board?.board_id || '');
  const cover = coverPin ? huabanImageUrl(coverPin.file) : null;
  return {
    id,
    title: String(board?.title || '未命名画板'),
    count: Number(board?.pin_count) || 0,
    cover,
    thumb: cover ? `${cover}_fw236` : null,
    url: `https://huaban.com/boards/${id}`,
    description: String(board?.description || ''),
  };
}

/** 单张 pin（huaban.com/pins/数字）→ pin 对象。
 *  api 上没有这个端点（/v3/pins/{id} 实测 405 / 404），只能读一次网页：
 *  爬虫 UA 走服务端渲染分支，__NEXT_DATA__ 里的 pageProps.pin 带着 user（username/urlname）与 file。 */
async function huabanPin(pinId, { signal } = {}) {
  const res = await readPublic(`https://huaban.com/pins/${encodeURIComponent(pinId)}`, {
    headers: { 'User-Agent': HUABAN_BOT_UA, Accept: 'text/html,application/xhtml+xml' },
    signal,
    maxBytes: 6 * 1024 * 1024,
  });
  const html = res.body.toString('utf8');
  const raw = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!raw) throw new Error(`花瓣没有返回可解析的单图数据（收到 ${html.length} 字节，站点风控或页面结构已变）`);
  let data;
  try { data = JSON.parse(raw[1]); } catch { throw new Error('花瓣单图页数据结构已变化，无法解析'); }
  const pin = data?.props?.pageProps?.pin;
  if (!pin || !pin.file) throw new Error('这张花瓣图的页面里没有图片数据（可能已删除或设为私密）');
  return pin;
}

/** urlname → 用户对象。只读一次网页，失败时给明确原因，不静默降级。 */
async function huabanProfile(urlname, { signal } = {}) {
  let res;
  try {
    // 裸用户名会先 308 跳到 /user/用户名，openPublic 内部已跟随；直接给 /user/ 形式也能省一次跳转。
    res = await readPublic(`https://huaban.com/user/${encodeURIComponent(urlname)}`, {
      headers: { 'User-Agent': HUABAN_BOT_UA, Accept: 'text/html,application/xhtml+xml' },
      signal,
      maxBytes: 6 * 1024 * 1024,
    });
  } catch (e) {
    if (e.status === 404) throw new Error(`花瓣上没有这个用户「${urlname}」：主页地址 404，请打开作者主页后从浏览器地址栏复制完整链接`);
    throw e;
  }
  const html = res.body.toString('utf8');
  const raw = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!raw) throw new Error(`花瓣没有返回可解析的主页数据（收到 ${html.length} 字节，站点风控或页面结构已变）`);
  let data;
  try { data = JSON.parse(raw[1]); } catch { throw new Error('花瓣主页数据结构已变化，无法解析'); }
  const page = data?.props?.pageProps || {};
  if (!page.serversideUser || !page.serversideUser.user_id) throw new Error(`花瓣上没有这个用户「${urlname}」，请检查主页地址`);
  return { user: page.serversideUser, boards: Array.isArray(page.serversideBoards) ? page.serversideBoards : [] };
}

/** 当前登录账号。没带花瓣登录态时接口回「用户不存在」。 */
async function huabanMe({ headers, signal, readJson }) {
  const data = await readJson('https://api.huaban.com/v3/users/me', { headers, signal });
  const user = data?.user?.urlname ? data.user : data;
  if (!user?.urlname || data?.err) throw new Error('请先登录花瓣，再查看收藏画板和关注的人');
  return user;
}

/** 关注的人做成画板墙卡片：点进去就是这个人的主页（已有的画板列表）。 */
function huabanUserCard(user) {
  const urlname = String(user?.urlname || '');
  const avatar = user?.avatar?.key ? huabanImageUrl(user.avatar) : null;
  return {
    id: String(user?.user_id || urlname),
    title: String(user?.username || urlname || '花瓣用户'),
    count: Number(user?.board_count) || 0,
    unit: '个画板',
    cover: avatar,
    thumb: avatar ? `${avatar}_fw236` : null,
    url: urlname ? `https://huaban.com/user/${urlname}` : '',
  };
}

/**
 * 登录用户的两个关系列表，对应花瓣个人页「关注」里的画板 / 用户。
 * kind: boards → /{urlname}/following/boards ；following → /{urlname}/following
 */
async function huabanMine(kind, { signal, readJson }) {
  const headers = { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://huaban.com/' };
  const me = await huabanMe({ headers, signal, readJson });
  const urlname = encodeURIComponent(me.urlname);
  const boards = [];
  const seen = new Set();
  if (kind === 'boards') {
    let page = 1;
    for (; page <= 20; page++) {
      const data = await readJson(`https://api.huaban.com/v3/${urlname}/following/boards?per_page=100&page=${page}`, { headers, signal });
      if (data?.err) throw new Error(`花瓣接口返回错误：${data.msg || data.err}`);
      const list = Array.isArray(data?.boards) ? data.boards : [];
      if (!list.length) break;
      for (const board of list) {
        const card = huabanBoardCard(board);
        if (!card.id || seen.has(card.id)) continue;
        seen.add(card.id);
        boards.push(card);
      }
      if (list.length < 100) break;
    }
    return {
      mode: 'boards', boards, items: [], skipped: [],
      title: '花瓣 · 收藏画板', author: String(me.username || me.urlname),
      cover: boards[0]?.cover || null, source: 'https://huaban.com/me/boards', rendition: 'original',
      user: { id: String(me.user_id || ''), name: String(me.username || ''), urlname: me.urlname },
    };
  }
  let cursor = '';
  for (let page = 0; page < 20; page++) {
    const data = await readJson(`https://api.huaban.com/v3/${urlname}/following?limit=100${cursor ? `&max=${cursor}` : ''}`, { headers, signal });
    if (data?.err) throw new Error(`花瓣接口返回错误：${data.msg || data.err}`);
    const list = Array.isArray(data?.users) ? data.users : [];
    if (!list.length) break;
    for (const person of list) {
      const card = huabanUserCard(person);
      if (!card.url || seen.has(card.id)) continue;
      seen.add(card.id);
      boards.push(card);
    }
    const next = String(list.at(-1)?.seq || '');
    if (!next || next === cursor || list.length < 100) break;
    cursor = next;
  }
  return {
    mode: 'boards', boards, items: [], skipped: [],
    title: '花瓣 · 关注的人', author: String(me.username || me.urlname),
    cover: boards[0]?.cover || null, source: 'https://huaban.com/me/following', rendition: 'original',
    user: { id: String(me.user_id || ''), name: String(me.username || ''), urlname: me.urlname },
  };
}

/** 该用户的全部画板。分页游标是上一页最后一块的 seq（limit 上限 100，page 参数无效）。 */
async function huabanBoards(userId, { headers, signal, pageCap = 20, readJson = fetchJson } = {}) {
  const out = [];
  const seen = new Set();
  let added = 0;
  await listPager({
    initialState: '', maxPages: pageCap,
    async fetchPage(cursor) {
      const api = `https://api.huaban.com/v3/users/${encodeURIComponent(userId)}/boards?limit=100${cursor ? `&max=${cursor}` : ''}`;
      const data = await readJson(api, { headers, signal });
      if (data && data.err) throw new Error(`花瓣接口返回错误：${data.msg || data.err}`);
      return data;
    },
    consume(data) {
      const list = Array.isArray(data?.boards) ? data.boards : [];
      added = 0;
      if (!list.length) return;
      for (const board of list) {
        const card = huabanBoardCard(board);
        if (!card.id || seen.has(card.id)) continue;
        seen.add(card.id);
        out.push(card);
        added++;
      }
    },
    isLimitReached: () => false,
    nextState(data, cursor) {
      const list = Array.isArray(data?.boards) ? data.boards : [];
      const lastSeq = String(list.at(-1)?.seq || '');
      return added && lastSeq && lastSeq !== cursor && list.length >= 100 ? lastSeq : null;
    },
  });
  return out;
}

const resolveHuaban = {
  id: 'huaban',
  label: '花瓣 Huaban',
  client: 'huaban',
  search: true,                                 // 支持纯关键词输入（等价于 /search?q=）
  async resolve({ url }, { signal, maxItems = Infinity, readJson = fetchJson, readProfile = huabanProfile, onProgress } = {}) {
    // 纯关键词（不是网址）等价于搜索页：前端把用户打的词直接丢进来，这里统一补成搜索 URL，
    // 免得每个调用点都要知道「这个站的搜索地址长什么样」。
    const input = String(url || '').trim();
    const target = !input || /^https?:\/\//i.test(input)
      ? input
      : `https://huaban.com/search?q=${encodeURIComponent(input)}`;
    const boardId = (target.match(/huaban\.com\/boards\/(\d+)/i) || [])[1];
    // 单张 pin（/pins/数字）：卡片上的「查看原网页」给的就是这个地址，以前它会一路掉进
    // 下面「请粘作者主页 / 画板 / 搜索页」的报错里 —— 自己给的链接自己不认。
    const pinId = boardId ? '' : (target.match(/huaban\.com\/pins\/(\d+)/i) || [])[1];
    if (pinId) {
      const pin = await huabanPin(pinId, { signal });
      const sources = huabanImageCandidates(pin.file);
      if (!sources?.url) throw new Error('这张花瓣图没有可下载的图片地址');
      const u = pin.user || null;
      const author = String(u?.username || '').trim();
      const authorUrl = u?.urlname
        ? `https://huaban.com/user/${u.urlname}`
        : u?.user_id ? `https://huaban.com/user/${u.user_id}` : '';
      const boardTitle = String(pin.board?.title || '').trim();
      const hashtags = (String(pin.raw_text || '').match(/(?:^|\s)#([^\s#@]+)/g) || []).map((t) => t.trim().replace(/^#/, ''));
      let sourceHost = '';
      try { sourceHost = new URL(String(pin.link || '')).hostname.replace(/^www\./, ''); } catch { /* 没有外链 */ }
      const item = {
        url: sources.url,
        thumb: sources.thumb,
        title: String(pin.raw_text || boardTitle || '花瓣').slice(0, 80),
        width: Number(pin.file.width) || 0,
        height: Number(pin.file.height) || 0,
        author,
        authorUrl,
        pageUrl: `https://huaban.com/pins/${pinId}`,
        sourceUrl: String(pin.link || '').trim(),
        tags: tagList([boardTitle, sourceHost, ...hashtags].filter(Boolean)),
        ...(boardTitle ? { board: boardTitle } : {}),
        ...(hashtags.length ? { hashtags } : {}),
        ...(sourceHost ? { sourceHost } : {}),
      };
      return {
        items: [item], skipped: [],
        title: item.title, author: author || '花瓣', authorUrl,
        cover: item.url, source: target, rendition: 'original',
      };
    }
    let q = '';
    if (!boardId) {
      try { q = new URL(target).searchParams.get('q') || ''; } catch { /* 交给下面的报错 */ }
    }
    // 作者主页：/用户名、/u/数字、/用户名/boards 都归到「画板列表」这一层。
    // 这一层只返回画板卡片（不展开成几百张图），点某块画板再走一次解析取它的图片。
    if (!boardId && !q) {
      let mine = '';
      try { mine = new URL(target).pathname.split('/').filter(Boolean).slice(0, 2).join('/'); } catch { /* 非法 URL 走下面的报错 */ }
      if (mine === 'me/boards' || mine === 'me/following') {
        return huabanMine(mine === 'me/boards' ? 'boards' : 'following', { signal, readJson });
      }
      // /u/数字、/user/数字、/user/用户名、/用户名 四种写法都归到「画板列表」这一层。
      let userRef = (target.match(/huaban\.com\/(?:u|user|users)\/([\w.-]+)/i) || [])[1] || '';
      if (!userRef) {
        let segs = [];
        try { segs = new URL(target).pathname.split('/').filter(Boolean); } catch { /* 非法 URL 走下面的报错 */ }
        if (segs.length && !HUABAN_RESERVED.has(segs[0].toLowerCase())) userRef = segs[0];
      }
      if (!userRef) {
        throw new Error('花瓣请粘作者主页（huaban.com/user/用户名）、画板（huaban.com/boards/数字）或搜索页（huaban.com/?q=关键词）');
      }
      const headers = { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://huaban.com/' };
      let user = null;
      let userId = userRef;
      if (/^\d+$/.test(userRef)) {
        try { const info = await readJson(`https://api.huaban.com/v3/users/${userRef}`, { headers, signal }); if (info && !info.err) user = info; } catch { /* 名字拿不到不影响画板列表 */ }
      } else {
        user = (await readProfile(userRef, { signal })).user;
        userId = String(user.user_id);
      }
      const boards = (await huabanBoards(userId, { headers, signal, readJson })).filter((board) => board.count > 0 || board.cover);
      if (!boards.length) throw new Error('这个花瓣用户没有公开画板（或画板都是空的）');
      const author = String(user?.username || '').trim();
      return {
        mode: 'boards',
        boards,
        items: [],
        skipped: [],
        title: author || '花瓣作者',
        author: author || '花瓣',
        cover: boards[0]?.cover || null,
        source: target,
        rendition: 'original',
        user: { id: String(userId), name: author, urlname: String(user?.urlname || userRef) },
      };
    }
    const headers = { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://huaban.com/' };
    // 分页两套参数，方向完全相反，别混用（都实测过）：
    //   · 画板 /v3/boards/{id}/pins：`limit=100` + `max=上一页最后一张 pin_id`；`page` 无效。
    //   · 搜索 /v3/search/pins：`per_page=100`（**不是 limit，limit 硬顶 20**）+ `page=页码`；
    //     `max` 在搜索接口上被完全忽略（传了永远回第一页），只有 page 会真的往后走。
    //     page 大约到 3 就翻不动了（再往后花瓣回退到同一批），靠下面的去重把它自然停住。
    const isSearch = !boardId;
    const perPage = 100;
    const pageLimit = Number.isFinite(maxItems)
      ? Math.max(1, Math.ceil(maxItems / perPage))
      : (isSearch ? 3 : 40);                    // 下载走全量：搜索约 300 张上限，画板给 40 页（868 张≈9 页）
    const items = [];
    const seen = new Set();                     // 搜索翻页会有重叠，按图片地址去重
    let added = 0;
    let boardTitle = boardId ? '' : q;
    let boardAuthor = '';
    let boardAuthorUrl = '';
    await listPager({
      initialState: { page: 0, cursor: '' }, maxPages: pageLimit,
      async fetchPage({ page, cursor }) {
        const api = boardId
          ? `https://api.huaban.com/v3/boards/${boardId}/pins?limit=100${cursor ? `&max=${cursor}` : ''}`
          : `https://api.huaban.com/v3/search/pins?q=${encodeURIComponent(q)}&per_page=100&page=${page + 1}`;
        const data = await readJson(api, { headers, signal });
        if (data && data.err) throw new Error(`花瓣接口返回错误：${data.msg || data.err}（画板可能需要登录或已删除）`);
        return data;
      },
      consume(data, { page }) {
        const list = Array.isArray(data?.pins) ? data.pins : [];
        added = 0;
        if (!list.length) return;
        if (page === 0 && data.board) {
          if (data.board.title) boardTitle = data.board.title;
          // 画板响应里带 board.user（user_id / username / urlname）—— 画板里的图都是这个作者，
          // 一次就能给全部 items 填上作者名与主页，不用逐张去查。
          const bu = data.board.user;
          if (bu && bu.user_id) {
            boardAuthor = String(bu.username || '').trim();
            boardAuthorUrl = bu.urlname ? `https://huaban.com/user/${bu.urlname}` : `https://huaban.com/user/${bu.user_id}`;
          }
        }
        for (const pin of list) {
          const file = pin && pin.file;
          if (!file || (file.type && !/^image\//.test(String(file.type)))) continue;
          const pinUser = pin.user || null;
          const pinAuthor = String(pinUser?.username || '').trim();
          const pinAuthorUrl = pinUser?.urlname
            ? `https://huaban.com/user/${pinUser.urlname}`
            : pinUser?.user_id ? `https://huaban.com/user/${pinUser.user_id}` : '';
          const image = huabanImageUrl(file);
          if (!image || seen.has(image)) continue;
          seen.add(image);
          // 首选签名原图，裸路径与缩放档按顺序兜底：花瓣抓得急会限流（HTTP 567），
          // 老图片的原图也可能只剩缩放档可用 —— 一条地址一旦取不到，这张图就永远缺一块。
          const sources = huabanImageCandidates(file);
          // 花瓣没有 tags 接口，但「分类 / 关联信息」能当标签的不少：
          //   · boardTitle        —— 画板名（明确的主题分类，如「UI 灵感」）
          //   · raw_text 里的 #话题 —— 作者自己打的标签
          //   · link 的域名        —— 图片出处（instagram / 个人站…），算关联来源
          const hashtags = String(pin.raw_text || '').match(/(?:^|\s)#([^\s#@]+)/g) || [];
          const rawTagText = hashtags.map((t) => t.trim().replace(/^#/, ''));
          const sourceHost = (() => { try { return new URL(String(pin.link || '')).hostname.replace(/^www\./, ''); } catch { return ''; } })();
          const tags = tagList([boardTitle, sourceHost, ...rawTagText].filter(Boolean));
          items.push({
            url: sources.url,
            // 缩略图变体：CDN 认 `_fw480`（原图 1.7MB → 173KB），图片墙几十张才不会一次拉几百 MB。
            // 只用于预览，下载与放大仍走上面的原图 url。
            thumb: sources.thumb,
            title: String(pin.raw_text || boardTitle || '花瓣').slice(0, 80),
            width: Number(file.width) || 0,
            height: Number(file.height) || 0,
            // 每张 pin 自带完整 user（user_id / username / urlname），所以逐张给作者名与主页：
            // 搜索结果的图来自不同作者，只靠 board.user 那一层会全是空的。
            // 主页用 urlname（huaban.com/user/cxgood）而不是数字 id —— 数字 id 虽然能解析出画板，
            // 但地址栏里不是用户认识的那个链接，复制出去也没法直接用。
            author: pinAuthor || boardAuthor,
            authorUrl: pinAuthorUrl || boardAuthorUrl,
            pageUrl: pin.pin_id ? `https://huaban.com/pins/${pin.pin_id}` : '',
            sourceUrl: String(pin.link || '').trim(),
            tags,
            // 与 tags 同一批信息，但保留原始形态：画板名是用户自己分的类，最接近人工标签；
            // 打标提示词要用「画板 + 话题 + 出处」，混进 tags 数组后就分不清哪个是哪个了。
            ...(boardTitle ? {board: boardTitle} : {}),
            ...(rawTagText.length ? {hashtags: rawTagText} : {}),
            ...(sourceHost ? {sourceHost} : {}),
          });
          added++;
          if (items.length >= maxItems) break;
        }
      },
      onPage: () => onProgress?.(plan()),
      isLimitReached: () => items.length >= maxItems,
      nextState(data, { page, cursor }) {
        if (!added) return null;
        if (isSearch) return { page: page + 1, cursor };
        const list = Array.isArray(data?.pins) ? data.pins : [];
        const next = String(list.at(-1)?.pin_id || '');
        return next && next !== cursor && list.length >= perPage ? { page: page + 1, cursor: next } : null;
      },
    });
    if (!items.length) {
      throw new Error(isSearch
        ? `花瓣没有搜到「${q}」的图片（换个关键词试试，或直接在花瓣网页确认有结果）`
        : '花瓣这个画板里没有可抓取的图片（可能是空的私有画板）');
    }
    // 一批图只记一个作者：画板本来就是一个人的，搜索则可能混着几十个作者 —— 那种情况顶层留空，
    // 每张图自己的 author/authorUrl 仍然完整（info.json 的 images[] 会逐张记下来）。
    function plan() {
      const urls = [...new Set(items.map((item) => item.authorUrl || '').filter(Boolean))];
      const soleUrl = urls.length === 1 ? urls[0] : '';
      const soleAuthor = soleUrl ? String(items.find((item) => item.authorUrl === soleUrl)?.author || '') : '';
      return {
        items, skipped: [],
        title: boardTitle || '花瓣',
        author: boardAuthor || soleAuthor || '花瓣',
        authorUrl: boardAuthorUrl || soleUrl,
        cover: items[0].url, source: target, rendition: 'original',
      };
    }
    return plan();
  },
};

// ---------- 摄影三站：Pexels / Flickr / 500px ----------
// 三家网页版对脚本都不友好（Pexels 页面直接 403、500px 页面是客户端渲染、Flickr 列表懒加载），
// 但都有自己的「网页端正在用」的 JSON 通道，且都不需要用户去申请 API key：
//   · Pexels  /en-us/api/v3/...        + 请求头 secret-key（网页端内置的公开 key，不是 api.pexels.com 的用户 key）
//   · Flickr  /services/rest           + api_key 从页面 HTML 现抓（硬编码的 key 会过期，实测已过期）
//   · 500px   api-neo.500px.com/graphql + x-500px-platform / x-500px-device-id 伪装头（缺了就 400/403）
// 图片直链三站都能直接下载（CDN 不校验 Referer）；缩略图各取小档，别把几十 MB 原图塞进图片墙。

const PEXELS_ORIGIN = 'https://www.pexels.com';
const PEXELS_API = `${PEXELS_ORIGIN}/en-us/api/v3`;
/** 网页端内置的公开 secret-key（不是 api.pexels.com 的用户 API key；失效时从页面 HTML 里再抓一个）。 */
const PEXELS_WEB_KEY = 'H2jk9uKnhRmL6WPwh89zBezWvr';
const pexelsJson = (path, signal) => fetchJson(`${PEXELS_API}${path}`, {
  headers: { 'User-Agent': UA, 'secret-key': PEXELS_WEB_KEY, Referer: `${PEXELS_ORIGIN}/`, Accept: 'application/json' },
  signal,
});
/** pexels 的 URL 里，slug 后面那串数字才是 id（@用户名-{id} 同理，末尾数字是用户 id，不是作品 id）。 */
const pexelsTrailingId = (s) => (String(s || '').match(/(\d{4,})\/?$/)?.[1] || '');
function pexelsItem(a) {
  const img = a.image || {};
  const who = a.user || {};
  const id = Number(a.id) || 0;
  // 摄影师主页地址是 /@{slug}/，而 slug 本身通常已经带上了末尾的 -{用户id}，别再拼一次（会变成 -2572136-2572136）。
  const slug = String(who.slug || who.username || '').replace(new RegExp(`-${who.id}$`), '');
  return {
    // download_link 是「原始尺寸 jpg」，large 只有 w=1440，别混用。
    url: img.download_link || `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?cs=srgb&fm=jpg`,
    thumb: img.medium || img.small || '',
    title: a.alt || a.title || `Pexels #${id}`,
    width: Number(a.width) || 0,
    height: Number(a.height) || 0,
    author: [who.first_name, who.last_name].filter(Boolean).join(' ') || who.username || '',
    authorUrl: who.id && slug ? `${PEXELS_ORIGIN}/@${slug}-${who.id}/` : '',
    pageUrl: a.slug ? `${PEXELS_ORIGIN}/photo/${a.slug}-${id}/` : `${PEXELS_ORIGIN}/photo/${id}/`,
    tags: tagList(a.tags, { max: 12 }),
  };
}
const resolvePexels = {
  id: 'pexels',
  label: 'Pexels 摄影图库',
  client: 'pexels',
  search: true,
  async resolve({ url }, { signal, maxItems = Infinity, readJson = pexelsJson, onProgress } = {}) {
    const raw = String(url || '').trim();
    let keyword = raw && !/^https?:\/\//i.test(raw) ? raw : '';
    let userId = '';
    let photoId = '';
    if (!keyword) {
      let u;
      try { u = new URL(raw); } catch { throw new Error('无法识别的 Pexels 链接'); }
      const seg = u.pathname.split('/').filter(Boolean);
      const head = seg[0] || '';
      // 图片解析器收到视频链接：转给视频解析，别回「找不到摄影师或作品编号」。
      // 两个 id 共用 pexels.com 域名，粘链接时命中的必然是图片站这一条。
      if (head === 'video' || head === 'videos') return resolvePexelsVideo.resolve({ url: raw }, { signal, maxItems });
      if (head === 'photo' || head === 'photos') photoId = pexelsTrailingId(seg[1] || '');
      else if (head.startsWith('@')) userId = pexelsTrailingId(head);
      // 搜索页 /search/landscape/ 也当关键词处理，省得让用户再手打一遍。
      else if (head === 'search' && seg[1]) keyword = decodeURIComponent(seg[1]).replace(/-/g, ' ');
      else if (/^\d+$/.test(head)) userId = head;
    }

    // 单张作品
    if (photoId) {
      const j = await readJson(`/photos/${photoId}`, signal);
      const it = j && j.data && j.data.attributes;
      if (!it) throw new Error('Pexels 没有返回这张作品（链接里的作品号可能不对）');
      return { items: [pexelsItem(it)], skipped: [], title: it.alt || `Pexels #${photoId}`, author: pexelsItem(it).author || 'Pexels', cover: pexelsItem(it).url, source: raw, rendition: 'original' };
    }

    // 摄影师主页 / 关键词搜索：都是「同一套列表结构 + 分页」
    if (!keyword && !userId) {
      throw new Error('Pexels 这串链接里找不到摄影师或作品编号；请粘摄影师主页（/@名字-数字/）或作品页（/photo/…-数字/），或直接输入关键词搜索');
    }
    const items = [];
    const seen = new Set();
    let total = Infinity;
    const base = keyword
      ? `/search/photos?query=${encodeURIComponent(keyword)}&per_page=80`
      : `/users/${userId}/photos?per_page=80`;
    // Unlike Civitai's do/while, a zero limit must not issue the first request.
    if (items.length < maxItems) await listPager({
      initialState: 1, maxPages: MAX_PAGES, partialOnError: true,
      fetchPage: page => readJson(`${base}&page=${page}`, signal),
      consume(j) {
        const list = (j && j.data) || [];
        if (!list.length) return;
        total = Number(j.pagination && j.pagination.total_results) || total;
        for (const row of list) {
          const a = row.attributes || {};
          // 摄影师接口会混进 status:'rejected' 的非公开作品，别让它们进图片墙。
          if (a.status && a.status !== 'approved') continue;
          if (!a.id || seen.has(a.id)) continue;
          seen.add(a.id);
          items.push(pexelsItem(a));
          if (items.length >= maxItems) break;
        }
      },
      onPage: () => onProgress?.(plan()),
      isLimitReached: () => items.length >= maxItems,
      nextState(j, page) {
        if (!j?.data?.length) return null;
        const pages = Number(j.pagination && j.pagination.total_pages) || 1;
        return page >= pages || page * 80 >= total ? null : page + 1;
      },
    });
    if (!items.length) throw new Error(keyword ? `Pexels 没有搜到「${keyword}」的图片` : '这个 Pexels 摄影师主页没有公开作品');
    function plan() { return {
      items, skipped: [],
      title: keyword ? `Pexels · ${keyword}` : `Pexels · ${items[0].author || userId}`,
      author: keyword ? 'Pexels' : (items[0].author || 'Pexels'),
      cover: items[0]?.thumb||items[0]?.url||'', source: raw, rendition: 'original',
    }; }
    return plan();
  },
};

// ---------- 视频四站：Pexels / Coverr / Civitai / Pixabay ----------
//
// 视频与图片复用的是同一条链路：`/api/picture-site/resolve` → 前端瀑布流（pictureCardHtml 早已支持
// <video> 卡，小红书与 Civitai 的 mp4 一直走这套）→ 下载进本地库。所以这里只做「把各站的视频清单
// 归一成同一个 item 形状」，不新开端点、不新开卡片渲染。
//
// 归一后的字段约定（前端按这三个判断，缺一不可）：
//   type:'video'  → 卡片渲染成 <video> 而不是 <img>
//   play          → 预览播放源（低档，别拿 4K 当封面播）
//   url           → 下载用的原片直链
//
// 四站里三个不需要 key：Pexels 网页端内置公开 secret-key、Coverr 是自家搜索代理、Civitai 公开 API。
// Pixabay 要官方免费 key，没填时明确报错，不去撞它的 Cloudflare 页面（那会被判成「站点故障」）。

const COVERR_ORIGIN = 'https://coverr.co';
const COVERR_CDN = 'https://cdn.coverr.co/videos';

/** 视频卡片稳定 id：前端 pid 用于瀑布流复用与选中，缺了会导致整屏重绘。 */
const videoPid = (site, id) => (id ? `${site}-${id}` : '');

function pexelsVideoItem(a) {
  const v = a.video || {};
  const who = a.user || {};
  const id = Number(a.id) || 0;
  const files = (Array.isArray(v.video_files) ? v.video_files : []).filter(f => f && f.link && /mp4/i.test(f.file_type || ''));
  const byArea = (x, y) => (Number(x.width) || 0) * (Number(x.height) || 0) - (Number(y.width) || 0) * (Number(y.height) || 0);
  const best = files.slice().sort(byArea).pop();          // 下载：最大档
  const light = files.slice().sort(byArea)[0];            // 播放：最小档，封面别再拉几十 MB
  const slug = String(who.slug || who.username || '').replace(new RegExp(`-${who.id}$`), '');
  return {
    type: 'video',
    url: (best && best.link) || v.src || v.preview_src || '',
    play: (light && light.link) || v.preview_src || v.src || '',
    thumb: (v.thumbnail && (v.thumbnail.medium || v.thumbnail.small)) || '',
    title: a.title || a.description || `Pexels 视频 #${id}`,
    width: Number(a.width) || 0,
    height: Number(a.height) || 0,
    duration: Number(a.duration) || 0,
    author: [who.first_name, who.last_name].filter(Boolean).join(' ') || who.username || '',
    authorUrl: who.id && slug ? `${PEXELS_ORIGIN}/@${slug}-${who.id}/` : '',
    pageUrl: a.slug ? `${PEXELS_ORIGIN}/video/${a.slug}-${id}/` : `${PEXELS_ORIGIN}/video/${id}/`,
    tags: tagList(a.tags, { max: 12 }),
    pid: videoPid('pexelsv', id),
  };
}

/**
 * 翻一页视频清单（列表 / 搜索 / 用户主页共用同一套响应结构）。
 * maxItems 只用来让分页循环提前收手，不影响接口自己的每页大小。
 */
async function pexelsVideoList(base, signal, maxItems = Infinity) {
  const items = [];
  const seen = new Set();
  for (let page = 1; page <= MAX_PAGES && items.length < maxItems; page++) {
    let j;
    try { j = await pexelsJson(`${base}&page=${page}`, signal); }
    catch (e) { if (page === 1) throw e; break; }
    const list = (j && j.data) || [];
    if (!list.length) break;
    for (const row of list) {
      const a = row.attributes || row;
      // 用户主页接口会混进 status:'rejected' 的非公开作品。
      if (a.status && a.status !== 'approved') continue;
      if (!a.id || seen.has(a.id)) continue;
      seen.add(a.id);
      const item = pexelsVideoItem(a);
      if (!item.url) continue;
      items.push(item);
      if (items.length >= maxItems) break;
    }
    const pages = Number(j.pagination && j.pagination.total_pages) || 1;
    if (page >= pages) break;
  }
  return items;
}

/**
 * Pexels 单条视频的真实 mp4 直链：/download/video/{id}/ 会 302 到 videos.pexels.com/video-files/…
 * 只取 Location 不下载媒体本身；跟随重定向的话会白白把整个 mp4 读进内存。
 * 拿不到（404 / 下架）返回 ''，交给调用方退回搜索认领。
 */
async function pexelsVideoDirect(id, signal) {
  try {
    const res = await fetch(`https://www.pexels.com/download/video/${encodeURIComponent(id)}/`, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: { 'User-Agent': UA, Referer: 'https://www.pexels.com/' },
    });
    try { await res.body.cancel(); } catch { /* 只要头，body 不读 */ }
    const location = res.headers.get('location') || '';
    return /\.mp4(\?|$)/i.test(location) ? location : '';
  } catch { return ''; }
}

const resolvePexelsVideo = {
  id: 'pexels-video',
  label: 'Pexels 视频',
  client: 'pexels',
  search: true,
  async resolve({ url }, { signal, maxItems = Infinity } = {}) {
    const raw = String(url || '').trim();
    let keyword = raw && !/^https?:\/\//i.test(raw) ? raw : '';
    let userId = '';
    let videoId = '';
    if (!keyword && raw) {
      let u;
      try { u = new URL(raw); } catch { throw new Error('无法识别的 Pexels 链接'); }
      const seg = u.pathname.split('/').filter(Boolean);
      const head = seg[0] || '';
      if (head === 'video' || head === 'videos') videoId = pexelsTrailingId(seg[1] || '');
      else if (head.startsWith('@')) userId = pexelsTrailingId(head);
      else if (head === 'search' && seg[1]) keyword = decodeURIComponent(seg[1]).replace(/-/g, ' ');
      else if (/^\d+$/.test(head)) userId = head;
    }
    // 单条视频：/video/{slug}-{id}/
    if (videoId) {
      // 单条没有可用接口（/v3/videos/{id} 307 到 v2 后 404；视频页 HTML 对 Node 直连回 403），
      // 但 /download/video/{id}/ 会 302 到真实 mp4：Location 就是可播放、可下载的直链，
      // 文件名里还带 _宽_高_fps。这条比「按 slug 搜一次再认领」稳得多（那个常常搜不到）。
      const direct = await pexelsVideoDirect(videoId, signal);
      if (direct) {
        const slug = (raw.match(/\/videos?\/([^/]+?)(?:-\d+)?\/?$/) || [])[1] || '';
        const words = decodeURIComponent(slug).replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim();
        const size = direct.match(/_(\d+)_(\d+)_/) || [];
        const item = {
          type: 'video',
          url: direct,
          play: direct,
          // 封面走 Pexels 图床的固定命名；个别素材没有就是裂图，卡片仍能播。
          thumb: `https://images.pexels.com/videos/${videoId}/pexels-photo-${videoId}.jpeg`,
          title: words || `Pexels 视频 #${videoId}`,
          width: Number(size[1]) || 0,
          height: Number(size[2]) || 0,
          duration: 0,
          author: '',
          authorUrl: '',
          pageUrl: raw,
          tags: [],
          pid: videoPid('pexelsv', videoId),
        };
        return { items: [item], skipped: [], title: item.title, author: 'Pexels', cover: item.thumb, source: raw, rendition: 'original' };
      }
      // 下架 / 改地址时退回「按 slug 搜一次，再按 id 认领」；认不到就明说，
      // 别把搜索第一条当成「你粘的那条」——用户会以为解析错了内容。
      const slug = (raw.match(/\/videos?\/([^/]+?)-\d+\/?$/) || [])[1] || '';
      const words = slug.replace(/-/g, ' ');
      const found = await pexelsVideoList(`/search/videos?query=${encodeURIComponent(words || String(videoId))}&per_page=80`, signal, 80);
      const hit = found.find(item => item.pid === videoPid('pexelsv', videoId));
      if (!hit) {
        throw new Error(`Pexels 这条视频取不到播放源（可能已下架或改了地址）。`
          + '请在「视频」模式里输关键词搜索，或粘摄影师主页（/@名字-编号）。');
      }
      return { items: [{ ...hit, pageUrl: raw }], skipped: [], title: hit.title, author: hit.author || 'Pexels', cover: hit.thumb, source: raw, rendition: 'original' };
    }
    const base = keyword
      ? `/search/videos?query=${encodeURIComponent(keyword)}&per_page=80`
      : userId ? `/users/${userId}/videos?per_page=80` : '/videos?per_page=80';
    const items = await pexelsVideoList(base, signal, maxItems);
    if (!items.length) {
      throw new Error(keyword ? `Pexels 没有搜到「${keyword}」的视频` : 'Pexels 视频流这次没有返回内容，稍后重试');
    }
    return {
      items, skipped: [],
      title: keyword ? `Pexels 视频 · ${keyword}` : `Pexels 视频 · ${items[0].author || '热门'}`,
      author: keyword ? 'Pexels' : (items[0].author || 'Pexels'),
      cover: items[0].thumb, source: raw, rendition: 'original',
    };
  },
};

function coverrItem(h) {
  const base = String(h.base_filename || '');
  // Coverr 的直链是固定命名 {base}/{1080p|720p}.mp4：540p 实测 404，所以别往下探。
  const highest = Number(h.max_height) || 0;
  const download = highest >= 1080 ? '1080p' : '720p';
  return {
    type: 'video',
    url: base ? `${COVERR_CDN}/${base}/${download}.mp4` : '',
    play: base ? `${COVERR_CDN}/${base}/720p.mp4` : '',
    thumb: h.thumbnail || h.poster || '',
    title: h.title || h.description || 'Coverr 视频',
    width: Number(h.max_width) || 0,
    height: highest,
    duration: Math.round(Number(h.duration) || 0),
    author: 'Coverr',
    authorUrl: '',
    pageUrl: h.id ? `${COVERR_ORIGIN}/videos/${h.id}` : '',
    tags: Array.isArray(h.tags) ? h.tags.filter(t => typeof t === 'string' && t).slice(0, 12) : [],
    pid: videoPid('coverr', h.id || base),
  };
}

const resolveCoverr = {
  id: 'coverr',
  label: 'Coverr 视频',
  client: 'coverr',
  search: true,
  async resolve({ url }, { signal, maxItems = Infinity } = {}) {
    const raw = String(url || '').trim();
    let keyword = raw && !/^https?:\/\//i.test(raw) ? raw : '';
    let onlyId = '';
    if (!keyword && raw) {
      let u;
      try { u = new URL(raw); } catch { throw new Error('无法识别的 Coverr 链接'); }
      const seg = u.pathname.split('/').filter(Boolean);
      // /videos/{id}：单条素材。站点没有单条接口，走搜索流后按 id 收窄。
      if ((seg[0] === 'videos' || seg[0] === 'video') && seg[1]) onlyId = seg[1];
    }
    const items = [];
    const seen = new Set();
    // page 从 0 开始（站点自己的约定），空关键词 = 热门流。
    for (let page = 0; page < MAX_PAGES && items.length < maxItems; page++) {
      let j;
      try {
        j = await fetchJson(`${COVERR_ORIGIN}/api/videos?query=${encodeURIComponent(keyword)}&page=${page}`, {
          headers: { 'User-Agent': UA, Accept: 'application/json', Referer: `${COVERR_ORIGIN}/` },
          signal,
        });
      } catch (e) { if (page === 0) throw e; break; }
      const hits = Array.isArray(j.hits) ? j.hits : [];
      if (!hits.length) break;
      for (const h of hits) {
        if (h.state && h.state !== 'published') continue;
        if (h.is_premium) continue;                       // 付费素材不能下载，别摆出来当免费
        const item = coverrItem(h);
        if (!item.url || seen.has(item.pid)) continue;
        if (onlyId && String(h.id) !== String(onlyId) && String(h.base_filename) !== String(onlyId)) continue;
        seen.add(item.pid);
        items.push(item);
        if (items.length >= maxItems) break;
      }
      if (onlyId && items.length) break;
      const pages = Number(j.pages) || 1;
      if (page + 1 >= pages) break;
    }
    if (!items.length) {
      throw new Error(onlyId ? 'Coverr 上没有找到这条视频（可能已下架或改地址）'
        : keyword ? `Coverr 没有搜到「${keyword}」的视频` : 'Coverr 这次没有返回视频，稍后重试');
    }
    return {
      items, skipped: [],
      title: keyword ? `Coverr · ${keyword}` : 'Coverr · 热门视频',
      author: 'Coverr', cover: items[0].thumb, source: raw, rendition: 'original',
    };
  },
};

const resolveCivitaiVideo = {
  id: 'civitai-video',
  label: 'Civitai 视频',
  client: 'civitai',
  // images API 没有关键词维度（只有 username / modelId / postId），所以只能浏览与作者页。
  search: false,
  async resolve({ url }, { signal, maxItems = Infinity } = {}) {
    const raw = String(url || '').trim();
    if (raw && !/^https?:\/\//i.test(raw)) {
      throw new Error('Civitai 视频不支持关键词搜索：粘作者主页（civitai.com/user/名字）或直接回车看最新视频');
    }
    let user = '';
    try {
      const u = new URL(raw);
      const seg = u.pathname.split('/').filter(Boolean);
      const head = seg[0] || '';
      // 站点自己的固定路径段不能当用户名：/videos、/images、/posts、/models 都是栏目页。
      // 漏了这层，粘 civitai.com/videos 会变成「用户名 videos 没有公开视频」。
      const reserved = new Set(['videos', 'video', 'images', 'image', 'posts', 'post', 'models', 'model', 'api', 'tags', 'search']);
      if (head === 'user' || head === 'users') user = seg[1] || '';
      else if (head && !reserved.has(head)) user = head;
      else user = u.searchParams.get('username') || '';
    } catch { /* 不带用户名 = 公开最新视频流 */ }
    const items = [];
    const seen = new Set();
    let cursor = '';
    for (let page = 0; page < MAX_PAGES && items.length < maxItems; page++) {
      const api = `https://civitai.com/api/v1/images?limit=100&type=video&nsfw=None&sort=Newest`
        + `${user ? `&username=${encodeURIComponent(user)}` : ''}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      let data;
      try { data = await fetchJson(api, { headers: { 'User-Agent': UA, Referer: 'https://civitai.com/' }, signal }); }
      catch (e) { if (page === 0) throw e; break; }
      const list = Array.isArray(data.items) ? data.items : [];
      if (!list.length) break;
      for (const it of list) {
        if (it.type !== 'video' && !/\.(mp4|webm)(\?|$)/i.test(String(it.url || ''))) continue;
        if (!it.url || seen.has(it.id)) continue;
        seen.add(it.id);
        // 原片是 original=true，预览换成 450 宽转码（同名可变裁剪）；缩略图对象优先，没有就用原片。
        const small = String(it.url).replace('/original=true/', '/width=450/');
        const thumb = (it.thumbnail && (it.thumbnail.url || it.thumbnail)) || '';
        const stats = it.stats || {};
        const tags = tagList([
          ...((it.meta && (Array.isArray(it.meta.tags) ? it.meta.tags : [])) || []),
          it.baseModel || '', it.username || '',
        ], { max: 12 });
        items.push({
          type: 'video',
          url: it.url,
          play: small !== it.url ? small : '',
          thumb: String(thumb),
          title: (stats && stats.reactionCount) ? `Civitai 视频 · ♥ ${stats.reactionCount}` : 'Civitai 视频',
          width: Number(it.width) || 0,
          height: Number(it.height) || 0,
          duration: 0,
          author: it.username || '',
          authorUrl: it.username ? `https://civitai.com/user/${encodeURIComponent(it.username)}` : '',
          pageUrl: it.postId ? `https://civitai.com/posts/${it.postId}` : (it.id ? `https://civitai.com/images/${it.id}` : ''),
          tags,
          pid: videoPid('civitai', it.id),
        });
        if (items.length >= maxItems) break;
      }
      cursor = (data.metadata && data.metadata.nextCursor) || '';
      if (!cursor) break;
    }
    if (!items.length) {
      throw new Error(user ? `Civitai 用户「${user}」没有公开视频` : 'Civitai 这次没有返回视频，稍后重试');
    }
    return {
      items, skipped: [],
      title: user ? `Civitai 视频 · ${user}` : 'Civitai · 最新视频',
      author: user || 'Civitai', cover: items[0].thumb, source: raw, rendition: 'original',
    };
  },
};

/**
 * Pixabay 视频：官方 API 需要免费 key（注册即得），网页端有 Cloudflare 挑战，
 * 硬抓页面会被判成「站点故障」，所以没 key 时直接讲清楚要做什么。
 * key 的来源顺序：环境变量 PIXABAY_API_KEY > 平台设置里的 pixabayKey。
 */
function pixabayItem(h) {
  const v = h.videos || {};
  const pick = ['large', 'medium', 'small', 'tiny'].map(k => v[k]).find(x => x && x.url) || {};
  const best = ['large', 'medium', 'small', 'tiny'].map(k => v[k]).filter(x => x && x.url)
    .sort((a, b) => (Number(b.width) || 0) * (Number(b.height) || 0) - (Number(a.width) || 0) * (Number(a.height) || 0))[0] || pick;
  return {
    type: 'video',
    url: best.url || '',
    play: (v.small || v.tiny || pick || {}).url || best.url || '',
    thumb: best.thumbnail || (v.tiny || {}).thumbnail || '',
    title: h.tags || `Pixabay 视频 #${h.id || ''}`,
    width: Number(best.width) || 0,
    height: Number(best.height) || 0,
    duration: Number(h.duration) || 0,
    author: h.user || '',
    authorUrl: h.user ? `https://pixabay.com/users/${encodeURIComponent(h.user)}/` : '',
    pageUrl: h.pageURL || '',
    tags: tagList(h.tags),
    pid: videoPid('pixabay', h.id),
  };
}

function resolvePixabayVideoKey() {
  const fromEnv = String(process.env.PIXABAY_API_KEY || '').trim();
  return fromEnv || '';
}

const resolvePixabayVideo = {
  id: 'pixabay-video',
  label: 'Pixabay 视频',
  client: 'pixabay',
  search: true,
  async resolve({ url }, { signal, maxItems = Infinity, apiKey = '' } = {}) {
    const key = String(apiKey || '').trim() || resolvePixabayVideoKey();
    if (!key) {
      throw new Error('Pixabay 视频需要免费 API key：到 pixabay.com/api/docs 注册后，把 key 填进 设置 → 平台模块 的 Pixabay 视频卡片（或设环境变量 PIXABAY_API_KEY）');
    }
    const raw = String(url || '').trim();
    const keyword = raw && !/^https?:\/\//i.test(raw) ? raw : '';
    // 粘的具体页面也当关键词处理：Pixabay 视频页没有可稳定复用的单条接口。
    let query = keyword;
    if (!query && raw) {
      try {
        const seg = new URL(raw).pathname.split('/').filter(Boolean);
        const at = seg.indexOf('videos');
        if (at >= 0 && seg[at + 1] && seg[at + 1] !== 'search') query = decodeURIComponent(seg[at + 1]).replace(/-/g, ' ');
      } catch { /* 落到空关键词 = 编辑精选 */ }
    }
    const items = [];
    const seen = new Set();
    for (let page = 1; page <= MAX_PAGES && items.length < maxItems; page++) {
      const api = `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}`
        + `&q=${encodeURIComponent(query)}&per_page=100&page=${page}&safesearch=true`;
      let data;
      try { data = await fetchJson(api, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal }); }
      catch (e) { if (page === 1) throw e; break; }
      const hits = Array.isArray(data.hits) ? data.hits : [];
      if (!hits.length) break;
      for (const h of hits) {
        if (!h.id || seen.has(h.id)) continue;
        seen.add(h.id);
        const item = pixabayItem(h);
        if (!item.url) continue;
        items.push(item);
        if (items.length >= maxItems) break;
      }
      if (page * 100 >= (Number(data.totalHits) || 0)) break;
    }
    if (!items.length) throw new Error(query ? `Pixabay 没有搜到「${query}」的视频` : 'Pixabay 这次没有返回视频');
    return {
      items, skipped: [],
      title: query ? `Pixabay 视频 · ${query}` : 'Pixabay · 编辑精选视频',
      author: 'Pixabay', cover: items[0].thumb, source: raw, rendition: 'original',
    };
  },
};

// Flickr：官方 REST API 要 api_key，但**网页端自己那个 key 就在页面 HTML 里**（32 位 hex），
// 直接现抓最稳；写死任何一个迟早过期（素材下载器里那个 c0c34b... 现在返回 "Key has expired"）。
// 作品列表、相册、关键词搜索、单图都能走 REST，比抠页面稳。
let flickrKeyCache = { at: 0, key: '' };
// 本机实测 api.flickr.com 的 /services/rest 整段被网关 502，但搜索页本身正常；
// 一旦接口 5xx 就短时改走网页解析，避免每次搜索都先等一次 502。
let flickrApiDownUntil = 0;
async function flickrApiKey(signal) {
  if (flickrKeyCache.key && Date.now() - flickrKeyCache.at < 30 * 60 * 1000) return flickrKeyCache.key;
  // 首页没有这个字段（随便抓一个 32 位 hex 会得到 "Key not found"），搜索页和用户页才有，所以固定拿搜索页。
  const r = await readPublic('https://www.flickr.com/search/?text=landscape', { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal, maxBytes: 6 * 1024 * 1024 });
  const html = r.body.toString('utf8');
  const key = (html.match(/(?:api_key|site_key|apiKey)["']?\s*[:=]\s*["']([a-f0-9]{32})/i) || [])[1] || '';
  if (!key) throw new Error('没能从 Flickr 页面取到可用的 api_key（站点可能改版）');
  flickrKeyCache = { at: Date.now(), key };
  return key;
}
async function flickrCall(method, params, signal) {
  if (Date.now() < flickrApiDownUntil) throw new Error('Flickr 接口暂不可用（已切换到网页搜索）');
  const key = await flickrApiKey(signal);
  const qs = new URLSearchParams({ method, api_key: key, format: 'json', nojsoncallback: '1', ...params });
  const j = await fetchJson(`https://api.flickr.com/services/rest/?${qs}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal });
  if (j && j.stat === 'fail') throw new Error(`Flickr 接口返回错误：${j.message || '未知原因'}`);
  return j;
}
/** 从搜索页的 modelExport 脚本里取出 JSON（按括号配对，字符串里的括号不算）。 */
function flickrModel(html) {
  const marker = html.indexOf('modelExport:');
  if (marker < 0) throw new Error('Flickr 搜索页缺少 modelExport 数据');
  const start = html.indexOf('{', marker);
  if (start < 0) throw new Error('Flickr 搜索页数据格式异常');
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return JSON.parse(html.slice(start, i + 1));
  }
  throw new Error('Flickr 搜索页数据不完整');
}
/** 接口被网关拦截时的搜索回退：直接解析搜索页内嵌的 25 条/页数据。 */
async function flickrWebSearch(keyword, { signal, maxItems = Infinity } = {}) {
  const items = [], seen = new Set(), perPage = 25;
  for (let page = 1; page <= MAX_PAGES && items.length < maxItems; page++) {
    const url = `https://www.flickr.com/search/?text=${encodeURIComponent(keyword)}&page=${page}`;
    const r = await readPublic(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal, maxBytes: 6 * 1024 * 1024 });
    const rows = flickrModel(r.body.toString('utf8'))?.main?.['search-photos-lite-models']?.[0]?.data?.photos?.data?._data || [];
    if (!rows.length) break;
    for (const row of rows) {
      const p = row?.data || {};
      if (!p.id || seen.has(p.id)) continue;
      seen.add(p.id);
      const sizes = p.sizes?.data || {};
      const pick = ['l', 'c', 'z', 'm', 'w'].map(k => sizes[k]?.data).find(Boolean) || {};
      const imageUrl = String(pick.url || pick.displayUrl || '').replace(/^\/\//, 'https://');
      if (!imageUrl) continue;
      const thumb = String(sizes.z?.data?.url || sizes.c?.data?.url || imageUrl).replace(/^\/\//, 'https://');
      items.push({
        url: imageUrl, thumb,
        title: p.title || `Flickr ${p.id}`,
        width: Number(pick.width) || 0,
        height: Number(pick.height) || 0,
        author: p.realname || p.username || '',
        authorUrl: p.pathAlias ? `https://www.flickr.com/photos/${p.pathAlias}/` : (p.ownerNsid ? `https://www.flickr.com/people/${p.ownerNsid}/` : ''),
        pageUrl: p.pathAlias ? `https://www.flickr.com/photos/${p.pathAlias}/${p.id}` : `https://www.flickr.com/photo.gne?id=${p.id}`,
        tags: [],
      });
      if (items.length >= maxItems) break;
    }
    if (rows.length < perPage) break;
  }
  if (!items.length) throw new Error(`Flickr 没有搜到「${keyword}」的图片`);
  return {
    items, skipped: [],
    title: `Flickr · ${keyword}`, author: 'Flickr',
    cover: items[0].thumb || items[0].url,
    source: `https://www.flickr.com/search/?text=${encodeURIComponent(keyword)}`,
    rendition: 'original',
  };
}
/** url_o 是原图（常 5–10MB），列表页一律用 url_z / url_c 当缩略图。 */
function flickrItem(p, fallbackOwner = '') {
  // 尺寸必须跟「实际选中的那个档位」对齐，原来固定用 width_l 会把 2048 的图报成 1024。
  const tiers = [
    ['url_o', 'width_o', 'height_o'],
    ['url_k', 'width_k', 'height_k'],
    ['url_h', 'width_h', 'height_h'],
    ['url_l', 'width_l', 'height_l'],
    ['url_z', 'width_z', 'height_z'],
    ['url_c', 'width_c', 'height_c'],
    ['url_m', 'width_m', 'height_m'],
  ];
  const hit = tiers.find(([u]) => p[u]);
  const url = hit ? p[hit[0]]
    : (p.server && p.id && p.secret ? `https://live.staticflickr.com/${p.server}/${p.id}_${p.secret}_b.jpg` : '');
  const owner = p.owner || '';
  // 链接一律用可读的 path_alias（/photos/nicointhebus/），没别名才退回 NSID 的 /people/{nsid}/。
  const slug = p.pathalias || p.path_alias || '';
  const authorUrl = slug ? `https://www.flickr.com/photos/${slug}/` : (owner ? `https://www.flickr.com/people/${owner}/` : '');
  return {
    url,
    thumb: p.url_z || p.url_c || p.url_m || url,
    title: p.title || `Flickr ${p.id}`,
    width: hit ? Number(p[hit[1]]) || 0 : 0,
    height: hit ? Number(p[hit[2]]) || 0 : 0,
    author: p.ownername || fallbackOwner || '',
    authorUrl,
    pageUrl: (slug || owner) ? `https://www.flickr.com/photos/${slug || owner}/${p.id}` : (p.id ? `https://www.flickr.com/photo.gne?id=${p.id}` : ''),
    // `extras=tags` 时 flickr 直接回一串空格分隔的标签（多词标签带引号），
    // 所以批量搜索路径不必再为每张图单独发一次 getInfo。
    tags: tagList(p.tags),
  };
}
const FLICKR_EXTRAS = 'url_o,url_k,url_h,url_l,url_c,url_z,url_m,original_format,owner_name,path_alias,date_upload,date_taken,tags';
/** 作品页自带尺寸表（sq…o 十几档，每档 url/width/height）。api.flickr.com 被网关整段拦掉时靠它出原图 ——
 *  搜索能出图、点开一张却下不来，是最难自证的那种故障，所以这条兜底必须有。 */
function flickrPhotoFromHtml(html, rawUrl, photoId) {
  const at = html.indexOf('"sizes":');
  if (at < 0) throw new Error('Flickr 作品页里没有尺寸表（站点可能改版）');
  const start = html.indexOf('{', at);
  let depth = 0, inString = false, escaped = false, end = -1;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) { end = i + 1; break; }
  }
  if (end < 0) throw new Error('Flickr 作品页尺寸表不完整');
  const sizes = JSON.parse(html.slice(start, end));
  const pickSize = key => {
    const s = sizes[key];
    const url = s && String(s.displayUrl || s.url || s.src || '').replace(/^\/\//, 'https://');
    return url ? { url, width: Number(s.width) || 0, height: Number(s.height) || 0 } : null;
  };
  const best = ['o', 'k', 'h', 'l', 'c', 'z', 'm', 'w', 'n', 's'].map(pickSize).find(Boolean);
  if (!best) throw new Error('Flickr 作品页里没有可下载的图片地址');
  const thumb = pickSize('z') || pickSize('m') || best;
  const meta = (name) => {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i'));
    return m ? m[1].replace(/&amp;/g, '&') : '';
  };
  const alias = (html.match(/"path_alias":"([^"]+)"/) || [])[1] || '';
  return {
    url: best.url,
    thumb: thumb.url,
    title: meta('og:title') || `Flickr ${photoId}`,
    width: best.width,
    height: best.height,
    author: (html.match(/"realname":"([^"]+)"/) || [])[1] || (html.match(/"username":"([^"]+)"/) || [])[1] || '',
    authorUrl: alias ? `https://www.flickr.com/photos/${alias}/` : '',
    pageUrl: rawUrl,
    tags: [],
  };
}

const resolveFlickr = {
  id: 'flickr',
  label: 'Flickr 摄影社区',
  client: 'flickr',
  search: true,
  async resolve({ url }, { signal, maxItems = Infinity, callApi = flickrCall, onProgress } = {}) {
    const raw = String(url || '').trim();
    const keyword = raw && !/^https?:\/\//i.test(raw) ? raw : '';
    let mode = keyword ? 'search' : 'user';
    let user = '';
    let setId = '';
    let photoId = '';
    let tagFilter = '';
    if (!keyword) {
      let u;
      try { u = new URL(raw); } catch { throw new Error('无法识别的 Flickr 链接'); }
      const seg = u.pathname.split('/').filter(Boolean);
      // 题材分类入口：/search/?tags=landscape —— Flickr 没有官方分类接口，但 photos.search
      // 的 tags 参数是原站浏览标签的正式通道（实测每个题材 8–11 万张），用它当分类筛选。
      if (seg[0] === 'search' && u.searchParams.get('tags')) {
        mode = 'tagsearch';
        tagFilter = String(u.searchParams.get('tags')).split(',').map(s => s.trim()).filter(Boolean).slice(0, 5).join(',');
      }
      // 形态：/photos/{作者}/、/people/{nsid}/、/photos/{作者}/albums/{相册id}、/photos/{作者}/{作品id}
      if (mode === 'tagsearch') { /* 题材分类已设好 mode，跳过下面的链接形态判定 */ }
      else if (seg[0] === 'photos' || seg[0] === 'people') {
        user = seg[1] || '';
        if (seg[2] === 'albums' || seg[2] === 'sets' || seg[2] === 'collections') {
          setId = seg[3] || '';
          // /photos/{作者}/albums/ 后面没有相册 id 时，就是这位摄影师的作品集首页 → 按作者主页处理，别当相册去查。
          mode = setId ? 'set' : 'user';
        }
        else if (/^\d{6,}$/.test(seg[2] || '')) { photoId = seg[2]; mode = 'photo'; }
      } else if (seg[0] === 'photo.gne') {
        photoId = u.searchParams.get('id') || '';
        mode = 'photo';
      } else if (seg[0] === 'p') {
        throw new Error('短链接 flic.kr/p/… 需要先展开；请把 flickr.com 的原始作品链接粘过来');
      } else if (!seg[0] || seg[0] === 'explore') {
        // 首页 / 探索页：这不是某个摄影师的主页，但要能出「推荐流」——
        // 切到 Flickr 平台时前端就靠它先铺一屏图，而不是留一块说明文字。
        mode = 'explore';
      } else if (seg[0]) {
        user = seg[0];         // 老式 /用户名/ 形态
      }
    }

    if (mode === 'photo') {
      let sizes;
      try {
        sizes = await callApi('flickr.photos.getSizes', { photo_id: photoId }, signal);
      } catch (e) {
        // REST 被网关拦（本机 api.flickr.com 整段回 HTML）：改读作品页自带的 sizes 表。
        let html;
        try {
          const r = await readPublic(raw, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal, maxBytes: 6 * 1024 * 1024 });
          html = r.body.toString('utf8');
        } catch (webErr) {
          throw new Error(`Flickr 这张作品取不到图片：${e.message}；网页兜底也失败（${webErr.message}）`);
        }
        const it = flickrPhotoFromHtml(html, raw, photoId);
        return { items: [it], skipped: [], title: it.title, author: it.author || 'Flickr', cover: it.url, source: raw, rendition: 'original' };
      }
      const arr = (sizes.sizes && sizes.sizes.size) || [];
      if (!arr.length) throw new Error('Flickr 没有返回这张作品的尺寸信息');
      const pick = (label) => arr.find((s) => s.label === label);
      const best = pick('Original') || pick('Large 2048') || pick('Large 1600') || pick('Large') || arr[arr.length - 1];
      const thumb = pick('Medium 640') || pick('Small 320') || best;
      let info = null;
      try { info = (await callApi('flickr.photos.getInfo', { photo_id: photoId }, signal)).photo; } catch { /* 没权限就只要图 */ }
      const it = {
        url: best.source,
        thumb: thumb.source,
        title: (info && info.title && info.title._content) || `Flickr ${photoId}`,
        width: Number(best.width) || 0,
        height: Number(best.height) || 0,
        author: (info && info.owner && (info.owner.realname || info.owner.username)) || '',
        authorUrl: (info && info.owner && (info.owner.path_alias || info.owner.nsid))
          ? (info.owner.path_alias ? `https://www.flickr.com/photos/${info.owner.path_alias}/` : `https://www.flickr.com/people/${info.owner.nsid}/`)
          : '',
        pageUrl: raw,
        tags: tagList(info?.tags?.tag),
      };
      return { items: [it], skipped: [], title: it.title, author: it.author || 'Flickr', cover: it.url, source: raw, rendition: 'original' };
    }

    // 作者名（path alias）→ NSID。
    // ⚠️ findByUsername 只认「用户名」，/photos/{path_alias}/ 里的别名它一律回 User not found；
    // 必须先走 urls.lookupUser（吃整个主页 URL，别名和 NSID 都认），失败再退回 findByUsername（用户直接输纯用户名时）。
    let nsid = /^\d+@N\d+$/.test(user) ? user : '';
    if (!nsid && mode !== 'search' && mode !== 'tagsearch' && mode !== 'explore') {
      if (!user) throw new Error('Flickr 链接里找不到作者，请粘摄影师主页或相册页');
      const tries = [];
      for (const slug of [user, decodeURIComponent(user)]) {
        if (!slug || tries.includes(slug)) continue;
        tries.push(slug);
        for (const home of [`https://www.flickr.com/photos/${slug}/`, `https://www.flickr.com/people/${slug}/`]) {
          try {
            const found = await callApi('flickr.urls.lookupUser', { url: home }, signal);
            nsid = (found.user && found.user.id) || '';
            if (nsid) break;
          } catch { /* 换下一个形态继续试 */ }
        }
        if (nsid) break;
      }
      if (!nsid) {
        try {
          const found = await callApi('flickr.people.findByUsername', { username: user }, signal);
          nsid = (found.user && found.user.nsid) || '';
        } catch (e) {
          if (mode === 'set') nsid = '';      // 相册接口只需要相册 id，作者查不到也能继续
          else throw new Error(`找不到这个 Flickr 用户（${user}）：${e.message}`);
        }
      }
      if (!nsid && mode !== 'set' && mode !== 'explore') throw new Error(`找不到这个 Flickr 用户（${user}），请确认主页地址是否正确`);
    }

    const items = [];
    const seen = new Set();
    const perPage = 100;
    if (items.length < maxItems) {
      try {
        await listPager({
          initialState: 1, maxPages: Infinity, partialOnError: true,
          async fetchPage(page) {
            const params = { per_page: String(perPage), page: String(page), extras: FLICKR_EXTRAS, safe_search: '1' };
            let method;
            if (mode === 'search') { method = 'flickr.photos.search'; params.text = keyword; params.sort = 'relevance'; }
            else if (mode === 'tagsearch') { method = 'flickr.photos.search'; params.tags = tagFilter; params.tag_mode = 'any'; params.sort = 'interestingness-desc'; }
            else if (mode === 'explore') {
              // 首页推荐：Flickr 的「有趣照片」公开流（无需用户身份），sort 就是站方算法。
              // 它不认 safe_search 参数，带上会被接口判成非法参数，所以这里删掉。
              method = 'flickr.interestingness.getList';
              delete params.safe_search;
            }
            else if (mode === 'set') { method = 'flickr.photosets.getPhotos'; params.photoset_id = setId; }
            else { method = 'flickr.people.getPhotos'; params.user_id = nsid; }
            try {
              return await callApi(method, params, signal);
            } catch (e) {
              if (page === 1 && mode === 'set') throw new Error(`这个相册取不到图（${setId}）：${e.message}；确认相册 id 正确且是公开相册`);
              throw e;
            }
          },
          consume(j) {
            const box = j.photos || j.photoset || {};
            const list = box.photo || [];
            if (!list.length) return;
            for (const p of list) {
              if (!p.id || seen.has(p.id)) continue;
              seen.add(p.id);
              items.push(flickrItem(p, user));
              if (items.length >= maxItems) break;
            }
          },
          onPage: () => onProgress?.(plan()),
          isLimitReached: () => items.length >= maxItems,
          nextState(j, page) {
            const box = j.photos || j.photoset || {};
            const list = box.photo || [];
            const pages = Number(box.pages) || 1;
            return !list.length || page >= pages || list.length < perPage ? null : page + 1;
          },
        });
      } catch (e) {
        if (mode !== 'search') throw e;
        if (Number(e?.status) >= 500 || /HTTP 5\d\d/.test(String(e?.message || ''))) flickrApiDownUntil = Date.now() + 10 * 60 * 1000;
        return flickrWebSearch(keyword, { signal, maxItems });
      }
    }
    if (!items.length) throw new Error(mode === 'search' ? `Flickr 没有搜到「${keyword}」的图片` : mode === 'tagsearch' ? `Flickr 没有找到「${tagFilter}」分类的作品` : mode === 'explore' ? 'Flickr 首页推荐流暂时取不到（接口可能限流），稍后再试或直接粘作品页链接' : '这个 Flickr 页面没有公开作品');
    function plan() { return {
      items, skipped: [],
      title: mode === 'search' ? `Flickr · ${keyword}` : mode === 'tagsearch' ? `Flickr · ${tagFilter.replace(/,/g, ' / ')}` : mode === 'explore' ? 'Flickr · 探索推荐' : `Flickr · ${user || nsid}`,
      author: mode === 'search' || mode === 'tagsearch' || mode === 'explore' ? 'Flickr' : (items[0].author || user || 'Flickr'),
      cover: items[0]?.thumb||items[0]?.url||'', source: raw, rendition: 'original',
    }; }
    return plan();
  },
};

// 500px：GraphQL 是唯一稳定通道（网页 HTML 是客户端渲染，RSS 通道也早失效）。
// 注意两点：① 必须带 x-500px-platform / x-500px-device-id 伪装头，缺了直接 400；
//          ② 返回的图片地址是**限时签名**（expiry 约 2 天），下载要趁热，缓存久了会 403。
const PX_GQL = 'https://api-neo.500px.com/graphql';
const PX_HEADERS = {
  'User-Agent': UA,
  'Content-Type': 'application/json',
  Accept: 'application/json',
  Origin: 'https://500px.com',
  Referer: 'https://500px.com/',
  'x-500px-platform': 'web',
  'x-500px-device-id': 'b9f29135-23c8-472e-8c3b-15f18c5e93df',
};
/** 500px 的 /popular /search 这类不是用户名，直接当用户名去查会得到 null，先挡掉。 */
const PX_RESERVED = new Set(['p', 'photo', 'user', 'popular', 'upcoming', 'fresh', 'editors', 'search', 'groups', 'settings', 'stories', 'blog', 'about', 'licensing', 'market', 'challenges', 'join', 'login', 'signup', 'terms', 'privacy']);
export function parse500pxUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('无法识别的 500px 链接'); }
  if (!['http:', 'https:'].includes(u.protocol) || !/^(?:www\.)?500px\.com$/i.test(u.hostname)) throw new Error('无法识别的 500px 链接');
  const seg = u.pathname.split('/').filter(Boolean);
  const head = (seg[0] || '').toLowerCase();
  if (head === 'photo') {
    if (!/^[a-zA-Z0-9_-]+$/.test(seg[1] || '')) throw new Error('500px 作品链接里没有作品编号');
    return { photoId: seg[1] };
  }
  const username = head === 'p' || head === 'user' ? seg[1] : seg[0];
  if (!/^[a-zA-Z0-9_-]+$/.test(username || '') || PX_RESERVED.has(username.toLowerCase())) throw new Error('500px 这个链接不是摄影师主页；请粘 /p/{用户名} 或 /photo/{编号} 这类地址');
  return { username };
}
async function pxGql(body, signal) {
  // useProxy:false —— 本机系统代理连不通 api-neo.500px.com（实测直连 200、走代理 000/403），
  // 而这里是写死的固定端点、不带用户输入，直连没有额外风险。
  const r = await readPublic(PX_GQL, { method: 'POST', body: JSON.stringify(body), headers: PX_HEADERS, signal, maxBytes: 4 * 1024 * 1024, useProxy: false });
  let j;
  try { j = JSON.parse(r.body.toString('utf8')); } catch { throw new Error('500px GraphQL 返回的不是 JSON（接口可能改了）'); }
  const err = j && Array.isArray(j.errors) && j.errors[0];
  if (err) throw new Error(`500px 接口报错：${err.message || '未知原因'}`);
  return j && j.data;
}
// 500px 的 GraphQL `Photo.category` 是 **String 标量**，不是对象 —— 写成 `category { id name }`
// 会直接 400 "Field category must not have a selection since type String has no subfields"，
// 首页精选 / 摄影师主页 / 作品页三条链路一起全灭。实测标量版 200（值可能为 null）。
// 仍留一份彻底去掉 category 的 safe 版，pxGqlPhoto 在字段校验失败时自动回退，防站点再改 schema。
const PX_PHOTO_FIELDS = 'id title width height uploadedAt category urls { size_600 size_1024 size_2048 size_4k } uploader { id username displayName }';
const PX_PHOTO_FIELDS_SAFE = 'id title width height uploadedAt urls { size_600 size_1024 size_2048 size_4k } uploader { id username displayName }';
/**
 * 带字段降级的 500px GraphQL 查询：rich 字段串里含 `category`，若服务端报字段校验错，
 * 把整段 query 里的 rich 字段替换成 safe 版重试一次。返回结构不变，只是那张图没有 category 标签。
 *
 * 错误有两种长相，都要兜住：① GraphQL 回 200 + errors 数组（"Cannot query field" /
 * "must not have a selection"）；② 校验失败时服务端回 HTTP 400，readPublic 会先抛
 * "远程站点返回 HTTP 400"，pxGql 连 body 都拿不到。原来只认 ① 的 "Cannot query field"，
 * 所以 ② 一出现降级完全不触发。
 */
async function pxGqlPhoto(queryRich, variables, operationName, signal) {
  try {
    return await pxGql({ operationName, query: queryRich, variables }, signal);
  } catch (e) {
    const msg = String((e && e.message) || '');
    const fieldError = /Cannot query field|must not have a selection|GRAPHQL_VALIDATION_FAILED|Unknown field|HTTP 4\d\d/i.test(msg);
    if (!fieldError || !queryRich.includes(PX_PHOTO_FIELDS)) throw e;
    return await pxGql({ operationName, query: queryRich.replace(PX_PHOTO_FIELDS, PX_PHOTO_FIELDS_SAFE), variables }, signal);
  }
}
// 500px 的首页推荐（「编辑精选」）走独立 query：pageResources 必须带 userId，editorsChoices 不用。
// 网页本身是纯 CSR 外壳（3406 字节、零张图），所以这是唯一不渲染浏览器就能拿到首页图流的通道。
// 分页只有 cursor（edges[].cursor），没有 pageInfo。
// editorsChoices 也接受 categories:[String!]（实测官方小写值生效），让默认流的分类筛选可用。
const PX_EDITORS_QUERY = `query editorsChoices($first: Int!, $after: String, $categories: [String!]) {
  editorsChoices(first: $first, after: $after, categories: $categories) {
    edges { cursor node { id resource { ... on Photo { ${PX_PHOTO_FIELDS} } } } }
  }
}`;
// 最新上架流：和编辑精选同构（edges[].cursor + resource.Photo），翻页参数一样。
// 原站「筛选」面板的三个条件都是 freshResources 的原生参数（抓 500px 前端 bundle 实测）：
//   categories:[String!]（小写，如 landscape/still life）、equipments:[String!]（CAMERA/PHONE）、
//   qualityEnabled:Boolean（「仅看推荐新作」）。官方值来自 getFreshOptions 查询。
const PX_FRESH_QUERY = `query freshResources($first: Int!, $after: String, $categories: [String!], $equipments: [String!], $qualityEnabled: Boolean) {
  freshResources(first: $first, after: $after, categories: $categories, equipments: $equipments, qualityEnabled: $qualityEnabled) {
    edges { cursor node { ... on Photo { ${PX_PHOTO_FIELDS} } } }
  }
}`;
/** 500px 官方筛选值（getFreshOptions 实测），用于校验 URL query，避免把乱七八糟的值透传给官方接口。 */
const PX_FRESH_CATEGORIES = new Set(['landscape','city','people','nature','still life','events','sports','creative']);
const PX_FRESH_EQUIPMENTS = new Set(['CAMERA','PHONE']);
/** 从 500px URL 的 query 里解析筛选条件：?categories=landscape,people&equipments=CAMERA&quality=1
 *  返回 GraphQL 变量片段；无合法值就不带对应变量（让官方用默认）。 */
function pxFreshFilter(raw) {
  let u;
  try { u = new URL(raw); } catch { return {}; }
  const q = u.searchParams;
  const list = (key, allowed) => (q.get(key) || '').split(',')
    .map(s => s.trim().toLowerCase()).filter(s => allowed.has(s));
  const categories = list('categories', PX_FRESH_CATEGORIES);
  const equipments = (q.get('equipments') || '').split(',')
    .map(s => s.trim().toUpperCase()).filter(s => PX_FRESH_EQUIPMENTS.has(s));
  const out = {};
  if (categories.length) out.categories = categories;
  if (equipments.length) out.equipments = equipments;
  if (q.get('quality') === '1' || q.get('quality') === 'true') out.qualityEnabled = true;
  return out;
}
/** 首页 / 精选 / 热门这类入口（不是摄影师主页）。 */
const PX_HOME_PATHS = new Set(['', 'editors', 'popular', 'upcoming', 'fresh']);
function is500pxHome(raw) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (!/^(?:www\.)?500px\.com$/i.test(u.hostname)) return false;
  const seg = u.pathname.split('/').filter(Boolean);
  return seg.length === 0 || (seg.length === 1 && PX_HOME_PATHS.has(seg[0].toLowerCase()));
}
/** 500px 首页流（编辑精选 / 最新上架）：翻 cursor，一页 24 张；未登录只发 600/1024 两档预览。
 *  editorsChoices 的 node 是 {resource: Photo}，freshResources 的 node 直接是 Photo —— 用 unwrap
 *  归一，两个流共用同一套翻页。最新上架流支持原站筛选：filter 来自 URL query（分类/器材/仅推荐）。 */
async function pxHomeFeed({ signal, maxItems, raw, fresh = false, filter = {}, queryPhoto = pxGqlPhoto, onProgress }) {
  const items = [];
  const seen = new Set();
  const query = fresh ? PX_FRESH_QUERY : PX_EDITORS_QUERY;
  const op = fresh ? 'freshResources' : 'editorsChoices';
  const label = fresh ? '最新上架' : '编辑精选';
  const unwrap = node => (fresh ? node : node && node.resource);
  // editorsChoices 只支持 categories；equipments / qualityEnabled 是 freshResources 专属。
  const vars = fresh ? filter : { categories: filter.categories };
  if (items.length < maxItems) await listPager({
    initialState: null, maxPages: MAX_PAGES,
    fetchPage: after => queryPhoto(query, { first: 24, after, ...vars }, op, signal),
    consume(data) {
      const edges = (data && data[op] && data[op].edges) || [];
      if (!edges.length) return;
      for (const e of edges) {
        const p = unwrap(e && e.node);
        if (!p || !p.id || seen.has(p.id)) continue;
        seen.add(p.id);
        items.push(pxItem(p));
        if (items.length >= maxItems) break;
      }
    },
    onPage: () => onProgress?.(plan()),
    isLimitReached: () => items.length >= maxItems,
    nextState(data, after) {
      const edges = data?.[op]?.edges || [];
      const cursor = edges.at(-1)?.cursor;
      return cursor && cursor !== after ? cursor : null;
    },
  });
  if (!items.length) throw new Error(`500px ${label}暂时没有返回图片（接口可能改版）`);
  function plan() { return { items, skipped: [], title: `500px · ${label}`, author: '500px', cover: items[0].url, source: raw, rendition: 'original' }; }
  return plan();
}
const pxEditorsChoice = args => pxHomeFeed(args);
/** 签名地址里带着 /photo/{legacyId}/，作品页地址可以从中还原（GraphQL 的 Photo 上没有 legacyId 字段）。 */
function pxPhotoUrl(urls) {
  const any = (urls && (urls.size_4k || urls.size_2048 || urls.size_1024 || urls.size_600)) || '';
  const legacy = (any.match(/\/photo\/(\d+)\//) || [])[1] || '';
  return legacy ? `https://500px.com/photo/${legacy}` : '';
}
/**
 * 500px 的图片是**签名地址**（`?s=&w=&expiry=&sig=`），签名覆盖全部参数，改任何一个都 403。
 * 未登录时官方只发两档预览：`s=1`→长边 600、`s=2&w=1`→长边 1024；size_2048 / size_4k 拿到的
 * 还是同一个 1024 地址（实测三档字节数完全一致）。所以宽度必须按长边换算，别把 declared 原始
 * 像素当成下载尺寸报出去 —— 那会让人以为拿的是 1294×1944，实际下来只有 682×1024。
 */
function pxPreviewDims(node, url) {
  const w0 = Number(node.width) || 0;
  const h0 = Number(node.height) || 0;
  if (!w0 || !h0) return [0, 0];
  const s = (/[?&]s=(\d+)/.exec(url || '') || [])[1] || '2';
  const cap = s === '1' ? 600 : 1024;
  const long = Math.max(w0, h0);
  if (long <= cap) return [w0, h0];
  const k = cap / long;
  return [Math.round(w0 * k), Math.round(h0 * k)];
}
function pxItem(node, fallbackAuthor = '') {
  const urls = node.urls || {};
  const up = node.uploader || {};
  const url = urls.size_4k || urls.size_2048 || urls.size_1024 || urls.size_600 || '';
  const [w, h] = pxPreviewDims(node, url);
  // 500px 没有用户标签档，站点分类 category 是现成的「分类 → 标签」来源（如 Landscape / Travel）。
  // 新 schema 里它是 String 标量；兼容旧版对象 {id,name} 形状，缺了就留空，不影响其它字段。
  const cat = node.category;
  const category = (typeof cat === 'string' ? cat : (cat && cat.name ? String(cat.name) : '')).trim();
  return {
    url,
    thumb: urls.size_600 || urls.size_1024 || url,
    title: node.title || `500px ${node.id}`,
    width: w,
    height: h,
    author: up.displayName || up.username || fallbackAuthor || '',
    authorUrl: up.username ? `https://500px.com/${up.username}` : '',
    pageUrl: pxPhotoUrl(urls),
    tags: tagList(category ? [category] : []),
    ...(category ? {category} : {}),
  };
}
const resolve500px = {
  id: '500px',
  label: '500px 摄影社区',
  client: '500px',
  async resolve({ url }, { signal, maxItems = Infinity, queryPhoto = pxGqlPhoto, queryUser = pxGql, onProgress } = {}) {
    const raw = String(url || '').trim();
    if (raw && !/^https?:\/\//i.test(raw)) {
      throw new Error('500px 的关键词搜索接口没有公开（GraphQL 只有 getUser / pageResources），请粘摄影师主页或作品页链接');
    }
    // 首页 / 精选页：fresh 走「最新上架」，其余（含裸域名、editors/popular/upcoming）走「编辑精选」。
    // popular/upcoming 在 500px GraphQL 里没有对应根字段，统一并到编辑精选，不硬造空流。
    if (!raw || is500pxHome(raw)) {
      const u = new URL(raw || 'https://500px.com/');
      const fresh = /\/fresh\/?$/i.test(u.pathname);
      const f = pxFreshFilter(raw);
      return pxHomeFeed({ signal, maxItems, raw: raw || 'https://500px.com/', fresh, filter: f, queryPhoto, onProgress });
    }
    const { photoId, username } = parse500pxUrl(raw);
    if (photoId) {
      const numeric = /^\d+$/.test(photoId);
      const operation = numeric ? 'getPhotoByLegacyId' : 'getPhotoById';
      const key = numeric ? 'legacyId' : 'id';
      const query = `query ${operation}($${key}: ${numeric ? 'String!' : 'ID!'}) { ${operation}(${key}: $${key}) { ${PX_PHOTO_FIELDS} } }`;
      const data = await queryPhoto(query, { [key]: photoId }, operation, signal);
      const node = data && data[operation];
      if (!node || !node.id) throw new Error('500px 没有返回这张作品（可能已删除或仅自己可见）');
      const it = pxItem(node);
      return { items: [it], skipped: [], title: it.title, author: it.author || '500px', cover: it.url, source: raw, rendition: 'original' };
    }

    const userData = await queryUser({
      operationName: 'getUserProfile',
      query: 'query getUserProfile($username: String!) { getUser(username: $username) { id username displayName } }',
      variables: { username },
    }, signal);
    const user = userData && userData.getUser;
    if (!user || !user.id) throw new Error(`找不到这个 500px 摄影师（${username}）`);
    const ownerName = user.displayName || user.username || username;

    const items = [];
    const seen = new Set();
    if (items.length < maxItems) await listPager({
      initialState: null, maxPages: 20,
      fetchPage(cursor) {
        const query = `query pageResources($userId: ID!, $first: Int!, $after: String) {
          pageResources(userId: $userId, first: $first, after: $after, resourceTypes: [PHOTO], sort: CREATED_AT_DESC) {
            totalCount
            pageInfo { hasNextPage endCursor }
            edges { node { ... on Photo { ${PX_PHOTO_FIELDS} } } }
          }
        }`;
        return queryPhoto(query, { userId: user.id, first: 50, after: cursor }, 'pageResources', signal);
      },
      consume(data) {
        const pr = data && data.pageResources;
        const edges = (pr && pr.edges) || [];
        if (!edges.length) return;
        for (const e of edges) {
          const node = e && e.node;
          if (!node || !node.id || seen.has(node.id)) continue;
          seen.add(node.id);
          items.push(pxItem(node, ownerName));
          if (items.length >= maxItems) break;
        }
      },
      onPage: () => onProgress?.(plan()),
      isLimitReached: () => items.length >= maxItems,
      nextState(data, cursor) {
        const pr = data?.pageResources;
        const info = pr?.pageInfo || {};
        return pr?.edges?.length && info.hasNextPage && info.endCursor && info.endCursor !== cursor ? info.endCursor : null;
      },
    });
    if (!items.length) throw new Error('这个 500px 摄影师主页没有公开作品');
    function plan() { return { items, skipped: [], title: `500px · ${ownerName}`, author: ownerName, authorUrl: `https://500px.com/${username}`, cover: items[0].url, source: raw, rendition: 'original' }; }
    return plan();
  },
};

// ---------- 小红书 ----------
// 数据通道只有一条：网页端把首屏数据塞进 `window.__INITIAL_STATE__`（解析见 xhs-state.mjs）。
// 不碰 x-s / x-t 签名（那套只给 JSON API 用，随版本变，属于不可维护的灰色依赖）。
//
// 两个必须踩准的细节，都是「照抄会翻车」的类型：
//  1) UA 必须是**老版 Chrome/91** —— 小红书按 UA 分档风控，新 UA 和移动 UA 直接被送验证码；
//  2) **绝对不能带站内 Referer** —— 带了小红书会把请求当成 App 内跳转，302 到 /login。
//     （素材下载器 2026-10 实测「游客态必被拦」，原因就是这个头。）
//
// 登录边界：单篇笔记 / 短链**匿名可读**（笔记自带 xsec_token 就是访问凭证）；
// 用户主页与关键词搜索站点不做服务端渲染，必须有 web_session —— 用户点「登录」扫码一次，
// cookie 自动进 jar，之后这里走纯 HTTP 自动带上。
const XHS_ORIGIN = 'https://www.xiaohongshu.com';
const XHS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.164 Safari/537.36';
const XHS_HEADERS = {
  'User-Agent': XHS_UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};

/** 抓一个页面并解析出状态 + 拦截原因。cookie 由 openPublic 按域名自动注入。 */
async function xhsPage(url, { signal } = {}) {
  const r = await readPublic(url, { headers: XHS_HEADERS, signal, maxBytes: 10 * 1024 * 1024 });
  const html = r.body.toString('utf8');
  const state = extractXhsState(html);
  return { html, state, block: detectXhsBlock(html, state) };
}

/** 把「为什么没数据」翻译成用户能照着做的下一步。 */
function xhsBlockError(block, target) {
  if (block === 'captcha') {
    return new Error(`小红书对当前网络弹了滑块验证（${target}）。点小红书的「登录」入口，在弹出窗口里完成验证后再试；换网络通常也能绕开`);
  }
  if (block === 'login') {
    return hasCookiesFor(target)
      ? new Error(`小红书的登录态已失效（${target}）。点「登录」重新扫码一次即可`)
      : new Error(`这个页面要登录才能读（${target}）。主页和关键词搜索不做服务端渲染；点小红书的「登录」入口扫码一次，之后会自动带 cookie。单篇笔记链接不需要登录`);
  }
  if (block === 'notfound') return new Error(`这篇小红书笔记不存在或已删除（${target}）`);
  return null;
}

/**
 * 「页面有壳没数据」时判断真正原因：验证码 > 已删除 > 游客态 > 真的没有内容。
 * 小红书匿名访问主页/搜索页会返回 200 + 完整页面结构（`showLogin` 还是 false），
 * 只是 feeds / notes 是空数组 —— 所以不能靠 status 或 `showLogin` 判，只能看游客态。
 *
 * 2026-11-09 补一层：**游客态 + 本地有登录 cookie** 时不能再喊「需要先登录」——
 * 登录明明成功了，喊错话只会让人反复重登（用户实际踩过）。
 * 现在的列表页走客户端渲染，SSR 空是常态，真正的失败原因得从「浏览器通道也没拿到」倒推。
 */
function xhsEmptyError(state, block, target, what) {
  const hard = xhsBlockError(block, target);
  if (hard) return hard;
  if (isXhsGuest(state)) {
    if (hasCookiesFor(target)) {
      return new Error(`${what}这次没拿到内容（${target}）：本地有登录态，但页面返回的是未登录的壳。多半是弹了人机验证，或页面结构变了 —— 点小红书的「登录」入口再过一次验证，换个词重试通常就能出`);
    }
    return new Error(`${what}需要先登录（${target}）。小红书的博主主页和关键词搜索都不做服务端渲染；点小红书的「登录」入口扫码一次，之后自动带 cookie。单篇笔记链接不用登录`);
  }
  return new Error(`${what}没拿到内容（${target}）。账号可能没有公开笔记，或页面结构已调整`);
}

/**
 * 列表页（搜索 / 博主主页 / 推荐）的卡片 → 采集条目。
 * 三条通道（SSR / 页面 JSON / DOM）归一后都是这个形状，所以映射只写一份。
 */
function xhsListResult(cards, { title, author = '小红书', authorUrl = '', source = '', xsecSource = 'pc_search' }) {
  const items = cards.map((note) => ({
    url: note.cover,
    thumb: note.cover,
    key: note.noteId,
    title: note.title || `小红书笔记 ${note.noteId.slice(-6)}`,
    author: note.author || author,
    authorUrl: note.authorId ? `${XHS_ORIGIN}/user/profile/${note.authorId}` : authorUrl,
    // 带 xsecToken 才能从封面点进详情，否则打开是「内容不存在」（搜索/推荐通道都给得出）。
    pid: note.noteId,
    noteType:note.type||'normal',
    ...(typeof note.collected==='boolean'?{collected:note.collected}:{}),
    pageUrl: `${XHS_ORIGIN}/explore/${note.noteId}${note.xsecToken ? `?xsec_token=${encodeURIComponent(note.xsecToken)}&xsec_source=${xsecSource}` : ''}`,
    width: 0,
    height: 0,
  }));
  return {
    items,
    skipped: [],
    title,
    author,
    authorUrl,
    cover: items[0]?.url || '',
    source,
    rendition: 'original',
  };
}

/** 一篇笔记 → 采集条目：每张图一条（各自带 key，智能收集才不会把多图并成一条）。 */
function xhsNoteResult(note, pageUrl, limit) {
  if(note.type==='video'&&!note.videoUrl)throw Error('这是一篇视频笔记，但未取得有效视频地址，请在原网页确认视频可播放后重试');
  const images=note.type==='video'?[]:note.images;
  const total = images.length;
  const authorUrl = note.authorId ? `${XHS_ORIGIN}/user/profile/${note.authorId}` : '';
  const items = images.slice(0, Math.max(0,limit-(note.videoUrl?1:0))).map((image, index) => ({
    url: image.url,
    type:'image',mediaType:'image',
    thumb: image.url,
    // 多图同属一篇笔记：pageUrl 相同，只有 key 能区分，交给 collect-search 做身份键。
    key: `${note.noteId}:${index}`,
    title: note.title || '小红书笔记',
    author: note.author,
    authorUrl,
    pageUrl,
    width: image.width,
    height: image.height,
    tags: note.tags,
    description: note.desc,
  }));
  if (note.videoUrl && items.length < limit) {
    items.unshift({
      url: note.videoUrl,
      thumb: note.images[0]?.url||'',
      key: `${note.noteId}:video`,
      title: `${note.title || '小红书笔记'} (视频)`,
      author: note.author,
      authorUrl,
      pageUrl,
      width: 0,
      height: 0,
      tags: note.tags,
      // 视频条目以前没带正文，预览右侧「内容」栏在视频笔记上就永远是空的（只有图文笔记才有）。
      description: note.desc || '',
      mediaType: 'video',
      type: 'video',
      alternates: note.videoAlternates||[],
    });
  }
  for(const [index,image] of note.images.entries())if(image.liveVideoUrl&&items.length<limit){
    const pairId=`${note.noteId}:live:${index}`,picture=items[index+(note.videoUrl?1:0)];if(picture)picture.pairId=pairId;
    items.push({url:image.liveVideoUrl,alternates:image.liveVideoAlternates||[],thumb:image.url,type:'video',pairId,title:note.title||'实况图',author:note.author,authorUrl,pageUrl,tags:note.tags,description:note.desc||''});
  }
  for(const item of items)item.referenceLinks=extractReferences(item.description||'');
  if(note.publishedAt)for(const item of items)item.publishedAt=note.publishedAt;
  if(typeof note.collected==='boolean')for(const item of items)item.collected=note.collected;
  return {
    items,
    skipped: [],
    title: note.title || '小红书笔记',
    author: note.author || '小红书',
    authorUrl,
    cover: items[0]?.thumb||items[0]?.url||'',
    source: pageUrl,
    rendition: 'original',
  };
}

/** 单篇笔记详情。SSR 那条通道当前已经不给状态了（实测 hasState:false），所以主路是浏览器通道。 */
// 笔记详情缓存：解析一次要开浏览器、视频笔记还得等 mp4 请求出现，1~10 秒起步。
// 同一条笔记短时间内会被反复打开（关预览再点开、回到封面、图集里翻回来），不必每次都刮。
// TTL 压在 8 分钟是因为视频直链是签名地址，拿太久会有过期风险。
const XHS_NOTE_TTL_MS = 8 * 60 * 1000;
const XHS_NOTE_CACHE_MAX = 24;
const xhsNoteCache = new Map();
function readXhsNoteCache(noteId, refresh) {
  const key = String(noteId || '');
  if (!key) return '';
  if (refresh) { xhsNoteCache.delete(key); return ''; }
  const hit = xhsNoteCache.get(key);
  if (!hit) return '';
  if (Date.now() - hit.at > XHS_NOTE_TTL_MS) { xhsNoteCache.delete(key); return ''; }
  xhsNoteCache.delete(key);
  xhsNoteCache.set(key, hit);
  return hit.json;
}
function writeXhsNoteCache(noteId, payload) {
  const key = String(noteId || '');
  if (!key || !payload?.items?.length) return;
  xhsNoteCache.delete(key);
  xhsNoteCache.set(key, {at: Date.now(), json: JSON.stringify(payload)});
  while (xhsNoteCache.size > XHS_NOTE_CACHE_MAX) xhsNoteCache.delete(xhsNoteCache.keys().next().value);
}

async function xhsNote(info, { signal, limit, refresh = false }) {
  const cached = readXhsNoteCache(info.noteId, refresh);
  if (cached) return JSON.parse(cached);
  const target = `${XHS_ORIGIN}/explore/${info.noteId}${info.query || ''}`;
  // 笔记详情页的 SSR 现在不带 __INITIAL_STATE__。先走浏览器，避免白等一次 25 秒 HTTP，
  // 把总时间拖过图站窗口的等待上限，点开预览就只会拿到空列表。
  const viaBrowser = await xhsBrowserCapture({ url: target, kind: 'note', noteId: info.noteId, apiMatch: /\/api\/sns\/web\// })
    .catch(() => null);
  if (viaBrowser?.note && (viaBrowser.note.images?.length || viaBrowser.note.videoUrl)) {
    const result = xhsNoteResult(viaBrowser.note, target, limit);
    writeXhsNoteCache(info.noteId, result);
    return result;
  }
  if (viaBrowser?.notes?.length) {
    // 浏览器只刮到卡片（详情页没渲染出笔记，例如需要人机验证）：至少把封面给出来，别让结果区空着。
    return {...xhsListResult(viaBrowser.notes.slice(0, limit), { title: viaBrowser.notes[0].title || '小红书笔记', source: target, xsecSource: 'pc_note' }),partial:true};
  }
  const { state, block } = await xhsPage(target, { signal });
  const note = state ? parseXhsNote(state, info.noteId) : null;
  if (note && (note.images.length || note.videoUrl)) {
    const result = xhsNoteResult(note, target, limit);
    writeXhsNoteCache(info.noteId, result);
    return result;
  }
  const hard = xhsBlockError(block, target);
  if (hard) throw hard;
  throw new Error(`这篇小红书笔记没解析到图片（可能是纯文字笔记、已删除，或链接缺 xsec_token）。如果它在浏览器里能正常打开，点小红书的「登录」再过一次验证：${target}`);
}

/** 博主主页首屏：每条笔记取封面（想看某篇的全图，粘那篇笔记的链接）。 */
async function xhsProfile(info, { signal, limit }) {
  const content=new URLSearchParams(info.query||'').get('av_content');
  if(content==='images'||content==='all'){
    const query=new URLSearchParams(info.query);query.delete('av_content');
    const target=`${XHS_ORIGIN}/user/profile/${info.userId}?${query}`;
    const result=await xhsBrowserCapture({url:target,kind:'profile',cardLimit:limit,apiMatch:/user_posted|user_post/});
    const notes=content==='images'?result.notes.filter(note=>note.type==='normal'):result.notes;
    if(!notes.length)throw Error('该关注用户当前加载的作品中没有读到图文笔记');
    return {...xhsListResult(notes.slice(0,limit),{title:`小红书 · ${result.profile?.nickname||notes[0].author||'关注用户'} · ${content==='all'?'作品':'图文'}`,source:target,author:notes[0].author,xsecSource:'pc_user'}),truncated:result.hasMore!==false,warning:result.warning,personalPaging:2};
  }
  const target = `${XHS_ORIGIN}/user/profile/${info.userId}${info.query || ''}`;
  const { state, block } = await xhsPage(target, { signal });
  const profile = state ? parseXhsUser(state) : null;
  let cards = profile?.notes || [];
  let browserError = '';
  let profileNickname = '';
  let hasMore=true,warning='';
  // 主页带 xsec_token 时 SSR 能出笔记；不带（或 SSR 只给了一两条）就走浏览器通道补全 ——
  // 渲染后的卡片比 SSR 那份更全，实测同一个作者 SSR 1 条 / DOM 一屏 20+ 条。
  if (cards.length<limit) {
    const viaBrowser = await xhsBrowserCapture({ url: target, kind: 'profile', cardLimit:limit,apiMatch: /user_posted|user_post/ })
      .catch((error) => { browserError = error.message || String(error); return { notes: [] }; });
    if(viaBrowser.notes.length){cards=viaBrowser.notes;hasMore=viaBrowser.hasMore!==false;}
    warning=viaBrowser.warning||browserError;
    if (!profile?.nickname && viaBrowser.profile?.nickname) profileNickname = viaBrowser.profile.nickname;
  }
  if (!cards.length) {
    if (browserError) throw new Error(`读取博主主页没拿到内容：浏览器通道不可用（${browserError}）`);
    throw xhsEmptyError(state, block, target, '读取博主主页');
  }
  const nickname = profile?.nickname || profileNickname || cards[0]?.author || info.userId;
  return {...xhsListResult(cards.slice(0, limit), {
    title: `小红书 · ${nickname}`,
    author: nickname,
    authorUrl: target,
    source: target,
    xsecSource: 'pc_user',
  }),truncated:cards.length>limit||hasMore,warning,personalPaging:2};
}

/**
 * 首页推荐（/explore）。
 * SSR 里没有 feeds、接口又走 service worker（页面网络层看不见），所以只有 DOM 那条路 ——
 * 这也是 xhsBrowserList 里 DOM 兜底存在的直接原因。
 */
function xhsNoteFromApi(raw) {
  const note = raw?.noteCard || raw?.note_card || raw?.note || raw || {};
  const noteId = String(note.note_id || note.noteId || note.id || raw?.note_id || raw?.id || '');
  const cover = note.cover || raw?.cover || {};
  const image = typeof cover === 'string' ? cover : (cover.url_default || cover.urlDefault || cover.url || cover.url_pre || '');
  if (!noteId || !image) return null;
  const user = note.user || raw?.user || {};
  return {
    noteId,
    type:note.type||raw?.type||'normal',
    cover: image,
    title: note.display_title || note.displayTitle || note.title || raw?.title || '',
    author: user.nickname || user.nick_name || user.nickName || '',
    authorId: user.user_id || user.userId || '',
    xsecToken: raw?.xsec_token || note.xsec_token || note.xsecToken || '',
  };
}

export async function xhsAlbums({refresh=false}={}) {
  if(refresh)forgetXhsBoards();
  const listed = await xhsBoards();
  const boards = (listed?.boards || []).map((board) => ({
    id: board.id,
    title: board.name || '未命名专辑',
    url: `${XHS_ORIGIN}/board/${board.id}`,
    count: Number(board.total) || 0,
    thumb: typeof board.images?.[0] === 'string' ? board.images[0] : (board.images?.[0]?.url || ''),
  }));
  return { userId: listed.userId, boards,collectionCount:listed.collectionCount??null,complete:listed.complete===true };
}

async function xhsCollect({ limit } = {}) {
  const target = `${XHS_ORIGIN}/user/collect`;
  let boards,collectionCount=null;
  try{({boards,collectionCount}=await xhsAlbums());}
  catch(error){
    // 专辑接口变化不应挡住网页仍能读取的收藏笔记，避免再调用同一失败接口。
    if(/登录已失效/.test(error.message||''))throw error;
    return xhsCollectNotes({limit,includeAlbums:false});
  }
  return withCollectionCaps({
    mode: 'boards',
    items: [],
    boards: [
      { id: 'all', title: '全部收藏笔记', url: `${target}?tab=note`, count: collectionCount??null,countLabel:collectionCount==null?'查看全部':'', thumb: boards[0]?.thumb || '' },
      ...boards,
    ],
    title: '小红书 · 我的收藏',
    author: '我的收藏',
    authorUrl: target,
    source: target,
    cover: boards[0]?.thumb || '',
  }, 'xiaohongshu');
}

export async function xhsCollectNotes({ limit, includeAlbums = true,refresh=false,background=false,expectedAccount='' } = {}) {
  const target = `${XHS_ORIGIN}/user/collect?tab=note`;
  const { notes, payload,hasMore,warning,total,accountId,readDiagnostics } = await xhsBrowserCapture({ url: target, kind: 'collect', apiMatch: /\/api\/sns\/web\/.*(?:collect|faved)/, cardLimit: limit,refresh,background,expectedAccount });
  if (payload?.login) throw new Error('小红书登录已失效，请重新扫码登录');
  if(!notes.length)throw Error('已进入收藏页，但未读取到收藏笔记，请确认网页收藏标签有内容');
  const albums = includeAlbums ? await xhsAlbums().catch(() => ({ boards: [] })) : {boards:[]};
  return withCollectionCaps({ ...xhsListResult(notes.slice(0, limit), { title: '小红书 · 全部收藏笔记', author: '我的收藏', authorUrl: target, source: target, xsecSource: 'pc_user' }), albums: albums.boards,truncated:hasMore!==false,warning,total:total??null,accountId,readDiagnostics,personalPaging:2,order:'collected-desc' }, 'xiaohongshu');
}

export async function xhsBoard(info, { limit,includeAlbums=true,pagination,verifyAccount=false,stopWhenIds=[] } = {}) {
  limit=Math.min(6000,Math.max(1,Number(limit)||24));
  const cards=pagination?.cards||[],seen=new Set(cards.map(n=>n.noteId)),cursors=new Set(pagination?.cursors||[]);
  let cursor=pagination?.cursor||'',hasMore=pagination?.hasMore??true,warning='',accountId=pagination?.accountId||'';
  while(cards.length<limit&&hasMore){
   try{
    const result=await xhsSigned('web专辑笔记列表',{params:{boardId:info.boardId,num:30,cursor}},{verifyAccount});
    if(verifyAccount){if(!result?.accountId||accountId&&accountId!==result.accountId)throw Error('专辑读取账号发生变化，已暂停同步');accountId=result.accountId;}
    const response=verifyAccount?result.data:result;
    const page=response?.data||response;
    const list=page?.notes||page?.items;
    if(!Array.isArray(list))throw Error('小红书没有返回有效的专辑笔记列表');
    let added=0;
    for(const raw of list){const note=xhsNoteFromApi(raw);if(!note){warning='专辑有未能识别的条目，保留本地关系，暂不确认完整。';continue;}if(!seen.has(note.noteId)){seen.add(note.noteId);cards.push(note);added++;}}
    const more=page.has_more??page.hasMore;
    hasMore=more!==false&&more!==0;
    if(stopWhenIds.length&&stopWhenIds.every(id=>seen.has(id)))break;
    const next=String(page.cursor||page.next_cursor||page.nextCursor||'');
    if(hasMore&&(!next||next===cursor||cursors.has(next)||!added)){
     warning='专辑后续分页暂不可用，可点击重试；当前内容不是完整清单。';break;
    }
    if(hasMore){cursors.add(next);cursor=next;}
   }catch(error){if(!cards.length||/账号发生变化/.test(error.message||''))throw error;warning=error.message||'专辑后续加载失败，可重试';break;}
  }
  if(pagination)Object.assign(pagination,{cards,cursor,hasMore,accountId,cursors:[...cursors]});
  const albums = includeAlbums?await xhsAlbums().catch(() => ({ boards: [] })):{boards:[]};
  const current = albums.boards.find((board) => board.id === info.boardId);
  return withCollectionCaps({ ...xhsListResult(cards.slice(0, limit), { title: `小红书专辑 · ${current?.title || '专辑'}`, author: current?.title || '专辑', authorUrl: `${XHS_ORIGIN}/board/${info.boardId}`, source: `${XHS_ORIGIN}/board/${info.boardId}`, xsecSource: 'pc_user' }), albums: albums.boards, boardId: info.boardId,truncated:cards.length>limit||hasMore,warning,personalPaging:2,...(accountId?{accountId}:{}) }, 'xiaohongshu');
}

/**
 * 读一篇笔记的话题标签和正文。
 * 收藏/专辑列表接口不返回 tag_list，只有笔记详情里才有；整理分类对于「标题里没带 #话题」
 * 的笔记，靠这一眼补上作者自己写的标签。慢（每次都要开一次浏览器），由调用方限量。
 */
export async function xhsNoteTags({ noteId = '', url = '' } = {}) {
  const id = String(noteId || '').trim();
  if (!id) throw new Error('缺少笔记 id');
  const target = /^https?:\/\//i.test(String(url || '')) ? String(url) : `${XHS_ORIGIN}/explore/${id}`;
  const { note } = await xhsBrowserCapture({ url: target, kind: 'note', noteId: id });
  if (!note) throw new Error('这篇笔记读不到内容');
  return {
    tags: (note.tags || []).map((tag) => String(tag || '').trim()).filter(Boolean),
    desc: String(note.desc || ''),
    title: String(note.title || ''),
  };
}

export async function xhsAlbumCommand({ action, name, noteId, noteIds, boardId, signature } = {}) {
  if (action === 'create') {
    const title = String(name || '').trim().slice(0, 20);
    if (!title) throw new Error('先写专辑名称');
    return xhsAlbumWrite({action,name:title});
  }
  if (action === 'add') {
    const ids = [...new Set([].concat(noteIds || [], noteId || []).map(item => String(item || '')).filter(Boolean))];
    if (!ids.length || !boardId) throw new Error('缺少笔记或专辑');
    const result = await xhsAddNotes(boardId, ids);
    if (!result.ok) throw new Error(result.failed?.[0] || '目标专辑未确认收到笔记，未计为整理成功');
    return result;
  }
  if (action === 'rename') {
    const title = String(name || '').trim().slice(0, 20);
    if (!title || !boardId) throw new Error('缺少专辑或新名称');
    return xhsCollectionWrite({ action, boardId, name: title, signature });
  }
  if (action === 'remove') {
    if (!boardId) throw new Error('缺少专辑');
    return xhsAlbumWrite({ action, boardId });
  }
  if (action === 'removeItem') {
    const ids = [...new Set([].concat(noteIds || [], noteId || []).map(item => String(item || '')).filter(Boolean))];
    if (!ids.length) throw new Error('缺少笔记');
    const results = [];
    for (const id of ids) results.push(await xhsCollectionWrite({ action, noteId: id, boardId, signature }));
    return { ok: results.length };
  }
  throw new Error('不支持的专辑操作');
}

// 注册到通用收藏夹契约：小红书是第一个实现，也是新平台接入的参考范本。
// 静态 ops 只列已验证的 create/add；rename/remove/removeItem 由 probeOps 运行时探测，
// 探测到真实接口才下发能力位，绝不因为写死而给用户一个点了没反应的按钮。
registerCollectionPlatform({
  id: 'xiaohongshu',
  label: '小红书',
  noun: '专辑',
  homeUrl: 'https://www.xiaohongshu.com/explore',
  collectUrl: 'https://www.xiaohongshu.com/user/collect',
  collectDetect: /\/user\/collect/,
  ops: ['create', 'add','remove'],
  defaultItemOps: ['add', 'removeItem'],
  async probeOps() {
    const live = await xhsProbeWriteOps();
    const opSet = new Set(['create', 'add']); // 已验证的固定能力
    const signatures = {};
    for (const item of live || []) {
      opSet.add(item.action);
      signatures[item.action] = item.signature;
    }
    return { ops: [...opSet], signatures };
  },
  mutate: (input) => xhsAlbumCommand(input),
});

/** 统一收藏夹写操作入口（泛化 /api/xhs/album，供通用端点转发）。 */
export const pictureCollectionCommand = collectionCommand;

async function xhsHome({ limit,refresh=false } = {}) {
  const target = `${XHS_ORIGIN}/explore`;
  const count=Math.min(Math.max(limit||24,1),6000);
  const { notes,hasMore,warning } = await xhsBrowserCapture({ url: target, kind: 'home', apiMatch: /\/api\/sns\/web\/.*(homefeed|recommend|feed)/, cardLimit:count,refresh });
  if (!notes.length) {
    throw new Error(`小红书的首页推荐没拿到内容（${target}）：可能是需要登录，或页面结构有变化。点「登录」过一次验证后再试`);
  }
  return {...xhsListResult(notes.slice(0, count), {
    title: '小红书 · 首页推荐',
    author: '小红书',
    authorUrl: target,
    source: target,
    xsecSource: 'pc_home',
  }),truncated:notes.length>count||hasMore!==false,warning,personalPaging:2};
}

/** 短链 xhslink.com/xxx → 真实页面。跟随后的页面本身就是笔记页时不再请求第二次。 */
// 短链必须用**原始地址**，不能按 shortCode 重新拼：真实短链带路径段（xhslink.com/o/xxx、
// xhslink.com/a/xxx），重拼会丢掉这一段直接 404。
async function xhsShortlink(shortUrl, { signal, limit }) {
  const { html, state } = await xhsPage(shortUrl, { signal });
  const direct = state ? parseXhsNote(state) : null;
  if (direct && (direct.images.length || direct.videoUrl)) return xhsNoteResult(direct, shortUrl, limit);

  // 没跟到笔记页：从 canonical / og:url 反查真实地址（短链页常是跳转壳）。
  const canonical = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i);
  const declared = canonical ? canonical[1].replace(/&amp;/g, '&') : '';
  const idInHtml = (html.match(/(?:explore|discovery\/item)\/([A-Za-z0-9]{16,32})/) || [])[1];
  const target = declared || (idInHtml ? `${XHS_ORIGIN}/explore/${idInHtml}` : '');
  if (!target) {
    // 跟随后的页面既不是笔记页、也没有可反查的真实地址 —— 短链本身指向的内容已经没了。
    throw new Error(`这个小红书短链打不开（${shortUrl}）：笔记可能已删除，或短链已过期。请在 App 里重新「复制链接」后再试`);
  }
  const next = parseXhsUrl(target);
  if (next.type === 'note') return xhsNote(next, { signal, limit });
  if (next.type === 'profile') return xhsProfile(next, { signal, limit });
  throw new Error(`短链指向的不是笔记或主页：${target}`);
}

/**
 * 关键词搜索。
 * 两级：SSR 能出就用（省一次浏览器往返）→ 出不来交给浏览器通道（页面自己带签名去请求）。
 * 2026-11-09 实测当前网页版搜索页的 SSR 恒为空，所以常规路径实际是走第二级；SSR 那一级留着，
 * 站点哪天把结果塞回 SSR 就自动省掉开浏览器的开销。
 */
async function xhsSearch(keyword, { signal, limit }) {
  const target = `${XHS_ORIGIN}/search_result?keyword=${encodeURIComponent(keyword)}&source=web_search_result_notes`;
  const { state, block, httpsOnly } = await xhsPage(target, { signal }).catch(error => {
    if (error.code !== 'HTTPS_DOWNGRADE_REDIRECT') throw error;
    signal?.throwIfAborted();
    return { httpsOnly: true };
  });
  let cards = state ? parseXhsFeed(state).feeds : [];
  let browserError = '';
  let hasMore=true,warning='';
  if (cards.length<limit) {
    const readSearchPage = (refresh = false) => xhsBrowserCapture({ url: target, kind: 'list', cardLimit:limit,apiMatch: /\/v2\/search\/notes/, httpsOnly, refresh })
      .catch((error) => { browserError = error.message || String(error); return { notes: [] }; });
    let viaBrowser = await readSearchPage();
    if (!cards.length && !viaBrowser.notes.length && !browserError && !block && !isXhsGuest(state)) {
      signal?.throwIfAborted();
      viaBrowser = await readSearchPage(true);
    }
    if(viaBrowser.notes.length){cards=viaBrowser.notes;hasMore=viaBrowser.hasMore!==false;}
    warning=viaBrowser.warning||browserError;
  }
  if (!cards.length) {
    // 浏览器通道自己坏了（没有可用浏览器 / 起不来）要说清楚，不能借「需要先登录」蒙混过去。
    if (browserError) throw new Error(`在小红书搜索「${keyword}」没拿到内容：浏览器通道不可用（${browserError}）`);
    if (block || isXhsGuest(state)) throw xhsEmptyError(state, block, target, `在小红书搜索「${keyword}」`);
    throw new Error(`小红书搜索「${keyword}」暂未返回可读取的结果，请稍后重试。`);
  }
  return {...xhsListResult(cards.slice(0, limit), {
    title: `小红书搜索 · ${keyword}`,
    author: '小红书',
    authorUrl: target,
    source: target,
    xsecSource: 'pc_search',
  }),truncated:cards.length>limit||hasMore,warning,personalPaging:2};
}

const resolveXiaohongshu = {
  id: 'xiaohongshu',
  label: '小红书',
  client: 'xiaohongshu',
  // 能搜，但搜索必须登录态；未登录时 resolver 会明确要求点「登录」。
  search: true,
  async resolve(input, options) {
    // 所有小红书结果统一挂收藏夹能力位：推荐页/搜索/主页/单篇笔记都要能切到「我的收藏」。
    // 之前只挂在三个收藏 resolver 上，导致默认落地页（推荐流）没有能力位、切换按键消失。
    // 注意用 this.resolveXhsAny：对象方法名不会提升为独立标识符，直接写 resolveXhsAny 会 ReferenceError。
    const result=await this.resolveXhsAny(input, options);
    // 关注用户借用画板卡片显示，但不是可重命名、删除的收藏专辑。
    return parseXhsUrl(input.url).type==='following'?result:withCollectionCaps(result, 'xiaohongshu');
  },
  async resolveXhsAny({ url }, { signal, maxItems = Infinity, refresh=false,expectedAccount='' } = {}) {
    const raw = String(url || '').trim();
    const limit = Math.min(6000, maxItems);
    // 纯关键词（不是链接、也不是裸 noteId）→ 站内搜索。
    if (raw && !/^https?:\/\//i.test(raw) && !/^[A-Za-z0-9]{24}$/.test(raw)) {
      return xhsSearch(raw.slice(0, 100), { signal, limit });
    }
    if (!raw || !/^https?:\/\//i.test(raw)) {
      throw new Error('请粘贴小红书笔记 / 博主主页 / 短链（xhslink.com/…），或直接输入关键词搜索');
    }
    const info = parseXhsUrl(raw);
    if (info.type === 'shortlink') return xhsShortlink(raw, { signal, limit });
    if (info.type === 'note') return xhsNote(info, { signal, limit, refresh });
    if (info.type === 'profile') return xhsProfile(info, { signal, limit });
    if (info.type === 'home') return xhsHome({ limit,refresh });
    if(info.type==='following'){
      const count=Math.min(6000,maxItems),result=await xhsFollowings({limit:count,refresh,expectedAccount});
      return {mode:'boards',items:[],boards:result.users.slice(0,count).map(user=>({id:user.id,title:user.name,thumb:user.avatar,url:`${XHS_ORIGIN}/user/profile/${user.id}?av_content=all${user.token?'&xsec_token='+encodeURIComponent(user.token)+'&xsec_source=pc_followed':''}`})),
        title:'小红书 · 关注用户（当前加载）',source:raw,total:0,truncated:result.users.length>count||result.hasMore,
        warning:result.warning,personalPaging:1};
    }
    if (info.type === 'likes' || info.type === 'history') {
      const label=info.type==='history'?'浏览':'赞过';
      const target=`${XHS_ORIGIN}/user/${info.type}`;
      const count=Math.min(6000,maxItems);
      const result=await xhsBrowserCapture({url:target,kind:info.type,cardLimit:count,refresh,expectedAccount,apiMatch:info.type==='history'?/\/api\/sns\/web\/.*(?:history|view_history|browse|footprint|recent)/:/\/api\/sns\/web\/.*(?:like|liked)/});
      if(result.payload?.login)throw Error('请先登录小红书，再读取我的'+label);
      if(!result.notes.length)throw Error(info.type==='history'?'没有读到浏览记录':'没有读到赞过的笔记，请确认网页个人主页的「点赞」里有内容');
      return {...xhsListResult(result.notes.slice(0,count),{title:'小红书 · 我的'+label,author:'我的'+label,source:target,xsecSource:'pc_user'}),
        truncated:result.notes.length>count||result.hasMore===true,warning:result.warning,personalPaging:1,order:'liked-desc'};
    }
    if (info.type === 'collect') return info.notes ? xhsCollectNotes({ limit }) : xhsCollect({ limit });
    if (info.type === 'board') return xhsBoard(info, { limit });
    throw new Error('没认出这是小红书的哪种链接。支持：笔记（/explore/…）、短链（xhslink.com/…）、博主主页（/user/profile/…）');
  },
};

// 各站的「登录入口」。需要 cookie 才放行的站点（站酷的作品页、500px 的大图、Pinterest 的私有画板…），
// 用户点「登录」就把这个地址开在一个可见窗口里，登录/过验证完 cookie 自动入库。
// 不需要登录的站不列在这里，前端就不显示登录按钮。
export const PICTURE_LOGIN_URLS = Object.freeze({
  douyin:'https://www.douyin.com/',
  kuaishou:'https://www.kuaishou.com/',
  bilibili:'https://www.bilibili.com/',
  weibo:'https://weibo.com/',
  netease:'https://music.163.com/',
  kuwo:'https://www.kuwo.cn/',
  qishui:'https://music.douyin.com/',
  // 3D 平台：菜单里每个平台右侧的「登录」图标就查这张表（GET /api/browser/logins）。
  // 没登记的站 = 免登录站，菜单里不出登录图标，别让用户点了才发现没入口。
  sketchfab: 'https://sketchfab.com/login',
  zcool: 'https://www.zcool.com.cn/',
  huaban: 'https://huaban.com/',
  pinterest: 'https://www.pinterest.com/',
  pixiv: 'https://www.pixiv.net/',
  civitai: 'https://civitai.com/',
  pexels: 'https://www.pexels.com/',
  flickr: 'https://www.flickr.com/',
  '500px': 'https://500px.com/',
  designspiration: 'https://designspiration.com/',
  artstation: 'https://www.artstation.com/',
  // 单篇笔记不需要登录；这里给的是「主页 / 关键词搜索 / 过验证码」用的入口。
  xiaohongshu: 'https://www.xiaohongshu.com/',
  // Fab 用 Epic OAuth：登录页会把浏览器送到 /id/api/redirect 显示含 authorizationCode 的 JSON，
  // 服务端（/api/browser/login 的 fab 分支）从那里提取授权码换 token。clientId 是 Epic 启动器的公开客户端。
  fab: 'https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fwww.epicgames.com%2Fid%2Fapi%2Fredirect%3FclientId%3D34a02cf8f4414e29b15921876da36f9a%26responseType%3Dcode',
});

/**
 * 页面内判据：这一步被 Runtime.evaluate 跑在登录页里，所以只能用页面自己的东西。
 * 真登录了才 `__INITIAL_STATE__.user.loggedIn === true`（游客态是 false），所以拿它当凭据；
 * 不看 cookie（匿名访客也有 web_session），也不看 userInfo.userId（游客态就有值）。
 */
function xhsQrVerdict(){
  const unwrap = value => {
    let node = value, guard = 0;
    while (node && typeof node === 'object' && !Array.isArray(node) && ('_value' in node || '_rawValue' in node) && guard++ < 6) {
      node = node._rawValue !== undefined ? node._rawValue : node._value;
    }
    return node;
  };
  const state = window.__INITIAL_STATE__ || {};
  const user = unwrap(state.user) || {};
  const info = unwrap(user.userInfo) || {};
  const text = document.body ? String(document.body.innerText || '') : '';
  // 坑：游客态也有 userInfo.userId（实测 6b1d75cf… 这种），所以 userId 不能当登录凭据。
  // user.loggedIn 是个 ref 对象，必须拆开再比；只有拆出来是 true 才是真登录（和 readAccount 同一口径）。
  const logged = unwrap(user.loggedIn);
  return JSON.stringify({
    userId: logged === true ? String(info.userId || info.user_id || '') : '',
    loggedIn: logged === true,
    guest: unwrap(info.guest) === true,
    scanned: /扫码成功|扫描成功|已扫码|请在手机|手机上确认|确认登录/.test(text),
    expired: /二维码(?:已)?(?:失效|过期)|点击刷新|重新获取/.test(text),
  });
}

/**
 * 能在工具内直接扫码登录的站（二维码画在弹窗里，不弹浏览器窗口）。
 * 能不能这样登，取决于两件事：站点有没有独立的登录页，以及登录成功有没有可读的页面判据。
 * 没登记的站继续走 PICTURE_LOGIN_URLS 的可见窗口；前端拿 GET /api/browser/logins 的 qr 列表决定。
 */
export const PICTURE_QR_LOGINS = Object.freeze({
  xiaohongshu: {
    url: 'https://www.xiaohongshu.com/login',
    host: 'www.xiaohongshu.com',
    label: '小红书',
    hint: '打开小红书 App，点左上角「扫一扫」，扫码后在手机上确认',
    verdict: xhsQrVerdict,
  },
});

const THREEJS_ORIGIN='https://threejs.cc';
let threejsCatalog;
async function resolveThreejs({url},{signal,refresh=false}={}){
  if(refresh||!threejsCatalog||Date.now()-threejsCatalog.at>300000){
    const read=path=>readPublic(THREEJS_ORIGIN+path,{signal,maxBytes:4*1024*1024}).then(result=>result.body.toString('utf8'));
    const [body,home,topicIndex]=await Promise.all([read('/data/items.js'),read('/').catch(()=>''),read('/topic/').catch(()=>'')]);
    const match=body.match(/globalThis\.CATALOG_ITEMS\s*=\s*(\[[\s\S]*\])\s*;?\s*$/);
    if(!match)throw Error('Three.js 案例目录格式已变化');
    // items.js 是 JS 字面量，允许尾随逗号（文件结尾就是 `},\n];`），JSON.parse 会直接炸在最后一个 `]`。
    // 站点 2026-12 的数据正是这种形态：先去掉「逗号 + 闭合括号」再解析，别为此整条链路报格式异常。
    const parseLoose=text=>{try{return JSON.parse(text);}catch{return JSON.parse(String(text).replace(/,\s*([\]}])/g,'$1'));}};
    const featured=(()=>{
      try{return parseLoose(home.match(/<script[^>]*data-slot="catalog-curation"[^>]*>([\s\S]*?)<\/script>/)?.[1]||'{}').featuredIds||[];}
      catch{return [];}
    })();
    const topics=[...topicIndex.matchAll(/<li><a href="\/topic\/([a-z0-9-]+)\/"><span>([\s\S]*?)\s*\((\d+)\)/g)].map(([,key,label,count])=>({key,label:label.replace(/<[^>]+>/g,''),count:Number(count)}));
    threejsCatalog={at:Date.now(),items:parseLoose(match[1]),featured,topics};
  }
  const link=/^https?:\/\//i.test(url)?new URL(url):null;
  const category=link?.searchParams.get('cat')||'';
  const slug=link?.pathname.match(/^\/(?:en\/)?item\/([^/]+)\/?$/)?.[1];
  const topic=link?.pathname.match(/^\/(?:en\/)?topic\/([a-z0-9-]+)\/?$/)?.[1];
  let topicSlugs;
  if(topic){
    const {body}=await readPublic(THREEJS_ORIGIN+'/topic/'+topic+'/',{signal,maxBytes:4*1024*1024});
    topicSlugs=new Set([...body.toString('utf8').matchAll(/href="\/item\/([^/"]+)\//g)].map(match=>decodeURIComponent(match[1])));
  }
  const end=new Date(Date.now()+8*3600000);
  const lastDay=end.toISOString().slice(0,10);
  end.setUTCDate(end.getUTCDate()-6);
  const firstDay=end.toISOString().slice(0,10);
  const featured=new Map(threejsCatalog.featured.map((id,index)=>[id,index]));
  const matchesCategory=(item,key)=>{
    if(key==='hot')return featured.has(item.id);
    if(key==='this-week')return item.collected>=firstDay&&item.collected<=lastDay;
    if(key==='open-source')return item.openSource===true;
    if(key==='game')return THREEJS_GAME_CATEGORIES.some(([value])=>value===item.category);
    return !key||key==='all'||item.category===key;
  };
  const query=(link?link.searchParams.get('q')||'':url).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const items=threejsCatalog.items.filter(item=>{
    if(slug&&item.slug!==decodeURIComponent(slug))return false;
    if(topicSlugs&&!topicSlugs.has(item.slug))return false;
    if(!matchesCategory(item,category))return false;
    const searchable=[item.name,item.displayNameZh,item.displayNameEn,item.author,item.summaryZh,item.summaryEn,...(item.tags||[])].join(' ').toLowerCase();
    return query.every(term=>searchable.includes(term));
  }).flatMap(item=>{
    if(!item.slug||!item.image)return [];
    const cover=new URL(item.image,THREEJS_ORIGIN);
    if(cover.origin!==THREEJS_ORIGIN)return [];
    return [{
      key:item.slug,url:cover.href,thumb:cover.href,title:item.displayNameZh||item.name,
      author:item.author,description:item.summaryZh||item.summaryEn,tags:item.tags||[],
      pageUrl:THREEJS_ORIGIN+'/item/'+encodeURIComponent(item.slug)+'/',
      demoUrl:/^https?:\/\//i.test(item.url||'')?item.url:'',
      repositoryUrl:/^https:\/\/github\.com\/[^/]+\/[^/?#]+/i.test(item.sourceUrl||'')?item.sourceUrl:'',
    }];
  });
  if(category==='hot')items.sort((a,b)=>featured.get(a.key)-featured.get(b.key));
  const threejsFilters={
    counts:Object.fromEntries(THREEJS_CATEGORIES.map(([key])=>[key,threejsCatalog.items.filter(item=>matchesCategory(item,key)).length])),
    topics:threejsCatalog.topics,
  };
  return {items,title:'Three.js 案例库',cover:items[0]?.thumb,skipped:[],threejsFilters};
}

export const PICTURE_SITES = Object.freeze({
  threejs:{id:'threejs',label:'Three.js 案例库',client:'threejs',search:true,resolve:resolveThreejs},
  ...MUSIC_RESOLVERS,
  ...SHORT_VIDEO_RESOLVERS,
  pixiv: {
    id: 'pixiv',
    label: 'Pixiv 插画',
    client: 'pixiv',
    async resolve(ctx, opts) {
      return resolvePixiv(ctx, opts);
    },
  },
  safebooru: makeBooruSite({ id: 'safebooru', label: 'Safebooru', client: 'safebooru', host: 'safebooru.org', referer: 'https://safebooru.org/', dapi: true }),
  // Yande.re 常被企业网关按内容分类整域封禁（拦截页 1.1.1.3/disable/disable.htm，
  // url_type=访问网站/色情）：http / https / www / 纯 IP+Host / CDN 子域 / IPv6 全被 302 过去。
  // 不是站点 WAF，换 UA 或改 DNS 都没用，也不该去绕网络策略。
  // 它与 Konachan 同为 Danbooru 系、标签体系一致：主站拿不到图就回退 Konachan 的同标签结果，
  // 标题 / author / client 都标成 Konachan，不假装图来自 Yande.re（下载 Referer 也跟着换对）。
  yandere: (() => {
    const primary = makeBooruSite({ id: 'yandere', label: 'Yande.re', client: 'yandere', host: 'yande.re', referer: 'https://yande.re/', dapi: false });
    const mirror = makeBooruSite({ id: 'konachan', label: 'Yande.re', client: 'konachan', host: 'konachan.net', referer: 'https://konachan.net/', dapi: false });
    return {
      ...primary,
      async resolve(ctx, opts) {
        try { return await primary.resolve(ctx, opts); }
        catch (e) {
          const msg = String((e && e.message) || '');
          if (!/站点返回了网页而非数据|HTTP 000|ECONNRESET|ECONNREFUSED|超时|ENOTFOUND|没有返回任何图片|unable to verify|CERT_|certificate|self-signed/i.test(msg)) throw e;
          const fallback = await mirror.resolve(ctx, opts);
          return { ...fallback, title: `${fallback.title} · Konachan 同源（Yande.re 被网络拦截）`, author: 'Konachan 同源', client: 'konachan' };
        }
      },
    };
  })(),
  konachan: makeBooruSite({ id: 'konachan', label: 'Konachan', client: 'konachan', host: 'konachan.net', referer: 'https://konachan.net/', dapi: false }),
  wallhaven: resolveWallhaven,
  civitai: resolveCivitai,
  zcool: resolveZcool,
  designspiration: resolveDesignspiration,
  huaban: resolveHuaban,
  pexels: resolvePexels,
  flickr: resolveFlickr,
  '500px': resolve500px,
  xiaohongshu: resolveXiaohongshu,
  // Pinterest：不自己抓，resolve 转发给 pin-grabber（Pinterest 搜索/解析引擎，独立 Python 服务，由 AV 自动拉起）。
  // 关键词搜索 + 画板/作者/搜索页/直链解析 + 相似推荐全走 pin-grabber，下载复用 AV 管线（client:'pinterest' 走 image-store 白名单）。
  pinterest: {
    id: 'pinterest',
    label: 'Pinterest',
    client: 'pinterest',
    search: true,                               // 纯关键词由 pin-grabber 走它的搜索页
    async resolve(ctx, opts) {
      return resolvePinterest(ctx, opts);
    },
  },
  // 视频四站与图站同签名：前端瀑布流、下载管线、预览代理都复用，不另开端点。
  'pexels-video': resolvePexelsVideo,
  coverr: resolveCoverr,
  'civitai-video': resolveCivitaiVideo,
  'pixabay-video': resolvePixabayVideo,
  // 后续图站按同构签名在此追加：每个实现 resolve({url},{open,signal}) -> {items,title,author,cover,source,rendition}
});

/** 视频站 id 清单：平台池、设置页分组、前端模式推导都读这一份，别各处再抄一遍。 */
export const VIDEO_SITE_IDS = Object.freeze(['pexels-video', 'coverr', 'civitai-video', 'pixabay-video',...Object.keys(SHORT_VIDEO_RESOLVERS)]);

/** 图站 CDN 主机 → 预览代理需要的 Referer（防 hotlink 403）。 */
const PICTURE_CDN_HOSTS = [
  { re: /^threejs\.cc$/i, referer: THREEJS_ORIGIN+'/' },
  { re: /(?:^|\.)i?pximg\.net$/i, referer: 'https://www.pixiv.net/' },
  { re: /(?:^|\.)safebooru\.org$/i, referer: 'https://safebooru.org/' },
  { re: /(?:^|\.)yande\.re$/i, referer: 'https://yande.re/' },
  { re: /(?:^|\.)konachan\.(?:com|net)$/i, referer: 'https://konachan.com/' },
  { re: /(?:^|\.)wallhaven\.cc$/i, referer: 'https://wallhaven.cc/' },
  { re: /(?:^|\.)civitai\.com$/i, referer: 'https://civitai.com/' },
  { re: /(?:^|\.)zcool\.cn$/i, referer: 'https://www.zcool.com.cn/' },
  { re: /(?:^|\.)dspncdn\.com$/i, referer: 'https://www.designspiration.com/' },
  { re: /(?:^|\.)huaban\.com$/i, referer: 'https://huaban.com/' },
  { re: /(?:^|\.)pexels\.com$/i, referer: 'https://www.pexels.com/' },
  // 视频站的 CDN：/api/video 只放行白名单里的主机，漏一个就是「卡片黑屏、点了没反应」。
  // Pexels 与 Civitai 分别落在 pexels.com / civitai.com 的子域上，上面两条已覆盖。
  { re: /(?:^|\.)coverr\.co$/i, referer: 'https://coverr.co/' },
  { re: /(?:^|\.)pixabay\.com$/i, referer: 'https://pixabay.com/' },
  { re: /(?:^|\.)staticflickr\.com$/i, referer: 'https://www.flickr.com/' },
  // 500px 的图走阿里云式的对象存储 CDN，域名是 500px.cloud / 500px.org 两种都可能出现。
  { re: /(?:^|\.)500px\.(?:cloud|org)$/i, referer: 'https://500px.com/' },
  { re: /(?:^|\.)pinimg\.com$/i, referer: 'https://www.pinterest.com/' },
  { re: /(?:^|\.)artstation\.com$/i, referer: 'https://www.artstation.com/' },
  // 小红书的图走 xhscdn（原图 sns-img-*、视频 sns-video-*），CDN 本身不校验 referer，
  // 但预览代理要认得出这是「图站 CDN」才放行。
  { re: /(?:^|\.)xhscdn\.com$/i, referer: 'https://www.xiaohongshu.com/' },
  { re: /(?:^|\.)(?:douyinpic|douyinvod|douyin|douyincdn|byteimg|ibytedtos|bytedance|snssdk|amemv)\.com$/i, referer: 'https://www.douyin.com/' },
  { re: /(?:^|\.)(?:kwimgs|yximgs|ksapisrv|kwaicdn|kwaivod)\.com$/i, referer: 'https://www.kuaishou.com/' },
  { re: /(?:^|\.)(?:bilivideo|bilibili|hdslb)\.(?:com|cn)$/i, referer: 'https://www.bilibili.com/' },
  { re: /(?:^|\.)(?:weibocdn|sinaimg|weibo)\.(?:com|cn)$/i, referer: 'https://weibo.com/' },
  { re: /(?:^|\.)(?:music\.126\.net|music\.163\.com)$/i, referer:'https://music.163.com/' },
  { re: /(?:^|\.)(?:kuwo\.cn|sycdn\.kuwo\.cn)$/i, referer:'https://www.kuwo.cn/' },
  { re: /(?:^|\.)(?:douyinstatic|bytecdn|byteoversea|douyinaudio)\.com$/i, referer:'https://music.douyin.com/' },
];
export const isPictureCdnHost = (host) => PICTURE_CDN_HOSTS.some((h) => h.re.test(host));
export const pictureRefererForHost = (host) => {
  const h = PICTURE_CDN_HOSTS.find((x) => x.re.test(host));
  return h ? h.referer : null;
};

/** 卡片缩略图「CDN 直出」规则表：给卡片用缩略图时，让 CDN 直接返回小图，
 *  省掉 /api/image 把整张原图下载回来再本地 sharp 缩到 384 的网络开销。
 *
 *  背景：多数图站在 resolver 层就给了缩略图变体（花瓣 _fw236 / flickr url_z / pexels medium…），
 *  原生就小，不需要这里再处理。只有「thumb === 原图地址」的平台才需要加规则 —— 目前是小红书。
 *
 *  新平台接入：若该平台卡片 thumb 是裸原图、且它的 CDN 支持 URL 参数缩放，在这里加一条：
 *    { re: /cdn 主机正则/, to: (u) => u.href + '?缩放参数' }
 *  to 返回空串表示这条规则不适用（如地址已带签名参数，改参数会破坏签名）。
 *  规则只作用于卡片缩略图请求；缓存 key 不变、原图兜底不变，改这里不影响下载/预览原图。 */
const CARD_THUMB_RULES = [
  {
    re: /(?:^|\.)xhscdn\.com$/i,
    // 腾讯云万象 imageView2：w/384 直出缩略图（实测 171KB→33KB）。
    // 带 query 的地址（sign/t 签名、已带 imageView2）绝不追加，否则签名失效 403。
    to: (u) => (u.search ? '' : `${u.href}?imageView2/2/w/384/format/webp/q/80`),
  },
];
/** 卡片缩略图回源地址：命中 CDN 直出规则返回小图地址，否则返回空串（调用方用原图）。 */
export function cardThumbUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return ''; }
  if (!/^https?:$/i.test(u.protocol)) return '';
  const rule = CARD_THUMB_RULES.find((item) => item.re.test(u.hostname));
  return rule ? rule.to(u) || '' : '';
}

export const PICTURE_PROGRESS_SITES = Object.freeze(['wallhaven', 'civitai', 'huaban', 'pexels', 'flickr', '500px', 'pinterest']);

/** 统一入口：图站名 -> 抓取结果（与 collectImageAssets 同构）。 */
export async function collectPictureAssets(site, { url } = {}, options = {}) {
  const source = PICTURE_SITES[site];
  if (!source) throw new Error('这个图站暂时不支持抓取');
  // maxItems：预览时只抓前 N 张（各 resolver 会在分页循环里提前收手，省掉大部分网络请求）；
  // 下载走 runImageJob 不传这个值，仍然抓整站全量。
  const raw = Number(options.maxItems);
  const maxItems = Number.isFinite(raw) && raw > 0 ? raw : Infinity;
  let emitted = 0;
  const onProgress = options.onProgress ? plan => {
    const items = (plan.items || []).slice(emitted);
    emitted = (plan.items || []).length;
    options.onProgress({
      ...plan, items, source: url, platform: source.id, client: source.client, label: source.label,
      title: plan.title || source.label, author: plan.author || plan.items?.[0]?.author || '',
      cover: plan.cover || plan.items?.[0]?.thumb || plan.items?.[0]?.url || '',
    });
  } : undefined;
  const result = await source.resolve({ url }, { ...options, maxItems, onProgress });
  const all = Array.isArray(result.items) ? result.items : [];
  // 两级解析（mode:'boards'）：这一层给的是「画板卡片」而不是图片，条目数与截断都按画板算。
  // 前端据此渲染画板墙，点某块画板再发一次解析请求取它的图片，下载仍只发生在图片层。
  if (Array.isArray(result.boards)) {
    return { ...result, items: all, boards: result.boards, total:result.total??result.boards.length, truncated:result.truncated===true, platform: source.id, client: source.client, label: source.label };
  }
  const items = maxItems === Infinity ? all : all.slice(0, maxItems);
  return {
    ...result,
    items,
    total: all.length,
    truncated: typeof result.truncated==='boolean'?result.truncated:maxItems !== Infinity && all.length >= maxItems,
    platform: source.id,
    // resolver 显式改了 client 时以它为准（如 yandere 回退到 Konachan 图床，Referer 要跟着换）；
    // 其余站点 result 里没有 client，行为不变。
    client: result.client || source.client,
    label: source.label,
  };
}

export const isPictureSite = (platform) => Boolean(PICTURE_SITES[platform]);
