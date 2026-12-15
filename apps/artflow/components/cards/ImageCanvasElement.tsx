import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ImageElement, Rect } from '../../types';
import { useImageLOD, resolveImageRenderRequirement, isImageLODGestureActive } from '../../utils/imageProxy';
import { usePreparedImageSource } from '../../utils/usePreparedImageSource';
import { isImageSourceReady, warmImageSources } from '../../utils/imageWarmCache';
import type { CanvasViewportStore } from '../../utils/viewport-store';
import { detailBase, detailPreviewSource, overviewSource } from '../../utils/image-detail';
import { ImageDetailLayer } from '../ImageDetailLayer';

/**
 * 图片卡：**不是** DOM 卡片，而是一张 SVG `<image>` 加一圈 LOD / 细节层逻辑。
 *
 * 为什么要单独一个文件：它以前长在 CanvasElement.tsx 里，改图片卡的显示（圆角裁剪、
 * LOD 档位、放大后的高清细节、裁剪时压暗）必须进那个 500 行的核心渲染文件翻。
 * 现在跟其他卡片并排在 `components/cards/` 下，图片卡的问题就在这里解决。
 *
 * 边界：真正的外框（选中描边、色标、标签）在 CanvasElement 的 `<g>` 上，
 * 因为那是所有元素共用的，不属于图片卡；这里只负责"图像本身怎么画"。
 */
interface ImageCanvasElementProps {
  viewportStore?: CanvasViewportStore;
  detailZoom?: number;
  element: ImageElement;
  zoom: number;
  isInteracting?: boolean;
  croppingState: { elementId: string; originalElement: ImageElement; cropBox: Rect } | null;
  /** 图片实际比例与卡片外框比例不一致时回调，由上层把卡片外框贴合图片比例（消除留白）。 */
  onAspectFit?: (id: string, aspect: number) => void;
}

