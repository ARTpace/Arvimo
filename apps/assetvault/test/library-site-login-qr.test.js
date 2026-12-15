import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PICTURE_QR_LOGINS, PICTURE_LOGIN_URLS} from '../server/picture-sites.mjs';

// 工具内扫码登录：二维码画在弹窗里，不再跳浏览器窗口。
// 这里挡四件事：判据口径（游客态不能误判成已登录）、站点登记表、服务端路由、前端装配。

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(root, path), 'utf8');
const xhs = PICTURE_QR_LOGINS.xiaohongshu;

/** 把页面判据函数放到假的 window / document 里跑：它本来是 Runtime.evaluate 的页面脚本。 */
const runVerdict = (state, bodyText = '') => {
  globalThis.window = {__INITIAL_STATE__: state};
  globalThis.document = {body: {innerText: bodyText}};
  try { return JSON.parse(xhs.verdict()); }
  finally { delete globalThis.window; delete globalThis.document; }
};

test('小红书登记了扫码通道：有独立登录页和页面判据', () => {
  assert.equal(xhs.url, 'https://www.xiaohongshu.com/login');
  assert.equal(xhs.host, 'www.xiaohongshu.com');
  assert.ok(xhs.label, '要带上站名，弹窗标题用');
  assert.ok(xhs.hint, '要告诉用户拿哪个 App 扫');
  assert.equal(typeof xhs.verdict, 'function');
  assert.ok(PICTURE_LOGIN_URLS.xiaohongshu, '可见窗口那条老路要保留，它还是兜底');
});

test('游客态不能算已登录：userInfo.userId 匿名访问时就有值', () => {
  const view = runVerdict({user: {loggedIn: {_value: false}, userInfo: {guest: true, userId: '6b1d75cf0000000033022cee'}}});
  assert.equal(view.loggedIn, false);
  assert.equal(view.guest, true);
  assert.equal(view.userId, '', '游客 id 不该当账号 id 往上透');
});

test('真登录后才算成功，并带出账号 id', () => {
  const view = runVerdict({user: {loggedIn: {_value: true}, userInfo: {guest: false, userId: 'abc123'}}});
  assert.equal(view.loggedIn, true);
  assert.equal(view.userId, 'abc123');
});

test('页面文案区分「已扫待确认」和「二维码过期」', () => {
  const state = {user: {loggedIn: {_value: false}, userInfo: {guest: true}}};
  assert.equal(runVerdict(state, '扫码成功，请在手机上确认登录').scanned, true);
  assert.equal(runVerdict(state, '二维码已失效，点击刷新').expired, true);
  const idle = runVerdict(state, '扫码登录');
  assert.equal(idle.scanned, false);
  assert.equal(idle.expired, false);
});

test('服务端路由齐全：开/查/换码/收，登录入口表带上 qr 名单', () => {
  const server = read('server/library.mjs');
  for (const path of ['/api/browser/login/qr', '/api/browser/login/qr/refresh', '/api/browser/login/qr/close']) {
    assert.ok(server.includes(`u.pathname==='${path}'`), `缺少路由 ${path}`);
  }
  assert.match(server, /\{platforms:PICTURE_LOGIN_URLS,qr:Object\.keys\(PICTURE_QR_LOGINS\)\}/, '前端靠 qr 名单决定走哪条登录路');
  const session = read('server/browser-session.mjs');
  for (const name of ['startQrLogin', 'qrLoginStatus', 'refreshQrLogin', 'closeQrLogin']) {
    assert.match(session, new RegExp(`export (async )?function ${name}\\(`), `${name} 缺失`);
  }
});

test('扫码会话占着 profile 时，其它浏览器通道不许把它导航走或杀掉', () => {
  const session = read('server/browser-session.mjs');
  assert.match(session, /if \(active\.pinned\) return;/, 'release 要跳过 pinned 实例');
  assert.match(session, /b\.pinned \? await openPageTarget\(b\.port\)/, 'capturePage 要借新页签，别导航登录页');
  assert.match(session, /if \(!active \|\| active\.mode !== 'headless' \|\| active\.pinned\) return;/, '空闲回收不能收走等扫码的实例');
  assert.match(session, /active\?\.pinned \? \{ released: false, pinned: true \}/, 'releaseProfile 要拒绝释放 pinned');
});

test('前端先扫码、读不到码再退回可见窗口', () => {
  const entry = read('src/library/site-login.js');
  assert.match(entry, /import \{openQrLogin\} from '\.\/site-login-qr\.js'/, '扫码弹窗要复用同一个入口模块');
  assert.match(entry, /if\(await qrLoginable\(platform\)\)/, '支持扫码的站先走弹窗');
  assert.match(entry, /result==='fallback'/, '用户在弹窗里选备用时要能落到窗口那条路');
  const dialog = read('src/library/site-login-qr.js');
  for (const path of ['/api/browser/login/qr', '/api/browser/login/qr/refresh', '/api/browser/login/qr/close']) {
    assert.ok(dialog.includes(path), `弹窗要调 ${path}`);
  }
  assert.match(dialog, /event\.key !== 'Escape'/, 'Esc 要能关掉');
  assert.match(dialog, /event\.target === ui\.root/, '点遮罩要能关掉');
  assert.doesNotMatch(dialog, /(^|[^A-Za-z0-9_.])(window\.)?(prompt|confirm|alert)\s*\(/, '不弹原生对话框');
});