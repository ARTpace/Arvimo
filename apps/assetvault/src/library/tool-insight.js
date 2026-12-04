// 工具名 / 划词 AI 解析：直接借用首页那一个灵动岛（#search-panel），不再另造组件。
// 岛用 popover 进 top layer，晚于 modal dialog 进入，才盖在预览弹窗之上。
import {esc} from './html-esc.js';
import {openExternal} from './open-url.js';

const PREVIEW_IDS = ['#preview-dialog', '#file-preview-dialog'];
const IDLE = 'AI 解析 · 点正文蓝色工具名';
// 链接按钮只放图标，语义留给 aria-label；仓库按钮只在真实仓库地址时出现。
const ICON_REPO = '<svg class="pv-link-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.42 7.42 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
const ICON_SITE = '<svg class="pv-link-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.7 5.7 3.7 9S14.5 18.3 12 21c-2.5-2.7-3.7-5.7-3.7-9S9.5 5.7 12 3z"/></svg>';
const ICON_SEARCH = '<svg class="pv-link-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/></svg>';
const iconButton = (url, icon, label) => `<button type="button" data-tool-open="${esc(url)}" aria-label="${esc(label)}">${icon}</button>`;
const isRepoUrl = value => {
 try {
  const url = new URL(value);
  return /^(github\.com|gitlab\.com|gitee\.com|bitbucket\.org)$/i.test(url.hostname.replace(/^www\./, '')) && /^\/[^/]+\/[^/]+/.test(url.pathname);
 } catch { return false; }
};
let borrowed = null;
let boundPanel = null;

// 完整文字进岛下方的纸条，按句分行逐行显现。
const printLines = text => {
 const raw = String(text || '').trim();
 const chunks = raw.match(/[^。！？；!?;]+[。！？；!?;]?/g) || [raw];
 const lines = chunks.length > 5 ? [...chunks.slice(0, 4), chunks.slice(4).join('')] : chunks;
 return lines.map((line, i) => `<span class="pv-print-line" style="--i:${i}">${esc(line.trim())}</span>`).join('');
};

function islandParts() {
 const panel = document.getElementById('search-panel');
 const sticky = panel?.closest('.search-sticky');
 if (!panel || !sticky) return null;
 return {panel, sticky, line: panel.querySelector('.island-rest-line')};
}

function bindPanel() {
 const panel = borrowed?.panel;
 if (!panel || boundPanel === panel) return;
 boundPanel = panel;
 // 岛内点击照常展开搜索 / 聚焦输入框；只把事件挡在 host 这一层，别冒泡到大图预览。
 panel.addEventListener('click', event => {
  const button = event.target.closest?.('[data-tool-open]');
  if (button) { event.preventDefault(); event.stopPropagation(); openExternal(button.dataset.toolOpen); }
 });
 // 岛与纸条都在 modal 之外，事件冒泡到 document 会让预览把这一下当「点遮罩」。
 const host = borrowed.host;
 for (const type of ['pointerdown', 'pointerup', 'click']) {
  host.addEventListener(type, event => event.stopPropagation());
 }
}

function borrow() {
 if (borrowed?.host?.isConnected) {
  // 已打开时重新 show 一次，确保岛始终在最新打开的 modal 之上。
  try { borrowed.host.showPopover(); } catch {}
  bindPanel();
  return borrowed;
 }
 const parts = islandParts();
 if (!parts) return null;
 // 把真实的 #search-panel 搬进独立 popover 容器：容器带 .search-sticky[data-search-layout=island]，
 // 所以节点仍命中首页岛的全套 CSS；popover 本身晚于 modal dialog 进 top layer，才盖得住。
 const host = document.createElement('div');
 host.className = 'search-sticky tool-insight-sticky';
 host.dataset.searchLayout = 'island';
 host.dataset.toolInsightIsland = '1';
 const slot = document.createElement('div');
 slot.className = 'search-island-slot';
 host.appendChild(slot);
 borrowed = {
  ...parts, host, slot,
  prevParent: parts.panel.parentNode,
  prevNext: parts.panel.nextSibling,
  prevOpen: parts.panel.classList.contains('island-open'),
  prevLine: parts.line?.textContent ?? '',
 };
 parts.panel.classList.remove('island-open');
 parts.panel.dataset.aiInsight = '1';
 slot.appendChild(parts.panel);
 document.body.appendChild(host);
 host.setAttribute('popover', 'manual');
 try { host.showPopover(); } catch {}
 bindPanel();
 return borrowed;
}

