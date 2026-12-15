// AssetVault MCP server（stdio / JSON-RPC 2.0，零第三方依赖）。
//
// 为什么自己实现协议而不是装 SDK：这个仓库运行时依赖为零，MCP server 会被 AI 客户端拉起并
// 常驻，多一个 npm 包就多一处安装失败点。stdio 传输本身就是「一行一个 JSON」，握手、工具
// 列举、工具调用、资源读取加起来不到百行，不值得为此引入依赖树。
//
// 关键设计：
//  - 暴露语义化工具，不把 /api 路由 1:1 映射进工具列表。
//  - 检索类工具（search_library / semantic_search / search_images）传 images: true 时把命中的图片作为
//    MCP image 内容块回传，客户端才能直接展示或转发，而不是只拿到一个本地路径。
//  - 搜索结果在常驻进程里缓存，返回给模型的是紧凑摘要 + handle；入队时用 handle 换回完整
//    model 对象，避免把大段原始 JSON 塞进对话。这正是「长驻有状态」相对 CLI 的优势。
//  - 下载一律立即返回任务 ID，不阻塞等待（转换可能跑 30 分钟，客户端会超时）。
//  - 所有日志只写 stderr，stdout 是协议通道，绝不污染。
import readline from 'node:readline';
import {CANVAS_TOOLS,createCanvasHandlers} from './canvas-mcp.mjs';
import {CANVAS_RUNTIME_TOOLS,createCanvasRuntimeHandlers,canvasPreviewContent} from './canvas-runtime-mcp.mjs';
import {createClient, SEARCH_ENDPOINTS, PLATFORM_KINDS, MEDIA_PLATFORMS, mediaDownloadTarget} from './ai-client.mjs';

const SERVER_INFO = {name: 'arvimo', version: '1.2.0'};
const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const LATEST_PROTOCOL = SUPPORTED_PROTOCOLS.at(-1);
const client = createClient();

const searchCache = new Map(); // batchId -> {platform, kind, models, q, createdAt}
const mediaCache = new Map();
const jobCache = new Map();    // jobId   -> 原始任务对象
let searchSeq = 0;
let mediaSeq = 0;
const MAX_CACHE = 12;
const MAX_MEDIA_ITEMS = 96;
const MAX_MEDIA_WINDOW = 6000;

const say = message => process.stdout.write(JSON.stringify(message) + '\n');
const log = message => process.stderr.write(`[assetvault-mcp] ${message}\n`);
const ok = (id, result) => say({jsonrpc: '2.0', id, result});
const fail = (id, code, message, data) => say({jsonrpc: '2.0', id, error: {code, message, ...(data === undefined ? {} : {data})}});

const readOnly = {readOnlyHint: true, destructiveHint: false, openWorldHint: true};

