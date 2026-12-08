import { bindCanvasFrameInput } from '../../utils/canvas-event-boundary';
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { 
    Box, 
    RotateCw, 
    Maximize2, 
    Minimize2, 
    Download, 
    Eye, 
    Layers, 
    Sun, 
    Moon, 
    RotateCcw,
    Loader2,
    AlertCircle,
    Sliders
} from 'lucide-react';
import type { Model3DElement } from '../../types';
import { load3DModel, LoadModelResult, isPreviewable3DFile } from '../../utils/model3dUtils';
import { createModel3DRenderLoop, disposeModel3DObject, observeModel3DSize } from '../../utils/model3dLifecycle';
import { formatBytes } from '../../utils/docUtils';
import { canvasMessage } from '../../utils/canvas-messages';
import { useTranslation } from '../../utils/language-store';
import { CardBadge, cardActionsClass } from './card-ui';

interface Model3DCanvasCardProps {
    element: Model3DElement;
    isSelected: boolean;
    onUpdate?: (updates: Partial<Model3DElement>) => void;
}

type WireframeMaterial = THREE.Material & { wireframe: boolean };

const isWireframeMaterial = (material: THREE.Material): material is WireframeMaterial =>
    'wireframe' in material;

const setMeshWireframe = (material: THREE.Material | THREE.Material[], enabled: boolean): void => {
    const materials = Array.isArray(material) ? material : [material];
    for (const candidate of materials) {
        if (isWireframeMaterial(candidate)) candidate.wireframe = enabled;
    }
};

