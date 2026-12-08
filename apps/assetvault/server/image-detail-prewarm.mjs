// 高清金字塔预建队列。
//
// 背景：金字塔原本是「首次查看才建」。用户在画布上放大到巨图时，服务端才开始构建，
// 客户端就一直等 ready.json（实测首次高清 3603ms）。这段时间前端做不了任何补偿，
// 只能把构建提前到用户不看的时刻。
//
// 只预建长边 ≥ MIN_LONG_EDGE 的图：小图的 1024 代理放大后依然够看，建金字塔是纯浪费磁盘和 CPU。
// 串行 + 静默间隔，避免和用户的实际操作抢资源；任何失败都不影响导入和画布。
import {imageDetailInfo} from './image-detail.mjs';

/** 长边小于这个值不预建（1024 代理放大后视觉上够用）。 */
const MIN_LONG_EDGE=4096;
/** 队列上限：再多就以用户实时请求为准，不再排队。 */
const MAX_QUEUE=24;
/** 导入后先等前端把卡片铺出来，再开始啃大图。 */
const DEFER_MS=15000;
/** 两次预建之间的静默间隔。 */
const GAP_MS=4000;

const disabled=process.env.ASSETVAULT_DETAIL_PREWARM==='0';
const queue=[];
const seen=new Set();
let timer=null;
let running=false;

const IMAGE_EXT=/\.(png|jpe?g|webp|tiff?|bmp|avif)$/i;

function schedule(delay){
 if(timer!==null||running)return;
 timer=setTimeout(()=>{timer=null;void pump();},delay);
 if(timer.unref)timer.unref();
}

async function pump(){
 if(!queue.length)return;
 running=true;
 const file=queue.shift();
 try{
  // 先只读元数据：低于门槛的直接放弃，不进构建队列。
  const info=await imageDetailInfo(file);
  if(Math.max(info.width,info.height)>=MIN_LONG_EDGE){
   // prepare 内部是 fire-and-forget：这里只是把构建提前启动，不等它跑完。
   await imageDetailInfo(file,{prepare:true});
  }
 }catch{
  // 多帧图、损坏文件、源文件变化等：预建失败是正常情况，静默跳过。
 }finally{
  running=false;
  if(queue.length)schedule(GAP_MS);
 }
}

/**
 * 资产入库后调用。只负责排队，不做任何同步 IO，也不抛错。
 * @returns {boolean} 是否真的入队（便于测试断言）
 */
export function scheduleDetailPrewarm(asset){
 if(disabled)return false;
 try{
  if(!asset||typeof asset.filePath!=='string'||!asset.filePath)return false;
  const file=asset.filePath;
  if(!IMAGE_EXT.test(file))return false;
  if(seen.has(file)||queue.length>=MAX_QUEUE)return false;
  seen.add(file);
  queue.push(file);
  schedule(DEFER_MS);
  return true;
 }catch{return false;}
}

/** 诊断用：当前排队情况。 */
export function detailPrewarmState(){
 return {queued:queue.length,pending:[...queue],running,disabled};
}
