import React, { useMemo, useState } from 'react';
import type {
    AudioElement, BookmarkElement, CodeElement, FileElement, FontElement,
    MarkdownElement, Model3DElement, VideoElement,
} from '../types';
import { AudioCanvasCard } from './cards/AudioCanvasCard';
import { BookmarkCanvasCard } from './cards/BookmarkCanvasCard';
import { CodeCanvasCard } from './cards/CodeCanvasCard';
import { FontCanvasCard } from './cards/FontCanvasCard';
import { MarkdownCanvasCard } from './cards/MarkdownCanvasCard';
import { Model3DCanvasCard } from './cards/Model3DCanvasCard';
import { UniversalFileCanvasCard } from './cards/UniversalFileCanvasCard';
import { VideoCanvasCard } from './cards/VideoCanvasCard';

/**
 * 卡片实验室：把画布上的每一类卡片单独取出来，在**真实组件 + 真实 CSS**下渲染。
 *
 * 为什么要有它：改卡片样式时，过去只能在画布上摆一堆元素、拖到合适缩放再看效果，
 * 一张卡的问题要在一屏十张卡里找。这里每张卡独占一个舞台，尺寸、选中态、样式变量
 * 都能单独切换，改完 CSS 刷新即可对照 —— 不用建工程、不用往画布塞测试元素。
 *
 * 边界：只渲染 `components/cards/*` 下的宿主卡片。插件卡（reader / comic / plugin-node）
 * 由插件自己渲染，不在这一页里；图片卡的类型与交互写在 CanvasElement 内联分支，也不在此。
 */

type LabKey = 'audio' | 'video' | 'markdown' | 'code' | 'bookmark' | 'font' | 'model3d' | 'file';

interface LabEntry {
    key: LabKey;
    title: string;
    /** 卡片组件源码路径：改样式时直接照着去找。 */
    source: string;
    /** 这张卡的视觉由谁决定（改这里的 CSS / 常量最有效）。 */
    styles: string;
    render: (ctx: LabRenderContext) => React.ReactNode;
}

interface LabRenderContext {
    isSelected: boolean;
    variant: VariantKey;
}

type VariantKey = 'default' | 'empty' | 'dense';

const BASE = {id: 'lab-card', x: 0, y: 0, width: 320, height: 420} as const;

const AUDIO: AudioElement = {
    ...BASE, type: 'audio', name: '环境采样 · 城市清晨', mimeType: 'audio/mpeg',
    href: '', fileSize: 5_512_000, duration: 214,
};

const VIDEO: VideoElement = {
    ...BASE, type: 'video', name: '镜头测试 · 窗边光', mimeType: 'video/mp4', href: '', fileSize: 48_300_000,
};

const MARKDOWN: MarkdownElement = {
    ...BASE, type: 'markdown', name: '画布笔记',
    content: [
        '# 画布笔记',
        '',
        '支持 **粗体**、`行内代码` 与 [链接](https://example.com)。',
        '',
        '- 第一件事：对齐卡片边距',
        '- 第二件事：统一滑杆样式',
        '- 第三件事：把 hover 态做轻',
        '',
        '> 引用块保留左侧细线。',
    ].join('\n'),
};

const CODE: CodeElement = {
    ...BASE, type: 'code', name: 'canvas-screen-layer.ts', language: 'typescript',
    code: [
        'export const BACKDROP_DOT_STEP = 15;',
        '',
        'export function paintScreenLayerFixedDensity(ctx: CanvasRenderingContext2D) {',
        '  const step = BACKDROP_DOT_STEP;',
        '  for (let x = 0; x < ctx.canvas.width; x += step) {',
        '    ctx.fillRect(x, 0, 1, 1);',
        '  }',
        '}',
    ].join('\n'),
};

const BOOKMARK: BookmarkElement = {
    ...BASE, type: 'bookmark', title: 'Arvimo · 艺团', domain: 'artpace.dev',
    url: 'https://artpace.dev/arvimo', description: '外壳 + iframe 内容应用：画布与素材库各自独立演进。',
};

const FONT: FontElement = {
    ...BASE, type: 'font', name: '思源黑体 Medium', fontFamily: 'inherit', fontUrl: '',
    format: 'ttf', fileSize: 9_240_000, sampleText: '灵感无限 空间画布 2026',
};

