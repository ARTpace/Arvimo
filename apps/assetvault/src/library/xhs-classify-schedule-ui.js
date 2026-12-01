// 定时整理设置卡：开关、频率（每天 / 每隔 N 小时）、时间轴预览。
//
// 三个设置项（开没开、什么节奏、几点）改完即存，不再单独给「保存」按钮：
// 拨开关就生效，换频率、拖滑块、改时间松手就落库，状态行会短暂显示「保存中…」。
// 关着的时候整块只占两行（标题 + 状态），打开才展开参数，默认不铺一屏文字。
// 配色只用主题变量（--av-field / --av-panel-raised / --av-line / --accent），跟着全站主题走。
import {scheduleCopy} from './organize-copy.js';

const headers = {'Content-Type': 'application/json', 'X-SFX-Local': '1'};
const HOUR = 3600000;
const CST = 8 * HOUR;
const ICON = {
  clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.6v4.9l3.1 1.9"/>',
  repeat: '<path d="M4.4 11.2A7.7 7.7 0 0 1 12 3.8h7"/><path d="M19 3.9v3.6h-3.6"/><path d="M19.6 12.8A7.7 7.7 0 0 1 12 20.2H5"/><path d="M5 20.1v-3.6h3.6"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name] || ''}</svg>`;

// 定时逻辑跑在 UTC+8（服务端 Asia/Singapore），时间轴和倒计时也用同一套钟。
const cst = (stamp) => new Date(stamp + CST);
const hourOf = (stamp) => {
  const date = cst(stamp);
  return date.getUTCHours() + date.getUTCMinutes() / 60;
};
const nextDaily = (time, from = Date.now()) => {
  const [hours, minutes] = String(time || '09:00').split(':').map(Number);
  const date = cst(from);
  let at = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hours || 0, minutes || 0) - CST;
  if (at <= from) at += 24 * HOUR;
  return at;
};
const gapText = (ms) => {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} 小时${rest ? ` ${rest} 分` : ''}后`;
};

export function mountXhsClassifySchedule(host, ps = {}) {
  const copy = scheduleCopy(ps);
  const doc = host.ownerDocument;
  const view = doc.defaultView || globalThis;
  const section = doc.createElement('section');
  section.className = 'xcx-schedule';
  section.setAttribute('data-on', 'false');
  section.innerHTML = `
    <div class="xcx-sched-top">
      <span class="xcx-sched-badge">${icon('clock')}</span>
      <div class="xcx-sched-title" title="${copy.note}"><strong>${copy.heading}</strong><em data-cycle>${copy.cycleOff}</em></div>
      <label class="xcx-sched-switch" title="${copy.enabled}">
        <input type="checkbox" data-enabled aria-label="${copy.enabled}">
        <span class="xcx-sched-track" aria-hidden="true"><i></i></span>
      </label>
    </div>
    <div class="xcx-sched-body" data-sched-body hidden>
      <div class="xcx-seg" data-mode="daily">
        <span class="xcx-seg-thumb" aria-hidden="true"></span>
        <button type="button" data-mode-btn="daily" aria-pressed="true">${copy.modeDaily}</button>
        <button type="button" data-mode-btn="interval" aria-pressed="false">${copy.modeInterval}</button>
      </div>
      <div class="xcx-pane" data-pane="daily" data-time-row>
        <div class="xcx-clockbox">
          <input type="time" data-time value="09:00" aria-label="${copy.time}">
          <span class="xcx-tz">${copy.timezone}</span>
        </div>
        <div class="xcx-quickrow">${copy.quickTimes.map((time) => `<button type="button" data-time-chip="${time}">${time}</button>`).join('')}</div>
      </div>
      <div class="xcx-pane" data-pane="interval" hidden>
        <div class="xcx-hours-row"><b data-hours-value>4</b><span>${copy.hoursUnit}</span><em>${copy.hoursFrom}</em></div>
        <div class="xcx-slider">
          <input type="range" min="1" max="24" step="1" value="4" data-hours aria-label="${copy.frequency}">
          <div class="xcx-scale"><span>1h</span><span>6h</span><span>12h</span><span>18h</span><span>24h</span></div>
        </div>
        <div class="xcx-quickrow">${copy.quickHours.map((hours) => `<button type="button" data-hours-chip="${hours}">${copy.everyHours(hours)}</button>`).join('')}</div>
      </div>
      <div class="xcx-rail" aria-hidden="true">
        <div class="xcx-rail-line"></div>
        <div class="xcx-rail-marks" data-marks></div>
        <div class="xcx-rail-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      </div>
    </div>
    <div class="xcx-sched-foot" data-sched-foot hidden>
      <span class="xcx-sched-dot" aria-hidden="true"></span>
      <p role="status" aria-live="polite" data-status>${copy.loading}</p>
      <span class="xcx-next" data-next hidden></span>
      <button type="button" class="xcx-sched-check" data-check disabled>${icon('repeat')}<span>${copy.check}</span></button>
    </div>`;
  host.append(section);

  const enabledEl = section.querySelector('[data-enabled]');
  const timeEl = section.querySelector('[data-time]');
  const hoursEl = section.querySelector('[data-hours]');
  const timeRow = section.querySelector('[data-time-row]');
  const paneDaily = section.querySelector('[data-pane="daily"]');
  const paneInterval = section.querySelector('[data-pane="interval"]');
  const bodyEl = section.querySelector('[data-sched-body]');
  const footEl = section.querySelector('[data-sched-foot]');
  const seg = section.querySelector('.xcx-seg');
  const cycleEl = section.querySelector('[data-cycle]');
  const hoursValueEl = section.querySelector('[data-hours-value]');
  const marksEl = section.querySelector('[data-marks]');
  const nextEl = section.querySelector('[data-next]');
  const statusEl = section.querySelector('[data-status]');
  const checkEl = section.querySelector('[data-check]');
  const modeBtns = [...section.querySelectorAll('[data-mode-btn]')];

  let ready = false, busy = false, lastData = null, mode = 'daily', hours = 4, queued = false;

  const setHidden = (node, hidden) => (hidden ? node.setAttribute('hidden', '') : node.removeAttribute('hidden'));
  // 用户敲时间时中途会出现 "9"、"" 这类值，先兜一个合法默认，免得时间轴和倒计时跟着乱跳。
  const timeText = () => (/^([01]\d|2[0-3]):[0-5]\d$/.test(timeEl.value || '') ? timeEl.value : '09:00');
  const hoursChoice = () => {
    const value = Number(hoursEl.value);
    return Number.isInteger(value) && value >= 1 && value <= 24 ? value : hours;
  };

  const marks = () => {
    const now = Date.now();
    if (mode === 'daily') {
      const [hour, minute] = timeText().split(':').map(Number);
      return [{ hour: (hour || 0) + (minute || 0) / 60, next: true }];
    }
    const step = hoursChoice();
    const last = Number(lastData?.lastRun) || 0;
    let start = last ? last + step * HOUR : now;
    if (start < now) start = now;
    const base = hourOf(start);
    return Array.from({length: Math.min(24, Math.floor(24 / step))}, (_, index) => ({
      hour: (base + index * step) % 24,
      next: index === 0,
    }));
  };

  // 时间轴的圆点复用节点：拖滑块时不重建，位置靠 CSS 过渡滑过去，不会闪。
  const renderRail = () => {
    const list = marks();
    while (marksEl.children.length > list.length) marksEl.removeChild(marksEl.children[marksEl.children.length - 1]);
    list.forEach((mark, index) => {
      let node = marksEl.children[index];
      if (!node) { node = doc.createElement('i'); node.className = 'xcx-rail-mark'; marksEl.append(node); }
      node.className = `xcx-rail-mark${mark.next ? ' is-next' : ''}`;
      node.style.left = `${(mark.hour / 24) * 100}%`;
    });
  };

  const nextText = () => {
    if (!ready || !lastData || !enabledEl.checked) return '';
    if (!lastData.baseline) return copy.firstBaseline;
    const now = Date.now();
    if (mode === 'interval') {
      const last = Number(lastData.lastRun) || 0;
      const at = last ? last + hoursChoice() * HOUR : now + hoursChoice() * HOUR;
      return at <= now ? copy.soon : `${copy.next} 约 ${gapText(at - now)}`;
    }
    // 每天模式上面已经写了「每天 HH:MM」，这里只补一句还有多久，免得一行塞两遍时间。
    return `约 ${gapText(nextDaily(timeText()) - now)}`;
  };

  const render = () => {
    const on = enabledEl.checked === true;
    const step = hoursChoice();
    section.setAttribute('data-on', on ? 'true' : 'false');
    section.classList.toggle('is-paused', !!(lastData && lastData.paused));
    setHidden(bodyEl, !on);
    setHidden(footEl, !on);
    seg.setAttribute('data-mode', mode);
    modeBtns.forEach((btn) => {
      const active = btn.getAttribute('data-mode-btn') === mode;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-on', active);
    });
    setHidden(paneDaily, mode !== 'daily');
    setHidden(paneInterval, mode !== 'interval');
    setHidden(timeRow, mode !== 'daily');
    if (mode === 'daily') timeEl.removeAttribute('disabled'); else timeEl.setAttribute('disabled', '');
    hoursValueEl.textContent = String(step);
    hoursEl.setAttribute('value', String(step));
    const percent = ((step - 1) / 23) * 100;
    try { hoursEl.style.setProperty('--p', `${percent}%`); } catch { hoursEl.setAttribute('style', `--p:${percent}%`); }
    cycleEl.textContent = !on ? copy.cycleOff : mode === 'interval' ? copy.cycleInterval(step) : copy.cycleDaily(timeText());
    const next = nextText();
    nextEl.textContent = next;
    setHidden(nextEl, !next);
    renderRail();
  };

  const request = async (payload) => {
    const response = await fetch('/api/xhs/classify/schedule', payload ? {method: 'POST', headers, body: JSON.stringify(payload)} : {headers});
    const data = await response.json();
    if (!response.ok) throw Error(data.error || copy.readError);
    return data;
  };

  const syncCheck = () => {
    checkEl.disabled = !ready || busy || !lastData?.enabled || !!lastData?.paused;
  };

  const paint = (data) => {
    lastData = data;
    try { doc.dispatchEvent(new view.CustomEvent('xhs-classify-status', {detail: {schedule: data}})); } catch {}
    enabledEl.checked = !!data.enabled;
    timeEl.value = data.time || '09:00';
    const saved = Number(data.intervalHours) || 0;
    if (saved >= 1 && saved <= 24) hours = saved;
    hoursEl.value = String(hours);
    mode = saved > 0 ? 'interval' : 'daily';
    statusEl.textContent = `${data.paused ? '已暂停：' : ''}${data.message || copy.loading}`;
    syncCheck();
    render();
  };

  const payload = () => ({enabled: enabledEl.checked === true, time: timeText(), intervalHours: mode === 'interval' ? hoursChoice() : 0});

  const save = async () => {
    if (!ready) return;
    if (busy) { queued = true; return; }
    busy = true; syncCheck();
    section.setAttribute('aria-busy', 'true'); section.classList.add('is-saving');
    statusEl.textContent = copy.saving;
    try { paint(await request(payload())); }
    catch (error) { if (lastData) paint(lastData); statusEl.textContent = error.message; }
    finally {
      busy = false;
      section.removeAttribute('aria-busy'); section.classList.remove('is-saving');
      syncCheck();
      if (queued) { queued = false; void save(); }
    }
  };

  const changed = () => { render(); void save(); };

  enabledEl.onchange = changed;
  modeBtns.forEach((btn) => { btn.onclick = () => { mode = btn.getAttribute('data-mode-btn'); changed(); }; });
  timeEl.oninput = render;
  timeEl.onchange = changed;
  hoursEl.oninput = render;
  hoursEl.onchange = changed;
  section.querySelectorAll('[data-time-chip]').forEach((chip) => {
    chip.onclick = () => { timeEl.value = chip.getAttribute('data-time-chip'); changed(); };
  });
  section.querySelectorAll('[data-hours-chip]').forEach((chip) => {
    chip.onclick = () => { hoursEl.value = chip.getAttribute('data-hours-chip'); changed(); };
  });

  checkEl.onclick = async () => {
    if (!ready || busy) return;
    busy = true; syncCheck();
    section.setAttribute('aria-busy', 'true'); section.classList.add('is-saving');
    statusEl.textContent = copy.checking;
    try { paint(await request({action: 'check'})); }
    catch (error) { statusEl.textContent = error.message; }
    finally { busy = false; section.removeAttribute('aria-busy'); section.classList.remove('is-saving'); syncCheck(); }
  };

  void request().then((data) => { ready = true; paint(data); }).catch((error) => { statusEl.textContent = error.message; });
}
