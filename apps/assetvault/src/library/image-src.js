// 缩略图地址 → 可以直接塞给 <img src> 的地址。
//
// 两条来源要分开走：
//   - 远端图床（sketchfab / polyhaven / 花瓣…）：浏览器直连会被 CORS 或防盗链挡，必须经
//     /api/image 代理，代理负责白名单、缓存与按需降级；
//   - 同源相对地址（/api/local/thumb?…、/api/local/file?…，本地索引 / 托管副本的图）：本身就是
//     本机直出，再套一层代理会被「只支持图床地址」的白名单挡成一张裂图 —— 画板卡、画布元素、
//     下载任务卡以前各自拼 URL，全都踩了这一个坑。
//
// 统一成这个纯函数，新增调用点就别再手拼 /api/image 了。
const SAME_ORIGIN = /^\/(?!\/)/;
// blob: / data: 是页面自己生成的内存图，代理取不到，必须直出。
const INLINE = /^(blob:|data:)/i;

export function thumbSrc(raw, {rendition = '', full = false, card = false, width = 0} = {}) {
  const url = String(raw || '').trim();
  if (!url) return '';
  if (SAME_ORIGIN.test(url) || INLINE.test(url)) return url;
  const params = [`url=${encodeURIComponent(url)}`];
  if (rendition) params.push(`rendition=${encodeURIComponent(rendition)}`);
  if (full) params.push('full=1');
  else if (card) params.push('card=1');
  else if (width > 0) params.push(`pw=${Math.round(width)}`);
  return `/api/image?${params.join('&')}`;
}

/**
 * 画布 LOD 档位的同一套地址（缩略 256 / 中档 512 / 标准 1024 / 原图）。
 *
 * 画布的相机变换挂在 SVG 内层 `<g>` 上，Chromium 不给它建合成层，所以拖动/缩放每一帧
 * 都要重栅格整片内容；纹理字节直接决定手感。资产库递给画布的 iframe 以前只有一个 src，
 * 于是 4K 封面就以原图纹理常驻（一张 ≈64MB），越大越卡。这个函数把同一张来源拆成
 * 四档，服务端按 w 出图并按宽度缓存，画布再按屏幕像素选档。
 *
 * 与 thumbSrc 的分工：thumbSrc 只处理「要不要走代理」，这里还要处理同源地址上
 * 已有的 w / full / card 参数（覆盖而不是追加 —— 追加会出现两个 w，服务端只认第一个）。
 */
export function sizedThumbSrc(raw, width, {full = false} = {}) {
  const url = String(raw || '').trim();
  if (!url) return '';
  if (INLINE.test(url)) return url;
  if (SAME_ORIGIN.test(url)) {
    try {
      const u = new URL(url, 'http://av.local');
      if (u.pathname === '/api/local/thumb') {
        if (full) {
          u.searchParams.set('full', '1');
        } else {
          u.searchParams.delete('full');
          u.searchParams.delete('purpose');
          u.searchParams.delete('w');
          // pw 而不是 w：本地端点的 w 是历史遗留、固定忽略的，列表卡片靠它守 384 的内存预算。
          u.searchParams.set('pw', String(Math.round(width)));
        }
        return u.pathname + u.search;
      }
      if (u.pathname === '/api/image' && u.searchParams.get('url')) {
        if (full) {
          u.searchParams.delete('pw');
          u.searchParams.delete('card');
          u.searchParams.set('full', '1');
        } else {
          u.searchParams.delete('full');
          u.searchParams.delete('card');
          u.searchParams.delete('w');
          u.searchParams.set('pw', String(Math.round(width)));
        }
        return u.pathname + u.search;
      }
      // 资产库给本地图片登记的是 /api/local/file（原图端点）：它没有按宽度出图的能力，
      // 直接当预览用就是 4K 原图纹理（一张 ≈64MB，越大越卡）。折算到 thumb 的按档端点。
      if (u.pathname === '/api/local/file') {
        if (full) return url;
        const root = u.searchParams.get('root');
        const rel = u.searchParams.get('rel');
        if (!root || !rel) return url;
        const query = new URLSearchParams({ root, rel, pw: String(Math.round(width)) });
        return '/api/local/thumb?' + query.toString();
      }
      // 其它没有按宽度出图的端点：只能原样直出。
      return url;
    } catch {
      return url;
    }
  }
  return full ? thumbSrc(url, {full: true}) : thumbSrc(url, {width});
}

export const isSameOriginImage = url => SAME_ORIGIN.test(String(url || ''));

/** Recognition keeps more detail while card rendering retains its small, cached thumbnails. */
export function visualTagSrc(raw) {
  const src=thumbSrc(raw,{rendition:'large'});
  if(!src)return '';
  const url=new URL(src,'http://127.0.0.1');
  if(url.pathname==='/api/local/thumb'){
    url.searchParams.delete('full');
    url.searchParams.set('purpose','tags');
    return url.pathname+url.search;
  }
  return src;
}
