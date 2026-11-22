import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {setupDialogBackdropDismiss} from '../src/library/dismiss-outside.js';

function mount(html) {
  const {document, window} = parseHTML(`<html><body>${html}</body></html>`);
  globalThis.Event = window.Event;
  const rect = (left, top, width, height) => ({left, top, right: left + width, bottom: top + height, width, height});
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.getBoundingClientRect = () => rect(100, 100, 300, 200);
  });
  setupDialogBackdropDismiss(document);
  return document;
}

function click(doc, target, x, y) {
  const event = new Event('click', {bubbles: true, cancelable: true});
  event.clientX = x;
  event.clientY = y;
  target.dispatchEvent(event);
  return event;
}

test('点弹窗盒子外的遮罩会关掉它，点盒子里的留白和内容都不关', () => {
  const doc = mount('<dialog open id="a"><button id="inside">ok</button></dialog>');
  const dialog = doc.getElementById('a');

  click(doc, dialog, 40, 40);
  assert.equal(dialog.hasAttribute('open'), false);

  dialog.setAttribute('open', '');
  click(doc, dialog, 200, 150);
  assert.equal(dialog.hasAttribute('open'), true, '盒子里的留白不算点外面');

  click(doc, doc.getElementById('inside'), 40, 40);
  assert.equal(dialog.hasAttribute('open'), true, '点内容不关');
});

test('只有最上层那个弹窗会被关，嵌在里面的小窗关掉不动父窗', () => {
  const doc = mount('<dialog open id="parent"></dialog><dialog open id="child"></dialog>');
  const parent = doc.getElementById('parent');
  const child = doc.getElementById('child');

  click(doc, parent, 40, 40);
  assert.equal(parent.hasAttribute('open'), true);
  assert.equal(child.hasAttribute('open'), true);

  click(doc, child, 40, 40);
  assert.equal(child.hasAttribute('open'), false);
  assert.equal(parent.hasAttribute('open'), true);
});

test('data-stay-open 的弹窗不响应遮罩点击，正在保存的弹窗能用 cancel 拦下', () => {
  const doc = mount('<dialog open id="locked" data-stay-open></dialog><dialog open id="saving"><button id="row">行</button></dialog>');
  const locked = doc.getElementById('locked');
  const saving = doc.getElementById('saving');

  click(doc, locked, 40, 40);
  assert.equal(locked.hasAttribute('open'), true);

  saving.addEventListener('cancel', (event) => event.preventDefault());
  click(doc, saving, 40, 40);
  assert.equal(saving.hasAttribute('open'), true);
});
