import type { Element, ImageElement } from '../../types';
import type { Kernel } from '../../plugin-runtime/kernel';
import type { CanvasRuntimeHost } from '../../plugin-runtime/canvas-runtime';
import type { CanvasExportSource } from '../../plugin-runtime/canvas-export-source';
import {
  invokeAIProvider, listAIProviderContributions, resolveAIProvider, resolveAIProviderText,
  type AIProviderArtifact, type AIProviderCapability, type AIProviderRequest, type AIProviderContribution,
} from '../../plugin-runtime/ai-providers';
import { listProviderProfiles, secretKeyForProfile, type AIProviderProfile } from '../../plugin-runtime/ai-provider-profiles';
import { maskSecret } from '../../plugin-runtime/secrets-store';
import { MATTING_MODELS, DEFAULT_MATTING_MODEL } from '../ai-providers/comfy-client';
import { GEMINI_IMAGE_MODEL, GEMINI_EDIT_MODEL, GEMINI_TEXT_MODEL, GEMINI_VIDEO_MODEL } from '../ai-providers/gemini-client';
import { composeExportPng } from '../../capabilities/canvas-export/compose';
import { generateId, getFlattenedSelection } from '../../utils/canvasUtils';
import { computeScaledDimensions } from '../../utils/imageProxy';
import { croppedImageElement, imageDownloadSource } from '../../utils/image-editing';
import { readAndCompressImage, fileToDataUrl } from '../../utils/fileUtils';
import { createMask, mergeMask, sampleColor, selectByColor } from '../cutout/matting';

// ponytail: renderer-lifetime journal. Never evict request IDs and silently charge a retry again.
export const CANVAS_MEDIA_LIMITS = Object.freeze({ concurrent: 2, queued: 8, tasks: 128, images: 32,
  bytes: 64 * 1024 * 1024, retainedBytes: 128 * 1024 * 1024, pixels: 32 * 1024 * 1024, dimension: 8192 });
type Snapshot = ReturnType<CanvasRuntimeHost['getSnapshot']>;
type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
interface GenerationTask {
  taskId: string;
  requestId: string;
  sessionId: string;
  boardId: string;
  providerId: string;
  status: TaskStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  progress?: string;
  error?: string;
  elementIds?: string[];
  generationCompleted?: boolean;
  placement?: 'pending' | 'imported' | 'not-imported';
  resultRetained?: boolean;
  retainedBytes?: number;
  artifacts?: { kind: AIProviderArtifact['kind']; mimeType: string; elementId?: string }[];
}
interface TaskEntry {
  task: GenerationTask;
  fingerprint: string;
  controller: AbortController;
  request?: AIProviderRequest;
  artifacts?: readonly AIProviderArtifact[];
  reservedBytes: number;
  applying?: AbortController;
}

