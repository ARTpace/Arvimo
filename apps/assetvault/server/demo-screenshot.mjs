// 第三方案例演示截图：用系统/内置 Chromium 直接访问 demoUrl 取一帧，绕开站点对 iframe 的拒绝。
//
// 为什么不让前端 iframe 直接嵌：opengame.io / yourart.ai 这类站点返回
// X-Frame-Options: DENY + CSP frame-ancestors 'none'，浏览器拒绝渲染，前端无解。
// 服务端浏览器是独立进程，不受站点对「被谁嵌入」的声明约束。
//
// 串行排队：一次冷启动几十 MB，并发只会互相拖慢；同一 URL 10 分钟内复用截图。

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser } from './cdp.mjs';
import { openPublic } from './public-http.mjs';

const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map(); // url -> { at, buffer }
let chain = Promise.resolve();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 截图一帧，返回 JPEG Buffer。调用方负责校验 URL 合法性。 */
async function capture(url) {
  const profileDir = path.join(os.tmpdir(), 'assetvault-demo-shot');
  await fs.mkdir(profileDir, { recursive: true });
  const { page, child } = await launchBrowser({
    profileDir,
    timeout: 30000,
    // 新版 Chrome 默认禁用软件 WebGL；这类 3D 案例在 headless 下靠 SwiftShader 出图。
    extraArgs: ['--enable-unsafe-swiftshader'],
  });
  try {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
    }, 10000).catch(() => {});
    await page.goto(url, { timeout: 30000, loadTimeout: 15000, waitForQuiet: 2500 });
    // WebGL 首帧 + 字体/纹理落地，再给一小段稳定时间。
    await sleep(1500);
    const shot = await page.send('Page.captureScreenshot', {
      format: 'jpeg', quality: 82, captureBeyondViewport: false,
    }, 20000);
    const buffer = Buffer.from(shot?.data || '', 'base64');
    if (!buffer.length) throw new Error('浏览器没有返回截图数据');
    return buffer;
  } finally {
    page.close();
    try { child.kill('SIGKILL'); } catch { /* 已经退出 */ }
  }
}

const embedCache = new Map(); // url -> { at, allowed }

/** 判一个站点允不允许被跨源 iframe 嵌入（X-Frame-Options / CSP frame-ancestors）。
 *  拿不准时返回 true 走 iframe —— 真被拒时浏览器会显示空白，但那本来就是旧行为，不会更差。 */
function embedAllowedFromHeaders(headers = {}) {
  const xfo = String(headers['x-frame-options'] || '').trim().toLowerCase();
  if (xfo === 'deny' || xfo === 'sameorigin') return false; // 工具与 demoUrl 不同源
  if (xfo.startsWith('allow-from')) return false; // 只允许指定父级，跨源工具不在其中
  const csp = String(headers['content-security-policy'] || '') + ' ' + String(headers['content-security-policy-frame-ancestors'] || '');
  const match = csp.match(/frame-ancestors\s+([^;]+)/i);
  if (match) {
    const sources = match[1].trim().split(/\s+/);
    // 只有显式列出 * 或具体跨源主机才算允许；'none'/'self' 都拦跨源
    if (!sources.some((s) => s === '*' || /^https?:\/\//i.test(s))) return false;
  }
  return true;
}

/** HEAD 探测 demoUrl 的嵌入策略，结果缓存 10 分钟。 */
export async function canEmbed(url) {
  const hit = embedCache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.allowed;
  let allowed = true;
  try {
    const r = await openPublic(url, { method: 'HEAD', timeout: 12000, redirects: 3 });
    allowed = embedAllowedFromHeaders(r.headers || {});
    r.stream.destroy();
  } catch { /* 探测失败不阻断，按允许走 iframe */ }
  embedCache.set(url, { at: Date.now(), allowed });
  return allowed;
}

/** 取演示截图（带缓存 + 串行排队）。 */
export async function demoScreenshot(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.buffer;
  const run = async () => {
    const again = cache.get(url);
    if (again && Date.now() - again.at < CACHE_TTL) return again.buffer;
    const buffer = await capture(url);
    cache.set(url, { at: Date.now(), buffer });
    return buffer;
  };
  const task = chain.then(run, run);
  chain = task.then(() => {}, () => {});
  return task;
}
