// src/library/image-src.js
var SAME_ORIGIN = /^\/(?!\/)/;
var INLINE = /^(blob:|data:)/i;
function thumbSrc(raw, { rendition = "", full = false, card = false, width = 0 } = {}) {
  const url = String(raw || "").trim();
  if (!url) return "";
  if (SAME_ORIGIN.test(url) || INLINE.test(url)) return url;
  const params = [`url=${encodeURIComponent(url)}`];
  if (rendition) params.push(`rendition=${encodeURIComponent(rendition)}`);
  if (full) params.push("full=1");
  else if (card) params.push("card=1");
  else if (width > 0) params.push(`pw=${Math.round(width)}`);
  return `/api/image?${params.join("&")}`;
}
function sizedThumbSrc(raw, width, { full = false } = {}) {
  const url = String(raw || "").trim();
  if (!url) return "";
  if (INLINE.test(url)) return url;
  if (SAME_ORIGIN.test(url)) {
    try {
      const u = new URL(url, "http://av.local");
      if (u.pathname === "/api/local/thumb") {
        if (full) {
          u.searchParams.set("full", "1");
        } else {
          u.searchParams.delete("full");
          u.searchParams.delete("purpose");
          u.searchParams.delete("w");
          u.searchParams.set("pw", String(Math.round(width)));
        }
        return u.pathname + u.search;
      }
      if (u.pathname === "/api/image" && u.searchParams.get("url")) {
        if (full) {
          u.searchParams.delete("pw");
          u.searchParams.delete("card");
          u.searchParams.set("full", "1");
        } else {
          u.searchParams.delete("full");
          u.searchParams.delete("card");
          u.searchParams.delete("w");
          u.searchParams.set("pw", String(Math.round(width)));
        }
        return u.pathname + u.search;
      }
      if (u.pathname === "/api/local/file") {
        if (full) return url;
        const root = u.searchParams.get("root");
        const rel = u.searchParams.get("rel");
        if (!root || !rel) return url;
        const query = new URLSearchParams({ root, rel, pw: String(Math.round(width)) });
        return "/api/local/thumb?" + query.toString();
      }
      return url;
    } catch {
      return url;
    }
  }
  return full ? thumbSrc(url, { full: true }) : thumbSrc(url, { width });
}