const TOOLS = [
  ...CANVAS_TOOLS,
  ...CANVAS_RUNTIME_TOOLS,
  {
    name: 'get_capabilities',
    description: '检查 AssetVault 本地服务是否在运行、版本号、能力位、可用导出目标。开始工作前先调用一次；若报服务未启动，请让用户双击 AssetVault.lnk 启动工作台，不要自行启动第二个服务实例。',
    inputSchema: {type: 'object', properties: {}},
    annotations: {...readOnly, openWorldHint: false},
  },
  {
    name: 'search_assets',
    description: `在 ${Object.keys(SEARCH_ENDPOINTS).length} 个模型平台在线搜索。返回 sN:i 句柄供 enqueue_download 使用。翻页时把 next 作为 cursor。`,
    inputSchema: {
      type: 'object',
      properties: {
        q: {type: 'string', description: '关键词，英文命中率通常更高。中文按原文提交，不自动翻译。'},
        platform: {type: 'string', enum: Object.keys(SEARCH_ENDPOINTS), description: '默认 sketchfab'},
        filters: {type: 'object', description: '平台专属筛选，原样透传。Sketchfab 支持 sort(relevance/popular/newest/views)、category、downloadable、animated、staffpicked；其他平台用各自的参数。'},
        cursor: {type: 'string', description: '翻页游标，取上一次返回的 next'},
        limit: {type: 'integer', minimum: 1, maximum: 24, description: '返回条数，默认 12'},
      },
    },
    annotations: readOnly,
  },
  {
    name: 'list_media_platforms',
    description: '按图片、视频、音频列出媒体平台及其启用、关键词搜索、登录与配置状态。',
    inputSchema: {type: 'object', properties: {}},
    annotations: {...readOnly, openWorldHint: false},
  },
  {
    name: 'search_media_assets',
    description: '按关键词或原始页面 URL 查找媒体。返回 mN:i 单项句柄及适用时的 mN 图片集合句柄，供 enqueue_download 使用。翻页时保留原查询并把 next 作为 cursor。',
    inputSchema: {
      type: 'object',
      properties: {
        platform: {type: 'string', enum: [...MEDIA_PLATFORMS.keys()]},
        q: {type: 'string'},
        url: {type: 'string'},
        cursor: {type: 'string'},
        limit: {type: 'integer', minimum: 1, maximum: 24},
        refresh: {type: 'boolean'},
      },
      required: ['platform'],
      oneOf: [{required: ['q']}, {required: ['url']}],
    },
    annotations: readOnly,
  },
  {
    name: 'get_asset',
    description: '按模型 UID 或页面 URL 读取详情（名称、作者、许可证、是否可下载、标签等）。也可传 ids 批量读取。',
    inputSchema: {
      type: 'object',
      properties: {
        uid: {type: 'string', description: '32 位模型 UID'},
        url: {type: 'string', description: 'Sketchfab 模型页 / 合集 / 作者页，或含模型链接的普通网页'},
        ids: {type: 'array', items: {type: 'string'}, description: '批量 UID，最多 500 个'},
      },
    },
    annotations: readOnly,
  },
  {
    name: 'enqueue_download',
    description: '把资产加入后台下载队列，立即返回任务 ID，不等待下载完成。之后用 get_jobs 查进度。不同平台的资产要分批调用。',
    inputSchema: {
      type: 'object',
      properties: {
        handles: {type: 'array', items: {type: 'string'}, description: '模型 sN:i、媒体 mN:i 或图片集合 mN。同一次调用须使用同一平台与任务类型。'},
        models: {type: 'array', items: {type: 'object'}, description: '无句柄时可提交完整模型对象数组。媒体仅接受搜索句柄。'},
        kind: {type: 'string', enum: Object.values(PLATFORM_KINDS), description: '仅当直接传 models 时需要；用 handles 时自动推断'},
        options: {type: 'object', description: '导出参数，如 {output:"zip",format:"glb",maxTextureEdge:2048}'},
        folder: {type: 'string', description: '本批次保存目录，须为本机绝对路径'},
        force: {type: 'boolean', description: '已存在成功文件时是否仍然再下一份'},
        openInBlender: {type: 'boolean', description: '下载完成后自动发送到 Blender'},
      },
    },
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: true},
  },
  {
    name: 'get_jobs',
    description: '读取后台下载队列。默认返回紧凑摘要；传 jobId 返回该任务的完整详情（含路径、SHA-256 与最近日志）。任务状态包括 queued/held/running/transferring/validating/saving/saved/failed/cancelled/interrupted。',
    inputSchema: {
      type: 'object',
      properties: {
        state: {type: 'string', description: '按状态过滤'},
        jobId: {type: 'string', description: '只看某一个任务，返回完整字段'},
        limit: {type: 'integer', minimum: 1, maximum: 100, description: '默认 20'},
      },
    },
    annotations: {...readOnly, openWorldHint: false},
  },
  {
    name: 'manage_job',
    description: '对下载任务执行 cancel / retry / hold / resume / remove。remove 只删任务记录，不删磁盘文件。',
    inputSchema: {
      type: 'object',
      properties: {
        action: {type: 'string', enum: ['cancel', 'retry', 'hold', 'resume', 'remove']},
        ids: {type: 'array', items: {type: 'string'}, description: '任务 ID 列表'},
      },
      required: ['action', 'ids'],
    },
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false},
  },
  {
    name: 'list_library',
    description: '读取本地模型库（收藏、已加入的模型与导出设置）。传 scan: true 会同时索引磁盘上的素材包，返回未被下载任务登记的本地文件。',
    inputSchema: {
      type: 'object',
      properties: {
        scan: {type: 'boolean', description: '是否同时扫描本地磁盘素材包'},
        force: {type: 'boolean', description: '扫描时忽略缓存强制重建'},
        limit: {type: 'integer', minimum: 1, maximum: 100, description: '模型库与扫描结果各返回多少条，默认 20'},
      },
    },
    annotations: {...readOnly, openWorldHint: false},
  },
  {
    name: 'search_library',
    description: '在 AssetVault 本地资产库里检索（不开联网搜索）。支持与前端相同的高级查询语法 q、filters、sort；返回紧凑结果 + uids，uids 可直接交给 tag_assets / manage_collection。用 offset 翻页。',
    inputSchema: {
      type: 'object',
      properties: {
        q: {type: 'string', description: '查询词，支持 tag: / name: / ext: / -排除词 / | 或 等语法'},
        filters: {type: 'object', description: '结构化过滤对象，原样传给服务端（tags / formats / kinds / categories / platforms / rating / favorite 等）'},
        sort: {type: 'string', description: '排序键，默认 recent'},
        sortOrder: {type: 'string', enum: ['asc', 'desc']},
        limit: {type: 'integer', minimum: 1, maximum: 50, description: '默认 20'},
        offset: {type: 'integer', minimum: 0, description: '翻页偏移'},
        images: {type: 'boolean', description: '是否把命中的图片作为图片内容回传（默认 false，只回文字与路径）'},
        imageLimit: {type: 'integer', minimum: 1, maximum: 4, description: '最多回传几张图，默认 2'},
      },
    },
    annotations: {...readOnly, openWorldHint: false},
  },
  {
    name: 'semantic_search',
    description: '按语义（自然语言描述）在本地资产库里找图，不需要精确关键词，例如「雨夜的森林小路」「室内设计效果图」。返回 uid / 名称 / 本地绝对路径 filePath；传 images: true 时会把命中的图片本身作为图片内容一并返回，可直接展示或转发给用户。',
    inputSchema: {
      type: 'object',
      properties: {
        q: {type: 'string', description: '自然语言描述，中文可用'},
        limit: {type: 'integer', minimum: 1, maximum: 50, description: '默认 12'},
        images: {type: 'boolean', description: '是否回传图片内容（默认 false）'},
        imageLimit: {type: 'integer', minimum: 1, maximum: 4, description: '最多回传几张图，默认 2'},
      },
      required: ['q'],
    },
    annotations: {...readOnly, openWorldHint: false},
  },
  {
    name: 'search_images',
    description: '在在线图片站按关键词找图（小红书、花瓣、Pexels、Pixiv、Wallhaven、站酷、Pinterest 等）。不传 platform 时并行搜所有已启用的图片站，结果按 uid 去重。返回名称 / 作者 / 原图地址 / 来源页面；传 images: true 时把缩略图作为图片内容一并返回，可直接展示或转发给用户。',
    inputSchema: {
      type: 'object',
      properties: {
        q: {type: 'string', description: '关键词，中文可用'},
        platform: {type: 'string', description: '图片站 id（如 xiaohongshu / huaban / pexels / pixiv / wallhaven / zcool / pinterest）；省略或 all 表示全部可用站'},
        media: {type: 'string', enum: ['image', 'video'], description: '默认 image（图片站）；video 搜视频素材站'},
        limit: {type: 'integer', minimum: 1, maximum: 60, description: '默认 12'},
        cursor: {type: 'string', description: '翻页游标，取上一次返回的 next'},
        images: {type: 'boolean', description: '是否回传图片内容（默认 false）'},
        imageLimit: {type: 'integer', minimum: 1, maximum: 4, description: '最多回传几张图，默认 2'},
      },
      required: ['q'],
    },
    annotations: {...readOnly, openWorldHint: true},
  },
  {
    name: 'list_collections',
    description: '列出本地资产库的合集与智能合集，含 id / parentId / assetCount / 智能规则。用它的 id 调 manage_collection 增删成员。',
    inputSchema: {type: 'object', properties: {}},
    annotations: {...readOnly, openWorldHint: false},
  },
  {
    name: 'manage_collection',
    description: '管理合集：create / update / delete / add_items / remove_items / set_items。可传 parentId 建立嵌套层级；传 q / filters 则创建智能合集。写操作，必须先经用户确认并传 confirm: true。',
    inputSchema: {
      type: 'object',
      properties: {
        action: {type: 'string', enum: ['create', 'update', 'delete', 'add_items', 'remove_items', 'set_items'], description: '默认 create'},
        id: {type: 'string', description: 'update / delete / 成员操作必填'},
        name: {type: 'string'},
        parentId: {type: 'string', description: '上级合集 id，用来建层级'},
        description: {type: 'string'},
        coverAssetId: {type: 'string'},
        icon: {type: 'string'}, color: {type: 'string'}, position: {type: 'number'},
        uids: {type: 'array', items: {type: 'string'}, description: '成员操作时的资产 uid 列表'},
        q: {type: 'string', description: '智能合集规则：查询词'},
        filters: {type: 'object', description: '智能合集规则：过滤条件'},
        sort: {type: 'string', description: '智能合集规则：排序'},
        confirm: {type: 'boolean', description: '写操作必须显式传 true'},
      },
      required: ['confirm'],
    },
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false},
  },
  {
    name: 'tag_assets',
    description: '批量整理资产：加/删用户标签、改评分(0-5)、收藏、写备注。一次最多 200 个 uid / 800 条变更。写操作，必须先经用户确认并传 confirm: true。',
    inputSchema: {
      type: 'object',
      properties: {
        uids: {type: 'array', items: {type: 'string'}, description: '资产 uid 列表，来自 search_library 的 uids'},
        addTags: {type: 'array', items: {type: 'string'}},
        removeTags: {type: 'array', items: {type: 'string'}},
        rating: {type: 'number', minimum: 0, maximum: 5},
        favorite: {type: 'boolean'},
        note: {type: 'string'},
        confirm: {type: 'boolean', description: '写操作必须显式传 true'},
      },
      required: ['uids', 'confirm'],
    },
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false},
  },
  {
    name: 'organize',
    description: `整理动作总入口，直接对应工作台「整理」面板的每一项能力（不另造参数，原样透传）。按 action 分：
读（不用 confirm）：list 列出某个导入根下的条目（要传 folder，可用 rel / offset / limit 浏览分页）/ preview 预览整理方案（要传 folder）/ history 移动历史 / cache-stats 缓存占用 / terms-list 标签词表与待定词 / terms-rejections 已拒绝归并 / rules-list 分类规则 / labels-status 打标队列进度 / identity-inspect 文件身份检查 / identity-audit 位置迁移体检。
写（必须 confirm: true）：move 执行移动（folder + from + to，都是相对该根的路径，如 from:'a.txt' to:'图片/a.txt'）/ undo 撤销某次移动（operationId，历史里取）/ recover 恢复中断的整理 / permission 开关「允许整理源文件」（folder + writable:true|false；preview / move 之前必须先开，否则会被拒）/ terms-write 改标签词表（合并、改名、拒绝归并）/ terms-restore-rejection 撤回拒绝 / rules-write 改分类规则 / labels-start·labels-pause 启动·暂停 AI 打标 / cache-clear·cache-prune·cache-trim·cache-budget 清缓存与配额 / identity-migrate 执行位置迁移。
各 action 的额外参数与前端一致。确认过的根才能整理；preview / move 前把该根 writable 打开（permission）。`,
    inputSchema: {
      type: 'object',
      properties: {
        action: {type: 'string', description: '见描述里的动作清单'},
        confirm: {type: 'boolean', description: '写动作必须显式传 true'},
      },
      required: ['action'],
      additionalProperties: true,
    },
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false},
  },
  {
    name: 'scan_library',
    description: '重新扫描资产库目录（下载目录 + 已登记的导入目录），把新拷进来的素材包与零散文件补进索引。默认使用扫描缓存，force: true 强制全量重建。',
    inputSchema: {
      type: 'object',
      properties: {force: {type: 'boolean', description: '忽略缓存强制重建'}},
    },
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false},
  },
  {
    name: 'delete_assets',
    description: '删除本地资产文件：按 uid（来自 search_library）或 root+rel（来自 list_library({scan:true})）。服务端只会删自己管得着的目录里的文件，够不着的路径会原样回到 skipped 里，不会假装删除成功。写操作，必须先经用户确认并传 confirm: true。',
    inputSchema: {
      type: 'object',
      properties: {
        uids: {type: 'array', items: {type: 'string'}, description: '资产 uid 列表'},
        items: {type: 'array', items: {type: 'object'}, description: '[{root, rel}] 形式的磁盘文件定位（零散文件卡用这个）'},
        confirm: {type: 'boolean', description: '写操作必须显式传 true'},
      },
      required: ['confirm'],
    },
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false},
  },
  {
    name: 'library_audit',
    description: '资产库体检：默认只读，返回缺失锚点、重复记录等问题清单；传 repair: true 则按 kinds（anchors / duplicates）就地修复，修复是写操作，必须传 confirm: true。',
    inputSchema: {
      type: 'object',
      properties: {
        repair: {type: 'boolean', description: '是否执行修复'},
        kinds: {type: 'array', items: {type: 'string', enum: ['anchors', 'duplicates']}, description: '要修的项目，默认两类都修'},
        confirm: {type: 'boolean', description: 'repair 时必须显式传 true'},
      },
    },
    annotations: {readOnlyHint: false, destructiveHint: true, openWorldHint: false},
  },
  {
    name: 'manage_import_roots',
    description: `管理「导入目录」—— 它是整理、扫描、删除的唯一作用域，没登记过的路径一律被拒。
action: list 只读，列出已登记目录与状态；add 登记新目录（会顺带扫一遍，图片图集自动补身份）；remove 移出登记（只取消登记，不删文件）；relink 把旧根换到新根（from → to，用于整体挪动目录后修复定位）。
写动作必须 confirm: true。用户说「帮我整理这个文件夹」而该路径不在 list 里时，先 add 再 organize。`,
    inputSchema: {
      type: 'object',
      properties: {
        action: {type: 'string', enum: ['list', 'add', 'remove', 'relink']},
        folder: {type: 'string', description: 'add / remove 的绝对路径'},
        from: {type: 'string', description: 'relink 的旧根'},
        to: {type: 'string', description: 'relink 的新根'},
        confirm: {type: 'boolean', description: '写动作必须显式传 true'},
      },
      required: ['action'],
    },
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false},
  },
  {
    name: 'send_to_blender',
    description: '把一个已保存到本地的任务发送到当前打开的 Blender 场景。任务未保存完成、Blender 未打开或桥接未安装时会明确报错。',
    inputSchema: {
      type: 'object',
      properties: {jobId: {type: 'string', description: '已保存任务的 ID'}},
      required: ['jobId'],
    },
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: false},
  },
];

