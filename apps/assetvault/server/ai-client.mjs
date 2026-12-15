// AssetVault AI 桥接层：工作台 UI / CLI / MCP 三条入口共用的唯一 HTTP 客户端。
//
// 这里刻意不引入任何第三方依赖：MCP server 常驻在 AI 客户端进程里，多一个依赖就多一处
// 需要安装和升级的地方。所有方法都只做「语义操作 -> 现有 /api 路由」的映射，不复制业务规则。
//
// 三条硬约束（都是从现有服务端代码里读出来的，别凭印象改）：
//  1. 绝大多数 /api 路由要求请求头 x-sfx-local: 1，缺了直接 403。
//  2. 端口会被 listen-port.mjs 回退，真实端口写在 <dataDir>/server-port.json，不能写死 4179。
//  3. 服务端入队接口要求 authorized: true；本客户端统一带上，调用方不必再传授权标志。
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveUserPaths} from './data-dir.mjs';
import {PICTURE_SITES, pictureSiteJobUid, pictureSiteLoginable} from '../src/library/platforms.js';
import {isSocialMediaSite} from '../src/library/short-video-platforms.js';
import {isMusicSite} from '../src/library/music-platforms.js';

const DEFAULT_PORT = 4179;
const LOCAL_HEADER = {'x-sfx-local': '1'};

/** 平台 -> 搜索路由。模型平台统一返回 {models, next, source, warnings}。 */
export const SEARCH_ENDPOINTS = Object.freeze({
  sketchfab: '/api/search',
  artstation: '/api/artstation/search',
  polyhaven: '/api/polyhaven/search',
  polypizza: '/api/polypizza/search',
  kenney: '/api/kenney/search',
  freestylized: '/api/freestylized/search',
  polyfork: '/api/polyfork/search',
  ambientcg: '/api/ambientcg/search',
  civitai: '/api/civitai/search',
});

/** 平台 -> 下载队列的 kind。搜索结果的 model 对象原样传给 /api/downloads/tasks 即可。 */
export const PLATFORM_KINDS = Object.freeze({
  sketchfab: 'sketchfab',
  artstation: 'artstation',
  polyhaven: 'polyhaven',
  polypizza: 'polypizza',
  kenney: 'kenney',
  freestylized: 'freestylized',
  polyfork: 'polyfork',
  ambientcg: 'ambientcg',
  civitai: 'civitai',
});

export const MEDIA_PLATFORMS = new Map(Object.values(PICTURE_SITES).map(site => [site.id, {
  id: site.id,
  label: site.label,
  type: site.kind || 'image',
  kind: site.kind === 'video' || isMusicSite(site.id) || isSocialMediaSite(site.id) ? 'media' : 'images',
  searchable: site.search === true,
  loginAvailable: pictureSiteLoginable(site.id),
  loginFor: site.loginFor || null,
  hosts: site.hosts,
}]));

function mediaPage(platform, value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (!platform.hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) return null;
    if (/\.(?:jpe?g|png|webp|avif|gif|svg|mp4|webm|mov|m4[av]|mp3|flac|ogg|wav|m3u8|mpd)(?:$|\/)/i.test(url.pathname)) return null;
    if ([...url.searchParams.keys()].some(key => /^(?:x-amz-|x-goog-|signature$|sig$|expires$|token$|auth_key$)/i.test(key))) return null;
    return value;
  } catch { return null; }
}

export function mediaDownloadTarget(platform, value, assetType, name, author) {
  const url = mediaPage(platform, value);
  return url ? {uid: pictureSiteJobUid(platform.id, url), platform: platform.id, url, name, author, assetType} : null;
}

