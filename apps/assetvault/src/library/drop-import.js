import {planImageAlbums} from './image-albums.js';
// 外部文件 / 文件夹拖入资产库。
//
// 入口挂在 document 的 capture 阶段：#search-panel 自己有个 drop 监听（以图搜图），
// 它会 stopPropagation，所以必须在它之前判断。单张图片拖到搜索栏仍放行给以图搜图，
// 其余（多文件、非图片、文件夹、拖到别处）一律走这里的导入面板；按住 Shift 可强制走导入。
//
// 入库后拿到 uid 列表，再按用户在面板里勾选的画板调 store.addItems —— 复用的就是
// 右键「加入画板」那套数据层，不另造一份画板状态。
import {icon} from './icon-set.js';
import {esc} from './html-esc.js';
import {searchBoards} from './board-store.js';
import {formatKind} from './format-registry.js';
import {ASSET_TYPES, classifyAsset} from './asset-classification.js';

// 单次收集的硬上限只用来挡「误拖整个磁盘」这种事故，不是产能边界：文件是挨个流式落盘的，
// 入库在服务端攒成一批一次提交（/drop-import/flush），所以几千个文件也只是慢一点。
const MAX_FILES = 20000;
// 超过这个数量先在面板里说清楚「要跑一阵子」，不拦、也不悄悄裁掉。
const BUSY_HINT = 2000;
const CONCURRENCY = 4;
// 拖整个文件夹时顺带进来的系统垃圾，直接跳过，不占名额也不报错。
const JUNK = /^(thumbs\.db|desktop\.ini|\.ds_store|\.localized)$/i;
const fmtBytes = value => {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
};
const safeName = name => String(name || 'file').replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/\\/g, '/').split('/').pop() || 'file';
const isFilesDrag = dt => Array.from(dt?.types || []).includes('Files');

/** 这一次拖拽是不是**站内自己发起**的。
 *
 *  卡片 / 预览大图从窗口里拖出去，再落回窗口时，drop 事件里的 dataTransfer 同样是 Files：
 *  桌面版是 drag-out.js 交给 OLE 的那批真文件，网页版是 Chromium 从 <img> / 卡片合成的文件。
 *  它和「从资源管理器拖进来」在事件层面长得一模一样，只看 types 分不出来 —— 所以由发起方
 *  在 <html> 上挂一个标记，走到这里就跳过：
 *    · drag-out-active —— 桌面版系统拖放进行中（drag-out.js 起拖时挂、结束摘）；
 *    · self-drag       —— 网页版 HTML5 拖拽（卡片 / 图站图片 / 预览大图的 dragstart 挂）。
 *  不区分的话，在发现页点开大图、按住拖一下画面（本意是平移看细节），松手就会弹出导入面板。 */
const isSelfDrag = doc => {
  const root = doc?.documentElement?.classList;
  return !!root?.contains('drag-out-active') || !!root?.contains('self-drag');
};

// 批量导入期间屏蔽「远端资产变更 → 全量刷新」：一次 100 个文件会连续广播，
// 每来一次就整库重绘的话面板会一直闪，导入结束我们自己刷一次就够了。
let importing = false;
export const isDropImporting = () => importing;

// 一长串文件名（upscaled_e4b3bc32-8da8-…jpeg）在面板里既读不出信息又挤成一坨，
// 批量导入时按「格式 + 个数 + 总大小」归并展示更清楚；文件名塞进 tooltip 备查。
export function formatGroups(list) {
  const groups = new Map();
  for (const item of list) {
    const base = String(item.rel || '').split('/').pop();
    const dot = base.lastIndexOf('.');
    const ext = item.formatCheck?.effective?.toUpperCase() || (dot > 0 ? base.slice(dot + 1).toUpperCase() : '其他');
    const kind = classifyAsset({filename: item.rel, formatCheck: item.formatCheck}).kind;
    const label = kind === 'unknown' && formatKind(`file.${ext.toLowerCase()}`) === 'font' ? '字体' : ASSET_TYPES[kind];
    const key = `${label}:${ext}`;
    let row = groups.get(key);
    if (!row) {
      row = {ext, kind: formatKind(`file.${ext.toLowerCase()}`), label, count: 0, bytes: 0, samples: []};
      groups.set(key, row);
    }
    row.count++;
    row.bytes += item.file.size || 0;
    if (row.samples.length < 5) row.samples.push(item.rel);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext));
}

