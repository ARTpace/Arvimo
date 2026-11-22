// 网易云专辑识别 + 自动匹配。
//
// 用户给一张专辑链接，这里做三件事：
//   1. 从专辑页拿曲目表（歌名 / 歌手 / 时长 / 序号）；网易云的专辑接口一次就能返回全部，
//      不必像小红书那样逐条开页面。
//   2. 和「资产库里已有的音频」比对：库里音频入库时探测过 duration，所以歌名 + 时长能判得比较准。
//   3. 和「磁盘上某个文件夹里的音频」比对：本地文件没有时长（没装 ffprobe），只按文件名判。
//
// 纪律：只读，不改库、不动文件；匹配拿不准就留空，并写明依据。

import fsp from 'node:fs/promises';
import path from 'node:path';
import {readPublic} from './public-http.mjs';
import {resolveDataDir} from './data-dir.mjs';
import {openLibraryDb} from './library-db.mjs';
import {neteaseAlbumId} from '../src/library/music-platforms.js';

const MAX_TRACKS = 300;
const MAX_FILES = 3000;
const NETEASE_UA = 'Mozilla/5.0';
const NETEASE_REFERER = 'https://music.163.com/';

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.flac', '.wav', '.aac', '.ogg', '.opus', '.wma', '.ape', '.aif', '.aiff', '.alac', '.wv']);

/** 专辑链接 → 专辑 id（实现在前端共享模块 music-platforms.js，两边用同一份判断）。 */
export const albumIdOf = neteaseAlbumId;

export function isAlbumUrl(value) {
  return !!neteaseAlbumId(value);
}

/** 拉专辑详情。read 可注入，测试里换成假响应，不真的联网。 */
export async function fetchNeteaseAlbum({url, read = readPublic, signal} = {}) {
  let target = String(url || '');
  let id = albumIdOf(target);
  if (!id && /163cn\.tv/i.test(target)) {
    const redirect = await read(target, { timeout: 20000, headers: { 'User-Agent': NETEASE_UA } });
    target = redirect.url || target;
    id = albumIdOf(target);
  }
  if (!id) throw new Error('不是网易云专辑链接（要 #/album?id=… 或 /album/… 这种）');

  const response = await read(`https://music.163.com/api/v1/album/${id}`, {
    timeout: 25000,
    maxBytes: 4 * 1024 * 1024,
    signal,
    headers: { 'User-Agent': NETEASE_UA, Referer: NETEASE_REFERER },
  });
  let data;
  try {
    data = JSON.parse(response.body.toString('utf8'));
  } catch {
    throw new Error('网易云返回验证页，请登录或完成站点验证后重试');
  }
  if (data?.code !== 200 || !data?.album) throw new Error('网易云专辑接口不可用，可能已调整或需要登录');
  const songs = Array.isArray(data.songs) ? data.songs : [];
  if (!songs.length) throw new Error('这张专辑没有返回曲目');

  const cover = String(data.album.picUrl || '');
  const tracks = songs.slice(0, MAX_TRACKS).map((song) => ({
    id: String(song.id || ''),
    no: Number(song.no) || 0,
    title: String(song.name || ''),
    artist: (song.ar || song.artists || []).map((artist) => artist?.name || '').filter(Boolean).join(' / '),
    duration: Math.round((Number(song.dt || song.duration) || 0) / 1000 * 10) / 10,
    album: String(song.al?.name || data.album.name || ''),
    thumb: cover,
    pageUrl: `https://music.163.com/song?id=${song.id}`,
  }));

  return {
    source: target,
    kind: 'album',
    album: {
      id: String(data.album.id || id),
      name: String(data.album.name || ''),
      artist: String(data.album.artist?.name || ''),
      cover,
      count: Number(data.album.size) || tracks.length,
    },
    tracks,
  };
}

/** 歌名归一：去扩展名、码率/无损标记、括号备注、标点与空白，全角转半角。 */
export function normalizeSongText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\.(?:mp3|m4a|flac|wav|aac|ogg|opus|wma|ape|aif|aiff|alac|wv)$/i, '')
    .replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)/g, ' ')
    .replace(/(?:320k|128k|192k|flac|hires|无损|高音质|完整版|试听)/gi, ' ')
    .replace(/^\s*\d{1,3}[.\-、_ ]+/, ' ')
    .toLowerCase()
    .replace(/[^0-9a-z\u4e00-\u9fa5]+/g, '');
}

/** 文件名拆候选：整名、`歌手 - 歌名` 的歌名部分、以及去掉序号后的名字。 */
export function titleCandidatesOf(value) {
  const base = String(value || '').replace(/\.(?:mp3|m4a|flac|wav|aac|ogg|opus|wma|ape|aif|aiff|alac|wv)$/i, '');
  const out = new Set([base]);
  for (const part of base.split(/\s*[-–—_|]\s*/)) {
    if (part && part !== base) out.add(part);
  }
  return [...out].map(normalizeSongText).filter((item) => item.length >= 1);
}

/**
 * 一条曲目 vs 一个候选（库里资产或文件名）打分。
 * 歌名是主证据；歌手与时长相符只做加分，时长差太多反而扣分（同名不同版本）。
 */
