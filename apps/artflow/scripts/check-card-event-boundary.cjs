require('./register-typescript.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isCardContentEvent, isCompactCard } = require('../utils/canvas-event-boundary.ts');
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
      assert.equal(isCardContentEvent({ target, ctrlKey, nativeEvent: { composedPath: () => [target] } }, true), selected);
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
assert.equal(isCardContentEvent({ target: node(true, ['input'], card) }, true), false);
assert.match(read('components/CanvasElement.tsx'), /\(!isSelected \|\| compactCard\) && \(\s*<rect data-card-selection-hit/);
assert.match(read('hooks/useCanvasInteractions.ts'), /if \(e.button === 0 && selectionHit\)/);
assert.match(read('index.css'), /not\(\[data-card-selected="true"\]\)/);
assert.match(read('components/MainCanvas.tsx'), /onDoubleClickCapture=\{handleCanvasDoubleClick\}/);
assert.match(read('components/MainCanvas.tsx'), /const startedOnHit = !!ownerId && focusHitRef.current === ownerId/);
assert.match(read('components/MainCanvas.tsx'), /if \(!startedOnHit && !selectionHit && isCardContentEvent\(event\)\) return/);
assert.match(read('App.tsx'), /setSelectedElementIds\(\[id\]\);\s*zoomToBounds\(bounds, \{ animated: true, minZoom: 0.02 \}\)/);
console.log('card-event-boundary: selection, screen-size hysteresis and transparent hit layer checks passed');
