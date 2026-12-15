// 框选词框内的远程素材搜索：本地资产库（FTS 关键词 + 语义向量）+ 在线平台 feed。
//
// 画布 iframe 与资产库服务同源（嵌入模式下由 assetvault 的 /api 托管），直接 fetch 本机端点；
// 独立运行（无宿主服务、fetch 失败）时各路静默返回空数组，不影响画布原有框选整理。
//
// 档位规则与宿主 src/library/image-src.js 的 sizedThumbSrc 对齐：远端图床走 /api/image 代理，
// 同源端点按 pw 出档，blob:/data: 原样直出。画布 LOD 按 src/thumbnailSrc/mediumSrc/originalSrc 选档。

export interface RemoteAsset {
    /** 去重键：优先 uid，缺省用 src。 */
    id: string;
    uid?: string;
    name: string;
    tags: string[];
    /** 标准档（≤1024），画布 href 用它。 */
    src: string;
    thumbnailSrc?: string;
    mediumSrc?: string;
    originalSrc?: string;
    pixelWidth?: number;
    pixelHeight?: number;
    kind: 'image' | 'video' | 'audio';
    mimeType?: string;
    source: 'library' | 'semantic' | 'online';
}

const SAME_ORIGIN = /^\/(?!\/)/;
const INLINE = /^(?:blob:|data:)/i;

/** 端口宿主 sizedThumbSrc：远端套 /api/image?url=&pw=，同源端点覆盖 pw，内联原样返回。 */
export function sizedThumbSrc(raw: string, width: number, { full = false } = {}): string {
    const url = String(raw || '').trim();
    if (!url) return '';
    if (INLINE.test(url)) return url;
    if (SAME_ORIGIN.test(url)) {
        try {
            const u = new URL(url, 'http://av.local');
            if (u.pathname === '/api/local/thumb') {
                if (full) {
                    u.searchParams.set('full', '1');
                } else {
                    u.searchParams.delete('full');
                    u.searchParams.delete('purpose');
                    u.searchParams.delete('w');
                    u.searchParams.set('pw', String(Math.round(width)));
                }
                return u.pathname + u.search;
            }
            if (u.pathname === '/api/image' && u.searchParams.get('url')) {
                if (full) {
                    u.searchParams.delete('pw');
                    u.searchParams.delete('card');
                    u.searchParams.set('full', '1');
                } else {
                    u.searchParams.delete('full');
                    u.searchParams.delete('card');
                    u.searchParams.delete('w');
                    u.searchParams.set('pw', String(Math.round(width)));
                }
                return u.pathname + u.search;
            }
            // 本地原图端点没有按宽度出图能力，折算到 thumb 的按档端点。
            if (u.pathname === '/api/local/file') {
                if (full) return url;
                const root = u.searchParams.get('root');
                const rel = u.searchParams.get('rel');
                if (!root || !rel) return url;
                const query = new URLSearchParams({ root, rel, pw: String(Math.round(width)) });
                return '/api/local/thumb?' + query.toString();
            }
            return url;
        } catch {
            return url;
        }
    }
    const params = [`url=${encodeURIComponent(url)}`];
    if (full) params.push('full=1');
    else params.push(`pw=${Math.round(width)}`);
    return `/api/image?${params.join('&')}`;
}

/** 统一把一张来源拆成四档，缺省尺寸留给调用方探测。 */
function tiersOf(base: string): Pick<RemoteAsset, 'src' | 'thumbnailSrc' | 'mediumSrc' | 'originalSrc'> {
    return {
        src: sizedThumbSrc(base, 1024),
        thumbnailSrc: sizedThumbSrc(base, 256),
        mediumSrc: sizedThumbSrc(base, 512),
        originalSrc: sizedThumbSrc(base, 256, { full: true }),
    };
}

const LOCAL_HEADERS = { 'x-sfx-local': '1' } as Record<string, string>;

/** 单路检索的诊断结果：ok=false 时 status/note 说明到底卡在哪一步。 */
export interface RemoteSourceReport {
    ok: boolean;
    status: number | null;
    count: number;
    note?: string;
}

export interface RemoteSearchReport {
    library: RemoteSourceReport;
    semantic: RemoteSourceReport;
    online: RemoteSourceReport;
}

