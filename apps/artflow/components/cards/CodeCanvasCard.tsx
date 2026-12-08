import React, { useState } from 'react';
import type { CodeElement } from '../../types';
import { CardBadge, CardFooter, CARD_TEXT_BTN, cardActionsClass } from './card-ui';

interface CodeCanvasCardProps {
    element: CodeElement;
}

const LANGUAGE_COLORS: Record<string, { bg: string; text: string; border: string }> = {
    typescript: { bg: 'from-blue-500/20 to-indigo-500/20', text: 'text-blue-400', border: 'border-blue-400/30' },
    javascript: { bg: 'from-yellow-500/20 to-amber-500/20', text: 'text-yellow-300', border: 'border-yellow-400/30' },
    python: { bg: 'from-emerald-500/20 to-teal-500/20', text: 'text-emerald-400', border: 'border-emerald-400/30' },
    html: { bg: 'from-orange-500/20 to-red-500/20', text: 'text-orange-400', border: 'border-orange-400/30' },
    css: { bg: 'from-cyan-500/20 to-blue-500/20', text: 'text-cyan-300', border: 'border-cyan-400/30' },
    json: { bg: 'from-amber-500/20 to-orange-500/20', text: 'text-amber-300', border: 'border-amber-400/30' },
    rust: { bg: 'from-red-500/20 to-orange-600/20', text: 'text-red-400', border: 'border-red-400/30' },
    go: { bg: 'from-cyan-500/20 to-teal-500/20', text: 'text-teal-300', border: 'border-teal-400/30' },
    sql: { bg: 'from-purple-500/20 to-pink-500/20', text: 'text-purple-300', border: 'border-purple-400/30' },
    bash: { bg: 'from-gray-500/20 to-slate-500/20', text: 'text-green-400', border: 'border-green-400/30' },
};

export const CodeCanvasCard: React.FC<CodeCanvasCardProps> = ({ element }) => {
    const [copied, setCopied] = useState(false);
    const code = element.code || '';
    const lines = code.split('\n');
    const lang = (element.language || 'code').toLowerCase();
    const langStyle = LANGUAGE_COLORS[lang] || {
        bg: 'from-purple-500/20 to-pink-500/20',
        text: 'text-purple-300',
        border: 'border-purple-400/30',
    };

    const stopEvents = {
        onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
        onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
        onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    };

    const handleCopy = async (e: React.MouseEvent) => {
        e.stopPropagation();
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (err) {
            console.error('Failed to copy code:', err);
        }
    };

    // 皮肤 token：个性强调色可被皮肤覆盖（--bp-card-accent-code），未定义回落全局 accent
    const accent = 'var(--bp-card-accent-code, var(--bp-accent))';

    return (
        <div
            className="bp-canvas-card bp-card-code w-full h-full rounded-2xl border flex flex-col select-none relative overflow-hidden group cursor-grab active:cursor-grabbing font-mono"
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
            <div className="bp-card-header flex h-9 shrink-0 items-center justify-between gap-2 px-3 border-b relative z-10 font-sans" style={{ borderColor: 'var(--bp-border)' }}>
                <div className="min-w-0 flex items-center gap-2 pointer-events-none">
                    <CardBadge label={(element.language || 'CODE').slice(0, 12)} />
                    <span className="truncate text-[13px] font-semibold leading-none" style={{ color: 'var(--bp-text-primary)' }}>
                        {element.name || 'snippet'}
                    </span>
                </div>

                {/* Copy Button */}
                <div className={cardActionsClass(copied)} {...stopEvents}>
                    <button
                        onClick={handleCopy}
                        className={CARD_TEXT_BTN}
                        style={{ color: copied ? 'var(--bp-success)' : 'var(--bp-text-muted)' }}
                        title="复制代码"
                    >
                        {copied ? '已复制' : '复制'}
                    </button>
                </div>
            </div>

            {/* Code Body with Line Numbers */}
            <div
                data-canvas-scroll className="flex-1 min-h-0 my-2 mx-3 overflow-auto rounded-lg p-2.5 select-text text-xs leading-5 relative z-10 scrollbar-thin"
                style={{ background: 'rgba(0,0,0,0.22)' }}
                {...stopEvents}
            >
                <div className="flex">
                    {/* Line numbers column */}
                    <div className="select-none text-[10px] text-gray-600 text-right pr-3 font-mono border-r border-white/5 mr-2.5">
                        {lines.map((_, idx) => (
                            <div key={idx}>{idx + 1}</div>
                        ))}
                    </div>

                    {/* Code lines */}
                    <pre className="flex-1 overflow-x-auto text-[11px] font-mono text-gray-200">
                        {lines.map((line, idx) => (
                            <div key={idx} className="whitespace-pre">
                                {line || '\n'}
                            </div>
                        ))}
                    </pre>
                </div>
            </div>

            {/* Bottom Footer Stats — 惰性信息，hover 才出现 */}
            <CardFooter>
                <span className="bp-card-footer font-sans">{lines.length} 行 · {code.length} 字符</span>
            </CardFooter>
        </div>
    );
};
