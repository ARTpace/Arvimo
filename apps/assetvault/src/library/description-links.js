// 预览正文里的参考地址：只在渲染时解析，不改原始数据，老笔记也能立刻点。
// 规则、URL 拼接、图标都收在表里；加平台只加一条规则，不碰渲染逻辑。
// 普通文本一律 esc()，只有命中规则的片段才生成可点按钮，避免笔记正文变成注入点。
import {esc} from './html-esc.js';

const ICONS = {
 github: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>',
 bilibili: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3l3 3M17 3l-3 3M4 7h16v12H4zM9 12h.01M15 12h.01"/></svg>',
 steam: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="8" cy="12" r="2"/><path d="M14 9l6 3-6 3z"/></svg>',
 artstation: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M2 18 7.5 7h4l4.8 11h-3l-1-2.4H9.6L8.6 18zm5.2-5h2.8L9 10zM18 7h1.5v11H18z"/></svg>',
 youtube: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="4"/><path fill="currentColor" stroke="none" d="M10 9l6 3-6 3z"/></svg>',
 weibo: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M4 12s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/></svg>',
 link: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.5-1.5"/></svg>',
 search: '<svg class="pv-ref-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg>',
};

// 常见英文短语，挡住 day-to-day 这类被 kebab-case 误判的写法。
const STOP_SLUGS = new Set(['day-to-day', 'one-to-one', 'in-depth', 'up-to-date', 'well-known', 'state-of-the-art', 'two-factor', 'e-mail']);

const trimRef = value => String(value || '').replace(/^[._\-]+|[._\-]+$/g, '');

