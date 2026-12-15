// 文字驱动的画布整理：四种交互共用的两套布局算法（纯函数，无 DOM、无 React）。
//
// 需求来自「框选 + 关键词」「连线 + 两端标签」两种模式，但它们的差别只在打分方式与落位形状：
//   框选 → 命中项按分数排进一个矩形框（网格）
//   连线 → 命中项按分数排在 A、B 两点之间（一维投影）
// 所以这里只做两件事：把「分数」变成「位置」。打分从哪来（标签命中、文本向量、视觉模型）
// 由调用方传一个 score 函数进来，算法层不关心。
//
// 位置一律返回元素左上角坐标，尺寸不在这里改 —— 缩放交给调用方，避免这里偷偷改用户画布。

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OrganizeItem extends Rect {
  id: string;
  name?: string;
  tags?: string[];
}

export type ScoreFn = (item: OrganizeItem) => number;

export interface FrameLayoutOptions {
  gap?: number;
  /** 固定列数；不传则按框宽算能放几列。 */
  columns?: number;
  strength?: ScoreFn;
  /** 框内四周留白。 */
  padding?: number;
}

export function evictOutOfFrame(
  items: OrganizeItem[],
  frame: Rect,
  fitted: Rect,
  { gap = 8 }: { gap?: number } = {},
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  let x = fitted.x;
  const y = fitted.y + fitted.height + gap;
  for (const item of items) {
    const cx = item.x + item.width / 2;
    const cy = item.y + item.height / 2;
    const inside = cx > frame.x && cx < frame.x + frame.width && cy > frame.y && cy < frame.y + frame.height;
    if (!inside) continue;
    // 按原顺序在框下方排成一行：不盖住框内结果，也仍然看得见。
    out.set(item.id, { x, y });
    x += Math.max(60, item.width) + gap;
  }
  return out;
}

export interface FrameLayout {
  positions: Map<string, { x: number; y: number }>;
  /** 每项落位后的实际宽高（已按框宽/框高缩放）；调用方直接用，不必再统一乘缩放比。 */
  sizes: Map<string, { width: number; height: number }>;
  columns: number;
  rows: number;
  /** 首选列宽（缩放前的列轨道宽度），仅用于诊断/提示。 */
  cell: number;
  /** 命中项总数；调用方据此决定要不要显示「N 张已归位」。 */
  count: number;
  /** 框偏小、内容被迫缩小（或已小于可读下限）时为 true。 */
  overflow: boolean;
}

export interface AxisLayoutOptions {
  /** 线的起点（左端）与终点（右端）。 */
  a: { x: number; y: number };
  b: { x: number; y: number };
  gap?: number;
  strength?: ScoreFn;
  /** 垂直于连线的堆叠方向：同一分值上的多张图往这边错开。 */
  stack?: 'up' | 'down' | 'both';
}

export interface AxisLayout {
  positions: Map<string, { x: number; y: number }>;
  /** 每一项的归一化分数，便于画刻度或 tooltip。 */
  t: Map<string, number>;
  count: number;
}

const DEFAULT_GAP = 6;
const DEFAULT_PADDING = 10;
/** 框实在太小时，单项最短边的可读下限；再小就只按这个尺寸排并标记溢出。 */
const MIN_ITEM_SIDE = 24;

/** 把任意分数压到 0..1；全部相等时按序号均匀铺开，避免全部叠在一点。 */
export function normalizeScores(values: number[]): number[] {
  if (!values.length) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return values.map(() => 0.5);
  if (max - min < 1e-9) return values.map((_, i) => (values.length === 1 ? 0.5 : i / (values.length - 1)));
  return values.map((v) => (v - min) / (max - min));
}

/**
 * 关键词打分：先不接模型时的兜底。
 * 命中 name 记满格，命中标签记 0.8；多词关键词按命中比例给分，避免「两个词命中一个」被当成满分。
 */
export function keywordScore(item: OrganizeItem, keyword: string): number {
  const tokens = String(keyword || '')
    .toLowerCase()
    .split(/[\s,，、]+/)
    .filter(Boolean);
  if (!tokens.length) return 0;
  const name = String(item.name || '').toLowerCase();
  const tags = (item.tags || []).map((t) => String(t).toLowerCase());
  let hit = 0;
  for (const token of tokens) {
    if (name.includes(token)) hit += 1;
    else if (tags.some((t) => t.includes(token))) hit += 0.8;
    else if (tags.some((t) => token.includes(t) && t.length >= 2)) hit += 0.5;
  }
  return Math.min(1, hit / tokens.length);
}