/** 单张图片落在搜索面板 = 以图搜图，别抢它的事件。 */
function keepForImageSearch(event, dt) {
  if (event.shiftKey) return false;
  const target = event.target;
  if (!(target instanceof Element) || !target.closest('#search-panel')) return false;
  const items = Array.from(dt.items || []);
  return items.length === 1 && items[0].kind === 'file' && /^image\//.test(items[0].type || '');
}

// 关键：条目必须在 drop 事件同步阶段全部取出来。
// DataTransfer 只在事件派发期间有效，一进 await，items 就整体失效 —— 之前一次拖 100 个
// 文件只有第一个能读出来（后面的 webkitGetAsEntry() 全返回 null），文件夹同理。
function snapshot(dataTransfer) {
  const picked = [];
  for (const item of Array.from(dataTransfer.items || [])) {
    if (item.kind !== 'file') continue;
    let entry = null;
    try { entry = item.webkitGetAsEntry?.() || null; } catch { /* 合成事件 / 老内核 */ }
    if (entry) { picked.push(entry); continue; }
    let file = null;
    try { file = item.getAsFile?.() || null; } catch { /* 同上 */ }
    if (file) picked.push(file);
  }
  // 老浏览器没有 items/webkitGetAsEntry 时退回 files（文件夹会退化成第一个文件）。
  if (!picked.length) for (const file of Array.from(dataTransfer.files || [])) picked.push(file);
  return picked;
}

/** 递归展开文件夹，保留相对目录层级；单个文件读失败不拖累整批。 */
async function collect(dataTransfer, onProgress) {
  const picked = snapshot(dataTransfer);
  const out = [];
  let skipped = 0;
  let unreadable = 0;
  const push = (file, rel) => {
    if (out.length >= MAX_FILES) { skipped++; return; }
    out.push({file, rel});
    if (out.length % 25 === 0) onProgress?.(out.length);
  };
  const readable = name => !JUNK.test(name) && !name.startsWith('.');

  async function walk(entry, prefix) {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      push(file, prefix + safeName(entry.name));
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    const dirPrefix = prefix + safeName(entry.name) + '/';
    for (;;) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) {
        if (!readable(child.name)) continue;
        try { await walk(child, dirPrefix); } catch { unreadable++; }
      }
    }
  }

  for (const item of picked) {
    if (item?.isFile || item?.isDirectory) {
      try { await walk(item, ''); } catch { unreadable++; }
    } else if (item?.size >= 0 && item?.name) {
      if (readable(item.name)) push(item, safeName(item.name));
    }
  }
  onProgress?.(out.length);
  return {files: out, skipped, unreadable, truncated: skipped};
}

export function canvasDropPoint(doc, position) {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return null;
  const frame = doc.querySelector('.cv-artflow-frame');
  if (!frame || doc.body?.dataset.route !== 'canvas') return null;
  const rect = frame.getBoundingClientRect();
  if (position.x < rect.left || position.x >= rect.right || position.y < rect.top || position.y >= rect.bottom) return null;
  if (doc.elementFromPoint?.(position.x, position.y) !== frame) return null;
  return {x: position.x - rect.left, y: position.y - rect.top};
}

