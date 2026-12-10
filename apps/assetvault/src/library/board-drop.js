// board-drop.js —— 把资产卡拖到画板上，等于「加入这个画板」。
//
// 两条通道，按运行环境自动只有一条真正生效：
//   · 网页版：拖拽是 HTML5 drag，dragstart 时把 uid 写进 dataTransfer。
//   · 桌面版：drag-out.js 会用原生 DoDragDrop 接管拖拽（拖出到 Blender / 资源管理器），
//     一旦系统拖放开始，WebView 就收不到 pointermove 了，落点根本判不出来。所以这一侧
//     窗口内普通拖动交给画板，接近窗口边缘交给原生拖出；Alt 可直接使用原生拖放。
//
// 落点有两处：
//   · 顶部浮出的「拖到画板」条（固定定位，跟着屏幕上沿，滚到哪都够得着）；
//   · 资产库里的画板卡（.bd-card），在可见范围内依然可以直接拖上去。
// 智能画板按规则取内容，不接收手拖进来的成员，因此只作展示、不作落点。
const CARD = '.model-card[data-uid],.local-file-card[data-uid],.model-card[data-package],.local-file-card[data-file],.model-card[data-card-group]';
const BOARD = '.bd-card[data-bd-open]';
const CHIP = '.bd-drop-chip';
const TARGET = `${CHIP},${BOARD}`;
const MIME = 'application/x-av-uid';
const THRESHOLD = 5;
const MAX_CHIPS = 12;
/** 指针进到视口顶部这条带子里，「拖到合集」条才浮出来。 */
const DOCK_ZONE = 140;

