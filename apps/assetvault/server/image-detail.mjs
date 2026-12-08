// On-demand lossless Deep Zoom pyramids. One native build at a time; browsers
// request only visible 512px tiles, never the decoded full-size source.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {thumbSourceStat} from './model-dependencies.mjs';
import {resolveUserPaths} from './data-dir.mjs';
const cacheRoot=path.join(process.env.ASSETVAULT_THUMB_DIR||path.join(resolveUserPaths().archiveRoot,'.assetvault-cache','thumbs'),'details');
const builds=new Map();
const failedBuilds=new Map();
let buildTail=Promise.resolve();
const BUDGET=1024**3;
let sharpInstance;
const getSharp=async()=>sharpInstance||=(await import('sharp')).default;

/**
 * 编码取向由设置决定（server/detail-settings.mjs）。
 * 写进 version 哈希：换档后旧缓存自然失效，切回来也不需要重建已经存在的那份。
 */
const ENCODINGS={
 lossless:{id:'lossless-v1',apply:sharp=>sharp.webp({lossless:true,effort:0})},
 lossy:{id:'lossy92-v1',apply:sharp=>sharp.webp({quality:92,effort:0})},
};
let encoding=ENCODINGS.lossless;
export function setDetailEncoding({lossy=false}={}){
 encoding=lossy?ENCODINGS.lossy:ENCODINGS.lossless;
 return encoding.id;
}
export const detailEncoding=()=>encoding.id;
async function checkedRoot(){
 await fs.mkdir(cacheRoot,{recursive:true});
 if((await fs.lstat(cacheRoot)).isSymbolicLink()||path.resolve(await fs.realpath(cacheRoot)).toLowerCase()!==path.resolve(cacheRoot).toLowerCase())throw Error('无效高清缓存目录');
}
export async function imageDetailInfo(file,{root,prepare=false}={}){
 const stat=await thumbSourceStat(file,{root});
 if(!stat?.isFile())throw Error('源文件不存在');
 const sharp=await getSharp();
 const meta=await sharp(file,{limitInputPixels:268402689}).metadata();
 if(meta.pages>1||!meta.width||!meta.height)throw Error('不支持多帧或无尺寸图片');
 const rotated=meta.orientation>=5&&meta.orientation<=8;
 const width=rotated?meta.height:meta.width,height=rotated?meta.width:meta.height;
 const version=crypto.createHash('sha1').update(`${path.resolve(file)}|${stat.size}|${stat.mtimeMs}|${encoding.id}`).digest('hex');
 const info={width,height,tileSize:512,maxLevel:Math.ceil(Math.log2(Math.max(width,height))),version};
 if(!prepare)return info;
 if(failedBuilds.has(version))throw Error(failedBuilds.get(version));
 await checkedRoot();
 const ready=await fs.access(path.join(cacheRoot,version,'ready.json')).then(()=>true,()=>false);
 if(!ready)void pyramid(file,info).catch(error=>{
  if(String(error.message).includes('队列已满'))return;
  if(failedBuilds.size>=64)failedBuilds.delete(failedBuilds.keys().next().value);
  failedBuilds.set(version,error.message);
 });
 return{...info,ready};
}
async function trim(){
 const entries=[];let total=0;
 for(const name of await fs.readdir(cacheRoot)){
  if(!/^[a-f0-9]{40}$/.test(name)||builds.has(name))continue;
  const dir=path.join(cacheRoot,name),stat=await fs.lstat(dir);
  if(!stat.isDirectory()||stat.isSymbolicLink())continue;
  const info=JSON.parse(await fs.readFile(path.join(dir,'ready.json'),'utf8').catch(()=>'{"bytes":0}'));
  total+=info.bytes;entries.push({dir,used:stat.mtimeMs,bytes:info.bytes});
 }
 for(const item of entries.sort((a,b)=>a.used-b.used)){
  if(total<=BUDGET)break;
  await fs.rm(item.dir,{recursive:true,force:true});total-=item.bytes;
 }
}
async function pyramid(file,info){
 await checkedRoot();const dir=path.join(cacheRoot,info.version);
 try{await fs.access(path.join(dir,'ready.json'));return dir;}catch{}
 if(builds.has(info.version))return builds.get(info.version);
 if(builds.size>=4)throw Error('高清生成队列已满，请稍后移动视口重试');
 const task=buildTail.catch(()=>{}).then(async()=>{
  // Publish ready.json last. Windows scanners/libvips may temporarily hold tile
  // handles after completion, making a whole-directory rename fail with EPERM.
  const staging=dir;
  await fs.mkdir(staging,{recursive:true});
  try{
   const sharp=await getSharp();
   const source=sharp(file,{limitInputPixels:268402689}).timeout({seconds:120}).rotate();
   await encoding.apply(source)
    // onepixel keeps standard DZI level numbers (maxLevel=ceil(log2(longest))).
    .tile({size:512,overlap:0,depth:'onepixel',layout:'dz',container:'fs'}).toFile(path.join(staging,'image'));
   let bytes=0;
   for(const level of await fs.readdir(path.join(staging,'image_files'))){
    const sub=path.join(staging,'image_files',level);
    if(!(await fs.stat(sub)).isDirectory())continue;
    for(const name of await fs.readdir(sub))bytes+=(await fs.stat(path.join(sub,name))).size;
   }
   if((await imageDetailInfo(file)).version!==info.version)throw Error('生成期间源图已变化');
   await fs.writeFile(path.join(staging,'ready.json'),JSON.stringify({bytes,...info}));
   return dir;
  }catch(error){await fs.rm(staging,{recursive:true,force:true,maxRetries:5,retryDelay:100}).catch(()=>{});throw error;}
 });
 builds.set(info.version,task);buildTail=task;
 try{return await task;}finally{builds.delete(info.version);trim().catch(()=>{});}
}
export async function imageDetailTile(file,{root,level,x,y,version}={}){
 const info=await imageDetailInfo(file,{root});
 if(version!==info.version)throw Error('图片版本已变化');
 const scale=2**(info.maxLevel-level),w=Math.ceil(info.width/scale),h=Math.ceil(info.height/scale);
 if(![level,x,y].every(Number.isSafeInteger)||level<Math.max(0,info.maxLevel-6)||level>info.maxLevel||x<0||y<0||x>=Math.ceil(w/512)||y>=Math.ceil(h/512))throw Error('无效瓦片坐标');
 const dir=await pyramid(file,info);
 const tile=path.join(dir,'image_files',String(level),`${x}_${y}.webp`);
 if(!(await fs.realpath(tile)).toLowerCase().startsWith((path.resolve(dir)+path.sep).toLowerCase()))throw Error('无效瓦片缓存路径');
 const buffer=await fs.readFile(tile);
 await fs.utimes(dir,new Date(),new Date()).catch(()=>{});
 return buffer;
}
export async function clearImageDetails(){
 await checkedRoot();let removed=0;
 for(const name of await fs.readdir(cacheRoot)){
  if(!/^[a-f0-9]{40}$/.test(name)||builds.has(name))continue;
  const dir=path.join(cacheRoot,name),stat=await fs.lstat(dir);
  if(stat.isDirectory()&&!stat.isSymbolicLink()){await fs.rm(dir,{recursive:true,force:true});removed++;}
 }
 failedBuilds.clear();return removed;
}
