require('./register-typescript.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isFocusableCard, isCardFocusTarget, resolveCardFocusTarget, isCardContentEvent, isCompactCard, findCanvasScroller, routeCanvasWheel, bindCanvasFrameInput } = require('../utils/canvas-event-boundary.ts');
const owner = (width = 300, height = 200, selected = true) => {
  const attrs = { 'data-card-selected': String(selected) };
  return { getBoundingClientRect: () => ({ width, height }), querySelector: () => null,
    getAttribute: key => attrs[key], setAttribute: (key, value) => { attrs[key] = value; },
    resize: (w, h) => { width = w; height = h; } };
};
const node = (selected, selectors = ['.bp-canvas-card'], card = owner(300, 200, selected)) => ({
  closest: selector => selector === '[data-card-event-owner]'
    ? selected === null ? null : card
    : selectors.some(match => selector.split(', ').includes(match)) ? {} : null,
});
for (const selected of [false, true]) {
  for (const selectors of [['.bp-canvas-card'], ['input'], ['iframe'], ['[data-canvas-image]']]) {
    const target = node(selected, selectors);
    for (const ctrlKey of [false, true]) {
      assert.equal(findCanvasScroller({ target, ctrlKey }, 100), null);
    }
  }
}
assert.equal(isCardContentEvent({ target: node(false) }), false);
assert.equal(isCardContentEvent({ target: node(true) }), true);
assert.equal(isCardContentEvent({ target: node(true, ['.bp-canvas-card', '.bp-card-header']) }), false);
assert.equal(isCardContentEvent({ target: node(null, []) }, true), false);
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const card = owner(239, 200);
assert.equal(isCompactCard(card), true);
card.resize(249, 170);
assert.equal(isCompactCard(card), true);
card.resize(250, 170);
assert.equal(isCompactCard(card), false);
card.resize(240, 160);
assert.equal(isCompactCard(card), false);
card.resize(250, 159);
assert.equal(isCompactCard(card), true);
assert.equal(isCardContentEvent({ target: node(true, ['input'], card) }), false);
assert.match(read('components/CanvasElement.tsx'), /\(!isSelected \|\| compactCard\) && \(\s*<rect data-card-selection-hit/);
assert.match(read('hooks/useCanvasInteractions.ts'), /if \(e.button === 0 && selectionHit && selectionHit.closest\('\[data-card-event-owner\]'\)\?\.getAttribute\('data-card-selected'\) !== 'true'\)/);
assert.match(read('hooks/useCanvasInteractions.ts'), /const handleName = target.getAttribute\('data-handle'\)/);
assert.match(read('hooks/useCanvasInteractions.ts'), /interactionMode.current = `resize-\$\{handleName\}`/);
assert.match(read('App.tsx'), /\? \{ w: ref.pixelWidth!, h: ref.pixelHeight! \}/);
assert.match(read('App.tsx'), /probeImageSize\(ref.thumbnailSrc \|\| ref.mediumSrc \|\| ref.src\)/);
assert.match(read('index.css'), /not\(\[data-card-selected="true"\]\)/);
assert.match(read('components/MainCanvas.tsx'), /onDoubleClickCapture=\{handleCanvasDoubleClick\}/);
assert.match(read('components/MainCanvas.tsx'), /const startedOnHit = !!ownerId && focusHitRef.current === ownerId/);
assert.match(read('components/MainCanvas.tsx'), /isCardFocusTarget\(target, card\)/);
assert.match(read('App.tsx'), /!isFocusableCard\(card\)/);
assert.match(read('App.tsx'), /settleViewportGesture\(\);[\s\S]*?selectedElementIds.length !== 1[\s\S]*?toggleImageFocus\(id, bounds/);
for (const type of ['image', 'video', 'audio', 'model3d', 'comic', 'file', 'bookmark', 'font', 'plugin-node', 'markdown', 'code', 'reader', 'text', 'ext.custom', 'unknown-card']) {
  assert.equal(isFocusableCard({ type }), true, type);
  assert.equal(isCardFocusTarget(node(true, []), { type }), true, `${type} shell`);
  assert.equal(isCardFocusTarget(node(true, ['.bp-card-header']), { type }), true, `${type} header`);
  for (const control of ['button', 'input', 'textarea', 'select', 'a', '[contenteditable]:not([contenteditable="false"])', 'iframe', 'video', 'audio', '[role="button"]', '[data-handle]']) {
    assert.equal(isCardFocusTarget(node(true, [control]), { type }), false, `${type} ${control}`);
  }
}
for (const type of ['frame', 'shape', 'path', 'line', 'arrow', 'group']) assert.equal(isFocusableCard({ type }), false);
for (const type of ['markdown', 'code', 'reader', 'text']) {
  for (const body of ['[data-canvas-scroll]', '[data-text-card]', 'pre', 'code']) {
    assert.equal(isCardFocusTarget(node(true, [body]), { type }), false, `${type} body`);
  }
}
// Real focus resolver across first-hit overlay, selected content and a common
// owner dblclick target. Screen rects remain available with pointer-events:none.
const region = (selectors, left, top, right, bottom) => ({ ...node(true, selectors),
  getClientRects: () => [{ left, top, right, bottom }] });
const headerRegion = region(['.bp-card-header'], 0, 0, 300, 36);
const bodyRegion = region(['[data-canvas-scroll]'], 0, 36, 300, 180);
const buttonRegion = region(['button'], 270, 0, 300, 36);
const focusOwner = { querySelectorAll: () => [headerRegion, buttonRegion, bodyRegion],
  closest: () => focusOwner };
const focusHit = { closest: selector => selector === '[data-card-event-owner]' ? focusOwner
  : selector === '[data-card-selection-hit]' ? focusHit : null };
for (const target of [focusHit, focusOwner]) {
  for (const type of ['markdown', 'code', 'reader']) {
    assert.equal(isCardFocusTarget(resolveCardFocusTarget(target, 100, 18), { type }), true);
    assert.equal(isCardFocusTarget(resolveCardFocusTarget(target, 100, 80), { type }), false);
    assert.equal(isCardFocusTarget(resolveCardFocusTarget(target, 280, 18), { type }), false);
  }
}
assert.match(read('components/CanvasElement.tsx'), /data-card-event-owner=\{isFocusableCard\(element\)/);
assert.match(read('components/CanvasElement.tsx'), /isFocusableCard\(element\) && \(!isSelected \|\| compactCard\)/);
assert.doesNotMatch(read('components/MainCanvas.tsx'), /element.type === 'image'\)\) return/);
// Real shared routing, with DOM geometry/style doubles (no browser/UI).
const scrollOwner = owner();
const scroll = { scrollTop: 50, scrollHeight: 300, clientHeight: 100, parentElement: null,
  getAttribute: () => null,
  closest: selector => selector === '[data-card-event-owner]' ? scrollOwner
    : selector === '.bp-canvas-card, [data-canvas-card-shell]' ? {} : null,
  ownerDocument: { defaultView: { getComputedStyle: () => ({ overflowY: 'auto' }) } } };
for (const [top, delta, ctrl, consumes] of [[50, 20, false, true], [0, -20, false, true],
  [200, 20, false, true], [0, 20, false, true], [200, -20, false, true], [50, 20, true, false]]) {
  scroll.scrollTop = top;
  let canvas = 0, cancelled = 0, stopped = 0;
  routeCanvasWheel({ target: scroll, deltaY: delta, deltaMode: 0, ctrlKey: ctrl,
    preventDefault: () => cancelled++, stopPropagation: () => stopped++ }, () => canvas++);
  assert.equal(canvas, consumes ? 0 : 1);
  assert.equal(scroll.scrollTop, consumes ? Math.max(0, Math.min(200, top + delta)) : top);
  assert.equal(cancelled, 1); assert.equal(stopped, 1);
}
scroll.scrollHeight = 100;
assert.equal(findCanvasScroller({ target: scroll }, 20), null, 'no overflow belongs to canvas');
scroll.scrollHeight = 300;
// Selection overlays obey the same selected-card prerequisite as direct targets.
scroll.scrollTop = 50;
scroll.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 100 });
const overlayOwner = scrollOwner;
overlayOwner.querySelectorAll = () => [scroll];
const overlay = { closest: selector => selector === '[data-card-event-owner]' ? overlayOwner
  : selector === '[data-card-selection-hit]' ? {} : null, parentElement: overlayOwner };