let lastReport: RemoteSearchReport | null = null;

/** 上一次三路检索的诊断（UI 用它区分「真的没有」和「请求失败」）。 */
export function getLastRemoteReport(): RemoteSearchReport | null {
    return lastReport;
}

interface JsonResult<T> {
    ok: boolean;
    status: number | null;
    data: T | null;
    note?: string;
}

async function getJson<T>(
    url: string,
    init?: RequestInit,
    signal?: AbortSignal,
    timeoutMs = 12000,
): Promise<JsonResult<T>> {
    try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), timeoutMs);
        signal?.addEventListener('abort', () => controller.abort(), { once: true });
        const response = await fetch(url, {
            ...init,
            headers: { ...LOCAL_HEADERS, ...(init?.headers || {}) },
            signal: controller.signal,
        });
        window.clearTimeout(timer);
        if (!response.ok) {
            // 401/403 = 画布没有拿到宿主会话；404 = 端点不存在（画布被单独打开）；
            // 其余按服务端错误处理。这几种都必须能传到 UI，否则用户只看到「没有素材」。
            return { ok: false, status: response.status, data: null };
        }
        return { ok: true, status: response.status, data: (await response.json()) as T };
    } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError';
        return { ok: false, status: null, data: null, note: aborted ? 'timeout' : 'network' };
    }
}

interface LibraryRow {
    uid?: string;
    name?: string;
    thumbnail?: string;
    url?: string;
    tags?: string[];
    width?: number;
    height?: number;
    probe?: { width?: number; height?: number };
}

function rowToAsset(row: LibraryRow, source: RemoteAsset['source']): RemoteAsset | null {
    const base = String(row.thumbnail || row.url || '').trim();
    if (!base) return null;
    const width = Number(row.probe?.width || row.width) || 0;
    const height = Number(row.probe?.height || row.height) || 0;
    return {
        id: row.uid || base,
        uid: row.uid || undefined,
        name: String(row.name || '未命名资产').slice(0, 120),
        tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
        kind: 'image',
        source,
        ...tiersOf(base),
        ...(width > 0 && height > 0 ? { pixelWidth: width, pixelHeight: height } : {}),
    };
}

async function queryLocal(
    q: string,
    limit: number,
    signal?: AbortSignal,
    offset = 0,
): Promise<{ assets: RemoteAsset[]; report: RemoteSourceReport }> {
    const term = q.trim();
    if (!term) return { assets: [], report: { ok: false, status: null, count: 0, note: 'empty' } };
    const params: Record<string, string> = { q: term, limit: String(limit) };
    if (offset > 0) params.offset = String(offset);
    const result = await getJson<{ items?: LibraryRow[] }>(
        `/api/library/assets?${new URLSearchParams(params).toString()}`,
        undefined,
        signal,
    );
    const items = result.data?.items || [];
    return {
        assets: items.map(row => rowToAsset(row, 'library')).filter((a): a is RemoteAsset => !!a),
        report: { ok: result.ok, status: result.status, count: items.length, ...(result.note ? { note: result.note } : {}) },
    };
}

/** 本地资产库 FTS 关键词检索：GET /api/library/assets?q=。 */
export async function searchLocalLibrary(q: string, limit = 24, signal?: AbortSignal): Promise<RemoteAsset[]> {
    return (await queryLocal(q, limit, signal)).assets;
}

async function querySemantic(
    q: string,
    limit: number,
    signal?: AbortSignal,
): Promise<{ assets: RemoteAsset[]; report: RemoteSourceReport }> {
    const term = q.trim();
    if (!term) return { assets: [], report: { ok: false, status: null, count: 0, note: 'empty' } };
    const result = await getJson<{ items?: LibraryRow[] }>(
        `/api/library/semantic/search?${new URLSearchParams({ q: term, limit: String(limit) }).toString()}`,
        undefined,
        signal,
    );
    const items = result.data?.items || [];
    return {
        assets: items.map(row => rowToAsset(row, 'semantic')).filter((a): a is RemoteAsset => !!a),
        report: { ok: result.ok, status: result.status, count: items.length, ...(result.note ? { note: result.note } : {}) },
    };
}

