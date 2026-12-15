// 发现页结果卡 → 画布引用。
//
// 画布只存 URL、不内嵌像素（见 canvas-store.js 的元素模型与 artflow-embed.js 的 import-refs），
// 所以线上结果根本不需要先入库：只要有一条能显示的地址，就能直接落进画布。
// 这也正是「在发现页搜词 → 一键铺进画布 → 在画布上继续整理」这条路能成立的原因。
//
// 卡片上的 data-* 是结果卡与画布之间唯一稳定的契约：这里只读它，不认平台、不猜接口。
// 早期只有图站单张卡能送画布（app.js 的 pictureCanvasReference），本模块把那套档位规则
// 抽成纯函数，让「多选后批量送」和「单张送」走同一条路径，避免两份口径。

import {sizedThumbSrc} from './image-src.js';

const INLINE = /^(?:blob:|data:)/i;
const SAME_ORIGIN = /^\/(?!\/)/;
const VIDEO_EXT = /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i;

/** 图片走资产的档位代理（1024/512/256 三档，画布按屏幕像素选档）；音视频只有一条原始流。 */
export function mediaTiers(raw, kind = 'image') {
  const base = String(raw || '').trim();
  if (!base) return null;
  if (kind === 'image') {
    return {
      src: sizedThumbSrc(base, 1024),
      thumbnail: sizedThumbSrc(base, 256),
      medium: sizedThumbSrc(base, 512),
      original: sizedThumbSrc(base, 256, {full: true}),
    };
  }
  // 内联与同源地址已经可直接播，再套一层代理会把 blob: 打坏。
  const src = INLINE.test(base) || SAME_ORIGIN.test(base) ? base : `/api/${kind}?url=${encodeURIComponent(base)}`;
  return {src, thumbnail: '', medium: '', original: ''};
}

/** 从结果卡的 dataset 还原画布能吃的引用；认不出可播/可显示的地址就返回 null（跳过，不报错）。
 *  字段名对齐 artflow-embed.addAssets 的读取口径（src / thumbnail / medium / original / pixel*），
 *  多一层自己的命名就会在桥接处静默丢掉档位。 */
export function refFromDataset(data = {}) {
  const url = String(data.url || '').trim();
  const play = String(data.play || '').trim();
  const declared = String(data.type || '').trim();
  const kind = declared === 'audio'
    ? 'audio'
    : declared === 'video' || VIDEO_EXT.test(play || url) ? 'video' : 'image';
  // 视频卡没有海报图时 thumb 为空，缩略图位留空，画布会退回只用 src。
  const poster = String(data.thumb || '').trim();
  const tiers = mediaTiers(kind === 'image' ? (url || poster) : (play || url), kind);
  if (!tiers) return null;
  const posterTiers = kind !== 'image' && poster ? mediaTiers(poster, 'image') : null;
  const size = value => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
  };
  return {
    uid: '',
    ...tiers,
    thumbnail: posterTiers?.src || tiers.thumbnail || '',
    medium: posterTiers?.medium || tiers.medium || '',
    // 图片的 original 是原图档；音视频的「原档」就是它自己的流地址。
    original: kind === 'image' ? (tiers.original || tiers.src) : tiers.src,
    kind,
    name: String(data.title || '').trim().slice(0, 120),
    mimeType: kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'image/*',
    platform: String(data.platform || '').trim(),
    // 卡片上就写着原始像素：带着它进画布，图片落位时不用等 onload 再改一次尺寸。
    pixelWidth: size(data.w),
    pixelHeight: size(data.h),
    pageUrl: String(data.pageUrl || '').trim() || url,
  };
}

/** 只挑「当前选中」且真有媒体地址的卡：画布宁可少收几张，也不要一排空卡片。 */
export function collectSelectedRefs(root, selected) {
  if (!root || !selected || !selected.size) return [];
  const out = [];
  const seen = new Set();
  for (const card of root.querySelectorAll('[data-uid]')) {
    const uid = card.dataset?.uid;
    if (!uid || !selected.has(uid)) continue;
    const media = card.matches?.('[data-url]') ? card : card.querySelector?.('[data-url]');
    if (!media) continue;
    const ref = refFromDataset(media.dataset);
    if (!ref) continue;
    const key = `${ref.kind}|${ref.src}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}