import React, { useState } from 'react';
import type { MarkdownElement } from '../../types';
import { CardBadge, CardFooter, CARD_TEXT_BTN, cardActionsClass } from './card-ui';

interface MarkdownCanvasCardProps {
    element: MarkdownElement;
}

export const MarkdownCanvasCard: React.FC<MarkdownCanvasCardProps> = ({ element }) => {
    const [isEditing, setIsEditing] = useState(false);
    const [content, setContent] = useState(element.content || '');

    const stopEvents = {
        onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
        onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
        onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    };

    // Simple robust markdown line parser
    const renderMarkdown = (text: string) => {
        const lines = text.split('\n');
        return lines.map((line, idx) => {
            // Headings
            if (line.startsWith('# ')) {
                return <h1 key={idx} className="text-base font-bold mt-2 mb-1 border-b pb-0.5" style={{ color: accent, borderColor: 'var(--bp-border)' }}>{line.slice(2)}</h1>;
            }
            if (line.startsWith('## ')) {
                return <h2 key={idx} className="text-sm font-bold mt-1.5 mb-1" style={{ color: 'var(--bp-text-primary)' }}>{line.slice(3)}</h2>;
            }
            if (line.startsWith('### ')) {
                return <h3 key={idx} className="text-xs font-semibold mt-1 mb-0.5" style={{ color: 'var(--bp-text-primary)', opacity: 0.82 }}>{line.slice(4)}</h3>;
            }

            // Task list checkbox
            if (/^-\s*\[([ xX])\]\s*(.*)/.test(line)) {
                const match = line.match(/^-\s*\[([ xX])\]\s*(.*)/);
                const isChecked = match ? match[1].toLowerCase() === 'x' : false;
                const taskText = match ? match[2] : '';
                return (
                    <div key={idx} className="flex items-center gap-1.5 my-0.5 text-xs text-gray-200">
                        <span className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[10px] ${isChecked ? 'text-white font-bold' : 'border'}`}
                            style={isChecked ? { background: accent } : { borderColor: 'var(--bp-border)' }}>
                            {isChecked ? '✓' : ''}
                        </span>
                        <span className={isChecked ? 'line-through text-gray-400' : ''}>{taskText}</span>
                    </div>
                );
            }

            // Bullet list
            if (line.startsWith('- ') || line.startsWith('* ')) {
                return (
                    <div key={idx} className="flex items-start gap-1.5 my-0.5 text-xs text-gray-200 pl-1">
                        <span className="mt-0.5" style={{ color: 'var(--bp-text-muted)' }}>•</span>
                        <span>{line.slice(2)}</span>
                    </div>
                );
            }

            // Blockquote
            if (line.startsWith('> ')) {
                return (
                    <blockquote key={idx} className="border-l-2 pl-2 my-1 text-xs italic py-0.5 rounded-r" style={{ borderColor: accent, color: 'var(--bp-text-primary)', opacity: 0.78 }}>
                        {line.slice(2)}
                    </blockquote>
                );
            }

            // Horizontal rule
            if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
                return <hr key={idx} className="my-2 border-t" style={{ borderColor: 'var(--bp-border)' }} />;
            }

            // Code block line / plain
            if (line.startsWith('```')) {
                return <div key={idx} className="text-[10px] font-mono my-0.5" style={{ color: 'var(--bp-text-muted)' }}>{line}</div>;
            }

            // Empty line
            if (!line.trim()) {
                return <div key={idx} className="h-1.5" />;
            }

            // Paragraph line
            return (
                <p key={idx} className="text-xs text-gray-200 leading-relaxed my-0.5">
                    {line}
                </p>
            );
        });
    };

    const wordCount = content.trim().split(/\s+/).filter(Boolean).length;
    const charCount = content.length;

    // 皮肤 token：个性强调色可被皮肤覆盖（--bp-card-accent-markdown），未定义回落全局 accent
    const accent = 'var(--bp-card-accent-markdown, var(--bp-accent))';

    return (
        <div
            className="bp-canvas-card bp-card-markdown w-full h-full rounded-2xl border flex flex-col select-none relative overflow-hidden group cursor-grab active:cursor-grabbing"
            style={{
                background: 'var(--bp-card-bg)',
                borderColor: 'var(--bp-border)',
                borderRadius: 'var(--bp-radius-card)',
                color: 'var(--bp-text-primary)',
                boxShadow: '0 10px 30px rgba(0,0,0,0.38)',
            }}
            draggable={false}
        >
            {/* Top Header Bar */}
            <div className="bp-card-header flex h-9 shrink-0 items-center justify-between gap-2 px-3 border-b relative z-10" style={{ borderColor: 'var(--bp-border)' }}>
                <div className="min-w-0 flex items-center gap-2 pointer-events-none">
                    <CardBadge label="MD" />
                    <span className="truncate text-[13px] font-semibold leading-none" style={{ color: 'var(--bp-text-primary)' }}>
                        {element.name || 'Markdown Note'}
                    </span>
                </div>

                {/* Edit / Preview Toggle */}
                <div className={cardActionsClass(isEditing)} {...stopEvents}>
                    <button
                        onClick={() => setIsEditing(!isEditing)}
                        className={CARD_TEXT_BTN}
                        style={{ color: isEditing ? accent : 'var(--bp-text-muted)' }}
                        title={isEditing ? '预览模式' : '编辑文本'}
                    >
                        {isEditing ? '预览' : '编辑'}
                    </button>
                </div>
            </div>

            {/* Content Body */}
            <div
                data-canvas-scroll className="flex-1 min-h-0 my-2 overflow-y-auto px-1 select-text scrollbar-thin relative z-10"
                {...(isEditing ? stopEvents : {})}
            >
                {isEditing ? (
                    <textarea data-canvas-scroll
                        value={content}
                        onChange={(e) => {
                            setContent(e.target.value);
                            element.content = e.target.value;
                        }}
                        className="w-full h-full min-h-[140px] bg-black/20 border rounded-lg p-2 text-xs font-mono text-gray-200 focus:outline-none focus:ring-1 resize-none"
                        style={{ borderColor: 'var(--bp-border)' }}
                        placeholder="输入 Markdown 内容..."
                    />
                ) : (
                    <div className="space-y-0.5 px-2" style={{ fontFamily: 'var(--bp-font-content, inherit)' }}>
                        {renderMarkdown(content)}
                    </div>
                )}
            </div>

            {/* Bottom Footer Stats — 惰性信息，hover 才出现 */}
            <CardFooter revealed={isEditing}>
                <span>{charCount} 字符 · {wordCount} 词</span>
            </CardFooter>
        </div>
    );
};