export function setupDropImport({toast, visitor, store, onImported, onCanvasImported, onMaterials, onModels, document: doc = globalThis.document} = {}) {
  if (visitor || !doc?.body || !store) return;
  const say = text => toast?.(text);

  // 拖入时的全屏提示：pointer-events:none，不抢画布 / 搜索栏的命中测试。
  const overlay = doc.createElement('div');
  overlay.className = 'av-drop-overlay';
  overlay.hidden = true;
  overlay.innerHTML = `<div class="av-drop-overlay-card">${icon('download')}<strong>松手导入到资产库</strong><span class="av-drop-overlay-hint">文件 / 文件夹都会入库，随后可选择加入合集</span></div>`;
  doc.body.appendChild(overlay);

  const dialog = doc.createElement('dialog');
  dialog.className = 'bd-dialog av-drop-dialog';
  dialog.setAttribute('aria-label', '导入到资产库');
  dialog.innerHTML = `
    <div class="bd-head"><span class="bd-head-ic">${icon('download')}</span>
      <strong>导入到资产库</strong><span class="bd-engine">按类型复制到资产库，保留原文件</span>
      <button type="button" class="icon-button" data-act="close" aria-label="关闭">${icon('close')}</button></div>
    <div class="av-drop-summary" role="status"></div>
    <div class="av-drop-files"></div>
    <div class="av-drop-bar" hidden><i></i></div>
    <label class="av-drop-board-toggle av-drop-album-toggle" hidden><input type="checkbox" class="av-drop-album"> 按原文件夹整理成图集 <span class="av-drop-album-name"></span>（每个图片文件夹一张卡，保留目录层级）</label>
    <label class="av-drop-board-toggle"><input type="checkbox" class="av-drop-use-board"> 同时加入合集</label>
    <div class="av-drop-boards" hidden>
      <div class="bd-picker-search"><label>${icon('search')}<input type="search" class="av-drop-search" placeholder="搜索合集" aria-label="搜索合集"></label>
        <button type="button" class="icon-button" data-act="new" title="新建合集" aria-label="新建合集">${icon('plus')}</button></div>
      <div class="bd-new" hidden><input type="text" class="av-drop-new-name" maxlength="60" placeholder="合集名称" aria-label="合集名称">
        <button type="button" class="primary" data-act="create">创建</button></div>
      <div class="bd-picker-list" role="listbox" aria-multiselectable="true"></div>
    </div>
    <div class="av-drop-status" role="status"></div>
    <div class="bd-foot"><span class="av-drop-note">不勾合集也会导入，只是不归类</span>
      <button type="button" class="secondary" data-act="close">取消</button>
      <button type="button" class="primary" data-act="apply">导入</button></div>`;
  doc.body.appendChild(dialog);

  const summary = dialog.querySelector('.av-drop-summary');
  const fileList = dialog.querySelector('.av-drop-files');
  const useBoard = dialog.querySelector('.av-drop-use-board');
  const albumToggle = dialog.querySelector('.av-drop-album-toggle');
  const albumBox = dialog.querySelector('.av-drop-album');
  const albumLabel = dialog.querySelector('.av-drop-album-name');
  const boardsBox = dialog.querySelector('.av-drop-boards');
  const boardList = dialog.querySelector('.bd-picker-list');
  const search = dialog.querySelector('.av-drop-search');
  const newBox = dialog.querySelector('.bd-new');
  const newName = dialog.querySelector('.av-drop-new-name');
  const status = dialog.querySelector('.av-drop-status');
  const bar = dialog.querySelector('.av-drop-bar');
  const barFill = bar.querySelector('i');
  const applyButton = dialog.querySelector('[data-act="apply"]');

  let pending = [];
  let recognized = [];
  let chosen = new Set();
  let busy = false;
  let collectingFiles = false;
  let albumPlan=new Map();
  let canvasPoint=null;

  function renderBoards() {
    const rows = searchBoards(store.flat(), search.value);
    boardList.innerHTML = rows.length ? rows.map(row => `<button type="button" class="bd-row${chosen.has(row.id) ? ' on' : ''}"
      data-id="${esc(row.id)}" role="option" aria-selected="${chosen.has(row.id)}" style="--indent:${row.depth}"
      title="${esc(row.path.join(' / '))}"><i class="bd-dot" style="--dot:${esc(row.color || '#c9f581')}"></i>
      <span class="bd-row-name">${esc(row.name)}</span><small>${row.assetCount}</small>
      <i class="bd-check">${chosen.has(row.id) ? icon('check') : ''}</i></button>`).join('')
      : `<div class="bd-empty">${icon('layers')}<span>还没有合集，点 + 新建一个</span></div>`;
  }

  async function open(list, meta = {}) {
    if (busy) return;
    pending = list;
    canvasPoint = meta.canvasPoint || null;
    recognized = [
      ...((meta.materials || []).map(group => ({group, type: '材质'}))),
      ...((meta.reviews || []).map(group => ({group, type: '材质 · 待核对贴图'}))),
      ...((meta.models || []).map(group => ({group, type: ASSET_TYPES[classifyAsset({filename:group.main?.rel,assetType:'models'}).kind], model: true}))),
    ];
    useBoard.closest('label').hidden = !list.length;
    chosen = new Set();
    useBoard.checked = false;
    boardsBox.hidden = true;
    newBox.hidden = true;
    newName.value = '';
    search.value = '';
    status.textContent = '';
    bar.hidden = true;
    barFill.style.width = '0%';
    // 按各图片目录生成图集，父层散图独立收纳，保留原目录层级。
    albumPlan=planImageAlbums(list);
    const canAlbum = albumPlan.size>0;
    const albumCount=new Set(albumPlan.values()).size;
    albumToggle.hidden = !canAlbum;
    albumBox.checked = canAlbum && !canvasPoint;
    albumLabel.textContent = canAlbum ? `（${albumCount} 个图集）` : '';
    const total = list.reduce((sum, item) => sum + (item.file.size || 0), 0);
    const groups = formatGroups(list);
    const notes = [];
    if (meta.failures?.length) notes.push(`${meta.failures.length} 个项目读取失败，已跳过`);
    if (meta.truncated) notes.push(`单次最多 ${MAX_FILES} 个，还有 ${meta.truncated} 个没进来（再拖一次即可）`);
    if (meta.unreadable) notes.push(`${meta.unreadable} 个读不出来已跳过`);
    if (list.length >= BUSY_HINT) notes.push('这批文件较多，会边落盘边等入库，请让进度条走完');
    summary.textContent = `${recognized.length ? `${recognized.length} 组已识别资产 · ` : ''}${list.length} 个普通文件${groups.length > 1 ? ` · ${groups.length} 种格式` : ''} · 共 ${fmtBytes(total)}${notes.length ? `（${notes.join('，')}）` : ''}`;
    fileList.innerHTML = recognized.map(({group, type}) =>
      `<div class="av-drop-file av-drop-group"><i class="av-drop-badge">${esc(type)}</i><span>${esc(group.name)}</span></div>`).join('')
      + groups.map(row => `<div class="av-drop-file av-drop-group" title="${esc(row.samples.join('\n'))}">
      <i class="av-drop-badge" data-kind="${esc(row.kind || 'other')}">${esc(row.label)} · ${esc(row.ext)}</i>
      <span class="av-drop-group-count">${row.count} 个</span>
      <small>${fmtBytes(row.bytes)}</small></div>`).join('');
    applyButton.textContent = `导入 ${list.length + recognized.length} 项`;
    applyButton.disabled = !list.length && !recognized.length;
    if (!canvasPoint) dialog.showModal?.();
    if (canvasPoint) { await run(); return; }
    try { await store.refresh?.(); } catch { /* 画板接口暂时不可用时仍允许不归类导入 */ }
    renderBoards();
  }

  async function run() {
    if (busy || (!pending.length && !recognized.length)) return;
    const confirmed = recognized;
    const boardIds = useBoard.checked ? [...chosen] : [];
    if (useBoard.checked && !boardIds.length) { say('先选一个合集，或取消勾选「同时加入合集」'); return; }
    busy = true;
    importing = true;
    applyButton.disabled = true;
    const uids = [];
    let failed = 0;
    let lastError = '';
    let done = 0;
    let skipped = 0;
    let staged = 0;
    const queue = pending.slice();
    const album = !albumToggle.hidden && albumBox.checked;
    const importedAlbums=new Set();
    const uploadedAssets = new Map();
    const existingUids = new Set();
    let packed = 0;
    bar.hidden = false;
    barFill.style.width = '0%';
    status.textContent = `正在导入 0/${pending.length}…`;
    if (canvasPoint) {
      overlay.hidden = false;
      overlay.querySelector('strong').textContent = '正在导入到画布';
      overlay.querySelector('.av-drop-overlay-hint').textContent = status.textContent;
      say(status.textContent);
    }
    // 普通资产库导入整批提交；画布导入在下方拆成独立小事务窗口。
    let batch = `b${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const step = () => {
      done++;
      barFill.style.width = `${Math.round((done / pending.length) * 100)}%`;
      status.textContent = queue.length
        ? `正在导入 ${done}/${pending.length}：${queue[0].rel}`
        : `已完成 ${done}/${pending.length}`;
      if (canvasPoint) overlay.querySelector('.av-drop-overlay-hint').textContent = status.textContent;
    };
    // 每个请求自己流式落盘，服务端只做校验 + 攒批；并发 4 路把网络与哈希时间叠起来。
    const upload = async item => {
      const itemAlbum=album?albumPlan.get(item.rel)||'':'';
      let payload=item.file;
      if(item.source){
        const source=await fetch(item.source);
        if(!source.ok)throw Error(`无法读取 ${item.rel}`);
        payload=await source.blob();
      }
      const response = await fetch('/api/library/drop-import', {
        method: 'POST',
        headers: {'x-sfx-local': '1', 'x-av-batch': batch, 'Content-Type': 'application/octet-stream', 'x-av-drop-name': encodeURIComponent(item.rel), ...(itemAlbum ? {'x-av-album': encodeURIComponent(itemAlbum)} : {})},
        body: payload,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok !== true || !data.uid) throw Error(data.error || `HTTP ${response.status}`);
      // 图集模式每个文件都返回同一个包 uid：只记一次，别把画板里塞 70 条一样的引用。
      if (data.status === 'packed') { packed++; importedAlbums.add(itemAlbum); if (!uids.includes(data.uid)) uids.push(data.uid); }
      else { if (data.status === 'skipped') { skipped++; existingUids.add(data.uid); } else staged++; uids.push(data.uid); }
      if(data.asset)uploadedAssets.set(data.uid,data.asset);
      return data.uid;
    };
    const worker = async () => {
      while (queue.length) {
        const item = queue.shift();
        try { await upload(item); }
        catch (error) { failed++; lastError = `${item.rel}：${error.message}`; }
        step();
      }
    };
    let placement = {};
    const flush = async () => {
    // 到这里文件还只是「落盘 + 校验」完成，真正入库是这一次提交：服务端把整批 asset 模型
    // 一次 importLibrary 写进去，全库序列化只付一次。老进程没有这条路由（404）—— 它是逐个
    // 入库的，这时 flush 属于多余动作，忽略即可，不能把成功当失败。
    if (staged || packed) {
      status.textContent = packed && !staged
        ? `正在写入图集（${packed} 张 / ${importedAlbums.size} 个图集）…`
        : `正在写入资产库（${staged} 个文件一次提交）…`;
      try {
        const response = await fetch('/api/library/drop-import/flush', {
          method: 'POST',
          headers: {'x-sfx-local': '1', 'Content-Type': 'application/json'},
          body: JSON.stringify({batch, action: 'flush'}),
        });
        if (response.status !== 404) {
          const data = await response.json().catch(() => ({}));
          if (!response.ok || data.ok !== true) throw Error(data.error || `HTTP ${response.status}`);
        }
      } catch (error) {
        // 批量提交是事务性的：这一批要么全进要么全不进，别让用户以为已经导入成功。
        failed += staged + packed;
        uids.splice(0, uids.length, ...uids.filter(uid=>existingUids.has(uid)));
        lastError = `写入资产库失败：${error.message}`;
      }
    }
    };
    if (canvasPoint) {
      // 首批 1 个，其后至多 8 个；窗口内并发上传，按源顺序追加。
      let first = true;
      while (queue.length) {
        const items = queue.splice(0, first ? 1 : 8);
        first = false;
        const prior = uids.slice();
        staged = 0; packed = 0;
        batch = `b${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        const ordered = [];
        for (let offset = 0; offset < items.length; offset += CONCURRENCY) {
          ordered.push(...await Promise.all(items.slice(offset, offset + CONCURRENCY).map(async item => {
            try { return await upload(item); }
            catch (error) { failed++; lastError = `${item.rel}：${error.message}`; return null; }
            finally { step(); }
          })));
        }
        // flush 失败只移除当前窗口，保留先前已提交卡片。
        uids.splice(0, uids.length, ...ordered.filter(Boolean));
        await flush();
        const committed = [...new Set(uids)];
        uids.splice(0, uids.length, ...prior, ...committed);
        if (committed.length) {
          try { placement = await onCanvasImported?.(committed, canvasPoint, 0, false, {...placement, assets:committed.map(uid=>uploadedAssets.get(uid)).filter(Boolean)}) || placement; }
          catch (error) { say(`资产已入库，放入画布失败：${error.message}`); }
        }
      }
    } else {
      await Promise.all(Array.from({length: Math.min(CONCURRENCY, pending.length)}, worker));
      await flush();
    }
    if (boardIds.length && uids.length) {
      status.textContent = `正在把 ${uids.length} 个资产加入 ${boardIds.length} 个合集…`;
      for (const id of boardIds) {
        try { await store.addItems(id, uids); }
        catch (error) { say(`加入合集失败：${error.message}`); }
      }
    }
    const materials = [], reviews = [], models = [];
    let groupFailures = 0;
    let groupError = '';
    for (const {group, type, model} of confirmed) {
      const kind = model ? 'model' : 'material';
      status.textContent = `正在复制 ${group.name}…`;
      try {
        const response = await fetch('/api/local/material/drop/commit', {
          method: 'POST', headers: {'X-SFX-Local': '1', 'Content-Type': 'application/json'},
          body: JSON.stringify({kind, group}),
        });
        const copied = await response.json();
        if (!response.ok) throw Error(copied.error || `HTTP ${response.status}`);
        (kind === 'model' ? models : type === '材质' ? materials : reviews).push(copied);
      } catch (error) {
        groupFailures++;
        groupError = `${group.name}：${error.message}`;
      }
    }
    try { await onImported?.({canvas:!!canvasPoint}); } catch {}
    applyButton.disabled = false;
    status.textContent = '';
    bar.hidden = true;
    if (dialog.open) dialog.close();
    const dup = skipped;
    const head = packed
      ? `已将 ${packed} 张图按目录整理为 ${importedAlbums.size} 个图集`
      : `已导入 ${uids.length} 个文件`;
    if (pending.length) say(`${head}${boardIds.length && uids.length ? `，加入 ${boardIds.length} 个合集` : ''}${dup > 0 ? `，${dup} 个重复已跳过` : ''}${failed ? `，失败 ${failed} 个${lastError ? `（${lastError}）` : ''}` : ''}`);
    if (models.length) await onModels?.(models, !!canvasPoint);
    if (materials.length || reviews.length) await onMaterials?.(canvasPoint ? [...materials, ...reviews] : materials, canvasPoint ? [] : reviews, !pending.length && !canvasPoint, !!canvasPoint);
    try {
      if (canvasPoint && confirmed.length) await onCanvasImported?.([], canvasPoint, confirmed.length - groupFailures);
    } catch (error) { say(`资产已入库，放入画布失败：${error.message}`); }
    finally {
      busy = false; importing = false;
      overlay.hidden = true;
      overlay.querySelector('strong').textContent = '松手导入到资产库';
      overlay.querySelector('.av-drop-overlay-hint').textContent = '文件 / 文件夹都会入库，随后可选择加入合集';
    }
    if (groupFailures) say(`${groupFailures} 组复制失败，可重新拖入重试（${groupError}）`);
  }

  dialog.addEventListener('click', async event => {
    const action = event.target.closest?.('[data-act]')?.dataset.act;
    if (action === 'close') { if (!busy) dialog.close(); return; }
    if (action === 'apply') return run();
    if (busy) return;
    if (action === 'new') { newBox.hidden = false; newName.focus(); return; }
    if (action === 'create') {
      const name = newName.value.trim();
      if (!name) { say('请输入合集名称'); return; }
      try {
        const id = await store.create({name, parentId: null});
        chosen.add(id);
        newName.value = ''; newBox.hidden = true;
        renderBoards();
      } catch (error) { say(error?.message || '新建合集失败'); }
      return;
    }
    const row = event.target.closest?.('.bd-row');
    if (row) {
      const id = row.dataset.id;
      if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
      renderBoards();
    }
  });
  search.addEventListener('input', renderBoards);
  newName.addEventListener('keydown', event => { if (event.key === 'Enter') dialog.querySelector('[data-act="create"]').click(); });
  useBoard.addEventListener('change', () => { boardsBox.hidden = !useBoard.checked; if (useBoard.checked) renderBoards(); });

  let hideTimer = 0;
  doc.addEventListener('dragover', event => {
    const dt = event.dataTransfer;
    if (!isFilesDrag(dt) || keepForImageSearch(event, dt)) return;
    event.preventDefault();
    if (dt) dt.dropEffect = 'copy';
    // 站内拖拽不许提示「松手导入」：那是把它拖回自己家，不是搬新文件进来。
    if (isSelfDrag(doc)) return;
    overlay.hidden = false;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { overlay.hidden = true; }, 180);
  }, true);
  doc.addEventListener('drop', event => {
    const dt = event.dataTransfer;
    if (!isFilesDrag(dt) || keepForImageSearch(event, dt)) return;
    // 默认行为必须拦掉：不拦 WebView 会把松手的文件当成「打开这个文件」直接跳走。
    event.preventDefault();
    // 自己拖出去的东西落回窗口（见 isSelfDrag）：不入库，也不往下传 —— 站内落点（画板 / 以图搜图）
    // 自己有自己的 drop 监听，不靠这里转发。
    if (isSelfDrag(doc)) { overlay.hidden = true; clearTimeout(hideTimer); return; }
    event.stopPropagation();     // 挡住 #search-panel 的以图搜图 drop
    if (busy || collectingFiles || dialog.open) return;
    collectingFiles = true;
    clearTimeout(hideTimer);
    // 展开文件夹可能几百毫秒，期间把浮层当进度条用，免得界面像卡死。
    const hint = overlay.querySelector('.av-drop-overlay-hint');
    const collecting = n => {
      overlay.hidden = false;
      hint.textContent = n ? `正在读取 ${n} 个文件…` : '正在读取文件…';
    };
    collecting(0);
    const dropPoint = canvasDropPoint(doc, {x:event.clientX,y:event.clientY});
    collect(dt, n => collecting(n))
      .then(result => {
        overlay.hidden = true;
        hint.textContent = '文件 / 文件夹都会入库，随后可选择加入合集';
        if (!result.files.length) { say(result.unreadable ? '这些文件读不出来，换个位置再试' : '没有可导入的文件'); return; }
        return open(result.files, {...result, canvasPoint: dropPoint});
      })
      .catch(error => { overlay.hidden = true; hint.textContent = '文件 / 文件夹都会入库，随后可选择加入合集'; say(error.message); })
      .finally(() => { collectingFiles = false; });
  }, true);
  doc.addEventListener('dragend', () => { overlay.hidden = true; clearTimeout(hideTimer); }, true);
  doc.addEventListener('arvimo-file-drop', async event => {
    const pathsIn = Array.isArray(event.detail) ? event.detail : event.detail?.paths;
    const dropPoint = canvasDropPoint(doc, event.detail?.position);
    if(isSelfDrag(doc)||busy||collectingFiles||dialog.open||!Array.isArray(pathsIn))return;
    busy=true;
    say('正在读取拖入的文件…');
    try{
      const groups=new Map(), reviews=new Map(), models=new Map(), files=[];
      const failures=[];
      for(let offset=0;offset<pathsIn.length;offset+=200){
        const paths=pathsIn.slice(offset,offset+200);
        try{
          const response=await fetch('/api/local/material/drop',{method:'POST',headers:{'Content-Type':'application/json','X-SFX-Local':'1'},body:JSON.stringify({paths})});
          const data=await response.json();
          if(!response.ok)throw Error(data.error||`HTTP ${response.status}`);
          failures.push(...(data.failures||[]));
          for(const group of data.groups)groups.set(group.key,group);
          for(const group of data.reviews||[])reviews.set(group.key,group);
          for(const group of data.models||[])models.set(group.key,group);
          for(const item of data.files||[])files.push({rel:item.name,formatCheck:item.formatCheck,file:{size:item.bytes},source:`/api/local/file?${new URLSearchParams({root:item.root,rel:item.rel})}`});
        }catch(error){
          failures.push(error.message);
        }
      }
      busy=false;
      await open(files,{materials:[...groups.values()],reviews:[...reviews.values()],models:[...models.values()],failures,canvasPoint:dropPoint});
    }catch(error){say(error.message);}
    finally{busy=false;}
  });

  // iframe events do not bubble into the host document. Capture before Artflow imports bytes.
  const bindFrame = () => {
    const frame = doc.querySelector('.cv-artflow-frame');
    let child;
    try { child = frame?.contentDocument; } catch { return; }
    if (!child || child.__avDropImport) return;
    child.__avDropImport = true;
    child.addEventListener('drop', event => {
      const dt = event.dataTransfer;
      const uids = String(dt?.getData?.('application/x-av-uid') || '').split(',').filter(Boolean);
      if (!uids.length && (!isFilesDrag(dt) || isSelfDrag(doc))) return;
      if (busy || collectingFiles || dialog.open) { event.preventDefault(); event.stopImmediatePropagation(); return; }
      event.preventDefault(); event.stopImmediatePropagation();
      const point = {x:event.clientX,y:event.clientY};
      if (uids.length) { void onCanvasImported?.(uids, point, 0, true); return; }
      collectingFiles = true;
      say('正在读取拖入的文件…');
      collect(dt).then(result => {
        if (result.files.length) return open(result.files, {...result,canvasPoint:point});
        say('没有可导入的文件');
      }).catch(error => say(error.message)).finally(() => { collectingFiles = false; });
    }, true);
    child.addEventListener('dragover', event => event.preventDefault(), true);
  };
  doc.addEventListener('load', bindFrame, true);
  bindFrame();
  return {open};
}
