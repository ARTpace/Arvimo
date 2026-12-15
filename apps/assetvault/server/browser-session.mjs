// 浏览器会话管理：同一时间只留一个实例（同一个 profile 目录不能被两个进程同时用），
// 用一条串行链把所有调用排队，避免并发启动互相抢锁。
//
// 三种用途：
//   1. 登录       —— headed 窗口，用户手动登录，我们每 2.5 秒把 cookie 同步进 jar
//   2. 取 DOM     —— headless 渲染被 WAF / 客户端渲染挡住的页面
//   3. 兜底抓图   —— 监听 Network 响应，把页面真实加载过的图片地址全捞出来
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, killBrowser, openPageTarget } from './cdp.mjs';
import { cookieFile, mergeCookies, cookieStats, browserProfileDir, siteKey, recordPlatformLogin } from './cookie-jar.mjs';

const PROFILE_DIR = browserProfileDir();
const IDLE_MS = 90 * 1000;

let active = null;      // {mode, page, child, port, exe, startedAt, lastUsed}
let loginJob = null;    // {startedAt, url, platform, timer, closed}
let lastLoginError = ''; // 窗口关掉后仍要能说明「为什么没登录成功」
let chain = Promise.resolve();
let interactionVersion=0;

export function serialize(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(() => {}, () => {});
  return run;
}

function alive() {
  if (!active) return false;
  if (active.page?.closed) return false;
  if (active.child && active.child.exitCode !== null) return false;
  return true;
}

async function release() {
  if (!active) return;
  // pinned = 主页面正在给用户画登录二维码，谁都不许把它导航走或杀掉
  if (active.pinned) return;
  const cur = active;
  active = null;
  await cur.page?.send('Browser.close', {}, 1500).catch(() => {});
  cur.page?.close();
  await killBrowser(cur.child, { grace: 2500 });
}

async function acquire(mode = 'headless') {
  if (alive() && active.mode === mode) {
    active.lastUsed = Date.now();
    return active;
  }
  await release();
  const b = await launchBrowser({ mode, profileDir: PROFILE_DIR });
  active = { ...b, startedAt: Date.now(), lastUsed: Date.now() };
  // headless 空闲自动回收，别让一个常驻 chrome 白占几百 MB
  const child = active.child;
  child.once('exit', () => {
    if (active?.child === child) active = null;
  });
  return active;
}

// 定时回收空闲的 headless 实例（登录窗口、扫码会话不回收，那是用户在用的）
const sweeper = setInterval(() => {
  if (!active || active.mode !== 'headless' || active.pinned) return;
  if (Date.now() - active.lastUsed <= IDLE_MS) return;
  serialize(async () => {
    if (active?.mode === 'headless' && Date.now() - active.lastUsed > IDLE_MS) await release();
  }).catch(() => {});
}, 30 * 1000);
sweeper.unref?.();

/** 从浏览器导出 cookie 存入 jar。给了 `host` 就只收该站（含子域），
 *  免得把浏览器自带的 bing / google cookie 也一起收进仓库。 */
export async function syncCookies(page, { host = '' } = {}) {
  const target = page || (alive() ? active.page : null);
  if (!target) return { added: 0, updated: 0, total: 0, skipped: true };
  let list = await target.cookieHeader(null);
  if (host) {
    const key = siteKey(host);
    list = list.filter((c) => siteKey(c.domain) === key);
  }
  return mergeCookies(list);
}

/**
 * 打开一个可见的浏览器窗口让用户登录。
 * 窗口里每 2.5 秒同步一次 cookie，用户登录完直接关掉窗口即可，不需要点任何「完成」。
 */
