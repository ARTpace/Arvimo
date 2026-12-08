// src/library/visitor-mode.js
var isLanVisitor = (hostname = globalThis.location?.hostname || "localhost") => !["localhost", "127.0.0.1", "[::1]"].includes(hostname);

// src/library/account-settings.js
var ACCOUNT_ENTRY_KEY = "arvimo.show-account-entry";
var ACCOUNT_ENTRY_EVENT = "arvimo:account-entry-change";
function readShowAccountEntry(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(ACCOUNT_ENTRY_KEY) === "1";
  } catch {
    return false;
  }
}
function accountEntryVisible(storage = globalThis.localStorage) {
  return isLanVisitor() || readShowAccountEntry(storage);
}

// src/library/account-chip.js
var style = `
.av-account{display:flex;align-items:center;height:48px;min-height:48px;flex-shrink:0;margin:1px 0;
  border-radius:7px;color:#94a0b0;transition:background .18s ease,color .18s ease,transform .18s cubic-bezier(.22,.61,.36,1)}
.av-account:hover{background:var(--av-panel-hover,#131c26);transform:translateX(2px)}
.av-account-main{display:flex;align-items:center;gap:10px;flex:1;min-width:0;height:100%;
  padding:12px 0 12px 14px;background:none;border:0;border-radius:7px;
  /* 15px \u662F .sidebar .nav \u7684\u5B9E\u9645\u5B57\u53F7\uFF08\u5E2E\u52A9 / \u8BBE\u7F6E\u5C31\u662F\u5B83\uFF09\uFF0C\u8D26\u53F7\u540D\u5FC5\u987B\u4E00\u6837\u5927\u624D\u5BF9\u5F97\u9F50 */
  font-size:15px;font-weight:500;color:inherit;justify-content:flex-start;text-align:left}
.av-account-main:hover:not(:disabled){color:#fff}
.av-account-avatar{flex:0 0 22px;width:22px;height:22px;display:grid;place-items:center;border-radius:6px;
  background:#c9f581;color:#1d2c13;font-size:11px;font-weight:700;line-height:1}
.av-account-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.av-account-out{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;margin-right:8px;padding:5px;
  border:0;border-radius:6px;background:none;color:#6c7c8f}
.av-account-out:hover:not(:disabled){color:#f0a58f;background:#f0a58f14}
.av-account-out svg{width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}

html.side-collapsed .av-account{transform:none}
html.side-collapsed .av-account-main{padding:12px 13px}
html.side-collapsed .av-account-name,html.side-collapsed .av-account-out{display:none}
@media(max-width:780px){
  .av-account-name,.av-account-out{display:none}
  .av-account-main{padding:12px 13px}
}

/* \u6539\u5BC6\u7801\u5F39\u7A97\uFF1A\u5916\u58F3\u7528\u5168\u5C40 dialog\uFF08#141c26 / 1px #374557 / 14px\uFF09\uFF0C\u91CC\u9762\u53EA\u8865\u5B57\u6BB5\u95F4\u8DDD */
#av-password-dialog .dialog-header{font-size:13px;font-weight:600}
#av-password-dialog .dialog-body{padding:16px 20px 20px}
#av-password-dialog .av-me{display:flex;align-items:center;gap:10px;padding:11px 12px;margin:0 0 14px;
  border:1px solid var(--av-line,#2b3c46);border-radius:9px;background:var(--av-panel,#10161f)}
#av-password-dialog .av-me .av-account-avatar{width:26px;height:26px;flex:0 0 26px;font-size:12px}
#av-password-dialog .av-me strong{display:block;font-size:12.5px;font-weight:600;color:#dfe7ef}
#av-password-dialog .av-me small{display:block;margin-top:3px;font-size:10.5px;color:#7f91a4}
#av-password-dialog .field{margin:0;padding:9px 0;border-bottom:1px solid #222c38;font-size:11.5px;color:#a9b8c9}
#av-password-dialog .field:last-of-type{border-bottom:0}
#av-password-dialog .field input{width:100%;padding:10px 11px;font-size:12.5px;border-radius:7px;background:var(--av-field,#10161f);border-color:var(--av-line,#27303d)}
#av-password-dialog .field input::placeholder{color:#5b6878}
#av-password-dialog .field input:focus{outline:none;border-color:#8fae63;box-shadow:0 0 0 2px #c9f58114}
#av-password-dialog .av-hint{margin:10px 0 0;font-size:11px;line-height:1.7;color:#7f91a4}
#av-password-dialog .av-msg{margin:8px 0 0;font-size:11.5px;line-height:1.6;color:#ff9d94}
#av-password-dialog .av-msg:empty{display:none}
#av-password-dialog .av-msg.good{color:#c9f581}
#av-password-dialog .av-actions{display:flex;gap:9px;justify-content:flex-end;margin-top:14px}
`;
var LOGOUT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 8V5.6A1.6 1.6 0 0 0 12.9 4H5.6A1.6 1.6 0 0 0 4 5.6v12.8A1.6 1.6 0 0 0 5.6 20h7.3a1.6 1.6 0 0 0 1.6-1.6V16"/><path d="M10.5 12h9"/><path d="m16.6 8.9 3.1 3.1-3.1 3.1"/></svg>';
var CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
function addStyle() {
  if (document.getElementById("av-account-style")) return;
  const tag = document.createElement("style");
  tag.id = "av-account-style";
  tag.textContent = style;
  document.head.append(tag);
}
function buildDialog(name) {
  const dialog = document.createElement("dialog");
  dialog.id = "av-password-dialog";
  dialog.className = "settings-dialog";
  dialog.innerHTML = `
    <div class="dialog-header"><span>\u8D26\u53F7 \xB7 \u4FEE\u6539\u5BC6\u7801</span>
      <button class="icon-button" type="button" data-av-close aria-label="\u5173\u95ED">${CLOSE_ICON}</button></div>
    <form class="dialog-body" id="av-password-form" novalidate>
      <div class="av-me">
        <span class="av-account-avatar">${name.slice(0, 1).toUpperCase()}</span>
        <span><strong>${name}</strong><small>\u672C\u673A\u8D26\u53F7 \xB7 \u5BC6\u7801\u53EA\u5B58\u5728\u8FD9\u53F0\u7535\u8111</small></span>
      </div>
      <label class="field"><span>\u5F53\u524D\u5BC6\u7801</span>
        <input id="av-pw-current" type="password" placeholder="\u767B\u5F55\u65F6\u7528\u7684\u90A3\u4E2A" autocomplete="current-password" autocapitalize="none" spellcheck="false"></label>
      <label class="field"><span>\u65B0\u5BC6\u7801</span>
        <input id="av-pw-next" type="password" placeholder="\u81F3\u5C11 6 \u4F4D" autocomplete="new-password" autocapitalize="none" spellcheck="false"></label>
      <label class="field"><span>\u518D\u8F93\u4E00\u6B21</span>
        <input id="av-pw-again" type="password" placeholder="\u518D\u8F93\u4E00\u904D\u65B0\u5BC6\u7801" autocomplete="new-password" autocapitalize="none" spellcheck="false"></label>
      <p class="av-hint">6\u201364 \u4F4D\uFF0C\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u7B26\u53F7\u90FD\u53EF\u4EE5\uFF0C\u533A\u5206\u5927\u5C0F\u5199\u3002\u6539\u5B8C\u540E\u8FD9\u53F0\u8BBE\u5907\u4FDD\u6301\u767B\u5F55\u3002</p>
      <p class="av-msg" id="av-pw-msg" role="status" aria-live="polite"></p>
      <div class="av-actions">
        <button class="secondary" type="button" data-av-close>\u53D6\u6D88</button>
        <button class="primary" type="submit" id="av-pw-save">\u4FDD\u5B58\u65B0\u5BC6\u7801</button>
      </div>
    </form>`;
  const form = dialog.querySelector("#av-password-form");
  const current = dialog.querySelector("#av-pw-current");
  const next = dialog.querySelector("#av-pw-next");
  const again = dialog.querySelector("#av-pw-again");
  const msg = dialog.querySelector("#av-pw-msg");
  const save = dialog.querySelector("#av-pw-save");
  const say = (text, good = false) => {
    msg.textContent = text;
    msg.classList.toggle("good", good);
  };
  for (const button of dialog.querySelectorAll("[data-av-close]")) {
    button.addEventListener("click", () => dialog.close());
  }
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  for (const input of [current, next, again]) {
    input.addEventListener("input", () => {
      if (msg.textContent) say("");
    });
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    if (!current.value) return say("\u5148\u586B\u5F53\u524D\u5BC6\u7801");
    if (next.value.length < 6) return say("\u65B0\u5BC6\u7801\u81F3\u5C11 6 \u4F4D");
    if (next.value.length > 64) return say("\u65B0\u5BC6\u7801\u6700\u591A 64 \u4F4D");
    if (next.value !== again.value) return say("\u4E24\u6B21\u8F93\u5165\u7684\u65B0\u5BC6\u7801\u4E0D\u4E00\u6837");
    save.disabled = true;
    say("");
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current: current.value, next: next.value })
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 && /请先登录/.test(data.error || "")) {
        location.replace("/login.html");
        return;
      }
      if (!response.ok) throw Error(data.error || "\u6CA1\u80FD\u4FDD\u5B58\uFF0C\u8BF7\u518D\u8BD5\u4E00\u6B21");
      current.value = next.value = again.value = "";
      say("\u5BC6\u7801\u5DF2\u66F4\u65B0", true);
      setTimeout(() => dialog.close(), 700);
    } catch (error) {
      say(error.message || "\u6CA1\u80FD\u4FDD\u5B58\uFF0C\u8BF7\u518D\u8BD5\u4E00\u6B21");
      next.select();
    } finally {
      save.disabled = false;
    }
  });
  dialog.addEventListener("close", () => {
    current.value = next.value = again.value = "";
    say("");
  });
  document.body.append(dialog);
  return { dialog, current };
}
var booted = false;
async function boot() {
  if (booted) return;
  booted = true;
  const sidebar = document.getElementById("sidebar");
  if (!sidebar) return;
  let data = null;
  try {
    const response = await fetch("/api/auth/me");
    if (!response.ok) return;
    data = await response.json();
  } catch {
    return;
  }
  if (!data?.user?.name) return;
  const name = data.user.name;
  let chip = null;
  let dialog = null;
  let current = null;
  function build() {
    if (chip) return;
    addStyle();
    ({ dialog, current } = buildDialog(name));
    chip = document.createElement("div");
    chip.className = "av-account";
    chip.id = "av-account";
    const main = document.createElement("button");
    main.type = "button";
    main.className = "av-account-main";
    main.title = `\u5F53\u524D\u8D26\u53F7\uFF1A${name} \xB7 \u70B9\u5F00\u4FEE\u6539\u5BC6\u7801`;
    main.setAttribute("aria-label", `\u8D26\u53F7 ${name}\uFF0C\u4FEE\u6539\u5BC6\u7801`);
    const avatar = document.createElement("span");
    avatar.className = "av-account-avatar";
    avatar.textContent = name.slice(0, 1).toUpperCase();
    const label = document.createElement("span");
    label.className = "av-account-name";
    label.textContent = name;
    main.append(avatar, label);
    main.addEventListener("click", () => {
      dialog.showModal();
      current.focus();
    });
    const out = document.createElement("button");
    out.type = "button";
    out.className = "av-account-out";
    out.title = "\u9000\u51FA\u767B\u5F55";
    out.setAttribute("aria-label", "\u9000\u51FA\u767B\u5F55");
    out.innerHTML = LOGOUT_ICON;
    out.addEventListener("click", async () => {
      out.disabled = true;
      try {
        await fetch("/api/auth/logout", { method: "POST" });
      } catch {
      }
      location.replace("/login.html");
    });
    chip.append(main, out);
  }
  function apply(show) {
    if (show) {
      build();
      const footer = sidebar.querySelector(".side-footer");
      if (footer) sidebar.insertBefore(chip, footer);
      else sidebar.append(chip);
    } else if (chip?.isConnected) {
      chip.remove();
    }
  }
  apply(accountEntryVisible());
  window.addEventListener(ACCOUNT_ENTRY_EVENT, (event) => apply(!!event.detail?.show));
  window.addEventListener("storage", (event) => {
    if (event.key === ACCOUNT_ENTRY_KEY) apply(accountEntryVisible());
  });
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
else boot();
