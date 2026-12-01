// 小红书收藏「整理分类」的 IO 层：拉收藏、拉专辑、建专辑、放笔记、撤销。
//
// 纯逻辑（分类打分、置信、推荐、去重、分批）全在 xhs-classify.mjs，这里只负责：
//   1. 把平台数据翻译成纯逻辑认识的形状；
//   2. 按 planWrites 的结果顺序执行真实写操作（建专辑 → 放入）；
//   3. 记一份本地台账（filed），重跑时跳过已归过的笔记，撤销时能对上账。
//
// 写操作全部走已验证的 adapter（xhsAlbumCommand），不在这里新写浏览器脚本。

import fs from 'node:fs';
import path from 'node:path';
import {resolveDataDir} from './data-dir.mjs';
import {cachedPictureWindow} from './picture-index.mjs';
import {isXhsRiskError} from './xhs-traffic.mjs';
import {probeCollectionOps} from './platform-collections.mjs';
import {xhsAlbumCommand, xhsAlbums, xhsBoard, xhsCollectNotes, xhsNoteTags} from './picture-sites.mjs';
import {classifyNotesWithAI} from './xhs-classify-ai.mjs';
import {
  XHS_CLASSIFY_MAX_NOTES,
  albumKeyOf,
  buildClassifyPlan,
  normalizeAlbumName,
  planUndoBatches,
  planWrites,
  refinePlan,
} from './xhs-classify.mjs';

const STORE_FILE = 'xhs-classify.json';
const STORE_VERSION = 2; // v1只凭请求未抛错记账，不能作为已归入的证据。
/** 专辑之间留一口气：连续几十次写接口容易被平台限流，慢一点比失败重试划算。 */
const WRITE_GAP_MS = 900;
const UNDO_BATCH = 10;
/** 读到的话题标签存 30 天：作者改标签是低频事件，重跑时直接复用，不必再开笔记页。 */
const TAG_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TAG_CACHE_MAX = 800;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function storePath() {
  return path.join(resolveDataDir().dir, STORE_FILE);
}

function readStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    return {
      v: STORE_VERSION,
      filed: raw?.v===STORE_VERSION&&raw?.filed && typeof raw.filed === 'object' ? raw.filed : {},
      tags: raw?.tags && typeof raw.tags === 'object' ? raw.tags : {},
      plans: Array.isArray(raw?.plans) ? raw.plans.filter((plan) => plan && plan.id) : [],
    };
  } catch {
    return { v: STORE_VERSION, filed: {}, tags: {}, plans: [] };
  }
}

function writeStore(state) {
  const target = storePath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ v: STORE_VERSION, filed: state.filed, tags: state.tags || {}, plans: state.plans }, null, 0));
  fs.renameSync(temp, target);
}

export function recordXhsAlbumMembership(noteIds,albumId=''){
 const store=readStore();
 for(const id of noteIds||[])if(albumId)store.filed[id]=albumId;else delete store.filed[id];
 writeStore(store);
}
export async function verifyXhsClassifyItems(items,{ledger=null}={}){
 const groups=new Map(),verified=[];
 for(const item of items){
  if(!item.albumId)throw Error('上次任务的目标专辑尚未确认，请先查看目标专辑');
  if(!groups.has(item.albumId))groups.set(item.albumId,[]);groups.get(item.albumId).push(item.noteId);
 }
 for(const [albumId,ids]of groups){
  const result=await xhsBoard({boardId:albumId},{limit:6000,includeAlbums:false,stopWhenIds:ids});
  const found=new Set((result.items||[]).map(item=>item.pid||item.key));
  const confirmed=ids.filter(id=>found.has(id));
  if(confirmed.length){if(!ledger)recordXhsAlbumMembership(confirmed,albumId);verified.push(...confirmed);}
  if(confirmed.length<ids.length&&(result.truncated||result.warning))throw Error('目标专辑尚未完整读到，保持暂停以避免重复移动');
 }
 return verified;
}
/** 仅使用已核验台账和本次读取到的专辑名称，不推测笔记归属。 */
export function withXhsAlbumLabels(data,filed=readStore().filed,tags=readStore().tags){
 const names=new Map((data.albums||[]).map(album=>[String(album.id),album.title||album.name||'']));
 return {...data,items:(data.items||[]).map(item=>{
  const albumId=String(data.boardId||filed[item.pid||item.key]||'');
  const albumName=names.get(albumId)||'';
  const cachedTags=tags?.[item.pid||item.key];
  const knownTags=(!cachedTags?.at||Date.now()-cachedTags.at<TAG_TTL_MS)?cachedTags?.tags||[]:[];
  return {...item,albumId,albumName,albumMembership:albumId?'filed':'unknown',tags:[...new Set([...(item.tags||[]),...knownTags])]};
 })};
}