const iconForUrl = url => {
 if (/^https?:\/\/github\.com\//i.test(url)) return 'github';
 if (/^https?:\/\/(?:www\.)?bilibili\.com\//i.test(url)) return 'bilibili';
 if (/^https?:\/\/store\.steampowered\.com\//i.test(url)) return 'steam';
 if (/^https?:\/\/(?:www\.)?artstation\.com\//i.test(url)) return 'artstation';
 if (/^https?:\/\/(?:www\.)?youtube\.com\//i.test(url)) return 'youtube';
 if (/^https?:\/\/t\.cn\//i.test(url)) return 'weibo';
 return 'link';
};

const RULES = [
 {
  id: 'github',
  re: /\bgithub(?:\s*[:：]\s*|\.com\/)([\w.-]+)\/([\w.-]+)\b/gi,
  build: ([, owner, repo]) => {
   const user = trimRef(owner);
   const name = trimRef(repo);
   if (!user || !name) return null;
   return {url: `https://github.com/${user}/${name}`, label: `${user}/${name}`, icon: 'github'};
  },
 },
 {
  id: 'bilibili',
  re: /\b(?:BV[0-9A-Za-z]{10}|av\d{3,})\b/g,
  build: ([raw]) => ({url: `https://www.bilibili.com/video/${raw}`, label: raw, icon: 'bilibili'}),
 },
 {
  id: 'steam',
  re: /\bsteam\s*[:：]\s*(?:app\/)?(\d{3,})\b|\bstore\.steampowered\.com\/app\/(\d{3,})\b/gi,
  build: ([, shorthand, bare]) => {
   const id = shorthand || bare;
   return {url: `https://store.steampowered.com/app/${id}/`, label: `Steam ${id}`, icon: 'steam'};
  },
 },
 {
  id: 'artstation',
  re: /\bartstation\s*[:：]\s*([\w-]{2,40})\b/gi,
  build: ([, name]) => ({url: `https://www.artstation.com/${name}`, label: name, icon: 'artstation'}),
 },
 {
  id: 'youtube',
  re: /\byoutube\s*[:：]\s*([\w-]{11})\b/gi,
  build: ([, id]) => ({url: `https://www.youtube.com/watch?v=${id}`, label: `YouTube ${id}`, icon: 'youtube'}),
 },
 {
  id: 'weibo',
  re: /\bt\.cn\/[A-Za-z0-9]{3,}\b/gi,
  build: ([raw]) => ({url: `https://${raw}`, label: raw, icon: 'weibo'}),
 },
 {
  id: 'url',
  re: /\bhttps?:\/\/[^\s<>"'，。；！？、（）【】《》]+/gi,
  build: ([raw]) => {
   const url = raw.replace(/[.,;:!?，。；！？、）】》]+$/, '');
   if (!/^https?:\/\//i.test(url)) return null;
   const label = url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
   return {url, label: label.length > 42 ? `${label.slice(0, 39)}…` : label, icon: iconForUrl(url)};
  },
 },
 // 裸工具名：只认含连字符的 slug，生成 GitHub 仓库搜索入口而非假直链。排在最后，
 // 重叠时由 start/end 排序保证前面的精确规则（如 ArtStation、标准 URL）优先。
 {
  id: 'search',
  re: /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)+\b/gi,
  build: ([raw]) => {
   const name = raw.toLowerCase();
   if (name.length > 40 || STOP_SLUGS.has(name)) return null;
   return {
    url: `https://github.com/search?q=${encodeURIComponent(name)}&type=repositories`,
    label: raw,
    icon: 'search',
    kind: 'search',
    copy: raw,
   };
  },
 },
];

// 扫描与去重只做一次，渲染和结构化存储共用同一批命中结果。
function findHits(value) {
 const text = String(value ?? '');
 if (!text) return {text, hits: []};
 const hits = [];
 for (const rule of RULES) {
  rule.re.lastIndex = 0;
  let match;
  while ((match = rule.re.exec(text))) {
   const link = rule.build(match);
   if (link?.url) hits.push({start: match.index, end: match.index + match[0].length, id: rule.id, raw: match[0], ...link});
   if (!match[0]) rule.re.lastIndex++;
  }
 }
 hits.sort((a, b) => a.start - b.start || b.end - a.end);
 const picked = [];
 let cursor = 0;
 for (const hit of hits) {
  if (hit.start < cursor) continue;
  picked.push(hit);
  cursor = hit.end;
 }
 return {text, hits: picked};
}

/** 结构化参考链接：供入库、按来源筛选、重复引用聚合使用，字段与渲染规则同源。 */
export function extractReferences(value) {
 const {hits} = findHits(value);
 const seen = new Set(), refs = [];
 for (const hit of hits) {
  if (seen.has(hit.url)) continue;
  seen.add(hit.url);
  refs.push({id: hit.id, text: hit.raw, url: hit.url, label: hit.label, icon: hit.icon || 'link'});
 }
 return refs;
}

export function linkifyDescription(value) {
 const {text, hits} = findHits(value);
 if (!hits.length) return esc(text);
 let html = '';
 let pos = 0;
 for (const hit of hits) {
  if (hit.start > pos) html += esc(text.slice(pos, hit.start));
  const icon = hit.icon || 'link';
  const isSearch = hit.kind === 'search';
  const copied = hit.copy || hit.url;
  // 搜索胶囊默认只显示名字，放大镜等悬停再出现，正文不糊成图标串。
  const glyph = isSearch ? `<span class="pv-ref-hover-icon">${ICONS.search}</span>` : (ICONS[icon] || ICONS.link);
  html += `<button type="button" class="pv-ref-link" data-ref-url="${esc(hit.url)}" data-pv-copy="${esc(copied)}" data-pv-label="${isSearch ? '工具名' : '参考链接'}" data-ref-icon="${esc(icon)}" data-ref-kind="${isSearch ? 'search' : 'ref'}" aria-label="${isSearch ? '搜索工具' : '打开参考链接'}：${esc(copied)}">${esc(hit.label)}${glyph}</button>`;
  pos = hit.end;
 }
 if (pos < text.length) html += esc(text.slice(pos));
 return html;
}

/** 正文里被识别为工具名的裸 slug，去重保序，供侧栏汇总。 */
export function extractMentions(value) {
 return extractReferences(value).filter(ref => ref.id === 'search');
}

/** 侧栏「提及工具」区块 HTML；一段都没命中时返回空串。 */
export function mentionChips(value) {
 const refs = extractMentions(value);
 if (!refs.length) return '';
 const chips = refs.map(ref => `<button type="button" class="pv-mention" data-ref-url="${esc(ref.url)}" data-pv-copy="${esc(ref.text)}" data-pv-label="工具名" data-ref-icon="search" data-ref-kind="search" aria-label="搜索工具：${esc(ref.text)}">${esc(ref.label)}${ICONS.search}</button>`).join('');
 return `<section class="pv-mentions"><span class="pv-desc-label">提及工具 · 点击搜索</span><div class="pv-mention-list">${chips}</div></section>`;
}
