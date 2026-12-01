const ZOOM_STEP = 1.25;
const layers = new WeakMap<HTMLDivElement, { zoom: number; step: number; originX: number; originY: number }>();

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
