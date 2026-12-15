// 统一命令条（三段外壳 + 段内控件）—— 把「谁在里面、谁排第几」从 index.html 的手写
// 顺序，收敛成一份声明式清单。
//
// 为什么不再靠 CSS 打补丁：同一条横条上，左段揉着 #search-refinements（分类键 + 运行时
// 生成的筛选 dock）、环、数字，右段揉着 ⋯、图站条、每批条数与视图键；这些容器的父子关系
// 又各自被 CSS 依赖（例如 `#search-refinements .fd-dock` 负责脱掉 dock 外壳）。
// 只要容器不动、只按声明把兄弟节点排好，旧样式全部继续生效，事件监听也跟着节点走
// （appendChild 是移动节点，不是复制，绑定不会丢）。
//
// 本模块做三件事：
//   1. 给三段容器打上 .tk-bar__left / __mid / __right；
//   2. 按 LEFT/MID/RIGHT 三个数组把段内顶层节点排成声明顺序；
//   3. 挂上「显示内容」菜单（卡片类型：全部 / 合集 / 资产 / 回收站）—— 旧的三颗图标键
//      留在 ⋯ 浮层里当状态机，本模块只点它们，不复制它们的逻辑。
// 以后要加一颗键，改数组；不要再往 index.html 里按眼睛位置插。
import {icon} from './icon-set.js';

const LEFT = [
  '#board-crumb',        // 进合集后的返回 + 合集名
  '#search-refinements', // 分类键 + 筛选 dock（dock 由 filter-dock.js 运行时插入）
  '#unified-kind-wrap',  // 类型下拉（部分路由才出现）
  '#local-facets',       // 本地类型 / 文件状态 / 资产范围三个下拉
  '.fd-sort',            // 排序（从右段搬过来，落在更新环左边）
  '#local-rescan',       // 更新环
  '#local-file-status',  // 环右边的数量（视觉上紧跟环，DOM 里由本模块从按钮内搬出来）
  '#result-count',       // 搜索结果统计
];
const MID = ['#content-kind-tabs'];
// ⋯ 永远收在最右：它是「装不下的键」的出口，天然该是最后一颗。
const RIGHT = ['#picture-site-toolbar', '#discovery-controls', '.tk-pinned', '.tk-feature-wrap', '#tb-more'];

const SEGMENTS = [
  ['left', '.heading-left', LEFT],
  ['mid', null, MID],
  ['right', '#heading-right', RIGHT],
];

// 卡片类型：和 library-visibility.js 的 modes 一一对应，回收站单独一项。
const CARD_MODES = [
  ['all', '全部', 'shapes'],
  ['boards', '合集', 'layers'],
  ['assets', '资产', 'image'],
  ['trash', '回收站', 'trash'],
];

/** 把一个容器里的顶层节点按 order 排好；不在名单里的节点原地不动、统一收到末尾。 */
function sortChildren(host, order) {
  if (!host || !order.length) return;
  const nodes = [...host.children];
  const keyed = [];
  const rest = [];
  for (const node of nodes) {
    let rank = -1;
    for (let index = 0; index < order.length; index += 1) {
      if (node.matches?.(order[index])) { rank = index; break; }
    }
    if (rank >= 0) keyed.push([rank, node]);
    else rest.push(node);
  }
  if (!keyed.length) return;
  keyed.sort((a, b) => a[0] - b[0]);
  const wanted = [...keyed.map(([, node]) => node), ...rest];
  // 只在顺序真的不同才动 DOM：移动会触发 mutation，无脑重排会自我循环。
  if (wanted.every((node, index) => host.children[index] === node)) return;
  for (const node of wanted) host.append(node);
}

/**
 * 「显示内容」菜单：右段一颗带字键，点开是卡片类型菜单。
 * 真正的状态在 ⋯ 浮层里那组旧图标键上（library-visibility.js 生成），
 * 这里只负责转述点击、显示当前项 —— 逻辑不复制，就不会出现两套状态打架。
 */
