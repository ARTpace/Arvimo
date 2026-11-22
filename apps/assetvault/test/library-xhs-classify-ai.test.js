// AI 兜底层：只验「封闭标签、置信过滤、分批、JSON 容错」这几条硬约束。
import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyNotesWithAI} from '../server/xhs-classify-ai.mjs';

const album = (id, title) => ({id, title});
const note = (id, title) => ({noteId: id, title});

test('AI 只能从已有专辑名里选，闭集外的名字直接丢掉', async () => {
  const calls = [];
  const complete = async (messages, options) => {
    calls.push({messages, options});
    return {
      text: JSON.stringify({items: [
        {i: 1, album: '工具', confidence: 0.9},
        {i: 2, album: 'AI 神器', confidence: 0.95},
        {i: 3, album: '食', confidence: 0.4},
      ]}),
    };
  };
  const notes = [note('n1', 'codex神力'), note('n2', '一堆开源库'), note('n3', '随便看看')];
  const result = await classifyNotesWithAI({notes, albums: [album('a1', '工具'), album('a2', '食')], complete});
  assert.deepEqual(result.verdicts.map((item) => [item.noteId, item.albumName]), [['n1', '工具']]);
  assert.match(calls[0].messages[1].content, /工具/);
  assert.match(calls[0].messages[1].content, /只能从上面的专辑名里选/);
});

test('超过 20 条自动分批，最多看 60 条', async () => {
  let batches = 0;
  const complete = async () => {
    batches += 1;
    return {text: '```json\n{"items":[]}\n```'};
  };
  const notes = Array.from({length: 90}, (_, index) => note(`n${index}`, `标题 ${index}`));
  const result = await classifyNotesWithAI({notes, albums: [album('a1', '工具')], complete});
  assert.equal(result.used, 60);
  assert.equal(batches, 3);
});

test('模型返回坏了只记错误，不抛给整理流程', async () => {
  const complete = async () => ({text: '我不知道该怎么分'});
  const result = await classifyNotesWithAI({notes: [note('n1', '标题')], albums: [album('a1', '工具')], complete});
  assert.deepEqual(result.verdicts, []);
  assert.equal(result.error, '');
});

test('没接 AI 时明确报错，由调用方降级', async () => {
  await assert.rejects(() => classifyNotesWithAI({notes: [note('n1', 'x')], albums: [album('a1', '工具')], complete: null}), /还没有接入 AI/);
});
