import React from 'react';

/**
 * 画布卡片共用的视觉原语。
 *
 * 设计约定（越少越好，别在单张卡里另起一套）：
 * 1. 类型徽标只用中性描边文字，不填色、不用高饱和描边 —— 强调色留给"当前操作"。
 * 2. 卡片操作按钮默认隐藏，hover / 选中 / 键盘聚焦时才淡入，减少常驻噪声。
 * 3. 底栏统计默认不可见，惰性信息不该和正文抢注意力。
 * 4. 按钮尺寸锁 24px，图标 13–14px 线性；不使用 emoji 当图标。
 */

/** 幽灵图标按钮：24×24、无边框、hover 才有底色。 */
export const CARD_ICON_BTN =
  'grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-semibold leading-none ' +
  'transition-colors hover:bg-white/10 active:bg-white/15 disabled:opacity-30 disabled:hover:bg-transparent';

/** 幽灵文字按钮：同样 24 高，横向 padding。 */
export const CARD_TEXT_BTN =
  'h-6 shrink-0 rounded-md px-1.5 text-[10px] font-medium leading-none ' +
  'transition-colors hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent';

/** 操作组：默认透明且不可点，hover/聚焦/选中时才出现。 */
export const cardActionsClass = (revealed?: boolean) =>
  `flex shrink-0 items-center gap-1 transition-opacity duration-150 ${revealed
    ? 'opacity-100'
    : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'}`;

/** 类型徽标：中性描边，不用强调色。 */
export const CardBadge: React.FC<{ label: string }> = ({ label }) => (
  <span
    className="shrink-0 rounded border px-1.5 py-[1px] text-[9px] font-semibold uppercase leading-[14px] tracking-[0.08em]"
    style={{ borderColor: 'var(--bp-border)', color: 'var(--bp-text-muted)' }}
  >
    {label}
  </span>
);

/** 底栏：只在 hover/选中时淡入的弱信息。 */
export const CardFooter: React.FC<{ revealed?: boolean; children?: React.ReactNode }> = ({ revealed, children }) => (
  <footer
    className={`relative z-10 flex items-center justify-between gap-2 px-3 pb-2 pt-1 text-[10px] transition-opacity duration-150 ${revealed
      ? 'opacity-100'
      : 'opacity-0 pointer-events-none group-hover:opacity-100'}`}
    style={{ color: 'var(--bp-text-muted)' }}
  >
    {children}
  </footer>
);

/** 字号步进器：一组胶囊，替代两个独立的方形按钮。
 *  传 `value` 时中间多一格数值 —— 字体卡和阅读卡共用同一个控件，别各画一套。 */
export const CardStepper: React.FC<{
  label: string;
  onDecrease: () => void;
  onIncrease: () => void;
  canDecrease: boolean;
  canIncrease: boolean;
  decreaseTitle?: string;
  increaseTitle?: string;
  value?: string;
}> = ({ label, onDecrease, onIncrease, canDecrease, canIncrease, decreaseTitle, increaseTitle, value }) => (
  <div className="flex h-6 shrink-0 items-center overflow-hidden rounded-md border" style={{ borderColor: 'var(--bp-border)' }}>
    <button
      type="button"
      onClick={onDecrease}
      disabled={!canDecrease}
      title={decreaseTitle}
      aria-label={`${label} −`}
      className="grid h-full w-6 place-items-center text-[11px] font-semibold leading-none transition-colors hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
    >A−</button>
    {value !== undefined && (
      <>
        <span className="h-3 w-px shrink-0" style={{ background: 'var(--bp-border)' }} aria-hidden="true" />
        <span
          className="grid h-full min-w-[22px] place-items-center px-1 text-[10px] font-medium leading-none tabular-nums"
          style={{ color: 'var(--bp-text-primary)' }}
          aria-live="polite"
        >{value}</span>
      </>
    )}
    <span className="h-3 w-px shrink-0" style={{ background: 'var(--bp-border)' }} aria-hidden="true" />
    <button
      type="button"
      onClick={onIncrease}
      disabled={!canIncrease}
      title={increaseTitle}
      aria-label={`${label} +`}
      className="grid h-full w-6 place-items-center text-[11px] font-semibold leading-none transition-colors hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
    >A+</button>
  </div>
);
