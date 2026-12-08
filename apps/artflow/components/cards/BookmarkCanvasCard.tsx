import React, { useState } from 'react';
import { useLanguage } from '../../utils/language-store';
import type { BookmarkElement } from '../../types';
import { CanvasCardShell } from './CanvasCardShell';
import { CardBadge, cardActionsClass } from './card-ui';

interface BookmarkCanvasCardProps {
    element: BookmarkElement;
}

export const BookmarkCanvasCard: React.FC<BookmarkCanvasCardProps> = ({ element }) => {
    const language = useLanguage();
    const [copied, setCopied] = useState(false);
    const url = element.url || 'https://';
    
    let domain = element.domain;
    if (!domain) {
        try {
            const parsed = new URL(url);
            domain = parsed.hostname;
        } catch {
            domain = url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, '').split('/')[0] || 'website';
        }
    }

    const faviconUrl = element.favicon || `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;

    const handleCopyUrl = async (e: React.MouseEvent) => {
        e.stopPropagation();
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (err) {
            console.error(err);
        }
    };

    const handleOpenLink = (e: React.MouseEvent) => {
        e.stopPropagation();
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    // 皮肤 token：个性强调色可被皮肤覆盖（--bp-card-accent-bookmark），未定义回落全局 accent
    const accent = 'var(--bp-card-accent-bookmark, var(--bp-accent))';

    return (
        <CanvasCardShell
            className="bp-card-bookmark rounded-2xl justify-between relative group cursor-grab active:cursor-grabbing"
            style={{ background: 'var(--bp-card-bg)', borderColor: 'var(--bp-border)', borderRadius: 'var(--bp-radius-card)', color: 'var(--bp-text-primary)', boxShadow: '0 10px 30px rgba(0,0,0,0.38)' }}
            draggable={false}
            headerClassName="justify-between px-3 border-b relative z-10"
            headerStyle={{ borderColor: 'var(--bp-border)', height: '36px', flexShrink: 0 }}
            header={<div className="min-w-0 flex items-center gap-2 pointer-events-none">
                    <CardBadge label="LINK" />
                    <span className="text-[11px] font-mono truncate" style={{ color: 'var(--bp-text-muted)' }}>
                        {domain}
                    </span>
                </div>}
            actionsClassName={cardActionsClass()}
            actions={<>
                    <button
                        onClick={handleCopyUrl}
                        className="grid h-6 w-6 place-items-center rounded-md transition-colors hover:bg-white/10 cursor-pointer"
                        style={{ color: copied ? 'var(--bp-success)' : 'var(--bp-text-muted)' }}
                        title={copied ? "已复制链接" : "复制网址"}
                    >
                        <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={copied ? 'm5 12 4 4L19 6' : 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2'} /></svg>
                    </button>
                    <button
                        onClick={handleOpenLink}
                        className="h-6 rounded-md px-2 text-[10px] font-medium transition-colors cursor-pointer flex items-center gap-1 hover:bg-white/10"
                        style={{ color: accent }}
                        title="在新标签页中打开网页"
                    >
                        访问
                        <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M7 7h10v10" /></svg>
                    </button>
            </>}
            contentClassName="flex items-center gap-3 mx-3 my-2 relative z-10"
        >
                {/* Favicon / Icon Orb */}
                <div className="w-12 h-12 rounded-xl border flex items-center justify-center p-2 flex-shrink-0 shadow-inner"
                    style={{ background: 'var(--bp-card-bg-alt)', borderColor: accent }}>
                    <img
                        src={faviconUrl}
                        alt="favicon"
                        className="w-7 h-7 object-contain rounded"
                        onError={(e) => {
                            // Fallback to cute globe icon
                            (e.target as HTMLElement).style.display = 'none';
                        }}
                    />
                </div>

                {/* Title & snippet */}
                <div className="flex-1 min-w-0 flex flex-col justify-center gap-1">
                    <h4 className="text-xs font-bold truncate leading-snug" style={{ color: 'var(--bp-text-primary)' }} title={element.title || url}>
                        {element.title || domain}
                    </h4>
                    <p className="text-[10px] truncate font-mono" style={{ color: 'var(--bp-text-muted)' }}>
                        {url}
                    </p>
                    {element.description && (
                        <p className="text-[9px] line-clamp-1" style={{ color: 'var(--bp-text-muted)' }}>
                            {element.description}
                        </p>
                    )}
                </div>
        </CanvasCardShell>
    );
};