export class AVClientError extends Error {
  constructor(message, {status = null, code = 'AV_ERROR', details = null} = {}) {
    super(message);
    this.name = 'AVClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const validPort = p => Number.isInteger(p) && p > 0 && p <= 65535;
const normalizeBase = value => String(value || '').trim().replace(/\/+$/, '');

async function savedPort(env) {
  let dir;
  try {
    dir = resolveUserPaths(env).dataDir;
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(await fs.readFile(path.join(dir, 'server-port.json'), 'utf8'));
    return validPort(parsed?.port) ? parsed.port : null;
  } catch {
    return null;
  }
}

function candidates(env, saved) {
  if (env.AV_BASE_URL) return [normalizeBase(env.AV_BASE_URL)];
  const ports = [];
  for (const raw of [env.AV_PORT, saved, env.SFX_PORT]) {
    const n = Number(raw);
    if (raw !== undefined && raw !== null && raw !== '' && validPort(n)) ports.push(n);
  }
  ports.push(DEFAULT_PORT);
  return [...new Set(ports)].map(port => `http://127.0.0.1:${port}`);
}

const isNetworkError = err =>
  err instanceof AVClientError && err.code === 'NETWORK' ||
  ['TypeError', 'TimeoutError', 'AbortError'].includes(err?.name) && !(err instanceof AVClientError);

/**
 * 创建一个客户端实例。常驻进程（MCP server）应复用同一个实例，端口会在服务重启后自动重新发现。
 * options: {env, fetch, baseUrl, timeoutMs}
 */
export function createClient(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetch || globalThis.fetch;
  const defaultTimeout = options.timeoutMs || 30_000;
  let baseUrl = normalizeBase(options.baseUrl) || null;

  async function discover() {
    if (baseUrl) return baseUrl;
    const urls = candidates(env, await savedPort(env));
    const failures = [];
    for (const url of urls) {
      try {
        const res = await fetchImpl(`${url}/api/health`, {signal: AbortSignal.timeout(1200)});
        if (!res.ok) {
          failures.push(`${url} -> HTTP ${res.status}`);
          continue;
        }
        const info = await res.json();
        // 端口可能被别的程序占着，必须确认对面确实是 AssetVault，而不是随便一个本地服务。
        if (info?.name !== 'assetvault-local-library') {
          failures.push(`${url} -> 不是 AssetVault 服务`);
          continue;
        }
        baseUrl = url;
        return url;
      } catch (err) {
        failures.push(`${url} -> ${err?.message || '连接失败'}`);
      }
    }
    throw new AVClientError(
      '未找到运行中的 AssetVault 服务。请先双击 AssetVault.lnk（或运行 npm run library）启动工作台服务；' +
      '若服务使用自定义端口，可设置 AV_BASE_URL 或 AV_PORT。',
      {code: 'SERVICE_NOT_RUNNING', details: failures},
    );
  }

  // 登录闸门开了以后，CLI / MCP / 脚本这类本机进程不再有「人点过登录」的 cookie，
  // 改用机器令牌（与账号文件同一处，仅本机可读）。ADR-13 把账号提到库外面后，
  // 令牌也跟着搬了；dataDir 那份是给还没升级的老实例留的退路。
  //
  // MCP 由 AI 客户端拉起，不继承开发版启动器设置的 APPDATA/SFX_DATA_DIR，所以不能只认
  // resolveUserPaths() 算出来的那一个目录：开发版实例的令牌在 <repo>/_local/<profile>/accounts，
  // 只读 %APPDATA% 会一直 401「请先登录」。这里把候选按优先级列全，401 时依次换下一个。
  async function tokenFiles() {
    const dirs = [];
    const push = value => { if (value && !dirs.includes(value)) dirs.push(value); };
    if (env.SFX_ACCOUNTS_DIR) push(String(env.SFX_ACCOUNTS_DIR));
    try {
      const paths = resolveUserPaths(env);
      push(paths.accountsDir);
      push(paths.dataDir);
    } catch { /* 路径解析失败时只靠下面的开发版兜底 */ }
    // 开发版把 APPDATA 指到 <repo>/_local/<profile>；仓库就在本文件旁边（server → assetvault → apps → 仓库根），
    // 按最近写入排序兜底。
    const localRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '_local');
    const profiles = [];
    try {
      for (const entry of await fs.readdir(localRoot, {withFileTypes: true})) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(localRoot, entry.name, 'accounts');
        try {
          const stat = await fs.stat(path.join(dir, 'auth-token'));
          profiles.push({dir, at: stat.mtimeMs});
        } catch { /* 这个 profile 没有令牌 */ }
      }
    } catch { /* 没有 _local 目录（安装版）时走前面的候选 */ }
    profiles.sort((a, b) => b.at - a.at).forEach(item => push(item.dir));
    return dirs.map(dir => path.join(dir, 'auth-token'));
  }

