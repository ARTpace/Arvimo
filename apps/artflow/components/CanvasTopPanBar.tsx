import React, { useRef } from 'react';
import type { CanvasViewportStore } from '../utils/viewport-store';

/**
 * 画布顶部的隐藏拖拽条：平时完全透明，鼠标移到画布顶部才浮出一条半透明色带，
 * 按住左右拖动等于用平移工具拖动视口（Hand 工具的手感，不改文档内容）。
 *
 * 它是一层很薄的 HTML overlay，盖在 SVG 之上：只在贴顶的 10px 内拦截指针，
 * 画布其它区域的命中行为一点没变。拖动走 store 的 transient 通道（1:1 跟手），
 * 松手 endInteraction 才提交一次相机，所以不会往撤销栈里塞垃圾。
 */
export const CanvasTopPanBar: React.FC<{ store: CanvasViewportStore }> = ({ store }) => {
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const live = store.getLive();
    dragRef.current = { x: event.clientX, y: event.clientY, panX: live.panOffset.x, panY: live.panOffset.y };
    store.beginInteraction();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const live = store.getLive();
    store.setTransient({
      zoom: live.zoom,
      panOffset: { x: drag.panX + (event.clientX - drag.x), y: drag.panY + (event.clientY - drag.y) },
    });
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    store.endInteraction();
  };

  return (
    <div
      className="bp-canvas-pan-strip"
      role="separator"
      aria-label="拖动平移画布"
      title="拖动平移画布"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={event => event.stopPropagation()}
    />
  );
};
