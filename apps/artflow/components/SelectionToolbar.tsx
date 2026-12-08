import React from 'react';
import { Element } from '../types';
import { BpIcon } from './BpIcon';

interface SelectionToolbarProps {
    zoom: number;
    selectedElementIds: string[];
    elements: Element[];
    handleCopySelection: () => void;
    handleGroup: () => void;
    handleRasterizeSelection: () => void;
    handleSelectionPropertyChange: (props: Partial<Element>) => void;
    handleAlignSelection: (alignment: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
    handleMasonryLayout: () => void;
    // Updated t signature to match useSettings hook for better type compatibility
    t: (key: string, ...args: any[]) => any;
}

/**
 * Single source of truth for the multi-selection toolbar footprint (screen px).
 * ToolbarOverlay uses it to size the foreignObject hit area, so the toolbar's
 * pointer-blocking box always matches the visible toolbar instead of the whole canvas.
 */
/** 工具条内所有图标按钮的唯一尺寸：28×28，hover 才有底色。 */
const TOOLBAR_BTN = 'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/75 transition-colors hover:bg-white/12 hover:text-white active:bg-white/20';
const TOOLBAR_DIVIDER = 'mx-1 h-4 w-px shrink-0 bg-white/12';

export const getSelectionToolbarScreenSize = (selectedElements: Element[]): { width: number; height: number } => {
    const hasRasterizableElements = selectedElements.some(el => {
        switch (el.type) {
            case 'image':
            case 'video':
            case 'audio':
            case 'group':
            case 'frame':
                return false;
            default:
                return true;
        }
    });

    const hasArrangeableElements = selectedElements.some(el =>
        el.type === 'image' || el.type === 'video' || el.type === 'audio' || el.type === 'shape'
    );

    const hasBorderRadiusElements = selectedElements.some(el => el.type === 'image' || (el.type === 'shape' && el.shapeType === 'rectangle'));

    let width = 323;
    if (hasRasterizableElements) width += 36;
    if (hasBorderRadiusElements) width += 156;
    if (hasArrangeableElements) width += 36;

    return { width, height: 48 };
};

export const SelectionToolbar: React.FC<SelectionToolbarProps> = ({
    zoom,
    selectedElementIds,
    elements,
    handleCopySelection,
    handleGroup,
    handleRasterizeSelection,
    handleSelectionPropertyChange,
    handleAlignSelection,
    handleMasonryLayout,
    t,
}) => {
    const selectedElements = elements.filter(el => selectedElementIds.includes(el.id));
    const hasRasterizableElements = selectedElements.some(el => {
        switch (el.type) {
            case 'image':
            case 'video':
            case 'audio':
            case 'group':
            case 'frame':
                return false;
            default:
                return true;
        }
    });

    const hasArrangeableElements = selectedElements.some(el => 
        el.type === 'image' || el.type === 'video' || el.type === 'audio' || el.type === 'shape'
    );

    const hasBorderRadiusElements = selectedElements.some(el => el.type === 'image' || (el.type === 'shape' && el.shapeType === 'rectangle'));

    const { width: toolbarScreenWidth, height: toolbarScreenHeight } = getSelectionToolbarScreenSize(selectedElements);

    return (
        <div
            style={{ 
                transform: `scale(${1 / zoom})`, 
                transformOrigin: 'top left', 
                width: `${toolbarScreenWidth}px`, 
                height: `${toolbarScreenHeight}px` 
            }}
            onMouseDown={(e) => e.stopPropagation()}
        >
            <div style={{ backgroundColor: 'var(--ui-bg-color)' }} data-bp-ui-surface="" className="h-full px-1.5 flex items-center justify-center gap-0.5 rounded-xl border border-white/10 shadow-[0_10px_30px_rgba(0,0,0,0.45)] text-white">
                <button title={t('contextMenu.copy')} onClick={handleCopySelection} className={TOOLBAR_BTN}>
                    <BpIcon name="ui.copy" size={17} />
                </button>
                <button title={t('contextMenu.group')} onClick={handleGroup} className={TOOLBAR_BTN}>
                    <BpIcon name="element.group" size={17} />
                </button>
                {hasArrangeableElements && (
                    <button title={t('contextMenu.masonryLayout')} onClick={handleMasonryLayout} className={TOOLBAR_BTN}>
                        <BpIcon name="ui.masonry" size={17} />
                    </button>
                )}
                {hasRasterizableElements && (
                    <button title={t('contextMenu.rasterize')} onClick={handleRasterizeSelection} className={TOOLBAR_BTN}>
                        <BpIcon name="ui.rasterize" size={17} />
                    </button>
                )}
                {hasBorderRadiusElements && (
                    <>
                        <span className={TOOLBAR_DIVIDER} />
                        <div title={t('contextMenu.borderRadius')} className="flex items-center gap-1 rounded-md px-1 h-7" style={{ background: 'rgba(255,255,255,0.06)' }}>
                            <BpIcon name="ui.archive" size={14} className="shrink-0 opacity-55" />
                            <input type="range" min="0" max="200" defaultValue="0" onChange={e => handleSelectionPropertyChange({ borderRadius: parseInt(e.target.value, 10) })} className="w-12" style={{ accentColor: 'var(--bp-accent)' }} />
                            <input type="number" min="0" defaultValue="0" onBlur={e => handleSelectionPropertyChange({ borderRadius: parseInt(e.target.value, 10) || 0 })} className="w-7 bg-transparent text-[11px] text-center tabular-nums outline-none focus:bg-black/30 rounded" />
                        </div>
                    </>
                )}
                <span className={TOOLBAR_DIVIDER} />
                <button title={t('contextMenu.alignment.alignLeft')} onClick={() => handleAlignSelection('left')} className={TOOLBAR_BTN}>
                    <BpIcon name="ui.align-left" size={17} />
                </button>
                <button title={t('contextMenu.alignment.alignCenter')} onClick={() => handleAlignSelection('center')} className={TOOLBAR_BTN}>
                    <BpIcon name="ui.align-center" size={17} />
                </button>
                <button title={t('contextMenu.alignment.alignRight')} onClick={() => handleAlignSelection('right')} className={TOOLBAR_BTN}>
                    <BpIcon name="ui.align-right" size={17} />
                </button>
                <button title={t('contextMenu.alignment.alignTop')} onClick={() => handleAlignSelection('top')} className={TOOLBAR_BTN}>
                    <BpIcon name="ui.align-top" size={17} />
                </button>
                <button title={t('contextMenu.alignment.alignMiddle')} onClick={() => handleAlignSelection('middle')} className={TOOLBAR_BTN}>
                    <BpIcon name="ui.align-middle" size={17} />
                </button>
                <button title={t('contextMenu.alignment.alignBottom')} onClick={() => handleAlignSelection('bottom')} className={TOOLBAR_BTN}>
                    <BpIcon name="ui.align-bottom" size={17} />
                </button>
            </div>
        </div>
    );
};