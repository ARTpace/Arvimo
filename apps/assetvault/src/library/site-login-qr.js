// 工具内扫码登录弹窗：二维码直接画在工具里，不再跳一个浏览器窗口让用户自己找扫码入口。
//
// 服务端（server/browser-session.mjs）在后台 headless 实例里打开登录页，把二维码元素截成图
// 回给我们；用户用手机扫一扫并在手机上确认后，页面自己进登录态，服务端把 cookie 收进仓库，
// 会话随即结束。这里只做三件事：画图、每 2 秒问一次状态、扫完把刚才那次解析重跑。
//
// 服务端约定：
//   POST /api/browser/login/qr          {platform} → 第一张二维码（含 label / hint / state）
//   GET  /api/browser/login/qr                     → {open, state, image, rev, label, hint, outcome, error}
//   POST /api/browser/login/qr/refresh             → 换一张新码（旧码过期时用）
//   POST /api/browser/login/qr/close               → 收掉后台登录页（不影响已经存下的 cookie）
//
// 返回 'done'（已登录）/ 'closed'（用户自己关掉）/ 'fallback'（改用可见浏览器窗口那条老路）。

const POLL_MS = 2000;
const LOCAL = { 'Content-Type': 'application/json', 'x-sfx-local': '1' };
const STYLE_ID = 'site-login-qr-style';