const StandaloneModel3DCanvasCard: React.FC<Model3DCanvasCardProps> = React.memo(({
    element,
    isSelected,
    onUpdate,
}: Model3DCanvasCardProps) => {
    const { t, language } = useTranslation();
    const containerRef = useRef<HTMLDivElement>(null);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const modelGroupRef = useRef<THREE.Group | null>(null);
    const mixerRef = useRef<THREE.AnimationMixer | null>(null);
    const invalidateRef = useRef<(() => void) | null>(null);
    const settingsRef = useRef({ autoRotate: element.autoRotate ?? true, wireframe: element.wireframe ?? false });
    const fullscreenRef = useRef(false);

    const [loading, setLoading] = useState(true);
    const [loadPercent, setLoadPercent] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [autoRotate, setAutoRotate] = useState(element.autoRotate ?? true);
    const [wireframe, setWireframe] = useState(element.wireframe ?? false);
    const [bgTheme, setBgTheme] = useState<'dark' | 'light' | 'studio'>(
        element.theme === 'light' ? 'light' : element.theme === 'dark' ? 'dark' : 'studio'
    );
    const [stats, setStats] = useState<{ vertexCount: number; triangleCount: number; meshCount: number } | null>(null);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showStats, setShowStats] = useState(false);

    settingsRef.current = { autoRotate, wireframe };
    fullscreenRef.current = isFullscreen;
    const isPreviewable = isPreviewable3DFile(element.fileExtension);

    // Initial 3D Scene Setup
    useEffect(() => {
        if (!containerRef.current || !isPreviewable) {
            setLoading(false);
            return;
        }

        const container = containerRef.current;
        const width = container.clientWidth || element.width || 400;
        const height = container.clientHeight || (element.height - 42) || 280;

        // Scene
        const scene = new THREE.Scene();
        sceneRef.current = scene;

        // Camera
        const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
        camera.position.set(0, 1.5, 4.5);
        cameraRef.current = camera;

        // Renderer
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        renderer.domElement.style.display = 'block';
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        rendererRef.current = renderer;

        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        // OrbitControls
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.05;
        controls.rotateSpeed = 0.8;
        controls.zoomSpeed = 0.8;
        controls.autoRotate = autoRotate;
        controls.autoRotateSpeed = 2.0;
        controlsRef.current = controls;

        // Lighting
        const ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
        scene.add(ambientLight);

        const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
        keyLight.position.set(5, 8, 5);
        keyLight.castShadow = true;
        scene.add(keyLight);

        const fillLight = new THREE.DirectionalLight(0x90cdf4, 1.2);
        fillLight.position.set(-5, 4, -4);
        scene.add(fillLight);

        const hemiLight = new THREE.HemisphereLight(0xffffff, 0x334155, 0.8);
        scene.add(hemiLight);

        // Grid Floor
        const gridHelper = new THREE.GridHelper(10, 20, 0x64748b, 0x334155);
        gridHelper.position.y = -1.5;
        scene.add(gridHelper);

        let disposed = false;
        let mixer: THREE.AnimationMixer | null = null;
        let model: THREE.Object3D | null = null;
        const loop = createModel3DRenderLoop({
            update: delta => {
                mixer?.update(delta);
                controls.autoRotate = !!model && settingsRef.current.autoRotate;
                return controls.update();
            },
            render: () => renderer.render(scene, camera),
            continuous: () => (!!model && controls.autoRotate) || !!mixer,
            active: () => !fullscreenRef.current,
            visibilityTarget: container,
            // 自动旋转/蒙皮封顶 30fps：画布上多张模型卡同时 60fps 重绘会把 GPU 吃满。
            frameIntervalMs: 33,
        });
        invalidateRef.current = loop.invalidate;
        controls.addEventListener('change', loop.invalidate);

        // Load the 3D Model
        setLoading(true);
        setError(null);

        setLoadPercent(0);
        setStats(null);
        load3DModel(element.fileUrl, element.fileExtension, pct => { if (!disposed) setLoadPercent(pct); })
            .then((res: LoadModelResult) => {
                if (disposed) { disposeModel3DObject(res.object); return; }
                model = res.object;
                modelGroupRef.current = res.object as THREE.Group;
                scene.add(res.object);
                setStats(res.stats);

                // Setup animations if present
                if (res.animations.length > 0) {
                    mixer = new THREE.AnimationMixer(res.object);
                    for (const clip of res.animations) mixer.clipAction(clip).play();
                    mixerRef.current = mixer;
                }

                // Apply initial wireframe setting
                if (settingsRef.current.wireframe) {
                    res.object.traverse((child) => {
                        if ((child as THREE.Mesh).isMesh) {
                            const mesh = child as THREE.Mesh;
                            if (mesh.material) setMeshWireframe(mesh.material, true);
                        }
                    });
                }

                loop.invalidate();
                setLoading(false);
            })
            .catch((err) => {
                if (disposed) return;
                console.error('Failed to load 3D model:', err);
                setError(err.message || 'Failed to parse 3D model.');
                setLoading(false);
            });

        // Resize observer
        const resizeObserver = observeModel3DSize(container, width, height, (newW, newH) => {
            camera.aspect = newW / newH;
            camera.updateProjectionMatrix();
            renderer.setSize(newW, newH, false);
            loop.invalidate();
        });

        return () => {
            disposed = true;
            loop.dispose();
            invalidateRef.current = null;
            resizeObserver.disconnect();
            controls.removeEventListener('change', loop.invalidate);
            controls.dispose();
            mixer?.stopAllAction();
            if (model) mixer?.uncacheRoot(model);
            disposeModel3DObject(scene);
            renderer.dispose();
            renderer.domElement.remove();
            sceneRef.current = null;
            cameraRef.current = null;
            rendererRef.current = null;
            controlsRef.current = null;
            modelGroupRef.current = null;
            mixerRef.current = null;
        };
    }, [element.fileUrl, element.fileExtension, isPreviewable]);

    // Update Auto-Rotate
    useEffect(() => {
        if (controlsRef.current) {
            controlsRef.current.autoRotate = autoRotate;
            invalidateRef.current?.();
        }
    }, [autoRotate]);

    useEffect(() => { invalidateRef.current?.(); }, [isFullscreen]);

    // Update Wireframe
    useEffect(() => {
        if (modelGroupRef.current) {
            modelGroupRef.current.traverse((child) => {
                if ((child as THREE.Mesh).isMesh) {
                    const mesh = child as THREE.Mesh;
                    if (mesh.material) setMeshWireframe(mesh.material, wireframe);
                }
            });
        }
        invalidateRef.current?.();
    }, [wireframe]);

    const handleResetCamera = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (cameraRef.current && controlsRef.current) {
            cameraRef.current.position.set(0, 1.5, 4.5);
            controlsRef.current.target.set(0, 0, 0);
            controlsRef.current.update();
        }
    };

    const handleToggleAutoRotate = (e: React.MouseEvent) => {
        e.stopPropagation();
        const next = !autoRotate;
        setAutoRotate(next);
        onUpdate?.({ autoRotate: next });
    };

    const handleToggleWireframe = (e: React.MouseEvent) => {
        e.stopPropagation();
        const next = !wireframe;
        setWireframe(next);
        onUpdate?.({ wireframe: next });
    };

    const handleCycleTheme = (e: React.MouseEvent) => {
        e.stopPropagation();
        const themes: Array<'studio' | 'dark' | 'light'> = ['studio', 'dark', 'light'];
        const next = themes[(themes.indexOf(bgTheme) + 1) % themes.length];
        setBgTheme(next);
    };

    const bgClass = bgTheme === 'studio' 
        ? 'bg-gradient-to-b from-slate-900 via-slate-800 to-slate-950 text-white' 
        : bgTheme === 'dark' 
            ? 'bg-neutral-950 text-white' 
            : 'bg-gradient-to-b from-slate-50 via-slate-100 to-slate-200 text-slate-900';

    return (
        <div
            id={`model3d-card-${element.id}`}
            className={`bp-canvas-card bp-card-model w-full h-full flex flex-col rounded-xl overflow-hidden shadow-xl select-none transition-all duration-200 border ${
                isSelected 
                    ? 'ring-2 ring-[var(--bp-card-accent-3d,var(--bp-accent))] border-[var(--bp-card-accent-3d,var(--bp-accent))]' 
                    : 'border-slate-700/50 hover:border-slate-600'
            } ${bgClass}`}
            data-selected={isSelected || undefined}
            style={{ minWidth: 260, minHeight: 200 }}
            onWheel={(e) => {
                // Prevent canvas zooming when scrolling over the 3D viewport
                e.stopPropagation();
            }}
        >
            {/* Header / Control Bar */}
            <div 
                className="bp-card-header group flex h-9 shrink-0 items-center justify-between gap-2 px-3 border-b z-10 cursor-move"
                style={{ borderColor: 'rgba(255,255,255,0.08)' }}
                title={t('model3d.dragHint')}
            >
                <div className="min-w-0 flex items-center gap-2 pr-2 pointer-events-none">
                    <CardBadge label={element.fileExtension.toUpperCase().slice(0, 10)} />
                    <div className="truncate text-[13px] font-semibold tracking-tight leading-none" title={element.name}>
                        {element.name}
                    </div>
                </div>

                {/* Actions — 与其他卡片一致：hover / 选中才出现 */}
                <div className={`${cardActionsClass(isSelected)} [&>button]:grid [&>button]:h-6 [&>button]:w-6 [&>button]:place-items-center [&>button]:rounded-md`} onClick={(e) => e.stopPropagation()}>

                    {/* Auto-Rotate Toggle */}
                    <button
                        onClick={handleToggleAutoRotate}
                        title={language === 'zho' ? (autoRotate ? '暂停自动旋转' : '开启自动旋转') : (autoRotate ? 'Pause Auto-Rotation' : 'Enable Auto-Rotation')}
                        className={`transition-colors hover:bg-white/10 ${
                            autoRotate ? 'text-[var(--bp-card-accent-3d,var(--bp-accent))]' : 'text-white/45'
                        }`}
                    >
                        <RotateCw className={`w-3.5 h-3.5 ${autoRotate ? 'animate-spin-slow' : ''}`} />
                    </button>

                    {/* Wireframe Toggle */}
                    <button
                        onClick={handleToggleWireframe}
                        title={language === 'zho' ? (wireframe ? '实体模式' : '线框模式') : (wireframe ? 'Solid Mesh Mode' : 'Wireframe Mode')}
                        className={`transition-colors hover:bg-white/10 ${
                            wireframe ? 'text-[var(--bp-card-accent-3d,var(--bp-accent))]' : 'text-white/45'
                        }`}
                    >
                        <Layers className="w-3.5 h-3.5" />
                    </button>

                    {/* Theme Toggle */}
                    <button
                        onClick={handleCycleTheme}
                        title={language === 'zho' ? `环境：${({dark:'深色',light:'浅色',studio:'摄影棚'})[bgTheme]}` : `Environment: ${bgTheme}`}
                        className="text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        {bgTheme === 'light' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                    </button>

                    {/* Reset View */}
                    <button
                        onClick={handleResetCamera}
                        title={t('model3d.resetCamera')}
                        className="text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <RotateCcw className="w-3.5 h-3.5" />
                    </button>

                    {/* Fullscreen Inspector Modal */}
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsFullscreen(true);
                        }}
                        title={t('model3d.fullscreen')}
                        className="text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                </div>
            </div>

            {/* 3D WebGL Canvas Area */}
            <div className="relative flex-1 w-full min-h-0 overflow-hidden cursor-grab active:cursor-grabbing">
                {isPreviewable ? (
                    <div ref={containerRef} className="w-full h-full" />
                ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
                        <Box className="w-12 h-12 text-slate-500 mb-2 animate-pulse" />
                        <div className="text-sm font-medium text-slate-300">
                            {element.fileExtension.toUpperCase()} 3D Model
                        </div>
                        <div className="text-xs text-slate-500 mt-1 max-w-[200px]">
                            Preview is supported for GLB, GLTF, OBJ, STL, and PLY files.
                        </div>
                        <a
                            href={element.fileUrl}
                            download={element.name}
                            className="mt-3 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs text-white font-medium flex items-center gap-1.5 shadow"
                        >
                            <Download className="w-3.5 h-3.5" />
                            Download Model
                        </a>
                    </div>
                )}

                {/* Loading State Overlay */}
                {loading && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/70 backdrop-blur-sm z-20">
                        <Loader2 className="w-7 h-7 text-indigo-400 animate-spin mb-2" />
                        <span className="text-xs font-medium text-slate-200">
                            Loading 3D Mesh... {loadPercent > 0 ? `${loadPercent}%` : ''}
                        </span>
                    </div>
                )}

                {/* Error State Overlay */}
                {error && !loading && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm text-center z-20">
                        <AlertCircle className="w-8 h-8 text-rose-400 mb-2" />
                        <div className="text-xs font-semibold text-rose-200">{canvasMessage(error, language)}</div>
                        <a
                            href={element.fileUrl}
                            download={element.name}
                            className="mt-3 px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-white flex items-center gap-1"
                        >
                            <Download className="w-3.5 h-3.5" /> Download File
                        </a>
                    </div>
                )}

                {/* Floating Bottom Info Pill — 惰性信息，hover 才出现 */}
                {stats && !loading && (
                    <div 
                        className="absolute bottom-2 left-2 z-10 flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/50 border border-white/10 text-[10px] text-slate-300 transition-opacity duration-150 opacity-0 group-hover:opacity-100"
                        onClick={(e) => {
                            e.stopPropagation();
                            setShowStats(!showStats);
                        }}
                    >
                        <span>▲ {stats.triangleCount.toLocaleString()} polys</span>
                        {element.fileSize && (
                            <>
                                <span className="opacity-40">•</span>
                                <span>{formatBytes(element.fileSize)}</span>
                            </>
                        )}
                    </div>
                )}
            </div>

            {/* Fullscreen 3D Inspector Modal */}
            {isFullscreen && (
                <div 
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-6 animate-in fade-in duration-200"
                    onClick={(e) => {
                        e.stopPropagation();
                        setIsFullscreen(false);
                    }}
                >
                    <div 
                        className="relative w-full max-w-5xl h-[85vh] bg-slate-900 rounded-2xl overflow-hidden border border-slate-700 shadow-2xl flex flex-col"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="flex items-center justify-between px-5 py-3 bg-slate-950/90 border-b border-slate-800">
                            <div className="flex items-center gap-3">
                                <Box className="w-5 h-5 text-indigo-400" />
                                <div>
                                    <div className="text-sm font-semibold text-white">{element.name}</div>
                                    <div className="text-xs text-slate-400 flex items-center gap-2">
                                        <span className="uppercase text-indigo-400 font-mono">{element.fileExtension}</span>
                                        {element.fileSize && <span>• {formatBytes(element.fileSize)}</span>}
                                        {stats && <span>• {stats.triangleCount.toLocaleString()} Polygons ({stats.vertexCount.toLocaleString()} Vertices)</span>}
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-center gap-2">
                                <a
                                    href={element.fileUrl}
                                    download={element.name}
                                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5 border border-slate-700"
                                >
                                    <Download className="w-3.5 h-3.5" /> Export File
                                </a>
                                <button
                                    onClick={() => setIsFullscreen(false)}
                                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                                >
                                    <Minimize2 className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        {/* Modal 3D Body (Re-mount viewer) */}
                        <div className="flex-1 w-full h-full relative">
                            <ModalViewer 
                                fileUrl={element.fileUrl} 
                                fileExtension={element.fileExtension}
                                autoRotate={autoRotate}
                                wireframe={wireframe}
                                bgTheme={bgTheme}
                            />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}, (previous, next) => previous.isSelected === next.isSelected
    && previous.onUpdate === next.onUpdate
    && previous.element.id === next.element.id
    && previous.element.name === next.element.name
    && previous.element.width === next.element.width
    && previous.element.height === next.element.height
    && previous.element.fileUrl === next.element.fileUrl
    && previous.element.fileExtension === next.element.fileExtension
    && previous.element.fileSize === next.element.fileSize
    && previous.element.autoRotate === next.element.autoRotate
    && previous.element.wireframe === next.element.wireframe
    && previous.element.theme === next.element.theme);

