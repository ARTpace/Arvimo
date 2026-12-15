// 桌面版（Tauri / NSIS）sharp 原生依赖装配。
//
// 为什么必须有这一步：card-thumbnail.mjs / heic-preview.mjs / image-detail.mjs 等用
// sharp 做缩略图与转码，安装包里原本只有 better-sqlite3 闭包，sharp 裸导入直接
// ERR_MODULE_NOT_FOUND，启动即报「本地服务启动失败」。装配方式与 SQLite 闭包一致：
// 把运行期文件放进 sidecar-server/node_modules/，server/ 逐级向上自然命中，服务端零改动。
//
// 纪律：
//  - 只带运行期文件（JS/CJS/MJS + libvips DLL + .node + package.json + LICENSE），
//    install/、src/、文档、测试不带。
//  - 依赖清单是数据；每次装配校验闭包，升级 sharp 换了平台包名会立刻报错。
//  - 用安装包内置的 node.exe 亲自渲染一张 8x8 PNG，libvips 加载一次验完。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';

/** 运行期依赖闭包（含 @img 平台包）。sharp 的安装期工具不带。 */
export const RUNTIME_PACKAGES = Object.freeze([
  'sharp',
  '@img/sharp-win32-x64',
  '@img/colour',
  'detect-libc',
  'semver',
]);

const SKIP_DIRS = new Set(['install', 'src', 'docs', 'test', 'tests', 'node_modules', '.github']);
const CODE_EXTS = new Set(['.js', '.cjs', '.mjs', '.json', '.node', '.dll', '.d.ts']);
const LICENSE_RE = /^licen[cs]e(\..+)?$/i;

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), {recursive: true});
  fs.copyFileSync(from, to);
}

/** 递归复制一个包，只放行运行期文件。 */
function copyPackage(modulesRoot, targetRoot, name, copied) {
  const from = path.join(modulesRoot, name);
  if (!fs.existsSync(from)) throw Error(`缺少运行期依赖 ${name}：请在库工程执行 npm install`);
  const to = path.join(targetRoot, name);
  const record = dst => copied.push(path.relative(targetRoot, dst).split(path.sep).join('/'));
  const walk = (srcDir, dstDir) => {
    for (const entry of fs.readdirSync(srcDir, {withFileTypes: true})) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
        walk(path.join(srcDir, entry.name), path.join(dstDir, entry.name));
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (!LICENSE_RE.test(entry.name) && !CODE_EXTS.has(ext)) continue;
      const dst = path.join(dstDir, entry.name);
      copyFile(path.join(srcDir, entry.name), dst);
      record(dst);
    }
  };
  walk(from, to);
}

/** 升级依赖却没同步清单时，宁可中止打包也不产出一个运行时才崩的安装包。 */
export function validateSharpClosure(modulesRoot) {
  const missing = [];
  for (const name of RUNTIME_PACKAGES) {
    const manifest = path.join(modulesRoot, name, 'package.json');
    if (!fs.existsSync(manifest)) { missing.push(`${name}（包不存在，请执行 npm install）`); continue; }
    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    for (const dep of Object.keys(pkg.dependencies || {})) {
      if (RUNTIME_PACKAGES.includes(dep)) continue;
      missing.push(`${name} → ${dep}`);
    }
  }
  if (missing.length) throw Error(`sharp 闭包出现未装配的包：${missing.join('、')}。请更新 RUNTIME_PACKAGES`);
}

const SMOKE_SOURCE = `
import sharp from 'sharp';
const buf = await sharp({create:{width:8,height:8,channels:3,background:{r:10,g:20,b:30}}}).png().toBuffer();
if (buf.length < 10) throw Error('sharp 渲染输出为空');
console.log('SHARP_OK vips=' + sharp.versions.vips);
`;

export function smokeSharp({sidecar, nodeExe}) {
  if (!nodeExe || !fs.existsSync(nodeExe)) return null;
  const smokeFile = path.join(sidecar, `.sharp-smoke-${process.pid}.mjs`);
  fs.writeFileSync(smokeFile, SMOKE_SOURCE, 'utf8');
  const env = {...process.env};
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  try {
    const out = execFileSync(nodeExe, [smokeFile], {
      cwd: sidecar, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (!String(out).includes('SHARP_OK')) throw Error(`冒烟没有通过：${String(out).trim()}`);
    return String(out).trim();
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || '').trim().slice(0, 1200);
    throw Error(`内置 Node 加载 sharp 失败（libvips / 依赖不匹配）：${detail}`);
  } finally {
    try { fs.unlinkSync(smokeFile); } catch {}
  }
}

/** 把 sharp 运行期闭包装进 sidecar-server/node_modules 并做渲染冒烟。 */
export function assembleSharp({libraryProject, sidecar, nodeExe = null, onLog = () => {}} = {}) {
  if (!libraryProject || !sidecar) throw Error('缺少 libraryProject / sidecar 路径');
  const modulesRoot = path.join(libraryProject, 'node_modules');
  const targetRoot = path.join(sidecar, 'node_modules');
  validateSharpClosure(modulesRoot);

  const pkg = JSON.parse(fs.readFileSync(path.join(modulesRoot, 'sharp', 'package.json'), 'utf8'));
  const nativeDll = path.join(modulesRoot, '@img', 'sharp-win32-x64', 'lib', 'libvips-42.dll');
  if (!fs.existsSync(nativeDll)) throw Error('缺少 @img/sharp-win32-x64/lib/libvips-42.dll：平台包没装成功，请执行 npm install');
  for (const name of RUNTIME_PACKAGES) fs.rmSync(path.join(targetRoot, name), {recursive: true, force: true});
  const copied = [];
  for (const name of RUNTIME_PACKAGES) copyPackage(modulesRoot, targetRoot, name, copied);
  if (!fs.existsSync(path.join(targetRoot, '@img', 'sharp-win32-x64', 'lib', 'libvips-42.dll'))) throw Error('libvips DLL 复制失败');

  const smoke = smokeSharp({sidecar, nodeExe});
  onLog(`✓ sharp 原生依赖：sharp@${pkg.version} + ${RUNTIME_PACKAGES.length} 包 / ${copied.length} 文件`
    + (smoke ? `，${smoke}` : '（未提供 node.exe，跳过渲染冒烟）'));
  return {version: pkg.version, packages: [...RUNTIME_PACKAGES], files: copied, smoke};
}