const MODEL3D: Model3DElement = {
    ...BASE, type: 'model3d', name: '场景预览 · 未挂文件', fileUrl: '',
    fileExtension: 'glb', fileSize: 12_800_000, theme: 'dark', autoRotate: true,
};

const FILE: FileElement = {
    ...BASE, type: 'file', name: '角色设定集.zip', fileUrl: '', fileSize: 84_200_000,
    fileExtension: 'zip', category: 'archive', mimeType: 'application/zip',
};

const ENTRIES: LabEntry[] = [
    {
        key: 'audio', title: '音频卡', source: 'components/cards/AudioCanvasCard.tsx → AudioCanvasPlayer.tsx',
        styles: 'components/AudioCanvasPlayer.tsx 内联样式 + index.css 的 .bp-slider',
        render: ({isSelected}) => <AudioCanvasCard element={AUDIO} isSelected={isSelected} />,
    },
    {
        key: 'video', title: '视频卡', source: 'components/cards/VideoCanvasCard.tsx',
        styles: 'VideoCanvasCard 内的遮罩/播放按钮 class + .bp-canvas-card',
        render: ({isSelected}) => <VideoCanvasCard element={VIDEO} isSelected={isSelected} croppingState={null} />,
    },
    {
        key: 'markdown', title: 'Markdown 卡', source: 'components/cards/MarkdownCanvasCard.tsx',
        styles: '卡片内部行样式（markdown 行解析处的 class）+ .bp-canvas-card',
        render: () => <MarkdownCanvasCard element={MARKDOWN} />,
    },
    {
        key: 'code', title: '代码卡', source: 'components/cards/CodeCanvasCard.tsx',
        styles: 'LANGUAGE_COLORS 语言配色 + CardFooter 的 .bp-card-footer',
        render: () => <CodeCanvasCard element={CODE} />,
    },
    {
        key: 'bookmark', title: '书签卡', source: 'components/cards/BookmarkCanvasCard.tsx',
        styles: 'CardBadge / cardActionsClass + .bp-canvas-card',
        render: () => <BookmarkCanvasCard element={BOOKMARK} />,
    },
    {
        key: 'font', title: '字体卡', source: 'components/cards/FontCanvasCard.tsx',
        styles: 'CardFontSlider（.bp-slider）+ FONT_SIZE_MIN/MAX/STEP 档位',
        render: () => <FontCanvasCard element={FONT} />,
    },
    {
        key: 'model3d', title: '3D 模型卡', source: 'components/cards/Model3DCanvasCard.tsx',
        styles: 'Model3DCanvasCard 的 HUD/工具条 class + three.js 渲染循环',
        render: ({isSelected}) => <Model3DCanvasCard element={MODEL3D} isSelected={isSelected} />,
    },
    {
        key: 'file', title: '通用文件卡', source: 'components/cards/UniversalFileCanvasCard.tsx',
        styles: 'CATEGORY_MAP 分类配色 + CARD_TEXT_BTN',
        render: () => <UniversalFileCanvasCard element={FILE} />,
    },
];

const SIZES = {
    s: {label: '小 240×320', width: 240, height: 320},
    m: {label: '中 320×420', width: 320, height: 420},
    l: {label: '大 460×560', width: 460, height: 560},
} as const;

type SizeKey = keyof typeof SIZES;

interface CardLabPageProps {
    onClose: () => void;
}

