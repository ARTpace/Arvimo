const ZOOM_STEP = 1.25;
const layers = new WeakMap<HTMLDivElement, { zoom: number; step: number; originX: number; originY: number }>();
/** 定密度图层的记忆：只记上一次写进 style 的步长与取模后的位移。 */
const fixedLayers = new WeakMap<HTMLDivElement, { step: number; x: number; y: number }>();

/** Rebase a finite repeating layer before its edges enter the viewport.
 * Between rebases only transform changes; the pattern stays on world coordinates. */
export function paintScreenLayer(node: HTMLDivElement | null, worldStep: number, zoom: number,
    panX: number, panY: number, width: number, height: number): void {
    if (!node || ![worldStep, zoom, width, height].every(v => Number.isFinite(v) && v > 0) || ![panX, panY].every(Number.isFinite)) return;
    let state = layers.get(node);
    const newScale = !state || zoom / state.zoom > ZOOM_STEP || zoom / state.zoom < 1 / ZOOM_STEP;
    const reset = newScale || state!.step !== worldStep;
    if (reset) {
        state = { zoom: Math.pow(ZOOM_STEP, Math.round(Math.log(zoom) / Math.log(ZOOM_STEP))), step: worldStep, originX: 0, originY: 0 };
        layers.set(node, state);
        node.style.backgroundSize = `${worldStep * state.zoom}px ${worldStep * state.zoom}px`;
    }
    const scale = zoom / state!.zoom;
    const left = panX - scale * state!.originX, top = panY - scale * state!.originY;
    if (reset || left > -width * .01 || top > -height * .01
        || left + width * 1.4 * scale < width * 1.01 || top + height * 1.4 * scale < height * 1.01) {
        state!.originX = (panX + (width * 1.4 * scale - width) / 2) / scale;
        state!.originY = (panY + (height * 1.4 * scale - height) / 2) / scale;
        const step = worldStep * state!.zoom;
        const mod = (v: number) => ((v % step) + step) % step;
        node.style.backgroundPosition = `${mod(state!.originX)}px ${mod(state!.originY)}px`;
    }
    node.style.transform = `translate3d(${panX - scale * state!.originX + width * .2}px, ${panY - scale * state!.originY + height * .2}px, 0) scale(${scale})`;
}

/**
 * 定密度图层：图案间距固定在**屏幕像素**上，不随相机缩放变化。
 *
 * 点阵（backdrop）用它：缩放时网点大小/疏密始终一致，只有平移会带着点一起走。
 * 位置对齐靠取模 —— 图案周期就是步长，所以 translate(panX) 与 translate(panX % step)
 * 看上去完全相同，位移永远落在 (-step, step)，不必重写 background-position
 * （那会把整层图案重绘一次，ADR-060 的老问题）。
 */
export function paintScreenLayerFixedDensity(node: HTMLDivElement | null, stepPx: number,
    panX: number, panY: number): void {
    if (!node || !Number.isFinite(stepPx) || stepPx <= 0 || !Number.isFinite(panX) || !Number.isFinite(panY)) return;
    const state = fixedLayers.get(node);
    if (!state || state.step !== stepPx) {
        fixedLayers.set(node, { step: stepPx, x: NaN, y: NaN });
        node.style.backgroundSize = `${stepPx}px ${stepPx}px`;
    }
    const wrap = (v: number) => ((v % stepPx) + stepPx) % stepPx;
    const x = wrap(panX);
    const y = wrap(panY);
    const current = fixedLayers.get(node)!;
    if (current.x === x && current.y === y) return;
    current.x = x;
    current.y = y;
    node.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}
