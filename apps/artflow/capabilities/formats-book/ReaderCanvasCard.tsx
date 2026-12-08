import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReaderElement } from '../../types';
import { tryKernel } from '../../plugin-runtime/instance';
import { CANVAS_MUTATION_SERVICE, type CanvasMutationService } from '../../plugin-runtime/canvas-mutation';
import { readerChapters } from './readerOutline';
import { useUiText } from '../../utils/language-store';
import { CardBadge, CardFooter, CardStepper, CARD_TEXT_BTN, cardActionsClass } from '../../components/cards/card-ui';

interface ReaderCanvasCardProps {
  element: ReaderElement;
  isSelected?: boolean;
}

const FONT_SIZES = [13, 15, 17, 19, 21] as const;

type UiText = (zho: string, en: string) => string;

const sourceLabel = (sourceFormat: ReaderElement['sourceFormat'], t: UiText) => {
  if (sourceFormat === 'epub') return t('EPUB → 文本', 'EPUB → text');
  if (sourceFormat === 'html') return t('HTML → 文本', 'HTML → text');
  if (sourceFormat === 'text') return t('文本阅读器', 'Text reader');
  return t(`${sourceFormat.toUpperCase()} → 文本`, `${sourceFormat.toUpperCase()} → text`);
};

const clampFontIndex = (value: number | undefined): number => {
  if (typeof value !== 'number' || !Number.isInteger(value)) return 1;
  return Math.min(FONT_SIZES.length - 1, Math.max(0, value));
};

