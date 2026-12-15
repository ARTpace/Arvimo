/** 卡片在屏幕上的短边小于该像素值时，不再显示颜色标签/平铺按键与选区外框手柄。 */
export const MIN_CARD_CHROME_SCREEN_SIZE = 96;

/** 卡片屏幕短边是否过小（缩放后），过小则收起卡片悬浮按键与外框。 */
export function isCardChromeHidden(width: number, height: number, zoom: number): boolean {
    return Math.min(width, height) * zoom < MIN_CARD_CHROME_SCREEN_SIZE;
}

/** Card camera focus shares the existing presentation snapshot; drawing nodes are excluded. */
export function isFocusableCard(card: { type: string }): boolean {
    // CanvasElement renders every other type as a content card (including
    // extension, loading and unavailable-renderer placeholders).
    return !['frame', 'shape', 'path', 'line', 'arrow', 'group'].includes(card.type);
}

/** Hit layers and a dblclick retargeted to the SVG owner must obey the same
 * content boundaries as direct HTML hits. Pointer-events:none prevents using
 * elementFromPoint here; inspect the rendered regions in screen coordinates. */
export function resolveCardFocusTarget(target: EventTarget | null, clientX: number, clientY: number): EventTarget | null {
    const node = target as globalThis.Element | null;
    const owner = node?.closest?.('[data-card-event-owner]');
    if (!owner || (node !== owner && !node.closest('[data-card-selection-hit]'))) return target;
    const regions = owner.querySelectorAll('input, textarea, select, button, a, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="slider"], [role="link"], [data-card-actions], [data-handle], iframe, video, audio, .bp-card-header, [data-card-header], [data-canvas-scroll], [data-text-card], pre, code');
    // Controls win over their header; deeper content wins over its container.
    for (const region of Array.from(regions).reverse()) {
        for (const rect of Array.from(region.getClientRects())) {
            if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) return region;
        }
    }
    return target;
}

/** Independent of selection/compactness: never claim editors, native media or viewer controls. */
export function isCardFocusTarget(target: EventTarget | null, card: { type: string }): boolean {
    const node = target as globalThis.Element | null;
    if (!isFocusableCard(card) || typeof node?.closest !== 'function') return false;
    if (node.closest('input, textarea, select, button, a, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="slider"], [role="link"], [data-card-actions], [data-handle], iframe, video, audio')) return false;
    if (['markdown', 'code', 'reader', 'text'].includes(card.type)) {
        if (node.closest('.bp-card-header, [data-card-header]')) return true;
        if (node.closest('[data-canvas-scroll], [data-text-card], pre, code')) return false;
    }
    return true;
}

/** Screen-space hysteresis; shared by hit layers and native/React gesture entry points. */
export function isCompactCard(owner: globalThis.Element): boolean {
    const { width, height } = (owner.querySelector('[data-card-size]') ?? owner).getBoundingClientRect();
    const compact = width < 240 || height < 160
        ? true
        : width >= 250 && height >= 170 ? false : owner.getAttribute('data-card-compact') !== 'false';
    owner.setAttribute('data-card-compact', String(compact));
    return compact;
}

/** Shared by canvas capture handlers and gesture entry points, including native events. */
export function isCardContentEvent(event: { target: EventTarget | null; composedPath?: () => EventTarget[]; nativeEvent?: Event }): boolean {
    const path = event.nativeEvent?.composedPath?.() ?? event.composedPath?.() ?? [event.target];
    for (const target of path) {
        // Duck typing also works across iframe realms and in the node regression check.
        const node = target as globalThis.Element | null;
        if (typeof node?.closest !== 'function') continue;
        const owner = node.closest('[data-card-event-owner]');
        if (owner && owner.getAttribute('data-card-selected') !== 'true') return false;
        if (owner && isCompactCard(owner)) return false;
        if (node.closest('input, textarea, select, button, a, [contenteditable="true"], [data-card-actions]')) return true;
        if (node.closest('.bp-canvas-card, [data-canvas-card-shell]')) {
            return !node.closest('.bp-card-header, [data-card-header]');
        }
    }
    return false;
}