const pick = (obj, keys) => {
  const out = {};
  for (const key of keys) if (obj?.[key] !== undefined && obj[key] !== null) out[key] = obj[key];
  return out;
};

function compactModel(raw, handle) {
  const item = pick(raw, [
    'uid', 'name', 'author', 'license', 'licenseUrl', 'downloadable', 'url', 'thumbnail',
    'assetId', 'assetType', 'platform', 'kind', 'sourceType', 'hasMarmoset',
    'likes', 'views', 'animations', 'vertices', 'faces', 'publishedAt',
  ]);
  if (Array.isArray(raw?.categories)) item.categories = raw.categories.slice(0, 5);
  if (Array.isArray(raw?.tags)) item.tags = raw.tags.slice(0, 8);
  return handle ? {handle, ...item} : item;
}

function compactJob(job) {
  const item = pick(job, [
    'id', 'uid', 'name', 'kind', 'state', 'stage', 'message', 'warning',
    'filePath', 'filename', 'fileExists', 'downloadRoot', 'createdAt', 'finishedAt',
    'bytesWritten', 'totalBytes', 'sha256', 'size', 'retryCount', 'attempts',
  ]);
  if (job?.options) item.options = job.options;
  return item;
}

function remember(map, key, value) {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_CACHE) map.delete(map.keys().next().value);
}

// ---------------------------------------------------------------- 工具实现