export const ImageCanvasElement: React.FC<ImageCanvasElementProps> = ({
  viewportStore,
  detailZoom,
  element,
  zoom,
  isInteracting = false,
  croppingState,
  onAspectFit,
}) => {
  const clipPath = element.borderRadius && element.borderRadius > 0 ? `url(#clip-${element.id})` : undefined;
  const screenLongest = Math.max(element.width, element.height) * zoom * (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  const thumbnailHref = element.thumbnailHref ? overviewSource(element.thumbnailHref, screenLongest) : undefined;
  // 放大到高清还没就绪的那段时间，用 2048 的过渡底图顶住清晰度（见 detailPreviewSource）。
  const previewHref = detailPreviewSource(element.href, screenLongest) ?? element.href;
  const desiredImage = useImageLOD(element.id, {
    zoom,
    // 原图准入按"屏幕像素"判定，所以必须把世界尺寸交给 LOD 层。
    width: element.width,
    height: element.height,
    isInteracting,
    href: previewHref,
    thumbnailHref,
    mediumHref: element.mediumHref,
    originalHref: detailBase(element.originalHref || element.href) ? undefined : element.originalHref,
    originalPixelWidth: element.originalPixelWidth,
    originalPixelHeight: element.originalPixelHeight,
  });
  // Target LOD can change for many equal-width cards at once. Prepare sources
  // through a shared bounded queue, retaining the previous image until ready.
  const { src: imageSource, tier: imageLodTier, loadState } = usePreparedImageSource({
    elementId: element.id,
    baseSrc: previewHref,
    desired: desiredImage,
    fallback: thumbnailHref
      ? { src: thumbnailHref, tier: 'thumbnail' }
      : { src: previewHref, tier: 'standard' },
  });
  // 采样模式来自与 memo 共用的判定（见 resolveImageRenderRequirement），
  // 不再就地写 zoom 比较 —— 否则 memo 漏掉这个变化时样式会永远停在旧值。
  const { samplingMode } = resolveImageRenderRequirement({
    width: element.width,
    height: element.height,
    zoom,
    hasThumbnail: Boolean(element.thumbnailHref),
    hasMedium: Boolean(element.mediumHref),
    hasOriginal: Boolean(element.originalHref),
    isInteracting,
  });
  const [revealed, setRevealed] = useState(() => isImageSourceReady(imageSource));
  const imageNodeRef = useRef<SVGImageElement | null>(null);
  const dimmed = Boolean(croppingState && croppingState.elementId !== element.id);
  const paintedOpacity = dimmed ? 0.3 * (element.opacity ?? 1) : (element.opacity ?? 1);

  useEffect(() => () => {
    // Only keep an actual thumbnail warm across cull/remount. Standard/full-size
    // sources are handled by the bounded preparation queue, not a second decoded cache.
    // 手势中不预热：总览平移会不停卸载卡片，此时再发起解码只会和光栅抢 GPU。
    if (imageLodTier === 'thumbnail' && imageSource !== element.originalHref) {
      warmImageSources([imageSource], { gestureActive: isImageLODGestureActive() });
    }
  }, [imageSource, imageLodTier, element.originalHref]);

  useLayoutEffect(() => {
    if (revealed) return;
    const node = imageNodeRef.current;
    if (!node) return;
    const show = () => setRevealed(true);
    if (isImageSourceReady(imageSource)) {
      const frame = requestAnimationFrame(show);
      return () => cancelAnimationFrame(frame);
    }
    node.addEventListener('load', show);
    node.addEventListener('error', show);
    return () => {
      node.removeEventListener('load', show);
      node.removeEventListener('error', show);
    };
  }, [imageSource, revealed]);

  // 外框贴合图片真实比例：引用图/旧数据若缺少原始像素尺寸，外框按默认 4:3 落位，
  // 而 SVG <image> 默认 meet 会留出空白（上下或左右）。图片加载后按实际宽高比重算外框高度并居中保持图片位置不变。
  useEffect(() => {
    if (!onAspectFit || !imageSource || croppingState) return;
    if (!Number.isFinite(element.width) || !Number.isFinite(element.height) || element.width <= 0 || element.height <= 0) return;
    let cancelled = false;
    const probe = new Image();
    const check = () => {
      if (cancelled) return;
      const naturalWidth = probe.naturalWidth;
      const naturalHeight = probe.naturalHeight;
      if (!naturalWidth || !naturalHeight) return;
      const aspect = naturalWidth / naturalHeight;
      if (Math.abs(element.width / element.height - aspect) / aspect < 0.02) return;
      const targetHeight = Math.max(1, Math.round(element.width / aspect));
      if (Math.abs(targetHeight - element.height) < 2) return;
      onAspectFit(element.id, aspect);
    };
    probe.onload = check;
    probe.src = imageSource;
    if (probe.complete && probe.naturalWidth > 0) check();
    return () => {
      cancelled = true;
      probe.onload = null;
    };
  }, [onAspectFit, imageSource, croppingState, element.id, element.width, element.height, element.originalPixelWidth, element.originalPixelHeight]);

  const image = (
    <image
      ref={imageNodeRef}
      x={element.x}
      y={element.y}
      href={imageSource}
      data-element-id={element.id}
      data-canvas-image-body
      data-lod-tier={imageLodTier}
      data-image-load-state={loadState}
      data-image-target-tier={desiredImage.tier}
      width={element.width}
      height={element.height}
      clipPath={clipPath}
      style={{
        imageRendering: samplingMode,
        opacity: revealed ? paintedOpacity : 0,
      }}
    />
  );
  // 平铺显示：在卡片自身范围内按"长边等分 tileCount 份"重复原图（另一方向按原比例延续），
  // 用于检查贴图四方连续；只影响画布显示，不改原图与导出数据。
  const tileCount = element.tileCount && element.tileCount > 0 ? Math.floor(element.tileCount) : 0;
  if (tileCount > 0) {
    const aspect = element.originalPixelWidth && element.originalPixelHeight
      ? element.originalPixelWidth / element.originalPixelHeight
      : element.width / Math.max(1, element.height);
    const tileWidth = aspect >= 1 ? element.width / tileCount : (element.height / tileCount) * aspect;
    const tileHeight = aspect >= 1 ? tileWidth / aspect : element.height / tileCount;
    const patternId = `tile-pattern-${element.id}`;
    return (
      <>
        <defs>
          <pattern id={patternId} patternUnits="userSpaceOnUse" x={element.x} y={element.y} width={tileWidth} height={tileHeight}>
            <image ref={imageNodeRef} x={0} y={0} width={tileWidth} height={tileHeight} href={imageSource} preserveAspectRatio="none" style={{ imageRendering: samplingMode }} />
          </pattern>
        </defs>
        <rect
          x={element.x}
          y={element.y}
          width={element.width}
          height={element.height}
          fill={`url(#${patternId})`}
          clipPath={clipPath}
          data-canvas-image-tiled={tileCount}
          style={{ opacity: revealed ? paintedOpacity : 0 }}
        />
      </>
    );
  }
  const detailEnabled = Math.max(element.width, element.height) * (detailZoom ?? zoom) * (typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1)) > 512;
  return detailBase(element.originalHref || element.href)
    ? <React.Fragment key={element.originalHref || element.href}><ImageDetailLayer element={element} imageRef={imageNodeRef} viewportStore={viewportStore} zoom={zoom} enabled={detailEnabled} disabled={isInteracting || Boolean(croppingState)}>{image}</ImageDetailLayer></React.Fragment>
    : image;
};
