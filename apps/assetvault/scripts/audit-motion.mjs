// 动效审计：统计时长/缓动的分散程度、关键帧重复与未引用，给规范里的「只降不升」做基线。
// 用法：node scripts/audit-motion.mjs [--strict]
// 默认只报告；--strict 时重复关键帧或未引用关键帧会让退出码为 1（用于迁移完成后的 CI）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cssPath = path.join(root, 'src/library/app.css');
const srcDir = path.join(root, 'src/library');
const css = fs.readFileSync(cssPath, 'utf8');
const jsText = fs.readdirSync(srcDir).filter(name => name.endsWith('.js'))
  .map(name => fs.readFileSync(path.join(srcDir, name), 'utf8')).join('\n');

const COLOR = /^(color|background|background-color|border|border-color|fill|stroke|outline-color|box-shadow|text-decoration-color)$/;
const MOVE = /^(transform|translate|scale|rotate|top|left|right|bottom)$/;
const SIZE = /^(width|height|max-height|min-height|padding|gap|margin|flex-basis|grid-template-rows|font-size)$/;

const declarations = [...css.matchAll(/transition\s*:\s*([^;}]+)/g)]
  .filter(match => match[1].trim() !== 'none');

const items = [];
const rawDuration = [];
for (const match of declarations) {
  const value = match[1];
  if (!value.includes('var(--dur-') && /\d+(?:\.\d+)?m?s/.test(value)) rawDuration.push(value.trim().slice(0, 90));
  for (const part of value.split(',')) {
    const tokens = part.trim().split(/\s+/);
    const prop = (tokens[0] || '').toLowerCase();
    if (!prop || prop === 'none') continue;
    const duration = (tokens.find(token => /^[\d.]+m?s$/.test(token)) || '').replace(/^\./, '0.');
    const ease = tokens.find(token => /cubic-bezier|ease|linear|steps/.test(token)) || '';
    const category = COLOR.test(prop) ? 'color' : MOVE.test(prop) ? 'move' : SIZE.test(prop) ? 'size' : 'other';
    items.push({ prop, duration, ease, category, token: /var\(--dur-/.test(part) });
  }
}

const signature = item => {
  const ms = item.duration ? parseFloat(item.duration) * (item.duration.endsWith('ms') ? 1 : 1000) : 0;
  const bucket = item.token ? 'token' : !ms ? '0' : ms <= 100 ? '<=100' : ms <= 160 ? '101-160' : ms <= 220 ? '161-220' : ms <= 300 ? '221-300' : '>300';
  const ease = item.ease.includes('spring') || /1\.5/.test(item.ease) ? 'spring'
    : item.ease.includes('in-out') ? 'inout'
      : item.ease.includes('ease-out') || item.ease.includes('.8,.2') ? 'out'
        : item.ease ? 'plain' : 'none';
  return `${item.category}|${bucket}|${ease}`;
};

const signatures = new Set(items.map(signature));

const frames = [];
for (let start = css.indexOf('@keyframes'); start !== -1; start = css.indexOf('@keyframes', start + 1)) {
  const brace = css.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = brace; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  const name = css.slice(start, brace).trim().split(/\s+/)[1];
  const body = css.slice(brace + 1, end).replace(/\s+/g, ' ').replace(/\b0\.(\d)/g, '.$1').trim().toLowerCase();
  frames.push({ name, body });
}

const bodyGroups = new Map();
for (const frame of frames) bodyGroups.set(frame.body, [...(bodyGroups.get(frame.body) || []), frame.name]);
const duplicates = [...bodyGroups.values()].filter(names => names.length > 1);
const unused = frames.map(frame => frame.name).filter(name => {
  const inCss = new RegExp(`animation(?:-name)?\\s*:\\s*[^;}]*\\b${name}\\b`).test(css);
  const inJs = new RegExp(`\\b${name}\\b`).test(jsText);
  return !inCss && !inJs;
});

const report = {
  transitionDeclarations: declarations.length,
  transitionItems: items.length,
  rawDurationDeclarations: rawDuration.length,
  semanticSignatures: signatures.size,
  keyframes: frames.length,
  duplicateKeyframeGroups: duplicates.length,
  unusedKeyframes: unused.length,
};

console.log(JSON.stringify({ ...report, duplicateGroups: duplicates, unused }, null, 2));

if (process.argv.includes('--strict') && (duplicates.length || unused.length)) {
  console.error('\naudit:motion --strict 失败：仍有重复或未引用的关键帧。');
  process.exit(1);
}