/** Only selected cards own content scrolling; remaining scroll range never changes ownership. */
export function findCanvasScroller(event: { target: EventTarget | null; clientX?: number; clientY?: number; ctrlKey?: boolean }, _deltaY?: number): HTMLElement | null {
    if (event.ctrlKey) return null;
    const original = event.target as HTMLElement | null;
    if (typeof original?.closest !== 'function') return null;
    // Touch targets stay fixed for a gesture; resolve the current pointer position.
    const target = (event.clientX !== undefined && event.clientY !== undefined
        ? original.ownerDocument?.elementFromPoint?.(event.clientX, event.clientY) : null) as HTMLElement | null ?? original;
    const owner = target.closest('[data-card-event-owner]');
    if (!owner || owner.getAttribute('data-card-selected') !== 'true') return null;
    const candidates: HTMLElement[] = [];
    if (target.closest('[data-card-selection-hit]') && owner) {
        for (const node of owner.querySelectorAll<HTMLElement>('[data-canvas-scroll]')) {
            const rect = node.getBoundingClientRect();
            if (event.clientX! >= rect.left && event.clientX! <= rect.right
                && event.clientY! >= rect.top && event.clientY! <= rect.bottom) candidates.push(node);
        }
        // DOM order lists ancestors first; choose the deepest region under the hit layer.
        candidates.sort((a, b) => a.contains(b) ? 1 : b.contains(a) ? -1 : 0);
    }
    for (let node = target; node && node !== owner; node = node.parentElement) candidates.push(node);
    for (const node of candidates) {
        if (!node.closest('.bp-canvas-card, [data-canvas-card-shell]')) continue;
        if (node.hasAttribute?.('data-canvas-scroll')) return node;
        const overflow = node.ownerDocument?.defaultView?.getComputedStyle(node).overflowY;
        if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    }
    return null;
}

/** Clamp explicitly so wheel and touch share identical boundary behavior. */
export function scrollCanvasScroller(scroller: HTMLElement, deltaY: number): void {
    scroller.scrollTop = Math.max(0, Math.min(Math.max(0, scroller.scrollHeight - scroller.clientHeight), scroller.scrollTop + deltaY));
}

/** Native capture runs before media/3D target listeners and React passive wheel. */
export function routeCanvasWheel(event: WheelEvent, canvasWheel: (event: WheelEvent) => void): void {
    const scroller = findCanvasScroller(event, event.deltaY);
    event.preventDefault();
    event.stopPropagation();
    if (scroller) {
        const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1);
        scrollCanvasScroller(scroller, delta);
    } else canvasWheel(event);
}

/** Same-origin embedded viewers have a separate DOM event tree. Forward only
 * camera wheel and multi-touch; keep their single-pointer model controls. */
export function bindCanvasFrameInput(frame: HTMLIFrameElement): () => void {
    const doc = frame.contentDocument;
    if (!doc) return () => {};
    const wheel = (event: WheelEvent) => {
        event.preventDefault(); event.stopPropagation();
        const rect = frame.getBoundingClientRect();
        const scaleX = rect.width / (frame.clientWidth || rect.width);
        const scaleY = rect.height / (frame.clientHeight || rect.height);
        frame.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true,
            deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode, ctrlKey: event.ctrlKey,
            clientX: rect.left + event.clientX * scaleX, clientY: rect.top + event.clientY * scaleY }));
    };
    let pinching = false;
    const touch = (event: TouchEvent) => {
        if (event.touches.length >= 2) pinching = true;
        if (!pinching) return;
        event.preventDefault(); event.stopPropagation();
        const rect = frame.getBoundingClientRect();
        const convert = (list: TouchList) => Array.from(list, item => new Touch({
            identifier: item.identifier, target: frame,
            clientX: rect.left + item.clientX * rect.width / (frame.clientWidth || rect.width),
            clientY: rect.top + item.clientY * rect.height / (frame.clientHeight || rect.height),
        }));
        frame.dispatchEvent(new TouchEvent(event.type, { bubbles: true, cancelable: true,
            touches: convert(event.touches), changedTouches: convert(event.changedTouches) }));
        if (!event.touches.length) pinching = false;
    };
    doc.addEventListener('wheel', wheel, { capture: true, passive: false });
    const touchTypes = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
    for (const type of touchTypes) doc.addEventListener(type, touch, { capture: true, passive: false });
    return () => {
        doc.removeEventListener('wheel', wheel, true);
        for (const type of touchTypes) doc.removeEventListener(type, touch, true);
    };
}
