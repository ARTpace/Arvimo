/* 本机账号入口的显示开关。
 *
 * 侧栏那枚绿色账号条不是云账号：它是本机权限入口（区分主人 / 访客、改密码、退出登录）。
 * 默认收起，由设置里的开关决定是否显示；开关只存在这台机器（localStorage），
 * 和外观偏好同一层，不进资源库数据，也就不会被切库或同步带走。
 *
 * 隐藏的只是入口，鉴权始终在 server/auth.mjs 里按会话判定；改这里不会放宽任何权限。
 */
import {isLanVisitor} from './visitor-mode.js';

export const ACCOUNT_ENTRY_KEY = 'arvimo.show-account-entry';
export const ACCOUNT_ENTRY_EVENT = 'arvimo:account-entry-change';

export function readShowAccountEntry(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(ACCOUNT_ENTRY_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeShowAccountEntry(show, storage = globalThis.localStorage) {
  try {
    storage?.setItem(ACCOUNT_ENTRY_KEY, show ? '1' : '0');
  } catch { /* 隐私模式写不进去也先按当前会话生效 */ }
  globalThis.window?.dispatchEvent(new CustomEvent(ACCOUNT_ENTRY_EVENT, {detail: {show: !!show}}));
}

/** 侧栏账号条是否显示：局域网访客始终显示 —— 他们的设置面板整体隐藏，否则登录后无处退出。 */
export function accountEntryVisible(storage = globalThis.localStorage) {
  return isLanVisitor() || readShowAccountEntry(storage);
}

/** 设置「通用」页的本机账号卡片：只控制入口显隐，并提供不依赖侧栏的退出路径。 */
export function createAccountSettingsCard({toast = () => {}} = {}) {
  const card = document.createElement('section');
  card.className = 'settings-card';
  card.innerHTML = `
    <div class="settings-section-title"><span>本机账号</span><small>区分主人与访客的权限入口</small></div>
    <label class="check-row">
      <input type="checkbox" id="show-account-entry">
      <span>在侧栏显示账号入口</span>
    </label>
    <p class="compact-note">本机账号用来区分主人和访客，密码只存在这台电脑。默认隐藏侧栏的绿色账号按钮；开启后可从那里修改密码或退出登录，关闭后仍可在本卡退出。</p>
    <div class="settings-inline-actions" id="account-entry-actions" hidden>
      <span class="compact-note">当前账号：<b id="account-entry-name"></b></span>
      <button class="secondary" id="account-entry-logout" type="button">退出登录</button>
    </div>`;

  const toggle = card.querySelector('#show-account-entry');
  const actions = card.querySelector('#account-entry-actions');
  const nameNode = card.querySelector('#account-entry-name');
  const logout = card.querySelector('#account-entry-logout');
  let busy = false;

  toggle.checked = readShowAccountEntry();
  toggle.addEventListener('change', () => {
    writeShowAccountEntry(toggle.checked);
    toast(toggle.checked ? '已显示账号入口' : '已隐藏账号入口');
  });

  // 入口隐藏后这是唯一可靠的退出路径：访客隔离和主人切换都靠重新登录。
  logout.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    logout.disabled = true;
    try {
      await fetch('/api/auth/logout', {method: 'POST'});
    } catch { /* 断网也照跳，cookie 清不掉时后台会再拦一次 */ }
    location.replace('/login.html');
  });

  fetch('/api/auth/me', {cache: 'no-store'}).then(async response => {
    if (!response.ok) return;
    const data = await response.json().catch(() => null);
    if (!data?.user?.name) return;
    nameNode.textContent = data.user.name;
    actions.hidden = false;
  }).catch(() => {});

  return {card};
}
