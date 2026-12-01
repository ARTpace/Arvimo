/** Capture DOM metadata only after React commits, never on live camera frames. */
interface CullEntry {
  node: SVGGElement;
  x: number;
  y: number;
  width: number;
  height: number;
  hidden: boolean;
  clearLegacyStyles: boolean;
}

// Decode/reveal before the viewport reaches a card; retire it farther away.
export const CULL_SHOW_SCREEN = 320;
export const CULL_HIDE_SCREEN = 480;

/** Include the camera destination so zooming out can prepare incoming cards early. */
export function viewportQueryRect(view:{zoom:number;panOffset:{x:number;y:number}},target:typeof view|undefined,width:number,height:number){
  const a={x:-view.panOffset.x/view.zoom,y:-view.panOffset.y/view.zoom,width:width/view.zoom,height:height/view.zoom};
  if(!target||!(target.zoom>0))return a;
  const b={x:-target.panOffset.x/target.zoom,y:-target.panOffset.y/target.zoom,width:width/target.zoom,height:height/target.zoom};
  const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
  return{x,y,width:Math.max(a.x+a.width,b.x+b.width)-x,height:Math.max(a.y+a.height,b.y+b.height)-y};
}

export const captureViewportCullEntries = (group: SVGGElement): CullEntry[] => {
  const entries: CullEntry[] = [];
  for (const node of group.querySelectorAll<SVGGElement>('[data-cull-w]')) {
    // Stable HTML/image cards move through their outer SVG wrapper.
    const parent = node.parentElement;
    const x = Number(node.dataset.cullX) + Number(parent?.getAttribute('data-bp-drag-x') ?? 0);
    const y = Number(node.dataset.cullY) + Number(parent?.getAttribute('data-bp-drag-y') ?? 0);
    const width = Number(node.dataset.cullW);
    const height = Number(node.dataset.cullH);
    if (![x, y, width, height].every(Number.isFinite)) continue;
    entries.push({
      node, x, y, width, height,
      hidden: node.dataset.cullState === 'out',
      clearLegacyStyles: Boolean(node.style.opacity || node.style.transition),
    });
  }
  return entries;
};

/** Pure AABB decisions followed by changed-state writes; no live DOM reads. */
export const cullViewportEntries = (
  entries: ReturnType<typeof captureViewportCullEntries>,
  zoom: number,
  panX: number,
  panY: number,
  viewW: number,
  viewH: number,
): void => {
  if (!(zoom > 0) || viewW <= 0 || viewH <= 0) return;
  const left = -panX / zoom;
  const top = -panY / zoom;
  const right = left + viewW / zoom;
  const bottom = top + viewH / zoom;
  for (const entry of entries) {
    const pad = (entry.hidden ? CULL_SHOW_SCREEN : CULL_HIDE_SCREEN) / zoom;
    const hidden = entry.x + entry.width < left - pad || entry.y + entry.height < top - pad
      || entry.x > right + pad || entry.y > bottom + pad;
    if (hidden !== entry.hidden) {
      entry.hidden = hidden;
      if (hidden) entry.node.dataset.cullState = 'out';
      else delete entry.node.dataset.cullState;
      entry.node.style.display = hidden ? 'none' : '';
      entry.clearLegacyStyles = true;
    }
    if (entry.clearLegacyStyles) {
      entry.node.style.opacity = '';
      entry.node.style.transition = '';
      entry.clearLegacyStyles = false;
    }
  }
};
