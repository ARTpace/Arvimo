import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseHTML} from 'linkedom';
import {createSemanticSearch} from '../src/library/semantic-search.js';

test('enhanced search is default-on without a second toolbar toggle', () => {
  const {document, window} = parseHTML(`
    <html><body data-route="library">
      <section id="search-panel">
        <div class="global-search"><input id="asset-query" value=""></div>
      </section>
    </body></html>
  `);
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    CustomEvent: globalThis.CustomEvent,
  };
  Object.assign(globalThis, {
    document,
    window,
    CustomEvent: window.CustomEvent,
  });

  try {
    const state = {route: 'library'};
    const semantic = createSemanticSearch({$, state, renderGrid() {}, toast() {}});
    semantic.setup();

    assert.equal(semantic.enabled(), true);
    assert.equal(document.getElementById('semantic-toggle'), null);
    assert.match(document.getElementById('asset-query').placeholder, /描述你想要的/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }

  function $(selector) {
    return document.querySelector(selector);
  }
});

test('the main search action carries the integrated AI-search icon and labels', () => {
  const app = fs.readFileSync(new URL('../src/library/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes("icon('smart-search')"));
  assert.ok(app.includes('AI 语义增强已开启'));
  assert.ok(app.includes('AI 拆解已开启'));
});

test('semantic search leaves Enter submission to the shared search action', () => {
  const semantic = fs.readFileSync(new URL('../src/library/semantic-search.js', import.meta.url), 'utf8');
  assert.ok(!semantic.includes("addEventListener('keydown'"));
  assert.ok(semantic.includes('回车与点击都统一走表单提交'));
});
