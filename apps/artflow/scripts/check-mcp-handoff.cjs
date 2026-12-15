// MCP 设置“复制给 AI”的最小 UI 契约：保留原有复制配置入口，同时新增一键复制交接文本。
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
require('./register-typescript.cjs');
const { copyTextToClipboard } = require('../utils/clipboard.ts');

function documentStub({ clipboard, copied = true, modal = false } = {}) {
  const calls = [];
  const container = { appendChild: input => calls.push(['append', input.value]) };
  const focus = {
    closest: selector => { assert.equal(selector, 'dialog[open]'); return modal ? container : null; },
    focus: () => calls.push(['restore']),
  };
  const doc = {
    defaultView: { navigator: { clipboard } },
    activeElement: focus,
    body: modal ? { appendChild: () => assert.fail('copy input must stay inside the modal') } : container,
    createElement: tag => {
      assert.equal(tag, 'textarea');
      return { style: {}, focus: () => calls.push(['focus']), select: () => calls.push(['select']), remove: () => calls.push(['remove']) };
    },
    execCommand: command => { assert.equal(command, 'copy'); calls.push(['copy']); return copied; },
  };
  return { doc, calls };
}

const main = async () => {
  const headless = await fs.readFile(path.join(__dirname, '../builtin-plugins/headless/index.tsx'), 'utf8');
  assert.match(headless, /复制给 AI|Copy for AI/);
  assert.match(headless, /api\/local\/mcp-handoff/);
  assert.match(headless, /const ownerDocument = event\.currentTarget\.ownerDocument/);
  assert.match(headless, /copyTextToClipboard\(data\.text, ownerDocument\)/);
  assert.match(headless, /copyConfig\(item\.id, event\.currentTarget\.ownerDocument\)/);
  assert.match(headless, /copyTextToClipboard\(config, ownerDocument\)/);
  assert.doesNotMatch(headless, /navigator\.clipboard/);
  assert.match(headless, /setManualCopy\(data\.text\)/);
  assert.match(headless, /setManualCopy\(config\)/);
  assert.match(headless, /复制配置|Copy config/);
  assert.match(headless, /integrated && <button/);
  assert.match(headless, /!integrated && <div/);
  assert.match(headless, /Arvimo MCP 支持素材搜索、画板管理、选区排版/);
  assert.match(headless, /const stopRuntime = startCanvasRuntimeTransport\(ctx\)/);

  const text = 'MCP 配置\n{"mcpServers":{"assetvault":{}}}';
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get() { throw new Error('wrong iframe navigator'); } });
  try {
    const clipboard = { async writeText(value) { assert.equal(this, clipboard); assert.equal(value, text); } };
    const focused = documentStub({ clipboard });
    await copyTextToClipboard(text, focused.doc);
    assert.deepEqual(focused.calls, []);

    const denied = documentStub({ clipboard: { async writeText() { throw new Error('Document is not focused'); } }, modal: true });
    await copyTextToClipboard(text, denied.doc);
    assert.deepEqual(denied.calls, [['append', text], ['focus'], ['select'], ['copy'], ['remove'], ['restore']]);

    const legacy = documentStub();
    await copyTextToClipboard(text, legacy.doc);
    assert.deepEqual(legacy.calls.at(-1), ['restore']);

    const unavailable = documentStub({ copied: false });
    await assert.rejects(copyTextToClipboard(text, unavailable.doc), /Clipboard unavailable/);
    assert.deepEqual(unavailable.calls.slice(-2), [['remove'], ['restore']]);

    const throws = documentStub();
    throws.doc.execCommand = () => { throw new Error('copy denied'); };
    await assert.rejects(copyTextToClipboard(text, throws.doc), /copy denied/);
    assert.deepEqual(throws.calls.slice(-2), [['remove'], ['restore']]);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  }
  console.log('MCP handoff: owner-document clipboard, modal fallback, failure cleanup and both copy entries passed.');
};
main().catch(error => { console.error(error); process.exit(1); });