assert.equal(findCanvasScroller({ target: overlay, clientX: 50, clientY: 50 }, 20), scroll);
assert.equal(findCanvasScroller({ target: overlay, clientX: 150, clientY: 50 }, 20), null);
for (const selected of [false, true, false, true]) {
  scrollOwner.setAttribute('data-card-selected', String(selected));
  for (const target of [scroll, overlay]) {
    for (const ctrlKey of [false, true]) {
      for (const [top, deltaY] of [[50, 20], [0, -20], [200, 20]]) {
        scroll.scrollTop = top;
        let camera = 0;
        routeCanvasWheel({ target, clientX: 50, clientY: 50, ctrlKey, deltaY, deltaMode: 0,
          preventDefault() {}, stopPropagation() {} }, () => camera++);
        const content = selected && !ctrlKey;
        assert.equal(camera, content ? 0 : 1, 'selected state gates direct/overlay content ownership');
        assert.equal(scroll.scrollTop, content ? Math.max(0, Math.min(200, top + deltaY)) : top);
      }
    }
  }
}
// Nested explicit regions own input even without overflow, including beneath overlays.
const inner = { ...scroll, parentElement: scroll, scrollTop: 0, scrollHeight: 100,
  hasAttribute: key => key === 'data-canvas-scroll', contains: () => false };
