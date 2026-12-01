import type {DetailTile} from './image-detail';
// One active composition across the canvas, not one decoder worker per card.
let tail=Promise.resolve();
export function composeDetailSurface(tiles:(DetailTile&{src:string})[],signal:AbortSignal):Promise<ImageBitmap|null>{
 const result=tail.then(async()=>{
  if(signal.aborted||typeof OffscreenCanvas==='undefined')return null;
  const {default:DetailWorker}=await import('../workers/image-detail.worker.ts?worker&inline');
  if(signal.aborted)return null;
  return new Promise<ImageBitmap|null>(resolve=>{
   let worker:Worker;
   try{worker=new DetailWorker();}catch{resolve(null);return;}
   const finish=(bitmap:ImageBitmap|null)=>{
    clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();
    if(signal.aborted){bitmap?.close();resolve(null);}else resolve(bitmap);
   };
   const abort=()=>finish(null);
   const timer=setTimeout(abort,15000);
   signal.addEventListener('abort',abort,{once:true});
   worker.onmessage=(event:MessageEvent<{bitmap?:ImageBitmap}>)=>finish(event.data.bitmap??null);
   worker.onerror=event=>{event.preventDefault();finish(null);};
   worker.onmessageerror=()=>finish(null);
   worker.postMessage(tiles.map(tile=>({...tile,src:new URL(tile.src,location.href).href})));
  });
 }).catch(()=>null);
 tail=result.then(()=>{});return result;
}
