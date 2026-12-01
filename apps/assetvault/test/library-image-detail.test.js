import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arvimo-detail-test-'));
process.env.ASSETVAULT_THUMB_DIR=dir;
const {imageDetailInfo,imageDetailTile}=await import('../server/image-detail.mjs');

test('无损原生瓦片保留透明度与逐像素细节，并发请求共用一个金字塔',async()=>{
 const width=1600,height=1200,raw=Buffer.alloc(width*height*4);
 for(let i=0;i<width*height;i++){raw[i*4]=i%251;raw[i*4+1]=(i>>3)%253;raw[i*4+2]=(i>>8)%255;raw[i*4+3]=i%256;}
 const file=path.join(dir,'source.png');await sharp(raw,{raw:{width,height,channels:4}}).png().toFile(file);
 const info=await imageDetailInfo(file);
 const pending=await imageDetailInfo(file,{prepare:true});assert.equal(pending.ready,false);
 const results=await Promise.all([0,1,2].map(x=>imageDetailTile(file,{version:info.version,level:info.maxLevel,x,y:1})));
 const actual=await sharp(results[1]).ensureAlpha().raw().toBuffer();
 const expected=await sharp(file).extract({left:512,top:512,width:512,height:512}).raw().toBuffer();
 // Fully transparent RGB values may be canonicalized by WebP; compare visible pixels and alpha.
 for(let i=0;i<actual.length;i+=4){assert.equal(actual[i+3],expected[i+3]);if(expected[i+3])assert.deepEqual(actual.subarray(i,i+3),expected.subarray(i,i+3));}
 assert.equal((await fs.readdir(path.join(dir,'details'))).filter(n=>/^[a-f0-9]{40}$/.test(n)).length,1);
 assert.equal((await sharp(results[0]).metadata()).format,'webp');
 const cached=await imageDetailTile(file,{version:info.version,level:info.maxLevel,x:1,y:1});assert.deepEqual(cached,results[1]);
 assert.equal((await imageDetailInfo(file,{prepare:true})).ready,true);
 await assert.rejects(imageDetailTile(file,{version:info.version,level:info.maxLevel,x:-1,y:0}),/坐标/);
 await assert.rejects(imageDetailTile(file,{version:'stale',level:info.maxLevel,x:0,y:0}),/版本/);
 const low=await imageDetailTile(file,{version:info.version,level:info.maxLevel-1,x:0,y:0});
 assert.equal((await sharp(low).metadata()).width,512);
});

test('EXIF 方向与原图变更反映在瓦片尺寸和版本里',async()=>{
 const file=path.join(dir,'oriented.jpg');await sharp({create:{width:1200,height:800,channels:3,background:'red'}}).withMetadata({orientation:6}).jpeg().toFile(file);
 const info=await imageDetailInfo(file);assert.equal(info.width,800);assert.equal(info.height,1200);
 const tile=await imageDetailTile(file,{version:info.version,level:info.maxLevel,x:1,y:2});
 assert.deepEqual([(await sharp(tile).metadata()).width,(await sharp(tile).metadata()).height],[288,176]);
 await fs.utimes(file,new Date(),new Date(Date.now()+2000));
 assert.notEqual((await imageDetailInfo(file)).version,info.version);
});