scroll.contains = child => child === inner;
overlayOwner.querySelectorAll = () => [scroll, inner];
for (const top of [0, 200]) {
  scroll.scrollTop = top;
  assert.equal(findCanvasScroller({ target: inner }, -20), inner);
  assert.equal(findCanvasScroller({ target: overlay, clientX: 50, clientY: 50 }, 20), inner);
}
let outsideCamera = 0;
routeCanvasWheel({ target: overlay, clientX: 150, clientY: 50, deltaY: 20,
  preventDefault() {}, stopPropagation() {} }, () => outsideCamera++);
assert.equal(outsideCamera, 1);
assert.match(read('components/cards/MarkdownCanvasCard.tsx'), /<textarea data-canvas-scroll/);
const editable = { ...inner, hasAttribute: () => false, scrollHeight: 300 };
assert.equal(findCanvasScroller({ target: editable }, -20), editable, 'editable overflow owns input at top');
const fixedTouchTarget = { ...inner, ownerDocument: { elementFromPoint: () => node(null, []) } };
assert.equal(findCanvasScroller({ target: fixedTouchTarget, clientX: 150, clientY: 50 }), null,
  'fixed touch target must release ownership when the pointer leaves');
// A same-origin 3D iframe has its own event tree; forwarding maps screen coordinates.
const listeners = new Map(); const forwarded = [];
const frameTarget = { clientWidth: 100, clientHeight: 100,
  contentDocument: { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) },
  getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 200 }),
  dispatchEvent: event => forwarded.push(event) };
global.WheelEvent = class { constructor(type, init) { Object.assign(this, init); this.type = type; } };
global.Touch = class { constructor(init) { Object.assign(this, init); } };
global.TouchEvent = global.WheelEvent;
const unbindFrame = bindCanvasFrameInput(frameTarget);
listeners.get('wheel')({ clientX: 5, clientY: 10, deltaX: 0, deltaY: 50, deltaMode: 0, ctrlKey: true,
  preventDefault() {}, stopPropagation() {} });
assert.equal(forwarded[0].clientX, 20); assert.equal(forwarded[0].clientY, 40); assert.equal(forwarded[0].ctrlKey, true);
listeners.get('touchstart')({ type: 'touchstart', touches: [{ identifier: 1, clientX: 0, clientY: 0 },
  { identifier: 2, clientX: 50, clientY: 0 }], changedTouches: [], preventDefault() {}, stopPropagation() {} });
