import React from 'react';
import { ImageElement } from '../types';
import { BpIcon } from './BpIcon';

interface TileControlProps {
    element: ImageElement;
    handlePropertyChange: (id: string, properties: Partial<ImageElement>) => void;
    t: (key: string, ...args: any[]) => any;
}

/**
 * 图片平铺按钮 + 下方滑条面板：按钮尺寸/样式与卡片颜色标签保持一致（28px 圆形），
 * 滑条绝对定位在按钮下方，展开/收起不影响按钮位置。外层由 TileControlOverlay 统一按 1/zoom 缩放，
 * 保证画布缩放时按钮不偏移、不变形。
 */
export const TileControl: React.FC<TileControlProps> = ({ element, handlePropertyChange, t }) => {
    const tileCount = element.tileCount || 0;

    return (
        <div
            data-tile-control
            className="relative shrink-0"
            style={{ width: 28, height: 28 }}
            onPointerDown={e => e.stopPropagation()}
            onMouseDown={e => e.stopPropagation()}
            onTouchStart={e => e.stopPropagation()}
            onDoubleClick={e => e.stopPropagation()}
            onWheel={e => e.stopPropagation()}
            onKeyDown={e => e.stopPropagation()}
            onKeyUp={e => e.stopPropagation()}
        >
            <button
                type="button"
                title={`${t('contextMenu.tile')} (Esc)`}
                aria-label={t('contextMenu.tile')}
                aria-pressed={tileCount > 0}
                onClick={() => handlePropertyChange(element.id, { tileCount: tileCount > 0 ? undefined : 3 })}
                className={`flex h-7 w-7 items-center justify-center rounded-full bg-[var(--ui-bg-color)] hover:bg-[var(--ui-hover)] ${tileCount > 0 ? 'text-[var(--bp-accent)]' : 'text-[var(--ui-text)]'}`}
            >
                <BpIcon name="ui.masonry" size={16} strokeWidth={1.7} />
            </button>
            {tileCount > 0 && (
                <div
                    className="absolute left-1/2 top-8 z-50 flex -translate-x-1/2 flex-col items-center gap-1"
                    title={t('contextMenu.tile')}
                    onPointerDown={e => e.stopPropagation()}
                    onMouseDown={e => e.stopPropagation()}
                >
                    <div className="flex items-center justify-center" style={{ width: 20, height: 96 }}>
                        <input
                            aria-label={t('contextMenu.tile')}
                            type="range"
                            min={1}
                            max={10}
                            step={1}
                            value={tileCount}
                            onChange={e => handlePropertyChange(element.id, { tileCount: parseInt(e.target.value, 10) })}
                            className="bp-slider w-24"
                            style={{ transform: 'rotate(-90deg)' }}
                        />
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--ui-text)]">{tileCount}×</span>
                </div>
            )}
        </div>
    );
};
