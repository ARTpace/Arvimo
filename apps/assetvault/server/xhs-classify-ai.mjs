// 「用 AI 判断剩下的笔记」：只做选择题，不做创作。
//
// 输入是规则没定下来的笔记 + 你已有的专辑名；输出是「这条属于哪个专辑」，或「都不像」。
// 三条纪律：
//   1. 专辑名是封闭集合，模型只能从里面挑，不能自己命名；
//   2. 拿不准必须返回空，宁可留待定，也不硬塞；
//   3. 一次最多 60 条、每批 20 条，失败只记错误不重试轰炸，避免烧额度。

import {albumKeyOf, normalizeAlbumName} from './xhs-classify.mjs';

const BATCH = 20;
const MAX_NOTES = 60;
const MAX_TOKENS = 800;
const TIMEOUT_MS = 45_000;

const SYSTEM = '你只做一件事：把小红书笔记归到用户已有的收藏专辑。只输出 JSON，不解释。';

function promptFor(notes, labels) {
  const lines = notes.map((note, index) => `${index + 1}. ${String(note.title || '').slice(0, 90)}`).join('\n');
  return `用户已有的收藏专辑：${JSON.stringify(labels)}

笔记：
${lines}

要求：
1. 每条笔记只能从上面的专辑名里选一个，或返回空字符串表示都不像。
2. 不要硬塞：拿不准就返回空字符串。
3. confidence 取 0-1，确信才给 0.8 及以上。
4. 只输出 JSON，形如 {"items":[{"i":1,"album":"工具","confidence":0.85}]}，i 是上面的序号。`;
}

function parseItems(text) {
  const raw = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  try {
    const data = JSON.parse(raw.slice(start, end + 1));
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
}

/**
 * complete：ai.mjs 的 complete(messages,{maxTokens,timeoutMs})。
 * 返回 {verdicts:[{noteId, albumName, confidence}], used, error?}。
 */
/** 小并发闸门：AI 每批要等 5–20 秒，串行太慢；同时最多两批，既省时间又不容易撞限流。 */
async function mapLimit(list, limit, handler) {
  const results = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= list.length) return;
      results[index] = await handler(list[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function classifyNotesWithAI({ notes = [], albums = [], complete, maxNotes = MAX_NOTES, concurrency = 2, onProgress = null } = {}) {
  if (typeof complete !== 'function') throw new Error('还没有接入 AI，只能先用规则判断');
  const labels = [...new Set(albums.map((album) => normalizeAlbumName(album?.title ?? album?.name)).filter(Boolean))];
  if (!labels.length) return { verdicts: [], used: 0 };
  if (!notes.length) return { verdicts: [], used: 0 };

  const batchNotes = notes.slice(0, Math.max(1, Number(maxNotes) || MAX_NOTES));
  const byKey = new Map(labels.map((label) => [albumKeyOf(label), label]));
  const verdicts = [];
  let failed = 0;
  let lastError = '';
  let completed = 0;
  const emit = (payload) => { if (typeof onProgress === 'function') { try { onProgress(payload); } catch { /* 进度只影响观感，不影响判断 */ } } };
  emit({ done: 0, total: batchNotes.length });

  const slices = [];
  for (let offset = 0; offset < batchNotes.length; offset += BATCH) slices.push(batchNotes.slice(offset, offset + BATCH));

  await mapLimit(slices, Math.max(1, Number(concurrency) || 1), async (slice) => {
    try {
      const { text } = await complete(
        [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: promptFor(slice, labels) },
        ],
        { maxTokens: MAX_TOKENS, timeoutMs: TIMEOUT_MS },
      );
      for (const item of parseItems(text)) {
        const index = Number(item?.i) - 1;
        const note = slice[index];
        if (!note || !note.noteId) continue;
        const albumName = byKey.get(albumKeyOf(item?.album)) || '';
        if (!albumName) continue;
        const confidence = Math.max(0, Math.min(0.95, Number(item?.confidence) || 0));
        if (confidence < 0.5) continue;
        verdicts.push({ noteId: String(note.noteId), albumName, confidence, reason: 'AI 判断' });
      }
    } catch (error) {
      failed += 1;
      lastError = error?.message || 'AI 判断失败';
    }
    completed = Math.min(completed + slice.length, batchNotes.length);
    emit({ done: completed, total: batchNotes.length });
  });

  return { verdicts, used: batchNotes.length, failed, error: failed && !verdicts.length ? lastError : '' };
}
