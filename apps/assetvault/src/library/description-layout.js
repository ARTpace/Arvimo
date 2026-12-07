// 小红书等长笔记正文常把「1. / - 」全挤在一段里，读起来是一整坨。
// 这里只做结构切分：空行分段、序号转有序列表、短横线转项目符号；
// 片段里的文本仍交回调用方做转义 / 话题按钮 / 参考链接渲染，避免两处规则打架。
const MARKER_RE = /(^|[\s。；！？：])((?:[（(]?\d{1,2}[）).、．](?!\d)|[①②③④⑤⑥⑦⑧⑨⑩])[ \t]*|[-•·*]+[ \t]+)/gm;

function scan(text) {
 const tokens = [];
 let pos = 0;
 for (const match of text.matchAll(MARKER_RE)) {
  const start = match.index + match[1].length;
  if (start > pos) tokens.push({type: 'text', text: text.slice(pos, start)});
  const marker = match[2];
  tokens.push({type: /^[-•·*]/.test(marker) ? 'bullet' : 'ordered', marker});
  pos = start + marker.length;
 }
 if (pos < text.length) tokens.push({type: 'text', text: text.slice(pos)});
 return tokens;
}

function pushParagraphs(blocks, text) {
 for (const chunk of text.split(/\n{2,}/)) {
  const value = chunk.trim();
  if (value) blocks.push({type: 'p', text: value});
 }
}

function buildBlocks(text) {
 const blocks = [];
 let list = null, item = null, sub = null;
 for (const token of scan(text)) {
  if (token.type === 'text') {
   if (list) {
    const target = sub || item;
    if (target) target.text += token.text;
    else pushParagraphs(blocks, token.text);
   } else pushParagraphs(blocks, token.text);
   continue;
  }
  if (token.type === 'ordered') {
   if (list?.type !== 'ol') {
    list = {type: 'ol', items: []};
    blocks.push(list);
   }
   item = {text: '', sub: []};
   list.items.push(item);
   sub = null;
   continue;
  }
  if (list?.type === 'ol' && item) {
   sub = {text: ''};
   item.sub.push(sub);
  } else {
   if (list?.type !== 'ul') {
    list = {type: 'ul', items: []};
    blocks.push(list);
   }
   sub = {text: ''};
   list.items.push(sub);
   item = null;
  }
 }
 return blocks;
}

function inline(value, renderText) {
 return String(value || '').split('\n').map(line => renderText(line.trim())).filter(Boolean).join('<br>');
}

function renderList(block, renderText) {
 const tag = block.type === 'ol' ? 'ol' : 'ul';
 const cls = block.type === 'ol' ? 'pv-rich-ol' : 'pv-rich-ul';
 const items = block.items.map(entry => {
  const children = entry.sub?.length
   ? `<ul class="pv-rich-list pv-rich-ul">${entry.sub.map(child => `<li>${inline(child.text, renderText)}</li>`).join('')}</ul>`
   : '';
  return `<li>${inline(entry.text, renderText)}${children}</li>`;
 }).join('');
 return `<${tag} class="pv-rich-list ${cls}">${items}</${tag}>`;
}

/** 把原始正文排成段落 / 序号列表 HTML；renderText 负责单段文本的安全渲染。 */
export function layoutDescription(value, renderText = text => text) {
 const text = String(value ?? '').replace(/\r\n?/g, '\n');
 if (!text.trim()) return '';
 const blocks = buildBlocks(text);
 if (!blocks.length) return '';
 const html = blocks.map(block => block.type === 'p'
  ? `<p>${inline(block.text, renderText)}</p>`
  : renderList(block, renderText)).join('');
 return `<div class="pv-rich-text">${html}</div>`;
}