/** 语义向量检索：GET /api/library/semantic/search?q=。索引未建或未配置时静默为空。 */
export async function searchSemantic(q: string, limit = 16, signal?: AbortSignal): Promise<RemoteAsset[]> {
    return (await querySemantic(q, limit, signal)).assets;
}

/**
 * 在线平台的中文→英文别名（与资产库 src/library/search-options.js 的 aliases 同源）：
 * Sketchfab 等平台以英文索引为主，直接拿中文 q 去查会返回一堆无关结果。
 */
const PLATFORM_ALIASES: Record<string, string> = {
    机器人: 'robot', 汽车: 'car', 建筑: 'architecture', 人物: 'character', 角色: 'character',
    科幻头盔: 'sci fi helmet', 头盔: 'helmet', 家具: 'furniture', 椅子: 'chair', 房子: 'house',
    树木: 'tree', 动物: 'animal', 武器: 'weapon', 飞船: 'spaceship', 城市: 'city', 龙: 'dragon',
    猫: 'cat', 狗: 'dog', 牛奶: 'milk', 食品: 'food', 食物: 'food', 饮料: 'drink',
    植物: 'plant', 花: 'flower', 树: 'tree', 蛋: 'egg', 咖啡: 'coffee', 面包: 'bread',
    枪: 'gun', 剑: 'sword', 坦克: 'tank', 飞机: 'plane', 船: 'boat', 骷髅: 'skull',
    蘑菇: 'mushroom', 宝箱: 'treasure', 宝石: 'gem', 石头: 'rock', 山: 'mountain',
    猪: 'pig', 小猪: 'pig', 野猪: 'boar', 羊: 'sheep', 牛: 'cow', 马: 'horse', 兔子: 'rabbit',
    鸟: 'bird', 鱼: 'fish', 熊: 'bear', 狐狸: 'fox', 狼: 'wolf', 猴子: 'monkey', 老虎: 'tiger',
    狮子: 'lion', 大象: 'elephant', 熊猫: 'panda', 恐龙: 'dinosaur', 鸡: 'chicken', 鸭子: 'duck',
    南瓜: 'pumpkin', 苹果: 'apple', 香蕉: 'banana', 蛋糕: 'cake',
};

/** 在线平台用的检索词：有别名用别名，否则用原词。 */
export function platformQuery(q: string): string {
    const term = q.trim();
    return PLATFORM_ALIASES[term] || term;
}

/** 关键词是否在名称/标签里命中（英文别名也算命中）——在线结果必须先过这道关。 */
export function matchesKeyword(name: string, tags: string[], q: string): boolean {
    const tokens = [q.trim().toLowerCase(), platformQuery(q).toLowerCase()]
        .filter(Boolean)
        .flatMap(token => token.split(/[\s,，、]+/))
        // 中文单字（猪/牛/羊）本身就是完整词，不能被「至少两个字符」的规则筛掉。
        .filter(token => token.length >= 2 || /[\u4e00-\u9fa5]/.test(token));
    if (!tokens.length) return false;
    const haystack = [name, ...(tags || [])].join(' ').toLowerCase();
    return tokens.some(token => haystack.includes(token));
}

/** 素材与关键词的相关度（0 表示不相关）：命中名称/标签/平台别名即算相关。 */
export function remoteRelevance(asset: { name: string; tags?: string[] }, q: string): number {
    return matchesKeyword(asset.name, asset.tags || [], q) ? 1 : 0;
}

interface OnlineModel {
    uid?: string;
    name?: string;
    thumbnail?: string;
    url?: string;
    tags?: string[];
    width?: number;
    height?: number;
}

/**
 * 在线平台分页游标：`/api/search` 会在响应里回一个不透明的 `next`（就是平台自己的下一页
 * URL）。把它原样带回下一次请求的 `cursor` 才能拿到**新的一批**结果；否则同词重查永远
 * 是首页那 24 条，框里已经排满了，点「＋」自然就「没有更多」。
 */
let lastOnlineCursor: string | null = null;

/** 上一次在线检索返回的下一页游标（没有更多页时为 null）。 */
export function getLastOnlineCursor(): string | null {
    return lastOnlineCursor;
}