async function toolSearch(args) {
  const platform = args.platform || 'sketchfab';
  if (!SEARCH_ENDPOINTS[platform]) throw new Error(`不支持的平台 ${platform}`);
  const limit = Math.min(24, Math.max(1, Number(args.limit) || 12));
  const data = await client.searchAssets({platform, q: args.q || '', filters: args.filters || {}, cursor: args.cursor});
  const models = Array.isArray(data?.models) ? data.models : [];
  const batchId = `s${++searchSeq}`;
  remember(searchCache, batchId, {
    platform,
    kind: PLATFORM_KINDS[platform],
    models,
    q: args.q || '',
    createdAt: Date.now(),
  });
  return {
    batchId,
    platform,
    query: args.q || '',
    source: data?.source || null,
    total: data?.total ?? null,
    received: models.length,
    next: data?.next || null,
    warnings: data?.warnings || [],
    items: models.slice(0, limit).map((model, index) => compactModel(model, `${batchId}:${index}`)),
    hint: `本批共 ${models.length} 条，可用 handle（如 ${batchId}:0）交给 enqueue_download；完整原始数据见资源 assetvault://search/${batchId}。${data?.next ? '还有下一页，把 next 作为 cursor 传入。' : ''}`,
  };
}

async function toolListMediaPlatforms() {
  const settings = await client.getPlatformSettings();
  const groups = {image: [], video: [], audio: []};
  let searchable = 0;
  for (const site of MEDIA_PLATFORMS.values()) {
    if (site.searchable) searchable++;
    groups[site.type].push({
      ...pick(site, ['id', 'label', 'searchable', 'loginAvailable', 'loginFor']),
      enabled: settings?.[site.id] !== false,
      ...(site.id === 'pixabay-video' ? {settingsKeyConfigured: settings?.pixabayKeySet === true} : {}),
    });
  }
  return {groups, total: MEDIA_PLATFORMS.size, searchable, linkOnly: MEDIA_PLATFORMS.size - searchable};
}

const mediaText = (value, limit = 240) => typeof value === 'string'
  ? value.replace(/(?:https?:\/\/|\/\/)[^\s<>"'，。；]+/gi, '[链接已省略]').slice(0, limit) : '';
const loginHint = '请在 AssetVault 设置 → 平台模块中点击该平台的「登录」，并手动完成验证后重试。';

async function toolSearchMedia(args) {
  const site = MEDIA_PLATFORMS.get(args.platform);
  if (!site) throw new Error('不支持的媒体平台，请调用 list_media_platforms');
  const query = JSON.stringify([args.platform, args.q?.trim?.() || '', args.url?.trim?.() || '']);
  const limit = Math.min(24, Math.max(1, Math.trunc(Number(args.limit) || 12)));
  let offset = 0;
  if (args.cursor !== undefined) {
    const previous = mediaCache.get(args.cursor);
    if (!previous || previous.query !== query || !previous.nextOffset) throw new Error('媒体游标已过期或查询不同，请重新调用 search_media_assets');
    if (args.refresh) throw new Error('刷新时请从首页重新搜索，不传 cursor');
    offset = previous.nextOffset;
  }
  const window = Math.min(MAX_MEDIA_WINDOW, offset + MAX_MEDIA_ITEMS);
  let data;
  try {
    data = await client.searchMediaAssets({...args, limit: window});
  } catch (error) {
    const message = mediaText(error.message, 1000);
    throw new Error(/登录|验证|验证码|captcha|sign.in|log.in|verification/i.test(message) ? `${message} ${loginHint}` : message);
  }
  const batchId = `m${++mediaSeq}`;
  const boards = data.mode === 'boards';
  const rows = (boards ? data.boards : data.items) || [];
  const incomplete = data.partial === true || site.id === 'bilibili' && /试看|分离|分段|不完整|trial|separated|partial/i.test(data.warning || '');
  if (incomplete) throw new Error(`${mediaText(data.warning) || '平台只返回了不完整的媒体，无法下载。'} ${loginHint}`);
  const items = rows.slice(offset, window).map((raw, index) => {
    const type = boards ? 'board' : raw.type || raw.mediaType || site.type;
    const assetType = ['video', 'audio'].includes(type) ? type : site.type === 'image' ? 'images' : site.type;
    const name = mediaText(raw.title || raw.name || data.title || site.label);
    const author = mediaText(raw.author || data.author);
    const target = mediaDownloadTarget(site, boards ? raw.url : raw.pageUrl, assetType, name, author);
    const kind = type === 'video' || type === 'audio' ? 'media' : site.kind;
    // Board listings on social sites are navigation targets. The media worker expects a work page.
    const download = target && (!boards || kind === 'images') ? {kind, target} : null;
    const metadata = {type, name, author, ...(target ? {pageUrl: target.url} : {})};
    for (const key of ['width', 'height', 'duration']) if (Number.isFinite(raw[key])) metadata[key] = raw[key];
    return {download, item: {...metadata, handle: download ? `${batchId}:${index}` : null}};
  });
  const complete = data.complete === true;
  const total = Number.isFinite(data.total) && (complete || data.total > 0) ? data.total : null;
  const more = rows.length > offset + limit || data.truncated === true;
  const nextOffset = more && items.length && offset + limit < MAX_MEDIA_WINDOW ? offset + Math.min(items.length, limit) : null;
  const source = mediaDownloadTarget(site, args.url?.trim?.(), 'images', mediaText(data.title || site.label), mediaText(data.author));
  const collection = source && site.kind === 'images' && !boards && rows.length && rows.every(row => !['video', 'audio'].includes(row.type || row.mediaType))
    ? {kind: 'images', target: source} : null;
  const warning = mediaText(data.warning);
  const metadata = {
    batchId, platform: site.id, offset, complete, total,
    truncated: more,
    warning: [warning && (/登录|验证|captcha|sign.in|log.in|verification/i.test(warning) ? `${warning} ${loginHint}` : warning),
      more && !nextOffset ? '该查询已达到可读取的窗口边界，请缩小查询范围或刷新后重试。' : ''].filter(Boolean).join(' ') || null,
    collectionHandle: collection ? batchId : null,
    next: nextOffset ? batchId : null,
  };
  const resourceTruncated = rows.length > window || data.truncated === true;
  remember(mediaCache, batchId, {query, nextOffset, items, collection, metadata, resourceTruncated});
  return {...metadata, items: items.slice(0, limit).map(row => row.item), resourceUri: `assetvault://search/${batchId}`};
}

async function toolEnqueue(args) {
  const groups = new Map();
  if (Array.isArray(args.handles) && args.handles.length) {
    for (const handle of args.handles) {
      const media = /^(m\d+)(?::(\d+))?$/.exec(String(handle));
      if (media) {
        const batch = mediaCache.get(media[1]);
        if (!batch) throw new Error(`媒体句柄 ${handle} 已过期，请重新调用 search_media_assets`);
        const entry = media[2] === undefined ? batch.collection : batch.items[Number(media[2])]?.download;
        if (!entry) throw new Error(`媒体句柄 ${handle} 没有可下载的原始页面`);
        const {kind, target} = entry;
        const key = `${kind}:${target.platform}`;
        if (!groups.has(key)) groups.set(key, {kind, models: []});
        groups.get(key).models.push(target);
        continue;
      }
      const match = /^s(\d+):(\d+)$/.exec(String(handle));
      if (!match) throw new Error(`handle 格式无效：${handle}`);
      const batchId = `s${match[1]}`;
      const batch = searchCache.get(batchId);
      if (!batch) throw new Error(`搜索批次 ${batchId} 已过期，请重新调用 search_assets`);
      const model = batch.models[Number(match[2])];
      if (!model) throw new Error(`handle ${handle} 不在搜索结果范围内`);
      if (!groups.has(batch.kind)) groups.set(batch.kind, {batchId, models: []});
      groups.get(batch.kind).models.push(model);
    }
  }
  if (Array.isArray(args.models) && args.models.length) {
    const kind = args.kind || 'sketchfab';
    if (!Object.values(PLATFORM_KINDS).includes(kind)) throw new Error('媒体下载需要 search_media_assets 的句柄');
    const group = groups.get(kind) || {batchId: null, models: []};
    group.models.push(...args.models);
    groups.set(kind, group);
  }
  if (!groups.size) throw new Error('需要提供 handles 或 models');
  if (groups.size > 1) throw new Error('不同平台或任务类型的资产请分批下载');

  const [key, group] = [...groups.entries()][0];
  const kind = group.kind || key;
  const result = await client.enqueueDownload({
    models: group.models,
    kind,
    options: args.options,
    folder: args.folder,
    force: args.force,
    openInBlender: args.openInBlender,
  });
  if (group.kind && result?.error) throw new Error(mediaText(result.error, 1000));
  const added = result?.added || [];
  return {
    ...result,
    kind,
    requested: group.models.length,
    hint: added.length
      ? `已加入 ${added.length} 个后台任务。用 get_jobs 查询进度${group.kind ? '。' : '；完成后可用 send_to_blender 或资源 assetvault://job/<任务ID> 查看详情。'}`
      : '没有新增任务：可能已在队列中或已有成功保存的文件。查 duplicates 字段，必要时传 force: true。',
  };
}

async function toolGetJobs(args) {
  const snapshot = await client.getJobs();
  const all = Array.isArray(snapshot?.jobs) ? snapshot.jobs.map(job => {
    if (!['media', 'images'].includes(job.kind)) return job;
    // Worker failures may log the expiring URL returned by an upstream service.
    const scrub = value => typeof value === 'string' ? mediaText(value, 4096)
      : Array.isArray(value) ? value.map(scrub)
      : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item)])) : value;
    return scrub(job);
  }) : [];
  for (const job of all) if (job?.id) remember(jobCache, job.id, job);
  if (args.jobId) {
    const job = all.find(item => item.id === args.jobId) || jobCache.get(args.jobId);
    if (!job) throw new Error(`找不到任务 ${args.jobId}`);
    const full = {...job, logs: Array.isArray(job.logs) ? job.logs.slice(-40) : job.logs};
    return {...full, hint: `完整日志见资源 assetvault://job/${args.jobId}`};
  }
  const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
  const filtered = args.state ? all.filter(item => item.state === args.state) : all;
  const counts = {};
  for (const job of all) counts[job.state] = (counts[job.state] || 0) + 1;
  return {
    total: all.length,
    returned: Math.min(limit, filtered.length),
    stateCounts: counts,
    queuePaused: snapshot?.settings?.paused ?? null,
    warning: snapshot?.warning ?? null,
    storageError: snapshot?.storageError ?? null,
    jobs: filtered.slice(0, limit).map(compactJob),
  };
}