export function startLogin(options={}) {
  interactionVersion++;
  return serialize(async()=>{
    try{return await startLoginSession(options);}
    catch(error){lastLoginError=String(error?.message||error);throw error;}
  });
}
async function startLoginSession({ url, platform = '', capture = null } = {}) {
  if (!url || !/^https?:\/\//i.test(url)) throw new Error('登录地址无效');
  if (loginJob && !loginJob.closed) {
    // 已有登录窗口 → 把它带到前台（重新导航到新地址）
    try {
      await loginJob.page.goto(url, { timeout: 20000 });
      loginJob.url = url;
      loginJob.platform = platform;
      return { ok: true, reused: true, url };
    } catch { /* 掉了就重开 */ }
  }
  if(loginJob){loginJob.closed=true;clearInterval(loginJob.timer);loginJob=null;}
  await release();
  const b = await launchBrowser({ mode: 'headed', profileDir: PROFILE_DIR, timeout: 35000 });
  active = { ...b, startedAt: Date.now(), lastUsed: Date.now() };

  const job = { page: b.page, child: b.child, url, platform, capture, captured: false, corrective: '', correctiveRetry: 0, needEula: '', startedAt: Date.now(), closed: false, synced: 0, timer: null, error: '' };
  loginJob = job;

  /** 拿到授权码 → 换 token → 关窗口；换失败要留痕（别静默吞掉，用户会以为「明明登录了」）。 */
  const finish = async value => {
    if (!job.capture || job.captured || job.closed) return;
    job.captured = true;
    try {
      await job.capture.onExtract(value);
    } catch (error) {
      job.captured = false;
      job.error = String(error?.message || error || 'Epic 授权码换 token 失败');
      return;                      // 窗口留着，让用户看到出错的那一页
    }
    job.error = '';
    if (loginJob === job) loginJob = null;
    job.closed = true;
    clearInterval(job.timer);
    job.page?.close();
    await killBrowser(job.child, { grace: 1500 });
    if (active?.child === job.child) active = null;
  };

  // 第一手：直接听回调页的网络响应正文。Epic 的授权码只能用一次，DOM 轮询慢半拍时
  // 页面可能已经重新加载过一次，抓到的码就作废了 —— 响应体是最早能拿到的那份。
  if (capture) {
    b.page.on('Network.responseReceived', params => {
      if (job.captured || job.closed) return;
      const response = params?.response || {};
      if (!capture.test(String(response.url || ''))) return;
      b.page.send('Network.getResponseBody', { requestId: params.requestId }, 8000)
        .then(body => {
          const raw = String(body?.body || '');
          const text = body?.base64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw;
          const value = text ? capture.extract(text) : '';
          if (value) return finish(value).catch(() => {});
          if (/"authorizationCode"\s*:\s*null/.test(text)) {
            job.error = 'Epic 那边还是未登录状态（authorizationCode 为空）：请在窗口里真正登进 Epic 账号，等它自动跳到显示授权码的那一页';
          }
        })
        .catch(() => { /* 正文可能已经释放，交给下面的 DOM 兜底 */ });
    });
  }

  /**
   * Epic 的 corrective action：光登录还不够，得先在网页上「接受 Fab EULA / 补生日 / 确认昵称」。
   * 这时回调页返回的是一段 JSON（errorCode: errors.com.epicgames.oauth.corrective_action_required），
   * 里面没有授权码，只等是等不出来的。带 continuation 跳到官方处理页，用户点完接受后
   * Epic 会自己把 OAuth 流程接回去，授权码照样会出现在回调页 —— 我们这边继续监听即可。
   */
  const handleCorrective = async text => {
    if (job.corrective || job.needEula || !/"correctiveAction"\s*:/.test(text)) return false;
    const action = (text.match(/"correctiveAction"\s*:\s*"([A-Z_]+)"/) || [])[1] || '';
    const continuation = (text.match(/"continuation"\s*:\s*"([^"]+)"/) || [])[1] || '';
    // EULA_ACCEPTANCE 是 Epic Games Launcher 的终端用户许可协议：网页端不接受它
    // （跳过去只会看到那段 JSON），只能由用户在工具里确认后走 corrections 接口提交。
    // 这里只挂起待确认标记，不替用户点同意。
    if (action === 'EULA_ACCEPTANCE' && continuation) {
      job.needEula = continuation;
      job.error = 'Epic 要求先接受一次启动器许可协议（EULA），接受后才能用 Fab 下载';
      return true;
    }
    job.corrective = action || 'UNKNOWN';
    job.error = action === 'EULA_ACCEPTANCE'
      ? 'Epic 要求先接受 Fab 的许可协议（EULA）：登录窗口已跳到协议页，点「接受」后会继续登录'
      : `Epic 要求先在登录窗口里完成一步确认：${action || '未知动作'}`;
    const eula = 'https://www.fab.com/eula';
    try {
      if (continuation) {
        // 官方 continuation 页接受完会自动把 OAuth 流程接回去（回到带授权码的回调页）。
        await job.page.goto(`https://www.epicgames.com/id/continuation/${encodeURIComponent(continuation)}`, { timeout: 25000 });
        const check = await job.page.send('Runtime.evaluate', {
          expression: 'document.body?document.body.innerText:""',
          returnByValue: true,
        });
        const body = String(check?.result?.value || '');
        // 路由不存在会是一张空页 / 404 / 还在 Cloudflare 挑战，那就退回 Fab 自己的协议页
        // （用户接受完由上面的「离开协议页就重放授权」把 OAuth 接回来）。
        if (body.trim().length < 40 || /not found|404|just a moment|challenge/i.test(body.slice(0, 400)) || !/eula|license|agreement|协议|许可|accept|agree/i.test(body)) {
          await job.page.goto(eula, { timeout: 25000 });
        }
      } else {
        await job.page.goto(eula, { timeout: 25000 });
      }
    } catch {
      await job.page.goto(eula, { timeout: 25000 }).catch(() => {});
    }
    return true;
  };

  // 第二手：回调页渲染出来的正文（响应体取不到时兜底），每 2.5 秒看一次。
  const probe = async () => {
    if (!job.capture || job.captured || job.closed) return;
    try {
      const r = await b.page.send('Runtime.evaluate', {
        expression: 'JSON.stringify({url:location.href,text:document.body?document.body.innerText:(document.documentElement?document.documentElement.innerText:"")})',
        returnByValue: true,
      });
      let page = {};
      try { page = JSON.parse(String(r?.result?.value || '{}')); } catch { return; }
      const text = String(page.text || '');
      const value = text ? job.capture.extract(text) : '';
      if (value) return finish(value);
      if (await handleCorrective(text)) return;
      // 用户在协议页点完「接受」后，Epic 的网页流程并不总会把 OAuth 接回来
      // （continuation 路由不可用时就断了）。一旦发现已经离开协议页、或页面上出现
      // 「已接受」的迹象，就把最初的授权地址重放一次 —— 这次 EULA 已接受，直接能拿到码。
      if (job.corrective && job.correctiveRetry < 2) {
        const here = String(page.url || '');
        const leftEula = !/epicgames\.com\/id\/continuation|\/eula/i.test(here);
        const accepted = /already accepted|accepted the|已接受|接受成功|you have accepted|thank you/i.test(text);
        if (leftEula || accepted) {
          job.correctiveRetry += 1;
          job.corrective = '';
          job.error = '';
          await job.page.goto(job.url, { timeout: 25000 }).catch(() => {});
          return;
        }
      }
      if (job.capture.test(String(page.url || '')) && /"authorizationCode"\s*:\s*null/.test(text)) {
        job.error = 'Epic 那边还是未登录状态（authorizationCode 为空）：请在窗口里真正登进 Epic 账号，等它自动跳到显示授权码的那一页';
      }
    } catch { /* 页面切换中，下一拍再试 */ }
  };
  const tick = async () => {
    if (job.closed) return;
    try {
      const key = siteKey(new URL(job.url).hostname);
      // 只收当前站点的 cookie：登录窗口顺手打开的 bing / 微软账号等 cookie 不该进仓库。
      const list = (await b.page.cookieHeader(null)).filter((c) => siteKey(c.domain) === key);
      if (list.length) { mergeCookies(list); job.synced = list.length; }
    } catch { /* 用户可能在切页面 */ }
    probe().catch(() => {});
  };
  job.timer = setInterval(tick, 2500);
  job.timer.unref?.();
  b.page.on('Page.frameNavigated', () => { tick().catch(() => {}); });

  b.child.once('exit', async () => {
    job.closed = true;
    clearInterval(job.timer);
    await tick().catch(() => {});
    if (loginJob === job) loginJob = null;
    if (active?.child === b.child) active = null;
    lastLoginError = job.error || '';       // 窗口关掉后还要能解释「为什么没成功」
  });

  lastLoginError = '';
  await b.page.goto(url, { timeout: 25000 }).catch(() => {});
  return { ok: true, url, profile: PROFILE_DIR };
}

/** 登录窗口状态（关掉之后仍带着最后一次的失败原因，方便前端提示）。 */
export function loginStatus() {
  if (!loginJob || loginJob.closed) return { open: false, error: lastLoginError || '' };
  return { open: true, url: loginJob.url, platform: loginJob.platform, synced: loginJob.synced, ms: Date.now() - loginJob.startedAt, error: loginJob.error || '', needEula: loginJob.needEula || '' };
}

/** 当前登录窗口里是否有一份等着用户确认的 Epic 协议（EULA）。 */
export function pendingEula() {
  if (!loginJob || loginJob.closed) return '';
  return loginJob.needEula || '';
}

/**
 * 用户确认接受协议之后调用：清掉待确认标记，重放最初的授权地址。
 * 这时 EULA 已被接受，Epic 会直接返回授权码，回调页的响应监听随即把会话写完。
 */
export async function resumeLoginAfterEula() {
  const job = loginJob;
  if (!job || job.closed) return { ok: false, error: '登录窗口已关闭，请重新点一次登录' };
  job.needEula = '';
  job.error = '';
  job.corrective = '';
  job.correctiveRetry += 1;
  await job.page.goto(job.url, { timeout: 25000 }).catch(() => {});
  return { ok: true };
}

export async function closeLogin() {
  if (!loginJob || loginJob.closed) return { ok: true, open: false };
  const job = loginJob;
  // 关窗口时再补采一次，但只采这个登录站的域 —— 全量采会把 Edge 首页顺带访问的
  // bing.com cookie 一起存进仓库（实测关一次多出 13 条无关 cookie）。
  let host = '';
  try { host = new URL(job.url).hostname; } catch { /* 地址异常就只做全量兜底 */ }
  await syncCookies(job.page, { host }).catch(() => {});
  job.closed = true;
  clearInterval(job.timer);
  job.page?.close();
  await killBrowser(job.child, { grace: 2500 });
  loginJob = null;
  lastLoginError = job.error || '';
  if (active?.child === job.child) active = null;
  return { ok: true, open: false };
}

// ── 应用内扫码登录（二维码画在工具里，不弹浏览器窗口）──────────────────────────
// 为什么要单开一条通道：小红书这类站必须走网页登录（页面自己算签名、自己轮询二维码状态），
// 但「点登录 → 跳窗口 → 找扫码入口 → 扫完再关窗口」这四步里，真正需要人的只有扫码。
// 所以后台起 headless 实例打开登录页，把二维码元素截成图交给前端画在弹窗里；用户扫完，
// 页面自己进登录态，我们把 cookie 收进仓库、记一次「已登录」，然后放开实例。
//
// 三条必须守住的实现细节：
//   1. 登录页的实例登记进 active 并打 pinned：其它通道（capturePage / release）不许把它
//      导航走或杀掉，同一个 profile 也不能再起第二个进程（会退码 21）。
//   2. 不能等 loadEventFired：小红书登录页图片多，实测 load 要 42 秒；只轮询二维码元素，
//      实测 1.6 秒就能拿到第一张码。
//   3. 二维码会过期：页面可能自己换一张，也可能盖一层「已失效」。每拍比对图片，变了就推给
//      前端；见到失效字样就重载一次登录页换新码（有次数上限，不无限刷站）。
const QR_TICK_MS = 2000;
const QR_WAIT_MS = 25000;
const QR_MAX_MS = 10 * 60 * 1000;
const QR_MAX_RELOAD = 4;
const QR_SCALE = 2;              // 二维码截 2 倍图：128px 的码放大到 256px 才不糊

let qrJob = null;
let qrOutcome = '';              // '' | done | closed | timeout | error
let lastQrError = '';

/** 扫码会话状态。会话关掉后仍带着最后一次的结果（outcome）和失败原因。 */
export function qrLoginStatus() {
  // error 只在真出错时才带：空串会被服务的 json() 统一改写成「操作失败，请稍后重试」
  if (!qrJob || qrJob.closed) return { open: false, outcome: qrOutcome, ...(lastQrError ? { error: lastQrError } : {}) };
  return {
    open: true,
    state: qrJob.state,          // waiting / scanned / done
    image: qrJob.image,
    rev: qrJob.rev,
    platform: qrJob.platform,
    label: qrJob.label,
    hint: qrJob.hint,
    reloads: qrJob.reloads,
    ...(qrJob.error ? { error: qrJob.error } : {}),
    ms: Date.now() - qrJob.startedAt,
  };
}

/**
 * 页面内找二维码 + 带回页面文案。
 * 优先 data URI 的 <img>（原图，最准），其次 canvas.toDataURL，都没有就把元素的页面坐标
 * 交回服务端截图（有的站把码画在 SVG / 带遮罩的容器里）。
 * 会被 toString() 后 Runtime.evaluate，所以不能引用外部变量。
 */
function scanQrPage() {
  const out = { found: false, data: '', rect: null, text: '', url: location.href };
  out.text = document.body ? String(document.body.innerText || '').slice(0, 4000) : '';
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 96 || box.height < 96) return false;
    const ratio = box.width / box.height;
    if (ratio < 0.8 || ratio > 1.25) return false;      // 二维码是方的，长条图先排除
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.2;
  };
  // 类名里带 qr / code 的元素更像二维码：用来在多个候选里挑，而不是当唯一判据
  const score = (el) => {
    let node = el, depth = 0;
    while (node && depth++ < 4) {
      const key = String((node.className && node.className.baseVal !== undefined ? node.className.baseVal : node.className) || '') + ' ' + String(node.id || '');
      if (/qr|code/i.test(key)) return 2;
      node = node.parentElement;
    }
    return 0;
  };
  const candidates = [];
  document.querySelectorAll('img,canvas').forEach((el) => {
    if (!visible(el)) return;
    const box = el.getBoundingClientRect();
    candidates.push({ el, box, hit: score(el) });
  });
  candidates.sort((a, b) => (b.hit - a.hit) || (b.box.width * b.box.height - a.box.width * a.box.height));
  const best = candidates[0];
  if (!best) return JSON.stringify(out);
  out.found = true;
  out.rect = { x: best.box.left + window.scrollX, y: best.box.top + window.scrollY, width: best.box.width, height: best.box.height };
  out.size = Math.round(best.box.width);
  const tag = best.el.tagName;
  if (tag === 'IMG') {
    const src = String(best.el.currentSrc || best.el.src || '');
    if (/^data:image\//i.test(src)) out.data = src;
  } else if (tag === 'CANVAS') {
    try { out.data = best.el.toDataURL('image/png'); } catch { out.data = ''; }
  }
  return JSON.stringify(out);
}

