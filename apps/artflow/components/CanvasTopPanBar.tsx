import React, { useCallback, useRef } from 'react';
import type { CanvasViewportStore } from '../utils/viewport-store';
import type { HostPlatformService } from '../plugin-runtime/host-platform';
import { requestShellWindowDrag } from '../hooks/useCanvasWindowMove';

/**
 * 画布上沿的隐藏拖拽条：平时透明，鼠标贴顶才浮出一条半透明色带。
 *
 * 按住拖动 = **移动整个应用窗口**（不是平移画布内容）：
 * - 桌面壳（无边框 Tauri 窗口）→ `platform.windowMove` 的 start/update/end，
 *   与右键拖动窗口走的是同一条命令、同一套绝对坐标语义；
 * - 浏览器 / iframe 里没有可搬的窗口，退化成平移画布，至少不是一个死手势。
 *
 * 监听挂在 window 上而不是靠 pointer capture：窗口被搬动时指针捕获会断，
 * 只有 window 级监听能在移动过程中持续收到坐标。
 */
export const CanvasTopPanBar: React.FC<{
  store?: CanvasViewportStore | null;
  platform: HostPlatformService | null;
}> = ({ store, platform }) => {
  const cleanupRef = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    stop();

    const owner = event.currentTarget.ownerDocument.defaultView;
    if (!owner) return;

    const downScreenX = event.screenX;
    const downScreenY = event.screenY;
    const downClientX = event.clientX;
    const downClientY = event.clientY;
    const moveWindow = platform?.isFramelessWindow === true;

    // 优先级与右键拖动窗口一致：宿主原生壳（artflow 被 assetvault 嵌进 iframe）
    // 用 HTCAPTION 系统拖动；自有壳逐帧 windowMove；浏览器里退化成平移画布。
    if (requestShellWindowDrag()) {
      stop();
      return;
    }

    let frame: number | null = null;
    let lastScreenX = downScreenX;
    let lastScreenY = downScreenY;
    const live = store?.getLive();
    const basePan = live ? { ...live.panOffset } : null;
    const baseZoom = live?.zoom ?? 1;
    let panned = false;

    if (moveWindow) {
      void platform?.windowMove({ phase: 'start', screenX: downScreenX, screenY: downScreenY }).catch(() => {});
    } else if (store && basePan) {
      store.beginInteraction();
      panned = true;
    }

    const onMove = (native: PointerEvent) => {
      lastScreenX = native.screenX;
      lastScreenY = native.screenY;
      if (moveWindow) {
        // 逐帧发，不做 1:1 —— 每次 invoke 是一次 IPC，按帧合并即可。
        if (frame !== null) return;
        frame = owner.requestAnimationFrame(() => {
          frame = null;
          void platform?.windowMove({ phase: 'update', screenX: lastScreenX, screenY: lastScreenY }).catch(() => {});
        });
        return;
      }
      if (!store || !basePan) return;
      store.setTransient({
        zoom: baseZoom,
        panOffset: {
          x: basePan.x + (native.clientX - downClientX),
          y: basePan.y + (native.clientY - downClientY),
        },
      });
    };

    const onUp = () => {
      if (frame !== null) { owner.cancelAnimationFrame(frame); frame = null; }
      if (moveWindow) {
        void platform?.windowMove({ phase: 'end', screenX: lastScreenX, screenY: lastScreenY }).catch(() => {});
      } else if (panned) {
        store?.endInteraction();
      }
      stop();
    };

    owner.addEventListener('pointermove', onMove, true);
    owner.addEventListener('pointerup', onUp, true);
    owner.addEventListener('pointercancel', onUp, true);
    owner.addEventListener('blur', onUp);
    cleanupRef.current = () => {
      owner.removeEventListener('pointermove', onMove, true);
      owner.removeEventListener('pointerup', onUp, true);
      owner.removeEventListener('pointercancel', onUp, true);
      owner.removeEventListener('blur', onUp);
    };
  };

  return (
    <div
      className="bp-canvas-pan-strip"
      role="separator"
      aria-label="拖动以移动窗口"
      title="拖动以移动窗口"
      onPointerDown={handlePointerDown}
      onDoubleClick={event => event.stopPropagation()}
    />
  );
};
