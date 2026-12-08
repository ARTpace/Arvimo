import React from 'react';
import { Element, PathElement } from '../types';
import { BpIcon } from './BpIcon';

interface ElementToolbarProps {
    zoom: number;
    element: Element;
    handleCopyElement: (element: Element) => void;
    handleFrameAspectRatioChange: (id: string, ratio: string) => void;
    handleUngroup: () => void;
    handleMergeGroup: () => void;
    handleDownloadImage: (element: Element) => void;
    handleStartCrop: (element: Element) => void;
    handlePropertyChange: (id: string, properties: Partial<Element>) => void;
    handleDeleteElement: (id: string) => void;
    // Updated t signature to match useSettings hook for better type compatibility
    t: (key: string, ...args: any[]) => any;
}

export const ElementToolbar: React.FC<ElementToolbarProps> = ({
    zoom,
    element,
    handleCopyElement,
    handleFrameAspectRatioChange,
    handleUngroup,
    handleMergeGroup,
    handleDownloadImage,
    handleStartCrop,
    handlePropertyChange,
    handleDeleteElement,
    t,
}) => {
    const isMedia = ['image', 'video', 'audio'].includes(element.type);
    const mediaIcon = (name: string) => <BpIcon name={name} size={16} strokeWidth={1.7} />;
    if (isMedia) {
        const actionClass = 'w-8 h-8 grid place-items-center rounded-md hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/70 transition-colors';
        return (
            <div data-media-toolbar style={{ transform: `scale(${1 / zoom})`, transformOrigin: 'top left', width: element.type === 'image' ? 192 : 112 }}
                onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()}
                onDoubleClick={e => e.stopPropagation()} onWheel={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onKeyUp={e => e.stopPropagation()}>
                <div className="flex items-center gap-1 p-1 rounded-lg text-white" style={{ background: 'rgba(24,24,27,.9)' }}>
                    <button type="button" title={t('contextMenu.copy')} aria-label={t('contextMenu.copy')} onClick={() => handleCopyElement(element)} className={actionClass}>{mediaIcon('ui.copy')}</button>
                    {element.type === 'image' ? <>
                        <button type="button" title={t('contextMenu.download')} aria-label={t('contextMenu.download')} onClick={() => handleDownloadImage(element)} className={actionClass}>{mediaIcon('ui.download-line')}</button>
                        <button type="button" title={t('contextMenu.crop')} aria-label={t('contextMenu.crop')} onClick={() => handleStartCrop(element)} className={actionClass}>{mediaIcon('ui.crop')}</button>
                        <details className="relative">
                            <summary title={t('contextMenu.borderRadius')} aria-label={t('contextMenu.borderRadius')} className={`${actionClass} cursor-pointer list-none`}>{mediaIcon('ui.border-radius')}</summary>
                            <div className="absolute right-0 top-10 p-2 rounded-lg bg-zinc-900 text-xs flex items-center gap-2">
                                <input aria-label={t('contextMenu.borderRadius')} type="range" min="0" max="200" value={element.borderRadius || 0} onChange={e => handlePropertyChange(element.id, { borderRadius: parseInt(e.target.value, 10) })} className="w-16 accent-white" />
                                <input aria-label={`${t('contextMenu.borderRadius')} px`} type="number" min="0" value={element.borderRadius || 0} onChange={e => handlePropertyChange(element.id, { borderRadius: parseInt(e.target.value, 10) || 0 })} className="w-12 p-1 rounded bg-white/10" />
                            </div>
                        </details>
                    </> : ('href' in element && <a title={t('contextMenu.download')} aria-label={t('contextMenu.download')} href={element.href as string} download={`${element.type}-${element.id}`} className={actionClass}>{mediaIcon('ui.download-line')}</a>)}
                    <button type="button" title={t('contextMenu.delete')} aria-label={t('contextMenu.delete')} onClick={() => handleDeleteElement(element.id)} className={`${actionClass} hover:text-red-300`}>{mediaIcon('ui.trash')}</button>
                </div>
            </div>
        );
    }
    let toolbarScreenWidth = 120; // Default
    if (element.type === 'shape') {
        toolbarScreenWidth = 502 + 37 + (element.shapeType === 'rectangle' ? 156 : 0);
    } else if (element.type === 'text') {
        toolbarScreenWidth = 178 + 37;
    } else if (element.type === 'arrow' || element.type === 'line') {
        toolbarScreenWidth = 251 + 37;
    } else if (element.type === 'image') {
        toolbarScreenWidth = 315 + 156;
    } else if (element.type === 'video') {
        toolbarScreenWidth = 115;
    } else if (element.type === 'group') {
        toolbarScreenWidth = 160;
    } else if (element.type === 'path') {
        toolbarScreenWidth = 331 + 37;
    } else if (element.type === 'frame') {
        toolbarScreenWidth = 270;
    }

    const toolbarScreenHeight = 48;

    return (
        <div
            style={{ transform: `scale(${1 / zoom})`, transformOrigin: 'top left', width: `${toolbarScreenWidth}px`, height: `${toolbarScreenHeight}px` }}
            onMouseDown={(e) => e.stopPropagation()}
        >
            <div style={{ backgroundColor: 'var(--ui-bg-color)' }} data-bp-ui-surface="" className="h-full px-1.5 border border-white/10 rounded-xl shadow-[0_10px_30px_rgba(0,0,0,0.45)] flex items-center justify-center gap-0.5 text-white">
                <button title={t('contextMenu.copy')} onClick={() => handleCopyElement(element)} className={'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/75 transition-colors hover:bg-white/12 hover:text-white'}><BpIcon name="ui.copy" size={18} /></button>
                {element.type === 'frame' && (
                    <>
                        <span className={'mx-1 h-4 w-px shrink-0 bg-white/12'} />
                        {['3:4', '4:3', '1:1', '16:9', '9:16'].map(ratio => {
                            const [w, h] = ratio.split(':').map(Number);
                            const targetRatio = w / h;
                            const isCurrentRatio = Math.abs((element.width / element.height) - targetRatio) < 0.01;
                            return (
                                <button 
                                    key={ratio}
                                    onClick={() => handleFrameAspectRatioChange(element.id, ratio)} 
                                    className={`h-7 px-2 rounded-md transition-colors text-[11px] font-medium ${isCurrentRatio ? 'bg-[var(--bp-accent)] text-white' : 'text-white/75 hover:bg-white/12 hover:text-white'}`}
                                    title={`Set aspect ratio to ${ratio}`}
                                >
                                    {ratio}
                                </button>
                            )
                        })}
                    </>
                )}
                {element.type === 'group' && <button title={t('contextMenu.ungroup')} onClick={handleUngroup} className={'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/75 transition-colors hover:bg-white/12 hover:text-white'}><BpIcon name="ui.ungroup" size={18} /></button>}
                {element.type === 'group' && <button title={t('contextMenu.mergeGroup')} onClick={handleMergeGroup} className={'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/75 transition-colors hover:bg-white/12 hover:text-white'}><BpIcon name="ui.rasterize" size={18} /></button>}
                {element.type === 'image' && <button title={t('contextMenu.download')} onClick={() => handleDownloadImage(element)} className={'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/75 transition-colors hover:bg-white/12 hover:text-white'}><BpIcon name="ui.download" size={18} /></button>}
                {element.type === 'video' && <a title={t('contextMenu.download')} href={element.href} download={`video-${element.id}.mp4`} className={'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/75 transition-colors hover:bg-white/12 hover:text-white'}><BpIcon name="ui.download" size={18} /></a>}
                {element.type === 'image' && <button title={t('contextMenu.crop')} onClick={() => handleStartCrop(element)} className={'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/75 transition-colors hover:bg-white/12 hover:text-white'}><BpIcon name="ui.crop" size={18} /></button>}
                {(element.type === 'image' || (element.type === 'shape' && element.shapeType === 'rectangle')) && (
                    <>
                        <span className={'mx-1 h-4 w-px shrink-0 bg-white/12'} />
                        <div title={t('contextMenu.borderRadius')} className="flex items-center gap-1 p-1">
                            <BpIcon name="ui.archive" size={16} className="text-gray-400" />
                            <input type="range" min="0" max="200" value={element.borderRadius || 0} onChange={e => handlePropertyChange(element.id, { borderRadius: parseInt(e.target.value, 10) })} className="w-12 accent-[var(--bp-accent)]" />
                            <input type="number" min="0" value={element.borderRadius || 0} onChange={e => handlePropertyChange(element.id, { borderRadius: parseInt(e.target.value, 10) || 0})} className="w-14 p-0.5 text-xs text-center border border-white/20 rounded bg-black/20 text-white"/>
                        </div>
                    </>
                )}
                {['path', 'arrow', 'line', 'shape'].includes(element.type) && (
                    <>
                        <span className={'mx-1 h-4 w-px shrink-0 bg-white/12'} />
                        <div title={t('contextMenu.strokeColor')} className={'relative grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-white/12'}>
                            <div className="w-4 h-4 rounded-full border border-white/30" style={{backgroundColor: (element as PathElement).strokeColor}}></div>
                            <input type="color" value={(element as PathElement).strokeColor} onChange={e => handlePropertyChange(element.id, { strokeColor: e.target.value })} className="absolute inset-0 opacity-0 cursor-pointer"/>
                        </div>
                        <div title={t('contextMenu.strokeWidth')} className="flex items-center gap-1 p-1">
                            <BpIcon name="tool.line" size={16} />
                            <input type="range" min="1" max="50" value={(element as PathElement).strokeWidth} onChange={e => handlePropertyChange(element.id, { strokeWidth: parseInt(e.target.value, 10) })} className="w-12 accent-[var(--bp-accent)]" />
                            <input type="number" min="1" value={(element as PathElement).strokeWidth} onChange={e => handlePropertyChange(element.id, { strokeWidth: parseInt(e.target.value, 10) || 1 })} className="w-14 p-0.5 text-xs text-center border border-white/20 rounded bg-black/20 text-white"/>
                        </div>
                    </>
                )}
                {element.type === 'shape' && (
                    <>
                        <span className={'mx-1 h-4 w-px shrink-0 bg-white/12'} />
                        <div title={t('contextMenu.fillColor')} className={'relative grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-white/12'}>
                            <div className="w-4 h-4 rounded-full border border-white/30" style={{backgroundColor: element.fillColor}}></div>
                            <input type="color" value={element.fillColor} onChange={e => handlePropertyChange(element.id, { fillColor: e.target.value })} className="absolute inset-0 opacity-0 cursor-pointer"/>
                        </div>
                        <div title={t('contextMenu.strokeStyle')} className="flex items-center">
                            <button onClick={() => handlePropertyChange(element.id, { strokeDashArray: undefined })} className={`grid h-7 w-6 place-items-center rounded-l-md transition-colors hover:bg-white/12 ${!element.strokeDashArray ? 'bg-[var(--bp-accent)] text-white' : 'bg-white/10 text-white/70'}`}><BpIcon name="ui.dash-solid" size={16} /></button>
                            <button onClick={() => handlePropertyChange(element.id, { strokeDashArray: [10, 10] })} className={`grid h-7 w-6 place-items-center transition-colors hover:bg-white/12 ${element.strokeDashArray?.toString() === '10,10' ? 'bg-[var(--bp-accent)] text-white' : 'bg-white/10 text-white/70'}`}><BpIcon name="ui.dash-long" size={16} /></button>
                            <button onClick={() => handlePropertyChange(element.id, { strokeDashArray: [3, 4] })} className={`grid h-7 w-6 place-items-center rounded-r-md transition-colors hover:bg-white/12 ${element.strokeDashArray?.toString() === '3,4' ? 'bg-[var(--bp-accent)] text-white' : 'bg-white/10 text-white/70'}`}><BpIcon name="ui.dash-short" size={16} /></button>
                        </div>
                    </>
                )}
                 {['path', 'shape', 'image', 'video'].includes(element.type) && (
                    <>
                        <span className={'mx-1 h-4 w-px shrink-0 bg-white/12'} />
                        <div title={t('contextMenu.opacity')} className="flex items-center gap-1 p-1">
                            <BpIcon name="ui.contrast" size={16} className="text-gray-400" />
                            <input type="range" min="0.1" max="1" step="0.05" value={(element as any).opacity || 1} onChange={e => handlePropertyChange(element.id, { opacity: parseFloat(e.target.value) })} className="w-12 accent-[var(--bp-accent)]" />
                        </div>
                    </>
                )}
                {element.type === 'text' && (
                    <>
                        <span className={'mx-1 h-4 w-px shrink-0 bg-white/12'} />
                        <div title={t('contextMenu.fontColor')} className={'relative grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-white/12'}>
                            <div className="w-4 h-4 rounded-full border border-white/30" style={{backgroundColor: element.fontColor}}></div>
                            <input type="color" value={element.fontColor} onChange={e => handlePropertyChange(element.id, { fontColor: e.target.value })} className="absolute inset-0 opacity-0 cursor-pointer"/>
                        </div>
                        <div title={t('contextMenu.fontSize')} className="flex items-center gap-1 p-1">
                             <input type="range" min="8" max="128" value={element.fontSize} onChange={e => handlePropertyChange(element.id, { fontSize: parseInt(e.target.value, 10) })} className="w-12 accent-[var(--bp-accent)]" />
                             <input type="number" min="1" value={element.fontSize} onChange={e => handlePropertyChange(element.id, { fontSize: parseInt(e.target.value, 10) || 1 })} className="w-14 p-0.5 text-xs text-center border border-white/20 rounded bg-black/20 text-white"/>
                        </div>
                    </>
                )}
                <span className={'mx-1 h-4 w-px shrink-0 bg-white/12'} />
                <button title={t('contextMenu.delete')} onClick={() => handleDeleteElement(element.id)} className="p-1.5 rounded-lg hover:bg-red-500/30 transition-colors flex items-center justify-center"><BpIcon name="ui.trash" size={18} /></button>
            </div>
        </div>
    );
};