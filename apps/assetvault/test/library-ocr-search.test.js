// 图内文字进入检索链的三个接点：默认字段、ocr: 限定字段、SQL 下推。
// 三条路径任何一条漏了，就会出现「同一句查询在 SQL 命中、在内存不命中」这种查不出来的 bug。
import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {fieldText} from '../server/library-query.mjs';
import {searchPredicate} from '../server/query-sql-search.mjs';
import {parseSearchExpression} from '../server/search-expression.mjs';
import {createLibraryDb} from '../server/library-db.mjs';

const a = 'a'.repeat(32);

const row = {name: '截图', author: '', platform: '', note: '', tags: [], searchTags: [], ocrText: '赛博朋克 霓虹 街道'};

test('图内文字参与默认全字段检索', () => {
  assert.match(fieldText(row, null), /霓虹/);
  assert.match(fieldText(row, undefined), /霓虹/);
});

test('ocr: 只看图内文字，不再回落到全字段', () => {
  assert.equal(fieldText(row, 'ocr'), '赛博朋克 霓虹 街道');
  assert.doesNotMatch(fieldText({...row, name: '别的标题', ocrText: ''}, 'ocr'), /别的标题/);
});

test('ocr: 能下推成 SQL，而不是整条退回内存', () => {
  const predicate = searchPredicate(parseSearchExpression('ocr:霓虹'));
  assert.ok(predicate, 'ocr: 应可下推');
  assert.match(predicate.sql, /ocr_text/);
});

test('纯文本查询的下推表达式包含图内文字列', () => {
  const predicate = searchPredicate(parseSearchExpression('霓虹'));
  assert.ok(predicate);
  assert.match(predicate.sql, /ocr_text/);
});

test('OCR 写进 FTS 正文后能被关键词检索命中', () => {
  const db = createLibraryDb({Database, file: ':memory:'});
  try {
    db.applyAssetOps([{op: 'asset:add', uid: a, model: {uid: a, name: '参考截图', platform: 'xiaohongshu'}}]);
    const row = db.all('SELECT rowid, name, author, platform, note, tags_text FROM assets WHERE uid = ?', [a])[0];
    // 与 ocr-index 的写入完全同一段 SQL：列 + FTS 正文必须一起改。
    const text = '赛博朋克夜景的提示词模板';
    db.run('UPDATE assets SET ocr_text = ? WHERE uid = ?', [text, a]);
    db.run('DELETE FROM assets_fts WHERE rowid = ?', [row.rowid]);
    db.run('INSERT INTO assets_fts (rowid, uid, body) VALUES (?, ?, ?)',
      [row.rowid, a, [row.name, row.author, row.platform, row.note, row.tags_text, text].filter(Boolean).join(' \u0001 ')]);
    const hits = db.searchAssetRows('赛博朋克', 10).map(hit => hit.uid);
    assert.deepEqual(hits, [a]);
    // 2 字中文低于 trigram 下限，只能走全量路径；这里确认它不会被误当成命中。
    assert.equal(db.searchAssetRows('霓虹', 10).length, 0);
  } finally {
    db.close();
  }
});
