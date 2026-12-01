// 收藏「整理」弹层：按主题把收藏归入已有分类，跨平台复用同一套界面。
//
// 只做一件事：把服务端算好的方案摆成一张能一眼看完的表，让你确认后一键应用。
// 所有判断都在服务端（xhs-classify.mjs），这里不重复打分、不猜、不改分类逻辑。
// 面向用户的字一律走 organize-copy.js：界面不出现平台名，容器名词由能力位传入。
//
// 交互只有三屏：范围 → 预览（含推荐新建） → 结果（带撤销）。

import {mountXhsClassifySchedule} from './xhs-classify-schedule-ui.js';
import {ORGANIZE_TITLE, organizeCopy} from './organize-copy.js';
const STYLE_ID = 'xhs-classify-style';
const LOCAL = { 'Content-Type': 'application/json', 'x-sfx-local': '1' };

const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 设置区图标：范围卡片、开关行各挑一个描线图形，省得全屏都是文字。
const ICON = {
  check: '<path d="M4.6 12.6l4.6 4.6L19.4 7"/>',
  layout: '<rect x="3.6" y="4.2" width="16.8" height="15.6" rx="2.2"/><path d="M3.6 9.6h16.8"/>',
  stack: '<path d="M12 3.8l8.2 4.2-8.2 4.2L3.8 8 12 3.8"/><path d="M3.8 12.4L12 16.6l8.2-4.2"/><path d="M3.8 16.6L12 20.8l8.2-4.2"/>',
  inbox: '<path d="M4 13.4l2.8-8h10.4l2.8 8v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 13.4h4.6l1 2h4.8l1-2H20"/>',
  folder: '<path d="M4 7.4a2 2 0 0 1 2-2h3.8l2 2.2H18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
  sparkle: '<path d="M11 4.4l1.6 4.8 4.8 1.6-4.8 1.6L11 17.2l-1.6-4.8L4.6 10.8l4.8-1.6z"/><path d="M18 15.4l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8z"/>',
  tag: '<path d="M4.6 10.6V6a1.4 1.4 0 0 1 1.4-1.4h4.6l8 8-6 6-8-8z"/><circle cx="8.2" cy="8.2" r="1.1"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name] || ''}</svg>`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.xcx-overlay{position:fixed;inset:0;z-index:60;background:var(--av-panel-solid,#060b12cc);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:24px}
body:has(.xcx-overlay) #xhs-task-dock{display:none}
.xcx-panel{width:min(880px,96vw);max-height:88vh;display:flex;flex-direction:column;background:var(--av-panel-raised,#141c26);color:var(--text,#dfe7ef);border:1px solid var(--av-line,#374557);transition:var(--t-surface);border-radius:12px;box-shadow:0 25px 100px #0009;overflow:hidden}
.xcx-head{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--av-line,#293646)}
.xcx-head h2{margin:0;font-size:13px;font-weight:600;flex:1}
.xcx-close{background:none;border:0;color:var(--muted,#8797a9);font-size:16px;line-height:1;cursor:pointer;padding:4px 6px;border-radius:6px}
.xcx-close:hover{background:color-mix(in srgb,var(--text,#dfe7ef) 7%,transparent);color:var(--text,#dfe7ef)}
.xcx-body{padding:16px 18px;overflow:auto;flex:1}
.xcx-lede{margin:0 0 13px;font-size:11px;line-height:1.7;color:var(--muted,#8797a9)}
.xcx-field{margin-bottom:13px}
.xcx-field-head{display:flex;align-items:baseline;gap:8px;margin-bottom:8px}
.xcx-field-head>span{font-size:12px;font-weight:600;letter-spacing:.2px;color:var(--text,#dfe7ef)}
.xcx-field-head>em{font-style:normal;font-size:10px;color:var(--muted,#8797a9);margin-left:auto}
.xcx-scope{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
.xcx-scope-card{position:relative;display:flex;align-items:center;gap:10px;padding:10px 11px;border:1px solid var(--av-line,#2b3a48);border-radius:8px;background:var(--av-panel-hover,#1d2733);cursor:pointer;transition:var(--t-card)}
.xcx-scope-card:hover{border-color:var(--muted,#8797a9);transform:translateY(-1px);box-shadow:0 4px 12px #0000001f,inset 0 1px 0 #ffffff0a}\n.xcx-scope-card:active{transform:translateY(0) scale(.99);transition-duration:var(--dur-press)}
.xcx-scope-card>input{position:absolute;opacity:0;pointer-events:none}
.xcx-scope-card:has(input:checked){border-color:var(--accent,#c9f581);background:var(--av-panel-hover,#1d2733)}
.xcx-scope-card.is-dim{opacity:.42;cursor:not-allowed}
.xcx-scope-card.is-dim:hover{border-color:var(--av-line,#2b3a48);transform:none}
.xcx-scope-ico{display:grid;place-items:center;width:30px;height:30px;flex:none;border-radius:8px;background:var(--av-panel-raised,#141c26);color:var(--muted,#8797a9);transition:color var(--dur-1) var(--ease-out),background-color var(--dur-1) var(--ease-out)}
.xcx-scope-ico svg{width:16px;height:16px}
.xcx-scope-card:has(input:checked) .xcx-scope-ico{color:var(--accent,#c9f581);background:color-mix(in srgb,var(--accent,#c9f581) 14%,transparent)}
.xcx-scope-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.xcx-scope-text>b{font-size:12px;font-weight:600;color:var(--text,#dfe7ef);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xcx-scope-text>small{font-size:10px;line-height:1.5;color:var(--muted,#8797a9);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.xcx-scope-mark{display:grid;place-items:center;width:16px;height:16px;margin-left:auto;flex:none;border-radius:50%;border:1px solid var(--av-line,#2b3a48);color:transparent;transition:background-color var(--dur-1) var(--ease-out),border-color var(--dur-1) var(--ease-out),color var(--dur-1) var(--ease-out)}
.xcx-scope-mark svg{width:10px;height:10px}
.xcx-scope-card:has(input:checked) .xcx-scope-mark{background:var(--accent,#c9f581);border-color:var(--accent,#c9f581);color:#1a2410}
.xcx-chips{display:flex;gap:7px;flex-wrap:wrap}
.xcx-chips>button{display:inline-flex;align-items:baseline;gap:4px;padding:8px 12px;border:1px solid var(--av-line,#2b3a48);border-radius:8px;background:var(--av-panel-hover,#1d2733);color:var(--muted,#8797a9);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;transition:var(--t-control)}
.xcx-chips>button:hover{border-color:var(--muted,#8797a9);color:var(--text,#dfe7ef)}
.xcx-chips>button.is-on{border-color:var(--accent,#c9f581);color:var(--accent,#c9f581);background:var(--av-panel-hover,#1d2733)}
.xcx-chips>button>i{display:inline;width:auto;font-style:normal;font-size:10px;color:var(--muted,#8797a9);opacity:.8}
.xcx-toggles{display:flex;flex-direction:column;gap:9px}
.xcx-switch-row{position:relative;display:flex;align-items:center;gap:11px;padding:10px 12px;border:1px solid var(--av-line,#2b3a48);border-radius:8px;background:var(--av-panel-hover,#1d2733);cursor:pointer;transition:var(--t-control)}
.xcx-switch-row:hover{border-color:var(--muted,#8797a9)}
.xcx-switch-row>input{position:absolute;opacity:0;pointer-events:none}
.xcx-switch-ico{display:grid;place-items:center;width:28px;height:28px;flex:none;border-radius:8px;background:var(--av-panel-raised,#141c26);color:var(--muted,#8797a9);transition:color var(--dur-1) var(--ease-out),background-color var(--dur-1) var(--ease-out)}
.xcx-switch-ico svg{width:15px;height:15px}
.xcx-switch-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.xcx-switch-text>b{font-size:12px;font-weight:600;color:var(--text,#dfe7ef)}
.xcx-switch-text>small{font-size:10px;line-height:1.5;color:var(--muted,#8797a9)}
.xcx-switch{margin-left:auto;position:relative;width:38px;height:21px;flex:none;border-radius:99px;background:var(--av-panel-raised,#141c26);transition:background-color var(--dur-1) var(--ease-out)}
.xcx-switch>i{position:absolute;top:2.5px;left:2.5px;display:block;width:16px;height:16px;border-radius:50%;background:var(--muted,#8797a9);box-shadow:0 1px 3px #0007;transition:transform var(--dur-3) var(--ease-spring),background-color var(--dur-1) var(--ease-out)}
.xcx-switch-row:has(input:checked){border-color:var(--accent,#c9f581)}
.xcx-switch-row:has(input:checked) .xcx-switch{background:var(--accent,#c9f581)}
.xcx-switch-row:has(input:checked) .xcx-switch>i{transform:translateX(17px);background:var(--av-panel-solid,#10161f)}\n.xcx-switch:active>i{transform:translateX(0) scale(1.06)}\n.xcx-switch-row:has(input:checked) .xcx-switch:active>i{transform:translateX(17px) scale(1.06)}
.xcx-switch-row:has(input:checked) .xcx-switch-ico{color:var(--accent,#c9f581);background:color-mix(in srgb,var(--accent,#c9f581) 14%,transparent)}
@media(max-width:640px){.xcx-scope{grid-template-columns:minmax(0,1fr)}}
.xcx-actions{display:flex;justify-content:flex-end;gap:10px}
.xcx-primary{background:var(--accent,#c9f581);color:#1b3015;border:1px solid var(--accent,#c9f581);border-radius:6px;padding:8px 16px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
.xcx-primary:hover:not(:disabled){filter:brightness(.94)}
.xcx-primary:disabled{opacity:.5;cursor:default}
html[data-theme=light] .xcx-primary{color:#f6faf1}
html[data-theme=light] .xcx-scope-mark{color:#f6faf1}\nhtml[data-theme=light] .xcx-scope-card:hover{box-shadow:0 4px 12px #0000000f}
.xcx-secondary{background:var(--av-panel-raised,#1a2430);color:inherit;border:1px solid var(--av-line,#2b3c46);border-radius:6px;padding:7px 14px;font-size:12px;cursor:pointer;transition:var(--t-control)}
.xcx-secondary:hover{border-color:var(--av-line-hover,#3a4149);color:var(--text,#fff)}
.xcx-sum{margin:0 0 12px;font-size:12px;color:var(--muted,#8797a9)}
.xcx-sum b{color:var(--accent,#c9f581);font-weight:600}
.xcx-recs{margin:0 0 16px;padding:12px;border:1px dashed color-mix(in srgb,var(--accent,#c9f581) 35%,transparent);border-radius:8px;background:color-mix(in srgb,var(--accent,#c9f581) 5%,transparent)}
.xcx-recs h3{margin:0 0 8px;font-size:12px;font-weight:600}
.xcx-rec{display:flex;align-items:flex-start;gap:10px;padding:6px 0;font-size:12px;line-height:1.6}
.xcx-rec input{margin-top:2px}
.xcx-rec .n{font-weight:600}
.xcx-rec .s{color:var(--muted,#8797a9)}
.xcx-new{display:flex;gap:8px;margin:0 0 14px}
.xcx-new input{flex:1;background:var(--av-panel-raised,#141c26);border:1px solid var(--av-line,#2b3c46);border-radius:6px;color:inherit;padding:7px 10px;font-size:12px}
.xcx-new input::placeholder{color:var(--muted,#5b6878)}
.xcx-table{width:100%;border-collapse:collapse;font-size:12px}
.xcx-table th{position:sticky;top:0;background:var(--av-panel-raised,#141c26);text-align:left;font-weight:500;color:var(--muted,#8797a9);padding:6px 8px;border-bottom:1px solid var(--av-line,#2b3c46)}
.xcx-table td{padding:6px 8px;border-bottom:1px solid #1f2a36;vertical-align:middle}
.xcx-table img{width:34px;height:34px;object-fit:cover;border-radius:6px;display:block}
.xcx-table select{background:var(--av-panel-raised,#141c26);border:1px solid var(--av-line,#2b3c46);border-radius:6px;color:inherit;padding:4px 6px;font-size:12px;max-width:190px}
.xcx-table .why{color:#6f7f90}
.xcx-level{font-size:10.5px;padding:1px 6px;border-radius:5px;display:inline-block}
.xcx-level.high{background:color-mix(in srgb,var(--accent,#c9f581) 12%,transparent);color:var(--accent,#c9f581)}
.xcx-level.mid{background:#e0a45c1f;color:#e8c67f}
.xcx-foot{display:flex;align-items:center;gap:12px;padding:12px 18px;border-top:1px solid var(--av-line,#293646)}
.xcx-foot .grow{flex:1}
.xcx-msg{font-size:12px;color:var(--muted,#8797a9)}
.xcx-msg.err{color:#ff9d94}
.xcx-prog{display:flex;flex-direction:column;gap:6px;flex:0 1 420px;min-width:160px}
.xcx-line{display:flex;align-items:baseline;gap:8px}
.xcx-pct{font-size:11px;color:var(--muted,#8797a9);font-variant-numeric:tabular-nums;margin-left:auto}
.xcx-bar{height:4px;border-radius:3px;background:#ffffff1a;overflow:hidden}
.xcx-bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--accent,#c9f581),color-mix(in srgb,var(--accent,#c9f581) 62%,#1b2a12));transition:width var(--dur-3) var(--ease-out)}
.xcx-bar.indet i{width:34%;animation:xcxslide 1.1s ease-in-out infinite}
@keyframes xcxslide{0%{transform:translateX(-100%)}100%{transform:translateX(320%)}}
`;
  document.head.append(style);
}

function overlay() {
  injectStyle();
  const node = document.createElement('div');
  node.className = 'xcx-overlay';
  node.innerHTML = `<div class="xcx-panel" role="dialog" aria-modal="true" aria-label="${ORGANIZE_TITLE}"><header class="xcx-head"><h2>${ORGANIZE_TITLE}</h2><button type="button" class="xcx-close">关闭</button></header><div class="xcx-body"></div><footer class="xcx-foot"></footer></div>`;
  document.body.append(node);
  const close = () => node.remove();
  node.querySelector('.xcx-close').onclick = close;
  node.addEventListener('click', (event) => { if (event.target === node) close(); });
  return { node, body: node.querySelector('.xcx-body'), foot: node.querySelector('.xcx-foot'), close };
}

async function post(path, payload) {
  const response = await fetch(path, { method: 'POST', headers: LOCAL, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

/**
 * 带进度的请求：服务端按 NDJSON 一行一个事件回，progress 更新进度条，result 收尾。
 * 拿不到流（老环境）就按普通 JSON 读，功能不受影响，只是没进度。
 */
async function streamPost(path, payload, onProgress) {
  const response = await fetch(path, { method: 'POST', headers: LOCAL, body: JSON.stringify({ ...payload, stream: true }) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || '请求失败');
  }
  const reader = response.body?.getReader?.();
  if (!reader) {
    const data = await response.json().catch(() => ({}));
    if (data?.error) throw new Error(data.error);
    return data?.result ?? data;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  let result = null;
  const handle = (line) => {
    const text = String(line || '').trim();
    if (!text) return;
    let event;
    try { event = JSON.parse(text); } catch { return; }
    if (event?.type === 'progress') { onProgress?.(event); return; }
    if (event?.type === 'result') { result = event.result; return; }
    if (event?.type === 'error') throw new Error(event.error || '请求失败');
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) handle(line);
  }
  buffer += decoder.decode();
  if (buffer.trim()) handle(buffer);
  if (!result) throw new Error('没有拿到整理结果');
  return result;
}

/** 页脚进度条：total 未知时走不确定动画，知道总数就显示百分比。 */
const progressUi = (foot) => {
  const msg = foot.querySelector('.xcx-msg');
  const bar = foot.querySelector('.xcx-bar');
  const fill = bar?.querySelector('i');
  const pct = foot.querySelector('.xcx-pct');
  return {
    update(event = {}) {
      const text = String(event.text || '');
      const total = Number(event.total) || 0;
      const done = Number(event.done) || 0;
      msg.className = 'xcx-msg';
      if (text) msg.textContent = text;
      if (!bar) return;
      bar.hidden = false;
      if (total > 0) {
        const value = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
        bar.classList.remove('indet');
        fill.style.width = `${value}%`;
        if (pct) pct.textContent = `${value}%`;
      } else {
        bar.classList.add('indet');
        fill.style.width = '';
        if (pct) pct.textContent = '';
      }
    },
    hide() {
      if (!bar) return;
      bar.hidden = true;
      bar.classList.remove('indet');
      fill.style.width = '0';
      if (pct) pct.textContent = '';
    },
    fail(text) {
      this.hide();
      msg.className = 'xcx-msg err';
      msg.textContent = text;
    },
  };
};

/**
 * 打开整理弹层。ps 来自图站当前状态（服务端下发的收藏能力位也在里面）。
 * callbacks：toast 提示、reload 完成后刷新当前收藏页。
 */
export function openXhsClassifyDialog({ ps, toast, reload,selectedItems=[],moveItems=null,onVerified } = {}) {
  const copy = organizeCopy(ps);
  const view = overlay();
  let taskRunning=false,jobPoll=0;
  let albums = [];
  let plan = null;
  let rows = [];

  const showStep1 = () => {
    const hasAlbum = !!ps?.boardId;
    const hasPage = !!ps?.items?.length;
    const scopes = copy.scopes({ selected: selectedItems.length, hasPage, hasAlbum });
    const defaultScope = selectedItems.length ? 'selected' : hasPage ? 'current' : 'collect';
    view.body.innerHTML = `
      <p class="xcx-lede">${esc(copy.intro)}</p>
      <div class="xcx-field">
        <div class="xcx-field-head"><span>${esc(copy.scopeHead)}</span></div>
        <div class="xcx-scope">${scopes.map((card) => `
          <label class="xcx-scope-card${card.disabled ? ' is-dim' : ''}">
            <input type="radio" name="xcx-scope" value="${esc(card.value)}"${card.value === defaultScope ? ' checked' : ''}${card.disabled ? ' disabled' : ''}>
            <span class="xcx-scope-ico">${icon(card.icon)}</span>
            <span class="xcx-scope-text"><b>${esc(card.title)}</b>${card.hint ? `<small>${esc(card.hint)}</small>` : ''}</span>
            <span class="xcx-scope-mark" aria-hidden="true">${icon('check')}</span>
          </label>`).join('')}</div>
      </div>
      <div class="xcx-field">
        <div class="xcx-field-head"><span>${esc(copy.limitLabel)}</span></div>
        <div class="xcx-chips" role="group" aria-label="${esc(copy.limitLabel)}">
          ${[500, 1000, 6000].map((value) => `<button type="button" data-limit="${value}" class="${value === 500 ? 'is-on' : ''}">${value} ${esc(copy.limitUnit)}${copy.limitNote(value) ? `<i>· ${esc(copy.limitNote(value))}</i>` : ''}</button>`).join('')}
        </div>
        <input type="hidden" name="xcx-limit" value="500">
      </div>
      <div class="xcx-toggles">
        <label class="xcx-switch-row">
          <span class="xcx-switch-ico">${icon('sparkle')}</span>
          <span class="xcx-switch-text"><b>${esc(copy.aiTitle)}</b><small>${esc(copy.aiHint)}</small></span>
          <input type="checkbox" name="xcx-ai">
          <span class="xcx-switch" aria-hidden="true"><i></i></span>
        </label>
        <label class="xcx-switch-row">
          <span class="xcx-switch-ico">${icon('tag')}</span>
          <span class="xcx-switch-text"><b>${esc(copy.tagsTitle)}</b><small>${esc(copy.tagsHint)}</small></span>
          <input type="checkbox" name="xcx-tags">
          <span class="xcx-switch" aria-hidden="true"><i></i></span>
        </label>
      </div>`;
    mountXhsClassifySchedule(view.body, ps);
    const limitInput = view.body.querySelector('[name="xcx-limit"]');
    view.body.querySelectorAll('[data-limit]').forEach((chip) => {
      chip.onclick = () => {
        limitInput.value = chip.dataset.limit;
        view.body.querySelectorAll('[data-limit]').forEach((node) => node.classList.toggle('is-on', node === chip));
      };
    });
    view.foot.innerHTML = `<div class="xcx-prog"><div class="xcx-line"><span class="xcx-msg"></span><span class="xcx-pct"></span></div><div class="xcx-bar" hidden><i></i></div></div><span class="grow"></span><button type="button" class="xcx-primary" data-start>${esc(copy.start)}</button>`;
    const progress = progressUi(view.foot);
    const start = view.foot.querySelector('[data-start]');
    start.onclick = async () => {
      start.disabled = true;
      progress.update({ text: copy.reading });
      try {
        const pickedScope = view.body.querySelector('input[name="xcx-scope"]:checked')?.value || (selectedItems.length?'selected':ps?.items?.length?'current':'collect');
        const scope=pickedScope==='unfiled'?'collect':['selected','current'].includes(pickedScope)?(ps?.boardId?'album':'collect'):pickedScope;
        const useAI = view.body.querySelector('input[name="xcx-ai"]')?.checked === true;
        const useTags = view.body.querySelector('input[name="xcx-tags"]')?.checked === true;
        const localNotes=pickedScope==='selected'?selectedItems:pickedScope==='current'||scope==='album'?ps?.items:[];
        plan = await streamPost(
          '/api/xhs/classify',
          { scope, albumId: scope === 'album' ? String(ps.boardId || '') : '', limit:Number(view.body.querySelector('[name="xcx-limit"]')?.value)||500,useAI, useTags,...(pickedScope==='unfiled'?{onlyUnfiled:true,query:ps.albumSearch||''}:{}),...(localNotes?.length?{notes:localNotes,albums:ps.albums||[]}: {}) },
          (event) => progress.update({...event, text: copy.progress(event)}),
        );
        albums = (plan.albums || []).slice();
        showStep2();
      } catch (error) {
        start.disabled = false;
        progress.fail(error.message);
      }
    };
  };

  const albumOptions = (selectedId, selectedName) => {
    const options = [`<option value="">待定（不归）</option>`];
    for (const album of albums) {
      const id = String(album.id || '');
      if (id.startsWith('new:')) {
        const name = id.slice(4);
        options.push(`<option value="${esc(id)}" ${selectedId === id || (!selectedId && selectedName === name) ? 'selected' : ''}>新建：${esc(name)}</option>`);
      } else {
        options.push(`<option value="${esc(id)}" ${selectedId === id ? 'selected' : ''}>${esc(album.title)}</option>`);
      }
    }
    return options.join('');
  };

  const showStep2 = () => {
    const stats = plan.stats || {};
    rows = (plan.items || []).map((item) => ({ ...item }));
    const recs = (plan.recommendations || []).map((rec) => ({ ...rec, checked: true }));

    view.body.innerHTML = `
      <p class="xcx-sum">${esc(copy.summary(stats))}</p>
      ${plan.readWarning?`<p class="xcx-msg" role="status">${esc(plan.readWarning)}</p>`:''}
      ${plan.ai?.error ? `<p class="xcx-msg err">${esc(copy.aiError(plan.ai.error))}</p>` : plan.ai?.used ? `<p class="xcx-sum">${esc(copy.aiUsed(plan.ai.used))}</p>` : ''}
      ${(plan.tag?.used || plan.tag?.cached) ? `<p class="xcx-sum">${esc(copy.tagsUsed(plan.tag))}</p>` : ''}
      <div class="xcx-new"><input placeholder="${esc(copy.newPlaceholder)}" maxlength="20" data-new-name><button type="button" class="xcx-secondary" data-new-add>${esc(copy.newAction)}</button></div>
      ${recs.length ? `<div class="xcx-recs"><h3>${esc(copy.recommendTitle)}</h3>${recs.map((rec, index) => `
        <label class="xcx-rec"><input type="checkbox" data-rec="${index}" checked>
          <span><span class="n">${esc(rec.name)}</span> · ${rec.count} 条<br><span class="s">${esc(rec.sampleTitles.filter(Boolean).slice(0, 3).join(' / '))}</span></span>
        </label>`).join('')}</div>` : ''}
      <table class="xcx-table"><thead><tr><th></th>${copy.tableHeads.map((head) => `<th>${esc(head)}</th>`).join('')}</tr></thead><tbody></tbody></table>`;

    const tbody = view.body.querySelector('tbody');
    const renderRows = () => {
      tbody.innerHTML = rows.map((row, index) => {
        // 高/中置信但没有对应分类时，别只写「待定」——那看起来像分类失败，
        // 实际是「认出来了，但你还没建这个分类」。
        const noAlbum = row.level !== 'low' && !row.albumId ? copy.noAlbum : '';
        const from = row.source === 'ai' ? copy.sources.ai : row.source === 'album' ? copy.sources.album : '';
        const origin = (selectedItems.find(item=>(item.pid||item.key)===row.noteId)||(ps?.items||[]).find(item=>(item.pid||item.key)===row.noteId))?.albumName||(ps?.boardId?(ps.albums||[]).find(album=>album.id===ps.boardId)?.title:'')||copy.originUnknown;
        return `
        <tr data-row="${index}">
          <td><input type="checkbox" data-check="${index}" ${row.checked ? 'checked' : ''}></td>
          <td>${row.thumb ? `<img src="/api/image?url=${encodeURIComponent(row.thumb)}&amp;card=1" alt="" loading="lazy">` : ''}</td>
          <td>${esc(row.title || '（无标题）')}<div class="why">${esc(copy.origin(origin))}</div></td>
          <td><select data-album="${index}">${albumOptions(row.albumId, row.albumName)}</select></td>
          <td class="why"><span class="xcx-level ${row.level}">${copy.levels[row.level] || copy.levels.low}</span> ${esc(from + (row.reason || '') + noAlbum)}</td>
        </tr>`;
      }).join('');
      };
    renderRows();

    tbody.addEventListener('change', (event) => {
      const check = event.target.closest('[data-check]');
      if (check) { rows[Number(check.dataset.check)].checked = check.checked; updateFoot(); return; }
      const select = event.target.closest('[data-album]');
      if (select) {
        const index = Number(select.dataset.album);
        const value = select.value;
        if (value.startsWith('new:')) { rows[index].albumId = value; rows[index].albumName = value.slice(4); }
        else { rows[index].albumId = value; rows[index].albumName = ''; }
        updateFoot();
      }
    });

    view.body.querySelectorAll('[data-rec]').forEach((node) => {
      node.onchange = () => { recs[Number(node.dataset.rec)].checked = node.checked; updateFoot(); };
    });

    const newInput = view.body.querySelector('[data-new-name]');
    const newButton = view.body.querySelector('[data-new-add]');
    const addNew = () => {
      const raw = String(newInput.value || '').trim();
      if (!raw) return;
      if (albums.some((album) => String(album.title) === raw || String(album.id) === `new:${raw}`)) {
        toast?.(copy.duplicate);
        return;
      }
      albums.push({ id: `new:${raw}`, title: raw, count: 0, thumb: '' });
      newInput.value = '';
      renderRows();
    };
    newButton.onclick = addNew;
    newInput.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); addNew(); } };

    view.foot.innerHTML = `<div class="xcx-prog"><div class="xcx-line"><span class="xcx-msg"></span><span class="xcx-pct"></span></div><div class="xcx-bar" hidden><i></i></div></div><span class="grow"></span><button type="button" class="xcx-secondary" data-back>${esc(copy.back)}</button><button type="button" class="xcx-primary" data-apply>${esc(copy.apply(0))}</button>`;
    view.foot.querySelector('[data-back]').onclick = showStep1;
    const apply = view.foot.querySelector('[data-apply]');
    const progress = progressUi(view.foot);

    apply.onclick = async () => {
      const payload = [];
      for (const row of rows) {
        if (!row.checked) continue;
        const albumId = String(row.albumId || '');
        const albumName = albumId.startsWith('new:') ? albumId.slice(4) : row.albumName;
        if (!albumId && !albumName) continue;
        payload.push({ noteId: row.noteId, albumId: albumId.startsWith('new:') ? '' : albumId, albumName, checked: true,...(row.localVersion!==undefined?{expectedVersion:row.localVersion}:{}) });
      }
      // 勾了推荐的新专辑：把还没落位的笔记按推荐名一起带上，一条笔记只落一次。
      for (const rec of recs) {
        if (!rec.checked) continue;
        for (const noteId of rec.noteIds || []) {
          if (payload.some((item) => item.noteId === noteId)) continue;
          payload.push({ noteId, albumId: '', albumName: rec.name, checked: true });
        }
      }
      if (!payload.length) {
        progress.fail(copy.notPicked);
        return;
      }
      apply.disabled = true;
      progress.update({ text: copy.applying(payload.length), done: 0, total: payload.length });
      try {
        await runTask({ planId: plan.planId || '', items: payload });
      } catch (error) {
        apply.disabled = false;
        progress.fail(error.message);
      }
    };
    updateFoot();

    function selectedCount() {
      let count = rows.filter((row) => row.checked && (row.albumId || row.albumName)).length;
      for (const rec of recs) {
        if (!rec.checked) continue;
        for (const noteId of rec.noteIds || []) if (!rows.some((row) => row.noteId === noteId && row.checked)) count += 1;
      }
      return count;
    }
    function updateFoot() {
      const count = selectedCount();
      apply.disabled = count === 0;
      apply.textContent = copy.apply(count);
    }
  };

  const runTask=async payload=>{
    taskRunning=true;
    view.node.ownerDocument.dispatchEvent(new view.node.ownerDocument.defaultView.CustomEvent('xhs-classify-status',{detail:{job:{status:'running'}}}));
    let dock=document.getElementById('xhs-task-dock');
    if(!dock){
      dock=document.createElement('div');
      dock.id='xhs-task-dock';
      dock.className='search-island-task';
      dock.innerHTML=`<button type="button" data-task-open></button><button type="button" data-task-pause>${esc(copy.dockPause)}</button><progress aria-label="整理进度"></progress>`;
      (document.getElementById('search-panel')||document.body).append(dock);
    }
    const open=dock.querySelector('[data-task-open]');
    const pauseTask=dock.querySelector('[data-task-pause]');
    const meter=dock.querySelector('progress');
    dock.hidden=false;
    open.textContent=copy.dockRunning;
    open.onclick=()=>{if(!view.node.isConnected)document.body.append(view.node);};
    meter.hidden=false;
    meter.max=Math.max(1,payload.items?.length||1);
    if(payload.items?.length)meter.value=0;else meter.removeAttribute('value');
    pauseTask.hidden=false;
    pauseTask.disabled=false;
    pauseTask.onclick=async()=>{
      pauseTask.disabled=true;
      try{await post('/api/xhs/classify/job',{action:'pause'});if(!pauseTask.hidden)open.textContent=copy.pauseSentDock;}
      catch(error){pauseTask.disabled=false;toast?.(error.message);}
    };
    view.foot.innerHTML=`<div class="xcx-prog"><div class="xcx-line"><span class="xcx-msg"></span><span class="xcx-pct"></span></div><div class="xcx-bar" hidden><i></i></div></div><span class="grow"></span><button type="button" class="xcx-secondary" data-background>${esc(copy.background)}</button><button type="button" class="xcx-secondary" data-pause>${esc(copy.pause)}</button>`;
    view.foot.querySelector('[data-background]').onclick=()=>{view.close();toast?.(copy.backgroundToast);};
    const progress=progressUi(view.foot);progress.update({text:copy.preparing});
    const pause=view.foot.querySelector('[data-pause]');
    pause.onclick=async()=>{pause.disabled=true;try{await post('/api/xhs/classify/job',{action:'pause'});progress.update({text:copy.pauseSent});}catch(error){pause.disabled=false;progress.fail(error.message);}};
    try{
      const result=await streamPost('/api/xhs/classify/apply',payload,event=>{
        const message=copy.progress(event);
        progress.update({...event,text:message});
        open.textContent=message||copy.running;
        if(event.total>0){meter.max=event.total;meter.value=event.done||0;}
      });
      onVerified?.(result);
      open.textContent=(result.status==='completed'?copy.dockDone(result.added):copy.dockPaused(result.added))+' · 查看结果';
      showResult(result);
    }
    catch(error){
      open.textContent='整理中断 · 查看详情';
      void post('/api/xhs/classify/job',{action:'pause'}).catch(()=>{});progress.fail(error.message);pause.disabled=false;pause.textContent=copy.savedTask;
      pause.onclick=async()=>{const response=await fetch('/api/xhs/classify/job',{headers:LOCAL});const data=await response.json();if(data.job)showResult(data.job);else showStep1();};
    }
    finally{meter.hidden=true;pauseTask.hidden=true;taskRunning=false;view.node.ownerDocument.dispatchEvent(new view.node.ownerDocument.defaultView.CustomEvent('xhs-classify-status',{detail:{}}));}
  };
  const showResult = ({ added = 0, created = [], failed = [], planId = '',jobId='',status='',remaining=0,reason='' }) => {
    clearTimeout(jobPoll);
    if(jobId&&['running','pausing'].includes(status))jobPoll=setTimeout(async()=>{
      if(!view.node.isConnected||taskRunning)return;
      try{const response=await fetch('/api/xhs/classify/job',{headers:LOCAL});const data=await response.json();if(data.job)showResult(data.job);}catch{}
    },1500);
    const okText = jobId ? copy.jobConfirm() : copy.done({added, created: created.length});
    view.body.innerHTML = `
      <p class="xcx-sum">${esc(okText)}</p>
      ${jobId?`<p class="xcx-sum">${esc(copy.jobLine({status, added, remaining, reason}))}</p>`:''}
      ${failed.length ? `<p class="xcx-msg err">${esc(copy.failed(failed.length, failed.slice(0, 3).map((item) => `${item.albumName || item.albumId}: ${item.why}`).join('；')))}</p>` : ''}`;
    view.foot.innerHTML = `<span class="grow"></span><button type="button" class="xcx-secondary" data-undo>${esc(copy.undo)}</button><button type="button" class="xcx-primary" data-done>${esc(copy.finish)}</button>`;
    if(jobId&&['paused','pausing','running'].includes(status)){
      view.foot.querySelector('[data-undo]').remove();
      view.foot.insertAdjacentHTML('afterbegin',`<button type="button" class="xcx-primary" data-resume>${esc(['running','pausing'].includes(status)?copy.suspend:copy.resume)}</button><button type="button" class="xcx-secondary" data-end>${esc(copy.end)}</button>`);
      view.foot.querySelector('[data-resume]').onclick=async()=>{
        if(status==='running'||status==='pausing'){const result=await post('/api/xhs/classify/job',{action:'pause'});showResult(result.job);return;}
        await runTask({jobId});
      };
      view.foot.querySelector('[data-end]').onclick=async()=>{await post('/api/xhs/classify/job',{action:'cancel'});document.getElementById('xhs-task-dock')?.remove();view.close();};
      const done=view.foot.querySelector('[data-done]');done.textContent=['running','pausing'].includes(status)?copy.background:copy.collapse;done.onclick=()=>view.close();return;
    }
    const undo = view.foot.querySelector('[data-undo]');
    if (!planId || !added) undo.disabled = true;
    undo.onclick = async () => {
      undo.disabled = true;
      try {
        const result = await post('/api/xhs/classify/undo', { planId });
        toast?.(copy.undoToast(result.removed));
        document.getElementById('xhs-task-dock')?.remove();
        view.close();
        reload?.();
      } catch (error) {
        toast?.(error.message);
        undo.disabled = false;
      }
    };
    view.foot.querySelector('[data-done]').onclick = () => { view.close();document.getElementById('xhs-task-dock')?.remove();reload?.(); };
  };

  if(moveItems?.length)void runTask({items:moveItems});else showStep1();
  void fetch('/api/xhs/classify/job',{headers:LOCAL}).then(response=>response.ok?response.json():{}).then(({job,traffic})=>{
    if(!view.node.isConnected||taskRunning||plan||moveItems)return;
    if(job&&['paused','pausing','running'].includes(job.status)){showResult(job);return;}
    if(traffic?.paused){
      const warning=document.createElement('div');warning.className='xcx-msg';warning.textContent=copy.traffic(traffic.reason);
      const button=document.createElement('button');button.type='button';button.className='xcx-secondary';button.textContent=copy.resumeTraffic;
      button.onclick=async()=>{await post('/api/xhs/classify/job',{action:'resume'});warning.remove();};warning.append(button);view.body.prepend(warning);
    }
  }).catch(()=>{});
  return view;
}