function fail(message: string): never { throw new Error(message); }
function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(`${name} must be an object`);
  return value as Record<string, unknown>;
}
function text(value: unknown, name: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(`Invalid ${name}`);
  return value;
}
function number(value: unknown, name: string, fallback: number, min: number, max: number, integer = false): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max
    || (integer && !Number.isInteger(value))) fail(`Invalid ${name}`);
  return value;
}
function ids(value: unknown, name: string, optional = false, limit: number = CANVAS_MEDIA_LIMITS.images): string[] | undefined {
  if (optional && value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.length > limit) fail(`Invalid ${name}`);
  const result = value.map(item => text(item, name));
  if (new Set(result).size !== result.length) fail(`${name} contains duplicates`);
  return result;
}
function confirm(args: Record<string, unknown>) {
  if (args.confirm !== true) fail('confirm:true is required');
}
function assertDeadline(expiresAt?: number) {
  if (expiresAt !== undefined && (!Number.isFinite(expiresAt) || Date.now() >= expiresAt)) fail('Canvas media request expired');
}
function selected(snapshot: Snapshot, targetIds: readonly string[]): Element[] {
  const byId = new Map(snapshot.elements.map(element => [element.id, element]));
  return targetIds.map(id => byId.get(id) ?? fail(`Element not found: ${id}`));
}
function images(snapshot: Snapshot, targetIds: readonly string[]): ImageElement[] {
  return selected(snapshot, targetIds).map(element => element.type === 'image'
    ? element : fail(`Element is not an image: ${element.id}`));
}
function canonical(value: unknown, depth = 0): unknown {
  if (depth > 16) fail('params nesting exceeds 16 levels');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (value.length > 1024) fail('params array is too large');
    return value.map(item => canonical(item, depth + 1));
  }
  const entries = Object.entries(record(value, 'params')).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length > 256) fail('params object is too large');
  return Object.fromEntries(entries.map(([key, item]) => [key, canonical(item, depth + 1)]));
}
function dimensions(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1
    || width > CANVAS_MEDIA_LIMITS.dimension || height > CANVAS_MEDIA_LIMITS.dimension
    || width * height > CANVAS_MEDIA_LIMITS.pixels) fail('Image dimensions exceed the media processing limit');
}
interface ParameterRule {
  type: 'string' | 'integer';
  enum?: readonly string[];
  default?: string | number;
  minimum?: number;
  maximum?: number;
}
function providerParameters(provider: AIProviderContribution, profile?: AIProviderProfile) {
  const byOperation: Record<string, Record<string, ParameterRule>> = {};
  // Configured profiles currently use the existing synchronous text-to-image adapter only.
  const operations = profile ? ['text-to-image'] : [...provider.value.capabilities];
  if (provider.id === 'gemini.image-generator') {
    byOperation['text-to-image'] = {
      aspectRatio: { type: 'string', enum: ['1:1', '16:9', '9:16', '4:3', '3:4'], default: '1:1' },
      numberOfImages: { type: 'integer', minimum: 1, maximum: 4, default: 1 },
    };
    byOperation.video = {
      aspectRatio: { type: 'string', enum: ['16:9', '9:16'], default: '16:9' },
      numberOfVideos: { type: 'integer', minimum: 1, maximum: 2, default: 1 },
    };
    byOperation['image-to-image'] = { mask: { type: 'string' } };
    byOperation.inpainting = { mask: { type: 'string' } };
    byOperation['prompt-enhancement'] = {};
  } else if (provider.id === 'comfyui.local-engine') {
    const model: ParameterRule = { type: 'string', enum: MATTING_MODELS, default: DEFAULT_MATTING_MODEL };
    byOperation['image-matting'] = { model };
    byOperation['image-to-image'] = { model };
  } else if (profile) {
    byOperation['text-to-image'] = {
      model: { type: 'string', ...(profile.imageModels[0] ? { default: profile.imageModels[0] } : {}) },
      aspectRatio: { type: 'string' },
      numberOfImages: { type: 'integer', minimum: 1, maximum: 4, default: 1 },
    };
  }
  return { op: { type: 'string', enum: operations }, byOperation,
    providerSpecificSchema: Object.keys(byOperation).length ? 'known-adapter' : 'not-declared' };
}

function describeProvider(provider: AIProviderContribution, profile?: AIProviderProfile) {
  const common = { id: provider.id, title: resolveAIProviderText(provider.value, 'zho').title,
    providerType: provider.value.providerType, capabilities: [...provider.value.capabilities],
    parameters: providerParameters(provider, profile) };
  if (profile) {
    const credentialsConfigured = maskSecret(secretKeyForProfile(profile.id)).hasKey;
    return { ...common, configuration: { enabled: profile.enabled, isDefault: profile.isDefault,
      protocol: profile.protocol, requestMode: profile.requestMode, credentialsConfigured,
      imageModels: [...profile.imageModels], videoModels: [...profile.videoModels],
      status: credentialsConfigured && profile.imageModels.length ? 'configured' : 'incomplete', healthChecked: false } };
  }
  if (provider.id === 'gemini.image-generator') {
    const credentialsConfigured = maskSecret('ai.geminiApiKey').hasKey;
    return { ...common, configuration: { credentialsConfigured, healthChecked: false,
      status: credentialsConfigured ? 'configured' : 'incomplete',
      models: { image: GEMINI_IMAGE_MODEL, edit: GEMINI_EDIT_MODEL, text: GEMINI_TEXT_MODEL, video: GEMINI_VIDEO_MODEL } } };
  }
  return { ...common, configuration: { status: 'unknown', healthChecked: false,
    ...(provider.id === 'comfyui.local-engine' ? { requiresHostBridge: true, models: [...MATTING_MODELS] } : {}) } };
}