/** 读一次登录页上的二维码，统一成 data URI（截图兜底，任何画法都能拿到）。 */
async function readQr(page) {
  const raw = await page.send('Runtime.evaluate', { expression: `(${scanQrPage.toString()})()`, returnByValue: true }, 8000);
  let view = {};
  try { view = JSON.parse(String(raw?.result?.value || '{}')); } catch { return null; }
  if (!view.found) return view;
  let image = view.data || '';
  if (!image && view.rect && view.rect.width > 0) {
    const shot = await page.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: view.rect.x, y: view.rect.y, width: view.rect.width, height: view.rect.height, scale: QR_SCALE },
      captureBeyondViewport: true,
    }, 8000).catch(() => null);
    if (shot?.data) image = 'data:image/png;base64,' + shot.data;
  }
  return { ...view, image };
}

/** 站点自己给的登录判据（页面内小程序，返回 JSON 字符串）。 */
async function readVerdict(job) {
  if (!job.verdict) return {};
  const expression = `(${job.verdict.toString()})()`;
  const raw = await job.page.send('Runtime.evaluate', { expression, returnByValue: true }, 6000);
  try { return JSON.parse(String(raw?.result?.value || '')) || {}; } catch { return {}; }
}

function qrShut(job, outcome) {
  if (job && !job.closed) { job.closed = true; clearInterval(job.timer); }
  if (active?.pinned) active.pinned = false;
  if (qrJob === job) qrJob = null;
  qrOutcome = outcome;
}

