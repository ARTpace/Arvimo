export interface DetailInfo {width:number;height:number;tileSize:number;maxLevel:number;version:string;ready?:boolean}
export interface DetailTile {key:string;level:number;x:number;y:number;left:number;top:number;width:number;height:number}
/**
 * 每张图有 4 个来源地址（缩略/中/预览/原图），项目规模下轻松上千条。
 * 缓存上限必须大于"资产数 × 来源数"，否则会被反复顶掉——平移期间每个元素的
 * memo 比较器都要查它，一旦变成密集 miss，就是每帧几千次 URL 解析（实测占平移期
 * JS 自耗时的六成以上）。这里不放逐条淘汰，超限时整体清空，保持 O(1)。
 */
const localDetailSources=new Map<string,string|null>();
const overviewSources=new Map<string,string>();
const SOURCE_CACHE_LIMIT=20000;
const remember=<T>(cache:Map<string,T>,key:string,value:T):T=>{
  if(cache.size>=SOURCE_CACHE_LIMIT)cache.clear();
  cache.set(key,value);
  return value;
};
/** Prepare a replacement before touching the visible surface or clipping the preview. */
export function detailCanvasFromBitmap(bitmap:ImageBitmap):HTMLCanvasElement|null {
  try {
    const canvas=document.createElement('canvas');
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    const context=canvas.getContext('bitmaprenderer');
    if(!context)return null;
    context.transferFromImageBitmap(bitmap);
    return canvas;
  }catch{return null;}
  finally{bitmap.close();}
}
/** Tiny overview cards do not need a 256px decoded texture per image. */
export function overviewSource(src:string,screenLongest:number):string {
  if(screenLongest>128)return src;
  const cached=overviewSources.get(src);
  if(cached!==undefined)return cached;
  let result=src;
  if(detailBase(src)){
    const url=new URL(src,typeof location==='undefined'?'http://local':location.href);
    if(url.pathname==='/api/local/thumb'){
      url.searchParams.set('pw','128');
      result=url.pathname+url.search;
    }
  }
  return remember(overviewSources,src,result);
}
/**
 * 放大到"高清还没到"的那段时间用什么底图。
 *
 * 现状是 preview 档固定 pw=1024：屏幕最长边到 3800px 时相当于被放大 3.7 倍，
 * 而金字塔第一块瓦片出来要等源图解码（16000×12000 实测 2.5 秒量级），
 * 这段时间用户看到的就是一片模糊——"放大后高清很慢"的体感主要来自这里。
 *
 * 服务端本地缩略接口支持到 pw=2048，拿来当过渡清晰度：晚一点点，但立刻清楚一倍。
 * 只在屏幕最长边超过 1600px 时才升，避免没放大过的图白下两倍体积。
 */
const DETAIL_PREVIEW_MIN_SCREEN = 1600;
const detailPreviewSources = new Map<string, string|null>();
export function detailPreviewSource(src: string, screenLongest: number): string | null {
  if (!(screenLongest > DETAIL_PREVIEW_MIN_SCREEN) || !src || !detailBase(src)) return null;
  const cached = detailPreviewSources.get(src);
  if (cached !== undefined || detailPreviewSources.has(src)) return cached ?? null;
  let result: string | null = null;
  try {
    const url = new URL(src, typeof location === 'undefined' ? 'http://local' : location.href);
    if (url.pathname === '/api/local/thumb' && url.searchParams.get('pw') !== '2048') {
      url.searchParams.set('pw', '2048');
      result = url.pathname + url.search;
    }
  } catch {
    result = null;
  }
  return remember(detailPreviewSources, src, result);
}
/** Match SVG image's default xMidYMid meet, including non-proportional node frames. */
export function fitDetailRect(element:{x:number;y:number;width:number;height:number},info:Pick<DetailInfo,'width'|'height'>){
  const scale=Math.min(element.width/info.width,element.height/info.height);
  const width=info.width*scale,height=info.height*scale;
  return{x:element.x+(element.width-width)/2,y:element.y+(element.height-height)/2,width,height};
}
/** Only indexed local raster endpoints support detail. Other hosts keep their LOD path. */
export function detailBase(src:string):string|null {
  if(!src)return null;
  if(localDetailSources.has(src))return localDetailSources.get(src)!;
  // In particular, never parse multi-megabyte data URLs on render/memo paths.
  if(!src.startsWith('/api/local/')&&!(typeof location!=='undefined'&&src.startsWith(location.origin+'/api/local/')))
    return remember(localDetailSources,src,null);
  try {
    const url=new URL(src,typeof location==='undefined'?'http://local':location.href);
    if(typeof location!=='undefined'&&url.origin!==location.origin)return remember(localDetailSources,src,null);
    if(!/^\/api\/local\/(file|thumb)$/.test(url.pathname)||!url.searchParams.get('root')||!url.searchParams.get('rel'))
      return remember(localDetailSources,src,null);
    const query=new URLSearchParams({root:url.searchParams.get('root')!,rel:url.searchParams.get('rel')!});
    return remember(localDetailSources,src,'/api/local/detail-'+`INFO?${query}`);
  }catch{return remember(localDetailSources,src,null);}
}
/** DZI levels are ceil(source / 2^(maxLevel-level)), not arbitrary resize sizes. */
export function planDetailTiles(info:DetailInfo,displayLongest:number,bounds:{left:number;top:number;right:number;bottom:number}):DetailTile[]{
  if(!(displayLongest>1024)||info.width<=0||info.height<=0)return [];
  const longest=Math.max(info.width,info.height);
  const level=Math.min(info.maxLevel,Math.max(info.maxLevel-6,info.maxLevel-Math.floor(Math.log2(longest/displayLongest))));
  const factor=2**(info.maxLevel-level),w=Math.ceil(info.width/factor),h=Math.ceil(info.height/factor),size=info.tileSize;
  const l=Math.max(0,Math.floor(bounds.left*w/size)),r=Math.min(Math.ceil(w/size)-1,Math.floor(bounds.right*w/size));
  const t=Math.max(0,Math.floor(bounds.top*h/size)),b=Math.min(Math.ceil(h/size)-1,Math.floor(bounds.bottom*h/size));
  if(r<l||b<t)return [];
  // Bounded even for degenerate rotated AABBs; retain the base preview underneath.
  const out:DetailTile[]=[];
  for(let y=t;y<=b;y++)for(let x=l;x<=r;x++)out.push({key:`${info.version}/${level}/${x}/${y}`,level,x,y,left:x*size/w,top:y*size/h,width:Math.min(size,w-x*size)/w,height:Math.min(size,h-y*size)/h});
  const cx=(bounds.left+bounds.right)/2,cy=(bounds.top+bounds.bottom)/2;
  return out.sort((a,b)=>Math.hypot(a.left+a.width/2-cx,a.top+a.height/2-cy)-Math.hypot(b.left+b.width/2-cx,b.top+b.height/2-cy)).slice(0,48);
}
