/** Decode and rasterize tiles off the UI thread, including lazy native decodes. */
import type {DetailTile} from '../utils/image-detail';
type Tile=DetailTile&{src:string};
const scope=self as unknown as {onmessage:(event:MessageEvent<Tile[]>)=>void;postMessage(value:unknown,transfer?:Transferable[]):void};
scope.onmessage=async({data:tiles})=>{
 const images:ImageBitmap[]=[];
 try{
  // Same bounded network/decode concurrency as the preparation queue.
  for(let i=0;i<tiles.length;i+=2){
   const batch=await Promise.all(tiles.slice(i,i+2).map(async tile=>{
    const response=await fetch(tile.src,{cache:'force-cache'});
    if(!response.ok)throw Error('Tile unavailable');
    return createImageBitmap(await response.blob());
   }));images.push(...batch);
  }
  const minX=Math.min(...tiles.map(t=>t.x)),minY=Math.min(...tiles.map(t=>t.y));
  const width=Math.max(...tiles.map((t,i)=>t.x*512+images[i].width))-minX*512;
  const height=Math.max(...tiles.map((t,i)=>t.y*512+images[i].height))-minY*512;
  const canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Offscreen canvas unavailable');
  images.forEach((image,i)=>{ctx.drawImage(image,(tiles[i].x-minX)*512,(tiles[i].y-minY)*512);image.close();});
  const bitmap=canvas.transferToImageBitmap();scope.postMessage({bitmap},[bitmap]);
 }catch{scope.postMessage({error:true});}
 finally{images.forEach(image=>image.close());}
};
