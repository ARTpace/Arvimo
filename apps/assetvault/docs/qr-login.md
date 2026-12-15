# 工具内扫码登录（小红书）

点「登录」直接在工具里弹出二维码，手机扫一扫就登好；不再跳一个可见浏览器窗口让用户自己去点「扫码登录」。

## 怎么用

1. 在小红书这一栏点 **登录**（空状态卡、解析失败卡、平台下拉右侧的登录图标，任一处）；
2. 弹窗里出现二维码，用**小红书 App → 左上角「扫一扫」**扫；
3. 手机上确认登录；弹窗自动关掉，然后**原地重跑刚才那次解析**（关键词 / 链接 / 收藏）。

不需要点任何「完成」键。关掉弹窗只是这次不登了，已经存下的登录态不受影响。

## 两条通道，先扫码后退窗口

| 通道 | 触发 | 说明 |
| --- | --- | --- |
| 工具内扫码 | 站点登记在 `PICTURE_QR_LOGINS`（目前只有小红书） | 后台 headless 实例打开登录页，二维码截成图交给弹窗 |
| 可见浏览器窗口 | 站点没登记二维码通道、二维码读不出来、或用户点「改用浏览器窗口」 | 老行为：开一个有界面的窗口，登录/过验证后关掉窗口，cookie 自动保存 |

弹窗底部两颗键：**换一张二维码**（码过期 / 没扫上；上一次压根没拿到码时它变成**重试**，重新开一次会话）与**改用浏览器窗口**（站点改版、弹人机验证、读不出码时的兜底）。

## 实现要点

服务端（`server/browser-session.mjs`）为一次扫码登录维护一个会话：

| 端点 | 说明 |
| --- | --- |
| `POST /api/browser/login/qr` | `{platform}`，起会话并返回第一张二维码。小红书实测 1.6–2.5 秒出图 |
| `GET /api/browser/login/qr` | 状态：`{open, state, image, rev, label, hint, reloads, outcome, error}` |
| `POST /api/browser/login/qr/refresh` | 换一张新码（页面重开一次） |
| `POST /api/browser/login/qr/close` | 收掉会话，不杀浏览器（登录后的实例还能给后面的抓取复用） |

`state`：`waiting` 等扫码 → `scanned` 已扫待手机确认 → `done` 已登录。会话结束后 `open:false` 并带 `outcome`（`done` / `closed` / `timeout` / `error`）。

四处必须守住的细节，改动前先看：

1. **二维码怎么拿**：优先页面里 `img` 的 data URI（原图，最准），其次 `canvas.toDataURL()`，都不是就把元素的页面坐标交回服务端 `Page.captureScreenshot` 截图（2 倍，整数倍放大才不糊）。候选元素限定「可见、近似正方形、边长 ≥ 96」，类名带 `qr/code` 的优先——不写死小红书的类名，改版时还有机会命中。
2. **不要等 loadEventFired**：小红书登录页图片多，实测 `load` 要 42 秒；只轮询二维码元素。
3. **登录成功的判据**：`__INITIAL_STATE__.user.loggedIn` 拆开 ref 后为 `true`。**`userInfo.userId` 不能当判据**——游客态也有值（实测 `6b1d75cf…`），拿它判断会把没登录当成功。口径与 `xhs-browser.mjs` 的 `readAccount` 一致。
4. **profile 独占**：会话期间实例打 `pinned`：`release()` / 空闲回收 / `releaseProfile()` 都跳过它；`capturePage` 改为借一张新页签跑，`harvestCookies` 直接从那张页面读；`--dump-dom` 兜底通道整体跳过（它是另起进程，会撞 profile 锁）。否则扫码页会被后台抓取悄悄导航走。

二维码过期：站点的码实测 4 分钟以上仍有效，页面可能自己换图，也可能盖「已失效」。每拍比对图片，变了就推给前端；出现失效字样就重载登录页换新码（上限 4 次，最多等 10 分钟）。

## 接入新站点

在 `server/picture-sites.mjs` 的 `PICTURE_QR_LOGINS` 里加一条：`url`（站点自己的登录页）、`host`、`label`、`hint`、`verdict`（页面内判据小程序，返回 `{loggedIn, scanned, expired, userId}`）。`GET /api/browser/logins` 的 `qr` 名单由这张表派生，前端不用改。

判据必须满足：**匿名访问时 `loggedIn === false`**。站点把游客 id 塞进用户对象的话，别拿 id 有值当登录。

## 验证情况（2026-12-12）

- `node --test test/library-site-login-qr.test.js test/library-site-login.test.js`：11 项通过（判据口径、登记表、路由、pinned 守卫、扫码/窗口两条分派）。
- 真机链路（本机 Edge / 自带 chrome-headless-shell，临时 profile）：`POST /api/browser/login/qr` 1.5–2.5 秒返回首张码，`GET` 每 2 秒状态稳定，`refresh` 换出新码，`close` 收会话并把 cookie 写进仓库；返回图在 272px 白底框里按 2 倍最近邻放大，肉眼确认是完整可扫的二维码。
- 并发保护实测：扫码会话开着时跑一次 `capturePage`（example.com）成功且扫码会话的 `rev` / 图片不变（借的是新页签）。
- **未验证**：手机上扫码 + 确认后 `loggedIn` 翻 `true` 的真实闭环（手上没有可扫的账号）；弹窗在桌面 WebView2 里的实际观感（未按要求启动开发版做 UI 实测）。验证时请重点看这两处。

## 代码位置

- `server/browser-session.mjs`：扫码会话（`startQrLogin` / `qrLoginStatus` / `refreshQrLogin` / `closeQrLogin`）与 pinned 守卫
- `server/picture-sites.mjs`：`PICTURE_QR_LOGINS` + 小红书页面判据 `xhsQrVerdict`
- `server/library.mjs`：四个 `/api/browser/login/qr*` 路由；`/api/browser/logins` 额外回 `qr` 名单
- `src/library/site-login-qr.js`：扫码弹窗；`src/library/site-login.js` 负责「先扫码、后退窗口」的分派
- 测试：`test/library-site-login-qr.test.js`（判据口径 / 登记表 / 路由 / 装配），`test/library-site-login.test.js`（可见窗口那条老路）