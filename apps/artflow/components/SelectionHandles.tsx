import React, { useEffect, useRef, useState } from 'react';
import { Element, Rect, ImageElement } from '../types';
import { getElementBounds, getSelectionBounds } from '../utils/canvasUtils';
import { CardColorMarker } from './CanvasColorNavigator';
import { isCardChromeHidden } from '../utils/canvas-event-boundary';

interface SelectionHandlesProps {
    selectedElementIds: string[];
    elements: Element[];
    zoom: number;
    croppingState: any;
    aiRotationState: any;
    /**
     * 拖动中（拖动会话已有可见位移）：只留选区轮廓，隐藏缩放手柄与旋转手柄。
     * 用户需求：拖动图片时，图片周边的悬浮按键要跟着让位。
     * 手柄本身不可点（拖动期间不走 resize 分支），但会跟着图片一起走、挡住下方内容。
     */
    isDragging?: boolean;
    /** 旋转交互进行中：保持旋转手柄可见，即使鼠标已经拖离选区附近。 */
    isRotating?: boolean;
    /** 多选外框右上角的批量颜色标记；不传则不显示。 */
    onSetElementsColor?: (ids: string[], color: string) => void;
}

/** 手柄在未旋转状态下的方向角（度）：0=水平，45=↘，90=垂直，135=↗。 */
const HANDLE_BASE_ANGLE: Record<string, number> = {
    ml: 0, mr: 0, tl: 45, br: 45, tr: 135, bl: 135, tm: 90, bm: 90,
};

/** 按元素当前旋转角换算手柄光标方向，旋转后光标仍与实际边方向一致。 */
const cursorForHandle = (name: string, rotation: number) => {
    const angle = (((HANDLE_BASE_ANGLE[name] ?? 0) + rotation) % 180 + 180) % 180;
    if (angle < 22.5 || angle >= 157.5) return 'ew-resize';
    if (angle < 67.5) return 'nwse-resize';
    if (angle < 112.5) return 'ns-resize';
    return 'nesw-resize';
};