function release() {
 if (!borrowed) return;
 const {panel, host, prevParent, prevNext, prevOpen, prevLine, line} = borrowed;
 if (line) line.textContent = prevLine;
 if (prevOpen) panel.classList.add('island-open');
 delete panel.dataset.aiInsight;
 delete panel.dataset.aiInsightLine;
 if (host.matches?.(':popover-open')) host.hidePopover?.();
 if (prevNext?.parentNode === prevParent) prevParent.insertBefore(panel, prevNext);
 else prevParent?.appendChild(panel);
 host.remove();
 panel.querySelector('.pv-island-drawer')?.remove();
 // 岛换了容器，宽度上限跟着变，让弹簧按新容器重算一次。
 panel.dispatchEvent(new CustomEvent('search-island-relayout'));
 borrowed = null;
 boundPanel = null;
}

function setLine(text) {
 const b = borrow();
 if (!b) return;
 b.panel.dataset.aiInsightLine = text;
 if (!b.line || b.line.textContent === text) return;
 b.line.textContent = text;
 if (b.line.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
 b.line.getAnimations?.().forEach(animation => animation.cancel());
 b.line.animate([{opacity:0,transform:'translateY(2px)'},{opacity:1,transform:'none'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});
}

function setDrawer(html = '') {
 const b = borrow();
 if (!b) return;
 let drawer = b.panel.querySelector('.pv-island-drawer');
 if (!drawer) {
  drawer = document.createElement('div');
  drawer.className = 'pv-island-drawer';
  b.panel.appendChild(drawer);
 }
 drawer.classList.remove('open');
 drawer.innerHTML = `<div class="pv-island-drawer-inner"><div class="pv-island-print">${html}</div></div>`;
 requestAnimationFrame(() => requestAnimationFrame(() => drawer.classList.add('open')));
}

function clearDrawer() {
 borrowed?.panel.querySelector('.pv-island-drawer')?.remove();
}

function resetIsland() {
 // 预览一打开就借用岛并显示默认提示；setLine 内部会完成 borrow。
 setLine(IDLE);
 clearDrawer();
}

function showBusy() {
 setLine('AI 正在解析…');
 setDrawer('<span class="pv-island-hint">正在向 AI 查询，请稍候</span>');
}

function showResult(name, data, fallbackUrl) {
 const links = [
  isRepoUrl(data.repo) && iconButton(data.repo, ICON_REPO, '打开仓库'),
  /^https?:\/\//i.test(data.site || '') && iconButton(data.site, ICON_SITE, '打开官网'),
 ].filter(Boolean).join('');
 const summary = esc(data.summary || `${name}：暂无简介`);
 setLine(`已解析 · ${name}`);
 setDrawer(`${printLines(summary)}${links ? `<span class="pv-island-links">${links}</span>` : ''}`);
}

function showError(fallbackUrl) {
 setLine('解析失败');
 setDrawer(`<span class="pv-island-error">AI 解析失败，请稍后重试</span><span class="pv-island-links">${iconButton(fallbackUrl, ICON_SEARCH, 'GitHub 搜索')}</span>`);
}

function runInsight(name, anchor, fallbackUrl) {
 if (!name) { openExternal(fallbackUrl); return; }
 showBusy();
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), 20000);
 fetch('/api/ai/tool-lookup', {
  method: 'POST',
  headers: {'Content-Type': 'application/json', 'X-SFX-Local': '1'},
  body: JSON.stringify({name}),
  signal: controller.signal,
 }).then(async response => {
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  return response.json();
 }).then(data => {
  clearTimeout(timer);
  if (!borrowed) return;
  if (data?.error) throw Error(data.error);
  showResult(name, data, fallbackUrl);
 }).catch(error => {
  clearTimeout(timer);
  if (!borrowed) return;
  const message = String(error?.message || '');
  let reason = 'AI 解析失败，请稍后重试';
  if (/HTTP 401|HTTP 403/.test(message)) reason = 'AI 接口未授权，请在「AI 接入」里配置密钥';
  else if (/HTTP 404/.test(message)) reason = 'AI 接口不存在，请检查接入地址';
  else if (/abort|timeout|超时/i.test(message)) reason = 'AI 解析超时，请稍后重试';
  else if (message && !/^HTTP/.test(message)) reason = message;
  setLine('解析失败');
  setDrawer(`<span class="pv-island-error">${esc(reason)}</span><span class="pv-island-links">${iconButton(fallbackUrl, ICON_SEARCH, 'GitHub 搜索')}</span>`);
 });
}