export function createBoardDrop({api, toast, selected = () => new Set(), onAdded = () => {},
  boards = () => [], onCanvasDrop, albumKey = () => null, onAlbumDrop, cardDrop, doc = document, win = window} = {}) {
  if (!api || typeof api.boardItems !== 'function') return {setup() {}, cancel() {}};

  let session = null;    // {x, y, x0, y0, uids, active}
  let hovered = null;    // 当前高亮的落点
  let dock = null;
  let dockHideTimer = 0;
  let ghost = null;
  let dragCard = null;   // HTML5 通道的当前落点
  let hinted = false;    // 「拖到顶部画板条」这句提示只教一次
  let suppressClickUntil = 0;

  const uidsFor = uid => {
    const set = selected();
    return set?.has?.(uid) ? [...set] : [uid];
  };
  const cardUids=card=>{const key=albumKey(card);return key&&onAlbumDrop?['album:'+encodeURIComponent(key)]:card.dataset.uid?uidsFor(card.dataset.uid):[];};
  const hit = (x, y) => {
    const target=doc.elementFromPoint?.(x,y);
    const board=target?.closest?.(TARGET);
    if(board&&session?.uids?.length)return board;
    const card=target?.closest?.(`${CARD},.album-folder-card`);
    return cardDrop?.canDrop(session?.source,card)?card:null;
  };
  const droppable = node => !!node && !node.classList.contains('is-smart') && !node.classList.contains('is-off');
  const idOf = node => node?.dataset?.bdChip || node?.dataset?.bdOpen || '';
  const nameOf = node => {
    if (!node) return '合集';
    if (node.dataset?.bdChip) return node.dataset.bdName || node.textContent.trim() || '合集';
    return node.querySelector('.bd-card-foot strong')?.textContent?.trim() || '合集';
  };

  /* ── 顶部落点条 ─────────────────────────────────────────────────────────── */

  function buildDock() {
    if (dock) return dock;
    dock = doc.createElement('div');
    dock.className = 'bd-drop-dock';
    dock.hidden = true;
    const head = doc.createElement('span');
    head.className = 'bd-drop-head';
    head.textContent = '拖到合集';
    const list = doc.createElement('div');
    list.className = 'bd-drop-list';
    dock.append(head, list);
    doc.body.append(dock);
    return dock;
  }

  function paintDock(rows) {
    const list = buildDock().querySelector('.bd-drop-list');
    list.textContent = '';
    if (!rows.length) {
      const empty = doc.createElement('span');
      empty.className = 'bd-drop-empty';
      empty.textContent = '还没有合集 —— 点上方「合集」新建一个';
      list.append(empty);
      return;
    }
    for (const row of rows.slice(0, MAX_CHIPS)) {
      const chip = doc.createElement('span');
      chip.className = `bd-drop-chip${row.smart ? ' is-off' : ''}`;
      chip.dataset.bdChip = row.id;
      chip.dataset.bdName = row.name || '合集';
      chip.textContent = row.name || '合集';
      chip.title = row.smart
        ? '智能合集按规则自动收集，不接收手拖'
        : `${row.name || '合集'}${row.assetCount != null ? ` · ${row.assetCount} 个资产` : ''}`;
      list.append(chip);
    }
  }

  /** 画板太多时截断：一屏塞不下的落点等于没有落点。 */
  async function openDock() {
    const rows = (boards() || []).filter(row => row?.id);
    paintDock(rows);
    const node = buildDock();
    clearTimeout(dockHideTimer);
    if (!node.hidden) return;
    node.hidden = false;
    // 先 display 再上透明度，才有淡入；直接切 hidden 会硬闪一下。
    void node.offsetWidth;
    node.classList.add('is-in');
    if (rows.length) return;
    // store 还没加载过（刚启动就拖）：问一次接口，别让落点条是空的。
    try {
      const data = await api.listBoards?.();
      const extra = (data?.collections || []).filter(row => row?.id)
        .map(row => ({id: row.id, name: row.name, smart: !!row.smart, assetCount: row.assetCount}));
      if (extra.length && session) paintDock(extra);
    } catch { /* 接口没起来：保持「还没有合集」提示，用户至少知道原因 */ }
  }

  function closeDock() {
    if (!dock || dock.hidden) return;
    dock.classList.remove('is-in');
    clearTimeout(dockHideTimer);
    dockHideTimer = setTimeout(() => { if (dock && !dock.classList.contains('is-in')) dock.hidden = true; }, 200);
  }

  /** 落点条只在指针贴到屏幕上沿时浮出来。以前一拖动就弹出，等于在拖拽途中
   *  用一整条提示盖住搜索栏和顶部工具 —— 那两条本来也没在拖拽中用过。 */
  function revealDock(y) {
    if (typeof y !== 'number') return;
    if (y <= DOCK_ZONE) void openDock();
    else closeDock();
  }

  /* ── 跟着指针的小标签：只报这一下会落到哪儿，不再当说明书写 ───────────────── */

  /** 目标的名字：合集卡取底部标题，资产卡直接用卡片自己的 title。 */
  const targetNameOf = node => {
    if (!node) return '';
    if (idOf(node)) return nameOf(node);
    return (node.getAttribute?.('title') || '').trim().slice(0, 16);
  };

  function ghostText(count) {
    if (!hovered) return '';
    const name = targetNameOf(hovered);
    if (idOf(hovered)) return count > 1 ? `${count} 个 →「${name}」` : `加入「${name}」`;
    if (!session?.source) return '';
    // 卡片对卡片只可能是合并；label 里那几种说法（合成合集 / 放入文件夹）留给 toast。
    return count > 1 ? `${count} 个 → 合并` : `合并到「${name || '这张卡'}」`;
  }

  function moveGhost(x, y, count) {
    if (!ghost) {
      ghost = doc.createElement('div');
      ghost.className = 'bd-drop-ghost';
      ghost.hidden = true;
      doc.body.append(ghost);
    }
    const text = ghostText(count);
    // 没命中任何落点就别跟一块牌子：那只是在重复「你正在拖」。
    if (!text) { ghost.hidden = true; return; }
    ghost.hidden = false;
    ghost.textContent = text;
    ghost.style.transform = `translate(${x + 14}px,${y + 12}px)`;
  }

  function hideGhost() { if (ghost) ghost.hidden = true; }

  /** 落定之后的一下余韵：目标卡轻轻弹一记，告诉人「东西进去了」。
   *  合并到合集这种动作会把网格整块重绘，手里这个节点已经不在文档里了 ——
   *  那就按合集 key 找回重绘后的同一张卡，动画才不至于打在一个死节点上。 */
  function pulse(node) {
    let target = node;
    if (target && !target.isConnected) {
      const key = target.dataset?.cardGroup;
      target = key ? doc.querySelector(`[data-card-group="${key.replace(/"/g, '\\"')}"]`) : null;
    }
    if (!target?.classList) return;
    target.classList.remove('is-drop-done');
    // 强制回流一次，连着两次拖到同一张卡上也能重新触发动画。
    void target.offsetWidth;
    target.classList.add('is-drop-done');
    setTimeout(() => target.classList.remove('is-drop-done'), 420);
  }

  /** 合并/加入的那一刻：源卡的缩略图飞向落点并缩小消失，比只弹一下目标更容易看懂。 */
  function flyTo(from, to) {
    if (!from?.isConnected || !to?.getBoundingClientRect) return;
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const fly = doc.createElement('div');
    fly.className = 'bd-fly';
    fly.style.left = `${a.left}px`;
    fly.style.top = `${a.top}px`;
    fly.style.width = `${a.width}px`;
    fly.style.height = `${a.height}px`;
    const src = from.querySelector('img');
    if (src) {
      const img = doc.createElement('img');
      img.src = src.currentSrc || src.src;
      img.alt = '';
      fly.append(img);
    }
    doc.body.append(fly);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    requestAnimationFrame(() => {
      fly.style.transform = `translate(${dx}px,${dy}px) scale(.18)`;
      fly.style.opacity = '0';
    });
    setTimeout(() => fly.remove(), 460);
  }

  /** 拎起来的那张卡：CSS 负责抬高/微倾，这里只管加减类，拖拽途中不重绘网格。 */
  function lift(card) {
    if (typeof card?.classList?.add !== 'function') return;
    if (session?.card && session.card !== card) session.card.classList.remove('is-drag-source');
    card.classList.add('is-drag-source');
    if (session) session.card = card;
  }
  function dropLift() {
    const card = session?.card;
    if (typeof card?.classList?.remove === 'function') card.classList.remove('is-drag-source');
    if (session) session.card = null;
  }

  /* ── 命中与高亮 ─────────────────────────────────────────────────────────── */

  function mark(node) {
    if (node === hovered) return;
    // 两种落点各用一套高亮类，清旧的时两个都摘掉，省得记错上一次是什么。
    hovered?.classList.remove('is-over', 'bd-card--drop','card-group-drop');
    if (node) node.classList.add(node.dataset?.bdChip ? 'is-over' : idOf(node)?'bd-card--drop':'card-group-drop');
    hovered = node;
  }

  async function addToBoard(node, uids) {
    const id = idOf(node);
    if (!id || !uids?.length) return;
    const name = nameOf(node);
    try {
      if(uids.length===1&&uids[0].startsWith('album:')&&onAlbumDrop){await onAlbumDrop(decodeURIComponent(uids[0].slice(6)),id);onAdded?.(id);return;}
      await api.boardItems(id, uids, 'add');
      toast?.(uids.length > 1 ? `已把 ${uids.length} 个资产加入「${name}」` : `已加入「${name}」`);
      onAdded?.(id);
    } catch (error) {
      toast?.(`加入合集失败：${error?.message || error}`);
    }
  }

  /* ── 会话 ───────────────────────────────────────────────────────────────── */

  function cleanup() {
    dropLift();
    session = null;
    mark(null);
    hideGhost();
    closeDock();
    doc.body.classList.remove('bd-drop-active');
  }

  function setup() {
    /** 普通拖动加入画板；Alt 保留给原生拖出。 */
    doc.addEventListener('pointerdown', event => {
      if (session || event.button !== 0 || event.altKey) return;
      const target = event.target;
      const card = target?.closest?.(CARD);
      if (!card) return;
      if (target.closest?.('button:not(.preview-hit),a,input,select,textarea,label')) return;
      const uids = cardUids(card);
      const source=cardDrop?.source(card);
      if (!uids.length&&!source) return;
      doc.body.classList.add('bd-drop-active');
      session = {kind: 'pointer', source, x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, uids, active: false, card};
    }, true);

    win.addEventListener('pointermove', event => {
      if (!session || session.kind !== 'pointer') return;
      if ((event.buttons & 1) === 0 || event.altKey || event.clientX<=8 || event.clientY<=8 || event.clientX>=win.innerWidth-8 || event.clientY>=win.innerHeight-8) { cleanup(); return; }
      session.x = event.clientX;
      session.y = event.clientY;
      if (!session.active) {
        if (Math.abs(session.x - session.x0) < THRESHOLD && Math.abs(session.y - session.y0) < THRESHOLD) return;
        session.active = true;
        suppressClickUntil=Date.now()+1000;
        lift(session.card);
      }
      mark(hit(session.x, session.y));
      moveGhost(session.x, session.y, session.uids.length);
      revealDock(session.y);
      event.preventDefault();
    }, true);

    const finishPointer = event => {
      if (!session || session.kind !== 'pointer') return;
      const node = session.active ? hit(event.clientX, event.clientY) : null;
      const uids = session.uids;
      const source=session.source;
      const sourceCard = session.card;
      const moved = session.active;
      if(moved)suppressClickUntil=Date.now()+500;
      // 先在还活着的时候量好两张卡的位置，再 cleanup（cleanup 会摘掉拎起态、位置会回弹）。
      if (moved && node) flyTo(sourceCard, node);
      cleanup();
      const frame=doc.querySelector('.cv-artflow-frame');
      const rect=frame?.getBoundingClientRect();
      if(moved&&rect&&doc.body.dataset.route==='canvas'&&doc.elementFromPoint?.(event.clientX,event.clientY)===frame){
        void onCanvasDrop?.(uids,{x:event.clientX-rect.left,y:event.clientY-rect.top});return;
      }
      if(node&&!idOf(node)&&cardDrop?.canDrop(source,node)){void Promise.resolve(cardDrop.drop(source,node)).then(()=>pulse(node)).catch(()=>{});return;}
      if (droppable(node)) { void addToBoard(node, uids).then(() => pulse(node)); return; }
      if (node) { toast?.('智能合集按规则自动收集，不能手动加成员'); return; }
      // 拖着走了却没落在任何画板上：教一次「往哪儿松手」，别让人以为拖不动。
      if (moved && !hinted) {
        hinted = true;
        toast?.('把卡片拖到屏幕上沿的「拖到合集」条上，松手就加入');
      }
    };
    win.addEventListener('pointerup', finishPointer, true);
    const bindCanvasPointer=()=>{
      const frame=doc.querySelector('.cv-artflow-frame');
      const child=frame?.contentDocument;
      if(!child||child.__avBoardPointer)return;
      child.__avBoardPointer=true;
      child.addEventListener('pointerup',event=>{const rect=frame.getBoundingClientRect();finishPointer({clientX:event.clientX+rect.left,clientY:event.clientY+rect.top});},true);
    };
    doc.addEventListener('load',bindCanvasPointer,true);
    bindCanvasPointer();

    win.addEventListener('keydown', event => { if (session && event.key === 'Escape') cleanup(); });
    win.addEventListener('blur', () => { if (session) cleanup(); });
    win.addEventListener('pointercancel', () => { if (session) cleanup(); });
    doc.addEventListener('click', event => {
      if (Date.now() > suppressClickUntil) return;
      suppressClickUntil=0;event.preventDefault();event.stopPropagation();
    },true);

    /* 网页版：把 uid 塞进 dragstart 的 dataTransfer（与 board-canvas 用同一个 MIME）。 */
    doc.addEventListener('dragstart', event => {
      const card = event.target?.closest?.(CARD);
      if (!card || !event.dataTransfer) return;
      try {
        const uids = cardUids(card),source=cardDrop?.source(card);if(!uids.length&&!source)return;
        event.dataTransfer.setData(MIME, uids.join(',')||'card-group');
        event.dataTransfer.setData('text/plain', uids.join(','));
        session = {kind: 'html5', source, uids, active: true, x: 0, y: 0, x0: 0, y0: 0, card};
        lift(card);
      } catch { /* 个别壳不让写 */ }
    }, true);

    doc.addEventListener('dragover', event => {
      const node = hit(event.clientX,event.clientY);
      revealDock(event.clientY);
      if (!droppable(node)) return;
      const types = event.dataTransfer?.types;
      if (!types || !Array.from(types).includes(MIME)) return;
      event.preventDefault();
      try { event.dataTransfer.dropEffect = 'copy'; } catch { /* 忽略 */ }
      dragCard = node;
      mark(node);
    }, true);

    doc.addEventListener('dragleave', event => {
      if (dragCard && !dragCard.contains(event.relatedTarget)) { dragCard = null; mark(null); }
    }, true);

    doc.addEventListener('dragend', () => { dragCard = null; cleanup(); }, true);

    doc.addEventListener('drop', event => {
      const node = hit(event.clientX,event.clientY);
      if (!droppable(node)) return;
      const raw = event.dataTransfer?.getData(MIME) || '';
      if (!raw) return;
      event.preventDefault();
      const source=session?.source;
      dragCard = null;
      cleanup();
      if(node&&!idOf(node)&&cardDrop?.canDrop(source,node)){void Promise.resolve(cardDrop.drop(source,node)).then(()=>pulse(node)).catch(()=>{});return;}
      void addToBoard(node, raw.split(',').filter(Boolean)).then(() => pulse(node));
    }, true);
  }

  return {setup, cancel: cleanup};
}
