import React,{useEffect,useLayoutEffect,useId,useRef,useState} from 'react';
import type {ImageElement} from '../types';
import type {CanvasViewportStore} from '../utils/viewport-store';
import {detailBase,detailCanvasFromBitmap,fitDetailRect,planDetailTiles,type DetailInfo,type DetailTile} from '../utils/image-detail';
import {composeDetailSurface} from '../utils/imageDetailComposition';

/** Throttled live planning; the worker owns bounded tile fetch/decode. */
export function ImageDetailLayer({element,imageRef,viewportStore,zoom,enabled=true,disabled,children}:{element:ImageElement;imageRef:React.RefObject<SVGImageElement|null>;viewportStore?:CanvasViewportStore;zoom:number;enabled?:boolean;disabled:boolean;children:React.ReactNode}){
 const [tiles,setTiles]=useState<(DetailTile&{src:string})[]>([]);
 const [surface,setSurface]=useState<{base:string;tiles:typeof tiles;canvas:HTMLCanvasElement;left:number;top:number;width:number;height:number}|null>(null);
 const surfaceHostRef=useRef<HTMLDivElement|null>(null);
 const maskId=useId().replace(/:/g,'');
 const infoRef=useRef<DetailInfo|null>(null);
 const base=detailBase(element.originalHref||element.href);
 const sourceRef=useRef(base);
 useEffect(()=>{
  if(sourceRef.current===base)return;
  sourceRef.current=base;
  infoRef.current=null;setTiles([]);setSurface(null);
 },[base]);
 useEffect(()=>{
  if(!base||disabled||!enabled){setTiles(old=>old.length?[]:old);setSurface(null);return;}
  let live=true,loading=false,timer:ReturnType<typeof setTimeout>|undefined,controller:AbortController|undefined;
  let planKey='';
  const plan=async()=>{
   const image=imageRef.current,svg=image?.ownerSVGElement,ctm=image?.getScreenCTM();
   if(!image||!svg||!ctm||!live)return;
   const pixelScale=Math.hypot(ctm.a,ctm.b)*Math.min(2,window.devicePixelRatio||1);
   const display=Math.max(element.width,element.height)*pixelScale;
   if(display<=512)return;
   const inverse=ctm.inverse(),r=svg.getBoundingClientRect();
   const corners=[[r.left,r.top],[r.right,r.top],[r.left,r.bottom],[r.right,r.bottom]].map(([x,y])=>new DOMPoint(x,y).matrixTransform(inverse));
   const view={left:Math.min(...corners.map(p=>p.x)),right:Math.max(...corners.map(p=>p.x)),top:Math.min(...corners.map(p=>p.y)),bottom:Math.max(...corners.map(p=>p.y))};
   if(element.x+element.width<view.left||element.x>view.right||element.y+element.height<view.top||element.y>view.bottom)return;
   try{
    if(!infoRef.current){
     if(loading)return;
     loading=true;controller=new AbortController();
     try{
      const response=await fetch(base.replace('INFO','info'),{signal:controller.signal});
      if(!response.ok)throw Error('高清信息不可用');
      const info=await response.json() as DetailInfo;
      if(!live)return;
      if(info.ready===false){schedule(160);return;}
      infoRef.current=info;
      // Recompute against the latest camera immediately, without another idle wait.
      schedule(0);return;
     }finally{loading=false;}
    }
    if(display<=1024)return;
    const fitted=fitDetailRect(element,infoRef.current);
    const bounds={left:Math.max(0,(view.left-fitted.x)/fitted.width),right:Math.min(1,(view.right-fitted.x)/fitted.width),top:Math.max(0,(view.top-fitted.y)/fitted.height),bottom:Math.min(1,(view.bottom-fitted.y)/fitted.height)};
    const wanted=planDetailTiles(infoRef.current,Math.max(fitted.width,fitted.height)*pixelScale,bounds);
    const key=wanted.map(tile=>tile.key).sort().join('|');if(key===planKey)return;planKey=key;
    setTiles(wanted.map(tile=>({...tile,src:base.replace('INFO','tile')+`&v=${infoRef.current!.version}&level=${tile.level}&x=${tile.x}&y=${tile.y}`})));
   }catch{/* Existing preview remains visible on unsupported files or native decode failure. */}
  };
  // Continuous movement must not keep pushing the request into the future.
  const schedule=(delay=80)=>{
   if(!live)return;
   if(delay===0){clearTimeout(timer);timer=undefined;}
   if(timer!==undefined)return;
   timer=setTimeout(()=>{timer=undefined;void plan();},delay);
  };
  const unsubscribe=viewportStore?.subscribeLive(()=>schedule());
  const observer=new ResizeObserver(()=>schedule());if(imageRef.current?.ownerSVGElement)observer.observe(imageRef.current.ownerSVGElement);
  schedule(0);
  return()=>{live=false;clearTimeout(timer);controller?.abort();unsubscribe?.();observer.disconnect();};
 },[base,enabled,disabled,element.x,element.y,element.width,element.height,element.rotation,viewportStore,zoom,imageRef]);
 useEffect(()=>{
  if(!tiles.length||!base)return;
  const controller=new AbortController();
  // Compose on an integer pixel grid before scaling once. Separate SVG images
  // produce hairline seams at fractional camera scales, especially over white.
  // One worker pass fetches and decodes the requested tiles; do not predecode
  // them a second time through the ordinary image preparation queue.
  const timer=setTimeout(()=>{void composeDetailSurface(tiles,controller.signal).then(bitmap=>{
   if(!bitmap)return;
   if(controller.signal.aborted){bitmap.close();return;}
   const canvas=detailCanvasFromBitmap(bitmap);
   if(!canvas)return; // Keep the previous surface/preview on unsupported contexts or transfer failure.
   canvas.style.cssText='display:block;width:100%;height:100%';
   const left=Math.min(...tiles.map(t=>t.left)),top=Math.min(...tiles.map(t=>t.top));
   setSurface({base,tiles,canvas,left,top,width:Math.max(...tiles.map(t=>t.left+t.width))-left,height:Math.max(...tiles.map(t=>t.top+t.height))-top});
  }).catch(()=>{});},16);
  return()=>{controller.abort();clearTimeout(timer);};
 },[base,tiles,viewportStore]);
 const ready=enabled&&!disabled&&surface?.base===base;
 /** 淡入完成前不挖底图：让高清层盖在完整预览上渐显，避免"糊→清"硬切产生的跳变。 */
 const [visible,setVisible]=useState(false);
 /** 淡入结束后把预览在瓦片覆盖区挖空，避免半透明边二次混色。 */
 const [settled,setSettled]=useState(false);
 useEffect(()=>{
  if(!ready){setVisible(false);setSettled(false);return;}
  // 先以 opacity:0 挂上，下一帧再翻到 1，CSS 过渡才有起点。
  let frame=window.requestAnimationFrame(()=>{frame=0;setVisible(true);});
  const timer=window.setTimeout(()=>setSettled(true),220);
  return()=>{if(frame)window.cancelAnimationFrame(frame);window.clearTimeout(timer);};
 },[ready]);
 useLayoutEffect(()=>{
  const host=surfaceHostRef.current;if(!host||!surface||!ready)return;
  // Swap an already-filled canvas; never resize/clear the one currently on screen.
  host.replaceChildren(surface.canvas);
 },[surface,ready]);
 const fitted=infoRef.current?fitDetailRect(element,infoRef.current):element;
 const rect=(tile:DetailTile)=>({x:fitted.x+tile.left*fitted.width,y:fitted.y+tile.top*fitted.height,width:tile.width*fitted.width,height:tile.height*fitted.height});
 return <g>
  {/* This preview path stays mounted across threshold crossings and tile commits. */}
  <g key="preview" clipPath={settled?`url(#${maskId})`:undefined}>{children}</g>
  {ready&&surface&&<>
  {/* Knock out covered base pixels to preserve translucent edges; no alpha double blending. */}
  <defs><clipPath id={maskId} clipPathUnits="userSpaceOnUse">
   {/* Geometry clipping avoids allocating/rasterizing a full-image alpha mask. */}
   <path clipRule="evenodd" d={[
    `M${element.x} ${element.y}h${element.width}v${element.height}h${-element.width}Z`,
    ...surface.tiles.map(tile=>{const r=rect(tile);return `M${r.x} ${r.y}h${r.width}v${r.height}h${-r.width}Z`;})
   ].join(' ')}/>
  </clipPath></defs>
  {/* 几何完全继承预览：替换时零位移，只做 200ms 透明度过渡。 */}
  <g opacity={element.opacity??1} clipPath={element.borderRadius?`url(#clip-${element.id})`:undefined} pointerEvents="none"
    style={{opacity:visible?1:0,transition:'opacity 200ms ease-out'}} data-detail-fade={settled?'settled':(visible?'in':'pending')}>
   <foreignObject x={fitted.x+surface.left*fitted.width} y={fitted.y+surface.top*fitted.height} width={surface.width*fitted.width} height={surface.height*fitted.height}>
    <div ref={surfaceHostRef} data-detail-tile={surface.tiles.map(tile=>tile.key).join('|')} style={{width:'100%',height:'100%'}}/>
   </foreignObject>
  </g>
  <rect x={element.x} y={element.y} width={element.width} height={element.height} fill="transparent" pointerEvents="all"
    clipPath={element.borderRadius?`url(#clip-${element.id})`:undefined} data-detail-hit-target=""/>
  </>}
 </g>;
}
