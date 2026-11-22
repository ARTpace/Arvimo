// 自绘媒体控件：接管 <audio controls> / <video controls>。
//
// Chromium 的原生播放条是浏览器 UI：浅色、系统字体、和工坊的深色卡片完全两套。
// 这里保留 <audio>/<video> 当播放引擎，去掉 controls，换成自己的播放条（播放 / 进度 /
// 时间 / 音量 / 全屏），并且同一时间只放一个。动态插入的媒体由 MutationObserver 接管。
const SKIN = 'data-av-media';
const ICONS = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3v14H7zM14 5h3v14h-3z"/></svg>',
  volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 8a6 6 0 0 1 0 8" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5"/></svg>',
};

const time = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

function decorate(media) {
  if (!media || media.getAttribute(SKIN) === 'on') return;
  if (!media.hasAttribute('controls')) return;
  media.setAttribute(SKIN, 'on');
  media.removeAttribute('controls');

  const isVideo = media.tagName === 'VIDEO';
  const compact = !isVideo && !!media.closest('#grid');
  const box = document.createElement('div');
  box.className = `av-media ${isVideo ? 'av-media-video' : 'av-media-audio'}${compact ? ' is-compact' : ''}`;
  // 资产卡的音频条靠内联样式贴在缩略图底部，挪到外层容器上，否则会被隐藏的 audio 带走。
  if (media.getAttribute('style')) {
    box.style.cssText = media.getAttribute('style');
    media.removeAttribute('style');
  }
  media.replaceWith(box);
  box.append(media);
  media.classList.add('av-media-el');

  const bar = document.createElement('div');
  bar.className = 'av-media-bar';
  bar.innerHTML = `<button type="button" class="av-media-play" aria-label="播放">${ICONS.play}</button>
    <span class="av-media-time" aria-label="播放进度"><b data-now>0:00</b><span>/</span><span data-total>0:00</span></span>
    <input type="range" class="av-media-seek" min="0" max="1000" step="1" value="0" aria-label="拖动播放进度">
    ${compact ? '' : `<button type="button" class="av-media-mute" aria-label="静音">${ICONS.volume}</button><input type="range" class="av-media-vol" min="0" max="1" step="0.01" value="1" aria-label="音量">`}
    ${isVideo ? `<button type="button" class="av-media-full" aria-label="全屏">${ICONS.full}</button>` : ''}`;
  box.append(bar);
  // 拖动进度 / 点播放时别把资产卡一起拖走。
  bar.addEventListener('pointerdown', (event) => event.stopPropagation());

  const play = bar.querySelector('.av-media-play');
  const seek = bar.querySelector('.av-media-seek');
  const now = bar.querySelector('[data-now]');
  const total = bar.querySelector('[data-total]');
  const mute = bar.querySelector('.av-media-mute');
  const volume = bar.querySelector('.av-media-vol');
  const full = bar.querySelector('.av-media-full');

  const paint = () => {
    const duration = media.duration;
    const position = media.currentTime;
    const ratio = Number.isFinite(duration) && duration > 0 ? position / duration : 0;
    seek.value = String(Math.round(ratio * 1000));
    seek.style.setProperty('--p', `${Math.round(ratio * 100)}%`);
    now.textContent = time(position);
    total.textContent = time(duration);
    const playing = !media.paused && !media.ended;
    play.innerHTML = playing ? ICONS.pause : ICONS.play;
    play.setAttribute('aria-label', playing ? '暂停' : '播放');
    if (mute) {
      mute.innerHTML = media.muted || media.volume === 0 ? ICONS.mute : ICONS.volume;
      mute.setAttribute('aria-label', media.muted ? '取消静音' : '静音');
    }
    if (volume) volume.value = String(media.muted ? 0 : media.volume);
  };

  play.addEventListener('click', () => {
    if (media.paused || media.ended) {
      // 同一时间只放一个，避免列表里两首歌叠着响。
      for (const other of document.querySelectorAll('audio, video')) {
        if (other !== media && !other.paused) other.pause();
      }
      media.play()?.catch?.(() => {});
    } else media.pause();
  });
  seek.addEventListener('input', () => {
    if (Number.isFinite(media.duration) && media.duration > 0) media.currentTime = (Number(seek.value) / 1000) * media.duration;
  });
  mute?.addEventListener('click', () => { media.muted = !media.muted; });
  volume?.addEventListener('input', () => { media.volume = Number(volume.value); media.muted = media.volume === 0; });
  full?.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else box.requestFullscreen?.()?.catch?.(() => {});
  });

  for (const type of ['loadedmetadata', 'durationchange', 'timeupdate', 'play', 'pause', 'ended', 'volumechange']) {
    media.addEventListener(type, paint);
  }
  paint();
}

/** 全站接管原生媒体控件。可重复调用。 */
export function setupMediaPlayers(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.documentElement || typeof MutationObserver !== 'function') return () => {};
  const sweep = (root = doc) => {
    root.querySelectorAll?.('audio[controls], video[controls]').forEach(decorate);
  };
  sweep();
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.('audio[controls], video[controls]')) decorate(node);
        else node.querySelectorAll?.('audio[controls], video[controls]').forEach(decorate);
      }
    }
  });
  observer.observe(doc.documentElement, {childList: true, subtree: true});
  return () => observer.disconnect();
}