/** Plugin-owned ReaderCard. Content is rendered as React text, never source HTML. */
export const ReaderCanvasCard: React.FC<ReaderCanvasCardProps> = ({ element, isSelected = false }) => {
  const t = useUiText();
  const [fontIndex, setFontIndex] = useState(() => clampFontIndex(element.fontIndex));
  const [contentsOpen, setContentsOpen] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Array<HTMLElement | null>>([]);
  const scrollTimer = useRef<number | null>(null);
  const stopEvents = {
    onMouseDown: (event: React.MouseEvent) => event.stopPropagation(),
    onTouchStart: (event: React.TouchEvent) => event.stopPropagation(),
    onPointerDown: (event: React.PointerEvent) => event.stopPropagation(),
  };
  const accent = 'var(--bp-card-accent-reader, var(--bp-accent))';
  const canShrink = fontIndex > 0;
  const canGrow = fontIndex < FONT_SIZES.length - 1;
  const chapters = useMemo(
    () => readerChapters(element.content, element.chapters),
    [element.content, element.chapters],
  );
  const showContents = chapters.length >= 2;

  const remember = (patch: { fontIndex?: number; readingScroll?: number }) => {
    const kernel = tryKernel();
    if (!kernel?.has(CANVAS_MUTATION_SERVICE)) return;
    const mutation = kernel.use(CANVAS_MUTATION_SERVICE) as CanvasMutationService;
    mutation.patchElements([{ id: element.id, patch }], { history: 'skip' });
  };

  useEffect(() => {
    setFontIndex(clampFontIndex(element.fontIndex));
  }, [element.id, element.fontIndex]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const ratio = typeof element.readingScroll === 'number' ? element.readingScroll : 0;
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (max > 0 && ratio > 0) scroller.scrollTop = Math.min(max, ratio * max);
  }, [element.id]);

  useEffect(() => () => {
    if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current);
  }, []);

  const onScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const max = scroller.scrollHeight - scroller.clientHeight;
    const ratio = max > 0 ? scroller.scrollTop / max : 0;
    if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => {
      remember({ readingScroll: Math.round(ratio * 1000) / 1000 });
    }, 400);
  };

  const jumpToChapter = (index: number) => {
    const scroller = scrollerRef.current;
    const section = sectionRefs.current[index];
    if (!scroller || !section) return;
    scroller.scrollTop = Math.max(0, section.offsetTop - scroller.offsetTop);
    setContentsOpen(false);
  };

  const slices = chapters.length >= 2
    ? chapters.map((chapter, index) => {
      const end = chapters[index + 1]?.start ?? element.content.length;
      return { ...chapter, text: element.content.slice(chapter.start, end) };
    })
    : [{ title: element.name, start: 0, text: element.content }];

  return (
    <section
      className="bp-canvas-card bp-card-reader w-full h-full rounded-2xl border flex flex-col select-none overflow-hidden relative group"
      style={{
        background: 'var(--bp-card-bg)',
        borderColor: isSelected ? accent : 'var(--bp-border)',
        borderRadius: 'var(--bp-radius-card)',
        color: 'var(--bp-text-primary)',
        boxShadow: '0 10px 30px rgba(0,0,0,0.38)',
      }}
      aria-label={`Reader: ${element.name}`}
    >
      <header className="bp-card-header relative z-10 flex h-9 items-center justify-between gap-2 px-3 border-b" style={{ borderColor: 'var(--bp-border)' }}>
        <div className="min-w-0 flex items-center gap-2 pointer-events-none">
          <CardBadge label="READ" />
          <div className="min-w-0 flex items-baseline gap-1.5">
            <h3 className="truncate text-[13px] font-semibold leading-none">{element.name}</h3>
            <p className="truncate text-[10px] leading-none" style={{ color: 'var(--bp-text-muted)' }}>{sourceLabel(element.sourceFormat, t)}</p>
          </div>
        </div>
        <div className={cardActionsClass(isSelected)} {...stopEvents}>
          {showContents && (
            <button
              type="button"
              className={CARD_TEXT_BTN}
              style={{ color: contentsOpen ? accent : 'var(--bp-text-muted)' }}
              onClick={() => setContentsOpen(open => !open)}
              aria-pressed={contentsOpen}
              aria-label={t('阅读器目录', 'Reader contents')}
              title={t('目录', 'Contents')}
            >{t('目录', 'Contents')}</button>
          )}
          <CardStepper
            label={t('阅读器字号', 'Reader font size')}
            decreaseTitle={t('更小的字', 'Smaller text')}
            increaseTitle={t('更大的字', 'Larger text')}
            canDecrease={canShrink}
            canIncrease={canGrow}
            value={`${FONT_SIZES[fontIndex]}`}
            onDecrease={() => {
              const next = Math.max(0, fontIndex - 1);
              setFontIndex(next);
              remember({ fontIndex: next });
            }}
            onIncrease={() => {
              const next = Math.min(FONT_SIZES.length - 1, fontIndex + 1);
              setFontIndex(next);
              remember({ fontIndex: next });
            }}
          />
        </div>
      </header>

      <div className="relative z-10 flex-1 min-h-0 px-1 py-1">
        <div
          ref={scrollerRef}
          className="h-full overflow-y-auto select-text scrollbar-thin"
          onScroll={onScroll}
          {...stopEvents}
        >
          {slices.map((slice, index) => (
            <article
              key={`${slice.start}-${slice.title}`}
              ref={node => { sectionRefs.current[index] = node; }}
              className="whitespace-pre-wrap break-words px-2.5 py-2 leading-[1.75]"
              style={{ fontSize: `${FONT_SIZES[fontIndex]}px`, color: 'var(--bp-text-primary)', fontFamily: 'var(--bp-font-content, inherit)' }}
            >
              {slice.text}
            </article>
          ))}
        </div>
        {showContents && contentsOpen && (
          <aside
            className="absolute inset-y-0 left-0 w-[46%] max-w-[220px] overflow-y-auto rounded-l-xl border-r shadow-xl"
            style={{ background: 'var(--bp-card-bg)', borderColor: 'var(--bp-border)' }}
            {...stopEvents}
            aria-label={t('目录', 'Contents')}
          >
            <ol className="py-1">
              {chapters.map((chapter, index) => (
                <li key={`${chapter.start}-${chapter.title}`}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 text-[12px] leading-5 hover:bg-white/5"
                    style={{ color: 'var(--bp-text-primary)' }}
                    onClick={() => jumpToChapter(index)}
                  >
                    {chapter.title}
                  </button>
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>

      <CardFooter revealed={isSelected || contentsOpen}>
        <span>{element.characterCount.toLocaleString()} {t('字符', 'characters')}</span>
        <span style={{ color: element.isTruncated ? 'var(--bp-warning, #f59e0b)' : 'var(--bp-text-muted)' }}>
          {element.isTruncated ? t('超过 12 万字，已截断预览', 'Preview truncated at 120k') : t('已存入项目', 'Stored in project')}
        </span>
      </CardFooter>
    </section>
  );
};
