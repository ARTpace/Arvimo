// Manual IAB acceptance fixture. No real platform account or browser requests.
// Run: node test/fixtures/personal-content-server.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import sharp from 'sharp';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'assetvault-personal-ui-'));
process.env.SFX_DATA_DIR=path.join(directory,'data');process.env.SFX_ACCOUNTS_DIR=path.join(directory,'accounts');process.env.SFX_ARCHIVE_DIR=path.join(directory,'assets');
const {createLibraryServer}=await import('../../server/library.mjs');
const cover=await sharp({create:{width:200,height:140,channels:3,background:'#687ad4'}}).png().toBuffer();
const notes=Array.from({length:130},(_,i)=>({pid:(i+1).toString(16).padStart(24,'0'),key:(i+1).toString(16).padStart(24,'0'),title:`验收数据 ${i} 图标设计`,author:'本地测试账号',url:'https://sns-img-qc.xhscdn.com/fixture.png',thumb:'https://sns-img-qc.xhscdn.com/fixture.png',pageUrl:'https://example.invalid/fixture/'+i,noteType:'normal'}));
const auth={requestOwner:()=> 'fixture-owner',gate:()=>false,currentUser:()=>({name:'本地验收 · 非真实账号'}),status:()=>({hasUsers:true,accounts:1}),handle:async(req,res,u)=>{if(u.pathname==='/api/auth/me'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({user:{name:'本地验收 · 非真实账号'},hasUsers:true,accounts:1}));return true;}return false;}};
const server=createLibraryServer({auth,collect:false,backup:false,cacheDir:process.env.SFX_DATA_DIR,archiveRoot:process.env.SFX_ARCHIVE_DIR,
 search:async()=>({models:[],hasMore:false}),scan:async()=>({models:[],hasMore:false}),
 pictureCollect:async()=>({items:notes.slice(0,24),platform:'xiaohongshu',truncated:false}),
 personalContentOptions:{file:path.join(directory,'personal.sqlite'),identify:async()=>'fixture-account',readAlbums:async()=>({userId:'fixture-account',boards:[],complete:true}),readCollect:async({limit})=>({items:notes.slice(0,limit),truncated:limit<notes.length}),fetchImage:async()=>({status:200,headers:{'content-type':'image/png'},stream:Readable.from([cover])})},
});
server.listen(4182,'127.0.0.1',()=>console.log('Personal collection fixture: http://127.0.0.1:4182'));
process.on('SIGINT',()=>server.close(()=>process.exit(0)));
