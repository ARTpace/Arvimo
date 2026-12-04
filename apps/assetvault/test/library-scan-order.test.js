// 并发遍历的确定性：兄弟目录并发读（SFX_SCAN_PACKAGE_CONCURRENCY 默认 16）不能改变扫描结果。
// 输出数组最后按 mtime 排序，但「先遍历到的先入账」决定了截断时谁被保留——
// 并发一旦让顺序抖动，超过上限的库每次刷新丢掉的资产都不一样。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {scanLibraryPackages} from '../server/local-assets.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function sandbox(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'assetvault-scan-order-'));
 const write=(rel,data='x')=>{const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);};
 return {root,write,done:()=>fs.rmSync(root,{recursive:true,force:true})};
}
const pack=(box,rel,uid)=>box.write(`${rel}/info.json`,JSON.stringify({name:rel,uid}));
const pkgKey=item=>({rel:item.rel,uid:item.uid||null,bytes:item.bytes,mtime:item.mtime,fileCount:item.fileCount??null});
const fileKey=item=>({rel:item.rel,name:item.name,bytes:item.bytes,mtime:item.mtime});

test('兄弟目录并发遍历时，深层包仍被发现且一次不漏',async()=>{
 const box=sandbox();
 try{
  // 顶层三个包 + 一个「没有 info.json 的普通目录」里再藏一个包
  for(const name of ['c-pack','a-pack','b-pack'])pack(box,name,`uid-${name}`);
  pack(box,'grouped/deep-pack','uid-deep');
  // 叶子目录 ≥2 张图 → 会被识别成一个图片素材包，不是零散文件
  box.write('album/x.png',PNG);box.write('album/y.png',PNG);
  const {packages}=await scanLibraryPackages({roots:[box.root]});
  const rels=packages.map(pkg=>pkg.rel).sort();
  assert.deepEqual(rels,['a-pack','album','b-pack','c-pack','grouped/deep-pack']);
 }finally{box.done();}
});

test('同一棵树连扫两次，结果逐字段与顺序都一致',async()=>{
 const box=sandbox();
 try{
  for(let i=0;i<24;i++)pack(box,`pack-${String(i).padStart(2,'0')}`,`uid-${i}`);
  for(const name of ['m-a.png','m-b.png','m-c.png'])box.write(`loose/${name}`,PNG);
  const first=await scanLibraryPackages({roots:[box.root]});
  const second=await scanLibraryPackages({roots:[box.root]});
  assert.deepEqual(first.packages.map(pkgKey),second.packages.map(pkgKey));
  assert.deepEqual(first.files.map(fileKey),second.files.map(fileKey));
  assert.equal(first.truncated,second.truncated);
 }finally{box.done();}
});

test('截断档位下两次运行保留同一批文件',async()=>{
 const box=sandbox();
 try{
  // 用模型文件而不是图片：叶子目录 ≥2 张图会被识别成一个图片素材包，就测不到零散文件的截断了
  for(const name of ['m1.glb','m2.glb','m3.glb','m4.glb'])box.write(name,Buffer.alloc(16,1));
  const first=await scanLibraryPackages({roots:[box.root],limit:2});
  const second=await scanLibraryPackages({roots:[box.root],limit:2});
  assert.equal(first.truncated,true);
  assert.equal(first.files.length,2);
  assert.deepEqual(first.files.map(item=>item.name).sort(),second.files.map(item=>item.name).sort());
 }finally{box.done();}
});
