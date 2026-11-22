// 网易云专辑识别弹层：粘贴专辑链接 → 看曲目表（含每首时长）→ 自动匹配库里音频和本地文件夹。
//
// 只负责摆结果：解析、匹配都在服务端（server/music-album.mjs）。这里不判断“像不像同一首”，
// 只把服务端给的置信与依据写出来，免得两边算两套。

const STYLE_ID = 'music-album-style';
const LOCAL = { 'Content-Type': 'application/json', 'x-sfx-local': '1' };

const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const clockOf = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
};

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.xma-overlay{position:fixed;inset:0;z-index:60;background:var(--av-panel-solid,#060b12cc);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:24px}
.xma-panel{width:min(880px,96vw);max-height:88vh;display:flex;flex-direction:column;background:var(--av-panel-raised,#141c26);color:var(--text,#dfe7ef);border:1px solid var(--av-line,#374557);border-radius:14px;box-shadow:0 25px 100px #0009;overflow:hidden}
.xma-head{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--av-line,#293646)}
.xma-head h2{margin:0;font-size:13px;font-weight:600;flex:1}
.xma-close{background:none;border:0;color:#8e9eaf;font-size:16px;line-height:1;cursor:pointer;padding:4px 6px;border-radius:6px}
.xma-close:hover{background:#ffffff0d;color:#dfe7ef}
.xma-body{padding:16px 18px;overflow:auto;flex:1}
.xma-field{display:flex;gap:8px;margin-bottom:10px}
.xma-field input{flex:1;background:var(--av-field,#10161f);border:1px solid var(--av-line,#2b3c46);border-radius:7px;color:inherit;padding:8px 10px;font-size:12px;min-width:0}
.xma-field input::placeholder{color:#5b6878}
.xma-btn{background:var(--av-panel-raised,#1a2430);border:1px solid var(--av-line,#2b3c46);border-radius:7px;color:inherit;padding:8px 13px;font-size:12px;cursor:pointer;white-space:nowrap}
.xma-btn:hover:not(:disabled){border-color:#3a4149;color:#fff}
.xma-btn:disabled{opacity:.45;cursor:default}
.xma-primary{background:var(--accent,#c9f581);border-color:var(--accent,#c9f581);color:#1b3015;font-weight:600}
.xma-primary:hover:not(:disabled){filter:brightness(.94);color:#1b3015}
.xma-tip{margin:0 0 12px;font-size:12px;line-height:1.7;color:var(--muted,#8797a9)}
.xma-album{display:flex;gap:14px;align-items:center;margin:4px 0 14px;padding:12px;border:1px solid var(--av-line,#2b3c46);border-radius:10px;background:#ffffff05}
.xma-album img{width:64px;height:64px;border-radius:7px;object-fit:cover;background:var(--av-field,#10161f)}
.xma-album strong{display:block;font-size:13px}
.xma-album p{margin:5px 0 0;font-size:11.5px;color:var(--muted,#8797a9)}
.xma-chips{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px;font-size:11.5px}
.xma-chip{padding:3px 9px;border-radius:999px;background:#ffffff0d;border:1px solid var(--av-line,#2b3c46)}
.xma-chip.ok{background:#c9f5811f;border-color:#c9f58166;color:#c9f581}
.xma-chip.miss{background:#e0a45c1f;border-color:#e0a45c66;color:#e8c67f}
.xma-table{width:100%;border-collapse:collapse;font-size:12px}
.xma-table th{position:sticky;top:0;background:var(--av-panel-raised,#141c26);text-align:left;font-weight:500;color:#8797a9;padding:6px 8px;border-bottom:1px solid var(--av-line,#2b3c46);white-space:nowrap}
.xma-table td{padding:6px 8px;border-bottom:1px solid #1f2a36;vertical-align:middle}
.xma-table td.no{opacity:.5;font-variant-numeric:tabular-nums}
.xma-table td.time{font-variant-numeric:tabular-nums;white-space:nowrap;color:#a9b8c9}
.xma-state{font-size:11.5px;white-space:nowrap}
.xma-state.yes{color:#c9f581}
.xma-state.no{color:#5b6878}
.xma-foot{display:flex;align-items:center;gap:10px;padding:12px 18px;border-top:1px solid var(--av-line,#293646)}
.xma-foot .grow{flex:1}
.xma-msg{font-size:12px;color:#8797a9}
.xma-msg.err{color:#ff9d94}
`;
  document.head.append(style);
}

async function post(path, payload) {
  const response = await fetch(path, { method: 'POST', headers: LOCAL, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

/**
 * 打开专辑识别。initialUrl 预填当前页链接（不是专辑链接就留空）。
 * toast：提示；onMissingCopy：复制失败时的兜底提示不需要额外处理。
 */
export function openMusicAlbumDialog({ toast, initialUrl = '' } = {}) {
  injectStyle();
  const node = document.createElement('div');
  node.className = 'xma-overlay';
  node.innerHTML = `
    <div class="xma-panel" role="dialog" aria-modal="true" aria-label="网易云专辑识别">
      <header class="xma-head"><h2>网易云专辑识别</h2><button type="button" class="xma-close">关闭</button></header>
      <div class="xma-body">
        <p class="xma-tip">粘贴网易云专辑链接（<code>music.163.com/#/album?id=…</code>）。会把曲目表连每首时长一起读出来，再和你资产库里的音频、指定文件夹里的文件自动配对。只读，不改库也不动文件。</p>
        <div class="xma-field"><input data-url placeholder="粘贴专辑链接" value="${esc(initialUrl)}" spellcheck="false"></div>
        <div class="xma-field"><input data-folder placeholder="可选：本地音乐文件夹，用来查“磁盘上已经有哪几首”" spellcheck="false"><button type="button" class="xma-btn" data-pick>选择文件夹</button></div>
        <div class="xma-field"><span class="grow"></span><button type="button" class="xma-primary xma-btn" data-run>识别并匹配</button></div>
        <div data-result></div>
      </div>
      <footer class="xma-foot"><span class="xma-msg"></span><span class="grow"></span><button type="button" class="xma-btn" data-copy hidden>复制缺失清单</button><button type="button" class="xma-btn" data-done>完成</button></footer>
    </div>`;
  document.body.append(node);

  const body = node.querySelector('.xma-body');
  const result = node.querySelector('[data-result]');
  const msg = node.querySelector('.xma-msg');
  const urlInput = node.querySelector('[data-url]');
  const folderInput = node.querySelector('[data-folder]');
  const runButton = node.querySelector('[data-run]');
  const pickButton = node.querySelector('[data-pick]');
  const copyButton = node.querySelector('[data-copy]');
  const close = () => node.remove();

  let analysis = null;

  const setMessage = (text, isError = false) => {
    msg.className = `xma-msg${isError ? ' err' : ''}`;
    msg.textContent = text || '';
  };

  const renderAlbum = (data) => {
    analysis = data;
    const summary = data.summary || {};
    const album = data.album || {};
    const tracks = data.tracks || [];
    const libraryError = data.library?.error ? `<span class="xma-chip miss">库：${esc(data.library.error)}</span>` : '';
    const folderError = data.folder?.error ? `<span class="xma-chip miss">文件夹：${esc(data.folder.error)}</span>` : '';
    const missing = tracks.filter((track) => !track.libraryMatch && !track.fileMatch);

    result.innerHTML = `
      <div class="xma-album">
        ${album.cover ? `<img src="/api/image?url=${encodeURIComponent(album.cover)}&card=1&v=2" alt="">` : '<img alt="">'}
        <div><strong>${esc(album.name || '（未命名专辑）')}</strong>
          <p>${esc(album.artist || '')}${album.count ? ` · 共 ${album.count} 首` : ''}${data.folder?.path ? ` · 文件夹 ${esc(data.folder.path)}` : ''}</p></div>
      </div>
      <div class="xma-chips">
        <span class="xma-chip">曲目 ${summary.total || tracks.length} 首</span>
        <span class="xma-chip ok">库里已有 ${summary.libraryMatched || 0}</span>
        <span class="xma-chip ok">文件夹已有 ${summary.fileMatched || 0}</span>
        <span class="xma-chip ${missing.length ? 'miss' : 'ok'}">${missing.length ? `两边都没有 ${missing.length}` : '全部对上了'}</span>
        ${libraryError}${folderError}
      </div>
      <table class="xma-table"><thead><tr><th>#</th><th>歌名</th><th>歌手</th><th>时长</th><th>库里</th><th>文件夹</th></tr></thead>
      <tbody>${tracks.map((track) => `
        <tr>
          <td class="no">${track.no || ''}</td>
          <td>${esc(track.title || '')}</td>
          <td>${esc(track.artist || '')}</td>
          <td class="time">${clockOf(track.duration)}</td>
          <td>${track.libraryMatch ? `<span class="xma-state yes" title="${esc(track.libraryMatch.reason || '')}">✓ ${esc(track.libraryMatch.reason || '已有')}</span>` : '<span class="xma-state no">—</span>'}</td>
          <td>${track.fileMatch ? `<span class="xma-state yes" title="${esc(track.fileMatch.file || '')}">✓ ${esc(track.fileMatch.reason || '已有')}</span>` : '<span class="xma-state no">—</span>'}</td>
        </tr>`).join('')}</tbody></table>`;
    copyButton.hidden = !missing.length;
    setMessage(missing.length ? `还有 ${missing.length} 首两边都没有。` : '这张专辑的曲目都能在库里或文件夹里找到。');
  };

  runButton.onclick = async () => {
    const url = String(urlInput.value || '').trim();
    const folder = String(folderInput.value || '').trim();
    if (!url) {
      setMessage('先粘贴一个专辑链接', true);
      urlInput.focus();
      return;
    }
    runButton.disabled = true;
    copyButton.hidden = true;
    setMessage('正在读专辑曲目并匹配…');
    result.innerHTML = '';
    try {
      const data = await post('/api/music/album', { url, folder });
      renderAlbum(data);
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      runButton.disabled = false;
    }
  };

  pickButton.onclick = async () => {
    pickButton.disabled = true;
    try {
      const data = await post('/api/library/pick-folder', { folder: String(folderInput.value || '') });
      if (data?.folder) folderInput.value = data.folder;
    } catch (error) {
      toast?.(error.message);
    } finally {
      pickButton.disabled = false;
    }
  };

  copyButton.onclick = async () => {
    const tracks = (analysis?.tracks || []).filter((track) => !track.libraryMatch && !track.fileMatch);
    const album = analysis?.album || {};
    const text = [`《${album.name || '专辑'}》缺 ${tracks.length} 首：`, ...tracks.map((track, index) => `${index + 1}. ${track.title} - ${track.artist || ''} (${clockOf(track.duration)})`)].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setMessage(`已复制 ${tracks.length} 首缺失曲目`);
    } catch {
      toast?.(text);
    }
  };

  urlInput.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); runButton.click(); } };
  node.querySelector('.xma-close').onclick = close;
  node.querySelector('[data-done]').onclick = close;
  node.addEventListener('click', (event) => { if (event.target === node) close(); });
  urlInput.focus();
  return { node, close };
}