/**
 * 框选 + 关键词：把命中项按分数从高到低、从左到右排成「justified gallery」。
 *
 * 每行用同一个行高、宽度按各自宽高比撑开，整行铺满框宽（两侧对齐），行与行等高排布，
 * 因此不会出现方格子带来的上下留白，也不会因为列宽各异而显得零散。
 * 二分搜索行高，取「总高刚好装进框内且尽量大」的那个——图既铺满又不越框。
 */
export function layoutIntoFrame(items: OrganizeItem[], frame: Rect, options: FrameLayoutOptions = {}): FrameLayout {
  const gap = Math.max(0, options.gap ?? DEFAULT_GAP);
  const padding = Math.max(0, options.padding ?? DEFAULT_PADDING);
  const strength = options.strength ?? (() => 1);

  const sorted = [...items].sort((a, b) => {
    const d = strength(b) - strength(a);
    return Math.abs(d) > 1e-9 ? d : String(a.name || a.id).localeCompare(String(b.name || b.id));
  });

  const innerW = Math.max(1, frame.width - padding * 2);
  const innerH = Math.max(1, frame.height - padding * 2);
  const count = sorted.length;

  if (count === 0) {
    return { positions: new Map(), sizes: new Map(), columns: 0, rows: 0, cell: 0, count: 0, overflow: false };
  }

  const nw = sorted.map(it => Math.max(1, it.width));
  const nh = sorted.map(it => Math.max(1, it.height));
  const aspect = nw.map((w, i) => w / nh[i]);

  interface Row { start: number; end: number; height: number }
  interface PackResult { rows: Row[]; totalH: number }

  // 贪心装行：行高固定为 H 时，宽度累加到超过框宽就换行，最后一行按剩余宽度收窄。
  const pack = (H: number): PackResult => {
    const rows: Row[] = [];
    let start = 0;
    let sumAspect = 0;
    for (let i = 0; i < count; i++) {
      sumAspect += aspect[i];
      const widthAt = (sumAspect * H + gap * (i - start));
      if (widthAt >= innerW || i === count - 1) {
        const n = i - start + 1;
        const full = (innerW - gap * (n - 1)) / sumAspect;
        // 最后一行不强行撑满：除非它本身就超过框宽，否则按 H 收窄；同时不允许放大超过原图。
        let rowH = i === count - 1 && widthAt < innerW ? Math.min(H, full) : full;
        let minNatural = Infinity;
        for (let k = start; k <= i; k++) minNatural = Math.min(minNatural, nh[k]);
        rowH = Math.min(rowH, minNatural);
        rows.push({ start, end: i + 1, height: Math.max(1, rowH) });
        start = i + 1;
        sumAspect = 0;
      }
    }
    const totalH = rows.reduce((s, r) => s + r.height, 0) + gap * Math.max(0, rows.length - 1);
    return { rows, totalH };
  };

  // 二分最大可行行高：行高越大总高越高；取仍能装进 innerH 的最大值。
  const upper = Math.min(innerH, Math.max(...nh));
  let lo = 1;
  let hi = Math.max(1, upper);
  let best = pack(hi);
  if (best.totalH > innerH) {
    for (let step = 0; step < 24; step++) {
      const mid = (lo + hi) / 2;
      const candidate = pack(mid);
      if (candidate.totalH <= innerH) { lo = mid; best = candidate; }
      else hi = mid;
    }
  }

  const positions = new Map<string, { x: number; y: number }>();
  const sizes = new Map<string, { width: number; height: number }>();
  const originX = frame.x + padding;
  const originY = frame.y + padding + Math.max(0, (innerH - best.totalH) / 2);

  let rowTop = originY;
  for (const row of best.rows) {
    const rowItems: number[] = [];
    let rowWidth = 0;
    for (let i = row.start; i < row.end; i++) {
      const w = Math.max(1, Math.round(aspect[i] * row.height));
      rowItems.push(w);
      rowWidth += w;
    }
    rowWidth += gap * (rowItems.length - 1);
    // 未撑满的行水平居中，撑满的行天然左右对齐。
    let x = originX + Math.max(0, (innerW - rowWidth) / 2);
    for (let k = 0; k < rowItems.length; k++) {
      const index = row.start + k;
      const w = rowItems[k];
      const h = Math.max(1, Math.round(row.height));
      positions.set(sorted[index].id, { x: Math.round(x), y: Math.round(rowTop) });
      sizes.set(sorted[index].id, { width: w, height: h });
      x += w + gap;
    }
    rowTop += row.height + gap;
  }

  const minSide = Math.min(...[...sizes.values()].map(s => Math.min(s.width, s.height)));
  const maxNaturalSide = Math.max(...nw.map((w, i) => Math.max(w, nh[i])));
  // 装不下（被迫压到极小）或已有图被缩到不可读时提示溢出。
  const overflow = best.totalH > innerH + 0.5 || minSide < MIN_ITEM_SIDE;

  return {
    positions,
    sizes,
    columns: Math.max(...best.rows.map(r => r.end - r.start)),
    rows: best.rows.length,
    cell: Math.round(maxNaturalSide),
    count,
    overflow,
  };
}