/** 页面上出现账号 = 登录成功：cookie 收进仓库、记一次已登录，再把会话收掉。 */
async function qrFinish(job, verdict) {
  job.state = 'done';
  if (job.host) await syncCookies(job.page, { host: job.host }).catch(() => {});
  // 有的站登录后还会补发旁路 cookie（唯一设备号 / 安全令牌），再收一次
  await new Promise((resolve) => setTimeout(resolve, 700));
  if (job.host) await syncCookies(job.page, { host: job.host }).catch(() => {});
  try { recordPlatformLogin(job.host || job.platform, true); } catch { /* 判定缓存写不进去不影响登录 */ }
  if (verdict?.userId) job.userId = String(verdict.userId);
  job.error = '';
  lastQrError = '';
  qrShut(job, 'done');
}

async function qrTick(job) {
  if (!job || job.closed || job.ticking) return;
  job.ticking = true;
  try {
    if (Date.now() - job.startedAt > QR_MAX_MS) { lastQrError = '扫码登录等待超时，已自动关闭；需要时再点一次登录'; qrShut(job, 'timeout'); return; }
    const verdict = await readVerdict(job).catch(() => ({}));
    if (verdict.loggedIn) { await qrFinish(job, verdict); return; }
    const qr = await readQr(job.page).catch(() => null);
    if (qr?.found && qr.image && qr.image !== job.image) { job.image = qr.image; job.rev += 1; }
    job.state = verdict.scanned ? 'scanned' : 'waiting';
    // 码过期：重载登录页换一张新的。页面自己换图时不走到这里，所以不会和它抢。
    if (verdict.expired && !verdict.scanned && job.reloads < QR_MAX_RELOAD) {
      job.reloads += 1;
      await job.page.send('Page.navigate', { url: job.url }, 8000).catch(() => {});
      return;
    }
    if (job.host) await syncCookies(job.page, { host: job.host }).catch(() => {});
    if (active) active.lastUsed = Date.now();
  } finally { job.ticking = false; }
}