async function queryOnline(
    q: string,
    limit: number,
    signal?: AbortSignal,
    cursor?: string | null,
): Promise<{ assets: RemoteAsset[]; report: RemoteSourceReport; next: string | null }> {
    const term = q.trim();
    if (!term) return { assets: [], report: { ok: false, status: null, count: 0, note: 'empty' }, next: null };
    // 用平台语言检索（中文词先过别名表），否则平台会把中文当成无关词返回默认榜单。
    // 在线检索要回源 Sketchfab，冷启动经常 10s 以上，超时给足，别让客户端先放弃。
    const payload: Record<string, string> = { q: platformQuery(term) };
    if (cursor) payload.cursor = cursor;
    const result = await getJson<{ models?: OnlineModel[]; next?: string | null }>(
        '/api/search',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        },
        signal,
        30000,
    );
    const models = result.data?.models || [];
    const assets = models
        // 平台在关键词无命中时会回落到热门/精选，那批结果与关键词无关，这里直接丢掉。
        .filter(model => matchesKeyword(String(model.name || ''), Array.isArray(model.tags) ? model.tags.map(String) : [], term))
        .slice(0, limit)
        .map((model): RemoteAsset | null => {
            const base = String(model.thumbnail || '').trim();
            if (!base) return null;
            const width = Number(model.width) || 0;
            const height = Number(model.height) || 0;
            return {
                id: model.uid || base,
                uid: model.uid || undefined,
                name: String(model.name || '在线资产').slice(0, 120),
                tags: Array.isArray(model.tags) ? model.tags.map(String) : [],
                kind: 'image',
                source: 'online',
                ...tiersOf(base),
                ...(width > 0 && height > 0 ? { pixelWidth: width, pixelHeight: height } : {}),
            };
        })
        .filter((a): a is RemoteAsset => !!a);
    const next = typeof result.data?.next === 'string' && result.data.next ? result.data.next : null;
    return {
        assets,
        // 在线源记「命中数」而不是原始返回数：回落的热门榜不算数。
        report: { ok: result.ok, status: result.status, count: assets.length, ...(result.note ? { note: result.note } : {}) },
        next,
    };
}

/** 在线平台 feed：POST /api/search（Sketchfab 等模型/图站聚合），缩略图作为参考卡落画布。 */
export async function searchOnlineFeed(q: string, limit = 24, signal?: AbortSignal): Promise<RemoteAsset[]> {
    return (await queryOnline(q, limit, signal)).assets;
}

export interface RemoteSearchPageOptions {
    /** 本地库分页偏移（在线走 cursor）。 */
    offset?: number;
    /** 上一次 getLastOnlineCursor() 拿到的下一页游标。 */
    cursor?: string | null;
}

/**
 * 合并两路可信来源：本地库 FTS（服务端按关键词筛过）+ 在线平台（本地再按关键词复核）。
 *
 * 语义向量检索（/api/library/semantic/search）**不参与**：它按向量近邻返回，实测「dog」
 * 会给出 wrench_elven_arch、涂鸦、街景这类毫无关系的图（索引里是 SD 提示词文件名），
 * 放进框里就是脏数据。留在 searchSemantic() 里供别处显式调用。
 * 诊断留在 getLastRemoteReport()，下一页游标留在 getLastOnlineCursor()。
 */
export async function searchRemoteAssets(
    q: string,
    signal?: AbortSignal,
    { offset = 0, cursor = null }: RemoteSearchPageOptions = {},
): Promise<RemoteAsset[]> {
    const [library, online] = await Promise.all([
        queryLocal(q, 48, signal, offset),
        queryOnline(q, 48, signal, cursor),
    ]);
    lastOnlineCursor = online.next;
    lastReport = {
        library: library.report,
        semantic: { ok: true, status: null, count: 0, note: 'skipped' },
        online: online.report,
    };
    const seen = new Set<string>();
    const out: RemoteAsset[] = [];
    for (const asset of [...library.assets, ...online.assets]) {
        const key = asset.uid || asset.src;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(asset);
    }
    const merged = out.slice(0, 48);
    // 在线 feed 通常不返回尺寸：用缩略图探测真实宽高，否则布局只能按方图预留格子，
    // 横图在格子里 letterbox，视觉行距会被撑得很大。探测失败保留缺省尺寸。
    await Promise.all(merged.map(ensureDimensions));
    return merged;
}