async function toolListLibrary(args) {
  const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
  const state = await client.listLibrary();
  const out = {};
  for (const key of ['models', 'favorites', 'history', 'exportSettings', 'tasks']) {
    if (state?.[key] === undefined) continue;
    if (Array.isArray(state[key])) out[key] = {total: state[key].length, items: state[key].slice(0, limit)};
    else out[key] = state[key];
  }
  if (Object.keys(out).length === 0) out.rawKeys = Object.keys(state || {});
  if (args.scan) {
    const scanned = await client.scanLibrary({force: args.force === true});
    out.scan = {
      roots: scanned?.roots || [],
      packageTotal: Array.isArray(scanned?.packages) ? scanned.packages.length : 0,
      packages: (scanned?.packages || []).slice(0, limit),
      fileTotal: Array.isArray(scanned?.files) ? scanned.files.length : 0,
      files: (scanned?.files || []).slice(0, limit),
      truncated: scanned?.truncated ?? null,
    };
  }
  return out;
}

// ---------------------------------------------------------------- 本地资产库工具
// 阶段 2~4 的库检索 / 合集 / 批量打标以前只有浏览器面板能用，MCP 客户端完全看不到。
// 这里只做「紧凑入参 → 已有 /api/library/* 契约」的转发，绝不复制第二套筛选语义。

/** 写操作闸门：与 enqueue_download 的 authorized 同理，Agent 不能自己悄悄改资产库。 */
function requireConfirm(args) {
  if (args?.confirm !== true) throw new Error('这是写操作：请先向用户确认，再把 confirm 设为 true');
}
function uidList(value) {
  const list = Array.isArray(value) ? value.map(String).filter(Boolean) : [];
  if (!list.length) throw new Error('uids 必须是非空数组');
  if (list.length > 200) throw new Error('一次最多处理 200 个资产，请分批');
  return list;
}
function compactLibraryItem(raw) {
  const item = compactModel(raw, null);
  for (const key of ['rating', 'favorite', 'note', 'userTags', 'width', 'height', 'size', 'filePath']) {
    if (raw?.[key] !== undefined && raw[key] !== null) item[key] = raw[key];
  }
  return item;
}

async function toolSearchLibrary(args) {
  const data = await client.queryLibrary({
    q: args.q || '', filters: args.filters || {}, sort: args.sort, sortOrder: args.sortOrder,
    limit: Math.min(50, Math.max(1, Number(args.limit) || 20)),
    offset: Math.max(0, Number(args.offset) || 0),
  });
  const items = Array.isArray(data?.items) ? data.items : [];
  return {
    total: data?.total ?? 0, limit: data?.limit ?? null, offset: data?.offset ?? 0,
    engine: data?.engine || null, pushdown: data?.pushdown === true, count: items.length,
    items: items.slice(0, 50).map(compactLibraryItem),
    uids: (Array.isArray(data?.uids) ? data.uids : items.map(row => row?.uid).filter(Boolean)).slice(0, 50),
    hint: 'uids 可直接交给 tag_assets / manage_collection；翻页用 offset。',
  };
}

