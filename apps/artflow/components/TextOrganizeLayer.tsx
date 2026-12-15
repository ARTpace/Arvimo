// 文字驱动的画布整理：用「拉个框/拉条线 + 输个词」代替一张张拖开、手动归类。
//
// 两种入口共享同一套数学（utils/text-organize.ts）：
//   框选 + 关键词 → layoutIntoFrame       命中项按分数排进矩形网格
//   连线 + 两端词 → layoutAlongAxis      左端词在这头、右端词在那头，中间连成渐变
// 打分来源这里是 keywordScore（name / tags 文本匹配）；将来接语义检索只需要换 score 的来源，
// 排布、归一化、防重叠都不用改。
//
// 为什么独立成层而不是新增一个 Tool：Tool 的指针手势全在 MainCanvas 里，加工具要动那条主手势链；
// 这一层自己吃指针、松手就还回去，画布既有交互一点不动。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Element, FrameElement } from '../types';
import { generateId } from '../utils/canvasUtils';
import { keywordScore, layoutAlongAxis, layoutIntoFrame, fitRectToLayout, evictOutOfFrame, type OrganizeItem } from '../utils/text-organize';
import type { RemoteAsset } from '../utils/remote-asset-search';
import { remoteRelevance, getLastOnlineCursor } from '../utils/remote-asset-search';

/** 远程素材归位时交给 App 的落位清单：坐标/尺寸由布局算法算好，App 只负责建元素。 */
export interface PlacedRemoteAsset {
    asset: RemoteAsset;
    x: number;
    y: number;
    width: number;
    height: number;
}

interface TextOrganizeLayerProps {
    elements: Element[];
    setElements: (updater: (prev: Element[]) => Element[], committed?: boolean) => void;
    /** App 里的屏幕→世界坐标换算（相机读数走 live 值，手势中也不飘）。 */
    getCanvasPoint: (clientX: number, clientY: number) => { x: number; y: number };
    language?: string;
    /** 远程素材检索（本地库 + 在线平台）；不传则退回纯画布内匹配。 */
    searchRemoteAssets?: (q: string, signal?: AbortSignal) => Promise<RemoteAsset[]>;
    /** 把检索到的远程素材按布局算好的坐标放进画布。 */
    placeRemoteRefs?: (placed: PlacedRemoteAsset[]) => void;
}

type Mode = 'idle' | 'box' | 'axis';

interface Point { x: number; y: number }
interface Rect { x: number; y: number; width: number; height: number }
interface ScreenRect { x: number; y: number; width: number; height: number }
interface ScreenLine { a: Point; b: Point }
interface BoxPending { rect: Rect; screen: ScreenRect }
interface AxisPending { a: Point; b: Point; screen: ScreenLine }

const MIN_BOX = 24;
const MIN_LINE = 60;
const TAG_LIMIT = 8;
/** 右侧工具条 ↔ 本层的模式开关总线：工具条发 'box'/'axis'/'idle'，本层回发 'idle' 同步高亮。 */
const ORGANIZE_EVENT = 'artflow:organize-mode';

const sizeOf = (el: Element) => {
    const raw = el as unknown as { width?: number; height?: number };
    return { width: Math.max(1, Number(raw.width) || 1), height: Math.max(1, Number(raw.height) || 1) };
};

const unionTags = (existing: string[] | undefined, word: string) =>
    Array.from(new Set([...(existing || []), word])).slice(0, TAG_LIMIT);

