import React, { useState } from 'react';
import type { FontElement } from '../../types';
import { formatBytes } from '../../utils/docUtils';
import { CardBadge, CardStepper, CARD_TEXT_BTN, cardActionsClass } from './card-ui';

interface FontCanvasCardProps {
    element: FontElement;
}

/** 字号档位：与阅读卡同一套步进控件，保留"预览字体大小"的连续感。 */
const FONT_SIZE_MIN = 14;
const FONT_SIZE_MAX = 42;
const FONT_SIZE_STEP = 2;

const PRESETS = [
    '灵感无限 空间画布 2026',
    'Sphinx of black quartz, judge my vow.',
    'Aa Bb Cc Dd Ee 0123456789',
    'THE QUICK BROWN FOX JUMPS OVER 123',
];

export const FontCanvasCard: React.FC<FontCanvasCardProps> = ({ element }) => {
    const [sampleText, setSampleText] = useState(element.sampleText || PRESETS[0]);
    const [presetIdx, setPresetIdx] = useState(0);
    const [fontSize, setFontSize] = useState(24);

    const stopEvents = {
        onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
        onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
        onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    };

    const cyclePreset = (e: React.MouseEvent) => {
        e.stopPropagation();
        const next = (presetIdx + 1) % PRESETS.length;
        setPresetIdx(next);
        setSampleText(PRESETS[next]);
    };

    // 字号控件与阅读卡共用 CardStepper：强调色不进控件，留给"当前操作"。

    return (
        <div
            className="bp-canvas-card bp-card-font w-full h-full rounded-2xl border flex flex-col select-none relative overflow-hidden group cursor-grab active:cursor-grabbing"
            style={{
                background: 'var(--bp-card-bg)',
                borderColor: 'var(--bp-border)',
                borderRadius: 'var(--bp-radius-card)',
                color: 'var(--bp-text-primary)',
                boxShadow: '0 10px 30px rgba(0,0,0,0.38)',
            }}
            draggable={false}
        >
            {/* Top Bar */}
            <div className="bp-card-header flex h-9 shrink-0 items-center justify-between gap-2 px-3 border-b relative z-10" style={{ borderColor: 'var(--bp-border)' }}>
                <div className="min-w-0 flex items-center gap-2 pointer-events-none">
                    <CardBadge label={(element.format || 'FONT').slice(0, 12)} />
                    <span className="truncate text-[13px] font-semibold leading-none" style={{ color: 'var(--bp-text-primary)' }}>
                        {element.name || 'Custom Font'}
                    </span>
                </div>

                {/* Controls */}
                <div className={cardActionsClass()} {...stopEvents}>
                    <button
                        onClick={cyclePreset}
                        className={CARD_TEXT_BTN}
                        style={{ color: 'var(--bp-text-muted)' }}
                        title="切换样章文案"
                    >
                        样例文案
                    </button>
                </div>
            </div>

            {/* Font Specimen Preview Area */}
            <div
                className="flex-1 min-h-0 mx-3 my-2 flex flex-col justify-center items-center text-center p-2 rounded-lg overflow-hidden"
                style={{ fontFamily: element.fontFamily, background: 'rgba(0,0,0,0.22)' }}
            >
                <div
                    className="transition-all select-text font-normal leading-tight break-words max-w-full"
                    style={{ fontSize: `${fontSize}px`, color: 'var(--bp-text-primary)' }}
                >
                    {sampleText}
                </div>
            </div>

            {/* Bottom Footer Controls — 字号是核心操作，常驻；文件信息 hover 才出 */}
            <div className="bp-card-footer flex items-center justify-between gap-2 px-3 pb-2 pt-1 text-[9px]" style={{ color: 'var(--bp-text-muted)' }}>
                <div className="flex items-center gap-2 pointer-events-none transition-opacity duration-150 opacity-0 group-hover:opacity-100">
                    <span>{element.fileSize ? formatBytes(element.fileSize) : 'Vector Glyph'}</span>
                </div>

                {/* Font Size Adjuster — 与阅读卡共用 CardStepper */}
                <div className="flex items-center" {...stopEvents}>
                    <CardStepper
                        label="字号"
                        decreaseTitle="更小的字"
                        increaseTitle="更大的字"
                        canDecrease={fontSize > FONT_SIZE_MIN}
                        canIncrease={fontSize < FONT_SIZE_MAX}
                        value={`${fontSize}`}
                        onDecrease={() => setFontSize(size => Math.max(FONT_SIZE_MIN, size - FONT_SIZE_STEP))}
                        onIncrease={() => setFontSize(size => Math.min(FONT_SIZE_MAX, size + FONT_SIZE_STEP))}
                    />
                </div>
            </div>
        </div>
    );
};