const style = `
.slqr-overlay{position:fixed;inset:0;z-index:70;background:var(--av-panel-solid,#060b12b8);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;animation:slqr-in var(--dur-2) var(--ease-out)}
.slqr-panel{width:min(330px,94vw);background:var(--av-panel-raised,#141c26);color:var(--text,#dfe7ef);border:1px solid var(--av-line,#374557);border-radius:12px;box-shadow:0 25px 90px #0009;overflow:hidden;display:flex;flex-direction:column}
.slqr-head{display:flex;align-items:center;gap:10px;padding:13px 16px;border-bottom:1px solid var(--av-line,#293646)}
.slqr-head h2{margin:0;flex:1;font-size:13px;font-weight:600;letter-spacing:.1px}
.slqr-close{width:26px;height:26px;border:0;border-radius:6px;background:none;color:var(--muted,#8797a9);font-size:17px;line-height:1;cursor:pointer}
.slqr-close:hover{background:color-mix(in srgb,var(--text,#dfe7ef) 8%,transparent);color:var(--text,#dfe7ef)}
.slqr-body{padding:16px 16px 8px;display:flex;flex-direction:column;align-items:center;gap:12px}
.slqr-frame{position:relative;display:grid;place-items:center;width:272px;height:272px;max-width:100%;border-radius:10px;background:#fff;overflow:hidden;border:1px solid var(--av-line,#2b3a48)}
/* 二维码按 2 倍整数放大（站点给的原图是 128px）：整数倍 + 最近邻才不会被插值糊掉，手机才扫得动 */
.slqr-img{width:256px;height:256px;max-width:100%;object-fit:contain;image-rendering:pixelated;display:block}
.slqr-loading{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:var(--av-panel-raised,#141c26);color:var(--muted,#8797a9);font-size:11px;text-align:center;padding:0 18px;line-height:1.7}
.slqr-spin{display:block;width:16px;height:16px;border:2px solid var(--av-line,#35424f);border-top-color:var(--accent,#c9f581);border-radius:50%;animation:av-spin .8s linear infinite}
.slqr-mask{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;background:color-mix(in srgb,var(--av-panel-solid,#0b141d) 82%,transparent);backdrop-filter:blur(2px);color:var(--accent,#c9f581);font-size:12px;font-weight:600;line-height:1.7}
.slqr-hint{margin:0;font-size:11px;line-height:1.8;color:var(--muted,#8797a9);text-align:center}
.slqr-status{margin:0;font-size:11px;line-height:1.7;color:#9fb0c2;text-align:center;overflow-wrap:anywhere}
.slqr-status.err{color:#ff9d94}
.slqr-foot{display:flex;align-items:center;gap:8px;padding:10px 16px 14px}
.slqr-foot .grow{flex:1}
.slqr-link{border:0;background:none;color:var(--muted,#8797a9);font-size:11px;padding:6px 2px;cursor:pointer}
.slqr-link:hover{color:var(--accent,#c9f581)}
.slqr-window{border:1px solid var(--av-line,#2b3c46);border-radius:7px;background:var(--av-panel-raised,#1a2430);color:#c5cfdc;font-size:11px;padding:7px 11px;cursor:pointer;font-family:inherit}
.slqr-window:hover{border-color:var(--av-line-hover,#3a4149);color:var(--text,#fff)}
.slqr-panel :is(button):focus-visible{outline:2px solid var(--accent,#c9f581);outline-offset:2px}
@keyframes slqr-in{from{opacity:0;transform:translateY(6px)}}
@media(prefers-reduced-motion:reduce){.slqr-overlay{animation:none}.slqr-spin{animation:none}}
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const node = document.createElement('style');
  node.id = STYLE_ID;
  node.textContent = style;
  document.head.append(node);
}

/** 弹窗外壳：遮罩 + 面板 + 三个可变区（图 / 说明 / 底部键）。 */
function createOverlay() {
  injectStyle();
  const root = document.createElement('div');
  root.className = 'slqr-overlay';
  root.innerHTML = `<div class="slqr-panel" role="dialog" aria-modal="true" aria-label="扫码登录">
    <header class="slqr-head"><h2 data-qr-title>扫码登录</h2><button type="button" class="slqr-close" data-qr-close aria-label="关闭">×</button></header>
    <div class="slqr-body">
      <div class="slqr-frame">
        <img class="slqr-img" data-qr-img alt="登录二维码" hidden>
        <div class="slqr-loading" data-qr-loading><i class="slqr-spin"></i><span data-qr-loading-text>正在打开登录页…</span></div>
        <div class="slqr-mask" data-qr-mask hidden><span data-qr-mask-text>已扫码，请在手机上确认</span></div>
      </div>
      <p class="slqr-hint" data-qr-hint></p>
      <p class="slqr-status" data-qr-status role="status" aria-live="polite"></p>
    </div>
    <footer class="slqr-foot">
      <button type="button" class="slqr-link" data-qr-refresh hidden>换一张二维码</button>
      <span class="grow"></span>
      <button type="button" class="slqr-window" data-qr-window hidden>改用浏览器窗口</button>
    </footer>
  </div>`;
  document.body.append(root);
  const q = (sel) => root.querySelector(sel);
  return {
    root,
    title: q('[data-qr-title]'),
    img: q('[data-qr-img]'),
    loading: q('[data-qr-loading]'),
    loadingText: q('[data-qr-loading-text]'),
    mask: q('[data-qr-mask]'),
    maskText: q('[data-qr-mask-text]'),
    hint: q('[data-qr-hint]'),
    status: q('[data-qr-status]'),
    refresh: q('[data-qr-refresh]'),
    window: q('[data-qr-window]'),
    closeBtn: q('[data-qr-close]'),
  };
}

async function post(path, payload) {
  const response = await fetch(path, { method: 'POST', headers: LOCAL, body: JSON.stringify(payload || {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

async function read() {
  const response = await fetch('/api/browser/login/qr', { headers: { 'x-sfx-local': '1' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '登录状态读取失败');
  return data;
}

/**
 * 打开扫码登录弹窗，直到登录完成 / 用户关掉 / 用户选了备用登录。
 * @param {string} platform 平台 id（服务端 PICTURE_QR_LOGINS 的键）
 * @param {{toast?:(message:string)=>void, onDone?:() => void}} options
 * @returns {Promise<'done'|'closed'|'fallback'>}
 */
let openHandle = null;   // 同时只留一个扫码弹窗：连点两个登录键不应该叠两层

export function openQrLogin(platform, { toast, onDone } = {}) {
  if (!platform) return Promise.resolve('closed');
  openHandle?.close();
  const ui = createOverlay();
  let settled = false;
  let timer = 0;
  let misses = 0;
  let label = '';

  return new Promise((resolve) => {
    let onKey = null;
    const handle = { close: () => { shutdown(); } };
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (onKey) document.removeEventListener('keydown', onKey, true);
      if (openHandle === handle) openHandle = null;
      ui.root.remove();
      resolve(outcome);
    };
    const showBusy = (text) => {
      ui.loading.hidden = !text;
      if (text) ui.loadingText.textContent = text;
      ui.img.hidden = true;
    };
    // 出错时把「重试 / 换一张」和「改用浏览器窗口」都亮出来：这两条是用户唯一能自救的路
    const showError = (message) => {
      showBusy('');
      ui.status.classList.add('err');
      ui.status.textContent = message;
      ui.window.hidden = false;
      ui.refresh.hidden = false;
    };
    const applyStatus = (data) => {
      if (!data) return;
      label = data.label || label;
      ui.title.textContent = label ? `扫码登录 ${label}` : '扫码登录';
      if (data.hint) ui.hint.textContent = data.hint;
      if (data.image) {
        if (ui.img.getAttribute('src') !== data.image) ui.img.src = data.image;
        ui.img.hidden = false;
        ui.loading.hidden = true;
        ui.refresh.hidden = false;
        ui.refresh.textContent = '换一张二维码';
        ui.window.hidden = false;
        ui.status.classList.remove('err');
      }
      const scanned = data.state === 'scanned';
      ui.mask.hidden = !scanned;
      if (scanned) ui.maskText.textContent = '已扫码，请在手机上确认登录';
      if (!scanned) ui.status.textContent = data.image ? '等待扫码…' : '';
    };
    const outcomeOf = (data) => {
      const outcome = data?.outcome || '';
      if (outcome === 'done') {
        toast?.(`${label || '账号'} 已登录，登录状态已保存`);
        finish('done');
        onDone?.();
        return true;
      }
      if (outcome === 'timeout' || outcome === 'error') {
        showError(data?.error || '扫码登录没有完成，可以再试一次');
        return true;
      }
      if (outcome === 'closed' || outcome === '') { finish('closed'); return true; }
      return false;
    };

    // 关掉弹窗 = 收掉后台登录页（已登录的 cookie 不受影响）
    const shutdown = async () => {
      clearInterval(timer);
      await post('/api/browser/login/qr/close').catch(() => {});
      finish('closed');
    };
    openHandle = handle;
    ui.closeBtn.focus?.();
    ui.closeBtn.addEventListener('click', () => { shutdown(); });
    ui.root.addEventListener('click', (event) => { if (event.target === ui.root) shutdown(); });
    // Esc 关闭：capture 阶段拦下，免得同一个 Esc 又去关掉下面的浮层
    onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      shutdown();
    };
    document.addEventListener('keydown', onKey, true);

    // 开始（或重新开始）一次扫码会话：开场就先要图，拿到之后每 2 秒问一次状态。
    const begin = async () => {
      clearInterval(timer);
      misses = 0;
      showBusy('正在打开登录页…');
      ui.refresh.textContent = '换一张二维码';
      let first = null;
      try { first = await post('/api/browser/login/qr', { platform }); }
      catch (error) {
        if (settled) return;
        showError(error.message || '打不开登录页');
        ui.refresh.textContent = '重试';
        ui.refresh.hidden = false;
        return;
      }
      if (settled) { await post('/api/browser/login/qr/close').catch(() => {}); return; }
      if (!first?.open && outcomeOf(first)) return;
      applyStatus(first);
      if (!first?.open) return;
      timer = setInterval(async () => {
        if (settled) return;
        let data = null;
        try { data = await read(); } catch { data = null; }
        if (settled) return;
        if (!data) {
          if (++misses >= 3) { clearInterval(timer); showError('读不到登录状态了：点重试，或改用浏览器窗口'); }
          return;
        }
        misses = 0;
        if (!data.open) { outcomeOf(data); return; }
        applyStatus(data);
      }, POLL_MS);
    };

    // 同一颗键两种活：有码就换一张（旧码过期），没码就重新开会话（上次压根没拿到码）
    ui.refresh.addEventListener('click', async () => {
      ui.refresh.disabled = true;
      try {
        if (ui.img.getAttribute('src')) { showBusy('正在换一张新二维码…'); applyStatus(await post('/api/browser/login/qr/refresh')); }
        else await begin();
      } catch (error) {
        // 会话可能已经收回去了：清掉旧图，下一次点这颗键就重新开一次会话
        ui.img.removeAttribute('src');
        showError(error.message || '换码失败，稍后再试');
        ui.refresh.textContent = '重试';
      } finally { ui.refresh.disabled = false; }
    });
    // 备用登录：走老的可见浏览器窗口（过验证码、站点改版导致二维码读不出来时用）
    ui.window.addEventListener('click', async () => {
      clearInterval(timer);
      await post('/api/browser/login/qr/close').catch(() => {});
      finish('fallback');
    });

    begin();
  });
}