export const TextOrganizeLayer: React.FC<TextOrganizeLayerProps> = ({ elements, setElements, getCanvasPoint, language = 'zho', searchRemoteAssets, placeRemoteRefs }) => {
    const zh = language === 'zho';
    const [mode, setMode] = useState<Mode>('idle');
    const [box, setBox] = useState<ScreenRect | null>(null);
    const [line, setLine] = useState<ScreenLine | null>(null);
    const [boxPending, setBoxPending] = useState<BoxPending | null>(null);
    const [axisPending, setAxisPending] = useState<AxisPending | null>(null);
    const [keyword, setKeyword] = useState('');
    const [leftWord, setLeftWord] = useState('');
    const [rightWord, setRightWord] = useState('');
    const [hint, setHint] = useState('');
    const [remoteCandidates, setRemoteCandidates] = useState<RemoteAsset[]>([]);
    const [remoteBusy, setRemoteBusy] = useState(false);
    const startRef = useRef<Point | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const rightRef = useRef<HTMLInputElement>(null);
    const remoteAbortRef = useRef<AbortController | null>(null);

    const reset = useCallback(() => {
        setMode('idle');
        setBox(null);
        setLine(null);
        setBoxPending(null);
        setAxisPending(null);
        setKeyword('');
        setLeftWord('');
        setRightWord('');
        setRemoteCandidates([]);
        setRemoteBusy(false);
        remoteAbortRef.current?.abort();
        startRef.current = null;
        window.dispatchEvent(new CustomEvent(ORGANIZE_EVENT, { detail: 'idle' }));
    }, []);

    // 右侧工具条通过总线切换框选词 / 连线轴模式；Esc 或提交后本层 reset 也会把高亮同步回去。
    useEffect(() => {
        const onBus = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (detail === 'box' || detail === 'axis') {
                reset();
                setMode(detail);
            } else {
                reset();
            }
        };
        window.addEventListener(ORGANIZE_EVENT, onBus);
        return () => window.removeEventListener(ORGANIZE_EVENT, onBus);
    }, [reset]);

    // Esc 退出绘制/待输入态。输入框打开时由输入框自己的 onKeyDown 处理并 stopPropagation，
    // 不会走到这里；这里兜底「还在拉框/拉线、输入框未开」的阶段，避免全屏遮罩吞掉画布操作。
    useEffect(() => {
        if (mode === 'idle' && !boxPending && !axisPending) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                reset();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [mode, boxPending, axisPending, reset]);

    // 输入词防抖后检索远程素材（本地库 + 在线平台）；换词即中止上一轮，避免旧结果覆盖新结果。
    useEffect(() => {
        const word = keyword.trim();
        if (!searchRemoteAssets || !word) {
            setRemoteCandidates([]);
            setRemoteBusy(false);
            return;
        }
        setRemoteBusy(true);
        const controller = new AbortController();
        remoteAbortRef.current?.abort();
        remoteAbortRef.current = controller;
        const timer = window.setTimeout(() => {
            searchRemoteAssets(word, controller.signal)
                .then(list => {
                    if (controller.signal.aborted) return;
                    setRemoteCandidates(list);
                })
                .catch(() => {
                    if (!controller.signal.aborted) setRemoteCandidates([]);
                })
                .finally(() => {
                    if (!controller.signal.aborted) setRemoteBusy(false);
                });
        }, 300);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [keyword, searchRemoteAssets]);

    useEffect(() => {
        if (mode === 'idle') return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            // 输入框自己会处理 Esc（只退回到框/线，不退出模式），这里只管整层退出。
            if ((event.target as HTMLElement | null)?.tagName === 'INPUT') return;
            event.stopPropagation();
            reset();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [mode, reset]);

    useEffect(() => {
        if (boxPending) inputRef.current?.focus();
        if (axisPending) inputRef.current?.focus();
    }, [boxPending, axisPending]);

    // 结果提示自动消失：整理完的反馈留在画面中间会一直挡着画布。
    useEffect(() => {
        if (!hint || mode !== 'idle') return;
        const timer = window.setTimeout(() => setHint(''), 6000);
        return () => window.clearTimeout(timer);
    }, [hint, mode]);

    /** 画布上可整理的图形（画框本身不参与，否则框会被自己吸进去）。 */
    const candidates = useMemo<OrganizeItem[]>(
        () => elements
            .filter(el => el.type !== 'frame')
            .map(el => {
                const { width, height } = sizeOf(el);
                return { id: el.id, name: el.name || '', tags: el.tags, x: el.x, y: el.y, width, height };
            }),
        [elements],
    );

    // 输入时实时给命中数：别让用户输完才发现这个词一张都没命中。
    const canvasHits = useMemo(() => {
        const word = keyword.trim();
        if (!word) return 0;
        return candidates.reduce((n, item) => (keywordScore(item, word) > 0 ? n + 1 : n), 0);
    }, [candidates, keyword]);

    // 远程素材用同一套相关度判定（名称/标签命中，中文关键词也接受平台英文别名）。
    const remoteHits = useMemo(() => {
        const word = keyword.trim();
        if (!word || remoteCandidates.length === 0) return 0;
        return remoteCandidates.reduce((n, item) => (remoteRelevance(item, word) > 0 ? n + 1 : n), 0);
    }, [remoteCandidates, keyword]);

    const boxHits = canvasHits + remoteHits;

    const axisHits = useMemo(() => {
        const left = leftWord.trim();
        const right = rightWord.trim();
        if (!left || !right) return 0;
        return candidates.reduce((n, item) => (keywordScore(item, left) !== keywordScore(item, right) ? n + 1 : n), 0);
    }, [candidates, leftWord, rightWord]);

    const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || boxPending || axisPending) return;
        event.preventDefault();
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
        startRef.current = { x: event.clientX, y: event.clientY };
        if (mode === 'box') setBox({ x: event.clientX, y: event.clientY, width: 0, height: 0 });
        if (mode === 'axis') setLine({ a: { x: event.clientX, y: event.clientY }, b: { x: event.clientX, y: event.clientY } });
    };

    const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const start = startRef.current;
        if (!start) return;
        if (mode === 'box') {
            setBox({
                x: Math.min(start.x, event.clientX),
                y: Math.min(start.y, event.clientY),
                width: Math.abs(event.clientX - start.x),
                height: Math.abs(event.clientY - start.y),
            });
        } else if (mode === 'axis') {
            setLine({ a: start, b: { x: event.clientX, y: event.clientY } });
        }
    };

    const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
        const start = startRef.current;
        startRef.current = null;
        if (!start) return;
        setHint('');
        if (mode === 'box') {
            const screen: ScreenRect = {
                x: Math.min(start.x, event.clientX),
                y: Math.min(start.y, event.clientY),
                width: Math.abs(event.clientX - start.x),
                height: Math.abs(event.clientY - start.y),
            };
            setBox(null);
            if (screen.width < MIN_BOX || screen.height < MIN_BOX) {
                setHint(zh ? '框太小了，拉大一些再输词' : 'Drag a bigger box first');
                return;
            }
            const a = getCanvasPoint(screen.x, screen.y);
            const b = getCanvasPoint(screen.x + screen.width, screen.y + screen.height);
            setBoxPending({
                screen,
                rect: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) },
            });
            return;
        }
        const screen: ScreenLine = { a: start, b: { x: event.clientX, y: event.clientY } };
        setLine(null);
        if (Math.hypot(screen.b.x - screen.a.x, screen.b.y - screen.a.y) < MIN_LINE) {
            setHint(zh ? '线太短了，拉长一些再打标签' : 'Drag a longer line first');
            return;
        }
        setAxisPending({ a: getCanvasPoint(screen.a.x, screen.a.y), b: getCanvasPoint(screen.b.x, screen.b.y), screen });
    };

    const applyBox = () => {
        const word = keyword.trim();
        if (!boxPending || !word) return;
        const frameRect = boxPending.rect;

        // 画布内命中 + 远程素材命中，共用同一套 keywordScore，布局算法不区分来源。
        const canvasScored = candidates
            .map(item => ({ item, score: keywordScore(item, word) }))
            .filter(entry => entry.score > 0);
        const remoteScored = remoteCandidates
            .map(asset => ({ asset, score: remoteRelevance(asset, word) }))
            .filter(entry => entry.score > 0)
            // 一次最多排 24 张远程卡片：把几十张全塞进一个小框，格子会被压到十几像素，
            // 而且「＋」再也拿不到新东西（同一页结果已经在框里了）。剩下的留给「＋」按页追加。
            .sort((a, b) => b.score - a.score)
            .slice(0, 24);
        if (!canvasScored.length && !remoteScored.length) {
            setHint(zh ? `没有图匹配「${word}」，换个词试试` : `Nothing matches "${word}"`);
            return;
        }

        // 合并成布局算法能吃的统一项：画布项用真实几何，远程项用声明尺寸兜底（缺省按 512 方图）。
        const merged: OrganizeItem[] = [
            ...canvasScored.map(({ item }) => item),
            ...remoteScored.map(({ asset }) => ({
                id: asset.id,
                name: asset.name,
                tags: asset.tags,
                x: 0,
                y: 0,
                width: asset.pixelWidth || 512,
                height: asset.pixelHeight || 512,
            })),
        ];
        const scoreOf = new Map<string, number>([
            ...canvasScored.map(e => [e.item.id, e.score] as const),
            ...remoteScored.map(e => [e.asset.id, e.score] as const),
        ]);
        const layout = layoutIntoFrame(merged, frameRect, { strength: item => scoreOf.get(item.id) ?? 0 });

        // 外框贴合实际网格包围盒（见 fitRectToLayout 注释）：避免框和图片比例脱节。
        const fittedFrame = fitRectToLayout(layout);
        // 框里但没命中的卡片：挪到框下方，别让「dog」的框里留下一堆无关图。
        const evicted = evictOutOfFrame(candidates, frameRect, fittedFrame);

        setElements(prev => {
            const moved = prev.map(el => {
                const position = layout.positions.get(el.id);
                if (!position) {
                    const out = evicted.get(el.id);
                    if (!out) return el;
                    return { ...el, x: out.x, y: out.y } as unknown as Element;
                }
                const targetSize = layout.sizes.get(el.id);
                const next: Record<string, unknown> = { ...el, x: position.x, y: position.y, tags: unionTags(el.tags, word) };
                // 尺寸由紧凑网格按每张图的宽高比分别给出，不再统一乘一个缩放比。
                if (targetSize) {
                    next.width = Math.max(8, targetSize.width);
                    next.height = Math.max(8, targetSize.height);
                }
                return next as unknown as Element;
            });
            const frame: FrameElement = {
                id: generateId(),
                type: 'frame',
                name: word,
                x: fittedFrame.x,
                y: fittedFrame.y,
                width: fittedFrame.width,
                height: fittedFrame.height,
                // 记住关键词：框右上角的「＋」按钮据此继续往框里追加素材。
                organizeKeyword: word,
                // 记住这一页的游标/偏移，「＋」才能接着往后翻页，而不是把同一页再查一遍。
                ...(getLastOnlineCursor() ? { organizeCursor: getLastOnlineCursor() as string } : {}),
                organizeOffset: remoteScored.length,
            };
            // 画框插到数组最前（= 最底层）：它带 pointerEvents="all"，压在图上面会抢走点击，
            // 半透明底色也会给排好的图蒙一层灰。
            return [frame, ...moved];
        }, true);

        // 远程素材：布局坐标与尺寸已算好，交给 App 建元素（去重由 App 负责）。
        if (remoteScored.length && placeRemoteRefs) {
            const placed: PlacedRemoteAsset[] = [];
            for (const { asset } of remoteScored) {
                const position = layout.positions.get(asset.id);
                const targetSize = layout.sizes.get(asset.id);
                if (!position || !targetSize) continue;
                placed.push({
                    asset,
                    x: position.x,
                    y: position.y,
                    width: Math.max(24, targetSize.width),
                    height: Math.max(24, targetSize.height),
                });
            }
            if (placed.length) placeRemoteRefs(placed);
        }

        setHint(zh
            ? `已把 ${layout.count} 张排进「${word}」${layout.overflow ? '（框偏小，图已缩到最小格）' : ''}`
            : `Arranged ${layout.count} into "${word}"`);
        reset();
    };

    const applyAxis = () => {
        const left = leftWord.trim();
        const right = rightWord.trim();
        if (!axisPending || !left || !right) return;
        const scored = candidates
            .map(item => ({ item, score: keywordScore(item, left) - keywordScore(item, right) }))
            .filter(entry => Math.abs(entry.score) > 1e-9);
        if (!scored.length) {
            setHint(zh ? `没有图能落在这条线上，换个词试试` : 'Nothing lands on this axis');
            return;
        }
        const scoreOf = new Map<string, number>(scored.map(entry => [entry.item.id, entry.score] as const));
        const layout = layoutAlongAxis(scored.map(entry => entry.item), {
            a: axisPending.a,
            b: axisPending.b,
            strength: item => scoreOf.get(item.id) ?? 0,
            stack: 'both',
        });

        setElements(prev => prev.map(el => {
            const position = layout.positions.get(el.id);
            if (!position) return el;
            const score = scoreOf.get(el.id) ?? 0;
            // 靠近哪一头就贴哪个词：这也让「这条线把画布分成两半」有据可查。
            const tag = score > 0 ? left : right;
            return { ...el, x: position.x, y: position.y, tags: unionTags(el.tags, tag) } as Element;
        }), true);

        setHint(zh
            ? `${layout.count} 张沿「${left} → ${right}」排开`
            : `${layout.count} arranged from "${left}" to "${right}"`);
        reset();
    };

    const stopKeys = (event: React.KeyboardEvent<HTMLInputElement>, commit: () => void, cancel: () => void) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
            event.preventDefault();
            commit();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            cancel();
        }
    };

    const surface: React.CSSProperties = { background: 'var(--ui-bg-color)', border: '1px solid var(--ui-border)' };
    const inputStyle: React.CSSProperties = { background: 'var(--ui-hover)', border: '1px solid var(--ui-border)' };

    return (
        <>
            {/* 模式入口已并入右侧工具条（总线切换）；这里只保留操作提示与结果提示。 */}
            <div className="fixed left-1/2 bottom-5 z-[45] -translate-x-1/2 flex flex-col items-center gap-2">
                {mode !== 'idle' && (
                    <span className="rounded-full px-3 py-1 text-[12px] text-[var(--ui-text)]" style={surface}>
                        {mode === 'box'
                            ? (zh ? '拉一个框，输入一个词' : 'Drag a box, then type a word')
                            : (zh ? '拉一条线，两端各打一个词' : 'Drag a line, label both ends')} · Esc {zh ? '退出' : 'exit'}
                    </span>
                )}
                {hint && mode === 'idle' && (
                    <span className="rounded-full px-3 py-1 text-[12px] text-[var(--ui-text)]" style={surface}>{hint}</span>
                )}
            </div>

            {mode !== 'idle' && (
                <div
                    className="fixed inset-0 z-[44]"
                    style={{ cursor: 'crosshair' }}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                >
                    {box && (
                        <div
                            className="absolute rounded-[6px] pointer-events-none"
                            style={{
                                left: box.x,
                                top: box.y,
                                width: box.width,
                                height: box.height,
                                border: '1px dashed var(--bp-accent)',
                                background: 'color-mix(in srgb, var(--bp-accent) 12%, transparent)',
                            }}
                        />
                    )}
                    {line && (
                        <svg className="absolute inset-0 pointer-events-none" width="100%" height="100%">
                            <line
                                x1={line.a.x} y1={line.a.y} x2={line.b.x} y2={line.b.y}
                                stroke="var(--bp-accent)" strokeWidth="2" strokeDasharray="6 4"
                            />
                        </svg>
                    )}
                </div>
            )}

            {/* 松手后到点「归位」前，框/线要一直留在屏幕上：box/line 只是拖拽中的瞬时态，
                这里用 pending 里的屏幕坐标补显，否则用户输词时看不到自己框的是哪块区域。 */}
            {boxPending && (
                <div
                    className="fixed z-[45] rounded-[6px] pointer-events-none"
                    style={{
                        left: boxPending.screen.x,
                        top: boxPending.screen.y,
                        width: boxPending.screen.width,
                        height: boxPending.screen.height,
                        border: '1.5px dashed var(--bp-accent)',
                        background: 'color-mix(in srgb, var(--bp-accent) 10%, transparent)',
                    }}
                />
            )}
            {axisPending && (
                <svg className="fixed inset-0 z-[45] pointer-events-none" width="100%" height="100%">
                    <line
                        x1={axisPending.screen.a.x} y1={axisPending.screen.a.y}
                        x2={axisPending.screen.b.x} y2={axisPending.screen.b.y}
                        stroke="var(--bp-accent)" strokeWidth="2" strokeDasharray="6 4"
                    />
                </svg>
            )}

            {boxPending && (
                <div
                    className="fixed z-[46] flex items-center gap-2 rounded-xl px-2.5 py-2 shadow-xl"
                    style={{
                        ...surface,
                        left: Math.min(boxPending.screen.x, window.innerWidth - 320),
                        top: Math.min(boxPending.screen.y + boxPending.screen.height + 8, window.innerHeight - 60),
                    }}
                >
                    <input
                        ref={inputRef}
                        value={keyword}
                        onChange={event => setKeyword(event.target.value)}
                        onKeyDown={event => stopKeys(event, applyBox, () => setBoxPending(null))}
                        placeholder={zh ? '一个词，如 minimal' : 'one word, e.g. minimal'}
                        aria-label={zh ? '整理关键词' : 'Organize keyword'}
                        className="h-8 w-44 rounded-md px-2 text-[13px] text-[var(--ui-text)] outline-none"
                        style={inputStyle}
                    />
                    <span className="text-[11px] opacity-60 text-[var(--ui-text)] min-w-[42px]">
                        {keyword.trim()
                            ? (remoteBusy
                                ? (zh ? '搜素材…' : 'searching…')
                                : (zh ? `命中 ${boxHits}（画布 ${canvasHits} · 素材 ${remoteHits}）` : `${boxHits} hit (canvas ${canvasHits} · assets ${remoteHits})`))
                            : ''}
                    </span>
                    <button
                        type="button"
                        onClick={applyBox}
                        disabled={!keyword.trim() || boxHits === 0}
                        className="h-8 rounded-md px-2.5 text-[12px] disabled:opacity-40"
                        style={{ background: 'var(--bp-accent)', color: 'var(--ui-bg-color)' }}
                    >
                        {zh ? '归位' : 'Arrange'}
                    </button>
                </div>
            )}

            {axisPending && (
                <div
                    className="fixed z-[46] flex items-center gap-2 rounded-xl px-2.5 py-2 shadow-xl"
                    style={{
                        ...surface,
                        left: Math.min(Math.min(axisPending.screen.a.x, axisPending.screen.b.x), window.innerWidth - 380),
                        top: Math.min(Math.max(axisPending.screen.a.y, axisPending.screen.b.y) + 10, window.innerHeight - 60),
                    }}
                >
                    <input
                        ref={inputRef}
                        value={leftWord}
                        onChange={event => setLeftWord(event.target.value)}
                        onKeyDown={event => stopKeys(event, () => rightRef.current?.focus(), () => setAxisPending(null))}
                        placeholder={zh ? '左端，如 warm' : 'left, e.g. warm'}
                        aria-label={zh ? '连线左端标签' : 'Left label'}
                        className="h-8 w-36 rounded-md px-2 text-[13px] text-[var(--ui-text)] outline-none"
                        style={inputStyle}
                    />
                    <span className="text-[11px] opacity-60 text-[var(--ui-text)]">→</span>
                    <input
                        ref={rightRef}
                        value={rightWord}
                        onChange={event => setRightWord(event.target.value)}
                        onKeyDown={event => stopKeys(event, applyAxis, () => setAxisPending(null))}
                        placeholder={zh ? '右端，如 cold' : 'right, e.g. cold'}
                        aria-label={zh ? '连线右端标签' : 'Right label'}
                        className="h-8 w-36 rounded-md px-2 text-[13px] text-[var(--ui-text)] outline-none"
                        style={inputStyle}
                    />
                    <span className="text-[11px] opacity-60 text-[var(--ui-text)] min-w-[42px]">
                        {leftWord.trim() && rightWord.trim() ? (zh ? `可排 ${axisHits}` : `${axisHits} fit`) : ''}
                    </span>
                    <button
                        type="button"
                        onClick={applyAxis}
                        disabled={!leftWord.trim() || !rightWord.trim() || axisHits === 0}
                        className="h-8 rounded-md px-2.5 text-[12px] disabled:opacity-40"
                        style={{ background: 'var(--bp-accent)', color: 'var(--ui-bg-color)' }}
                    >
                        {zh ? '排开' : 'Spread'}
                    </button>
                </div>
            )}
        </>
    );
};