function validateProviderParameters(provider: AIProviderContribution, params: Record<string, unknown>, op: string) {
  const profile = listProviderProfiles().find(item => item.id === provider.id);
  const supported = providerParameters(provider, profile);
  if (!supported.op.enum.includes(op)) fail('AI provider adapter does not implement the requested operation');
  for (const [name, rule] of Object.entries(supported.byOperation[op] ?? {})) {
    const value = params[name];
    if (value === undefined) continue;
    if (rule.type === 'integer') number(value, `params.${name}`, 0, rule.minimum!, rule.maximum!, true);
    else {
      text(value, `params.${name}`, name === 'mask' ? 65_536 : 1024);
      if (rule.enum && !rule.enum.includes(value as string)) fail(`Invalid params.${name}`);
    }
  }
}
function canvas(width: number, height: number) {
  dimensions(width, height);
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d') ?? fail('Canvas 2D is unavailable');
  return { surface, context };
}
async function png(surface: HTMLCanvasElement): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => surface.toBlob(blob => blob
    ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png'));
}
function waitForMedia<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
    const abort = () => { finish(); reject(new Error('Media operation cancelled')); };
    const timer = setTimeout(() => { finish(); reject(new Error('Media preparation timed out')); }, 30_000);
    work.then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}
async function dataUrl(blob: Blob): Promise<string> {
  if (blob.size > CANVAS_MEDIA_LIMITS.bytes) fail('Media exceeds 64 MiB');
  return (await fileToDataUrl(new File([blob], 'media', { type: blob.type }))).dataUrl;
}

function sourceUrl(value: unknown): string {
  const source = text(value, 'source', Math.ceil(CANVAS_MEDIA_LIMITS.bytes * 1.4));
  if (/^(data:(image|video)\/|blob:|artflow-asset:)/i.test(source)) return source;
  const url = new URL(source, typeof location === 'undefined' ? 'http://localhost' : location.href);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail('Unsupported media source');
  return url.href;
}

