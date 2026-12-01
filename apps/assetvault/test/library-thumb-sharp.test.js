// 光栅缩略图必须走 sharp 原生插件，**不派生任何 ffmpeg 子进程**——
// 这是「打开图集不再弹命令行窗口」的彻底解法（不是只藏窗口，而是压根不起进程）。
//
// 为什么这样测而不是去 spy execFile：thumb-cache 顶层 `promisify(execFile)` 捕获的是
// ESM 命名空间里的原始函数，运行时无法替换，所以改测「路由 + 行为 + 静态结构」三重保证：
//   1. 路由：jpg/webp/avif/gif/bmp/tiff 属于 SHARP_EXT、不属于 ffmpeg 专属分支；
//   2. 行为：走 sharp 能产出合法的、被缩到目标宽度以内的 PNG；
//   3. 结构：SHARP_EXT 分支调用 sharpThumb，且只有 SHARP_UNAVAILABLE 时才回落 ffmpeg——
//      谁把 jpg 重新指回 ffmpeg 分支，这条静态守卫会直接挂。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

const cacheDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'thumb-sharp-test-'));
process.env.ASSETVAULT_THUMB_DIR = cacheDir;

const sharp = (await import('sharp')).default;
const { thumbFor, SHARP_EXT, FFMPEG_EXT } = await import('../server/thumb-cache.mjs');

test('注册表所有图片与环境格式均有缩略图入口',async()=>{
 const {FORMATS}=await import('../src/library/format-registry.js');
 const {canThumb}=await import('../server/thumb-cache.mjs');
 for(const item of Object.values(FORMATS).filter(item=>['image','env'].includes(item.kind)))assert.ok(canThumb('asset.'+item.ext),item.ext);
});

test('SVG与ICO实际生成PNG缩略图',async()=>{
 const svg=path.join(cacheDir,'cover.svg');
 await fsp.writeFile(svg,'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect width="64" height="48" fill="red"/></svg>');
 const png=await sharp(svg).png().toBuffer();
 const header=Buffer.alloc(22);header.writeUInt16LE(1,2);header.writeUInt16LE(1,4);header[6]=64;header[7]=48;header.writeUInt16LE(1,10);header.writeUInt16LE(32,12);header.writeUInt32LE(png.length,14);header.writeUInt32LE(22,18);
 const ico=path.join(cacheDir,'cover.ico');await fsp.writeFile(ico,Buffer.concat([header,png]));
 for(const file of [svg,ico]){const out=await thumbFor(file,{width:32});const size=pngSize(out.buffer);assert.ok(size.width<=32&&size.height<=32);}
});

test('BMP在原生解码不支持时仍能转成PNG和WebP',async()=>{
 const data=Buffer.alloc(70);data.write('BM');data.writeUInt32LE(70,2);data.writeUInt32LE(54,10);data.writeUInt32LE(40,14);data.writeInt32LE(2,18);data.writeInt32LE(2,22);data.writeUInt16LE(1,26);data.writeUInt16LE(24,28);data.writeUInt32LE(16,34);data.fill(128,54);
 const file=path.join(cacheDir,'cover.bmp');await fsp.writeFile(file,data);
 for(const format of ['png','webp']){const out=await thumbFor(file,{width:32,format});assert.equal(out.mime,'image/'+format);assert.ok(out.buffer.length>0);}
});

function pngSize(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG 签名');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test('PNG 缩略图不在服务端事件循环同步解压原始像素', async () => {
  const file = path.join(cacheDir, 'async-png-source.png');
  await sharp({ create: { width: 3200, height: 2400, channels: 4,
    background: { r: 40, g: 90, b: 160, alpha: 0.5 } } }).png().toFile(file);
  const inflate = zlib.inflateSync;
  let synchronousDecodes = 0;
  zlib.inflateSync = (...args) => { synchronousDecodes++; return inflate(...args); };
  let out;
  try { out = await thumbFor(file, { width: 256 }); }
  finally { zlib.inflateSync = inflate; }
  assert.equal(synchronousDecodes, 0, '已安装 sharp 时不能同步解压整张 PNG');
  assert.deepEqual(pngSize(out.buffer), { width: 256, height: 192 });
  const { data, info } = await sharp(out.buffer).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  assert.ok(data[3] >= 126 && data[3] <= 129, '保留透明度');
});

test('路由分工：jpg/webp/avif/gif/bmp/tiff 走 sharp，tga/exr/hdr 仍归 ffmpeg 兜底', () => {
  for (const ext of ['jpg', 'jpeg', 'jfif', 'webp', 'avif', 'gif', 'bmp', 'tif', 'tiff']) {
    assert.ok(SHARP_EXT.test(`a.${ext}`), `${ext} 应走 sharp`);
  }
  for (const ext of ['tga', 'exr', 'hdr']) {
    assert.ok(!SHARP_EXT.test(`a.${ext}`), `${ext} 不应走 sharp`);
    assert.ok(FFMPEG_EXT.test(`a.${ext}`), `${ext} 仍应可被解码通道处理`);
  }
});

