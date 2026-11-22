// 整理弹层的文案层。
//
// 这个弹层要在不同收藏平台复用（小红书专辑、花瓣画板、Pinterest board…），
// 所以界面里不写死平台名，也不写死「笔记」这类单一平台术语：
//   · 容器：收藏的下一级分类，由平台能力位 collectionNoun 传进来（专辑 / 画板 / 收藏夹）；
//   · 条目：统一叫「内容」，只有数量和表格列用到。
//
// 所有面向用户的字都从这里取：以后接新平台只补一个容器名词，改文案只改这个文件。

import {platformLabel} from './platforms.js';

export const ORGANIZE_TITLE = '整理收藏';

/** 平台没给容器名词时的中性叫法。 */
const NEUTRAL_NOUN = '收藏夹';

/**
 * 收藏容器名词。
 *
 * collectionLabel 在部分链路上传的是平台名（例如「小红书」），直接当专辑名用会写出
 * 「归到你已有的小红书里」这种句子；认得出是平台名就退回中性叫法，等平台补上
 * collectionNoun（服务端 collectionCaps 已下发）。
 */
export function collectionNoun(ps = {}) {
  const noun = String(ps?.collectionNoun || '').trim();
  if (noun) return noun;
  const label = String(ps?.collectionLabel || '').trim();
  if (label && label !== platformLabel(ps?.platform)) return label;
  return NEUTRAL_NOUN;
}

/**
 * 整理弹层全部文案。noun 之外都是与平台无关的固定句子，
 * 数字、名称这类变量通过函数传进来，避免界面里再拼字符串。
 */
