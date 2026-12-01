import type {ImageElement, Rect} from '../types';
import {fitDetailRect} from './image-detail';

export const imageDownloadSource = (element: ImageElement): string => element.originalHref || element.href;

/** The crop box is in world coordinates; drawImage reads native source pixels. */
export function imageCropGeometry(element: Rect, crop: Rect, pixels: {width: number; height: number}) {
    const fitted = fitDetailRect(element, pixels);
    const scale = pixels.width / fitted.width;
    return { sx: (crop.x - fitted.x) * scale, sy: (crop.y - fitted.y) * scale,
        sw: crop.width * scale, sh: crop.height * scale,
        width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)) };
}

export function croppedImageElement(element: ImageElement, crop: Rect, full: string, width: number, height: number,
    mimeType: string, proxies: {proxyDataUrl?: string; mediumDataUrl?: string; thumbnailDataUrl?: string}): ImageElement {
    // A crop owns new pixels. Old library/album identities would restore the old asset on save.
    const {assetId, assetRef, albumUid, originalHref, thumbnailHref, mediumHref, originalPixelWidth, originalPixelHeight,
        fileSize, ...rest} = element as ImageElement & {albumUid?: string};
    const href = proxies.proxyDataUrl || full;
    return {...rest, ...crop, href, mimeType, originalHref: full,
        originalPixelWidth: width, originalPixelHeight: height,
        mediumHref: proxies.mediumDataUrl || href, thumbnailHref: proxies.thumbnailDataUrl || proxies.mediumDataUrl || href};
}
