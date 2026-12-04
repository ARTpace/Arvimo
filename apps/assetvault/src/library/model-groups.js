import {classifyAsset} from './asset-classification.js';
import {importedGroupCard,cardMedia} from './card-shell.js';
import {modeAllowsLocalKind} from './content-kind-tabs.js';
import {formatKind} from './format-registry.js';

// 拖入文件夹的模型识别：与材质「同名多通道成套」不同，模型认主文件。
// 有模型主文件即成组，同目录/子目录里的贴图、.bin/.mtl、封面、文档都是附件，不再另出卡；
// 同名不同格式（fbx+glb）与 LOD 是同一个模型的变体，不拆卡。
// ponytail: 不解析 gltf/obj 的外部引用清单，缺依赖要等打开预览才暴露；真要预检再按格式补。
export const isModelFile = file => formatKind(file?.rel || file?.name || '') === 'model';

const MODEL_PRIORITY = ['glb', 'gltf', 'fbx', 'obj', 'stl', 'ply', '3mf', 'usd', 'usda', 'usdc', 'usdz'];
const GENERIC_STEMS = new Set(['model', 'models', 'scene', 'mesh', 'geometry', 'untitled', 'export', 'default']);
const refKey = file => `${file.root}|${file.rel}`;
const baseOf = rel => String(rel || '').split(/[\\/]/).pop() || '';
const dirOf = rel => String(rel || '').replace(/[^/\\]+$/, '');
const stemTokens = file => baseOf(file.rel).replace(/\.[^.]+$/, '').split(/[_. -]+/).filter(Boolean);
const extOf = file => baseOf(file.rel).split('.').pop().toLowerCase();

/** 家族词干：去掉尾部 LOD/高低模标记，Chair_LOD1 与 Chair 算同一个模型。 */
function familyTokens(file) {
  const tokens = stemTokens(file);
  while (tokens.length > 1 && /^(lod|level)\d*$|^(low|high)(poly)?$/i.test(tokens[tokens.length - 1])) tokens.pop();
  return tokens;
}

function pickCover(files) {
  const images = files.filter(file => formatKind(file.rel) === 'image');
  const rank = file => {
    const base = baseOf(file.rel).toLowerCase();
    if (/^(preview|thumbnail|thumb|cover)\b/.test(base)) return 0;
    if (/(base[_. -]?color|albedo|diffuse|color)/.test(base) && !/(normal|roughness|metal|ao|height|displacement|opacity)/.test(base)) return 1;
    return 2;
  };
  return images.sort((a, b) => rank(a) - rank(b) || a.rel.split('/').length - b.rel.split('/').length || a.rel.localeCompare(b.rel))[0] || null;
}

export function modelSuggestions(files) {
  const unique = [...new Map(files.map(file => [refKey(file), file])).values()];
  const mains = unique.filter(isModelFile);
  if (!mains.length) return [];
  const groups = new Map();
  for (const file of mains) {
    const tokens = familyTokens(file);
    const dir = dirOf(file.rel);
    const key = `${file.root}|${dir}|${tokens.join(' ').toLowerCase()}`.toLowerCase();
    if (!groups.has(key)) {
      const dirName = dir.replace(/\/$/, '').split('/').pop() || '';
      const generic = !tokens.length || GENERIC_STEMS.has(tokens.join(' ').toLowerCase());
      groups.set(key, {key, name: generic ? dirName.replace(/[_-]+/g, ' ') || '本地模型' : tokens.join(' '), dir, tokens: tokens.map(token => token.toLowerCase()), mains: [], files: []});
    }
    groups.get(key).mains.push(file);
  }
  const list = [...groups.values()];
  const mainOf = group => group.mains.sort((a, b) => MODEL_PRIORITY.indexOf(extOf(a)) - MODEL_PRIORITY.indexOf(extOf(b)) || a.rel.split('/').length - b.rel.split('/').length || a.rel.localeCompare(b.rel))[0];
  for (const group of list) group.files.push(...group.mains);
  // 附件归属：模型目录子树内优先（取最深的那个组）；同目录多组时按文件名含词干消歧；
  // 整个拖入只有一个模型组时，其余文件全是它的附件（贴图常与模型同层或在 Textures/ 下）。
  for (const file of unique) {
    if (isModelFile(file) || ['animations','volumes'].includes(classifyAsset(file).kind)) continue;
    let candidates = list.filter(group => file.rel.startsWith(group.dir));
    if (candidates.length > 1) {
      const deepest = Math.max(...candidates.map(group => group.dir.length));
      candidates = candidates.filter(group => group.dir.length === deepest);
    }
    if (candidates.length > 1) {
      const tokens = new Set(stemTokens(file).map(token => token.toLowerCase()));
      candidates = candidates.filter(group => group.tokens.every(token => tokens.has(token)));
    }
    if (candidates.length !== 1 && !(list.length === 1 && candidates.length <= 1)) continue;
    (candidates[0] || list[0]).files.push(file);
  }
  return list.map(group => {
    const main = mainOf(group);
    const slim = file => ({root: file.root, rel: file.rel});
    const cover = pickCover(group.files);
    return {key: group.key, name: group.name, main: slim(main), variants: group.mains.filter(file => file !== main).map(slim), files: group.files.map(slim), cover: cover ? slim(cover) : null};
  });
}

