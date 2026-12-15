// 应用内 tooltip：接管元素上的 title 属性。
//
// 原生 title 的提示框是系统画的：浅底、系统字体、圆角与深色界面完全不搭，而且延迟
// 一秒多才出现。这里把 title 临时搬走，换成自己的浮层（带 popover，能盖在模态弹窗上），
// 指针离开再把 title 还回去 —— 其他代码读 title / aria-label 不受影响。
const DELAY = 420;
const PANEL_ID = 'av-tooltip';

let panel = null;
let hovered = null;
let timer = 0;
let bound = false;
// 鼠标点完之后的抑制窗口：这一小段里既不响应 focus，也不响应浏览器重排后误发的 pointerover。
let suppressUntil = 0;

function ensurePanel() {
  if (panel) return panel;
  if (typeof document === 'undefined' || !document.body) return null;
  panel = document.createElement('div');
  panel.className = 'av-tip';
  panel.id = PANEL_ID;
  panel.setAttribute('role', 'tooltip');
  panel.setAttribute('popover', 'manual');
  panel.hidden = true;
  document.body.append(panel);
  return panel;
}

function place(anchor) {
  if (!panel || !anchor?.getBoundingClientRect) return;
  const box = anchor.getBoundingClientRect();
  const width = panel.offsetWidth || 200;
  const height = panel.offsetHeight || 32;
  let left = box.left + box.width / 2 - width / 2;
  let top = box.top - height - 8;
  if (top < 8) top = box.bottom + 8;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  top = Math.max(8, Math.min(top, window.innerHeight - height - 8));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

function show(anchor, text) {
  const node = ensurePanel();
  if (!node) return;
  // 弹窗里的 title 也要能显示：面板跟着锚点进同一个 dialog，再借 popover 进 top layer。
  const host = anchor.closest?.('dialog');
  if (host && node.parentElement !== host) host.append(node);
  else if (!host && node.parentElement !== document.body) document.body.append(node);
  node.textContent = text;
  node.hidden = false;
  if (typeof node.showPopover === 'function') {
    try { if (!node.matches(':popover-open')) node.showPopover(); } catch { /* 老内核退回普通 fixed */ }
  }
  place(anchor);
}

function hide() {
  clearTimeout(timer);
  timer = 0;
  if (hovered) {
    // 还回 title：期间如果有代码改过 title，用新的值，别覆盖。
    if (!hovered.hasAttribute('title') && hovered.dataset.avTipTitle) {
      hovered.setAttribute('title', hovered.dataset.avTipTitle);
    }
    delete hovered.dataset.avTipTitle;
  }
  hovered = null;
  if (!panel) return;
  panel.hidden = true;
  if (typeof panel.hidePopover === 'function') {
    try { if (panel.matches(':popover-open')) panel.hidePopover(); } catch { /* 已关 */ }
  }
}

function schedule(anchor, text) {
  clearTimeout(timer);
  timer = setTimeout(() => show(anchor, text), DELAY);
}

function titleOf(node) {
  if (!node || node.nodeType !== 1) return null;
  // 资产库网格里的卡片一悬停就弹一条「打开…」的浮层，整屏都在跳，用户 2026-12-10 要求去掉：
  // 库内卡片不做悬浮提示（发现页照旧，那里 title 还承担看全名的职责）。
  if (node.closest?.('#grid') && document.body?.dataset?.route === 'library') return null;
  // 这些标签的 title 是给读屏 / iframe 的可访问名称，不是悬浮提示，别接管。
  if (/^(IFRAME|IMG|INPUT|TEXTAREA|SELECT|OPTION|AREA|VIDEO|AUDIO|SVG)$/.test(node.tagName)) return null;
  // 已有自绘提示（data-tip / .tip）的组件不重复接管。
  if (node.hasAttribute('data-tip') || node.classList?.contains('tip')) return null;
  if (node.hasAttribute('data-native-title')) return null;
  const text = (node.getAttribute('title') || '').trim();
  return text ? {node, text} : null;
}

/** 全局接管 title 提示。可重复调用。 */
export function setupTooltips(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.addEventListener || bound) return;
  bound = true;
  doc.addEventListener('pointerover', (event) => {
    if (Date.now() < suppressUntil) return;
    const hit = titleOf(event.target?.closest?.('[title]'));
    if (!hit) return;
    if (hit.node === hovered) return;
    hide();
    hovered = hit.node;
    hovered.dataset.avTipTitle = hit.text;
    hovered.removeAttribute('title');
    schedule(hovered, hit.text);
  }, true);
  doc.addEventListener('pointerout', (event) => {
    if (!hovered) return;
    // 指针从悬停元素（或它的子孙）里出去就该收起提示。
    // 旧写法还比对了 [title]，可这时 title 已经被搬进 dataset，比对必然失配 → 提示会留在屏幕上。
    if (event.relatedTarget && hovered.contains(event.relatedTarget)) return;
    hide();
  }, true);
  doc.addEventListener('pointerdown', () => {
    // 点击带来的 focus 不该再把提示弹出来（2026-12-10：鼠标已经移开，点一下别处提示又冒出来）。
    // 鼠标操作后的一小段窗口里，focusin / pointerover 一律不生效；键盘 Tab 进来才立即显示。
    suppressUntil = Date.now() + 700;
    hide();
  }, true);
  doc.addEventListener('close', hide, true);
  doc.addEventListener('focusin', (event) => {
    if (Date.now() < suppressUntil) return;
    const hit = titleOf(event.target?.closest?.('[title]'));
    if (!hit) return;
    hide();
    hovered = hit.node;
    hovered.dataset.avTipTitle = hit.text;
    hovered.removeAttribute('title');
    show(hovered, hit.text);
  }, true);
  doc.addEventListener('focusout', (event) => {
    if (hovered && hovered.contains(event.target)) hide();
  }, true);
  window.addEventListener('scroll', hide, {passive: true, capture: true});
  window.addEventListener('resize', hide);
}
