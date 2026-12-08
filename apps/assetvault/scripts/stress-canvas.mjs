// Visible-browser stress fixture; serves the real built canvas on an isolated origin.
// node scripts/stress-canvas.mjs — open the printed URL, click Start.
// No library database, login, or production canvas is used.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';
import os from 'node:os';
process.env.ASSETVAULT_THUMB_DIR=await fs.mkdtemp(path.join(os.tmpdir(),'arvimo-stress-detail-'));
const {imageDetailInfo,imageDetailTile}=await import('../server/image-detail.mjs');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dist=path.resolve(root,process.env.ARTFLOW_DIST||'../artflow/dist');
const output=path.resolve(root,'docs/canvas-stress-results');
const sources=[
 'J:/资产/画布导入/b8bae6e31f8818177c1aba85/洋洋风华.jpg',
 'J:/资产/画布导入/b8bae6e31f8818177c1aba85/【5.7羊羊风华城】三视图和细化.png',
];
const metadata=await Promise.all(sources.map(file=>sharp(file).metadata()));
const bases=new Map();
for(let i=0;i<sources.length;i++)for(const size of [128,256,512,1024,2048]){
 bases.set(`${i}/${size}`,await sharp(sources[i]).resize(size,size,{fit:'inside'}).png().toBuffer());
}
let active=0;const waiting=[];const cache=new Map();
const stats={requests:0,generated:0,bytes:0,originalRequests:0,maxActive:0,detailRequests:0,detailBytes:0};
async function image(id,size){
 const key=`${id}/${size}`;if(cache.has(key))return cache.get(key);
 const task=(async()=>{
  if(active>=2)await new Promise(resolve=>waiting.push(resolve));
  active++;stats.maxActive=Math.max(stats.maxActive,active);
  try{
   const label=Buffer.from(`<svg width="${size}" height="48"><rect width="104" height="32" fill="#121212"/><text x="5" y="23" fill="white" font-size="19">图 ${id}</text></svg>`);
   const data=await sharp(bases.get(`${id%2}/${size}`)).composite([{input:label,left:0,top:0}]).jpeg({quality:90}).toBuffer();
   stats.generated++;return data;
  }finally{active--;waiting.shift()?.();}
 })();cache.set(key,task);return task;
}
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://local');
  if(req.method==='POST'&&url.pathname==='/result'){
   let body='';for await(const chunk of req){body+=chunk;if(body.length>2e6)throw Error('result too large');}
   const result=JSON.parse(body);await fs.mkdir(output,{recursive:true});
   await fs.writeFile(path.join(output,'latest.json'),JSON.stringify({...result,server:{...stats,rssMiB:Math.round(process.memoryUsage().rss/1048576)}},null,2));
   res.end('saved');return;
  }
  if(url.pathname==='/stats'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(stats));return;}
  if(url.pathname==='/fixture'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(metadata.map(m=>({width:m.width,height:m.height}))));return;}
  if(url.pathname.startsWith('/api/local/')){
   const id=Number.parseInt(url.searchParams.get('rel'),10);
   if(url.searchParams.get('root')!=='fixture'||!Number.isInteger(id)||id<0||id>=1000)throw Error('invalid fixture');
   const file=sources[id%2];
   if(url.pathname==='/api/local/detail-info'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await imageDetailInfo(file,{prepare:true})));return;}
   if(url.pathname==='/api/local/detail-tile'){
    stats.detailRequests++;
    const data=await imageDetailTile(file,{version:url.searchParams.get('v'),level:Number(url.searchParams.get('level')),x:Number(url.searchParams.get('x')),y:Number(url.searchParams.get('y'))});
    stats.detailBytes+=data.length;res.setHeader('Content-Type','image/webp');res.end(data);return;
   }
   if(url.pathname==='/api/local/thumb'){
    const data=await image(id,Number(url.searchParams.get('pw'))||1024);stats.requests++;stats.bytes+=data.length;
    res.setHeader('Content-Type','image/jpeg');res.setHeader('Cache-Control','public,max-age=3600');res.end(data);return;
   }
   throw Error('Original must not be loaded by local detail renderer');
  }
  const match=/^\/media\/(\d+)\/(256|512|1024|original)\.jpg$/.exec(url.pathname);
  if(match){
   const id=Number(match[1]);stats.requests++;
   const data=match[2]==='original'?(stats.originalRequests++,await fs.readFile(sources[id%2])):await image(id,Number(match[2]));
   stats.bytes+=data.length;res.setHeader('Content-Type',match[2]==='original'&&id%2?'image/png':'image/jpeg');
   res.setHeader('Cache-Control','public,max-age=3600');res.end(data);return;
  }
  const file=url.pathname==='/'?path.join(root,'scripts/stress-canvas.html'):path.resolve(dist,'.'+decodeURIComponent(url.pathname));
  if(url.pathname!=='/'&&!file.startsWith(dist+path.sep)){res.writeHead(403).end();return;}
  const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'}[path.extname(file)]||'application/octet-stream';
  res.setHeader('Content-Type',mime);res.end(await fs.readFile(file));
 }catch(error){res.writeHead(500);res.end(String(error));}
});
server.listen(0,'127.0.0.1',()=>console.log(`STRESS_URL=http://127.0.0.1:${server.address().port}/`));
process.on('SIGINT',()=>server.close(()=>process.exit()));
