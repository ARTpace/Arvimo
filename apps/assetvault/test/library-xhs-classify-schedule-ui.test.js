import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {mountXhsClassifySchedule} from '../src/library/xhs-classify-schedule-ui.js';

const flush = async () => { for (let i = 0; i < 4; i += 1) await new Promise(setImmediate); };

test('关闭时只留状态行；拨开关即自动保存，开启后可手动检查新增', async t => {
  const {document} = parseHTML('<html><body><main></main></body></html>');
  const calls = [];
  let settings = {enabled: false, time: '09:00', intervalHours: 0, message: '定时整理已关闭'};
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const input = options.body ? JSON.parse(options.body) : null;
    if (input) calls.push(input);
    if (input?.action === 'check') return {ok: true, json: async () => ({...settings, baseline: true, message: '已建立收藏基线'})};
    if (input) settings = {...settings, ...input, message: '已保存'};
    return {ok: true, json: async () => settings};
  });
  mountXhsClassifySchedule(document.querySelector('main'));
  await flush();
  assert.equal(calls.length, 0, '读取设置不该走 POST');
  assert.equal(document.querySelector('[data-sched-body]').hasAttribute('hidden'), true, '关闭时参数区收起');
  assert.equal(document.querySelector('[data-check]').disabled, true);
  assert.equal(document.querySelector('[data-cycle]').textContent, '已关闭');

  // 没有「保存设置」按钮：拨开关就是一次保存。
  document.querySelector('[data-enabled]').checked = true;
  document.querySelector('[data-enabled]').onchange();
  await flush();
  assert.deepEqual(calls.at(-1), {enabled: true, time: '09:00', intervalHours: 0});
  assert.equal(document.querySelector('[data-sched-body]').hasAttribute('hidden'), false, '开启后展开参数');
  assert.equal(document.querySelector('[data-check]').disabled, false);

  await document.querySelector('[data-check]').onclick();
  await flush();
  assert.match(document.querySelector('[data-status]').textContent, /建立收藏基线/);
});

test('按间隔：切分段即保存，拖小时数松手再保存，时间行收起', async t => {
  const {document} = parseHTML('<html><body><main></main></body></html>');
  const calls = [];
  let settings = {enabled: true, time: '09:00', intervalHours: 0, message: '定时整理已开启'};
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const input = options.body ? JSON.parse(options.body) : null;
    if (input) { calls.push(input); settings = {...settings, ...input, message: '已保存'}; }
    return {ok: true, json: async () => settings};
  });
  mountXhsClassifySchedule(document.querySelector('main'));
  await flush();
  assert.equal(document.querySelector('[data-time-row]').hasAttribute('hidden'), false, '每天模式显示时间');

  document.querySelector('[data-mode-btn="interval"]').onclick();
  await flush();
  assert.deepEqual(calls.at(-1), {enabled: true, time: '09:00', intervalHours: 4}, '切到按间隔用默认 4 小时立刻落库');
  assert.equal(document.querySelector('[data-time-row]').hasAttribute('hidden'), true);
  assert.equal(document.querySelector('[data-time]').hasAttribute('disabled'), true);

  document.querySelector('[data-hours]').value = '2';
  document.querySelector('[data-hours]').onchange();
  await flush();
  assert.deepEqual(calls.at(-1), {enabled: true, time: '09:00', intervalHours: 2});
  assert.equal(document.querySelector('[data-hours-value]').textContent, '2');
  assert.match(document.querySelector('[data-cycle]').textContent, /每隔 2 小时/);
});
