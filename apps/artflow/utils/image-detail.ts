export interface DetailInfo {width:number;height:number;tileSize:number;maxLevel:number;version:string;ready?:boolean}
export interface DetailTile {key:string;level:number;x:number;y:number;left:number;top:number;width:number;height:number}
const localDetailSources=new Map<string,string|null>();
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
  if(screenLongest>128||!detailBase(src))return src;
  const url=new URL(src,typeof location==='undefined'?'http://local':location.href);
  if(url.pathname!=='/api/local/thumb')return src;
  url.searchParams.set('pw','128');
  return url.pathname+url.search;
}
/** Match SVG image's default xMidYMid meet, including non-proportional node frames. */
export function fitDetailRect(element:{x:number;y:number;width:number;height:number},info:Pick<DetailInfo,'width'|'height'>){
  const scale=Math.min(element.width/info.width,element.height/info.height);
  const width=info.width*scale,height=info.height*scale;
  return{x:element.x+(element.width-width)/2,y:element.y+(element.height-height)/2,width,height};
}
/** Only indexed local raster endpoints support detail. Other hosts keep their LOD path. */
export function detailBase(src:string):string|null {
  // In particular, never parse multi-megabyte data URLs on render/memo paths.
  if(!src.startsWith('/api/local/')&&!(typeof location!=='undefined'&&src.startsWith(location.origin+'/api/local/')))return null;
  if(localDetailSources.has(src))return localDetailSources.get(src)!;
  try {
    const url=new URL(src,typeof location==='undefined'?'http://local':location.href);
    if(typeof location!=='undefined'&&url.origin!==location.origin)return null;
    if(!/^\/api\/local\/(file|thumb)$/.test(url.pathname)||!url.searchParams.get('root')||!url.searchParams.get('rel'))return null;
    const query=new URLSearchParams({root:url.searchParams.get('root')!,rel:url.searchParams.get('rel')!});
    const result='/api/local/detail-'+`INFO?${query}`;
    if(localDetailSources.size>=1024)localDetailSources.delete(localDetailSources.keys().next().value!);
    localDetailSources.set(src,result);return result;
  }catch{return null;}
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
