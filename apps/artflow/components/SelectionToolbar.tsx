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
            <div style={{ backgroundColor: 'var(--ui-bg-color)' }} data-bp-ui-surface="" className="h-full p-1 backdrop-blur-xl border border-white/10 rounded-full shadow-2xl flex items-center justify-center gap-1 text-white">
                <button title={t('contextMenu.copy')} onClick={handleCopySelection} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="ui.copy" size={18} />
                </button>
                <button title={t('contextMenu.group')} onClick={handleGroup} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="element.group" size={18} />
                </button>
                {hasArrangeableElements && (
                    <button title={t('contextMenu.masonryLayout')} onClick={handleMasonryLayout} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                        <BpIcon name="ui.masonry" size={18} />
                    </button>
                )}
                {hasRasterizableElements && (
                    <button title={t('contextMenu.rasterize')} onClick={handleRasterizeSelection} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                        <BpIcon name="ui.rasterize" size={18} />
                    </button>
                )}
                {hasBorderRadiusElements && (
                    <>
                        <div className="h-5 w-px bg-white/20"></div>
                        <div title={t('contextMenu.borderRadius')} className="flex items-center gap-1 p-1">
                            <BpIcon name="ui.archive" size={16} className="text-gray-400" />
                            <input type="range" min="0" max="200" defaultValue="0" onChange={e => handleSelectionPropertyChange({ borderRadius: parseInt(e.target.value, 10) })} className="w-12 accent-blue-500" />
                            <input type="number" min="0" defaultValue="0" onBlur={e => handleSelectionPropertyChange({ borderRadius: parseInt(e.target.value, 10) || 0 })} className="w-14 p-0.5 text-xs text-center border border-white/20 rounded bg-black/20 text-white"/>
                        </div>
                    </>
                )}
                <div className="h-5 w-px bg-white/20"></div>
                <button title={t('contextMenu.alignment.alignLeft')} onClick={() => handleAlignSelection('left')} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="ui.align-left" size={18} />
                </button>
                <button title={t('contextMenu.alignment.alignCenter')} onClick={() => handleAlignSelection('center')} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="ui.align-center" size={18} />
                </button>
                <button title={t('contextMenu.alignment.alignRight')} onClick={() => handleAlignSelection('right')} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="ui.align-right" size={18} />
                </button>
                <div className="h-5 w-px bg-white/20"></div>
                <button title={t('contextMenu.alignment.alignTop')} onClick={() => handleAlignSelection('top')} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="ui.align-top" size={18} />
                </button>
                <button title={t('contextMenu.alignment.alignMiddle')} onClick={() => handleAlignSelection('middle')} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="ui.align-middle" size={18} />
                </button>
                <button title={t('contextMenu.alignment.alignBottom')} onClick={() => handleAlignSelection('bottom')} className="p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                    <BpIcon name="ui.align-bottom" size={18} />
                </button>
            </div>
        </div>
    );
};