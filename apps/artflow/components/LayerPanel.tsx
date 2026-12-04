import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import type { Element, FrameElement } from '../types';
import { flattenLayerElements, getVirtualRowWindow } from '../utils/layerPanelModel';
import { BpIcon } from './BpIcon';

const PANEL_ROW_HEIGHT = 34;
const PANEL_ROW_OVERSCAN = 8;
const PANEL_FALLBACK_VIEWPORT_HEIGHT = 480;

interface SidePanelProps {
    isOpen: boolean;
    onClose: () => void;
    activeTab: 'layers' | 'frames';
    setActiveTab: (tab: 'layers' | 'frames') => void;
    elements: Element[];
    selectedElementIds: string[];
    onSelectElement: (id: string | null) => void;
    onToggleVisibility: (id: string) => void;
    onToggleLock: (id: string) => void;
    onRenameElement: (id: string, name: string) => void;
    onReorder: (draggedId: string, targetId: string, position: 'before' | 'after') => void;
    frames: FrameElement[];
    onSelectFrame: (id: string) => void;
    onDeleteFrame: (id: string) => void;
    // Updated t signature to match useSettings hook for better type compatibility
    t: (key: string, ...args: any[]) => any;
}


/** 图层素材类型图标统一走 BpIcon：皮肤/插件可覆盖，不再内联 SVG。
 *  图标本体在 plugin-runtime/icon-registry.ts 的 BUILTIN_ICONS（element.* / tool.*）。 */
const getElementIcon = (element: Element): React.ReactNode => {
    let name: string;
    switch (element.type) {
        case 'image': name = 'element.image'; break;
        case 'video': name = 'element.video'; break;
        case 'audio': name = 'element.audio'; break;
        case 'markdown': name = 'element.markdown'; break;
        case 'code': name = 'element.code'; break;
        case 'bookmark': name = 'element.bookmark'; break;
        case 'font': name = 'element.font'; break;
        case 'model3d': name = 'element.model3d'; break;
        case 'file': name = 'element.file'; break;
        case 'text': name = 'tool.text'; break;
        case 'shape':
            switch (element.shapeType) {
                case 'rectangle': name = 'tool.rectangle'; break;
                case 'circle': name = 'tool.circle'; break;
                case 'triangle': name = 'tool.triangle'; break;
                default: name = 'tool.shapes';
            }
            break;
        case 'group': name = 'element.group'; break;
        case 'frame': name = 'element.frame'; break;
        case 'path': name = 'element.path'; break;
        case 'arrow': name = 'tool.arrow'; break;
        case 'line': name = 'tool.line'; break;
        default: name = 'tool.shapes';
    }
    return <BpIcon name={name} size={16} />;
};