/**
 * 连线 + 两端标签：把每一项按分数投影到 A→B 这条线上。
 * A 端是 score 高的一端，B 端是低的一端；分数相同的项沿法线方向错开，不互相压住。
 */
export function layoutAlongAxis(items: OrganizeItem[], options: AxisLayoutOptions): AxisLayout {
  const gap = Math.max(0, options.gap ?? DEFAULT_GAP);
  const strength = options.strength ?? (() => 1);
  const stack = options.stack ?? 'both';
  const { a, b } = options;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  // 法线：用于同分项的错开方向
  const nx = -uy;
  const ny = ux;

  const order = [...items].sort((x, y) => {
    const d = strength(y) - strength(x);
    return Math.abs(d) > 1e-9 ? d : String(x.name || x.id).localeCompare(String(y.name || y.id));
  });

  const raw = normalizeScores(order.map((it) => strength(it)));
  // 一维防重叠：按 t 递增保证最小间距，最后夹到 0..1。
  const step = Math.min(1, (Math.max(0, ...order.map((it) => Math.min(it.width, it.height))) + gap) / length);
  const ts: number[] = [];
  raw.forEach((value, index) => {
    // 分数越高越靠 A 端
    const desired = 1 - value;
    const floor = index === 0 ? 0 : ts[index - 1] + step;
    ts.push(Math.min(1, Math.max(desired, floor)));
  });

  const positions = new Map<string, { x: number; y: number }>();
  const tMap = new Map<string, number>();
  const stackCount = new Map<string, number>();

  order.forEach((item, index) => {
    const t = ts[index];
    tMap.set(item.id, t);
    // 同一档位（间距被压平）的项，用 key 分组后在法线上依次错开
    const key = t.toFixed(3);
    const level = stackCount.get(key) || 0;
    stackCount.set(key, level + 1);
    const sign = stack === 'up' ? -1 : stack === 'down' ? 1 : level % 2 === 0 ? 1 : -1;
    const magnitude = stack === 'both' ? Math.floor(level / 2) + (level === 0 ? 0 : 1) : level;
    const offset = sign * magnitude * (Math.min(item.width, item.height) + gap);

    const px = a.x + ux * length * t + nx * offset;
    const py = a.y + uy * length * t + ny * offset;
    positions.set(item.id, {
      x: Math.round(px - item.width / 2),
      y: Math.round(py - item.height / 2),
    });
  });

  return { positions, t: tMap, count: order.length };
}

/** 框选时判断哪些元素落在框内（命中条件：元素中心在框里，和套索选择的判定一致）。 */
export function itemsInFrame<T extends Rect>(items: T[], frame: Rect): T[] {
  return items.filter((it) => {
    const cx = it.x + it.width / 2;
    const cy = it.y + it.height / 2;
    return cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height;
  });
}

/**
 * 由一次布局结果算外框矩形：收缩到内容的实际包围盒 + 四周留白。
 *
 * 为什么不让框保持手画尺寸：手画矩形的宽高比通常和排好的网格不一致，图没铺满就会在框里
 * 留下大片空边，看起来像是「框没匹配图片比例」。布局本身已经保证内容不越出原框，
 * 所以这里只会收紧、不会放大越界。
 */
export function fitRectToLayout(layout: FrameLayout, padding = DEFAULT_PADDING): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [id, position] of layout.positions) {
    const size = layout.sizes.get(id);
    if (!size) continue;
    minX = Math.min(minX, position.x);
    minY = Math.min(minY, position.y);
    maxX = Math.max(maxX, position.x + size.width);
    maxY = Math.max(maxY, position.y + size.height);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return {
    x: Math.round(minX - padding),
    y: Math.round(minY - padding),
    width: Math.round(maxX - minX + padding * 2),
    height: Math.round(maxY - minY + padding * 2),
  };
}