export const CardLabPage: React.FC<CardLabPageProps> = ({onClose}) => {
    const [activeKeys, setActiveKeys] = useState<LabKey[]>(ENTRIES.map(entry => entry.key));
    const [size, setSize] = useState<SizeKey>('m');
    const [isSelected, setIsSelected] = useState(false);
    const [stacked, setStacked] = useState(true);
    const [copied, setCopied] = useState('');

    const shown = useMemo(() => ENTRIES.filter(entry => activeKeys.includes(entry.key)), [activeKeys]);
    const {width, height} = SIZES[size];

    const copy = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(text);
            window.setTimeout(() => setCopied(''), 1200);
        } catch { /* 剪贴板不可用就算了，路径肉眼也能看 */ }
    };

    return (
        <div data-bp-ui-surface="" className="fixed inset-0 z-[900] flex flex-col bg-[color:var(--bp-canvas-bg,#0b0f14)] text-[color:var(--bp-text-primary,#e6edf6)]">
            <header className="flex flex-none items-center gap-3 border-b border-white/10 px-4 py-3">
                <div className="min-w-0">
                    <h1 className="text-sm font-semibold">卡片实验室</h1>
                    <p className="mt-0.5 text-[11px] text-white/45">
                        每张卡单独渲染，用真实组件和真实 CSS —— 改完样式刷新这一页就能对照，不用往画布塞测试元素。
                    </p>
                </div>
                <div className="ml-auto flex items-center gap-2 text-[11px]">
                    <label className="flex items-center gap-1.5 rounded-md border border-white/10 px-2 py-1">
                        <span className="text-white/50">尺寸</span>
                        <select
                            className="bg-transparent text-[11px] outline-none"
                            value={size}
                            onChange={event => setSize(event.target.value as SizeKey)}
                        >
                            {Object.entries(SIZES).map(([key, item]) => (
                                <option key={key} value={key}>{item.label}</option>
                            ))}
                        </select>
                    </label>
                    <button
                        type="button"
                        className={`rounded-md border px-2 py-1 ${isSelected ? 'border-[#c9f581]/60 text-[#d8f7a8]' : 'border-white/10 text-white/60'}`}
                        onClick={() => setIsSelected(value => !value)}
                    >选中态</button>
                    <button
                        type="button"
                        className={`rounded-md border px-2 py-1 ${stacked ? 'border-[#c9f581]/60 text-[#d8f7a8]' : 'border-white/10 text-white/60'}`}
                        onClick={() => setStacked(value => !value)}
                    >{stacked ? '纵向' : '横向'}</button>
                    <button
                        type="button"
                        className="rounded-md border border-white/10 px-2 py-1 text-white/60 hover:text-white"
                        onClick={onClose}
                    >关闭 ⌘⇧L / Esc</button>
                </div>
            </header>

            <div className="flex min-h-0 flex-1">
                <nav className="w-56 flex-none overflow-auto border-r border-white/10 px-2 py-3">
                    <p className="px-2 pb-2 text-[10px] font-semibold tracking-widest text-white/35">卡片类型</p>
                    {ENTRIES.map(entry => {
                        const on = activeKeys.includes(entry.key);
                        return (
                            <button
                                key={entry.key}
                                type="button"
                                onClick={() => setActiveKeys(current => (on
                                    ? current.filter(key => key !== entry.key)
                                    : [...current, entry.key]))}
                                className={`mb-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] ${on ? 'bg-[#c9f581]/10 text-[#d8f7a8]' : 'text-white/45 hover:bg-white/5'}`}
                            >
                                <span className={`h-1.5 w-1.5 flex-none rounded-full ${on ? 'bg-[#c9f581]' : 'bg-white/20'}`} />
                                {entry.title}
                            </button>
                        );
                    })}
                    <p className="mt-4 px-2 text-[10px] leading-relaxed text-white/30">
                        插件卡（阅读 / 漫画 / plugin-node）由插件自己渲染，不在此页；图片卡写在内联分支里，也不在此。
                    </p>
                </nav>

                <main className="min-w-0 flex-1 overflow-auto p-4">
                    <div className={`grid gap-4 ${stacked ? 'grid-cols-[repeat(auto-fill,minmax(320px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(520px,1fr))]'}`}>
                        {shown.map(entry => (
                            <section key={entry.key} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                                <div className="mb-2 flex items-start gap-2">
                                    <h2 className="text-[12px] font-semibold">{entry.title}</h2>
                                    <button
                                        type="button"
                                        className="ml-auto rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-white/45 hover:text-white"
                                        onClick={() => copy(`${entry.source}｜${entry.styles}`)}
                                    >{copied.startsWith(entry.source) ? '已复制' : '复制路径'}</button>
                                </div>
                                <div className="mb-2 space-y-0.5 text-[10px] leading-relaxed text-white/35">
                                    <p>组件：{entry.source}</p>
                                    <p>样式：{entry.styles}</p>
                                </div>
                                <div
                                    className="grid place-items-center rounded-lg border border-solid border-white/[0.06] p-4"
                                    style={{background: 'var(--bp-canvas-bg, #111827)'}}
                                >
                                    <div style={{width, height}}>
                                        {entry.render({isSelected, variant: 'default'})}
                                    </div>
                                </div>
                            </section>
                        ))}
                    </div>
                    {!shown.length && (
                        <p className="p-6 text-center text-[12px] text-white/40">左侧至少勾一张卡。</p>
                    )}
                </main>
            </div>
        </div>
    );
};