assert.equal(forwarded[1].touches[1].clientX, 110);
unbindFrame(); assert.equal(listeners.size, 0);
assert.match(read('components/cards/Model3DCanvasCard.tsx'), /bindCanvasFrameInput\(frame.current\)/);
assert.match(read('components/MainCanvas.tsx'), /routeCanvasWheel\(event/);
assert.match(read('components/MainCanvas.tsx'), /addEventListener\('touchstart', start, \{ passive: false, capture: true \}\)/);
assert.match(read('App.tsx'), /handleTouchStart=\{handleTouchStart\}/);
for (const file of ['components/cards/MarkdownCanvasCard.tsx', 'components/cards/CodeCanvasCard.tsx',
  'capabilities/formats-book/ReaderCanvasCard.tsx']) assert.match(read(file), /data-canvas-scroll/);
// Execute the real hook with inert React hooks, actual drag store and geometry.
// No DOM/browser: effects do not run; window capture is counted by entry stubs.
const React = require('react');
const originals = {};
for (const [key, value] of Object.entries({ useRef: value => ({ current: value }),
  useCallback: fn => fn, useMemo: fn => fn(), useState: value => [value, () => {}],
  useEffect: () => {}, useSyncExternalStore: (_subscribe, snapshot) => snapshot() })) {
  originals[key] = React[key]; React[key] = value;
}
let frame;
global.requestAnimationFrame = fn => { frame = fn; return 1; };
global.cancelAnimationFrame = () => {};
const ts = require('typescript');
// Execute the actual MainCanvas capture handlers, including browser retargeting
// after the first mousedown removes the unselected-card overlay.
const mainSource = read('components/MainCanvas.tsx');
const captures = mainSource.slice(mainSource.indexOf('    const focusHitRef ='), mainSource.indexOf('    const inputHandlersRef ='));
const doubleClick = mainSource.slice(mainSource.indexOf('    const handleCanvasDoubleClick ='), mainSource.indexOf('    const toolbarKernel ='));
const captureFactory = new Function('useRef', 'svgRef', 'elements', 'isCardFocusTarget', 'resolveCardFocusTarget',
  'isCardContentEvent', 'focusCard', `const activeTool='select', croppingState=null, editingElement=null,
  isActivePresentation=false, handleMouseDown=()=>{}, windowMove={}, handleAltDragOutCapture=()=>{};
  ${ts.transpileModule(captures + doubleClick, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}
  return { down:handleCanvasDownCapture, double:handleCanvasDoubleClick };`);
for (const type of ['markdown', 'code', 'reader', 'text', 'video', 'audio', 'model3d', 'comic', 'file', 'bookmark', 'font', 'plugin-node', 'ext.test', 'unknown']) {
  const id = `card-${type}`;
  const cardOwner = { ...focusOwner, getAttribute: () => id,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 200 }) };
  cardOwner.closest = () => cardOwner;
  const header = { ...headerRegion, closest: selector => selector === '[data-card-event-owner]' ? cardOwner
    : selector.split(', ').includes('.bp-card-header') ? headerRegion : null };
  cardOwner.querySelectorAll = () => [header];
  const hit = { closest: selector => selector === '[data-card-event-owner]' ? cardOwner
    : selector === '[data-card-selection-hit]' ? hit : null };
  const svg = { closest: () => null, querySelectorAll: () => [cardOwner] };
  const calls = [];
  const handlers = captureFactory(value => ({ current: value }), { current: svg }, [{ id, type }],
    isCardFocusTarget, resolveCardFocusTarget, () => false, value => calls.push(value));
  const event = (target, detail) => ({ target, detail, button: 0, clientX: 100, clientY: 18,
    preventDefault() {}, stopPropagation() {} });
  handlers.down(event(hit, 1));
  handlers.down(event(header, 2));
  handlers.double(event(svg, 2));
  handlers.down(event(header, 1));
  handlers.down(event(header, 2));
  handlers.double(event(header, 2));
  assert.deepEqual(calls, [id, id], `${type}: first overlay/header and second selected header both focus`);
}
const source = read('hooks/useCanvasInteractions.ts');
// Expose only existing entry points, disabling native listener setup in Node.
const instrumented = source.replace('        handleTouchEnd,', `        handleTouchEnd,
        processMouseMove,`)
  .replace('            beginGlobalMouseDrag();', '            globalThis.__mouseDragStarts++;');