  // 首次读取用「在途 Promise」占位：getStatus 之类会并发发多个请求，若只用一个
  // 布尔位，第二个请求会在第一个还没读完时就跳过并裸发，401「请先登录」。
  let tokensLoading = null, tokenIndex = 0;
  function machineTokens() {
    tokensLoading ??= (async () => {
      const tokens = [];
      for (const file of await tokenFiles()) {
        try {
          const value = String(await fs.readFile(file, 'utf8')).trim();
          if (value && !tokens.includes(value)) tokens.push(value);
        } catch { /* 读不到就试下一个 */ }
      }
      return tokens;
    })();
    return tokensLoading;
  }
  async function machineAuth() {
    const tokens = await machineTokens();
    return tokens[tokenIndex] ? {'x-av-token': tokens[tokenIndex]} : {};
  }
  /**
   * 当前令牌被服务拒绝（属于别的实例）时换下一个候选。
   * usedIndex 是这次请求实际用的下标：并发请求（如 getStatus 的三个调用）会同时 401，
   * 只让第一个真正换令牌，其余的跟着重试，避免把候选一下跳过。
   */
  async function rotateToken(usedIndex) {
    const tokens = await machineTokens();
    if (tokenIndex !== usedIndex) return true;
    if (tokenIndex + 1 >= tokens.length) return false;
    tokenIndex += 1;
    return true;
  }