function albumListOf(boards) {
  return (boards || []).map((board) => ({
    id: String(board?.id || ''),
    title: String(board?.title || board?.name || ''),
    count: Number(board?.count ?? board?.total ?? 0) || 0,
    thumb: String(board?.thumb || ''),
    url: String(board?.url || ''),
  }));
}

/** 平台条目 → 纯逻辑用的笔记。列表接口没有话题标签时就留空，不假装有。 */
function noteOf(item = {}) {
  return {
    noteId: String(item.pid || item.noteId || item.key || ''),
    title: String(item.title || ''),
    thumb: String(item.thumb || item.url || ''),
    pageUrl: String(item.pageUrl || ''),
    tags: Array.isArray(item.tags) ? item.tags : [],
    desc: String(item.description || item.desc || ''),
  };
}

/**
 * 生成整理方案（只读，不写平台）。
 * scope：collect=整个收藏；album=当前专辑（需要 albumId）。
 * 判断顺序：固定分类规则 → 你的专辑名 → AI 兜底（可选）→ 推荐新建。
 */
export async function xhsClassifyPlan({ scope = 'collect', albumId = '', limit = XHS_CLASSIFY_MAX_NOTES, notes = [], albums=[],useAI = true, useTags = false, tagLimit = 12, aiComplete = null, onProgress = null,localOnly=false,ledger=null } = {}) {
  limit=Math.min(6000,Math.max(1,Number(limit)||XHS_CLASSIFY_MAX_NOTES));
  // 进度只给界面看，任何时候出错都不能影响整理本身。
  const emit = (payload) => { if (typeof onProgress === 'function') { try { onProgress(payload); } catch { /* 忽略 */ } } };
  emit({ stage: 'albums', done: 0, total: 0, text: '正在读你的专辑…' });
  const cached=localOnly?null:cachedPictureWindow('xiaohongshu',scope==='album'?`https://www.xiaohongshu.com/board/${albumId}`:'https://www.xiaohongshu.com/user/collect?tab=note',limit);
  const cachedAlbums=localOnly?null:cachedPictureWindow('xiaohongshu','https://www.xiaohongshu.com/user/collect',limit);
  const knownAlbums=albums.length?albums:cached?.albums?.length?cached.albums:cachedAlbums?.boards;
  const boardList = albumListOf(knownAlbums?.length?knownAlbums:localOnly?[]:(await xhsAlbums()).boards);
  let source = Array.isArray(notes)&&notes.length ? notes : cached?.items||[];
  let readWarning=source.length?`优先使用本地缓存，本次分析已读取的 ${Math.min(source.length,limit)} 条内容。`:'';

  if (!source.length&&!localOnly) {
    emit({ stage: 'collect', done: 0, total: 0, scope, text: scope === 'album' ? '正在读这个专辑的笔记…' : '正在读收藏…' });
    if (scope === 'album' && albumId) {
      const result=await xhsBoard({ boardId: String(albumId) }, { limit });
      source=result.items||[];readWarning=result.warning||(result.truncated?'当前范围尚未读取完，本次只分析已读取内容。':'');
    } else {
      // includeAlbums=false：方案里已经拿到专辑清单了，别让收藏页再拉一遍。
      const result=await xhsCollectNotes({ limit, includeAlbums: false });
      source=result.items||[];readWarning=result.warning||(result.truncated?'收藏尚未读取完，本次只分析已读取内容。':'');
    }
  }

  const mapped = source.map(noteOf).filter((note) => note.noteId);
  const store = ledger?ledger.read():readStore();
  const tag = { used: 0, cached: 0, added: 0, limit: Math.min(Math.max(Number(tagLimit) || 12, 1), 30), error: '' };

  // 先翻台账：上次读到的话题还能用（30 天内），直接补上，一条都不用再开笔记页。
  {
    for (const note of mapped) {
      const hit = store.tags?.[note.noteId];
      if (!hit || !Array.isArray(hit.tags) || !hit.tags.length) continue;
      if (Number(hit.at) && Date.now() - Number(hit.at) > TAG_TTL_MS) continue;
      note.tags = [...new Set([...(note.tags || []), ...hit.tags])];
      note.desc = note.desc || hit.desc || '';
      tag.cached += 1;
    }
  }

  let plan = buildClassifyPlan({ notes: mapped, albums: boardList, filed: store.filed, limit });
  // 先把「专辑名规则」判一遍：被 工具 / 食 / 装修 这类名字直接认出来的，就不必再花一次开页面的钱。
  plan = refinePlan(plan, { albums: boardList });

  // 第三只眼睛：列表接口不返回 tag_list，标题里没带 #话题、规则也定不下来的，才读一次笔记详情。
  // 读详情要开浏览器，一次一两秒，所以只补剩下的，且限量。
  if (useTags !== false) {
    const byId = new Map(mapped.map((note) => [note.noteId, note]));
    const candidates = plan.items
      .filter((item) => !item.albumId && !(item.tags || []).length)
      .slice(0, tag.limit);
    const total = candidates.length;
    if (total) emit({ stage: 'tags', done: 0, total, text: `正在读笔记话题 0/${total}` });
    const fresh = {};
    for (const [index, item] of candidates.entries()) {
      const note = byId.get(item.noteId);
      try {
        if (!note) throw new Error('笔记信息缺失');
        const detail = await xhsNoteTags({ noteId: item.noteId, url: note.pageUrl || '' });
        note.tags = [...new Set([...(note.tags || []), ...(detail.tags || [])])];
        note.desc = note.desc || detail.desc || '';
        tag.used += 1;
        if (detail.tags.length) fresh[item.noteId] = { tags: [...new Set(detail.tags.map(tag=>String(tag||'').trim()).filter(Boolean))], desc: (detail.desc || '').slice(0, 200), at: Date.now() };
      } catch (error) {
        tag.error = error?.message || '话题读取失败';
        if(isXhsRiskError(error))throw error;
      }
      emit({ stage: 'tags', done: index + 1, total, text: `正在读笔记话题 ${index + 1}/${total}` });
    }
    if (tag.used) {
      plan = buildClassifyPlan({ notes: mapped, albums: boardList, filed: store.filed, limit });
      plan = refinePlan(plan, { albums: boardList });
    }
    // 新读到的话题写回台账：同一个收藏重跑，或者以后再次整理，就不用重复开页面了。
    const keys = Object.keys(fresh);
    if (keys.length) {
      // 重新读一次最新台账再合并：别把这期间别的操作写进去的 filed / plans 覆盖掉。
      const latest = ledger?ledger.read():readStore();
      const next = { ...(latest.tags || {}), ...fresh };
      const ordered = Object.entries(next)
        .sort((a, b) => (Number(b[1]?.at) || 0) - (Number(a[1]?.at) || 0))
        .slice(0, TAG_CACHE_MAX);
      latest.tags = Object.fromEntries(ordered);
      tag.added = keys.length;
      try { if(ledger)ledger.write(latest);else writeStore(latest); } catch { /* 缓存写失败不该让整理失败 */ }
    }
  }

  const ai = { used: 0, error: '', available: typeof aiComplete === 'function' };
  const pending = plan.items.filter((item) => !item.albumId);
  if (useAI !== false && ai.available && pending.length) {
    const aiTotal = Math.min(pending.length, 60);
    emit({ stage: 'ai', done: 0, total: aiTotal, text: 'AI 正在判断剩下的笔记…' });
    try {
      const result = await classifyNotesWithAI({
        notes: pending,
        albums: boardList,
        complete: aiComplete,
        onProgress: ({ done = 0, total = 0 } = {}) => emit({ stage: 'ai', done, total, text: `AI 正在判断 ${done}/${total}` }),
      });
      plan = refinePlan(plan, { albums: boardList, verdicts: result.verdicts });
      ai.used = result.used || 0;
      ai.error = result.error || '';
    } catch (error) {
      // AI 没配、断网、余额不足都不该让整理失败：规则结果照常回，前端把原因写出来。
      ai.error = error?.message || 'AI 判断失败';
    }
  }

  emit({ stage: 'done', done: 0, total: 0, text: '正在生成预览…' });
  return { ...plan, albums: boardList, scope, albumId: String(albumId || ''), ai, tag,readWarning };
}