export const SelectionHandles: React.FC<SelectionHandlesProps> = ({
    selectedElementIds,
    elements,
    zoom,
    croppingState,
    aiRotationState,
    isDragging = false,
    isRotating = false,
    onSetElementsColor,
}) => {
    const [hoveredHandle, setHoveredHandle] = useState<string | null>(null);
    const [nearSelection, setNearSelection] = useState(false);
    const anchorRef = useRef<SVGRectElement | null>(null);

    const hiddenByState = selectedElementIds.length === 0 || Boolean(croppingState) || Boolean(aiRotationState);
    const isMulti = !hiddenByState && selectedElementIds.length > 1;
    const singleElement = !hiddenByState && !isMulti ? elements.find(el => el.id === selectedElementIds[0]) : undefined;
    const singleBounds = singleElement ? getElementBounds(singleElement, elements) : null;
    const singleChromeHidden = singleBounds ? isCardChromeHidden(singleBounds.width, singleBounds.height, zoom) : false;
    const showHandles = Boolean(singleElement && singleBounds && !isDragging && !singleChromeHidden);

    // 旋转手柄平时隐藏：鼠标靠近选区外框（外侧或边缘内侧）才浮现。
    // 监听只读坐标、不拦截任何指针事件，不影响画布原有点击/框选。
    useEffect(() => {
        if (!showHandles) {
            setNearSelection(false);
            return;
        }
        const onPointerMove = (ev: PointerEvent) => {
            const anchor = anchorRef.current;
            if (!anchor) return;
            const rect = anchor.getBoundingClientRect();
            const pad = 28;
            const dx = Math.max(rect.left - ev.clientX, 0, ev.clientX - rect.right);
            const dy = Math.max(rect.top - ev.clientY, 0, ev.clientY - rect.bottom);
            const inside = dx === 0 && dy === 0;
            let near: boolean;
            if (inside) {
                const edgeDist = Math.min(
                    ev.clientX - rect.left,
                    rect.right - ev.clientX,
                    ev.clientY - rect.top,
                    rect.bottom - ev.clientY,
                );
                near = edgeDist <= pad;
            } else {
                near = dx <= pad && dy <= pad;
            }
            setNearSelection(prev => (prev === near ? prev : near));
        };
        const onBlur = () => setNearSelection(false);
        window.addEventListener('pointermove', onPointerMove, { passive: true });
        window.addEventListener('blur', onBlur);
        return () => {
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('blur', onBlur);
        };
    }, [showHandles]);

    if (hiddenByState) return null;

    // 多选显示虚线框；颜色标签只在外框右上角放一个，点击批量改色。
    if (isMulti) {
        const bounds = getSelectionBounds(selectedElementIds, elements);
        const chromeHidden = isCardChromeHidden(bounds.width, bounds.height, zoom);
        // 所有选中元素颜色一致时回显该色，否则显示空标签图标（混合态）。
        const selected = elements.filter(el => selectedElementIds.includes(el.id));
        const commonColor = selected.length > 0 && selected.every(el => (el.colorTag ?? '') === (selected[0].colorTag ?? ''))
            ? (selected[0].colorTag || undefined)
            : undefined;
        const markerSize = 28 / zoom;
        return (
            <g>
                <rect
                    x={bounds.x}
                    y={bounds.y}
                    width={bounds.width}
                    height={bounds.height}
                    fill="none"
                    stroke="rgb(59 130 246)"
                    strokeWidth={1.5 / zoom}
                    strokeDasharray={`${6 / zoom} ${4 / zoom}`}
                    pointerEvents="none"
                />
                {onSetElementsColor && !isDragging && !chromeHidden && (
                    <foreignObject
                        x={bounds.x + bounds.width - markerSize}
                        y={bounds.y - markerSize - 8 / zoom}
                        width={markerSize}
                        height={markerSize}
                        style={{ overflow: 'visible' }}
                    >
                        <div style={{ width: 28, height: 28, transform: `scale(${1 / zoom})`, transformOrigin: 'top left' }}>
                            <CardColorMarker
                                colorTag={commonColor}
                                onChange={color => onSetElementsColor(selectedElementIds, color)}
                            />
                        </div>
                    </foreignObject>
                )}
            </g>
        );
    }

    // 单选显示控制点
    if (!singleElement || !singleBounds) return null;
    const bounds = singleBounds;
    // 卡片屏幕短边过小时只隐藏边框上的控制点，外框保留。
    const chromeHidden = singleChromeHidden;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const rotation = 'rotation' in singleElement && singleElement.rotation ? singleElement.rotation : 0;
    const transform = rotation !== 0 ? `rotate(${rotation} ${center.x} ${center.y})` : '';

    const { x, y, width, height } = bounds;
    const hitSize = 18 / zoom;
    const rotateHitSize = 20 / zoom;
    const handles = [
        { name: 'tl', x: x, y: y, kind: 'corner' },
        { name: 'tm', x: x + width / 2, y: y, kind: 'edge' },
        { name: 'tr', x: x + width, y: y, kind: 'corner' },
        { name: 'ml', x: x, y: y + height / 2, kind: 'edge' },
        { name: 'mr', x: x + width, y: y + height / 2, kind: 'edge' },
        { name: 'bl', x: x, y: y + height, kind: 'corner' },
        { name: 'bm', x: x + width / 2, y: y + height, kind: 'edge' },
        { name: 'br', x: x + width, y: y + height, kind: 'corner' },
    ] as const;

    const rotationHandleY = y - 22 / zoom;
    const rotationHandleX = x + width / 2;
    const showRotate = !isDragging && !chromeHidden && (nearSelection || isRotating);
    const rotateActive = hoveredHandle === 'rotate' || isRotating;

    return (
        <g transform={transform}>
            <rect
                x={x}
                y={y}
                width={width}
                height={height}
                fill="none"
                stroke="rgb(59 130 246)"
                strokeWidth={1.5 / zoom}
                pointerEvents="none"
            />
            {/* 只读锚点：给旋转手柄的靠近检测提供屏幕包围盒，不接收任何事件 */}
            <rect ref={anchorRef} x={x} y={y} width={width} height={height} fill="none" pointerEvents="none" />
            {/* 拖动中只留轮廓：手柄既挡视线又点不动（拖动期间不走 resize 分支），
                它们还会跟着图片一起位移，松手后按新位置重新出现。 */}
            {showHandles && (
                <>
                    {handles.map(h => {
                        const active = hoveredHandle === h.name;
                        const corner = h.kind === 'corner';
                        const edgeAlongX = h.name === 'tm' || h.name === 'bm';
                        return (
                            <g key={h.name}>
                                {/* 透明热区放大到 18px 屏幕像素，视觉尺寸不变，好点很多 */}
                                <rect
                                    data-handle={h.name}
                                    x={h.x - hitSize / 2}
                                    y={h.y - hitSize / 2}
                                    width={hitSize}
                                    height={hitSize}
                                    fill="transparent"
                                    pointerEvents="all"
                                    style={{ cursor: cursorForHandle(h.name, rotation) }}
                                    onPointerEnter={() => setHoveredHandle(h.name)}
                                    onPointerLeave={() => setHoveredHandle(prev => (prev === h.name ? null : prev))}
                                />
                                {corner ? (
                                    <circle
                                        cx={h.x}
                                        cy={h.y}
                                        r={(active ? 5.5 : 4.5) / zoom}
                                        fill={active ? '#3b82f6' : '#ffffff'}
                                        stroke="#3b82f6"
                                        strokeWidth={1.5 / zoom}
                                        pointerEvents="none"
                                    />
                                ) : (
                                    <rect
                                        x={h.x - (edgeAlongX ? 7 : 2) / zoom}
                                        y={h.y - (edgeAlongX ? 2 : 7) / zoom}
                                        width={(edgeAlongX ? 14 : 4) / zoom}
                                        height={(edgeAlongX ? 4 : 14) / zoom}
                                        rx={2 / zoom}
                                        fill={active ? '#3b82f6' : '#ffffff'}
                                        stroke="#3b82f6"
                                        strokeWidth={1.5 / zoom}
                                        pointerEvents="none"
                                    />
                                )}
                            </g>
                        );
                    })}
                    {/* 旋转手柄：平时隐藏，鼠标靠近外框边缘或旋转中才出现 */}
                    {showRotate && (
                        <g>
                            <line
                                x1={rotationHandleX}
                                y1={y}
                                x2={rotationHandleX}
                                y2={rotationHandleY}
                                stroke="#3b82f6"
                                strokeWidth={1 / zoom}
                                opacity={0.75}
                                pointerEvents="none"
                            />
                            <circle
                                cx={rotationHandleX}
                                cy={rotationHandleY}
                                r={(rotateActive ? 6 : 5) / zoom}
                                fill={rotateActive ? '#3b82f6' : '#ffffff'}
                                stroke="#3b82f6"
                                strokeWidth={1.5 / zoom}
                                pointerEvents="none"
                            />
                            <circle
                                data-handle="rotate"
                                cx={rotationHandleX}
                                cy={rotationHandleY}
                                r={rotateHitSize / 2}
                                fill="transparent"
                                pointerEvents="all"
                                style={{ cursor: isRotating ? 'grabbing' : 'grab' }}
                                onPointerEnter={() => setHoveredHandle('rotate')}
                                onPointerLeave={() => setHoveredHandle(prev => (prev === 'rotate' ? null : prev))}
                            />
                        </g>
                    )}
                </>
            )}
        </g>
    );
};