  async function rawRequest(url, pathname, {method, body, timeoutMs, signal}) {
    let res;
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      res = await fetchImpl(url + pathname, {
        method,
        headers: {...LOCAL_HEADER, ...(await machineAuth()), Accept: 'application/json', ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: combined,
      });
    } catch (err) {
      throw new AVClientError(`无法连接 AssetVault 服务（${url}）：${err?.message || err}`, {code: 'NETWORK', details: err?.message});
    }
    const text = await res.text().catch(() => '');
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = {raw: text.slice(0, 500)};
    }
    if (!res.ok) {
      const message = data?.error || `HTTP ${res.status}`;
      throw new AVClientError(`AssetVault 拒绝请求：${message}`, {status: res.status, code: res.status === 403 ? 'FORBIDDEN' : 'HTTP_ERROR', details: data});
    }
    return data;
  }

  /** 统一请求入口：服务重启换了端口、或令牌属于另一个实例时，自动重试。 */
  async function request(pathname, {method = 'GET', body, timeoutMs = defaultTimeout, signal, retryNetwork = true} = {}) {
    for (;;) {
      const url = await discover();
      const usedIndex = tokenIndex;
      try {
        return await rawRequest(url, pathname, {method, body, timeoutMs, signal});
      } catch (err) {
        if (err?.status === 401 && await rotateToken(usedIndex)) continue;
        if (!retryNetwork || !isNetworkError(err) || options.baseUrl) throw err;
        baseUrl = null;
        const next = await discover();
        return rawRequest(next, pathname, {method, body, timeoutMs, signal});
      }
    }
  }

  const post = (pathname, body, opts) => request(pathname, {...opts, method: 'POST', body});
  const get = (pathname, opts) => request(pathname, {...opts, method: 'GET'});

  return {
    /** 当前解析到的服务地址，仅供状态展示 / 排错。 */
    async baseUrl() {
      return discover();
    },
    request,

    async canvasRuntimeStatus() {
      try {
        return await get('/api/canvas-runtime/status',{retryNetwork:false});
      } catch(error) {
        if(error.status===404)return {online:false,unsupported:true};
        throw error;
      }
    },

    callCanvasRuntime(operation, args, {requestId = args?.requestId, signal} = {}) {
      return post('/api/canvas-runtime/call', {operation,args,...(requestId===undefined?{}:{requestId})},
        {timeoutMs:125_000,signal,retryNetwork:false});
    },

    getPlatformSettings() {
      return get('/api/platforms');
    },

    async searchMediaAssets({platform, q, url, limit, refresh}) {
      const site = MEDIA_PLATFORMS.get(platform);
      if (!site) throw new Error(`不支持的媒体平台 ${platform}`);
      q = typeof q === 'string' ? q.trim() : '';
      url = typeof url === 'string' ? url.trim() : '';
      if (Boolean(q) === Boolean(url)) throw new Error('请提供 q 或 url 其中一项');
      if (q && !site.searchable) throw new Error(`${site.label} 需要提供原始页面 URL`);
      if (q && /https?:\/\//i.test(q)) throw new Error('页面链接请传给 url 参数');
      if (url && !mediaPage(site, url)) throw new Error(`${site.label} 需要有效的原始页面 URL`);
      const params = new URLSearchParams({platform, url: url || q, limit: String(limit)});
      if (refresh) params.set('refresh', '1');
      return get(`/api/picture-site/resolve?${params}`, {timeoutMs: 90_000});
    },

    /** 服务版本、能力位、导出目标与服务是否就绪。 */
    async getStatus() {
      const url = await discover();
      const [health, capabilities, targets] = await Promise.allSettled([
        get('/api/health'),
        get('/api/downloads/capabilities'),
        get('/api/exports/targets'),
      ]);
      const value = r => (r.status === 'fulfilled' ? r.value : {error: String(r.reason?.message || r.reason)});
      return {
        baseUrl: url,
        health: value(health),
        capabilities: value(capabilities),
        exportTargets: value(targets),
      };
    },

    /**
     * 统一在线搜索。q 是关键词；filters 里的键原样透传（各平台筛选名不同）；
     * cursor 用于翻页，来自上一次返回的 next。
     */
    async searchAssets({platform = 'sketchfab', q = '', filters = {}, cursor, timeoutMs} = {}) {
      const endpoint = SEARCH_ENDPOINTS[platform];
      if (!endpoint) throw new AVClientError(`不支持的平台 ${platform}，可用：${Object.keys(SEARCH_ENDPOINTS).join(', ')}`, {code: 'BAD_ARGUMENT'});
      if (typeof q !== 'string') throw new AVClientError('关键词 q 必须是字符串', {code: 'BAD_ARGUMENT'});
      if (!filters || typeof filters !== 'object' || Array.isArray(filters)) throw new AVClientError('filters 必须是对象', {code: 'BAD_ARGUMENT'});
      const input = {...filters, q};
      if (cursor !== undefined && cursor !== null && cursor !== '') input.cursor = String(cursor);
      return post(endpoint, input, {timeoutMs});
    },

    /** 按 UID / URL 取详情，复用 /api/scan 的解析链路。 */
    async getAsset({uid, url, ids} = {}) {
      const input = Array.isArray(ids) ? {ids} : uid ? {ids: [String(uid)]} : url ? {url: String(url)} : null;
      if (!input) throw new AVClientError('需要 uid、url 或 ids 之一', {code: 'BAD_ARGUMENT'});
      return post('/api/scan', input);
    },

    /**
     * 把搜索结果加入后台下载队列。立即返回 {added, duplicates, opened}，不等待下载完成。
     * 不向调用方要授权标志；服务端仍要求 authorized: true，由这里统一带上。
     */
    async enqueueDownload({models, kind = 'sketchfab', options, folder, force, openInBlender} = {}) {
      if (!Array.isArray(models) || !models.length) throw new AVClientError('models 必须是非空数组', {code: 'BAD_ARGUMENT'});
      const input = {models, kind, authorized: true};
      if (options !== undefined) input.options = options;
      if (folder !== undefined) input.folder = folder;
      if (force !== undefined) input.force = force === true;
      if (openInBlender !== undefined) input.openInBlender = openInBlender === true;
      return post('/api/downloads/tasks', input);
    },

    /** 下载队列快照（含全部任务原始字段）。 */
    async getJobs() {
      return get('/api/downloads');
    },

    async manageJob({action, ids} = {}) {
      if (!['cancel', 'retry', 'hold', 'resume', 'remove'].includes(action)) throw new AVClientError(`不支持的任务操作 ${action}`, {code: 'BAD_ARGUMENT'});
      if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw new AVClientError('ids 必须是 1–500 个任务 ID', {code: 'BAD_ARGUMENT'});
      return post('/api/downloads/actions', {action, ids});
    },

    /** 浏览器本地存储里的模型库 / 收藏 / 设置。 */
    async listLibrary() {
      return get('/api/library-state');
    },

    /** 磁盘上的素材包索引（不含已登记为下载任务的条目）。 */
    async scanLibrary({force = false} = {}) {
      return post(`/api/library/scan${force ? '?force=1' : ''}`, {}, {timeoutMs: 120_000});
    },

    /** 把已保存的任务送进当前 Blender 场景。 */
    async sendToBlender({jobId} = {}) {
      if (!jobId) throw new AVClientError('需要 jobId', {code: 'BAD_ARGUMENT'});
      return post(`/api/downloads/tasks/${encodeURIComponent(jobId)}/send-blender`, {});
    },

    /** 资产库检索（阶段 2~4）：与前端 /api/library/assets 同一套查询语义，按页返回完整 model。 */
    async queryLibrary(input = {}) {
      return post('/api/library/assets', {
        q: input.q === undefined ? '' : String(input.q),
        filters: input.filters && typeof input.filters === 'object' && !Array.isArray(input.filters) ? input.filters : {},
        ...(input.sort ? {sort: String(input.sort)} : {}),
        ...(input.sortOrder ? {sortOrder: String(input.sortOrder)} : {}),
        ...(input.limit !== undefined ? {limit: Number(input.limit)} : {}),
        ...(input.offset !== undefined ? {offset: Number(input.offset)} : {}),
        uidScope: 'page',
      });
    },

    /** 语义检索（ADR-15）：按自然语言描述找资产，不需要精确关键词。 */
    async semanticSearch({q, limit} = {}) {
      const query = String(q ?? '').trim();
      if (!query) throw new AVClientError('需要查询词 q', {code: 'BAD_ARGUMENT'});
      const size = Math.min(50, Math.max(1, Number(limit) || 12));
      return get(`/api/library/semantic/search?q=${encodeURIComponent(query)}&limit=${size}`);
    },

    /**
     * 在线图片站搜索（与工作台「采集」共用同一套适配器）。
     * platform 省略或传 all 时并行搜所有已启用的图片站，结果按 uid 去重。
     */
    async searchImages({platform = 'all', q, limit, cursor, media = 'image'} = {}) {
      const query = String(q ?? '').trim();
      if (!query) throw new AVClientError('需要关键词 q', {code: 'BAD_ARGUMENT'});
      return post('/api/collect/search', {
        platform: String(platform || 'all'),
        query,
        media: media === 'video' ? 'video' : 'image',
        limit: Math.min(60, Math.max(1, Number(limit) || 12)),
        ...(cursor ? {cursor: String(cursor)} : {}),
      }, {timeoutMs: 60_000});
    },

    /**
     * 读取图片字节并转 base64，供 MCP 以 image 内容块回传给客户端。
     * 相对路径（/api/local/thumb…）走本机服务并带机器令牌；远程 CDN 地址不带任何本机凭证。
     */
    async fetchImage(target, {maxBytes = 1_500_000} = {}) {
      const url = String(target || '').trim();
      if (!url) throw new AVClientError('需要图片地址', {code: 'BAD_ARGUMENT'});
      const remote = /^https?:\/\//i.test(url);
      for (;;) {
        const full = remote ? url : (await discover()) + url;
        const usedIndex = tokenIndex;
        let res;
        try {
          res = await fetchImpl(full, {
            headers: remote ? {} : {...LOCAL_HEADER, ...(await machineAuth())},
            signal: AbortSignal.timeout(defaultTimeout),
          });
        } catch (err) {
          throw new AVClientError(`无法读取图片：${err?.message || err}`, {code: 'NETWORK'});
        }
        if (res.status === 401 && !remote && await rotateToken(usedIndex)) continue;
        if (!res.ok) throw new AVClientError(`读取图片失败：HTTP ${res.status}`, {status: res.status, code: 'HTTP_ERROR'});
        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.byteLength > maxBytes) {
          throw new AVClientError(`图片超过 ${Math.round(maxBytes / 1024)} KB，已跳过`, {code: 'BAD_ARGUMENT'});
        }
        return {
          data: buffer.toString('base64'),
          mimeType: String(res.headers.get('content-type') || '').split(';')[0] || 'image/png',
          bytes: buffer.byteLength,
        };
      }
    },

    async readCanvasProject() {
      const document=await get('/api/library/artflow-board');
      if(document?.format!=='artflow-project'||document.version!==2||!['boards','nodes','assets'].every(key=>Array.isArray(document[key])))throw new AVClientError('画布存档不可用，请确认 Arvimo 服务版本', {code:'BAD_RESPONSE'});
      return document;
    },
    async saveCanvasProject(input) {
      const result=await request('/api/library/artflow-board',{method:'PUT',body:input});
      if(result?.ok!==true||!result.document)throw new AVClientError('画布保存未成功', {code:'BAD_RESPONSE'});
      return result.document;
    },

    /** 合集（含智能合集）：服务端返回 parentId / assetCount / smart 规则。 */
    async listCollections() { return get('/api/library/collections'); },
    async saveCollection(board) { return post('/api/library/collections', board); },
    async saveSmartCollection(rule) { return post('/api/library/smart-collections', rule); },
    async deleteCollection(id) {
      return request(`/api/library/collections?id=${encodeURIComponent(String(id))}`, {method: 'DELETE'});
    },
    async setCollectionItems({id, uids, action}) {
      return post('/api/library/collections/items', {id, uids, action});
    },

    /** 集合语义写入：批量打标 / 改评分 / 收藏 / 备注，只动受影响的资产。 */
    async mutateTags(ops) { return post('/api/library/tags/mutate', {ops}); },

    /**
     * 整理动作总入口：/api/library/file-organize/action 本来就是一个多动作端点，
     * 前端的「整理文件夹 / 标签词表 / 分类规则 / 打标队列 / 缓存 / 位置迁移」全从这里走。
     * 这里不做语义翻译，原样透传，避免 MCP 侧再造一套参数。
     */
    async organize(input = {}) {
      return post('/api/library/file-organize/action', input, {timeoutMs: 180_000});
    },

    /** 删掉本地资产文件（按 uid 或 root+rel）。服务端只删自己管得着的目录内的文件。 */
    async deleteAsset(input = {}) {
      return post('/api/library/delete', input, {timeoutMs: 60_000});
    },

    /** 资产库体检报告；传 repair 则按 kinds 修复锚点 / 重复记录。 */
    async libraryAudit({repair = false, kinds} = {}) {
      if (!repair) return get('/api/library/audit', {timeoutMs: 120_000});
      const wanted = Array.isArray(kinds) && kinds.length ? kinds : ['anchors', 'duplicates'];
      return post('/api/library/audit', {kinds: wanted}, {timeoutMs: 300_000});
    },

    /** 导入目录（整理的作用域）：整理 / 扫描 / 删除都只认这里登记过的根。 */
    async listImportRoots() {
      return get('/api/library/import-roots');
    },

    /**
     * 登记 / 移除 / 换根。add 会顺带扫一遍该目录（图片图集自动补身份），所以给足超时。
     * 服务端只接受本机同源调用，request() 已经带了 x-sfx-local 与机器令牌。
     */
    async manageImportRoots({action = 'add', folder, from, to} = {}) {
      if (!['add', 'remove', 'relink'].includes(action)) {
        throw new AVClientError(`不支持的动作 ${action}，可用 add / remove / relink`, {code: 'BAD_ARGUMENT'});
      }
      if (action === 'relink' ? !from || !to : !folder) {
        throw new AVClientError(action === 'relink' ? 'relink 需要 from 与 to' : `${action} 需要 folder`, {code: 'BAD_ARGUMENT'});
      }
      return post('/api/library/import-roots', {action, folder, from, to}, {timeoutMs: 180_000});
    },

    async exportTargets() {
      return get('/api/exports/targets');
    },
  };
}

/** 便捷入口：一次性调用（CLI 每次都是一个新进程）。 */
export const client = () => createClient();
