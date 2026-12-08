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
export function isCardContentEvent(event: { target: EventTarget | null; composedPath?: () => EventTarget[]; nativeEvent?: Event }, wheel = false): boolean {
    const path = event.nativeEvent?.composedPath?.() ?? event.composedPath?.() ?? [event.target];
    for (const target of path) {
        // Duck typing also works across iframe realms and in the node regression check.
        const node = target as globalThis.Element | null;
        if (typeof node?.closest !== 'function') continue;
        const owner = node.closest('[data-card-event-owner]');
        if (owner && owner.getAttribute('data-card-selected') !== 'true') return false;
        if (owner && isCompactCard(owner)) return false;
        if (wheel && owner) return true;
        if (node.closest('input, textarea, select, button, a, [contenteditable="true"], [data-card-actions]')) return true;
        if (wheel && node.closest('[data-canvas-image], [data-element-id]')) return true;
        if (node.closest('.bp-canvas-card, [data-canvas-card-shell]')) {
            return wheel || !node.closest('.bp-card-header, [data-card-header]');
        }
    }
    return false;
}