/**
 * 执行方案。items 只需要 {noteId, albumId, albumName, checked}。
 * 新专辑先建，再按专辑分批放入；每批 ≤50（adapter 自己的上限）。
 */
export async function xhsClassifyApply({ items = [], planId = '', onProgress = null,ledger=null } = {}) {
  const emit = (payload) => { if (typeof onProgress === 'function') { try { onProgress(payload); } catch { /* 忽略 */ } } };
  const filed=(ledger?ledger.read():readStore()).filed;
  const skippedIds=items.filter(item=>item?.albumId&&filed[item.noteId]===item.albumId).map(item=>item.noteId);
  const picked = (Array.isArray(items) ? items : []).filter((item) => item && item.checked !== false&&(!item.albumId||filed[item.noteId]!==item.albumId));
  const { creates, adds } = planWrites(picked);
  if (!creates.length && !adds.length) return {planId,added:0,created:[],failed:[],verifiedIds:[],skippedIds:items.filter(item=>item?.albumId&&filed[item.noteId]===item.albumId).map(item=>item.noteId)};
  const totalNotes = adds.reduce((sum, add) => sum + (add.noteIds?.length || 0), 0);

  const created = [];
  const failed = [];
  const applied = [];
  let halted='';

  // 先读一次现有专辑：名字已经存在就直接复用，不重复建同名专辑。
  // 插件这边不替用户改名，也不建「配色配色2」这种垃圾。没有新建需求就不额外读一次。
  const nameToId = new Map();
  if (creates.length) try {
    for (const board of albumListOf((await xhsAlbums()).boards)) {
      const key = albumKeyOf(board.title);
      if (key && !nameToId.has(key)) nameToId.set(key, board.id);
    }
  } catch(error) {
    if(isXhsRiskError(error))throw error;
  }

  for (const [index, entry] of creates.entries()) {
    const name = normalizeAlbumName(entry.name);
    const key = albumKeyOf(name);
    if (nameToId.has(key)) continue;
    emit({ stage: 'create', done: index, total: creates.length, name, text: `正在新建专辑 ${index + 1}/${creates.length}「${name}」` });
    try {
      await xhsAlbumCommand({ action: 'create', name });
      created.push({ name });
    } catch (error) {
      failed.push({ albumName: name, why: error.message || '创建专辑失败' });
      if(isXhsRiskError(error)){halted=error.message;break;}
    }
    await sleep(WRITE_GAP_MS);
  }

  // 建完必须重新读一次专辑列表：create 接口不返回 id，只能按归一化后的名字认领。
  if (created.length&&!halted) {
    try {
      for (const board of albumListOf((await xhsAlbums()).boards)) {
        const key = albumKeyOf(board.title);
        if (key && !nameToId.has(key)) nameToId.set(key, board.id);
      }
    } catch(error) {
      if(isXhsRiskError(error)){halted=error.message;failed.push({why:halted});}
    }
  }

  let added = 0;
  emit({ stage: 'add', done: 0, total: totalNotes, text: `正在归入 0/${totalNotes} 条…` });
  for (const [addIndex,add] of adds.entries()) {
    if(halted)break;
    let albumId = add.albumId;
    if (!albumId) albumId = nameToId.get(albumKeyOf(add.albumName)) || '';
    if (!albumId) {
      failed.push({ albumName: add.albumName, why: '新专辑建好但没读到 id，可能被平台改了名字' });
      continue;
    }
    try {
      const result=await xhsAlbumCommand({ action: 'add', boardId: albumId, noteIds: add.noteIds });
      const verified=(result?.verifiedIds||[]).filter(id=>add.noteIds.includes(id));
      added += verified.length;
      for (const noteId of verified) applied.push({ noteId, albumId, albumName: add.albumName || '' });
      const missing=add.noteIds.filter(id=>!verified.includes(id));
      if(missing.length)failed.push({albumId,albumName:add.albumName,noteIds:missing,why:result?.failed?.[0]||'目标专辑未确认收到笔记'});
      if(isXhsRiskError((result?.failed||[]).join('；')))halted=result.failed.join('；');
    } catch (error) {
      failed.push({ albumId, albumName: add.albumName, why: error.message || '放入专辑失败', noteIds: add.noteIds });
      if(isXhsRiskError(error))halted=error.message;
    }
    const done = Math.min(added, totalNotes);
    emit({ stage: 'add', done, total: totalNotes, albumName: add.albumName || '', text: `正在归入 ${done}/${totalNotes} 条${add.albumName ? `（${add.albumName}）` : ''}` });
    if(addIndex<adds.length-1&&!halted)await sleep(WRITE_GAP_MS);
  }
  emit({ stage: 'done', done: added, total: totalNotes, text: '正在记账…' });

  if (applied.length) {
    const store = ledger?ledger.read():readStore();
    const record = {
      id: planId || `p-${Date.now().toString(36)}`,
      at: Date.now(),
      items: [...(store.plans.find(entry=>entry.id===planId)?.items||[]),...applied.map((item) => ({ noteId: item.noteId, albumId: item.albumId }))],
    };
    for (const item of applied) store.filed[item.noteId] = item.albumId;
    store.plans = [record, ...store.plans.filter(entry=>entry.id!==record.id)].slice(0, 20);
    if(ledger)ledger.write(store);else writeStore(store);
    return { planId: record.id, added, created, failed,verifiedIds:applied.map(item=>item.noteId),verifiedItems:applied,skippedIds,halted };
  }

  return { planId, added: 0, created, failed,verifiedIds:[],skippedIds,halted };
}