export function scoreCandidate(track = {}, candidate = {}) {
  const titleKey = normalizeSongText(track.title);
  if (!titleKey) return { confidence: 0, reason: '' };
  let confidence = 0;
  for (const key of titleCandidatesOf(candidate.name)) {
    if (!key) continue;
    if (key === titleKey) {
      confidence = Math.max(confidence, 0.92);
    } else if (key.length >= 2 && titleKey.includes(key)) {
      confidence = Math.max(confidence, 0.78);
    } else if (titleKey.length >= 2 && key.includes(titleKey) && key.length <= titleKey.length + 4) {
      confidence = Math.max(confidence, 0.72);
    }
  }
  if (!confidence) return { confidence: 0, reason: '' };

  const reason = ['歌名相同'];
  const artistKey = normalizeSongText(track.artist);
  const candidateArtist = normalizeSongText(candidate.author || candidate.artist);
  if (artistKey && candidateArtist && (candidateArtist.includes(artistKey) || artistKey.includes(candidateArtist))) {
    confidence += 0.05;
    reason.push('歌手相符');
  }
  const trackDuration = Number(track.duration) || 0;
  const candidateDuration = Number(candidate.duration) || 0;
  if (trackDuration > 0 && candidateDuration > 0) {
    const diff = Math.abs(trackDuration - candidateDuration);
    if (diff <= 3) {
      confidence += 0.03;
      reason.push(`时长差 ${diff.toFixed(1)}s`);
    } else if (diff <= 10) {
      confidence += 0.01;
    } else if (diff > 25) {
      confidence -= 0.08;
      reason.push(`时长差 ${Math.round(diff)}s`);
    }
    // 同名但差一分钟以上：多半是现场版 / 加长版，宁可当没匹配，也不要把错的文件算成已有。
    if (diff > 60) return { confidence: 0, reason: `时长差 ${Math.round(diff)}s，判为不同版本` };
  }
  return { confidence: Math.max(0, Math.min(0.99, confidence)), reason: reason.join(' · ') };
}

function bestMatch(track, candidates) {
  let best = null;
  for (const candidate of candidates) {
    const score = scoreCandidate(track, candidate);
    if (score.confidence < 0.6) continue;
    if (!best || score.confidence > best.confidence) best = { ...candidate, ...score };
  }
  return best;
}

/** 给曲目表挂上 libraryMatch / fileMatch，并算出汇总。纯函数，方便测试。 */
export function matchAlbumTracks({ tracks = [], library = [], files = [] } = {}) {
  const items = tracks.map((track) => {
    const lib = bestMatch(track, library);
    const file = bestMatch(track, files);
    return {
      ...track,
      libraryMatch: lib ? { uid: String(lib.uid || ''), name: lib.name || '', confidence: lib.confidence, reason: lib.reason } : null,
      fileMatch: file ? { file: file.file || '', name: file.name || '', confidence: file.confidence, reason: file.reason } : null,
    };
  });
  const libraryMatched = items.filter((item) => item.libraryMatch).length;
  const fileMatched = items.filter((item) => item.fileMatch).length;
  return {
    tracks: items,
    summary: {
      total: items.length,
      libraryMatched,
      fileMatched,
      missing: items.filter((item) => !item.libraryMatch && !item.fileMatch).length,
    },
  };
}

/** 读库里已有的音频：只读索引，不改任何东西。DB 不可用时返回原因而不是静默失败。 */
export async function libraryAudioTracks({ dataDir, onWarn = () => {} } = {}) {
  const file = path.join(dataDir || resolveDataDir().dir, 'library.db');
  let conn;
  try {
    conn = await openLibraryDb({ file, onWarn });
  } catch (error) {
    return { tracks: [], error: error.message || '资产库索引打不开' };
  }
  if (!conn) return { tracks: [], error: '资产库索引未启用（当前是文件模式）' };
  try {
    const rows = conn.all("SELECT uid, name, author, duration FROM assets WHERE state = 'active' AND kind = 'audio'", []);
    return {
      tracks: (rows || []).map((row) => ({
        uid: String(row.uid || ''),
        name: String(row.name || ''),
        author: String(row.author || ''),
        duration: Number(row.duration) || 0,
      })),
      error: '',
    };
  } catch (error) {
    return { tracks: [], error: `读取音频资产失败：${error.message}` };
  } finally {
    try { conn.close(); } catch { /* 短连接，关失败不影响结果 */ }
  }
}

/** 扫一个文件夹里的音频（默认两层、最多 3000 个文件），只读文件名。 */
export async function scanAudioFolder(folder, { depth = 2, limit = MAX_FILES } = {}) {
  const root = path.resolve(String(folder || ''));
  if (!String(folder || '').trim()) throw new Error('先选一个文件夹');
  const stat = await fsp.stat(root).catch(() => null);
  if (!stat || !stat.isDirectory()) throw new Error('这个路径不是文件夹，或读不到');
  const files = [];
  const queue = [{ dir: root, level: 0 }];
  while (queue.length && files.length < limit) {
    const { dir, level } = queue.shift();
    let entries = [];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (level < depth) queue.push({ dir: full, level: level + 1 });
        continue;
      }
      if (!AUDIO_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      files.push({ file: full, name: entry.name });
      if (files.length >= limit) break;
    }
  }
  return files;
}

/** 完整流程：专辑 → 曲目 → 库里匹配 + 文件夹匹配。任何一步失败都只降级，不让整次请求失败。 */
export async function analyzeMusicAlbum({ url, folder = '', read = readPublic, dataDir, signal } = {}) {
  const album = await fetchNeteaseAlbum({ url, read, signal });
  const library = await libraryAudioTracks({ dataDir });
  let files = [];
  let folderError = '';
  if (String(folder || '').trim()) {
    try {
      files = await scanAudioFolder(folder);
    } catch (error) {
      folderError = error.message || '文件夹读取失败';
    }
  }
  const { tracks, summary } = matchAlbumTracks({ tracks: album.tracks, library: library.tracks, files });
  return {
    ...album,
    tracks,
    summary,
    library: { matched: summary.libraryMatched, total: summary.total, error: library.error || '' },
    folder: { path: String(folder || ''), matched: summary.fileMatched, total: files.length, error: folderError },
  };
}