async function toolSemanticSearch(args) {
  const data = await client.semanticSearch({q: args.q, limit: args.limit});
  const items = Array.isArray(data?.items) ? data.items : [];
  return {
    q: data?.q ?? args.q,
    model: data?.model || null,
    total: data?.total ?? 0,
    count: items.length,
    items: items.map(compactLibraryItem),
    uids: (Array.isArray(data?.uids) ? data.uids : items.map(row => row?.uid).filter(Boolean)).slice(0, 50),
    hint: 'items[].filePath 是本机绝对路径；要把图片发给用户就在同一次调用里传 images: true。',
  };
}

function compactImageItem(raw) {
  const item = pick(raw, [
    'uid', 'platform', 'name', 'author', 'thumbnail', 'url', 'pageUrl',
    'assetType', 'license', 'width', 'height',
  ]);
  if (Array.isArray(raw?.tags)) item.tags = raw.tags.slice(0, 8);
  return item;
}

async function toolSearchImages(args) {
  const data = await client.searchImages({
    platform: args.platform || 'all', q: args.q, limit: args.limit, cursor: args.cursor, media: args.media,
  });
  const items = Array.isArray(data?.items) ? data.items : [];
  return {
    platform: data?.platform || args.platform || 'all',
    count: items.length,
    next: data?.next || null,
    ...(Array.isArray(data?.sources) ? {sources: data.sources} : {}),
    warnings: Array.isArray(data?.warnings) ? data.warnings : [],
    items: items.slice(0, 60).map(compactImageItem),
    hint: 'items[].url 是原图地址、pageUrl 是来源页面；要把图片发给用户就在同一次调用里传 images: true。',
  };
}

async function toolListCollections() {
  const data = await client.listCollections();
  const rows = Array.isArray(data?.collections) ? data.collections : [];
  return {total: rows.length, collections: rows.slice(0, 200)};
}

async function toolManageCollection(args) {
  requireConfirm(args);
  const action = String(args.action || 'create');
  const id = args.id ? String(args.id) : '';
  if (action === 'delete') {
    if (!id) throw new Error('delete 需要 id');
    return client.deleteCollection(id);
  }
  if (['add_items', 'remove_items', 'set_items'].includes(action)) {
    if (!id) throw new Error('成员操作需要 id');
    const act = {add_items: 'add', remove_items: 'remove', set_items: 'set'}[action];
    return client.setCollectionItems({id, uids: uidList(args.uids), action: act});
  }
  if (!['create', 'update'].includes(action)) throw new Error(`不支持的 action ${action}`);
  const board = {
    ...(id ? {id} : {}), name: String(args.name || '').trim(),
    ...(args.parentId ? {parentId: String(args.parentId)} : {}),
    ...(args.description !== undefined ? {description: String(args.description)} : {}),
    ...(args.coverAssetId !== undefined ? {coverAssetId: String(args.coverAssetId)} : {}),
    ...(args.icon !== undefined ? {icon: String(args.icon)} : {}),
    ...(args.color !== undefined ? {color: String(args.color)} : {}),
    ...(args.position !== undefined ? {position: Number(args.position)} : {}),
  };
  if (!board.name) throw new Error('name 不能为空');
  if (args.q !== undefined || args.filters !== undefined || args.sort !== undefined) {
    return client.saveSmartCollection({...board,
      q: String(args.q || ''), filters: args.filters || {}, sort: String(args.sort || 'recent')});
  }
  return client.saveCollection(board);
}

async function toolTagAssets(args) {
  requireConfirm(args);
  const uids = uidList(args.uids);
  const tags = key => (Array.isArray(args[key]) ? args[key] : []).map(String).filter(Boolean);
  const ops = [];
  for (const uid of uids) {
    for (const value of tags('addTags')) ops.push({op: 'tag.add', uid, source: 'user', value, by: 'mcp'});
    for (const value of tags('removeTags')) ops.push({op: 'tag.remove', uid, source: 'user', value, by: 'mcp'});
    for (const field of ['rating', 'favorite', 'note']) {
      if (args[field] !== undefined) ops.push({op: 'asset.set', uid, field, value: args[field], by: 'mcp'});
    }
  }
  if (!ops.length) throw new Error('至少要提供 addTags / removeTags / rating / favorite / note 之一');
  if (ops.length > 800) throw new Error('一次最多 800 条变更（uids × 字段数），请分批');
  const data = await client.mutateTags(ops);
  return {
    applied: data?.applied ?? 0, conflicts: data?.conflicts || [],
    fallback: data?.fallback === true, changes: (data?.changes || []).slice(0, 20),
    hint: 'rev_conflict 表示资产版本已变，重新 search_library 再改一次。',
  };
}

// ---------------------------------------------------------------- 整理能力
// 工作台「整理」面板背后是 /api/library/file-organize/action 这个多动作端点（文件移动、撤销、
// 标签词表、分类规则、打标队列、缓存、位置迁移）。MCP 以前一个都没暴露，AI 只能搜索和下载，
// 真正该干的「整理」做不了。这里按读 / 写两档原样透传，参数与前端一致，不另造一套语义。
const ORGANIZE_ACTIONS = {
  list: 'read', preview: 'read', history: 'read', 'cache-stats': 'read',
  'terms-list': 'read', 'terms-rejections': 'read', 'rules-list': 'read',
  'labels-status': 'read', 'identity-inspect': 'read', 'identity-audit': 'read',
  move: 'write', undo: 'write', recover: 'write', permission: 'write',
  'cache-clear': 'write', 'cache-prune': 'write', 'cache-trim': 'write', 'cache-budget': 'write',
  'terms-write': 'write', 'terms-restore-rejection': 'write', 'rules-write': 'write',
  'labels-start': 'write', 'labels-pause': 'write', 'identity-migrate': 'write',
};

async function toolOrganize(args) {
  const action = String(args?.action || '').trim();
  const mode = ORGANIZE_ACTIONS[action];
  if (!mode) throw new Error(`不支持的 action：${action || '(空)'}；可用：${Object.keys(ORGANIZE_ACTIONS).join('、')}`);
  if (mode === 'write') requireConfirm(args);
  const input = {...args, action};
  delete input.confirm;
  return {action, mode, result: await client.organize(input)};
}

async function toolScanLibrary(args) {
  const data = await client.scanLibrary({force: args?.force === true});
  const packages = Array.isArray(data?.packages) ? data.packages : [];
  const files = Array.isArray(data?.files) ? data.files : [];
  return {
    packages: packages.length, files: files.length,
    hint: `扫描完成：${packages.length} 个素材包、${files.length} 个零散文件。要看结果用 list_library({scan: true})。`,
  };
}