export function modelGroupUI({state, $, esc, toast, persist, render, allowed, showActionCard, openModel}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'bd-dialog';
  document.body.append(dialog);
  const rows = () => state.options.localModelGroups || [];
  const saveOptions = updates => {
    const previous = state.options;
    state.options = {...previous, ...updates};
    if (!persist()) { state.options = previous; return false; }
    render(); return true;
  };
  const close = () => dialog.close();
  function paint(title, html) {
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<div class="bd-head"><strong>${esc(title)}</strong><button type="button" class="icon-button" data-close aria-label="关闭">×</button></div><div class="dialog-body">${html}</div>`;
    dialog.querySelector('[data-close]').onclick = close;
    if (!dialog.open) showActionCard(dialog);
  }
  function preview(row) {
    const name = baseOf(row.main.rel);
    return openModel({root: row.main.root, rel: row.main.rel, name, ext: name.split('.').pop().toLowerCase(), kind: 'model'});
  }
  function open(id) {
    const row = rows().find(item => item.id === id);
    if (!row || !allowed()) return;
    const memberKeys = new Set([row.main, ...(row.variants || [])].map(refKey));
    const attachments = (row.files || []).filter(file => !memberKeys.has(refKey(file)));
    const list = (title, items) => items.length ? `<p>${esc(title)}</p><ul>${items.map(file => `<li>${esc(file.rel)}</li>`).join('')}</ul>` : '';
    paint(row.name, `${list('主模型', [row.main])}${list('其他格式', row.variants || [])}${list('附件', attachments)}<div class="bd-foot"><button type="button" class="secondary" data-dissolve>拆组</button><button type="button" class="primary" data-open>打开模型</button></div>`);
    dialog.querySelector('[data-open]').onclick = () => {
      close();
      preview(row);
    };
    dialog.querySelector('[data-dissolve]').onclick = () => {
      if (saveOptions({localModelGroups: rows().filter(item => item.id !== id), ignoredModelGroups: [...new Set([...(state.options.ignoredModelGroups || []), ...(row.key ? [row.key] : [])])]})) close();
    };
  }
  return {open,preview,addDropped(groups) {
    const existing = new Set(rows().map(row => row.key));
    const ignored = new Set(state.options.ignoredModelGroups || []);
    const added = groups.filter(group => !existing.has(group.key) && !ignored.has(group.key)).map(group => ({...group, id: crypto.randomUUID(), addedAt: Date.now()}));
    const copied = new Map(groups.filter(group => group.managed).map(group => [group.key, group]));
    let updated = 0;
    const previous = rows().map(row => {
      const next = copied.get(row.key);
      if (!next || row.main.root === next.main.root) return row;
      updated++;
      return {...row, ...next, id: row.id, name: row.name, addedAt: row.addedAt};
    });
    if (!added.length && !updated) return 0;
    return saveOptions({localModelGroups: [...previous, ...added]}) ? added.length + updated : null;
  }, cards(modeKind) {
    return rows().filter(row => modeAllowsLocalKind(modeKind,'packages',{category:'models',rel:row.main.rel}) && (!state.search || row.name.toLowerCase().includes(state.search.toLowerCase()))).map(row => {
      const shown = row.cover || row.main;
      const url = `/api/local/thumb?${new URLSearchParams({root: shown.root, rel: shown.rel, w: '384'})}`;
      const uid=`model:${row.id}`;
      const html=importedGroupCard({uid,name:row.name,esc,className:'thumb-contain',
        media:cardMedia({src:esc(url),alt:esc(row.name),className:row.cover?'thumbnail':'thumbnail model-thumb'}),
      });
      return {key:uid,name:row.name,mtime:row.addedAt,html};
    });
  }};
}