async function fetchMedia(source: string, signal: AbortSignal): Promise<Blob> {
  const timeout = AbortSignal.timeout(30_000);
  const response = await fetch(sourceUrl(source), { signal: AbortSignal.any([signal, timeout]) });
  if (!response.ok) fail(`Media download failed (${response.status})`);
  if (Number(response.headers.get('content-length')) > CANVAS_MEDIA_LIMITS.bytes) fail('Media exceeds 64 MiB');
  const reader = response.body?.getReader() ?? fail('Media response has no body');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > CANVAS_MEDIA_LIMITS.bytes) fail('Media exceeds 64 MiB');
      chunks.push(new Uint8Array(part.value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  if (!size) fail('Media response is empty');
  return new Blob(chunks, { type: response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream' });
}

async function loadImage(source: string, signal: AbortSignal): Promise<HTMLImageElement> {
  signal.throwIfAborted();
  return await new Promise((resolve, reject) => {
    const image = new Image();
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      image.onload = null;
      image.onerror = null;
      if (error) { image.src = ''; reject(error); } else resolve(image);
    };
    const abort = () => finish(new Error('Media operation cancelled'));
    const timer = setTimeout(() => finish(new Error('Image decoding timed out')), 30_000);
    signal.addEventListener('abort', abort, { once: true });
    image.crossOrigin = 'anonymous';
    image.onload = () => finish();
    image.onerror = () => finish(new Error('Image decoding failed'));
    image.src = source;
  });
}

async function importImage(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  try {
    const decoded = await loadImage(url, signal);
    dimensions(decoded.naturalWidth, decoded.naturalHeight);
    // Same original/proxy/thumbnail preparation as ordinary canvas file import.
    const result = await waitForMedia(readAndCompressImage(new File([blob], 'mcp-image.png', { type: blob.type })), signal);
    signal.throwIfAborted();
    dimensions(result.width, result.height);
    return result;
  } finally { URL.revokeObjectURL(url); }
}

export function createCanvasMediaOperations(kernel: Kernel,
  host: Pick<CanvasRuntimeHost, 'getSnapshot' | 'assertWritable' | 'commitElements' | 'appendGeneratedElements'>) {
  let disposed = false;
  let running = 0;
  let processing = false;
  let previewing = false;
  let reservedBytes = 0;
  let pumpTimer: ReturnType<typeof setTimeout> | undefined;
  const lifetime = new AbortController();
  const tasks = new Map<string, TaskEntry>();
  const requests = new Map<string, TaskEntry>();
  const queue: TaskEntry[] = [];

  function snapshot(boardId: string): Snapshot {
    if (disposed) fail('Canvas media operations are disposed');
    const current = host.getSnapshot();
    if (current.boardId !== boardId) fail('Requested board is not the active board');
    return current;
  }
  function sameTarget(expected: Pick<Snapshot, 'boardId' | 'sessionId'>): Snapshot {
    const current = snapshot(expected.boardId);
    if (current.sessionId !== expected.sessionId) fail('Document session changed');
    return current;
  }
  function unchanged(expected: Snapshot) {
    const current = sameTarget(expected);
    if (current.revision !== expected.revision) fail('Board revision changed during media processing');
    host.assertWritable(expected.boardId);
  }
  function taskResult(entry: TaskEntry, includeArtifacts = false) {
    return { ...structuredClone(entry.task),
      ...(includeArtifacts && entry.artifacts ? { retainedArtifacts: structuredClone(entry.artifacts) } : {}) };
  }

  function releaseResult(entry: TaskEntry) {
    reservedBytes -= entry.reservedBytes;
    entry.reservedBytes = 0;
    entry.artifacts = undefined;
    entry.task.resultRetained = false;
    entry.task.retainedBytes = 0;
  }

  function retainResult(entry: TaskEntry, artifacts: readonly AIProviderArtifact[]) {
    // Count the serialized artifact payload, including base64 and metadata, not only decoded pixels.
    const bytes = new Blob([JSON.stringify(artifacts)]).size;
    if (bytes > CANVAS_MEDIA_LIMITS.bytes) fail('Provider result exceeds the reserved 64 MiB batch limit; raw artifacts could not be retained');
    reservedBytes += bytes - entry.reservedBytes;
    entry.reservedBytes = bytes;
    entry.artifacts = artifacts;
    entry.task.resultRetained = true;
    entry.task.retainedBytes = bytes;
  }

  function recordFailure(entry: TaskEntry, error: unknown, cancelled: boolean) {
    const task = entry.task;
    task.status = cancelled ? 'cancelled' : 'failed';
    task.error = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
    task.finishedAt = Date.now();
    if (task.generationCompleted) {
      task.placement = 'not-imported';
      task.error = `生成已完成，但结果尚未放回原画板。${task.error}。` + (entry.artifacts
        ? '原始产物已保留，可查询 retainedArtifacts 或使用 apply_canvas_generation 重试导入；不会重新生成。'
        : '原始产物未保留；不会自动重新生成。');
    }
  }

  async function preview(args: Record<string, unknown>, expiresAt?: number) {
    const current = snapshot(text(args.boardId, 'boardId'));
    const targetIds = ids(args.ids, 'ids', true, 1000);
    if (targetIds) selected(current, targetIds);
    const scale = number(args.scale, 'scale', 1, 0.01, 8);
    const maxDimension = number(args.maxDimension, 'maxDimension', 2048, 1, 8192, true);
    if (args.path !== undefined) text(args.path, 'path', 4096);
    if (previewing) fail('A canvas preview is already being composed');
    const scope: NonNullable<ReturnType<CanvasExportSource['getExportScope']>> = {
      ...current,
      elements: targetIds ? getFlattenedSelection(targetIds, [...current.elements]) : current.elements,
    };
    previewing = true;
    try {
      const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(60_000)]);
      const composed = await composeExportPng(scope, false, { scale, maxDimension, signal }) ?? fail('No exportable canvas content');
      assertDeadline(expiresAt);
      sameTarget(current);
      dimensions(composed.width, composed.height);
      const encoded = await dataUrl(composed.blob);
      assertDeadline(expiresAt);
      sameTarget(current);
      return { mimeType: 'image/png', data: encoded.slice(encoded.indexOf(',') + 1),
        width: composed.width, height: composed.height, boardId: current.boardId, sessionId: current.sessionId,
        revision: current.revision, ids: scope.elements.map(element => element.id),
        ...(args.path === undefined ? {} : { path: args.path }) };
    } finally { previewing = false; }
  }

  async function processImages(args: Record<string, unknown>, expiresAt?: number) {
    confirm(args);
    const current = snapshot(text(args.boardId, 'boardId'));
    const targets = images(current, ids(args.ids, 'ids')!);
    const action = args.action;
    if (typeof action !== 'string' || !['replace', 'downscale', 'cutout'].includes(action)) fail('Invalid image action');
    if (targets.some(element => element.isLocked)) fail('Locked images cannot be processed');
    const maxEdge = number(args.maxEdge, 'maxEdge', 2048, 1, 8192, true);
    const threshold = number(args.threshold, 'threshold', 32, 0, 255);
    const replacement = action === 'replace' ? sourceUrl(args.source) : undefined;
    host.assertWritable(current.boardId);
    if (processing) fail('An image batch is already being processed');
    processing = true;
    try {
      const replacements = new Map<string, Element>();
      const skippedIds: string[] = [];
      const replacementBlob = replacement ? await fetchMedia(replacement, lifetime.signal) : undefined;
      const importedReplacement = replacementBlob ? await importImage(replacementBlob, lifetime.signal) : undefined;
      for (const element of targets) {
        assertDeadline(expiresAt);
        unchanged(current);
        let blob = replacementBlob;
        let prepared = importedReplacement;
        if (!prepared) {
          const image = await loadImage(sourceUrl(imageDownloadSource(element)), lifetime.signal);
          unchanged(current);
          dimensions(image.naturalWidth, image.naturalHeight);
          const size = action === 'downscale'
            ? computeScaledDimensions(image.naturalWidth, image.naturalHeight, maxEdge)
            : { width: image.naturalWidth, height: image.naturalHeight, scaled: false };
          if (action === 'downscale' && !size.scaled) { skippedIds.push(element.id); continue; }
          const { surface, context } = canvas(size.width, size.height);
          context.drawImage(image, 0, 0, size.width, size.height);
          if (action === 'cutout') {
            const pixels = context.getImageData(0, 0, size.width, size.height);
            const mask = createMask(size.width, size.height);
            const corners = [{ x: 0, y: 0 }, { x: size.width - 1, y: 0 },
              { x: 0, y: size.height - 1 }, { x: size.width - 1, y: size.height - 1 }];
            for (const corner of corners) {
              if (mask[corner.y * size.width + corner.x]) continue;
              const region = selectByColor(pixels.data, size.width, size.height,
                sampleColor(pixels.data, size.width, corner.x, corner.y), { tolerance: threshold, contiguous: true }, corner);
              mergeMask(mask, region, size.width, 'add');
            }
            for (let index = 0; index < mask.length; index++) if (mask[index]) pixels.data[index * 4 + 3] = 0;
            context.putImageData(pixels, 0, 0);
          }
          blob = await png(surface);
          prepared = await importImage(blob, lifetime.signal);
        }
        const updated = croppedImageElement(element,
          { x: element.x, y: element.y, width: element.width, height: element.height }, prepared.originalDataUrl || prepared.dataUrl,
          prepared.width, prepared.height, prepared.mimeType,
          { proxyDataUrl: prepared.dataUrl, mediumDataUrl: prepared.mediumDataUrl, thumbnailDataUrl: prepared.thumbnailDataUrl });
        updated.fileSize = blob!.size;
        replacements.set(element.id, updated);
      }
      unchanged(current);
      const next = current.elements.map(element => replacements.get(element.id) ?? element);
      assertDeadline(expiresAt);
      if (replacements.size) host.commitElements(current, next);
      return { boardId: current.boardId, action, changedIds: [...replacements.keys()], skippedIds,
        revision: host.getSnapshot().revision,
        ...(action === 'cutout' ? { method: 'corner-connected-color', threshold,
          description: '从图片四角按颜色容差移除连通背景。AI 抠图使用 start_canvas_generation 的 params.op=image-matting。' } : {}) };
    } finally { processing = false; }
  }

  async function artifactElement(artifact: AIProviderArtifact, index: number, signal: AbortSignal): Promise<Element> {
    const base = { id: generateId(), x: 0, y: 0, rotation: 0, name: `AI ${index + 1}` };
    if (artifact.kind === 'text') {
      return { ...base, type: 'text', text: text(artifact.content, 'artifact.content', 100_000),
        fontSize: 20, fontColor: '#eeeeee', width: 480, height: 320 };
    }
    if (artifact.kind !== 'image' && artifact.kind !== 'video') fail('Unsupported AI artifact kind');
    if (typeof artifact.mimeType !== 'string' || !artifact.mimeType.startsWith(`${artifact.kind}/`)) fail('Invalid AI artifact MIME type');
    const downloaded = await fetchMedia(text(artifact.dataUrl, 'artifact.dataUrl', Math.ceil(CANVAS_MEDIA_LIMITS.bytes * 1.4)), signal);
    const blob = new Blob([downloaded], { type: artifact.mimeType });
    if (artifact.kind === 'image') {
      const prepared = await importImage(blob, signal);
      return { ...base, type: 'image', href: prepared.dataUrl, originalHref: prepared.originalDataUrl || prepared.dataUrl,
        thumbnailHref: prepared.thumbnailDataUrl, mediumHref: prepared.mediumDataUrl,
        width: prepared.width, height: prepared.height, originalPixelWidth: prepared.width,
        originalPixelHeight: prepared.height, mimeType: prepared.mimeType, fileSize: blob.size };
    }
    const width = number(artifact.width, 'artifact.width', 640, 1, 8192, true);
    const height = number(artifact.height, 'artifact.height', 360, 1, 8192, true);
    return { ...base, type: 'video', href: await dataUrl(blob), width, height,
      mimeType: artifact.mimeType, fileSize: blob.size };
  }

  function schedule() {
    if (disposed || pumpTimer !== undefined) return;
    pumpTimer = setTimeout(() => {
      pumpTimer = undefined;
      while (!disposed && running < CANVAS_MEDIA_LIMITS.concurrent && queue.length) {
        if (reservedBytes + CANVAS_MEDIA_LIMITS.bytes > CANVAS_MEDIA_LIMITS.retainedBytes) {
          for (const entry of queue) entry.task.progress = '等待结果保留空间。可先将已有生成结果导入原画板。';
          break;
        }
        const entry = queue.shift()!;
        if (entry.task.status !== 'queued') continue;
        entry.reservedBytes = CANVAS_MEDIA_LIMITS.bytes;
        reservedBytes += entry.reservedBytes;
        running++;
        void runTask(entry);
      }
    }, 0);
  }

  async function applyArtifacts(entry: TaskEntry, controller: AbortController, expiresAt?: number) {
    if (entry.applying) fail('Generation result import is already in progress');
    const artifacts = entry.artifacts ?? fail('No retained generation result is available');
    if (!artifacts.length || artifacts.length > CANVAS_MEDIA_LIMITS.images) fail('Invalid AI artifact count');
    const { task } = entry;
    if (host.getSnapshot().sessionId !== task.sessionId) fail('Original project session has ended; recover retainedArtifacts without writing into the new project');
    entry.applying = controller;
    const signal = AbortSignal.any([controller.signal, lifetime.signal]);
    task.status = 'running';
    task.progress = '正在将已生成结果导入原画板';
    delete task.finishedAt;
    try {
      const additions: Element[] = [];
      for (const artifact of artifacts) {
        signal.throwIfAborted();
        assertDeadline(expiresAt);
        additions.push(await artifactElement(artifact, additions.length, signal));
      }
      signal.throwIfAborted();
      assertDeadline(expiresAt);
      // Host reads the original board's latest contents, lays out additions and records one undo.
      host.appendGeneratedElements(task, additions);
      task.elementIds = additions.map(element => element.id);
      task.artifacts = artifacts.map((artifact, index) => ({ kind: artifact.kind,
        mimeType: artifact.mimeType, elementId: additions[index].id }));
      task.status = 'completed';
      task.placement = 'imported';
      task.finishedAt = Date.now();
      delete task.error;
      delete task.progress;
      releaseResult(entry);
    } finally {
      entry.applying = undefined;
      schedule();
    }
  }

  async function runTask(entry: TaskEntry) {
    const { task, controller } = entry;
    const signal = controller.signal;
    try {
      sameTarget(task);
      host.assertWritable(task.boardId);
      signal.throwIfAborted();
      task.status = 'running';
      task.startedAt = Date.now();
      const request = entry.request!;
      const referenceImages: string[] = [];
      let referenceBytes = 0;
      for (const source of request.referenceImages ?? []) {
        const blob = await fetchMedia(source, signal);
        if (!blob.type.startsWith('image/')) fail('AI reference source must be an image');
        referenceBytes += blob.size;
        if (referenceBytes > CANVAS_MEDIA_LIMITS.bytes) fail('Combined AI reference images exceed 64 MiB');
        referenceImages.push(await waitForMedia(dataUrl(blob), signal));
      }
      signal.throwIfAborted();
      sameTarget(task);
      host.assertWritable(task.boardId);
      const response = await invokeAIProvider(kernel, task.providerId, { ...request, referenceImages, signal,
        onProgress: message => { if (task.status === 'running') task.progress = String(message).slice(0, 1000); } });
      if (disposed) return;
      if (response.ok) {
        task.generationCompleted = true;
        task.placement = 'pending';
        task.resultRetained = false;
        if (!Array.isArray(response.artifacts)) fail('Invalid AI artifacts');
        task.artifacts = response.artifacts.slice(0, CANVAS_MEDIA_LIMITS.images)
          .map(artifact => ({ kind: artifact?.kind, mimeType: artifact?.mimeType }));
        retainResult(entry, response.artifacts);
      }
      signal.throwIfAborted();
      if (!response.ok) fail(response.error || 'AI generation failed');
      await applyArtifacts(entry, controller);
    } catch (error) {
      recordFailure(entry, error, signal.aborted);
    } finally {
      task.finishedAt ??= Date.now();
      entry.request = undefined;
      if (!entry.artifacts) releaseResult(entry);
      // A provider ignoring abort still occupies its slot until it actually settles.
      running--;
      schedule();
    }
  }

  function start(args: Record<string, unknown>, expiresAt?: number) {
    confirm(args);
    const current = snapshot(text(args.boardId, 'boardId'));
    const requestId = text(args.requestId, 'requestId');
    const providerId = text(args.providerId, 'providerId');
    const prompt = text(args.prompt, 'prompt', 32_000);
    const inputIds = Array.isArray(args.inputIds) && args.inputIds.length === 0 ? [] : ids(args.inputIds, 'inputIds', true) ?? [];
    const params = canonical(args.params === undefined ? {} : record(args.params, 'params')) as Record<string, unknown>;
    if (JSON.stringify(params).length > 65_536) fail('params exceeds 64 KiB');
    const op = params.op === undefined ? (inputIds.length ? 'image-to-image' : 'text-to-image') : text(params.op, 'params.op');
    params.op = op;
    const fingerprint = JSON.stringify([current.sessionId, current.boardId, providerId, prompt, canonical(params), inputIds]);
    const previous = requests.get(requestId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) fail('requestId was already used with different generation arguments');
      return taskResult(previous);
    }
    const provider = resolveAIProvider(kernel, providerId) ?? fail('AI provider not found');
    if (!provider.value.capabilities.includes(op as AIProviderCapability)) fail('AI provider does not support the requested operation');
    validateProviderParameters(provider, params, op);
    if (['image-to-image', 'inpainting', 'image-matting'].includes(op) && !inputIds.length) fail('This AI operation requires inputIds');
    const references = images(current, inputIds).map(imageDownloadSource);
    host.assertWritable(current.boardId);
    if (tasks.size >= CANVAS_MEDIA_LIMITS.tasks) fail('Generation task retention limit reached (128 per renderer lifetime)');
    if (running + queue.length >= CANVAS_MEDIA_LIMITS.concurrent + CANVAS_MEDIA_LIMITS.queued) fail('Generation queue is full');
    const task: GenerationTask = { taskId: `generation-${generateId()}`, requestId, sessionId: current.sessionId,
      boardId: current.boardId, providerId, status: 'queued', createdAt: Date.now() };
    const entry: TaskEntry = { task, fingerprint, controller: new AbortController(), reservedBytes: 0,
      request: { prompt, parameters: params, referenceImages: references } };
    assertDeadline(expiresAt);
    tasks.set(task.taskId, entry);
    requests.set(requestId, entry);
    queue.push(entry);
    schedule();
    return taskResult(entry);
  }

  return {
    async handle(operation: string, args: unknown, expiresAt?: number): Promise<unknown> {
      if (disposed) fail('Canvas media operations are disposed');
      assertDeadline(expiresAt);
      const input = record(args, 'args');
      switch (operation) {
        case 'export_canvas_preview': return preview(input, expiresAt);
        case 'process_canvas_images': return processImages(input, expiresAt);
        case 'list_canvas_ai_providers': {
          const profiles = new Map(listProviderProfiles().map(profile => [profile.id, profile]));
          return { providers: listAIProviderContributions(kernel).map(provider => describeProvider(provider, profiles.get(provider.id))) };
        }
        case 'start_canvas_generation': return start(input, expiresAt);
        case 'get_canvas_generation': {
          const entry = tasks.get(text(input.taskId, 'taskId')) ?? fail('Generation task not found');
          if (input.includeArtifacts !== undefined && typeof input.includeArtifacts !== 'boolean') fail('includeArtifacts must be boolean');
          return taskResult(entry, input.includeArtifacts === true);
        }
        case 'apply_canvas_generation': {
          confirm(input);
          const entry = tasks.get(text(input.taskId, 'taskId')) ?? fail('Generation task not found');
          if (text(input.boardId, 'boardId') !== entry.task.boardId) fail('Generation result must be imported into its original board');
          if (entry.task.placement === 'imported') return taskResult(entry);
          if (entry.applying || entry.task.status === 'running' || entry.task.status === 'queued') fail('Generation task is still in progress');
          if (!entry.artifacts) fail('No retained generation result is available');
          const controller = new AbortController();
          try { await applyArtifacts(entry, controller, expiresAt); }
          catch (error) { recordFailure(entry, error, controller.signal.aborted || lifetime.signal.aborted); }
          return taskResult(entry);
        }
        case 'cancel_canvas_generation': {
          confirm(input);
          const entry = tasks.get(text(input.taskId, 'taskId')) ?? fail('Generation task not found');
          if (entry.task.status === 'queued' || entry.task.status === 'running') {
            entry.task.status = 'cancelled';
            entry.task.finishedAt = Date.now();
            entry.controller.abort();
            entry.applying?.abort();
            const index = queue.indexOf(entry);
            if (index >= 0) { queue.splice(index, 1); entry.request = undefined; }
          }
          return taskResult(entry);
        }
        default: fail(`Unsupported canvas media operation: ${operation}`);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      clearTimeout(pumpTimer);
      for (const entry of tasks.values()) {
        if (entry.task.status === 'queued' || entry.task.status === 'running') {
          entry.task.status = 'cancelled';
          entry.task.finishedAt = Date.now();
          entry.controller.abort();
        }
        entry.request = undefined;
        entry.applying?.abort();
        releaseResult(entry);
      }
      queue.length = 0;
      tasks.clear();
      requests.clear();
    },
  };
}
