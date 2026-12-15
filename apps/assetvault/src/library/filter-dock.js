// 常驻筛选图标条（Serpent 式维度入口）：图标 → 浮层面板 → 激活筛选 chips。
//
// 只做「壳 + 状态编排」：维度清单在 filter-dimensions.js、面板在 filter-panels*.js、
// 筛选状态与持久化在 filter-state.js、真正的检索/分页在 advanced-query.js。
// 壳通过 controls 暴露的缝把 store 快照塞进 extraFilters / queryOptions，不反向 import 实现。
import {icon} from './icon-set.js';
import {
  FILTER_DIMENSIONS, SORT_DIMENSION,
  SORT_CHIPS, dimensionActive, readDockState, writeDockState,
} from './filter-dimensions.js';
import {createFilterPanelDrawer} from './filter-panel-drawer.js';
import {createFilterState, activeFilterChips, hasActiveFilters} from './filter-state.js';
import {loadTagRecency, saveTagRecency, withTagUsed, TAG_RECENCY_KEY} from './filter-recency.js';
import {PANEL_TIPS, SORT_VISUALS,
  FILTER_SKINS, readSkin, writeSkin} from './filter-visuals.js';


const safeStorage = () => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
};

/* 工具栏的筛选抽屉不再挂「标签」维度（2026-11-18 反馈「这个图标没用了」）。
   只改工具栏这一处：智能画板的规则编辑器仍用完整维度表，标签筛选那条能力没丢。 */
const DOCK_DIMENSIONS = FILTER_DIMENSIONS.filter(dim => dim.id !== 'tags');

/* 排序菜单每行的图标。排序值是数据，用什么图标是表现层的决定，所以映射留在这里。 */
const SORT_GLYPHS = {
  recent: 'clock', oldest: 'history', name: 'type', rating: 'star', popular: 'heart',
  position: 'list', collection: 'layers', random: 'shuffle', color: 'palette',
  resolution: 'layout', size: 'file',
};

/* 每个排序项的自然方向。点菜单项时先把方向摆正，之后方向键只在此基础上翻转。 */
const SORT_DEFAULT_ORDER = {
  recent: 'desc', oldest: 'asc', name: 'asc', rating: 'desc', popular: 'desc',
  position: 'asc', collection: 'asc', random: 'desc', color: 'asc',
  resolution: 'desc', size: 'desc',
};

