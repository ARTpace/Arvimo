// 应用内取色器：接管 <input type="color">。
//
// 为什么不用原生：Chromium / WebView2 的 type=color 会弹 Windows 的取色对话框，
// 深浅、圆角、按钮全是系统的一套，出现在设置 / 筛选面板里很突兀。
//
// 做法与 picker.js 相同：保留 input 当唯一数据源（.value / input / change 照旧），
// 点击时挡住原生弹窗，改成自己的色板 + 十六进制输入。隐藏的 input（筛选面板的
// 「添加自定义色」）没有尺寸，就落在用户最后点过的位置。
const COLORS = [
  '#c9f581', '#a5c880', '#7ba05b', '#4e751f', '#e8f5c8', '#ffffff',
  '#8fd3ff', '#4ea8de', '#2f7bbf', '#1d4f91', '#cfe9ff', '#dbe7f1',
  '#8be0c2', '#35b58c', '#18856b', '#0f5f4c', '#d7fff3', '#9aa7b4',
  '#ffd166', '#f4a259', '#e07a5f', '#c94c4c', '#ffd9d1', '#5b6673',
  '#c792ea', '#9a6fd1', '#6c4bb5', '#3d2a78', '#efe3ff', '#2a3440',
  '#ff9ecb', '#e5679b', '#b23a70', '#7a1f4d', '#ffe3ef', '#10161f',
];
const PANEL_ID = 'av-color-pop';

const normalize = (value) => {
  const text = String(value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(text)) return `#${text.slice(1).split('').map((c) => c + c).join('')}`.toLowerCase();
  return '';
};

let panel = null;
let currentInput = null;
let lastPointer = null;
let bound = false;

function ensurePanel() {
  if (panel) return panel;
  if (typeof document === 'undefined' || !document.body) return null;
  panel = document.createElement('div');
  panel.className = 'av-color-pop';
  panel.id = PANEL_ID;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '选择颜色');
  panel.setAttribute('popover', 'manual');
  panel.innerHTML = `<div class="av-color-head"><span>选择颜色</span><button type="button" class="icon-button" data-color-close aria-label="关闭取色">×</button></div>
    <div class="av-color-grid" data-color-grid></div>
    <label class="av-color-hex"><span>HEX</span><input type="text" data-color-hex maxlength="7" spellcheck="false" autocomplete="off" aria-label="十六进制颜色"></label>`;
  document.body.append(panel);
  panel.addEventListener('click', (event) => {
    const swatch = event.target.closest?.('[data-color-value]');
    if (swatch) { apply(swatch.dataset.colorValue); return; }
    if (event.target.closest?.('[data-color-close]')) close();
  });
  panel.querySelector('[data-color-hex]').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const hex = normalize(event.target.value);
    if (hex) apply(hex);
    else event.target.select();
  });
  return panel;
}

function paint() {
  if (!panel || !currentInput) return;
  const value = normalize(currentInput.value) || '#c9f581';
  const grid = panel.querySelector('[data-color-grid]');
  const list = COLORS.includes(value) ? COLORS : [value, ...COLORS];
  grid.innerHTML = list.map((hex) => `<button type="button" class="av-color-cell${hex === value ? ' active' : ''}" data-color-value="${hex}" title="${hex}" aria-label="${hex}" style="--swatch:${hex}"></button>`).join('');
  const hexInput = panel.querySelector('[data-color-hex]');
  hexInput.value = value;
}

function place(anchor) {
  if (!panel) return;
  const rect = anchor?.getBoundingClientRect?.();
  const width = panel.offsetWidth || 232;
  const height = panel.offsetHeight || 260;
  let x = rect && (rect.width || rect.height) ? rect.left : (lastPointer?.x ?? (window.innerWidth - width) / 2);
  let y = rect && (rect.width || rect.height) ? rect.bottom + 8 : (lastPointer?.y ?? (window.innerHeight - height) / 2);
  if (rect && (rect.width || rect.height) && y + height > window.innerHeight - 8) y = Math.max(8, rect.top - height - 8);
  x = Math.max(8, Math.min(x, window.innerWidth - width - 8));
  y = Math.max(8, Math.min(y, window.innerHeight - height - 8));
  panel.style.left = `${x}px`;
  panel.style.top = `${y}px`;
}

function open(input, anchor) {
  const node = ensurePanel();
  if (!node) return;
  // 取色器在设置弹窗里打开时，把面板挪进该 dialog：模态框的 inert 不会挡住它，
  // 再靠 popover 进 top layer，避免被 dialog 的 overflow 裁掉。
  const host = input.closest?.('dialog');
  if (host && node.parentElement !== host) host.append(node);
  else if (!host && node.parentElement !== document.body) document.body.append(node);
  // 弹窗关掉时取色浮层不能留在 top layer 里。
  if (host) host.addEventListener('close', close, {once: true});
  currentInput = input;
  node.hidden = false;
  paint();
  place(anchor || input);
  if (typeof node.showPopover === 'function') {
    try { if (!node.matches(':popover-open')) node.showPopover(); } catch { /* 老内核退回普通 fixed */ }
  }
  node.querySelector('[data-color-hex]')?.focus({preventScroll: true});
  node.querySelector('[data-color-hex]')?.select();
}

function close() {
  if (!panel) return;
  panel.hidden = true;
  if (typeof panel.hidePopover === 'function') {
    try { if (panel.matches(':popover-open')) panel.hidePopover(); } catch { /* 已关 */ }
  }
  currentInput = null;
}

function apply(hex) {
  const input = currentInput;
  const value = normalize(hex);
  if (!input || !value) return;
  if (input.value !== value) {
    input.value = value;
    input.dispatchEvent(new Event('input', {bubbles: true}));
    input.dispatchEvent(new Event('change', {bubbles: true}));
  }
  close();
}

/** 全局接管 type=color。可重复调用。 */
export function setupColorPickers(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.addEventListener || bound) return;
  bound = true;
  doc.addEventListener('pointerdown', (event) => {
    lastPointer = {x: event.clientX, y: event.clientY};
  }, true);
  doc.addEventListener('click', (event) => {
    const input = event.target?.closest?.('input[type=color]');
    if (!input) return;
    // 挡住原生系统取色框；隐藏的 input（.click() 触发）也走同一套。
    event.preventDefault();
    event.stopPropagation?.();
    open(input, input);
  }, true);
  doc.addEventListener('pointerdown', (event) => {
    if (!panel || panel.hidden) return;
    if (panel.contains(event.target) || event.target?.closest?.('input[type=color]')) return;
    close();
  }, true);
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel && !panel.hidden) { event.preventDefault(); close(); }
  });
  window.addEventListener('resize', () => { if (panel && !panel.hidden) place(currentInput); });
  window.addEventListener('scroll', () => { if (panel && !panel.hidden) place(currentInput); }, {passive: true, capture: true});
}