export function openToolInsight(anchor, fallbackUrl) {
 runInsight(String(anchor?.dataset?.pvCopy || '').trim(), anchor, fallbackUrl);
}

/** 划词解析：在预览正文选中一段文字后，冒出「AI 解析」小按钮，复用同一个岛。 */
let selectionBubble = null;
function clearSelectionBubble() {
 if (selectionBubble) { selectionBubble.remove(); selectionBubble = null; }
}

function initSelectionInsight() {
 document.addEventListener('mouseup', event => {
  setTimeout(() => {
   const selected = String(window.getSelection?.()?.toString() || '').trim().slice(0, 120);
   const description = selected && event.target?.closest?.('.picture-description');
   const dialog = description?.closest?.('dialog[open]');
   if (!dialog || !selected) { clearSelectionBubble(); return; }
   clearSelectionBubble();
   const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
   selectionBubble = document.createElement('button');
   selectionBubble.type = 'button';
   selectionBubble.className = 'pv-selection-insight';
   selectionBubble.textContent = 'AI 解析';
   selectionBubble.style.left = `${Math.min(Math.max(12, rect.left), window.innerWidth - 92)}px`;
   selectionBubble.style.top = `${Math.max(12, rect.top - 34)}px`;
   selectionBubble.addEventListener('mousedown', e => e.preventDefault());
   selectionBubble.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    const fallbackUrl = `https://github.com/search?q=${encodeURIComponent(selected)}&type=repositories`;
    clearSelectionBubble();
    window.getSelection()?.removeAllRanges();
    runInsight(selected, dialog, fallbackUrl);
   });
   dialog.appendChild(selectionBubble);
  }, 0);
 });
 document.addEventListener('mousedown', event => {
  if (!event.target?.closest?.('.pv-selection-insight')) clearSelectionBubble();
 });
}

/** 两个预览弹窗一打开就借用首页灵动岛；关闭时归还，首页状态原样恢复。 */
export function initPreviewIsland() {
 for (const id of PREVIEW_IDS) {
  const dialog = document.querySelector(id);
  if (!dialog || dialog.dataset.toolIslandBound) continue;
  dialog.dataset.toolIslandBound = '1';
  new MutationObserver(() => {
   if (dialog.open) resetIsland();
   else if (borrowed) release();
  }).observe(dialog, {attributes: true, attributeFilter: ['open']});
 }
}

function initToolInsight() {
 initPreviewIsland();
 initSelectionInsight();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initToolInsight, {once: true});
else initToolInsight();

document.addEventListener('keydown', event => {
 if (event.key === 'Escape' && borrowed) resetIsland();
}, true);