async function toolDeleteAssets(args) {
  requireConfirm(args);
  const uids = Array.isArray(args?.uids) ? args.uids.map(String).filter(Boolean) : [];
  const items = Array.isArray(args?.items) ? args.items.filter(Boolean) : [];
  if (!uids.length && !items.length) throw new Error('需要 uids 或 items 之一');
  if (uids.length + items.length > 100) throw new Error('一次最多 100 个目标，请分批');
  const removed = [], skipped = [], errors = [];
  const collect = res => {
    for (const path of res?.removed || []) removed.push(path);
    for (const path of res?.skipped || []) skipped.push(path);
  };
  for (const uid of uids) {
    try { collect(await client.deleteAsset({uid})); }
    catch (err) { errors.push({uid, error: String(err?.message || err)}); }
  }
  for (const item of items) {
    const root = String(item?.root || ''), rel = String(item?.rel || '');
    if (!root || !rel) { errors.push({item, error: '需要 root 与 rel'}); continue; }
    try { collect(await client.deleteAsset({root, rel})); }
    catch (err) { errors.push({root, rel, error: String(err?.message || err)}); }
  }
  return {
    removedCount: removed.length, removed: removed.slice(0, 20),
    skippedCount: skipped.length, skipped: skipped.slice(0, 20),
    errorCount: errors.length, errors: errors.slice(0, 10),
    hint: skipped.length
      ? 'skipped 是服务端管不着的路径，文件还在磁盘上，不要对用户说「已删除」。'
      : '已按 removed 列表删除，缩略图与 info 缓存一并清理。',
  };
}

async function toolLibraryAudit(args) {
  const repair = args?.repair === true;
  if (repair) requireConfirm(args);
  const data = await client.libraryAudit({repair, kinds: args?.kinds});
  return repair ? {repaired: true, result: data} : data;
}

async function toolManageImportRoots(args) {
  const action = String(args?.action || 'list').trim();
  if (!['list', 'add', 'remove', 'relink'].includes(action)) {
    throw new Error(`不支持的动作 ${action}，可用 list / add / remove / relink`);
  }
  if (action === 'list') {
    const data = await client.listImportRoots();
    return {
      roots: (data?.roots || []).map(String),
      entries: (data?.entries || []).slice(0, 30),
      hint: '这些就是整理能碰的目录；要整理别的路径先 add 登记。',
    };
  }
  requireConfirm(args);
  const data = await client.manageImportRoots({action, folder: args?.folder, from: args?.from, to: args?.to});
  return {
    action, added: data?.added === true, root: data?.root || null,
    relinked: data?.relinked === true, removed: data?.removed === true,
    roots: (data?.roots || []).map(String),
    entries: (data?.entries || []).slice(0, 30),
    hint: action === 'add'
      ? '已登记并扫过一遍；接着用 organize({action:"preview"}) 看整理方案。'
      : action === 'remove' ? '只取消登记，磁盘文件原样保留。' : '换根完成，旧记录已指向新路径。',
  };
}

const HANDLERS = {
  ...createCanvasHandlers(client),
  ...createCanvasRuntimeHandlers(client),
  organize: toolOrganize,
  manage_import_roots: toolManageImportRoots,
  scan_library: toolScanLibrary,
  delete_assets: toolDeleteAssets,
  library_audit: toolLibraryAudit,
  // 原始 /api/downloads/capabilities 有 45 个布尔位，/api/exports/targets 还带每个 DCC 的
  // 安装路径与版本列表 —— 全塞进上下文没有意义。这里只留「能不能干活」需要的那几个。
  get_capabilities: async () => {
    const status = await client.getStatus();
    let canvas;
    try {
      const document=await client.readCanvasProject();
      canvas={available:true,boardCount:document.boards.length,tools:CANVAS_TOOLS.map(tool=>tool.name)};
    } catch(error) {
      canvas={available:false,message:error.message};
    }
    try {
      canvas.runtime={...await client.canvasRuntimeStatus(),tools:CANVAS_RUNTIME_TOOLS.map(tool=>tool.name)};
    } catch(error) {
      canvas.runtime={online:false,sessionId:null,message:error.message};
    }
    const cap = status.capabilities && typeof status.capabilities === 'object' ? status.capabilities : {};
    const missing = Object.entries(cap)
      .filter(([key, value]) => key !== 'version' && value !== true)
      .map(([key]) => key);
    const targets = Array.isArray(status.exportTargets) ? status.exportTargets : [];
    return {
      running: status.health?.name === 'assetvault-local-library',
      baseUrl: status.baseUrl,
      version: status.health?.version || cap.version || null,
      serverVersion: cap.version || null,
      missingCapabilities: missing.slice(0, 10),
      exportTargets: targets.map(target => ({id: target.id, label: target.label, configured: target.configured === true})),
      storage: status.health?.storage || null,
      product: 'Arvimo',
      canvas,
      hint: missing.length
        ? '服务在跑，但缺少部分能力位：多半是旧进程，重启 AssetVault 后即可恢复。'
        : '服务已就绪。可直接 search_assets 开始；下载前记得让用户确认授权。',
    };
  },
  search_assets: toolSearch,
  list_media_platforms: toolListMediaPlatforms,
  search_media_assets: toolSearchMedia,
  get_asset: args => client.getAsset(args).then(data => ({
    source: data?.source || null,
    count: Array.isArray(data?.models) ? data.models.length : 0,
    warnings: data?.warnings || [],
    models: (data?.models || []).slice(0, 24).map(model => compactModel(model)),
  })),
  enqueue_download: toolEnqueue,
  get_jobs: toolGetJobs,
  manage_job: args => client.manageJob(args).then(snapshot => ({
    errors: snapshot?.errors || [],
    jobCount: Array.isArray(snapshot?.jobs) ? snapshot.jobs.length : 0,
    hint: '操作已完成；如需确认最新状态请再调用 get_jobs。',
  })),
  list_library: toolListLibrary,
  search_library: toolSearchLibrary,
  semantic_search: toolSemanticSearch,
  search_images: toolSearchImages,
  list_collections: toolListCollections,
  manage_collection: toolManageCollection,
  tag_assets: toolTagAssets,
  send_to_blender: args => client.sendToBlender(args).then(result => ({
    ok: result?.ok !== false,
    message: result?.message || null,
    hint: '发送结果以 Blender 场景内实际出现的对象为准；桥接未安装或未打开 Blender 时会返回错误。',
    ...(result?.ok === false ? {error: result?.error || null} : {}),
  })),
};

/**
 * 把检索结果里的缩略图读成 MCP image 内容块。单张失败只少一张图，不影响文字结果；
 * 总大小有上限，避免一次工具调用把几 MB base64 塞进对话。
 */
async function imageBlocks(value, args) {
  const items = Array.isArray(value?.items) ? value.items : [];
  const wanted = Math.min(4, Math.max(1, Number(args?.imageLimit) || 2));
  const blocks = [];
  for (const item of items) {
    if (blocks.length >= wanted) break;
    const url = item?.thumbnail || item?.previewUrl || item?.url;
    if (!url) continue;
    try {
      const shot = await client.fetchImage(url);
      blocks.push({type: 'image', data: shot.data, mimeType: shot.mimeType});
    } catch { /* 图片读不到时文字结果仍然有效 */ }
  }
  return blocks;
}