// src/library/artflow-embed.js
var LOCAL_HEADERS = { "X-SFX-Local": "1" };
var TIERED_LOCAL_PATH = /* @__PURE__ */ new Set(["/api/local/file", "/api/local/thumb", "/api/image"]);
var tierSrcCache = /* @__PURE__ */ new Map();
var tiersOf = (base) => {
  let hit = tierSrcCache.get(base);
  if (hit) return hit;
  hit = { standard: sizedThumbSrc(base, 1024), thumbnail: sizedThumbSrc(base, 256), medium: sizedThumbSrc(base, 512) };
  if (tierSrcCache.size > 4e3) tierSrcCache.clear();
  tierSrcCache.set(base, hit);
  return hit;
};
function upgradeCanvasRefs(document_) {
  const assets = document_ && Array.isArray(document_.assets) ? document_.assets : null;
  if (!assets) return false;
  let changed = false;
  for (const asset of assets) {
    if (!asset || asset.kind !== "image" || !asset.locator) continue;
    const base = asset.locator.previewRef || asset.locator.originalRef;
    if (typeof base !== "string" || !base.startsWith("/api/")) continue;
    let pathname = "";
    try {
      pathname = new URL(base, "http://av.local").pathname;
    } catch {
      continue;
    }
    if (!TIERED_LOCAL_PATH.has(pathname)) continue;
    const { standard, thumbnail, medium } = tiersOf(base);
    if (standard && asset.locator.previewRef !== standard) {
      asset.locator.previewRef = standard;
      changed = true;
    }
    if (thumbnail && asset.locator.thumbnailRef !== thumbnail) {
      asset.locator.thumbnailRef = thumbnail;
      changed = true;
    }
    if (medium && asset.locator.mediumRef !== medium) {
      asset.locator.mediumRef = medium;
      changed = true;
    }
  }
  return changed;
}
function bindCanvasWindowDrag(doc, dragWindow) {
  let down = null, suppressUntil = 0;
  const editable = (target) => target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
  const start = (event) => {
    if (event.button !== 2 || event.buttons & 1 || editable(event.target)) return;
    suppressUntil = 0;
    down = { x: event.screenX, y: event.screenY };
    event.stopImmediatePropagation();
  };
  const move = (event) => {
    if (!down) return;
    if (!(event.buttons & 2)) {
      down = null;
      return;
    }
    if (Math.hypot(event.screenX - down.x, event.screenY - down.y) < 6) return;
    down = null;
    suppressUntil = Infinity;
    event.preventDefault();
    event.stopImmediatePropagation();
    Promise.resolve().then(dragWindow).catch((error) => console.warn("[canvas] \u62D6\u52A8\u7A97\u53E3\u5931\u8D25", error));
  };
  const up = () => {
    down = null;
    if (suppressUntil) suppressUntil = Date.now() + 350;
  };
  const context = (event) => {
    if (Date.now() >= suppressUntil) return;
    suppressUntil = Date.now() + 350;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const win = doc.defaultView;
  doc.addEventListener("mousedown", start, true);
  win.addEventListener("mousemove", move, true);
  win.addEventListener("mouseup", up, true);
  win.addEventListener("blur", up);
  win.addEventListener("contextmenu", context, true);
  return () => {
    doc.removeEventListener("mousedown", start, { capture: true });
    win.removeEventListener("mousemove", move, { capture: true });
    win.removeEventListener("mouseup", up, { capture: true });
    win.removeEventListener("blur", up);
    win.removeEventListener("contextmenu", context, { capture: true });
  };
}
var IMPORT_BATCH_SIZE = 200;
var READY_TIMEOUT = 3e4;
var IMPORT_TIMEOUT = 3e4;
var SAVE_TIMEOUT = 25e3;
var BOARD_STORE_KEY = "sfx-artflow-board-v1";
var SAVE_DELAY = 800;
var documentKey = (document2) => JSON.stringify(document2 && { ...document2, assets: document2.assets?.map((asset) => ({ ...asset, metadata: {} })) });
var documentKeyCache = /* @__PURE__ */ new WeakMap();
var cachedDocumentKey = (document2) => {
  if (!document2 || typeof document2 !== "object") return documentKey(document2);
  const hit = documentKeyCache.get(document2);
  if (hit !== void 0) return hit;
  const key = documentKey(document2);
  documentKeyCache.set(document2, key);
  return key;
};
var slimBase = (base) => base ? { ...base, assets: (base.assets || []).map((asset) => ({ id: asset.id })) } : base;
function mountArtflow(host, { resolve, onCount, onStatus, onSynced, onOpenLibrary, trackLoading = (work) => work() } = {}) {
  if (!host) return null;
  host.innerHTML = "";
  const frame = document.createElement("iframe");
  let disposeWindowDrag = () => {
  };
  frame.className = "cv-artflow-frame";
  frame.title = "\u827A\u56E2\u753B\u5E03";
  frame.allow = "clipboard-read; clipboard-write";
  frame.src = new URL("artflow/index.html?v=" + Date.now(), location.href).href;
  const notice = document.createElement("div");
  notice.className = "cv-frame-notice";
  notice.hidden = true;
  host.appendChild(frame);
  host.appendChild(notice);
  let activeBoard = "";
  const showBoards = (boards, id = activeBoard) => {
    if (!Array.isArray(boards)) return;
    activeBoard = boards.some((board) => board.id === id) ? id : boards[0]?.id || "";
  };
  const openLibrary = async () => {
    if (dirty) {
      post({ type: "assetvault:command", command: "export-document" });
      if (!await whenSaved()) {
        status("\u753B\u5E03\u4FDD\u5B58\u8D85\u65F6\uFF0C\u8D44\u4EA7\u5E93\u672A\u6253\u5F00\uFF0C\u8BF7\u91CD\u8BD5", "error");
        return;
      }
    }
    if (activeBoard) onOpenLibrary?.(activeBoard);
  };
  let ready = false;
  let count = 0;
  let lastSignature = "";
  let saveTimer = 0;
  let initialized = false, dirty = false, busy = false, baseDocument = null, canvasBaseline = null, pendingBoard = "";
  let generation = 0;
  const importedSources = /* @__PURE__ */ new Map();
  const unavailableSources = /* @__PURE__ */ new Set();
  const waiters = /* @__PURE__ */ new Set();
  const savedWaiters = /* @__PURE__ */ new Set();
  const importWaiters = /* @__PURE__ */ new Map();
  const settleSavedWaiters = (result) => {
    for (const waiter of [...savedWaiters]) {
      if (waiter.settled) continue;
      waiter.settled = true;
      clearTimeout(waiter.timer);
      savedWaiters.delete(waiter);
      waiter.resolve(result);
    }
  };
  const whenSaved = () => {
    if (!dirty && !busy) return Promise.resolve(true);
    return new Promise((resolve2) => {
      const waiter = { resolve: resolve2, settled: false, timer: 0 };
      waiter.timer = setTimeout(() => {
        if (waiter.settled) return;
        waiter.settled = true;
        savedWaiters.delete(waiter);
        resolve2(false);
      }, SAVE_TIMEOUT);
      savedWaiters.add(waiter);
    });
  };
  const notifyReady = () => {
    ready = true;
    for (const waiter of [...waiters]) {
      if (waiter.settled) continue;
      waiter.settled = true;
      clearTimeout(waiter.timer);
      waiters.delete(waiter);
      waiter.resolve(true);
    }
  };
  const whenReady = () => {
    if (ready) return Promise.resolve(true);
    return new Promise((resolve2) => {
      const waiter = { resolve: resolve2, settled: false, timer: 0 };
      waiter.timer = setTimeout(() => {
        if (waiter.settled) return;
        waiter.settled = true;
        waiters.delete(waiter);
        resolve2(false);
      }, READY_TIMEOUT);
      waiters.add(waiter);
    });
  };
  const status = (text, tone) => onStatus?.(text, tone);
  const settleImportWaiter = (requestId, result) => {
    const waiter = requestId && importWaiters.get(requestId);
    if (!waiter) return false;
    importWaiters.delete(requestId);
    clearTimeout(waiter.timer);
    waiter.resolve(result);
    return true;
  };
  const persist = async (document2) => {
    if (!document2 || !initialized || busy) return;
    if (cachedDocumentKey(document2) === cachedDocumentKey(canvasBaseline)) {
      dirty = false;
      settleSavedWaiters(true);
      if (pendingBoard) pull();
      return;
    }
    busy = true;
    const version = generation;
    try {
      let unavailable = 0;
      for (const asset of document2.assets || []) {
        const source = asset.locator?.originalRef || asset.locator?.fileRef || asset.locator?.previewRef || "";
        if (!/^(blob:|data:)/.test(source)) continue;
        if (unavailableSources.has(source)) {
          unavailable++;
          continue;
        }
        let uploaded = importedSources.get(source);
        if (!uploaded) {
          let blob;
          try {
            const response = await fetch(source);
            if (!response.ok) throw Error("\u753B\u5E03\u7D20\u6750\u8BFB\u53D6\u5931\u8D25");
            blob = await response.blob();
          } catch (error) {
            if (!source.startsWith("blob:")) throw error;
            unavailableSources.add(source);
            unavailable++;
            continue;
          }
          const node = document2.nodes?.find((node2) => node2.assetId === asset.id);
          const extension = asset.locator.extension || asset.locator.format || blob.type.split("/")[1]?.replace("jpeg", "jpg") || "bin";
          const rawName = node?.properties?.name || `\u753B\u5E03\u7D20\u6750.${extension}`;
          const name = /\.[a-z0-9]+$/i.test(rawName) ? rawName : `${rawName}.${extension}`;
          const res2 = await fetch("/api/library/drop-import", { method: "POST", headers: { ...LOCAL_HEADERS, "X-AV-Drop-Name": encodeURIComponent(name), "X-AV-Canvas-Board": encodeURIComponent(node?.boardId || "") }, body: blob });
          const result2 = await res2.json();
          if (!res2.ok || !result2.asset) throw Error(result2.error || "\u753B\u5E03\u7D20\u6750\u5165\u5E93\u5931\u8D25");
          uploaded = { ...result2.asset, canvasImportBoard: node?.boardId };
          importedSources.set(source, uploaded);
        }
        asset.metadata = { ...asset.metadata, libraryUid: uploaded.uid, canvasImportBoard: uploaded.canvasImportBoard };
        asset.sourceKind = "external-reference";
        asset.locator = asset.kind === "image" ? { previewRef: uploaded.url, originalRef: uploaded.url, thumbnailRef: uploaded.thumbnail, mimeType: asset.locator.mimeType || "image/png", byteSize: uploaded.bytes } : { ...asset.locator, fileRef: uploaded.url };
      }
      const res = await fetch("/api/library/artflow-board", {
        method: "PUT",
        headers: { ...LOCAL_HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ document: document2, base: slimBase(canvasBaseline) })
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || "\u540C\u6B65\u753B\u677F\u5931\u8D25");
      baseDocument = result.document;
      canvasBaseline = document2;
      const writtenEtag = res.headers.get("ETag");
      if (writtenEtag) {
        savedEtag = writtenEtag;
        savedDocument = result.document;
      }
      showBoards(baseDocument.boards);
      if (version === generation) {
        dirty = false;
        if (documentKey(document2) !== cachedDocumentKey(baseDocument)) {
          canvasBaseline = baseDocument;
          post({ type: "assetvault:command", command: "restore-document", document: baseDocument });
        }
      }
      onSynced?.(result);
      if (unavailable) status(`${unavailable} \u4E2A\u65E7\u4E34\u65F6\u7D20\u6750\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u5165\uFF1B\u5176\u4ED6\u753B\u5E03\u4E0E\u753B\u677F\u5DF2\u540C\u6B65`, "error");
    } catch (error) {
      dirty = true;
      settleSavedWaiters(false);
      status(`\u753B\u677F\u540C\u6B65\u672A\u5B8C\u6210\uFF1A${error.message}`, "error");
    } finally {
      busy = false;
      if (!dirty) settleSavedWaiters(true);
      if (dirty && version !== generation) scheduleSave();
      else if (!dirty && pendingBoard) pull();
    }
  };
  let savedEtag = "", savedDocument = null;
  const fetchSaved = async () => {
    try {
      const res = await fetch("/api/library/artflow-board", { headers: { ...LOCAL_HEADERS, ...savedEtag && savedDocument ? { "If-None-Match": savedEtag } : {} }, cache: "no-store" });
      if (res.status === 304 && savedDocument) return { saved: savedDocument };
      if (res.ok) {
        const saved = await res.json();
        savedEtag = res.headers.get("ETag") || "";
        savedDocument = saved || null;
        return { saved: saved || null };
      }
      if (res.status === 404) return { saved: null };
      return { error: Error("\u65E0\u6CD5\u8BFB\u53D6\u5171\u4EAB\u753B\u677F\uFF0C\u8BF7\u68C0\u67E5\u540E\u53F0\u670D\u52A1") };
    } catch (error) {
      return { network: error };
    }
  };
  const readSaved = async () => {
    let last = null;
    for (const wait of [0, 200, 600]) {
      if (wait) await new Promise((done) => setTimeout(done, wait));
      const result = await fetchSaved();
      if (result.saved !== void 0) return result.saved;
      if (result.error) {
        status(result.error.message, "error");
        throw result.error;
      }
      last = result.network;
    }
    if (last) console.warn("[canvas] \u753B\u677F\u5B58\u6863\u8BFB\u53D6\u5931\u8D25\uFF1A", last.message);
    let local = null;
    try {
      local = JSON.parse(localStorage.getItem(BOARD_STORE_KEY) || "null");
    } catch {
      local = null;
    }
    if (local) {
      status("\u753B\u677F\u540E\u53F0\u6682\u65F6\u6CA1\u54CD\u5E94\uFF0C\u5DF2\u7528\u672C\u5730\u526F\u672C\u6253\u5F00", "error");
      return local;
    }
    const error = Error("\u753B\u677F\u540E\u53F0\u6682\u65F6\u6CA1\u6709\u54CD\u5E94\uFF0C\u8BF7\u7A0D\u540E\u91CD\u65B0\u6253\u5F00\u753B\u5E03");
    status(error.message, "error");
    throw error;
  };
  const scheduleSave = () => {
    if (!initialized) return;
    dirty = true;
    generation++;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      post({ type: "assetvault:command", command: "export-document" });
    }, SAVE_DELAY);
  };
  const docTextCache = /* @__PURE__ */ new WeakMap();
  const documentText = (doc) => {
    if (!doc) return "null";
    const hit = docTextCache.get(doc);
    if (hit !== void 0) return hit;
    const text = JSON.stringify(doc);
    docTextCache.set(doc, text);
    return text;
  };
  const pull = async () => {
    if (!initialized || dirty || busy) return;
    busy = true;
    try {
      const saved = await readSaved();
      if (saved && saved === baseDocument) {
        if (pendingBoard) {
          post({ type: "assetvault:command", command: "select-board", boardId: pendingBoard });
          pendingBoard = "";
        }
        return;
      }
      upgradeCanvasRefs(saved);
      if (!dirty && saved && documentText(saved) !== documentText(baseDocument)) {
        baseDocument = saved;
        canvasBaseline = saved;
        showBoards(saved.boards);
        post({ type: "assetvault:command", command: "restore-document", document: saved });
        onSynced?.();
      } else if (!dirty && saved) baseDocument = saved;
      if (pendingBoard) {
        post({ type: "assetvault:command", command: "select-board", boardId: pendingBoard });
        pendingBoard = "";
      }
    } catch {
    } finally {
      busy = false;
      if (dirty) scheduleSave();
    }
  };
  const onMessage = (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || typeof data.type !== "string") return;
    if (data.type === "assetvault:ready") {
      syncAppearance();
      status(null);
      readSaved().then((saved) => {
        upgradeCanvasRefs(saved);
        baseDocument = saved;
        canvasBaseline = saved;
        showBoards(saved?.boards);
        initialized = true;
        if (saved) post({ type: "assetvault:command", command: "restore-document", document: saved });
        else {
          notifyReady();
          scheduleSave();
        }
        onSynced?.();
      }).catch(() => {
      });
      return;
    }
    if (data.type === "assetvault:restore-result") {
      if (!data.ok) {
        status("\u753B\u5E03\u6062\u590D\u5931\u8D25\uFF0C\u539F\u5B58\u6863\u5DF2\u4FDD\u7559", "error");
        initialized = false;
        return;
      }
      canvasBaseline = Array.isArray(baseDocument) ? null : data.document;
      notifyReady();
      if (pendingBoard) {
        post({ type: "assetvault:command", command: "select-board", boardId: pendingBoard });
        pendingBoard = "";
      }
      scheduleSave();
      return;
    }
    if (data.type === "assetvault:document-changed") {
      showBoards(data.boards, data.activeBoardId);
      scheduleSave();
      return;
    }
    if (data.type === "assetvault:open-library-board") {
      if (data.boardId) activeBoard = data.boardId;
      void openLibrary();
      return;
    }
    if (data.type === "assetvault:import-result") {
      const pending = settleImportWaiter(data.requestId, data);
      if (!pending) {
        if (data.ok) status(`\u5DF2\u5BFC\u5165 ${data.count} \u4E2A\u8D44\u4EA7`);
        else status(data.message || "\u5BFC\u5165\u5931\u8D25", "error");
      }
      return;
    }
    if (data.type === "assetvault:document-result") {
      if (!data.document) {
        settleSavedWaiters(false);
        status("\u753B\u5E03\u6CA1\u6709\u8FD4\u56DE\u53EF\u4FDD\u5B58\u7684\u6587\u6863\uFF0C\u8D44\u4EA7\u5E93\u672A\u6253\u5F00\uFF0C\u8BF7\u91CD\u8BD5", "error");
        return;
      }
      persist(data.document);
      return;
    }
    if (data.type === "assetvault:snapshot-result") {
      const list = Array.isArray(data.elements) ? data.elements : [];
      count = list.length;
      onCount?.(count);
      const signature = list.map((el) => `${el.id}:${el.x},${el.y},${el.width},${el.height}`).join("|");
      if (signature !== lastSignature) {
        lastSignature = signature;
      }
    }
  };
  window.addEventListener("message", onMessage);
  const pollTimer = setInterval(() => {
    if (!document.hidden) {
      if (dirty && !busy && !saveTimer) scheduleSave();
      else if (document.body.dataset.route === "canvas") pull();
    }
  }, 3e3);
  window.addEventListener("focus", pull);
  const onBoardChange = () => {
    pull();
  };
  window.addEventListener("assetvault:board-changed", onBoardChange);
  function syncAppearance() {
    try {
      const doc = frame.contentDocument;
      if (!doc?.head) return;
      const palette = getComputedStyle(document.documentElement);
      let style = doc.getElementById("assetvault-theme");
      if (!style) {
        style = doc.createElement("style");
        style.id = "assetvault-theme";
        doc.head.append(style);
      }
      const color = palette.getPropertyValue("--av-bg-color").trim() || "#0d1117";
      style.textContent = `[data-bp-board-background="theme"]{--bp-canvas-bg:${color}!important;--bp-canvas-bg-image:${palette.getPropertyValue("--av-bg-image") || "none"}!important;background-color:${color}!important}`;
      const light = document.documentElement.dataset.theme === "light";
      if (light) style.textContent += `:root{color-scheme:light;--ui-bg-color:#f7f8fa!important;--ui-text:#26313c!important;--ui-border:#d7dde3!important;--ui-hover:#e4e9ee!important;--button-bg-color:#eef1f4!important;--bp-ui-surface:#f7f8fa!important;--bp-ui-surface-strong:#ffffff!important;--bp-ui-raised:#ffffff!important;--bp-ui-subdued:#edf0f3!important;--bp-ui-text:#26313c!important;--bp-ui-muted:#626e7b!important;--bp-ui-border:#d7dde3!important;--bp-ui-hover:#e4e9ee!important;--bp-accent:#4e751f!important;--bp-accent-soft:#e4ecd9!important}`;
    } catch {
    }
  }
  window.addEventListener("assetvault:appearance-changed", syncAppearance);
  frame.addEventListener("load", () => {
    syncAppearance();
    let text = "";
    try {
      text = frame.contentDocument?.body?.textContent || "";
    } catch {
      text = "";
    }
    if (!text.includes("artflow") && !frame.contentDocument?.querySelector("#root")) {
      notice.hidden = false;
      notice.innerHTML = "<b>\u753B\u5E03\u4EA7\u7269\u672A\u6784\u5EFA</b><span>\u8BF7\u5728 apps/artflow \u6267\u884C <code>npm run build</code>\uFF0C\u518D\u5728 apps/assetvault \u6267\u884C <code>npm run build:library</code>\u3002</span>";
      status("\u753B\u5E03\u4EA7\u7269\u672A\u6784\u5EFA", "error");
      return;
    }
    shieldContextMenu();
  });
  const shieldContextMenu = () => {
    try {
      const doc = frame.contentDocument;
      if (!doc || doc.__avContextShield) return;
      doc.__avContextShield = true;
      const invoke = window.__TAURI__?.core?.invoke;
      if (typeof invoke === "function") {
        disposeWindowDrag();
        disposeWindowDrag = bindCanvasWindowDrag(doc, () => invoke("desktop_window_action", { action: "drag-right" }));
      }
      doc.addEventListener("contextmenu", (event) => {
        const target = event.target;
        if (target?.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""]')) return;
        if (String(doc.getSelection?.() || "").trim()) return;
        event.preventDefault();
      });
    } catch {
    }
  };
  const post = (message) => {
    try {
      frame.contentWindow?.postMessage(message, "*");
    } catch {
    }
  };
  let hostStallObserver = null;
  const watchHostStalls = () => {
    if (hostStallObserver) return;
    const PO = window.PerformanceObserver;
    if (typeof PO !== "function") return;
    const supported = PO.supportedEntryTypes || [];
    const type = supported.includes("long-animation-frame") ? "long-animation-frame" : supported.includes("longtask") ? "longtask" : "";
    if (!type) return;
    const isLoaf = type === "long-animation-frame";
    let budget = 3, windowStart = performance.now();
    try {
      hostStallObserver = new PO((list) => {
        for (const entry of list.getEntries()) {
          const now = performance.now();
          if (now - windowStart >= 1e3) {
            budget = 3;
            windowStart = now;
          }
          if (budget <= 0) continue;
          budget -= 1;
          const blocking = isLoaf ? Number(entry.blockingDuration ?? entry.duration) : Number(entry.duration);
          post({
            type: "assetvault:host-long-frame",
            durationMs: Number(entry.duration) || 0,
            blockingMs: Number(blocking) || 0,
            ts: performance.timeOrigin + entry.startTime
          });
        }
      });
      hostStallObserver.observe({ type });
    } catch {
      hostStallObserver = null;
    }
  };
  watchHostStalls();
  const onHudKey = (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    if (String(event.key || "").toLowerCase() !== "p") return;
    event.preventDefault();
    event.stopPropagation();
    post({ type: "assetvault:command", command: "toggle-hud" });
  };
  window.addEventListener("keydown", onHudKey, true);
  const api = {
    frame,
    ready: () => ready,
    count: () => count,
    refresh: pull,
    openBoard(id) {
      return trackLoading(async () => {
        pendingBoard = id;
        await whenReady();
        await pull();
      }, "\u6B63\u5728\u52A0\u8F7D\u753B\u5E03\u2026");
    },
    /** 把资产引用铺到画布，按 200 条顺序发送并等待每一批的真实回执。 */
    async addAssets(list, dropClientPoint, placement) {
      if (!await whenReady()) {
        return {
          ok: false,
          count: 0,
          attempted: Array.isArray(list) ? list.length : 0,
          skipped: Array.isArray(list) ? list.length : 0,
          message: "\u753B\u5E03\u5C1A\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5"
        };
      }
      const refs = [];
      let unresolved = 0;
      for (const item of list || []) {
        const info = item && item.src ? item : resolve ? resolve(item && item.uid) : null;
        if (!info || !info.src) {
          unresolved++;
          continue;
        }
        const kind = info.kind === "video" || info.kind === "audio" ? info.kind : "image";
        const src = kind === "video" ? info.playbackSrc || info.videoUrl || info.play || info.src : kind === "audio" ? info.playbackSrc || info.audioUrl || info.play || info.src : info.src;
        if (!src) {
          unresolved++;
          continue;
        }
        refs.push({
          uid: item && item.uid || info.uid || "",
          src,
          thumbnailSrc: info.thumbnail || info.cover || "",
          mediumSrc: info.medium || "",
          originalSrc: info.original || "",
          pixelWidth: info.pixelWidth || info.width || 0,
          pixelHeight: info.pixelHeight || info.height || 0,
          name: info.name || info.title,
          kind,
          mimeType: info.mimeType
        });
      }
      if (!refs.length) {
        return {
          ok: false,
          count: 0,
          attempted: Array.isArray(list) ? list.length : 0,
          skipped: unresolved,
          message: "\u6CA1\u6709\u53EF\u53D1\u9001\u7684\u56FE\u7247\u3001\u89C6\u9891\u6216\u97F3\u9891\u5730\u5740"
        };
      }
      let count2 = 0, skipped = unresolved, duplicateCount = 0, boardName = "", message = "";
      const skippedReasons = [];
      let sequence = 0;
      for (let offset = 0; offset < refs.length; offset += IMPORT_BATCH_SIZE) {
        const batch = refs.slice(offset, offset + IMPORT_BATCH_SIZE);
        const requestId = `canvas-import-${Date.now()}-${++sequence}`;
        const result = await new Promise((resolve2) => {
          const timer = setTimeout(() => {
            importWaiters.delete(requestId);
            resolve2({
              ok: false,
              count: 0,
              attempted: batch.length,
              skipped: batch.length,
              message: "\u753B\u5E03\u5BFC\u5165\u54CD\u5E94\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u753B\u5E03\u662F\u5426\u4ECD\u5728\u8FD0\u884C"
            });
          }, IMPORT_TIMEOUT);
          importWaiters.set(requestId, { resolve: resolve2, timer });
          post({ type: "assetvault:import-refs", requestId, refs: batch, dropClientPoint, layout: placement?.layout });
        });
        if (result?.layout && placement) placement.layout = result.layout;
        count2 += Number(result?.count) || 0;
        skipped += Number(result?.skipped) || 0;
        duplicateCount += Number(result?.duplicateCount) || 0;
        boardName = result?.boardName || boardName;
        if (Array.isArray(result?.skippedReasons)) skippedReasons.push(...result.skippedReasons);
        if (!result?.ok) {
          message = result?.message || "\u753B\u5E03\u672A\u5B8C\u6210\u5BFC\u5165";
          break;
        }
      }
      return {
        ok: count2 > 0 && !message,
        count: count2,
        attempted: Array.isArray(list) ? list.length : refs.length,
        skipped,
        duplicateCount,
        boardName,
        skippedReasons: skippedReasons.slice(0, 8),
        message,
        layout: placement?.layout
      };
    },
    /** 缩放到刚好装下全部内容（Artflow 自带的适应算法）。 */
    fit() {
      post({ type: "assetvault:command", command: "fit" });
    },
    /** 用 Artflow 自带的瀑布流排列把画布上的元素重排。 */
    arrange() {
      post({ type: "assetvault:command", command: "arrange" });
    },
    /** 读回画布元素快照（调试与外部脚本用）。 */
    snapshot() {
      post({ type: "assetvault:command", command: "snapshot" });
    },
    /** 显示/隐藏性能监测 HUD（与画布内 Alt+P 同一入口）。 */
    toggleHud() {
      post({ type: "assetvault:command", command: "toggle-hud" });
    },
    destroy() {
      disposeWindowDrag();
      try {
        hostStallObserver?.disconnect();
      } catch {
      }
      hostStallObserver = null;
      window.removeEventListener("keydown", onHudKey, true);
      window.removeEventListener("assetvault:appearance-changed", syncAppearance);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", pull);
      window.removeEventListener("assetvault:board-changed", onBoardChange);
      clearInterval(pollTimer);
      clearTimeout(saveTimer);
      for (const waiter of importWaiters.values()) clearTimeout(waiter.timer);
      importWaiters.clear();
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.resolve(false);
      }
      waiters.clear();
      settleSavedWaiters(false);
      importedSources.clear();
      unavailableSources.clear();
      frame.remove();
      notice.remove();
    }
  };
  window.__avArtflow = api;
  return api;
}
export {
  bindCanvasWindowDrag,
  mountArtflow,
  upgradeCanvasRefs
};