// Subcomponent for Fullscreen High-Res 3D Inspector
const ModalViewer: React.FC<{
    fileUrl: string;
    fileExtension: string;
    autoRotate: boolean;
    wireframe: boolean;
    bgTheme: 'studio' | 'dark' | 'light';
}> = ({ fileUrl, fileExtension, autoRotate, wireframe, bgTheme }) => {
    const mountRef = useRef<HTMLDivElement>(null);
    const settingsRef = useRef({ autoRotate, wireframe });
    settingsRef.current = { autoRotate, wireframe };
    const invalidateRef = useRef<(() => void) | null>(null);
    const modelRef = useRef<THREE.Object3D | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        modelRef.current?.traverse(child => {
            const mesh = child as THREE.Mesh;
            if (mesh.isMesh && mesh.material) setMeshWireframe(mesh.material, wireframe);
        });
        invalidateRef.current?.();
    }, [autoRotate, wireframe]);

    useEffect(() => {
        if (!mountRef.current) return;
        const container = mountRef.current;
        const width = container.clientWidth;
        const height = container.clientHeight;

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
        camera.position.set(0, 1.5, 4.5);

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        renderer.domElement.style.display = 'block';
        renderer.shadowMap.enabled = true;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.autoRotate = autoRotate;
        controls.autoRotateSpeed = 1.5;

        // Lights
        scene.add(new THREE.AmbientLight(0xffffff, 1.4));
        const key = new THREE.DirectionalLight(0xffffff, 2.5);
        key.position.set(6, 10, 6);
        key.castShadow = true;
        scene.add(key);
        scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.0));

        const grid = new THREE.GridHelper(12, 24, 0x64748b, 0x334155);
        grid.position.y = -1.5;
        scene.add(grid);

        let disposed = false;
        let mixer: THREE.AnimationMixer | null = null;
        const loop = createModel3DRenderLoop({
            update: delta => {
                mixer?.update(delta);
                controls.autoRotate = !!modelRef.current && settingsRef.current.autoRotate;
                return controls.update();
            },
            render: () => renderer.render(scene, camera),
            continuous: () => (!!modelRef.current && controls.autoRotate) || !!mixer,
            visibilityTarget: container,
            // 自动旋转/蒙皮封顶 30fps：画布上多张模型卡同时 60fps 重绘会把 GPU 吃满。
            frameIntervalMs: 33,
        });
        invalidateRef.current = loop.invalidate;
        controls.addEventListener('change', loop.invalidate);
        const resizeObserver = observeModel3DSize(container, width, height, (w, h) => {
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h, false);
            loop.invalidate();
        });
        setLoading(true);

        load3DModel(fileUrl, fileExtension)
            .then((res) => {
                if (disposed) { disposeModel3DObject(res.object); return; }
                modelRef.current = res.object;
                scene.add(res.object);
                if (res.animations.length > 0) {
                    mixer = new THREE.AnimationMixer(res.object);
                    for (const clip of res.animations) mixer.clipAction(clip).play();
                }
                if (settingsRef.current.wireframe) {
                    res.object.traverse((child) => {
                        if ((child as THREE.Mesh).isMesh) {
                            const mesh = child as THREE.Mesh;
                            if (mesh.material) setMeshWireframe(mesh.material, true);
                        }
                    });
                }
                loop.invalidate();
                setLoading(false);
            })
            .catch(() => { if (!disposed) setLoading(false); });

        return () => {
            disposed = true;
            loop.dispose();
            invalidateRef.current = null;
            resizeObserver.disconnect();
            controls.removeEventListener('change', loop.invalidate);
            controls.dispose();
            mixer?.stopAllAction();
            if (modelRef.current) mixer?.uncacheRoot(modelRef.current);
            modelRef.current = null;
            disposeModel3DObject(scene);
            renderer.dispose();
            renderer.domElement.remove();
        };
    }, [fileUrl, fileExtension]);

    return (
        <div className="w-full h-full relative bg-slate-950 flex items-center justify-center">
            <div ref={mountRef} className="w-full h-full" />
            {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 z-10">
                    <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
                </div>
            )}
        </div>
    );
};