function mountFeatureMenu(bar, doc) {
  if (bar.querySelector('.tk-feature-wrap')) return;
  const legacy = bar.querySelector('#local-toolbar .library-card-modes');
  const right = bar.querySelector('.tk-bar__right');
  const view = right?.querySelector('.display-tools');
  if (!legacy || !right || !view) return;

  const wrap = doc.createElement('div');
  wrap.className = 'tk-feature-wrap';
  wrap.innerHTML = `
    <button type="button" class="tk-feature" aria-haspopup="menu" aria-expanded="false" title="显示内容">
      <span class="tk-feature-text"></span>${icon('chevron-up')}
    </button>
    <div class="tk-menu" role="menu" hidden></div>`;
  view.before(wrap);

  const button = wrap.querySelector('.tk-feature');
  const text = wrap.querySelector('.tk-feature-text');
  const menu = wrap.querySelector('.tk-menu');

  menu.innerHTML = CARD_MODES.map(([key, label, glyph]) => `
    <button type="button" class="tk-menu-item" role="menuitemradio" data-key="${key}">
      <i class="tk-menu-icon">${icon(glyph)}</i><span class="tk-menu-label">${label}</span>
      <span class="tk-menu-check">${icon('check')}</span>
    </button>`).join('');

  const legacyButton = (key) => (key === 'trash'
    ? legacy.querySelector('.trash-mode')
    : legacy.querySelector(`button[data-library-cards="${key}"]`));

  function current() {
    if (legacy.querySelector('.trash-mode.active')) return 'trash';
    const active = legacy.querySelector('button[data-library-cards].active');
    return active?.dataset.libraryCards || 'all';
  }

  function paint() {
    const found = CARD_MODES.find(([key]) => key === current()) || CARD_MODES[0];
    text.innerHTML = `${icon(found[2])}<b>${found[1]}</b>`;
    button.setAttribute('aria-label', `显示内容：${found[1]}`);
    for (const item of menu.querySelectorAll('.tk-menu-item')) {
      const on = item.dataset.key === found[0];
      item.setAttribute('aria-checked', String(on));
      item.classList.toggle('is-current', on);
    }
  }

  function close() {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    wrap.classList.remove('is-open');
  }

  function open() {
    if (!menu.hidden) return;
    paint();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    wrap.classList.add('is-open');
  }

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.hidden) open(); else close();
  });
  menu.addEventListener('click', (event) => {
    const item = event.target.closest?.('.tk-menu-item');
    if (!item) return;
    close();
    legacyButton(item.dataset.key)?.click();
    // 旧键自己会改 class 并回调，等它跑完再刷新一次标签。
    setTimeout(paint, 0);
  });
  // 旧键被别处改变状态（例如直接点 ⋯ 浮层里那一组）时也要跟着变。
  legacy.addEventListener('click', () => setTimeout(paint, 0));
  doc.addEventListener('pointerdown', (event) => {
    if (!wrap.contains(event.target)) close();
  });
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  paint();
}

/**
 * ⋯ 菜单的「点行执行 / 点图钉固定」。
 *
 * 做法不是重画一套菜单，而是给 #local-toolbar 里每一行包一层 .tk-row，行右端挂一颗图钉：
 *   · 点行本体 —— 还是原来那颗按钮，行为一个字没改；
 *   · 点图钉 —— 把整行（含按钮）搬进右段的 .tk-pinned，取消就搬回原位。
 * 因为搬的是真节点，按钮上的事件监听、aria、隐藏状态全都跟着走，
 * 不需要为「同一个动作在两处」写两套接线。
 */
const PIN_ITEMS = [
  ['import', '#local-import'],
  ['boards', '#bd-quick'],
  ['tags', '#tag-quick'],
  ['reset', '#reset-local-filters'],
];
const PIN_KEY = 'av.toolbar.pins';
// 哪几个容器已经挂过图钉监听了 —— apply() 会重复跑，监听不能跟着重复挂。
const PIN_BOUND = new WeakSet();
const ROW_BOUND = new WeakSet();

const safeStorage = () => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
};