export function createFilterDock({
  $, state, controls, esc = value => String(value), toast = () => {},
  storage = safeStorage(), probe = null, packages = null,
} = {}) {
  const toolbar = $('#search-refinements');
  const actions = $('#heading-right');
  const resultChips = $('#local-active-filters');
  if (!toolbar || !actions || !controls) return {refresh() {}, close() {}, open() {}, store: null};

  const dock = document.createElement('div');
  dock.id = 'filter-dock';
  dock.className = 'fd-dock';
  dock.dataset.skin = readSkin(storage);
  dock.setAttribute('role', 'group');
  dock.setAttribute('aria-label', '筛选维度');
  dock.innerHTML = `
    <button type="button" class="icon-button fd-expand" id="fd-expand" aria-expanded="false"
      aria-controls="fd-pop" aria-label="筛选" title="筛选：颜色 / 形状与类型 / 评分等">
      ${icon('filter-lines')}<b class="fd-expand-count" hidden></b></button>
    <div class="fd-sort" data-id="${esc(SORT_DIMENSION.id)}">
      <button type="button" class="fd-sort-trigger" aria-haspopup="listbox" aria-expanded="false"
        title="${esc(PANEL_TIPS.sort)}" aria-label="排序">
        ${icon(SORT_DIMENSION.icon)}<span class="fd-sort-label"></span></button>
      <div class="fd-sort-menu" role="listbox" hidden></div>
    </div>
    <div class="fd-pop" id="fd-pop" hidden></div>`;
  // 筛选键留在左段第一颗（和发现页同一个位置），只把图标换成更收敛的三横线；
  // 排序去右段。上一版把筛选搬到右段，等于让两页的左段不再对齐 —— 撤回。
  toolbar.append(dock);

  const pop = dock.querySelector('#fd-pop');
  const sortLabelNode = dock.querySelector('.fd-sort-label');
  const sortWrap = dock.querySelector('.fd-sort');
  const sortTrigger = dock.querySelector('.fd-sort-trigger');
  const sortMenu = dock.querySelector('.fd-sort-menu');
  // 排序从 dock 里搬出来：dock 只留「筛选键 + 激活 chip」这一簇，
  // 排序与右侧的画板 / 视图调节自成另一簇：插在视图键之前，右段就是「排序 · 条数 · 视图」。
  sortWrap.remove();
  dock.querySelectorAll('.fd-sep').forEach(sep => sep.remove());
  actions.insertBefore(sortWrap, actions.querySelector('.display-tools'));
  let sortMenuOpen = false;
  let openId = '', drawer = null;

  const expandBtn = dock.querySelector('#fd-expand');
  const expandBadge = dock.querySelector('.fd-expand-count');
  let openRoute;
  function setDrawerOpen(open) {
    expandBtn.setAttribute('aria-expanded', String(Boolean(open)));
  }

  /** 排序下拉菜单：从 SORT_CHIPS 取全集，按 primary / secondary 分组，当前项打勾。
   *  底部一行「升序 / 降序」切换保留排序方向能力，但不占用主图标条空间。
   *  2026-11-18：两组各加小标题、底部方向独立成组，排版规整；文字统一左对齐。 */
  function buildSortMenu() {
    // 勾选态跟 store 走，理由同上：<select> 的 value 会被值域吞掉。
    const current = store.get().sort || controls.sort.value;
    const groups = {};
    for (const item of SORT_CHIPS) (groups[item.group] ||= []).push(item);
    // 2026-12-10：菜单统一口径——每行都有图标（图标在左、文字居中、当前项打勾靠右）。
    // 图标映射写在渲染层，SORT_CHIPS 继续只描述数据，别让数据表背表现层的选择。
    const column = key => (groups[key] || []).map(item =>
      `<button type="button" class="fd-sort-item" role="option" data-value="${esc(item.value)}"
        aria-selected="${String(current === item.value)}" title="${esc(item.label)}">
        <i class="fd-sort-icon">${icon(SORT_GLYPHS[item.value] || 'sort')}</i>
        <span class="fd-sort-item-label">${esc(SORT_VISUALS[item.value]?.label || item.label)}</span>
        <span class="fd-sort-check">${current === item.value ? icon('check') : ''}</span></button>`).join('');
    const sep = '<span class="fd-sort-sep" role="separator" aria-hidden="true"></span>';
    const groupTitle = text => `<span class="fd-menu-group" role="presentation">${esc(text)}</span>`;
    const dir = store.get().sortOrder === 'desc' ? '降序' : '升序';
    sortMenu.innerHTML = groupTitle('常用排序') + column('primary') + sep
      + groupTitle('更多方式') + column('secondary') + sep
      + groupTitle('排序方向')
      + `<button type="button" class="fd-sort-dir" data-dir="toggle" title="切换升 / 降序">
          ${icon('chevron-up')}<span>${esc(dir)}</span></button>`;
  }

  function setSortMenu(force) {
    const next = force === undefined ? !sortMenuOpen : force;
    if (next === sortMenuOpen) return;
    sortMenuOpen = next;
    sortTrigger.setAttribute('aria-expanded', String(next));
    sortMenu.hidden = !next;
    if (next) { close(); buildSortMenu(); }
  }
  let recent = loadTagRecency(storage, TAG_RECENCY_KEY);
  const recency = {
    list: () => [...recent],
    used: name => { recent = withTagUsed(recent, name); saveTagRecency(storage, recent, TAG_RECENCY_KEY); },
  };

  const snapshot = () => ({
    ...store.get(),
    q: controls.q.value, rating: controls.rating.value, favorite: controls.favorite.checked,
    formats: controls.formatFilter.tokens(), sort: controls.sort.value,
    activeCollection: controls.getActiveCollection?.() || '',
    // 旧工具栏三个下拉：整合后视觉隐藏，只作状态载体；这里集中读一次，图标与 chip 都从这走。
    ...localSnapshot(),
  });

  /** 旧下拉的当前值（类型 / 文件状态 / 范围）。缺元素时给空值，别让工具栏初始化失败。 */
  function localSnapshot() {
    const read = id => document.querySelector(id);
    return {
      localKind: read('#local-kind')?.value || '',
      localStatus: read('#local-status')?.value || '',
      localScope: read('#local-feature')?.value || 'all',
    };
  }

  /** 写旧下拉并派发 change：app.js 里那套本地过滤逻辑保持原样，只是入口换成图标。 */
  function setLocal(selector, value) {
    const select = document.querySelector(selector);
    if (!select) return;
    const next = value === undefined ? '' : value;
    if (select.value === next) return;
    select.value = next;
    select.dispatchEvent(new Event('change', {bubbles: true}));
  }

  /** 标签与当前类型叠加筛选，不改变顶部已选类型。 */
  const tagsActive = () => {
    const data = store.get();
    return data.tags.length > 0 || data.excludeTags.length > 0;
  };

  /** store 变化 → 同步到高级检索的通用扩展缝 + 排序下拉，再触发一次查询。 */
  function sync() {
    const data = store.get();
    // 类型 chip 的真值仍是旧 #local-kind（单选，前端过滤），但它同时要进查询 payload：
    // 否则服务端规则（智能画板）看不到「类型」这个维度，存下来的规则会少一条。
    const extras = store.toFilters();
    const legacyKind = localSnapshot().localKind;
    if (legacyKind) extras.kinds = [...new Set([...(extras.kinds || []), legacyKind])];
    controls.setExtraFilters?.(extras);
    controls.setQueryOptions?.(store.toQueryOptions());
    // 目录只对磁盘上扫出来的本地资产有意义（在线平台没有这层），不进查询 payload，
    // 直接摊到共享 state 上给 app.js 的 extraCards() 读。
    if (state) state.folders = data.folders.slice(0, 100);
    // 工具栏那个全局 #sort 是真正被 app.js 读的下拉（state.sort）：值域已按 11 个排序项补齐，
    // 但程序改 value 不触发 change，state.sort 会一直停在旧值（2026-12-10「选哪个都显示最近」）。
    // 所以这里先在 dataset 上落下方向 / 随机种子，再手动派发一次 change。
    const global = document.querySelector('#sort');
    if (global) {
      const stamp = `${data.sort}|${data.sortOrder || 'asc'}|${data.seed || ''}`;
      if (global.dataset.sortStamp !== stamp) {
        global.dataset.sortStamp = stamp;
        if ([...global.options].some(option => option.value === data.sort)) global.value = data.sort;
        global.dataset.order = data.sortOrder === 'asc' ? 'asc' : 'desc';
        global.dataset.seed = data.seed || '';
        global.dispatchEvent(new Event('change', {bubbles: true}));
      }
    }
    refresh();
  }

  const store = createFilterState({storage, onChange: () => { sync(); controls.scheduleApply(); }});

  function refresh() {
    const snap = snapshot();
    // 标签只能认 store：controls.sort 是受 option 值域约束的 <select>，写不进新值时 value 会变空，
    // 旧写法读它必然退到「最近」，看起来就像「不管选哪个都是最近」。
    const sortValue = store.get().sort || controls.sort.value || 'recent';
    sortLabelNode.textContent = `${SORT_VISUALS[sortValue]?.label || SORT_VISUALS.recent.label}`;
    sortTrigger.classList.toggle('is-active', dimensionActive('sort', snap));
    sortTrigger.setAttribute('aria-label', `排序：${SORT_VISUALS[sortValue]?.label || SORT_VISUALS.recent.label}`);
    if (sortMenuOpen) buildSortMenu();
    // 已选条件只在抽屉里出现：命令条上不再摊一排小胶囊，避免筛完一屏标识。
    const chips = activeFilterChips(snap).filter(item => item.id !== 'sort');
    if (resultChips) {
      const visible = ['library', 'favorites'].includes(state.route);
      dock.hidden = sortWrap.hidden = !visible;
      if (openId && openRoute !== state.route) close();
      if (!visible) setSortMenu(false);
      resultChips.hidden = !visible || !chips.length;
      const html = chips.map(item => `<button type="button" class="fd-active-chip" data-field="${esc(item.field)}">${esc(`${item.label}：${item.detail}`)} ×</button>`).join('');
      if (resultChips.innerHTML !== html) resultChips.innerHTML = html;
    }
    drawer?.refresh(snap);
    const activeDims = FILTER_DIMENSIONS.filter(dim => dimensionActive(dim.id, snap)).length;
    expandBadge.hidden = !activeDims;
    expandBadge.textContent = String(activeDims);
    expandBtn.classList.toggle('is-active', activeDims > 0);
  }

  /** chip 单独清除：store 字段与几份仍留在 DOM 控件里的旧状态一起复位。 */
  function clearDimension(id) {
    store.clearDimension(id, {silent: true});
    switch (id) {
      case 'rating': controls.rating.value = ''; break;
      case 'favorite': controls.favorite.checked = false; setLocal('#local-feature', 'all'); break;
      case 'format': controls.formatFilter.clear(false); controls.onFormatChange?.(); setLocal('#local-status', ''); break;
      case 'kinds': setLocal('#local-kind', ''); break;
      case 'more': controls.q.value = ''; controls.clearCollection?.(); break;
      case 'sort': controls.sort.value = 'recent'; break;
      default: break;
    }
    sync();
    controls.scheduleApply();
  }

  function close() {
    if (!openId) return;
    openId = '';
    drawer = null;
    setDrawerOpen(false);
    // 浮层销毁后别让 advanced-query 的同步链还握着已脱离文档的旧格式面板。
    controls.setDockFormatUI?.(null);
    pop.hidden = true;
    if (pop.contains(document.activeElement) && !dock.hidden) expandBtn.focus();
    pop.innerHTML = '';
    refresh();
  }

  const ctx = {
    controls, state, esc, toast, store, storage, probe, recency,
    // 旧下拉的读写缝：面板只调这些，不直接摸 DOM id，换控件形态不用改面板。
    localKind: () => localSnapshot().localKind,
    tagsActive: () => tagsActive(),
    localStatus: () => localSnapshot().localStatus,
    localScope: () => localSnapshot().localScope,
    setLocalKind: value => {
      const current = localSnapshot().localKind;
      setLocal('#local-kind', current === value ? '' : value);
      refresh();
    },
    setLocalStatus: value => {
      const select = document.querySelector('#local-status');
      if (select?.disabled) { toast?.('下载服务未连接，文件状态暂不可用'); return; }
      const current = localSnapshot().localStatus;
      setLocal('#local-status', current === value ? '' : value);
      refresh();
    },
    setLocalScope: value => {
      setLocal('#local-feature', value || 'all');
      refresh();
    },
    scanProbe: async () => {
      if (!probe) return toast?.('封面探测未启用，请刷新页面后重试');
      await probe.scanAll();
      controls.scheduleApply();
      refresh();
    },
    stopProbe: () => probe?.stop(),
    // 目录维度的候选来自扫描结果（含零散文件），面板只做聚合，不认识业务。
    packages: () => (typeof packages === 'function' ? packages() : []),
    onFormatChange: () => controls.onFormatChange?.(),
    onSortChange: () => refresh(),
    // 智能画板：面板只管发一条“要新建了”的事件，规则对话框归画板模块，避免两处各写一套。
    onSmartBoardNew: () => { close(); window.dispatchEvent(new CustomEvent('assetvault:smart-board-new')); },
    onCollectionPick: () => close(),
  };


  /** 一键清全部：图标条的 store 与旧工具栏那套（类型 / 文件状态 / 范围 / 搜索词）一起复位。 */
  function clearEverything() {
    controls.clear?.();
    document.querySelector('#reset-local-filters')?.click();
    refresh();
  }

  function open() {
    if (openId || !['library', 'favorites'].includes(state.route)) return;
    openId = 'filters';
    openRoute = state.route;
    setDrawerOpen(true);
    pop.hidden = false;
    drawer = createFilterPanelDrawer({
      host: pop,
      ctx,
      dimensions: DOCK_DIMENSIONS,
      chipFilter: chip => chip.id !== 'sort',
    });
    const remembered = readDockState(storage).openId;
    drawer.open(DOCK_DIMENSIONS.some(dim => dim.id === remembered) ? remembered : 'color');
    refresh();
    pop.querySelector('.fd-pop-close')?.focus({preventScroll:true});
  }

  resultChips?.addEventListener('click', event => {
    const button = event.target.closest('[data-field]');
    if (!button) return;
    const index = [...resultChips.children].indexOf(button);
    const field = button.dataset.field;
    switch (field) {
      case 'q': controls.q.value = ''; break;
      case 'activeCollection': controls.clearCollection?.(); break;
      case 'formats': controls.formatFilter.clear(false); controls.onFormatChange?.(); break;
      case 'localKind': setLocal('#local-kind', ''); break;
      case 'localStatus': setLocal('#local-status', ''); break;
      case 'localScope': setLocal('#local-feature', 'all'); break;
      case 'favoriteMode': store.set({favoriteMode: 'any'}, {silent: true}); break;
      default: store.set({[field]: [], ...({colors: {excludeColors: false}, ranges: {excludeRanges: false}, ratings: {excludeRating: false}}[field])}, {silent: true});
    }
    sync();
    controls.scheduleApply();
    (resultChips.children[index] || resultChips.lastElementChild || expandBtn).focus();
  });

  dock.addEventListener('click', event => {
    if (event.target.closest?.('.fd-pop-close')) return close();
    const rail = event.target.closest?.('.fd-rail-btn');
    if (rail) {
      drawer?.open(rail.dataset.id);
      writeDockState(storage, rail.dataset.id);
      refresh();
      return;
    }
    const reset = event.target.closest?.('.fd-pop-reset');
    if (reset) return clearDimension(reset.dataset.dim || drawer?.id);
    const chip = event.target.closest?.('.fd-active-chip');
    if (chip) return clearDimension(chip.dataset.dim);
    if (event.target.closest?.('.fd-clear-all')) return clearEverything();
    if (event.target.closest?.('.fd-expand')) { setSortMenu(false); return openId ? close() : open(); }
  });
  // 排序块上面被搬到了 dock 外面（命令条顶层），点击不会再冒泡到 dock —— 必须自己挂一份，
  // 否则触发键按下去毫无反应（2026-11-12 反馈「排序点不了了」）。
  sortWrap.addEventListener('click', event => {
    if (event.target.closest?.('.fd-sort-trigger')) return setSortMenu();
    const dirBtn = event.target.closest?.('.fd-sort-dir');
    if (dirBtn) { store.set({sortOrder: store.get().sortOrder === 'desc' ? 'asc' : 'desc'}); return; }
    const sortItem = event.target.closest?.('.fd-sort-item');
    if (sortItem) {
      // 换排序项时先把方向摆回该项的自然方向，否则「名称」会继承上一项的降序变成 Z→A。
      store.set({sort: sortItem.dataset.value,
        sortOrder: SORT_DEFAULT_ORDER[sortItem.dataset.value] || 'desc',
        ...(sortItem.dataset.value === 'random' ? {seed: String(Date.now())} : {})});
      setSortMenu(false);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (openId && !dock.contains(event.target)) close();
    if (sortMenuOpen && !sortWrap.contains(event.target)) setSortMenu(false);
  });
  document.addEventListener('keydown', event => {
    // dialog 自己处理 ESC（关闭模态框），这里只收浮层，别抢。
    if (event.key === 'Escape') {
      if (sortMenuOpen) { setSortMenu(false); return; }
      if (openId && !controls.dialog?.open) close();
    }
  });
  // 旧下拉被别处改动（侧栏筛选树、路由切收藏、清除筛选）时，图标与 chip 要跟着变。
  for (const selector of ['#local-kind', '#local-status', '#local-feature', '#sort']) {
    document.querySelector(selector)?.addEventListener('change', () => {
      refresh();
      // 类型现在也进查询 payload（智能画板要能把它存成规则），改完得补一次查询。
      if (selector === '#local-kind') { sync(); controls.scheduleApply?.(); }
    });
  }

  // 卡片封面是同源代理图：加载完成就顺手采一次主色 / 尺寸，零额外请求、零新依赖。
  // 只写缓存不重绘，所以不会和 renderGrid 形成循环；写盘由 asset-probe.js 节流合并。
  if (probe) {
    const byUid = () => new Map((state.models || []).map(model => [model.uid, model]));
    document.addEventListener('load', event => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement) || !img.matches?.('.thumbnail')) return;
      const card = img.closest?.('.model-card[data-uid]');
      const model = card && byUid().get(card.dataset.uid);
      if (model && !probe.has(model.uid)) probe.probeOne(model, img).catch(() => {});
    }, true);
    window.addEventListener('assetvault:probe-progress', refresh);
  }

  sync();
  controls.registerClearHook?.(() => { store.clear({silent: true}); refresh(); });
  controls.setOnFormatSync?.(refresh);

  if (hasActiveFilters(store.get(), {q: controls.q.value, rating: controls.rating.value,
    favorite: controls.favorite.checked, formats: controls.formatFilter.tokens(),
    activeCollection: controls.getActiveCollection?.() || '', ...localSnapshot()})) controls.scheduleApply();

  const setSkin = skin => {
    if (!FILTER_SKINS.includes(skin)) return dock.dataset.skin;
    dock.dataset.skin = skin;
    writeSkin(storage, skin);
    return skin;
  };
  return {refresh, close, open, store, setSkin, tagsActive, get skin() { return dock.dataset.skin; },
    get openId() { return openId; }};
}
