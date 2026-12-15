import React from 'react';
import { Element, ImageElement } from '../types';
import { getElementBounds } from '../utils/canvasUtils';
import { CardColorMarker } from './CanvasColorNavigator';
import { TileControl } from './TileControl';

interface TileControlOverlayProps {
    zoom: number;
    element: ImageElement;
    elements: Element[];
    handlePropertyChange: (id: string, updates: Partial<Element>) => void;
    onSetElementColor?: (id: string, color: string) => void;
    t: (key: string, ...args: any[]) => any;
}

const BUTTON_SIZE = 28;
const BUTTON_GAP = 6;
const TOP_OFFSET = 36;

/**
 * 单张选中图片的卡片悬浮按键：颜色标签 + 平铺按钮同排、同尺寸、同风格，
 * 固定在卡片右上角上方，整个容器按 1/zoom 缩放，缩放画布时位置与大小恒定。
 */
export const TileControlOverlay: React.FC<TileControlOverlayProps> = ({ zoom, element, elements, handlePropertyChange, onSetElementColor, t }) => {
    const bounds = getElementBounds(element, elements);
    const rowWidth = BUTTON_SIZE * 2 + BUTTON_GAP;
    const x = bounds.x + bounds.width - rowWidth / zoom;
    const y = bounds.y - TOP_OFFSET / zoom;

    return (
        <foreignObject x={x} y={y} width={rowWidth / zoom} height={BUTTON_SIZE / zoom} style={{ overflow: 'visible' }}>
            <div
                data-card-action-bar
                className="flex items-start"
                style={{ transform: `scale(${1 / zoom})`, transformOrigin: 'top left', width: rowWidth, height: BUTTON_SIZE, gap: BUTTON_GAP }}
                onPointerDown={e => e.stopPropagation()}
                onMouseDown={e => e.stopPropagation()}
                onTouchStart={e => e.stopPropagation()}
                onDoubleClick={e => e.stopPropagation()}
                onWheel={e => e.stopPropagation()}
                onKeyDown={e => e.stopPropagation()}
                onKeyUp={e => e.stopPropagation()}
            >
                {onSetElementColor && (
                    <div className="shrink-0" style={{ width: BUTTON_SIZE, height: BUTTON_SIZE }}>
                        <CardColorMarker colorTag={element.colorTag} onChange={color => onSetElementColor(element.id, color)} />
                    </div>
                )}
                <TileControl
                    element={element}
                    handlePropertyChange={handlePropertyChange as any}
                    t={t}
                />
            </div>
        </foreignObject>
    );
};
