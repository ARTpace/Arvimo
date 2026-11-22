import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {heicPreview} from './heic-preview.mjs';

export function createPersonalMedia({dir,fetchImage,maxBytes=256*1024*1024}){
 const lanes=Array.from({length:3},()=>Promise.resolve());let lane=0,queued=0,closed=false;const pending=new Map(),generations=new Map(),controller=new AbortController();
 async function image(store,account,id){
  if(closed)throw Error('缩略图队列已关闭');
  const row=store.db.prepare("SELECT n.payload FROM personal_notes n JOIN personal_collections c ON n.account=c.account AND n.id=c.id WHERE n.account=? AND n.id=? AND c.state='present'").get(account,id);
  if(!row)throw Error('没有此收藏缩略图');const note=JSON.parse(row.payload),url=typeof note.thumb==='string'?note.thumb:note.thumbnail||note.cover?.url||note.url;
  if(!url)throw Error('这条收藏没有缩略图');let source=url;
  try{const parsed=new URL(url);if(/(?:^|\.)xhscdn\.com$/i.test(parsed.hostname)){for(const name of ['sign','t','expires','expire','token','auth_key'])parsed.searchParams.delete(name);source=parsed.href;}}catch{}
  const key=createHash('sha256').update(account+'|'+id+'|'+source).digest('hex');
  const cached=store.db.prepare('SELECT * FROM personal_media WHERE account=? AND key=?').get(account,key);
  if(cached){try{const bytes=await fs.readFile(path.join(dir,cached.file));store.db.prepare('UPDATE personal_media SET at=? WHERE account=? AND key=?').run(Date.now(),account,key);return bytes;}catch{store.db.prepare('DELETE FROM personal_media WHERE account=? AND key=?').run(account,key);}}
  // Serve an existing note cover immediately while a changed source is refreshed.
  // Old cache files remain usable across signed URL changes and process restarts.
  let previous;
  const old=store.db.prepare('SELECT file FROM personal_media WHERE account=? AND note=? ORDER BY at DESC LIMIT 1').get(account,id);
  if(old)try{previous=await fs.readFile(path.join(dir,old.file));}catch{}
  if(pending.has(key))return previous||pending.get(key);if(queued>=64){if(previous)return previous;throw Error('缩略图读取队列已满，请稍后重试');}queued++;
  const generation=generations.get(account)||0;
  const slot=lane++%lanes.length;
  const job=lanes[slot].catch(()=>{}).then(async()=>{
   if(closed)throw Error('缩略图队列已关闭');const remote=await fetchImage(url,{signal:controller.signal});const chunks=[];let size=0;
   try{for await(const part of remote.stream){size+=part.length;if(size>5*1024*1024)throw Error('缩略图过大');chunks.push(part);}}finally{remote.stream.destroy?.();}
   if(remote.status<200||remote.status>=300)throw Error('缩略图暂不可用');
   const input=Buffer.concat(chunks),mime=remote.mime||remote.headers?.['content-type']||'';if(!input.length||!/^image\//i.test(mime))throw Error('缩略图格式无效');
   const bytes=/^image\/hei[cf]/i.test(mime)?(await heicPreview(input,{card:true})).bytes:await sharp(input,{limitInputPixels:64*1024*1024}).rotate().resize({width:384,height:384,fit:'inside',withoutEnlargement:true}).webp({quality:80}).toBuffer();
   if(generation!==(generations.get(account)||0))return bytes;
   await fs.mkdir(dir,{recursive:true});try{await fs.writeFile(path.join(dir,key+'.tmp'),bytes);await fs.rename(path.join(dir,key+'.tmp'),path.join(dir,key));}finally{await fs.rm(path.join(dir,key+'.tmp'),{force:true}).catch(()=>{});}
   // The account may have been explicitly cleared while its download was pending.
   if(!store.db.prepare('SELECT 1 FROM personal_accounts WHERE id=?').get(account)){await fs.rm(path.join(dir,key),{force:true});throw Error('收藏账号已清除');}
   store.db.prepare('INSERT INTO personal_media(account,key,file,bytes,at,note) VALUES(?,?,?,?,?,?) ON CONFLICT(account,key) DO UPDATE SET file=excluded.file,bytes=excluded.bytes,at=excluded.at,note=excluded.note').run(account,key,key,bytes.length,Date.now(),id);
   let total=store.db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM personal_media').get().n;
   while(total>maxBytes){const old=store.db.prepare('SELECT * FROM personal_media ORDER BY at LIMIT 1').get();if(!old)break;await fs.rm(path.join(dir,old.file),{force:true});store.db.prepare('DELETE FROM personal_media WHERE account=? AND key=?').run(old.account,old.key);total-=old.bytes;}
   return bytes;
  }).catch(async error=>{if(previous)return previous;const old=store.db.prepare('SELECT file FROM personal_media WHERE account=? AND note=? ORDER BY at DESC LIMIT 1').get(account,id);if(old)try{return await fs.readFile(path.join(dir,old.file));}catch{}throw error;}).finally(()=>{queued--;pending.delete(key);});pending.set(key,job);lanes[slot]=job.catch(()=>{});return previous||job;
 }
 return {image,close:async()=>{closed=true;controller.abort();await Promise.allSettled(lanes);},usage:store=>({bytes:store.db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM personal_media').get().n,maxBytes}),clear:async(store,account)=>{generations.set(account,(generations.get(account)||0)+1);for(const row of store.db.prepare('SELECT file FROM personal_media WHERE account=?').all(account))await fs.rm(path.join(dir,row.file),{force:true});store.db.prepare('DELETE FROM personal_media WHERE account=?').run(account);}};
}