// AssetVault owns the viewer; standalone Artflow retains its local renderer.
export const Model3DCanvasCard: React.FC<Model3DCanvasCardProps> = React.memo(props => {
    const frame = useRef<HTMLIFrameElement>(null);
    const [ready, setReady] = useState(0);
    const embedded = window.parent !== window && /\/artflow\//.test(location.pathname);
    useEffect(() => {
        if (!embedded) return;
        const receive = (event: MessageEvent) => {
            if (event.source === frame.current?.contentWindow && event.origin === location.origin && event.data?.type === 'assetvault:model-preview-ready') setReady(value => value + 1);
        };
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
    }, [embedded]);
    useEffect(() => {
        if (!ready) return;
        const {fileUrl, name, fileExtension} = props.element;
        const filename = name.toLowerCase().endsWith('.' + fileExtension.toLowerCase()) ? name : name + '.' + fileExtension;
        frame.current?.contentWindow?.postMessage({type:'assetvault:model-preview',url:new URL(fileUrl, location.href).href,name:filename}, location.origin);
    }, [ready, props.element.fileUrl, props.element.name, props.element.fileExtension]);
    useEffect(() => {
        if (!embedded || !ready || !frame.current) return;
        return bindCanvasFrameInput(frame.current);
    }, [embedded, ready]);
    if (!embedded) return <StandaloneModel3DCanvasCard {...props} />;
    // The iframe load event also activates cached viewers whose one-shot ready
    // message can arrive before the parent effect subscribes after remount.
    return <div data-model3d-card="embedded" data-selected={props.isSelected || undefined}
        className="bp-canvas-card bp-card-model relative w-full h-full flex flex-col overflow-hidden select-none group"
        style={{
            minWidth: 260, minHeight: 200,
            background: 'var(--bp-card-bg)',
            border: '1px solid var(--bp-border)',
            borderRadius: 'var(--bp-radius-card)',
            boxShadow: '0 10px 30px rgba(0,0,0,0.38)',
        }}>
        <div className="bp-card-header flex h-9 shrink-0 items-center gap-2 px-3 border-b cursor-move"
            style={{ borderColor: 'var(--bp-border)' }} title="拖动标题栏移动卡片">
            <CardBadge label="3D" />
            <span className="truncate text-[13px] font-semibold leading-none" style={{ color: 'var(--bp-text-primary)' }} title={props.element.name}>{props.element.name}</span>
        </div>
        <div className="flex-1 min-h-0 w-full overflow-hidden">
            <iframe ref={frame} onLoad={() => setReady(value => value + 1)} src={new URL('../model-preview.html',location.href).href}
                title={props.element.name + ' · 3D 预览'} allow="fullscreen" className="block w-full h-full border-0"
                style={{pointerEvents:props.isSelected?'auto':'none'}} />
        </div>
    </div>;
});