const Module = require('node:module');
const filename = path.join(__dirname, '../hooks/useCanvasInteractions.ts');
const mod = new Module(filename, module); mod.filename = filename;
mod.paths = Module._nodeModulePaths(path.dirname(filename));
mod._compile(ts.transpileModule(instrumented, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText, filename);
const { createCanvasDragSessionStore, DRAG_MOVED_MIN_SCREEN_PX } = require('../utils/drag-session-store.ts');
const { useCanvasInteractions } = mod.exports;
for (const selected of [false, true]) {
  for (const distance of [0, DRAG_MOVED_MIN_SCREEN_PX / 2, 40]) {
    const moved = distance === 40;
    const store = createCanvasDragSessionStore();
    let elements = [{ id: 'image', type: 'image', x: 0, y: 0, width: 300, height: 200, rotation: 0 }];
    let selections = 0, commits = 0;
    global.__mouseDragStarts = 0;
    const api = useCanvasInteractions({ elements, selectedElementIds: selected ? ['image'] : [],
      activeTool: 'select', zoom: 1, panOffset: { x: 0, y: 0 },
      getCanvasPoint: (x, y) => ({ x, y }),
      svgRef: { current: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } },
      drawingOptions: {}, dragSessionStore: store,
      setSelectedElementIds: () => selections++, setIsInteracting: () => {},
      setAlignmentGuides: () => {}, setSelectionBox: () => {}, setLassoPath: () => {},
      setRotateDialPoint: () => {},
      setElements: () => {}, commitAction: fn => { commits++; elements = fn(elements); },
    });
    const card = owner(200, 120, selected);
    const hit = { closest: selector => selector === '[data-id]' ? { getAttribute: () => 'image' } : card };
    const target = { getAttribute: () => null, closest: selector =>
      selector === '[data-card-selection-hit]' ? hit : selector === '[data-id]' ? { getAttribute: () => 'image' }
        : selector === '[data-card-event-owner]' ? card : null };
    api.handleMouseDown({ target, clientX: 0, clientY: 0, button: 0, detail: 1,
      nativeEvent: { type: 'mousedown' }, preventDefault() {}, stopPropagation() {} });
    assert.equal(selections, selected ? 0 : 1);
    assert.equal(global.__mouseDragStarts, 1, 'same press must attach the existing move/up session once');
    assert.equal(store.isActive(), true);
    api.processMouseMove({ clientX: distance, clientY: 0 });
    if (!selected && !moved) assert.deepEqual(store.getSnapshot().offset, { x: 0, y: 0 });
    api.handleMouseUp();
    assert.equal(store.isActive(), false);
    if (moved) assert.equal(elements[0].x, 40, 'first press must move the card without a second down');
    if (!selected && !moved) { assert.equal(commits, 0); assert.equal(elements[0].x, 0); }
  }
}
// Exercise the actual hook camera entry for selected images, blank canvas and pinch.
for (const target of [node(true, ['[data-canvas-image]']), node(false, ['[data-canvas-image]']), node(null, [])]) {
  let camera = { zoom: 1, panOffset: { x: 0, y: 0 } };
  const api = useCanvasInteractions({ elements: [], selectedElementIds: [], activeTool: 'select', zoom: 1,
    getCanvasPoint: (x, y) => ({ x, y }), drawingOptions: {},
    setSelectedElementIds() {}, setIsInteracting() {}, setSelectionBox() {}, setLassoPath() {},
    setAlignmentGuides() {}, setRotateDialPoint() {},
    panOffset: camera.panOffset, wheelAction: 'zoom', setIsViewportGesture() {},
    svgRef: { current: { parentElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) } } },
    viewportStore: { beginInteraction() {}, endInteraction() {}, getLive: () => camera,
      getTarget: () => camera, setSmoothTarget: next => { camera = next; } } });
  const wheel = { target, deltaY: 100, deltaX: 0, deltaMode: 0, clientX: 0, clientY: 0 };
  routeCanvasWheel({ ...wheel, preventDefault() {}, stopPropagation() {} }, api.handleWheel);
  frame(); assert.ok(camera.zoom < 1, 'image/blank wheel must zoom canvas');
  api.handleWheel({ ...wheel, target: scroll, ctrlKey: true }); frame();
  assert.ok(camera.zoom < 1, 'ctrl-wheel over content must zoom');
  const before = camera.zoom;
  const touchEvent = touches => ({ target, touches, preventDefault() {}, stopPropagation() {} });
  api.handleTouchStart(touchEvent([{ clientX: 0, clientY: 0 }, { clientX: 100, clientY: 0 }]));
  api.handleTouchMove(touchEvent([{ clientX: 0, clientY: 0 }, { clientX: 120, clientY: 0 }]));
  frame(); assert.ok(Math.abs(camera.zoom / before - 1.2) < 1e-8, 'touch pinch reuses camera wheel pipeline');
  api.handleTouchEnd(touchEvent([]));
  scroll.scrollTop = 50;
  const scrollTouch = y => ({ target: scroll, touches: [{ clientX: 0, clientY: y }], preventDefault() {}, stopPropagation() {} });
  scrollOwner.setAttribute('data-card-selected', 'false');
  api.handleTouchStart(scrollTouch(100));
  scrollOwner.setAttribute('data-card-selected', 'true');
  api.handleTouchMove(scrollTouch(80));
  assert.equal(scroll.scrollTop, 50, 'unselected single finger must not scroll content');
  api.handleTouchEnd(touchEvent([]));
  scrollOwner.setAttribute('data-card-selected', 'true');
  api.handleTouchStart(scrollTouch(100)); api.handleTouchMove(scrollTouch(80));
  assert.equal(scroll.scrollTop, 70, 'single finger scrolls actual content');
  for (const [top, start, end] of [[0, 80, 100], [200, 100, 80]]) {
    scroll.scrollTop = top;
    const beforeTouch = camera.zoom;
    api.handleTouchEnd(touchEvent([]));
    api.handleTouchStart(scrollTouch(start)); api.handleTouchMove(scrollTouch(end));
    assert.equal(scroll.scrollTop, top, 'touch boundary clamps without changing owner');
    assert.equal(camera.zoom, beforeTouch, 'touch boundary must not zoom canvas');
  }
  const beforeExit = camera.zoom;
  const outside = { ...node(null, []), getAttribute: () => null };
  scroll.ownerDocument.elementFromPoint = () => outside;
  api.handleTouchMove(scrollTouch(150));
  delete scroll.ownerDocument.elementFromPoint;
  assert.equal(camera.zoom, beforeExit, 'leaving content resumes ordinary drag without zoom');
  api.handleTouchEnd(touchEvent([]));
}
// Real presentation hook and viewport store: no timers or browser UI required.
const { usePresentation } = require('../hooks/usePresentation.ts');
const { createCanvasViewportStore } = require('../utils/viewport-store.ts');
const initial = { zoom: 0.731, panOffset: { x: -123.456, y: 789.123 } };
const viewport = createCanvasViewportStore({ initial, onCommit() {} });
const presentation = usePresentation([], initial.zoom, initial.panOffset, () => {}, viewport);
presentation.svgRef.current = { parentElement: { getBoundingClientRect: () => ({ width: 1000, height: 800 }) } };
const firstBounds = { x: 100, y: 200, width: 200, height: 100 };
const secondBounds = { x: -500, y: 600, width: 400, height: 300 };
let scheduled = 0;
global.requestAnimationFrame = () => { scheduled++; return 1; };
viewport.setSmoothTarget({ zoom: 1.25, panOffset: { x: 33.3, y: -44.4 } });
const settled = structuredClone(viewport.getTarget());
presentation.toggleImageFocus('a', firstBounds, 'board');
assert.equal(scheduled, 0, 'focus never schedules the 600ms animation');
assert.deepEqual(viewport.getLive(), { zoom: 4.5, panOffset: { x: -400, y: -725 } });
assert.equal(viewport.isTransient(), false);
for (const type of ['video', 'audio', 'model3d', 'comic', 'file']) presentation.toggleImageFocus(type, secondBounds, 'board');
presentation.toggleImageFocus('b', secondBounds, 'board');
assert.equal(viewport.getLive().zoom, 2.25);
presentation.toggleImageFocus('b', secondBounds, 'board');
assert.deepEqual(viewport.getLive(), settled, 'switching images retains the original settled snapshot');
assert.deepEqual(viewport.getTarget(), settled);
viewport.setTransient(initial); viewport.endInteraction();
presentation.toggleImageFocus('a', firstBounds, 'board');
presentation.toggleImageFocus('a', firstBounds, 'board');
assert.deepEqual(viewport.getLive(), initial, 'third focus captures the new viewport after clearing');
presentation.toggleImageFocus('a', firstBounds, 'board');
presentation.toggleImageFocus('a', firstBounds, 'other-board');
presentation.toggleImageFocus('a', firstBounds, 'other-board');
assert.equal(viewport.getLive().zoom, 4.5, 'different board does not restore an old board snapshot');
presentation.toggleImageFocus('a', firstBounds, 'board');
assert.deepEqual(viewport.getLive(), initial, 'returning to a board restores its own original snapshot');
assert.equal(scheduled, 0);
viewport.dispose();
for (const [key, value] of Object.entries(originals)) React[key] = value;
assert.match(source, /if \(isCardContentEvent\(e\)\) \{/);
assert.match(read('components/MainCanvas.tsx'), /event.detail >= 2/);
assert.match(source, /handleMouseDown\(\{[\s\S]*?clientX: touch.clientX/);
console.log('card-event-boundary: stable region routing, image/blank zoom, ctrl/pinch, touch boundaries/exit, drag, controls and handles checks passed');

// Execute the production reference-placement body with synthetic media/store boundaries.
(async () => {
  const ts = require('typescript');
  const app = read('App.tsx');
  const start = app.indexOf('importReferences: async (refs:');
  const end = app.indexOf('            snapshot:', start);
  const callback = app.slice(start, end).trim().replace(/^importReferences: /, '').replace(/,$/, '');
  const js = ts.transpile(`const importRefs = ${callback};`, {target: ts.ScriptTarget.ES2022});
  const nodes = [];
  let active = 'board';
  const state = {ensureActiveBoard() {}, getSnapshot: () => ({activeBoardId:active, boards:[{id:active,name:'board',elements:nodes}]})};
  let id = 0;
  const fn = new Function('documentState','generateId','getCanvasScreenRect','svgRef','getCanvasPoint','probeVideoSize','probeAudioDuration','probeImageSize','guessMimeFromSrc','addElementsWithParenting','setSelectedElementIds', `${js}; return importRefs;`)(
    state, () => String(++id), () => null, {current:null}, () => ({x:999,y:999}),
    async () => ({w:640,h:480}), async () => 1, async () => ({w:320,h:240}), () => 'image/png',
    added => nodes.push(...added), () => {});
  const ref = uid => ({uid,src:uid,pixelWidth:320,pixelHeight:240});
  const first = await fn([ref('one')], {x:10,y:20});
  const second = await fn([ref('two'),ref('three')], {x:900,y:900}, first.layout);
  assert.deepEqual(nodes.map(n => [n.x,n.y]), [[10,20],[362,20],[714,20]]);
  nodes.push({x:second.layout.cursorX,y:20,width:320,height:240});
  await fn([ref('four')], {x:0,y:0}, second.layout);
  assert.equal(nodes.at(-1).y,292, 'new card avoids concurrently inserted node');
  active = 'other';
  await assert.rejects(fn([ref('five')], undefined, second.layout), /画板已切换/);
  console.log('reference-placement: production callback continues source order, world anchor and collision avoidance; board switch rejected');
})().catch(error => {console.error(error);process.exitCode=1;});