export function organizeCopy(ps = {}) {
  const noun = collectionNoun(ps);
  const localIndex = !!ps?.localIndex;
  const jobStatus = {completed: '任务已完成', running: '任务正在运行', pausing: '正在暂停', paused: '任务已暂停'};
  return {
    noun,
    localIndex,
    title: ORGANIZE_TITLE,

    intro: `把收藏按主题归入你已有的${noun}，原有收藏状态不变。`,
    scopeHead: '整理范围',
    /** 范围选项做成卡片：标题一句话，只有「不可用」才补一句原因，平时不放说明文字。 */
    scopes: ({ selected = 0, hasPage = false, hasAlbum = false } = {}) => [
      ...(selected ? [{ value: 'selected', icon: 'check', title: `已选 ${selected} 条`, hint: '' }] : []),
      { value: 'current', icon: 'layout', title: '当前页面已加载内容', hint: hasPage ? '' : '页面还没有内容', disabled: !hasPage },
      { value: 'collect', icon: 'stack', title: localIndex ? '全部本地收藏' : '收藏缓存', hint: '' },
      ...(localIndex ? [{ value: 'unfiled', icon: 'inbox', title: '全部本地未整理', hint: '' }] : []),
      { value: 'album', icon: 'folder', title: `当前${noun}`, hint: hasAlbum ? '' : `需先进入${noun}页`, disabled: !hasAlbum },
    ],
    limitLabel: '单次最多分析',
    limitUnit: '条',
    limitNote: (value) => (value >= 6000 ? '慢' : ''),
    aiTitle: 'AI 辅助判断',
    aiHint: '开启后调用，会消耗额度',
    tagsTitle: '补读话题标签',
    tagsHint: '会额外读内容页，最多 12 条',

    start: '开始整理',
    reading: '正在读取收藏…',

    summary: ({total = 0, high = 0, mid = 0, low = 0, skipped = 0} = {}) =>
      `共 ${total} 条可整理：高置信 ${high} 条（已勾好），待确认 ${mid} 条，待定 ${low} 条${skipped ? `；已整理过 ${skipped} 条，跳过` : ''}。`,
    aiError: (message) => `AI 没参与判断：${message}。下面的结果仍然可用。`,
    aiUsed: (count) => `AI 看了 ${count} 条，只能在你已有的${noun}里选，选不出来就留待定。`,
    tagsUsed: ({used = 0, cached = 0} = {}) => `话题标签：本次新读 ${used} 条，复用上次记下的 ${cached} 条。`,

    newPlaceholder: `＋ 新建${noun}，20 字内`,
    newAction: '新建',
    duplicate: `已经有同名${noun}或同名新建项`,
    recommendTitle: `这些现有${noun}都不合适，建议新建：`,
    tableHeads: ['封面', '内容', '归到', '依据'],
    origin: (from) => `原归属：${from} → 所选${noun}`,
    originUnknown: '归属未确认',
    noAlbum: `（你还没有对应${noun}）`,
    sources: {ai: 'AI 判断 ', album: `${noun}名 `},
    levels: {high: '高', mid: '中', low: '待定'},

    apply: (count) => (count ? `应用 ${count} 条` : '应用'),
    back: '返回',
    notPicked: '没有勾选任何要归类的条目',
    applying: (count) => `正在归入 ${count} 条…`,

    preparing: '正在准备整理任务…',
    dockRunning: '整理任务处理中…',
    dockPause: '暂停',
    pauseSentDock: '已请求暂停，当前批次完成后停止',
    dockDone: (count) => `整理完成 · ${count} 条`,
    dockPaused: (count) => `整理已暂停 · ${count} 条`,
    running: '整理中…',
    background: '后台运行',
    pause: '暂停整理',
    backgroundToast: '整理已转入后台，可继续浏览；底部可查看进度或暂停',
    pauseSent: '已请求暂停，当前批次完成后停止。',
    savedTask: '查看已保存任务',

    jobConfirm: () => '已保存这次的处理记录，继续时不会重复整理已确认条目。',
    done: ({added = 0, created = 0} = {}) =>
      added
        ? `已归入 ${added} 条${created ? `，新建 ${created} 个${noun}` : ''}。原有收藏状态不变，${noun}归属已更新。`
        : '这次没有归入任何内容。',
    jobStatus,
    jobLine: ({status = '', added = 0, remaining = 0, reason = ''} = {}) =>
      `${jobStatus[status] || '任务状态未确认'} · 已确认处理 ${added} 条，剩余 ${remaining} 条。${reason}`,
    failed: (count, list) => `${count} 组没成功：${list}`,

    undo: '撤销这次整理',
    resume: '确认账号正常，继续整理',
    suspend: '暂停整理',
    end: '结束任务',
    finish: '完成',
    collapse: '收起',
    undoToast: (removed) => `已撤销：${removed} 条移出${noun}（${noun}本身保留）`,

    traffic: (reason) => `请求已暂停：${reason}`,
    resumeTraffic: '确认账号正常，恢复请求',

    /** 服务端只回 stage / done / total，进度文案在前端拼，换平台也不用改服务端。 */
    progress(event = {}) {
      const stage = String(event.stage || '');
      const done = Number(event.done) || 0;
      const total = Number(event.total) || 0;
      if (stage === 'albums') return `正在读取${noun}列表…`;
      if (stage === 'collect') return event.scope === 'album' ? `正在读取${noun}内容…` : '正在读取收藏…';
      if (stage === 'tags') return total ? `正在读话题标签 ${done}/${total}` : '正在读话题标签…';
      if (stage === 'ai') return total ? `AI 正在判断 ${done}/${total}` : 'AI 正在判断剩余内容…';
      if (stage === 'create') return total ? `正在新建${noun} ${Math.min(done + 1, total)}/${total}${event.name ? `「${event.name}」` : ''}` : `正在新建${noun}…`;
      if (stage === 'add') return total ? `正在归入 ${done}/${total} 条${event.albumName ? `（${event.albumName}）` : ''}` : '正在归入…';
      if (stage === 'done') return '正在收尾…';
      return String(event.text || '');
    },
  };
}

/** 定时整理那一块的文案；和主弹层同一套名词，不出现平台名。 */
export function scheduleCopy(ps = {}) {
  const noun = collectionNoun(ps);
  return {
    noun,
    heading: '定时整理新增收藏',
    sub: '',
    enabled: '开启自动整理',
    frequency: '整理频率',
    modeDaily: '每天',
    modeInterval: '按间隔',
    daily: '每天一次',
    everyHours: (hours) => `每 ${hours} 小时`,
    hoursUnit: '小时一次',
    hoursFrom: '从上次执行算',
    quick: '快捷',
    time: '时间',
    timezone: '（UTC+8）',
    cycleOff: '已关闭',
    cycleDaily: (time) => `每天 ${time} 整理一次`,
    cycleInterval: (hours) => `每隔 ${hours} 小时整理一次`,
    next: '下次',
    pending: '保存后生效',
    soon: '即将执行',
    firstBaseline: '首次检查只建立基线',
    quickTimes: ['07:00', '09:00', '12:00', '21:00'],
    quickHours: [2, 4, 6, 12],
    note: `首次只建立基线，之后只处理新增；需保持应用运行。`,
    offHint: '开启后自动整理新增，不用手动点。',
    loading: '正在读取设置…',
    saving: '保存中…',
    save: '保存设置',
    check: '检查新增',
    checking: '正在检查新增…',
    readError: '定时设置读取失败',
  };
}