const LayerItem: React.FC<{
    element: Element;
    level: number;
    isSelected: boolean;
    onSelect: () => void;
    onToggleVisibility: () => void;
    onToggleLock: () => void;
    onRename: (name: string) => void;
    onDragStart: (e: React.DragEvent<HTMLDivElement>) => void;
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
    onDrop: (e: React.DragEvent<HTMLDivElement>) => void;
    onDragLeave: (e: React.DragEvent<HTMLDivElement>) => void;
}> = ({ element, level, isSelected, onSelect, onToggleVisibility, onToggleLock, onRename, ...dragProps }) => {
    const [isEditing, setIsEditing] = useState(false);
    const [name, setName] = useState(element.name || element.type);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        setName(element.name || element.type);
    }, [element.name, element.type]);

    useEffect(() => {
        if (isEditing && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [isEditing]);
    
    const handleBlur = () => {
        setIsEditing(false);
        if (name.trim() === '') {
            setName(element.name || element.type);
        } else {
            onRename(name);
        }
    };
    
    return (
        <div
            draggable
            {...dragProps}
            onClick={onSelect}
            onDoubleClick={() => setIsEditing(true)}
            className={`flex h-full items-center space-x-2 p-1.5 rounded-md cursor-pointer text-sm transition-colors group ${
                isSelected ? '' : 'hover:bg-[var(--ui-hover)]'
            } ${element.isVisible === false ? 'opacity-50' : ''}`}
            style={{ paddingLeft: `${10 + level * 20}px`, ...(isSelected ? { backgroundColor: 'var(--bp-accent-soft)', boxShadow: 'inset 2px 0 0 var(--bp-accent)' } : {}) }}
        >
            <span className="flex-shrink-0 w-4 h-4 flex items-center justify-center text-gray-400">{getElementIcon(element)}</span>
            {isEditing ? (
                <input
                    ref={inputRef}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onBlur={handleBlur}
                    onKeyDown={(e) => e.key === 'Enter' && handleBlur()}
                    className="flex-grow bg-transparent border-b border-[var(--bp-accent)] outline-none text-[var(--ui-text)]"
                    onClick={e => e.stopPropagation()}
                />
            ) : (
                <span className="flex-grow truncate">{name}</span>
            )}
            <div className="flex-shrink-0 flex items-center opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                    onClick={(e) => { e.stopPropagation(); onToggleLock(); }}
                    className={`p-1 rounded-full hover:bg-white/20 ${element.isLocked ? 'text-[var(--ui-text)]' : 'text-[var(--bp-text-muted)]'}`}
                    title={element.isLocked ? "Unlock" : "Lock"}
                >
                    {element.isLocked
                        ? <BpIcon name="ui.lock" size={16} />
                        : <BpIcon name="ui.lock-open" size={16} />
                    }
                </button>
                <button
                    onClick={(e) => { e.stopPropagation(); onToggleVisibility(); }}
                    className="p-1 rounded-full hover:bg-white/20 text-gray-400"
                    title={element.isVisible === false ? "Show" : "Hide"}
                >
                    {element.isVisible === false
                        ? <BpIcon name="ui.eye-off" size={16} />
                        : <BpIcon name="ui.eye" size={16} />
                    }
                </button>
            </div>
        </div>
    );
};

export const LayerPanel: React.FC<SidePanelProps> = ({ 
    isOpen, onClose, activeTab, setActiveTab,
    elements, selectedElementIds, onSelectElement, onToggleVisibility, onToggleLock, onRenameElement, onReorder,
    frames, onSelectFrame, onDeleteFrame, t
}) => {
    const [, setDragOverId] = useState<string | null>(null);
    const listViewportRef = useRef<HTMLDivElement>(null);
    const [viewportHeight, setViewportHeight] = useState(PANEL_FALLBACK_VIEWPORT_HEIGHT);
    const [layerScrollTop, setLayerScrollTop] = useState(0);
    const [frameScrollTop, setFrameScrollTop] = useState(0);

    const flattenedLayers = useMemo(() => flattenLayerElements(elements), [elements]);
    const layerWindow = useMemo(() => getVirtualRowWindow(
        flattenedLayers.length,
        layerScrollTop,
        viewportHeight,
        PANEL_ROW_HEIGHT,
        PANEL_ROW_OVERSCAN,
    ), [flattenedLayers.length, layerScrollTop, viewportHeight]);
    const frameWindow = useMemo(() => getVirtualRowWindow(
        frames.length,
        frameScrollTop,
        viewportHeight,
        PANEL_ROW_HEIGHT,
        PANEL_ROW_OVERSCAN,
    ), [frames.length, frameScrollTop, viewportHeight]);
    const visibleLayerRows = flattenedLayers.slice(layerWindow.start, layerWindow.end);
    const visibleFrames = frames.slice(frameWindow.start, frameWindow.end);

    useLayoutEffect(() => {
        if (!isOpen) return;
        const viewport = listViewportRef.current;
        if (!viewport) return;
        const measure = () => {
            const next = viewport.clientHeight || PANEL_FALLBACK_VIEWPORT_HEIGHT;
            setViewportHeight(previous => previous === next ? previous : next);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(viewport);
        return () => observer.disconnect();
    }, [activeTab, isOpen]);

    const handleDragStart = (e: React.DragEvent<HTMLDivElement>, id: string) => {
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        const target = e.currentTarget;
        const id = target.getAttribute('data-id');
        setDragOverId(id);
        target.style.background = 'rgba(255,255,255,0.2)';
    };
    
    const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
        e.currentTarget.style.background = '';
        setDragOverId(null);
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>, targetId: string) => {
        e.preventDefault();
        e.currentTarget.style.background = '';
        setDragOverId(null);
        const draggedId = e.dataTransfer.getData('text/plain');

        const rect = e.currentTarget.getBoundingClientRect();
        const position = e.clientY - rect.top > rect.height / 2 ? 'after' : 'before';

        if (draggedId && targetId && draggedId !== targetId) {
            onReorder(draggedId, targetId, position);
        }
    };


    if (!isOpen) return null;

    return (
        <div 
            data-bp-layer-panel=""
            data-bp-ui-floating-shell="" className="absolute right-4 top-16 z-20 flex h-[min(40rem,calc(100vh-8rem))] w-64 flex-col overflow-hidden rounded-[18px] border border-[var(--ui-border)] text-[var(--ui-text)]"
            style={{ backgroundColor: 'var(--ui-bg-color)' }}
        >
            <div className="flex-shrink-0 flex justify-between items-center p-3 border-b border-[var(--ui-border)]">
                <div className="flex items-center gap-1 rounded-lg border border-[var(--ui-border)] p-1">
                    <button 
                        onClick={() => setActiveTab('layers')}
                        className={`px-3 py-1 text-sm rounded ${activeTab === 'layers' ? 'bg-[var(--bp-accent-soft)] text-[var(--ui-text)]' : 'hover:bg-[var(--ui-hover)]'}`}
                    >
                        {t('sidePanel.layers')}
                    </button>
                    <button 
                        onClick={() => setActiveTab('frames')}
                        className={`px-3 py-1 text-sm rounded ${activeTab === 'frames' ? 'bg-[var(--bp-accent-soft)] text-[var(--ui-text)]' : 'hover:bg-[var(--ui-hover)]'}`}
                    >
                        {t('sidePanel.frames')}
                    </button>
                </div>
                <button onClick={onClose} className="rounded-lg p-1 text-[var(--bp-text-muted)] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)]">
                    <BpIcon name="ui.close" size={18} strokeWidth={2.5} />
                </button>
            </div>
            {activeTab === 'layers' ? (
                <div
                    ref={listViewportRef}
                    className="min-h-0 flex-grow overflow-y-auto p-2"
                    onScroll={event => setLayerScrollTop(event.currentTarget.scrollTop)}
                >
                    <div className="relative" style={{ height: layerWindow.totalHeight }}>
                        {visibleLayerRows.map((row, visibleIndex) => {
                            const rowIndex = layerWindow.start + visibleIndex;
                            const { element, level } = row;
                            return (
                                <div
                                    key={element.id}
                                    data-id={element.id}
                                    onDragOver={handleDragOver}
                                    onDragLeave={handleDragLeave}
                                    onDrop={(event) => handleDrop(event, element.id)}
                                    className="absolute left-0 right-0"
                                    style={{ top: rowIndex * PANEL_ROW_HEIGHT, height: PANEL_ROW_HEIGHT }}
                                >
                                    <LayerItem
                                        element={element}
                                        level={level}
                                        isSelected={selectedElementIds.includes(element.id)}
                                        onSelect={() => onSelectElement(element.id)}
                                        onToggleLock={() => onToggleLock(element.id)}
                                        onToggleVisibility={() => onToggleVisibility(element.id)}
                                        onRename={name => onRenameElement(element.id, name)}
                                        onDragStart={event => handleDragStart(event, element.id)}
                                        onDragOver={handleDragOver}
                                        onDragLeave={handleDragLeave}
                                        onDrop={(event) => handleDrop(event, element.id)}
                                    />
                                </div>
                            );
                        })}
                    </div>
                </div>
            ) : (
                <div
                    ref={listViewportRef}
                    className="min-h-0 flex-grow overflow-y-auto p-2"
                    onScroll={event => setFrameScrollTop(event.currentTarget.scrollTop)}
                >
                    {frames.length > 0 ? (
                        <div className="relative" style={{ height: frameWindow.totalHeight }}>
                            {visibleFrames.map((frame, visibleIndex) => {
                                const rowIndex = frameWindow.start + visibleIndex;
                                return (
                                    <div 
                                        key={frame.id}
                                        draggable
                                        onDragStart={(event) => handleDragStart(event, frame.id)}
                                        onDragOver={handleDragOver}
                                        onDrop={(event) => handleDrop(event, frame.id)}
                                        onDragLeave={handleDragLeave}
                                        data-id={frame.id}
                                        className="group absolute left-0 right-0 flex items-center justify-between rounded-md p-2 hover:bg-white/10"
                                        style={{ top: rowIndex * PANEL_ROW_HEIGHT, height: PANEL_ROW_HEIGHT }}
                                    >
                                        <button
                                            onClick={() => onSelectFrame(frame.id)}
                                            className="flex flex-grow items-center gap-2 truncate text-left text-sm text-[var(--ui-text)] transition-colors"
                                        >
                                            <BpIcon name="ui.archive" size={16} className="flex-shrink-0" />
                                            <span className="truncate">{frame.name}</span>
                                        </button>
                                        <button
                                            onClick={(event) => { event.stopPropagation(); onDeleteFrame(frame.id); }}
                                            title={t('sidePanel.deleteFrame')}
                                            className="ml-2 flex-shrink-0 rounded-full p-1 text-red-300 opacity-0 transition-opacity hover:bg-red-500/50 group-hover:opacity-100"
                                        >
                                            <BpIcon name="ui.trash" size={14} />
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <p className="px-2 py-4 text-center text-xs text-gray-500">{t('sidePanel.noFrames')}</p>
                    )}
                </div>
            )}
        </div>
    );
};