function readPins(storage) {
  try {
    const raw = storage?.getItem(PIN_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((key) => PIN_ITEMS.some(([id]) => id === key)) : [];
  } catch { return []; }
}

function writePins(storage, list) {
  try { storage?.setItem(PIN_KEY, JSON.stringify(list)); } catch { /* 无痕模式就只当次有效 */ }
}

function mountPins(bar, doc, storage) {
  const toolbar = bar.querySelector('#local-toolbar');
  const right = bar.querySelector('.tk-bar__right');
  if (!toolbar || !right) return;

  let tray = right.querySelector('.tk-pinned');
  if (!tray) {
    tray = doc.createElement('div');
    tray.className = 'tk-pinned';
    tray.setAttribute('role', 'group');
    tray.setAttribute('aria-label', '已固定的操作');
    right.append(tray);
  }

  // 每行只包一次；包完把原位置记在 dataset 上，取消固定时按原顺序放回去。
  const rows = new Map();
  for (const [key, selector] of PIN_ITEMS) {
    const node = toolbar.querySelector(selector);
    if (!node) continue;
    let row = node.closest('.tk-row');
    if (!row || !row.dataset.tkPin) {
      row = doc.createElement('div');
      row.className = 'tk-row';
      row.dataset.tkPin = key;
      node.before(row);
      row.append(node);
      const pin = doc.createElement('button');
      pin.type = 'button';
      pin.className = 'tk-pin';
      pin.dataset.tkPinFor = key;
      pin.innerHTML = icon('pin');
      row.append(pin);
    }
    rows.set(key, row);
    // 行里的按钮自己隐藏时（没有筛选时的「清除筛选」），整行连图钉一起收起来。
    // 这里用 JS 同步而不是 CSS 的 :has()：老 WebView 不认 :has，会漏出一颗孤零零的图钉。
    const trigger = node.matches('button') ? node : node.querySelector('button');
    if (trigger && !trigger.dataset.tkRowWatch) {
      trigger.dataset.tkRowWatch = '1';
      // 这些按钮有的用 hidden 属性、有的用样式层 display:none（「清除筛选」就是后者），
      // 所以按「按钮自己算出来的 display」判断，而不是只读 hidden。
      // 读 computed display 不会被祖先 display:none 影响，不会藏着藏着就再也出不来了。
      const sync = () => {
        const off = getComputedStyle(trigger).display === 'none';
        row.hidden = off;
        // 图钉是绝对定位的，父行高度归零它也照样画在菜单底部，得单独收。
        const pin = row.querySelector('.tk-pin');
        if (pin) pin.hidden = off;
      };
      sync();
      new MutationObserver(sync).observe(trigger, {attributes: true});
      // 缓存里的状态类（data-loading-status 等）也可能让它整行不可见，尺寸一变就重算一次。
      if (typeof ResizeObserver === 'function') new ResizeObserver(sync).observe(trigger);
    }
  }

  const pins = readPins(storage);

  function place(key, pinned) {
    const row = rows.get(key);
    if (!row) return;
    row.classList.toggle('is-pinned', pinned);
    const pin = row.querySelector('.tk-pin');
    if (pin) {
      pin.setAttribute('aria-pressed', String(pinned));
      pin.title = pinned ? '取消固定，收回 ⋯ 菜单' : '固定到命令条上，随时能点';
      pin.setAttribute('aria-label', pinned ? '取消固定' : '固定到命令条');
    }
    if (pinned) {
      tray.append(row);
    } else if (row.parentElement === tray) {
      // 放回 ⋯ 菜单：按 PIN_ITEMS 的声明顺序插到下一个还在菜单里的行前面。
      const index = PIN_ITEMS.findIndex(([id]) => id === key);
      let anchor = null;
      for (let next = index + 1; next < PIN_ITEMS.length; next += 1) {
        const candidate = rows.get(PIN_ITEMS[next][0]);
        if (candidate && candidate.parentElement === toolbar) { anchor = candidate; break; }
      }
      if (anchor) toolbar.insertBefore(row, anchor);
      else toolbar.append(row);
    }
  }

  for (const [key] of PIN_ITEMS) place(key, pins.includes(key));

  function toggle(pin) {
    const key = pin.dataset.tkPinFor;
    const row = rows.get(key);
    if (!row) return;
    const next = !row.classList.contains('is-pinned');
    place(key, next);
    const list = readPins(storage).filter((id) => id !== key);
    if (next) list.push(key);
    writePins(storage, list);
  }

  // 图钉可能在命令条上，也可能还在 ⋯ 菜单里，所以两处都听一次；
  // 捕获阶段先手拦下，别让「固定」被当成「执行这一行」。
  // 监听只能挂一次：apply() 会因为 mutation 反复执行，重复挂等于一次点击跑 N 遍，
  // 固定 / 取消互相抵消，看起来就是「点了没反应」。
  const onPin = (event) => {
    const pin = event.target.closest?.('.tk-pin');
    if (!pin) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggle(pin);
  };
  for (const host of [tray, toolbar]) {
    if (PIN_BOUND.has(host)) continue;
    host.addEventListener('click', onPin, true);
    PIN_BOUND.add(host);
  }

  // 「点行执行」之后把 ⋯ 收起来：原来动作跑完菜单还挂在屏幕上，挡着刚变的结果。
  // 带 aria-haspopup 的那两颗（合集 / 标签）自己会展开二级菜单，这时不能收。
  if (!PIN_BOUND.has(toolbar)) { /* 已在上面登记，这里只是保持语义清晰 */ }
  if (!ROW_BOUND.has(toolbar)) {
    toolbar.addEventListener('click', (event) => {
      const pin = event.target.closest?.('.tk-pin');
      if (pin) return;
      const row = event.target.closest?.('.tk-row');
      if (!row) return;
      const trigger = event.target.closest?.('button');
      if (trigger?.getAttribute('aria-haspopup')) return;
      closeMore(bar);
    });
    ROW_BOUND.add(toolbar);
  }
}

/** 收起 ⋯ 浮层：只改它自己的开关状态，动作本身已经由原来的按钮跑完了。 */
function closeMore(bar) {
  const pop = bar.querySelector('#tb-more-pop');
  const button = bar.querySelector('#tb-more-btn');
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  button?.setAttribute('aria-expanded', 'false');
}

/** 环旁边的状态文本：只有「扫描中」这类过程信息才显示，纯数字时收起。
 *  这样横条读起来是「◯ 61」，而不是「992 61」两个数并排。 */
function syncQuietStatus(bar) {
  const el = bar.querySelector('#local-file-status');
  if (!el) return;
  const text = (el.textContent || '').trim();
  el.classList.toggle('tk-quiet', text === '' || /^[\d,]+$/.test(text));
}

export function createToolbarBar({doc = document} = {}) {
  const bar = doc.querySelector('#result-toolbar');
  if (!bar) return {apply() {}, stop() {}};

  let applying = false;
  let timer = 0;

  function apply() {
    if (applying) return;
    applying = true;
    try {
      bar.classList.add('tk-bar');
      // 环里的数量：DOM 上它在按钮内部（原来是右上角小徽标），视觉上要排在环的右边，
      // 所以搬到按钮后面当同级兄弟；搬一次就不动了。
      const ring = bar.querySelector('#local-rescan');
      const status = bar.querySelector('#local-file-status');
      if (ring && status && status.parentElement === ring) ring.after(status);

      // 排序原来是 filter-dock 挂到右段的；统一口径是「排序紧跟更新环」，跨容器搬过来一次。
      const leftHost = bar.querySelector('.heading-left');
      const sortWrap = bar.querySelector('.fd-sort');
      if (leftHost && sortWrap && sortWrap.parentElement !== leftHost) leftHost.append(sortWrap);

      for (const [name, holderSelector, order] of SEGMENTS) {
        const host = holderSelector ? bar.querySelector(holderSelector) : doc.querySelector(MID[0]);
        if (!host) continue;
        host.classList.add(`tk-bar__${name}`);
        sortChildren(host, order);
      }

      // 横条上只留一个数字：环旁那格在「扫描中 / 同步中」之外一律让位给 #result-count。
      syncQuietStatus(bar);
      mountFeatureMenu(bar, doc);
      mountPins(bar, doc, safeStorage());
    } finally {
      applying = false;
    }
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      apply();
    }, 120);
  }

  apply();
  // 横条内部有一半节点是运行时插进来的（筛选 dock、图站条、⋯ 菜单内容），
  // 观察浅层 childList 就够：深层变化由 schedule 的防抖兜住，不会互相打架。
  const observer = new MutationObserver((records) => {
    if (applying) return;
    if (records.some((record) => record.type === 'childList')) schedule();
  });
  observer.observe(bar, {childList: true, subtree: true, characterData: true});

  return {
    apply,
    stop() {
      observer.disconnect();
      if (timer) clearTimeout(timer);
      timer = 0;
    },
  };
}