/**
 * 开一个扫码登录会话。返回时二维码已经在手（前端拿到就能画）。
 * @param {{url:string, platform:string, host?:string, verdict?:Function, label?:string, hint?:string}} options
 */
export function startQrLogin(options = {}) {
  interactionVersion++;
  return serialize(async () => {
    try { return await startQrSession(options); }
    catch (error) { lastQrError = String(error?.message || error); throw error; }
  });
}

async function startQrSession({ url, platform = '', host = '', verdict = null, label = '', hint = '' } = {}) {
  if (!url || !/^https?:\/\//i.test(url)) throw new Error('登录地址无效');
  // 同一个 profile 不能被两个进程同时打开：先把可能开着的可见登录窗口和上一次扫码会话收掉。
  qrShut(qrJob, 'closed');
  if (loginJob && !loginJob.closed) await closeLogin().catch(() => {});
  const b = await acquire('headless');
  active.pinned = true;
  const job = {
    page: b.page, child: b.child, port: b.port, url, platform, host, verdict, label, hint,
    state: 'waiting', image: '', rev: 0, reloads: 0, error: '', closed: false, ticking: false,
    startedAt: Date.now(), timer: null, userId: '',
  };
  qrJob = job;
  qrOutcome = '';
  lastQrError = '';
  const child = b.child;
  child.once('exit', () => {
    if (qrJob === job && !job.closed) { job.closed = true; clearInterval(job.timer); qrJob = null; qrOutcome = 'error'; lastQrError = lastQrError || '浏览器已退出，请重新点一次登录'; }
    if (active?.child === child) active = null;
  });
  // 用 Page.navigate 而不是 goto：goto 等 loadEventFired，小红书要等 40 秒以上
  await b.page.send('Page.navigate', { url }, 10000).catch(() => {});
  const deadline = Date.now() + QR_WAIT_MS;
  let challenge = '';
  while (Date.now() < deadline) {
    const now = await readVerdict(job).catch(() => ({}));
    if (now.loggedIn) { await qrFinish(job, now); return { ok: true, ...qrLoginStatus() }; }
    const qr = await readQr(b.page).catch(() => null);
    if (qr?.found && qr.image) { job.image = qr.image; job.rev = 1; break; }
    if (qr?.text && /滑动验证|拖动滑块|完成验证|captcha/i.test(qr.text.slice(0, 1200))) challenge = qr.text;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  if (!job.image) {
    qrShut(job, 'error');
    throw new Error(challenge
      ? '这个站弹出了人机验证，先在「改用浏览器窗口登录」里过一次验证再回来'
      : '登录页没画出二维码（可能被风控或改版）；可以改用浏览器窗口登录');
  }
  job.timer = setInterval(() => { qrTick(job).catch(() => {}); }, QR_TICK_MS);
  job.timer.unref?.();
  return { ok: true, ...qrLoginStatus() };
}

/** 旧码过期或用户觉得没扫上时换一张新的（重开登录页，站点会生成新的码）。 */
export function refreshQrLogin() {
  return serialize(async () => {
    const job = qrJob;
    if (!job || job.closed) throw new Error('扫码登录已结束，请重新点一次登录');
    if (job.reloads >= QR_MAX_RELOAD) throw new Error('这个码已经刷新多次，先关掉再重新点登录');
    job.reloads += 1;
    job.image = '';
    job.rev += 1;
    await job.page.send('Page.navigate', { url: job.url }, 8000).catch(() => {});
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const qr = await readQr(job.page).catch(() => null);
      if (qr?.found && qr.image) { job.image = qr.image; job.rev += 1; break; }
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (!job.image) throw new Error('新二维码没出来，稍后再试或改用浏览器窗口登录');
    return { ok: true, ...qrLoginStatus() };
  });
}

/** 用户关掉弹窗：只收会话，不杀浏览器（登录后的实例还能给后面的抓取复用）。 */
export function closeQrLogin() {
  return serialize(async () => {
    const job = qrJob;
    if (!job || job.closed) return { ok: true, open: false, outcome: qrOutcome };
    if (job.host) await syncCookies(job.page, { host: job.host }).catch(() => {});
    qrShut(job, qrOutcome === 'done' ? 'done' : 'closed');
    return { ok: true, open: false, outcome: qrOutcome, cookies: cookieStats() };
  });
}

/**
 * 用浏览器打开页面，取渲染后的 DOM + 网络里真实加载过的图片。
 * 这是「自动化网页抓原图」的兜底通道：不依赖任何站点的 HTML 结构假设，谁加载了什么就抓什么。
 */
export async function capturePage(url, { timeout = 25000, quiet = 1500, maxBytes = 40 } = {}) {
  return serialize(async () => {
    const b = await acquire('headless');
    // 主页面正在给用户画登录二维码（pinned）：借一张新页签跑，别把登录页导航走
    const tab = b.pinned ? await openPageTarget(b.port).catch(() => null) : null;
    const work = tab?.page || b.page;
    const images = new Map();
    const off = work.on('Network.responseReceived', (p) => {
      const r = p.response || {};
      const mime = String(r.mimeType || '');
      if (!mime.startsWith('image/')) return;
      if (images.has(r.url)) return;
      const len = Number((r.headers && (r.headers['content-length'] || r.headers['Content-Length'])) || 0) || 0;
      images.set(r.url, { url: r.url, mime, bytes: len });
    });
    let html = '';
    let nav = null;
    try {
      nav = await work.goto(url, { timeout, waitForQuiet: quiet });
      html = await work.html();
    } finally { off(); if (tab) await tab.close().catch(() => {}); }
    active.lastUsed = Date.now();
    // 每次渲染成功都把 cookie（含 WAF 挑战令牌）回存，下次同一站点的纯 HTTP 请求就能直接过验证。
    try { await syncCookies(work, { host: new URL(url).hostname }); } catch { /* 浏览器可能已退出 */ }
    return { html, images: [...images.values()], nav };
  });
}

/** 只取 DOM（给站酷这类页面用）。这个不进 cookie 注入路径，走浏览器。 */
export async function renderHtml(url, { timeout = 25000, quiet = 1200 } = {}) {
  const r = await capturePage(url, { timeout, quiet, maxBytes: 0 });
  return r.html;
}

/** 让出 profile：--dump-dom 渲染通道要独占 user-data-dir，常驻实例必须先退。
 *  （同一个 profile 被两个浏览器进程同时打开会直接启动失败。） */
/**
 * 开一张页签把某个站跑一遍，等它自己种 cookie，再同步进 jar。
 *
 * 用途：Fab 的网页接口（/i/ 系列）只认 fab.com 自己的登录 cookie，而登录窗口跑的是
 * epicgames.com —— 把 fab.com 首页在同 profile 里打开一次，Epic SSO 会自动补上
 * fab_sessionid / fab_csrftoken，后面的入库与网页库下载就都复用它。
 */
export function warmCookies(url, host = '') {
  return watchPage(async page => {
    await page.goto(url, { timeout: 30000 }).catch(() => {});
    let synced = { added: 0, updated: 0, total: 0 };
    for (let i = 0; i < 4; i++) {
      await new Promise(r => setTimeout(r, 900));
      synced = await syncCookies(page, { host }).catch(() => synced);
      if (synced?.added > 0) break;
    }
    return synced;
  }, { timeout: 45000 });
}

export function releaseProfile() {
  // pinned 的实例（正在等扫码）不能释放：--dump-dom 通道会另起进程撞 profile 锁
  return serialize(() => (active?.pinned ? { released: false, pinned: true } : release().then(() => ({ released: true }))));
}

/**
 * 短暂开一个浏览器连同一 profile，把里面的 cookie 读出来存进 jar。
 *
 * 为什么需要这一步：站酷那类阿里云 WAF 只有 `--dump-dom` + virtual-time 才跑得完挑战
 * （CDP 普通模式会一直卡在 68KB 挑战页，加虚拟时间又会让导航挂死），而 --dump-dom 是
 * 一次性进程、拿不到 cookie。它跑完 cookie 留在 profile 里，这里补一刀读出来。
 * 代价约 1.2 秒，只在「刚跑完挑战」时发生一次。
 */
export function harvestCookies({ timeout = 15000, host = '' } = {}) {
  return serialize(async () => {
    // 扫码会话占着 profile 时不能重启浏览器（会撞 profile 锁）：直接从那张页面读一次。
    if (active?.pinned) {
      let list = await active.page.cookieHeader(null).catch(() => []);
      if (host) {
        const key = siteKey(host);
        list = list.filter((c) => siteKey(c.domain) === key);
      }
      return list.length ? mergeCookies(list) : { added: 0, updated: 0, total: 0 };
    }
    await release();
    const b = await launchBrowser({ mode: 'headless', profileDir: PROFILE_DIR, timeout });
    try {
      let list = await b.page.cookieHeader(null);
      if (host) {
        const key = siteKey(host);
        list = list.filter((c) => siteKey(c.domain) === key);
      }
      return list.length ? mergeCookies(list) : { added: 0, updated: 0, total: 0 };
    } finally {
      b.page.close();
      await killBrowser(b.child, { grace: 2000 });
    }
  });
}

/**
 * 借一张页签把某个页面跑一遍，交给 handler(page, instance) 去观察 ——
 * 「让页面自己发出带签名的请求，我们从网络层捞结果」这条路全走在这里。
 *
 * 实例复用顺序（顺序很重要）：
 *   1. 已经有实例（用户正开着的登录窗口也算）→ **借它一张新页签**，绝不 release 它：
 *      关掉登录窗口等于让用户重登一次，而且它本来就是我们唯一的登录态来源。
 *   2. 没有实例 → 起一个 headless 并留着复用（空闲 90 秒由 sweeper 回收）。
 * 全程走 serialize()：同一个 profile 不能被两个浏览器进程同时打开。
 */
let lastPacedFinish=0;
export function watchPage(handler, { timeout = 40000, sessionKey = '',minGapMs=0,background=false } = {}) {
  if(!background)interactionVersion++;
  const version=interactionVersion;
  const yieldToUser=()=>{if(background&&version!==interactionVersion)throw Error('同步已为当前操作让出浏览器，已保存进度，可稍后继续刷新');};
  return serialize(async () => {
    yieldToUser();
    if(minGapMs){const wait=lastPacedFinish+minGapMs-Date.now();if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));}
    let instance = alive() ? active : null;
    if (instance) instance.lastUsed = Date.now();
    if (!instance) {
      const b = await launchBrowser({ mode: 'headless', profileDir: PROFILE_DIR, timeout });
      instance = { ...b, startedAt: Date.now(), lastUsed: Date.now() };
      active = instance;
      const child = instance.child;
      child.once('exit', () => { if (active?.child === child) active = null; });
    }
    const sessions=instance.personalPages??=new Map();
    let saved=sessionKey?sessions.get(sessionKey):null;
    if(saved){
      clearTimeout(saved.timer);
      try{await saved.tab.page.send('Runtime.evaluate',{expression:'true',returnByValue:true},2000);}
      catch{sessions.delete(sessionKey);await saved.tab.close().catch(()=>{});saved=null;}
    }
    const tab = saved?.tab || await openPageTarget(instance.port);
    let keep=false;
    try {
      const result=await handler(tab.page, instance,yieldToUser);keep=!!sessionKey;return result;
    } finally {
      if(minGapMs)lastPacedFinish=Date.now();
      instance.lastUsed = Date.now();
      if(keep){
        const entry={tab,timer:setTimeout(()=>{
          if(sessions.get(sessionKey)!==entry)return;
          sessions.delete(sessionKey);void tab.close().catch(()=>{});
        },120000)};
        entry.timer.unref?.();sessions.set(sessionKey,entry);
      }else{if(sessionKey)sessions.delete(sessionKey);await tab.close().catch(() => {});}
    }
  });
}

export function sessionStatus() {  return {
    ok: true,
    profileDir: PROFILE_DIR,
    profileExists: fs.existsSync(PROFILE_DIR),
    running: alive(),
    mode: alive() ? active.mode : null,
    exe: alive() ? active.exe?.name || '' : '',
    login: loginStatus(),
    cookies: cookieStats(),
  };
}

/** 关机时别把 chrome 留在后台。 */
export async function shutdownBrowser() {
  clearInterval(sweeper);
  await closeQrLogin().catch(() => {});
  await closeLogin().catch(() => {});
  await release().catch(() => {});
}
