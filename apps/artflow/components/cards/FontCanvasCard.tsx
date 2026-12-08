import React, { useState } from 'react';
import type { FontElement } from '../../types';
import { formatBytes } from '../../utils/docUtils';
import { CardBadge, CARD_TEXT_BTN, cardActionsClass } from './card-ui';

interface FontCanvasCardProps {
    element: FontElement;
}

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

    // 皮肤 token：个性强调色可被皮肤覆盖（--bp-card-accent-font），未定义回落全局 accent
    const accent = 'var(--bp-card-accent-font, var(--bp-accent))';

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

                {/* Font Size Adjuster */}
                <div className="flex items-center gap-1.5" {...stopEvents}>
                    <span className="text-[9px] pointer-events-none" style={{ color: 'var(--bp-text-muted)' }}>字号</span>
                    <input
                        type="range"
                        min={14}
                        max={42}
                        step={2}
                        value={fontSize}
                        onChange={(e) => setFontSize(parseInt(e.target.value))}
                        className="w-16 h-1 bg-white/20 rounded appearance-none cursor-pointer"
                        style={{ accentColor: accent }}
                    />
                    <span className="text-[9px] font-mono pointer-events-none w-4" style={{ color: accent }}>{fontSize}</span>
                </div>
            </div>
        </div>
    );
};