const dimensionCache = new Map<string, { width: number; height: number }>();

function probeImageDimensions(src: string, timeoutMs = 4000): Promise<{ width: number; height: number } | null> {
    const cached = dimensionCache.get(src);
    if (cached) return Promise.resolve(cached);
    return new Promise(resolve => {
        if (typeof Image === 'undefined') return resolve(null);
        const img = new Image();
        const timer = window.setTimeout(() => {
            img.onload = null;
            img.onerror = null;
            resolve(null);
        }, timeoutMs);
        img.onload = () => {
            window.clearTimeout(timer);
            const dims = img.naturalWidth > 0 && img.naturalHeight > 0
                ? { width: img.naturalWidth, height: img.naturalHeight }
                : null;
            if (dims) dimensionCache.set(src, dims);
            resolve(dims);
        };
        img.onerror = () => { window.clearTimeout(timer); resolve(null); };
        img.src = src;
    });
}

/** 缺尺寸的素材就地补全（用缩略图档即可，比例与原图一致）。 */
export async function ensureDimensions(asset: RemoteAsset): Promise<RemoteAsset> {
    if (asset.pixelWidth && asset.pixelHeight) return asset;
    const dims = await probeImageDimensions(asset.thumbnailSrc || asset.src);
    if (dims) {
        asset.pixelWidth = dims.width;
        asset.pixelHeight = dims.height;
    }
    return asset;
}

/**
 * 图片身份：把 /api/image?url=...&pw=1024 这种代理地址还原成「源站+路径」，忽略档位参数。
 * 同一个模型从本地库与在线 feed 两条路进来时 uid 未必相同，但缩略图指向同一个 CDN 文件，
 * 用这个身份才去得掉重复。
 */
export function imageIdentity(src: string): string {
    const raw = String(src || '').trim();
    if (!raw) return '';
    try {
        const u = new URL(raw, 'http://av.local');
        if (u.pathname === '/api/image') {
            const inner = u.searchParams.get('url');
            if (inner) {
                const iu = new URL(inner);
                return `${iu.host}${iu.pathname}`.toLowerCase();
            }
        }
        // 本地文件端点：root+rel 才是身份，pw/full 只是出图档位；不能只取 pathname，
        // 否则所有本地图都会变成同一个身份（一条 lib 里只剩一张能加进来）。
        if (u.pathname === '/api/local/file' || u.pathname === '/api/local/thumb') {
            const root = u.searchParams.get('root') || '';
            const rel = u.searchParams.get('rel') || '';
            return `${u.pathname}?${root}|${rel}`.toLowerCase();
        }
        u.searchParams.delete('pw');
        return `${u.host}${u.pathname}${u.search}`.toLowerCase();
    } catch {
        return raw.toLowerCase();
    }
}

export interface AssetIdentity {
    uid?: string;
    name?: string;
    src?: string;
    thumbnailSrc?: string;
}

/** 一条素材的去重键（uid / 图片身份 / 名称，任一命中即视为同一素材）。 */
export function assetKeys(asset: AssetIdentity): string[] {
    const keys: string[] = [];
    if (asset.uid) keys.push(`uid:${asset.uid}`);
    const img = imageIdentity(asset.src || asset.thumbnailSrc || '');
    if (img) keys.push(`img:${img}`);
    const name = String(asset.name || '').trim().toLowerCase();
    if (name) keys.push(`name:${name}`);
    return keys;
}

/** 画布元素那边的同一套键（assetRef.uid / href / 名称），两套键要能互相命中。 */
export function elementKeys(el: { assetRef?: { uid?: string; src?: string }; href?: string; name?: string }): string[] {
    const keys: string[] = [];
    if (el.assetRef?.uid) keys.push(`uid:${el.assetRef.uid}`);
    const img = imageIdentity(el.href || el.assetRef?.src || '');
    if (img) keys.push(`img:${img}`);
    const name = String(el.name || '').trim().toLowerCase();
    if (name) keys.push(`name:${name}`);
    return keys;
}