async function callTool(name, args) {
  const handler = HANDLERS[name];
  if (!handler) throw new Error(`未知工具 ${name}`);
  const value = await handler(args || {});
  if(name==='export_canvas_preview')return {content:canvasPreviewContent(value)};
  const content = [{type: 'text', text: JSON.stringify(value, null, 2)}];
  if (args?.images === true) content.push(...await imageBlocks(value, args));
  return {content};
}

// ---------------------------------------------------------------- 协议处理

function resourcesList() {
  const resources = [];
  for (const [id, batch] of searchCache) {
    resources.push({
      uri: `assetvault://search/${id}`,
      name: `搜索结果 ${id}（${batch.platform} · ${batch.q || '浏览'}）`,
      description: `${batch.models.length} 条完整原始模型数据，可用于检查筛选或构造自定义下载参数`,
      mimeType: 'application/json',
    });
  }
  for (const [id, batch] of mediaCache) {
    resources.push({uri: `assetvault://search/${id}`, name: `媒体搜索 ${id}（${batch.metadata.platform}）`,
      description: `最多 ${MAX_MEDIA_ITEMS} 条媒体元数据，已省略直链`, mimeType: 'application/json'});
  }
  for (const [id, job] of jobCache) {
    resources.push({
      uri: `assetvault://job/${id}`,
      name: `任务 ${job.name || id}`,
      description: `${job.state || '未知状态'} · 完整字段与日志`,
      mimeType: 'application/json',
    });
  }
  return {resources};
}

function resourcesRead(uri) {
  const text = value => ({contents: [{uri, mimeType: 'application/json', text: JSON.stringify(value, null, 2)}]});
  if (uri.startsWith('assetvault://job/')) {
    const id = decodeURIComponent(uri.slice('assetvault://job/'.length));
    const job = jobCache.get(id);
    if (!job) throw new Error(`任务 ${id} 不在缓存中，请先调用 get_jobs`);
    return text(job);
  }
  if (uri.startsWith('assetvault://search/')) {
    const id = decodeURIComponent(uri.slice('assetvault://search/'.length));
    if (/^m\d+$/.test(id)) {
      const media = mediaCache.get(id);
      if (!media) throw new Error(`媒体搜索批次 ${id} 已过期，请重新调用 search_media_assets`);
      return text({...media.metadata, truncated: media.resourceTruncated, items: media.items.map(row => row.item)});
    }
    const batch = searchCache.get(id);
    if (!batch) throw new Error(`搜索批次 ${id} 已过期，请重新调用 search_assets`);
    return text({platform: batch.platform, query: batch.q, models: batch.models});
  }
  throw new Error(`未知资源 ${uri}`);
}

async function handle(message) {
  const {id, method, params = {}} = message;
  if (id === undefined) return; // 通知类消息不回复
  try {
    switch (method) {
      case 'initialize': {
        const requested = params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : LATEST_PROTOCOL;
        return ok(id, {
          protocolVersion,
          capabilities: {tools: {listChanged: false}, resources: {listChanged: false}, logging: {}},
          serverInfo: SERVER_INFO,
          instructions: 'Arvimo 创作工作台，包含素材库与画布。操作在线画布前先 get_canvas_context 确认 active board、当前选区和可选 themes；先 list_canvas_ai_providers 查询生成提供方及参数，再使用稳定 requestId 调用 start_canvas_generation，同参数重复请求可取回原任务。indeterminate 表示已投递但结果不确定，禁止更换 requestId 自动重试。list_canvas_boards / get_canvas_board 读取画板与卡片，manage_canvas_board 管理画板和素材成员，edit_canvas_nodes 编辑位置尺寸及文字；必须使用明确的画板 ID，画布写入传 confirm:true。先调用 get_capabilities 确认服务已启动（其中 storage.engine 说明资产库内核是否在跑）；search_assets 找在线 3D 资产、handle 交给 enqueue_download、get_jobs 查进度；list_media_platforms / search_media_assets 查找图片、视频、音频（媒体需登录或验证时，请用户在 AssetVault 手动完成）；search_library 按关键词/tag 检索本地库，semantic_search 按自然语言描述找图，search_images 在在线图片站（小红书 / 花瓣 / Pexels / Pixiv / Wallhaven / 站酷 / Pinterest 等）找图；检索类工具传 images: true 时会把命中的图片作为图片内容回传，用户说「找张图发给我」时用它。list_collections / manage_collection 管理合集，tag_assets 批量打标评分。整理资产库用 organize（文件移动与撤销、标签词表、分类规则、AI 打标队列、缓存、位置迁移）、scan_library 补索引、delete_assets 删本地文件、library_audit 体检与修复；这些动作的作用域由 manage_import_roots 的已登记导入目录决定，要碰新路径先 add 登记。下载不需要额外授权标志；写操作（合集、打标等）仍需传 confirm: true。',
        });
      }
      case 'ping':
      case 'logging/setLevel':
      case 'resources/subscribe':
      case 'resources/unsubscribe':
        return ok(id, {});
      case 'tools/list':
        return ok(id, {tools: TOOLS});
      case 'tools/call': {
        const name = params.name;
        try {
          return ok(id, await callTool(name, params.arguments));
        } catch (error) {
          const hint = error?.code === 'SERVICE_NOT_RUNNING'
            ? ' 请先双击 AssetVault.lnk 启动本地工作台服务（不要另起一个服务实例）。'
            : '';
          return ok(id, {
            content: [{type: 'text', text: `错误：${error?.message || String(error)}${hint}`}],
            isError: true,
          });
        }
      }
      case 'resources/list':
        return ok(id, resourcesList());
      case 'resources/templates/list':
        return ok(id, {
          resourceTemplates: [
            {uriTemplate: 'assetvault://search/{batchId}', name: '搜索结果数据', description: '完整模型列表（sN）或最多 96 条安全媒体元数据（mN）', mimeType: 'application/json'},
            {uriTemplate: 'assetvault://job/{jobId}', name: '下载任务详情', description: '某个任务的完整字段与日志', mimeType: 'application/json'},
          ],
        });
      case 'resources/read':
        try {
          return ok(id, resourcesRead(params.uri));
        } catch (error) {
          return fail(id, -32002, error?.message || String(error));
        }
      case 'completion/complete':
        return ok(id, {completion: {values: [], total: 0, hasMore: false}});
      default:
        return fail(id, -32601, `不支持的方法：${method}`);
    }
  } catch (error) {
    log(`处理 ${method} 失败：${error?.stack || error}`);
    return fail(id, -32603, error?.message || String(error));
  }
}

const rl = readline.createInterface({input: process.stdin, crlfDelay: Infinity});
rl.on('line', line => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    fail(null, -32700, '无法解析 JSON 消息');
    return;
  }
  Promise.resolve(handle(message)).catch(err => {
    log(`未捕获异常：${err?.stack || err}`);
    if (message?.id !== undefined) fail(message.id, -32603, err?.message || String(err));
  });
});
rl.on('close', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
log(`已启动 · ${SERVER_INFO.name} ${SERVER_INFO.version} · 等待 MCP 客户端连接`);