test('jpg 缩略图由 sharp 生成，输出是合法且被缩小的 PNG', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'thumb-jpg-'));
  const src = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 40, g: 90, b: 160 } } }).jpeg().toBuffer();
  const file = path.join(dir, 'photo.jpg');
  await fsp.writeFile(file, src);

  const out = await thumbFor(file, { width: 257 });
  const { width, height } = pngSize(out.buffer);
  assert.ok(width <= 257 && height <= 257, `尺寸应 ≤257，实际 ${width}x${height}`);
  assert.equal(out.cached, false);
});

test('webp / tiff 同样走 sharp 产出缩略图', async () => {
  for (const [ext, make] of [
    ['webp', () => sharp({ create: { width: 900, height: 600, channels: 4, background: { r: 10, g: 200, b: 120 } } }).webp().toBuffer()],
    ['tiff', () => sharp({ create: { width: 700, height: 500, channels: 3, background: { r: 200, g: 30, b: 30 } } }).tiff().toBuffer()],
  ]) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `thumb-${ext}-`));
    const file = path.join(dir, `img.${ext}`);
    await fsp.writeFile(file, await make());
    const out = await thumbFor(file, { width: 200 });
    const { width, height } = pngSize(out.buffer);
    assert.ok(width <= 200 && height <= 200, `${ext} 尺寸应 ≤200，实际 ${width}x${height}`);
  }
});

test('SHARP_EXT 优先原生解码，失败再回落 ffmpeg', () => {
  const src = fs.readFileSync(new URL('../server/thumb-cache.mjs', import.meta.url), 'utf8');
  // 解码分支抽到 decodeToSize 里（主档派生复用同一条），所以从函数名定位，不再依赖 if/else 链的写法。
  const start = src.indexOf('if (SHARP_EXT.test(name))');
  assert.ok(start >= 0, '应存在 SHARP_EXT 分支');
  // 取 SHARP_EXT 起点到「最终兜底 return」之间的整段：含 sharp 主路径与 sharp 不可用时的回落。
  const tail = src.slice(start);
  const fallback = tail.indexOf('// tga/exr/hdr');
  const sharpBlock = tail.slice(0, fallback >= 0 ? fallback : tail.length);

  const tryBlock = sharpBlock.slice(0, sharpBlock.indexOf('catch'));
  assert.match(tryBlock, /sharpThumb\(/, 'SHARP_EXT 主路径必须调用 sharpThumb');
  assert.doesNotMatch(tryBlock, /ffmpegThumb\(/, 'SHARP_EXT 主路径不能调 ffmpegThumb');

  const catchBlock = sharpBlock.slice(sharpBlock.indexOf('catch'));
  assert.match(catchBlock, /ffmpegThumb\(/, 'sharp 不可用时回落 ffmpeg');
});

test('大图先落 1024 主档，更小的档从主档派生而不是再解一次原图', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'thumb-master-'));
  const w = 2400, h = 1600;
  // 噪点图压不小，才能越过「小文件不做主档」的门槛（512KB）。
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761 >>> 13) & 0xff;
  const file = path.join(dir, 'huge.jpg');
  await fsp.writeFile(file, await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer());
  assert.ok((await fsp.stat(file)).size > 512 * 1024, '样例需大于 512KB');

  const masters = () => fsp.readdir(cacheDir).then(names => names.filter(name => /-1024-.*\.png$/.test(name)));
  assert.equal((await masters()).length, 0, '还没请求过，不该有主档');

  const first = await thumbFor(file, { width: 512 });
  assert.ok(pngSize(first.buffer).width <= 512);
  const masterAfterFirst = await masters();
  assert.equal(masterAfterFirst.length, 1, '小档应从主档派生，主档要落盘');

  const masterPath = path.join(cacheDir, masterAfterFirst[0]);
  const stamp = (await fsp.stat(masterPath)).mtimeMs;
  await new Promise(resolve => setTimeout(resolve, 20));
  const second = await thumbFor(file, { width: 256 });
  assert.ok(pngSize(second.buffer).width <= 256, '第二档也要正确出图');
  assert.equal((await masters()).length, 1, '第二档不该再生成主档');
  assert.equal((await fsp.stat(masterPath)).mtimeMs, stamp, '第二档不该重解原图（主档没被重写）');
});
test('sharp 缩略图用可调压缩档（非最慢档 c9），参数集中成常量', () => {
  const src = fs.readFileSync(new URL('../server/thumb-cache.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /compressionLevel:\s*9/, '不应再用最慢的 c9（单张慢约 6 倍）');
  assert.match(src, /PNG_COMPRESSION_LEVEL/, '压缩档位应抽成可调常量');
  assert.match(src, /PNG_ADAPTIVE_FILTERING/, '自适应滤波开关也应抽成常量');
});
