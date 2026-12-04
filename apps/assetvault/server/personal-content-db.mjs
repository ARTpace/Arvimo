import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {loadSqliteDriver} from './library-db.mjs';
import {extractReferences} from '../src/library/description-links.js';

export function personalScope(url){
 try{const u=new URL(url);if(!/^(www\.)?xiaohongshu\.com$/i.test(u.hostname))return null;
  if(/^\/user\/collect\/?$/.test(u.pathname))return u.searchParams.get('tab')==='note'?'collect':'albums';
  const id=u.pathname.match(/^\/board\/([a-f\d]{16,32})\/?$/i)?.[1];return id?'album:'+id:null;
 }catch{return null;}
}
const parse=value=>{try{return JSON.parse(value);}catch{return {};}};
const idOf=n=>String(n?.pid||n?.noteId||n?.key||'');
const safeNote=n=>Object.fromEntries(['pid','key','title','author','authorId','authorUrl','url','thumb','thumbnail','cover','width','height','type','noteType','play','mediaType','tags','description','pageUrl','source','xsecToken','videoUrl','videoAlternates','assetType','platform','collectedAt','referenceLinks'].filter(k=>n[k]!==undefined).map(k=>[k,n[k]]));

// ponytail: use the installed SQLite driver; one small account-scoped store, no second ORM.
export function createPersonalContentDb({Database,file,now=Date.now}){
 if(file!==':memory:')fs.mkdirSync(path.dirname(file),{recursive:true});
 const db=new Database(file);db.pragma('foreign_keys = ON');db.pragma('busy_timeout = 5000');db.pragma('journal_mode = WAL');
 const version=db.pragma('user_version',{simple:true});if(version>2){db.close();throw Error('收藏数据库版本高于当前应用，请更新应用');}
 db.transaction(()=>{db.exec(`
 CREATE TABLE IF NOT EXISTS personal_accounts(id INTEGER PRIMARY KEY,owner TEXT NOT NULL,platform TEXT NOT NULL,remote TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 0,at INTEGER NOT NULL,UNIQUE(owner,platform,remote));
 CREATE UNIQUE INDEX IF NOT EXISTS personal_active ON personal_accounts(owner,platform) WHERE active=1;
 CREATE TABLE IF NOT EXISTS personal_notes(account INTEGER NOT NULL REFERENCES personal_accounts(id),id TEXT NOT NULL,title TEXT NOT NULL,author TEXT NOT NULL,tags TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS personal_collections(account INTEGER NOT NULL,id TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'present',position REAL NOT NULL,version INTEGER NOT NULL DEFAULT 0,generation INTEGER NOT NULL DEFAULT 0,missing INTEGER NOT NULL DEFAULT 0,collected_at INTEGER,PRIMARY KEY(account,id),FOREIGN KEY(account,id) REFERENCES personal_notes(account,id));
 CREATE INDEX IF NOT EXISTS personal_list ON personal_collections(account,state,position,id);
 CREATE TABLE IF NOT EXISTS personal_albums(account INTEGER NOT NULL REFERENCES personal_accounts(id),id TEXT NOT NULL,title TEXT NOT NULL,payload TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL DEFAULT 0,generation INTEGER NOT NULL DEFAULT 0,missing INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS personal_album_notes(account INTEGER NOT NULL,album TEXT NOT NULL,id TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'present',position REAL NOT NULL,version INTEGER NOT NULL DEFAULT 0,generation INTEGER NOT NULL DEFAULT 0,missing INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(account,album,id),FOREIGN KEY(account,id) REFERENCES personal_notes(account,id));
 CREATE INDEX IF NOT EXISTS personal_members ON personal_album_notes(account,album,state,position,id);
 CREATE TABLE IF NOT EXISTS personal_sync_state(account INTEGER NOT NULL REFERENCES personal_accounts(id),scope TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(account,scope));
 CREATE TABLE IF NOT EXISTS personal_jobs(account INTEGER NOT NULL REFERENCES personal_accounts(id),kind TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(account,kind));
 CREATE TABLE IF NOT EXISTS personal_media(account INTEGER NOT NULL REFERENCES personal_accounts(id),key TEXT NOT NULL,file TEXT NOT NULL,bytes INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(account,key));
 CREATE TABLE IF NOT EXISTS personal_migrations(account INTEGER NOT NULL REFERENCES personal_accounts(id),source TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(account,source));
 `);if(!db.prepare("SELECT name FROM pragma_table_info('personal_media') WHERE name='note'").get())db.exec("ALTER TABLE personal_media ADD COLUMN note TEXT NOT NULL DEFAULT ''");db.exec('CREATE INDEX IF NOT EXISTS personal_media_note ON personal_media(account,note,at)');db.pragma('user_version = 2');})();
 const get=(sql,...args)=>db.prepare(sql).get(...args),all=(sql,...args)=>db.prepare(sql).all(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
 function active(owner){return get('SELECT * FROM personal_accounts WHERE owner=? AND platform=? AND active=1',owner,'xiaohongshu')||null;}
 const account=(owner,remote)=>get('SELECT * FROM personal_accounts WHERE owner=? AND platform=? AND remote=?',owner,'xiaohongshu',remote);
 function bind(owner,remote){if(!owner||!remote)throw Error('未确认收藏账号');return db.transaction(()=>{
  run('UPDATE personal_accounts SET active=0 WHERE owner=? AND platform=?',owner,'xiaohongshu');
  run('INSERT INTO personal_accounts(id,owner,platform,remote,active,at) VALUES(?,?,?,?,?,?) ON CONFLICT(owner,platform,remote) DO UPDATE SET active=1,at=excluded.at',randomBytes(6).readUIntBE(0,6),owner,'xiaohongshu',remote,1,now());return account(owner,remote);
 })();}
 function assertAccount(owner,id){const a=get('SELECT * FROM personal_accounts WHERE id=? AND owner=?',id,owner);if(!a)throw Error('无权读取此收藏账号');return a;}
 const state=(a,scope)=>parse(get('SELECT payload FROM personal_sync_state WHERE account=? AND scope=?',a,scope)?.payload);
 function setState(a,scope,value){run('INSERT INTO personal_sync_state VALUES(?,?,?) ON CONFLICT(account,scope) DO UPDATE SET payload=excluded.payload',a,scope,JSON.stringify(value));}
 const watermark=a=>Number(get('SELECT MAX(v) AS v FROM (SELECT version AS v FROM personal_collections WHERE account=? UNION ALL SELECT version AS v FROM personal_album_notes WHERE account=? UNION ALL SELECT version AS v FROM personal_albums WHERE account=?)',a,a,a)?.v)||0;
 function putNote(a,n){const id=idOf(n);if(!id)return '';const old=parse(get('SELECT payload FROM personal_notes WHERE account=? AND id=?',a,id)?.payload);const item={...old,...safeNote(n),pid:id,key:id,platform:'xiaohongshu'};
 item.referenceLinks=extractReferences(item.description||'');
  run('INSERT INTO personal_notes VALUES(?,?,?,?,?,?) ON CONFLICT(account,id) DO UPDATE SET title=excluded.title,author=excluded.author,tags=excluded.tags,payload=excluded.payload',a,id,item.title||'',item.author||'',JSON.stringify(item.tags||[]),JSON.stringify(item));return id;}
 function putAlbums(a,boards,{generation=0,watermark:mark=watermark(a),complete=false,mutation=false}={}){
  for(const b of boards){if(!b.id||b.id==='all')continue;const old=get('SELECT * FROM personal_albums WHERE account=? AND id=?',a,b.id);if(old&&!mutation&&(old.version>mark||parse(old.payload).localRemovedAt!==undefined&&now()-Number(parse(old.payload).localRemovedAt)<120000))continue;
   run('INSERT INTO personal_albums VALUES(?,?,?,?,1,?,?,0) ON CONFLICT(account,id) DO UPDATE SET title=excluded.title,payload=excluded.payload,active=1,version=excluded.version,generation=excluded.generation,missing=0',a,b.id,b.title||b.name||'',JSON.stringify(b),mutation?watermark(a)+1:old?.version||0,generation);}
  if(complete)run('UPDATE personal_albums SET missing=missing+1,active=CASE WHEN missing>=1 THEN 0 ELSE active END WHERE account=? AND generation<>? AND version<=?',a,generation,mark);
 }
 function savePage(a,scope,{items=[],boards=[],checkpoint,offset=0,generation=0,watermark:mark=watermark(a),complete=false,authoritative=false}={}){return db.transaction(()=>{
  if(scope==='albums')putAlbums(a,boards,{generation,watermark:mark,complete});
  else for(const [i,n]of items.entries()){
   const id=putNote(a,n);if(!id)continue;
   const old=get('SELECT * FROM personal_collections WHERE account=? AND id=?',a,id);
   const local=parse(get('SELECT payload FROM personal_notes WHERE account=? AND id=?',a,id)?.payload).localChange,protectedChange=local&&now()-local.at<120000;
   if((!old||old.version<=mark)&&!(protectedChange&&local.collected===false))run('INSERT INTO personal_collections VALUES(?,?,\'present\',?,?,?,?,?) ON CONFLICT(account,id) DO UPDATE SET state=\'present\',position=CASE WHEN ? THEN excluded.position ELSE personal_collections.position END,generation=excluded.generation,missing=0',a,id,offset+i,old?.version||0,generation,0,n.collectedAt||null,scope==='collect'&&offset>=0?1:0);
   if(scope.startsWith('album:')){const album=scope.slice(6),prior=get('SELECT version FROM personal_album_notes WHERE account=? AND album=? AND id=?',a,album,id);
    if((!prior||prior.version<=mark)&&!(protectedChange&&(local.collected===false||local.albumId&&local.albumId!==album||local.removedAlbum===album)))run('INSERT INTO personal_album_notes VALUES(?,?,?,\'present\',?,?,?,0) ON CONFLICT(account,album,id) DO UPDATE SET state=\'present\',position=excluded.position,generation=excluded.generation,missing=0',a,album,id,offset+i,prior?.version||0,generation);}
  }
  if(complete&&scope!=='albums'){
   const table=scope==='collect'?'personal_collections':'personal_album_notes',extra=scope==='collect'?'':' AND album=?';
   run(`UPDATE ${table} SET missing=missing+1,state=CASE WHEN ? OR missing>=1 THEN 'absent' ELSE state END WHERE account=? AND generation<>? AND version<=?${extra} AND NOT EXISTS(SELECT 1 FROM personal_notes n WHERE n.account=${table}.account AND n.id=${table}.id AND COALESCE(json_extract(n.payload,'$.localChange.at'),0)>?)`,authoritative?1:0,a,generation,mark,...(scope==='collect'?[]:[scope.slice(6)]),now()-120000);
   if(scope==='collect')run("UPDATE personal_album_notes SET state='absent' WHERE account=? AND version<=? AND id IN (SELECT id FROM personal_collections WHERE account=? AND state='absent')",a,mark,a);
  }
  if(checkpoint)setState(a,scope,checkpoint);
 })();}
 function status(a){return {accountId:a?.remote||'',saved:a?Number(get("SELECT count(*) AS n FROM personal_collections WHERE account=? AND state='present'",a.id).n):0,scopes:a?all('SELECT scope,payload FROM personal_sync_state WHERE account=?',a.id).map(r=>({scope:r.scope,...parse(r.payload)})):[],job:a?job(a.id,'sync'):null,settings:a?job(a.id,'settings'):{}};}
 function list(a,scope,{offset=0,limit=60,query='',unfiled=false}={}){
  limit=Math.min(192,Math.max(1,Number(limit)||48));offset=Math.max(0,Number(offset)||0);const info=status(a),base={platform:'xiaohongshu',source:'https://www.xiaohongshu.com/user/collect',localIndex:true,accountId:a?.remote||'',collectionLabel:'专辑',collectionCollectUrl:'https://www.xiaohongshu.com/user/collect',collectionHomeUrl:'https://www.xiaohongshu.com/explore',personalPaging:3,sync:info,offset,limit};
  if(!a)return {...base,mode:scope==='albums'?'boards':'images',items:[],boards:[],albums:[],total:0,truncated:false,warning:'尚未建立本地收藏索引，点击刷新开始读取'};
  const albums=all('SELECT id,title,payload FROM personal_albums WHERE account=? AND active=1 ORDER BY title',a.id).map(r=>{const payload=parse(r.payload),count=Number(get("SELECT count(*) AS n FROM personal_album_notes WHERE account=? AND album=? AND state='present'",a.id,r.id).n),complete=state(a.id,'album:'+r.id).complete===true;return {...payload,id:r.id,title:r.title,url:`https://www.xiaohongshu.com/board/${r.id}`,count,localCount:count,platformTotal:Number.isInteger(payload.count)?payload.count:null,countLabel:complete?`${count} 张`:`本地 ${count} 条 · 未读完`};});
  if(scope==='albums')return {...base,mode:'boards',boards:[{id:'all',title:'全部收藏笔记',url:'https://www.xiaohongshu.com/user/collect?tab=note',count:info.saved,countLabel:state(a.id,'collect').complete?`${info.saved} 张`:`本地 ${info.saved} 条 · 未读完`},...albums],albums,items:[],total:albums.length+1,truncated:false};
  const album=scope.startsWith('album:')?scope.slice(6):'',params=[a.id],where=["c.account=?","c.state='present'"];
  if(album){where.push("EXISTS(SELECT 1 FROM personal_album_notes m WHERE m.account=c.account AND m.id=c.id AND m.album=? AND m.state='present')");params.push(album);}
  if(unfiled)where.push("NOT EXISTS(SELECT 1 FROM personal_album_notes m JOIN personal_albums b ON b.account=m.account AND b.id=m.album WHERE m.account=c.account AND m.id=c.id AND m.state='present' AND b.active=1)");
  if(query){where.push("(n.title LIKE ? ESCAPE '\\' OR n.author LIKE ? ESCAPE '\\' OR n.tags LIKE ? ESCAPE '\\')");const q='%'+String(query).replace(/[\\%_]/g,'\\$&')+'%';params.push(q,q,q);}
  const from='FROM personal_collections c JOIN personal_notes n ON n.account=c.account AND n.id=c.id WHERE '+where.join(' AND '),total=Number(get('SELECT count(*) AS n '+from,...params).n);
  const items=all('SELECT n.payload,c.id '+from+' ORDER BY c.position,c.id LIMIT ? OFFSET ?',...params,limit,offset).map(row=>{
   const memberships=all("SELECT m.album,b.title FROM personal_album_notes m JOIN personal_albums b ON b.account=m.account AND b.id=m.album WHERE m.account=? AND m.id=? AND m.state='present' AND b.active=1",a.id,row.id);
   const scopes=info.scopes,allKnown=info.scopes.some(s=>s.scope==='albums'&&s.complete)&&albums.every(b=>scopes.some(s=>s.scope==='album:'+b.id&&s.complete));
   const payload=parse(row.payload);
   return {...payload,referenceLinks:Array.isArray(payload.referenceLinks)?payload.referenceLinks:extractReferences(payload.description||''),collected:true,albumId:memberships[0]?.album||'',albumName:memberships.map(m=>m.title).join('、'),albumMembership:memberships.length?'filed':allKnown?'unfiled':'unknown',albumIds:memberships.map(m=>m.album)};});
  const sync=state(a.id,scope);
  const missingCollections=scope==='collect'&&Number.isInteger(sync.platformTotal)&&sync.platformTotal>info.saved;
  return {...base,mode:'images',items,boards:[],albums,boardId:album,total,truncated:offset+items.length<total,query,order:'collected-desc',warning:sync.complete&&!missingCollections?'':`本地已保存 ${info.saved} 条，平台尚未完整同步`,nextOffset:offset+items.length};
 }
 function mutate(a,{note,collected,noteIds=[],album,removeAlbum='',targetAlbum='',removeFromAlbum=''}={}){return db.transaction(()=>{
  const v=watermark(a)+1;if(note)putNote(a,note);
  if(album)putAlbums(a,[album],{mutation:true});
  if(removeAlbum){const payload=parse(get('SELECT payload FROM personal_albums WHERE account=? AND id=?',a,removeAlbum)?.payload);payload.localRemovedAt=now();run('UPDATE personal_albums SET active=0,version=?,payload=? WHERE account=? AND id=?',v,JSON.stringify(payload),a,removeAlbum);run('UPDATE personal_collections SET version=? WHERE account=? AND id IN (SELECT id FROM personal_album_notes WHERE account=? AND album=?)',v,a,a,removeAlbum);run("UPDATE personal_album_notes SET state='absent',version=? WHERE account=? AND album=?",v,a,removeAlbum);}
  for(const id of noteIds){
   if(!get('SELECT 1 FROM personal_notes WHERE account=? AND id=?',a,id)){if(collected===false)continue;putNote(a,{pid:id});}
   if(typeof collected==='boolean')run("INSERT INTO personal_collections VALUES(?,?,?,?,?,0,0,NULL) ON CONFLICT(account,id) DO UPDATE SET state=excluded.state,version=excluded.version,missing=0,position=CASE WHEN excluded.state='present' AND personal_collections.state<>'present' THEN excluded.position ELSE personal_collections.position END",a,id,collected?'present':'absent',-now(),v);
   if(targetAlbum)run("INSERT INTO personal_collections VALUES(?,?,'present',?,?,0,0,NULL) ON CONFLICT(account,id) DO UPDATE SET state='present',version=excluded.version,missing=0",a,id,-now(),v);
   if(removeFromAlbum)run('UPDATE personal_collections SET version=? WHERE account=? AND id=?',v,a,id);
   if(collected===false||targetAlbum)run("UPDATE personal_album_notes SET state='absent',version=? WHERE account=? AND id=?",v,a,id);
   if(removeFromAlbum)run("UPDATE personal_album_notes SET state='absent',version=? WHERE account=? AND id=? AND album=?",v,a,id,removeFromAlbum);
   if(targetAlbum)run("INSERT INTO personal_album_notes VALUES(?,?,?,'present',?,?,0,0) ON CONFLICT(account,album,id) DO UPDATE SET state='present',version=excluded.version,missing=0",a,targetAlbum,id,-now(),v);
   const payload=parse(get('SELECT payload FROM personal_notes WHERE account=? AND id=?',a,id)?.payload);payload.localChange={...(payload.localChange||{}),at:now(),...(typeof collected==='boolean'?{collected}:{}),...(targetAlbum?{albumId:targetAlbum,collected:true}:{}),...(removeFromAlbum?{removedAlbum:removeFromAlbum}:{})};run('UPDATE personal_notes SET payload=? WHERE account=? AND id=?',JSON.stringify(payload),a,id);
  }
 })();}
 function job(a,kind){return parse(get('SELECT payload FROM personal_jobs WHERE account=? AND kind=?',a,kind)?.payload);}
 function saveJob(a,kind,value){run('INSERT INTO personal_jobs VALUES(?,?,?) ON CONFLICT(account,kind) DO UPDATE SET payload=excluded.payload',a,kind,JSON.stringify(value));}
 function importSnapshot(a,snapshot,source){if(!snapshot||snapshot.platform!=='xiaohongshu'||snapshot.accountId!==a.remote||!personalScope(snapshot.source||snapshot.url)||snapshot.localIndex)return false;
  if(get('SELECT 1 FROM personal_migrations WHERE account=? AND source=?',a.id,source))return false;
  return db.transaction(()=>{const scope=personalScope(snapshot.source||snapshot.url),existing=state(a.id,scope);savePage(a.id,scope,{items:(snapshot.items||[]).slice(0,240).filter(n=>!get('SELECT 1 FROM personal_collections WHERE account=? AND id=?',a.id,idOf(n))),boards:(snapshot.boards||[]).filter(b=>!get('SELECT 1 FROM personal_albums WHERE account=? AND id=?',a.id,b.id)),checkpoint:existing.status?existing:{complete:false,status:'partial',reason:'旧快照迁入，尚未完整同步'}});run('INSERT INTO personal_migrations VALUES(?,?,?)',a.id,source,now());return true;})();}
 function clear(owner,id){assertAccount(owner,id);db.transaction(()=>{for(const table of ['personal_album_notes','personal_collections','personal_notes','personal_albums','personal_sync_state','personal_jobs','personal_media','personal_migrations'])run(`DELETE FROM ${table} WHERE account=?`,id);run('DELETE FROM personal_accounts WHERE id=?',id);})();}
 function ledger(a){return {
  read:()=>{const value=job(a,'ledger');const filed=Object.fromEntries(all("SELECT m.id,m.album FROM personal_album_notes m JOIN personal_albums b ON b.account=m.account AND b.id=m.album WHERE m.account=? AND m.state='present' AND b.active=1",a).map(r=>[r.id,r.album]));return {filed,tags:value.tags||{},plans:value.plans||[]};},
  write:value=>{saveJob(a,'ledger',{tags:value.tags||{},plans:value.plans||[]});for(const [id,tag]of Object.entries(value.tags||{}))if(get('SELECT 1 FROM personal_notes WHERE account=? AND id=?',a,id))putNote(a,{pid:id,tags:tag.tags||[]});},
 };}
 return {active,bind,assertAccount,state,setState,watermark,savePage,putAlbums:(...args)=>db.transaction(putAlbums)(...args),status,list,mutate,job,saveJob,ledger,importSnapshot,clear,backup:file=>db.backup(file),close:()=>db.close(),db};
}
export async function openPersonalContentDb(options){const module=await loadSqliteDriver(options.importer);return createPersonalContentDb({...options,Database:module.default||module.Database||module});}