/**
 * 撤销一次整理：把这批笔记从对应专辑移出，专辑本身保留。
 * removeItem 是探测型能力，签名每次从 probeOps 现取，不猜。
 */
export async function xhsClassifyUndo({ planId = '',ledger=null } = {}) {
  const store = ledger?ledger.read():readStore();
  const plan = store.plans.find((entry) => entry.id === planId);
  if (!plan) throw new Error('找不到这次整理的记录（可能已经撤销过）');

  let signature = '';
  try {
    signature = (await probeCollectionOps('xiaohongshu'))?.signatures?.removeItem || '';
  } catch {
    /* 探测失败：下面的写入会抛「接口不可用」，文案照原样给用户 */
  }
  if (!signature) throw new Error('小红书「移出专辑」接口暂时不可用，无法自动撤销');

  const failed = [];
  const removedItems=[];
  for (const batch of planUndoBatches(plan.items, { batchSize: UNDO_BATCH })) {
    const submitted=[];
    for (const noteId of batch.noteIds) {
      try {
        await xhsAlbumCommand({ action: 'removeItem', noteId, boardId: batch.albumId, signature });
        submitted.push(noteId);
      } catch (error) {
        failed.push({ noteId, why: error.message || '移出失败' });
        if(isXhsRiskError(error))break;
      }
    }
    if(failed.some(item=>isXhsRiskError(item.why))){failed.push(...submitted.map(noteId=>({noteId,why:'操作已提交，因账号异常暂停核验'})));break;}
    if(submitted.length)try{
      const result=await xhsBoard({boardId:batch.albumId},{limit:6000});
      if(result.truncated||result.warning)throw Error('目标专辑尚未完整读到，撤销结果待核验，请勿重复提交');
      const present=new Set((result.items||[]).map(item=>item.pid||item.key));
      for(const noteId of submitted)if(!present.has(noteId))removedItems.push({noteId,albumId:batch.albumId});else failed.push({noteId,why:'移出请求已提交，但专辑中仍能读到，待核验'});
    }catch(error){failed.push(...submitted.map(noteId=>({noteId,why:error.message})));}
    if(failed.some(item=>isXhsRiskError(item.why)))break;
    await sleep(WRITE_GAP_MS);
  }

  if (removedItems.length) {
    const removed=new Set(removedItems.map(item=>item.noteId));
    for (const item of removedItems) delete store.filed[item.noteId];
    plan.items=plan.items.filter(item=>!removed.has(item.noteId));
    if(!plan.items.length)store.plans = store.plans.filter((entry) => entry.id !== planId);
    if(ledger)ledger.write(store);else writeStore(store);
  }
  return { removed:removedItems.length, removedItems, failed };
}
