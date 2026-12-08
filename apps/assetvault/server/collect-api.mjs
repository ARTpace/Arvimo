// /api/collect/* —— 智能收集画板的 HTTP 面。
// 只做参数校验与并发闸门，业务在 collect-rules / collect-runner / collect-scheduler 里。
import {COLLECT_PLATFORMS} from './collect-search.mjs';
import {COLLECT_LIMITS} from './collect-rules.mjs';
import {createHash} from 'node:crypto';

const ROUTES = new Set([
  '/api/collect/status', '/api/collect/rules', '/api/collect/run',
  '/api/collect/runs', '/api/collect/pending', '/api/collect/pending/ack',
  '/api/collect/search',
]);
/** 并行搜「全部图片站」时的站点上限：再多也只是把同一个关键词撒给长尾站。 */
const SEARCH_ALL_MAX = 12;

function send(res, status, data) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(data));
}

async function readBody(req, limit = 256 * 1024) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > limit) throw Error('请求过大');
  }
  try {
    const data = JSON.parse(raw || '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { throw Error('无效的 JSON 请求'); }
}

/** 与 /api/library/* 同一条守卫：只允许本机页面调用，跨站与局域网访客一律拒绝。 */
function guard(req) {
  if (req.headers['x-sfx-local'] !== '1') return '缺少本地请求标识';
  const origin = req.headers.origin;
  if (!origin) return null;
  try { return new URL(String(origin)).host === req.headers.host ? null : '跨站请求被拒绝'; }
  catch { return '跨站请求被拒绝'; }
}

const text = value => typeof value === 'string' ? value : '';

export function createCollectApi({rules, runner, pending, scheduler, storage, search = null, platformEnabled=()=>true} = {}) {
  if (!rules || !runner || !pending) throw Error('采集接口缺少规则仓库 / 执行器 / 待合并队列');
  const running = new Set();

  async function engine() {
    try {
      if (!storage?.withDb) return 'memory';
      return (await storage.withDb(conn => conn ? 'sqlite' : 'memory')) || 'memory';
    } catch { return 'memory'; }
  }

  async function handle(req, res, u) {
    if (!ROUTES.has(u.pathname)) return false;
    const denied = guard(req);
    if (denied) { send(res, 403, {error: denied}); return true; }
    const method = req.method;

    try {
      if (u.pathname === '/api/collect/status' && method === 'GET') {
        send(res, 200, {
          engine: await engine(),
          scheduler: scheduler?.status?.() || null,
          pending: await pending.status(),
          platforms: COLLECT_PLATFORMS,
          limits: COLLECT_LIMITS,
        });
        return true;
      }

      if (u.pathname === '/api/collect/rules') {
        if (method === 'GET') {
          const data = await rules.snapshot();
          const ruleId = text(u.searchParams.get('ruleId'));
          const limit = Math.max(1, Math.min(200, Number(u.searchParams.get('limit')) || 50));
          send(res, 200, {
            rules: data.rules,
            runs: data.runs.filter(run => !ruleId || run.ruleId === ruleId).slice(0, limit),
            platforms: COLLECT_PLATFORMS,
            limits: COLLECT_LIMITS,
            pending: (await pending.status()).count,
          });
          return true;
        }
        if (method === 'POST') {
          const input=await readBody(req);
          if(input.dedupe==='board'&&(!Array.isArray(input.platforms)||!input.platforms.every(id=>COLLECT_PLATFORMS.some(p=>p.id===id&&p.searchable)&&platformEnabled(id))))throw Error('计划包含不可搜索或已停用的平台');
          const rule = await rules.save(input);
          send(res, 200, {rule, rules: await rules.list()});
          return true;
        }
        if (method === 'DELETE') {
          const id = text(u.searchParams.get('id')).trim();
          if (!id) { send(res, 400, {error: '缺少规则 id'}); return true; }
          send(res, 200, {removed: await rules.remove(id), rules: await rules.list()});
          return true;
        }
        send(res, 405, {error: '不支持的请求方式'});
        return true;
      }

      // 关键词搜图（AI / MCP 用）：与「采集」共用同一套站点适配器，不另写抓取逻辑。
      // platform 省略或传 all 时并行搜所有已启用的图片站，单站失败只写进 warnings。
      if (u.pathname === '/api/collect/search') {
        if (method !== 'POST') { send(res, 405, {error: '只支持 POST'}); return true; }
        if (typeof search !== 'function') { send(res, 503, {error: '当前服务没有接入采集搜索，请重启工作台'}); return true; }
        const input = await readBody(req);
        const query = text(input.query).trim().slice(0, 300);
        if (!query) { send(res, 400, {error: '采集关键词不能为空'}); return true; }
        const limit = Math.max(1, Math.min(60, Number(input.limit) || 12));
        const wanted = text(input.platform).trim() || 'all';
        // 音乐 / 短视频站和图站共用这套适配器，但「找图」只该搜图片站（media:'image'）。
        const media = text(input.media).trim() === 'video' ? 'video' : 'image';
        const sites = COLLECT_PLATFORMS.filter(item => item.searchable && item.media === media && platformEnabled(item.id));
        if (wanted !== 'all') {
          if (!sites.some(item => item.id === wanted)) {
            send(res, 400, {error: `不支持的图片平台 ${wanted}；可用：${sites.map(item => item.id).join(', ')}`});
            return true;
          }
          send(res, 200, await search(wanted, {query, limit, cursor: text(input.cursor) || null}));
          return true;
        }
        const batch = sites.slice(0, SEARCH_ALL_MAX);
        const settled = await Promise.allSettled(batch.map(site => search(site.id, {query, limit, signal: AbortSignal.timeout(20_000)})));
        const seen = new Set();
        const items = [], warnings = [], sources = [];
        settled.forEach((result, index) => {
          const site = batch[index];
          if (result.status !== 'fulfilled') {
            const message = String(result.reason?.message || result.reason || '搜索失败');
            sources.push({platform: site.id, label: site.label, error: message});
            warnings.push(`${site.label}：${message}`);
            return;
          }
          const list = Array.isArray(result.value?.items) ? result.value.items : [];
          sources.push({platform: site.id, label: site.label, count: list.length});
          for (const item of list) {
            if (!item?.uid || seen.has(item.uid)) continue;
            seen.add(item.uid);
            items.push(item);
          }
          if (Array.isArray(result.value?.warnings)) warnings.push(...result.value.warnings);
        });
        send(res, 200, {
          platform: 'all',
          query,
          items: items.slice(0, 60),
          sources,
          warnings: warnings.slice(0, 12),
        });
        return true;
      }

      if (u.pathname === '/api/collect/run') {
        if (method !== 'POST') { send(res, 405, {error: '只支持 POST'}); return true; }
        const input = await readBody(req);
        const id = text(input.id).trim();
        if (!id) { send(res, 400, {error: '缺少规则 id'}); return true; }
        if (running.has(id)) { send(res, 409, {error: '这条规则正在采集，请稍候'}); return true; }
        running.add(id);
        try {
          const requestId=text(input.requestId);
          let execution;
          if(requestId){
            if(!/^[A-Za-z0-9_-]{8,100}$/.test(requestId)||input.dryRun===true)throw Error('运行标识无效');
            const rule=await rules.get(id);if(!rule)throw Error('收集规则不存在');
            const fingerprint=createHash('sha256').update(JSON.stringify({id,boardId:rule.boardId,query:rule.query,queries:rule.queries,scope:rule.scope,maxCalls:rule.maxCalls,platforms:rule.platforms,filters:rule.filters,limit:rule.limit,dedupe:rule.dedupe})).digest('hex');
            const old=(await rules.snapshot()).runs.find(run=>run.requestId===requestId);
            if(old){
              if(old.ruleId!==id||old.fingerprint!==fingerprint){send(res,409,{error:'该运行标识已用于不同条件'});return true;}
              // This process owns no matching lock before this request: a saved running record was interrupted.
              send(res,200,{run:old.status==='running'?{...old,status:'interrupted'}:old});return true;
            }
            if(rule.scope!=='local'&&rule.platforms.some(id=>!platformEnabled(id)))throw Error('计划平台已停用，请修改条件');
            execution={id:`hunt-${requestId}`,requestId,fingerprint,boardId:rule.boardId};
            await rules.beginRun(id,{...execution,boardId:rule.boardId});
          }
          let result;
          try{result=await runner.run(id, {dryRun: input.dryRun === true,execution});}
          catch(error){
            if(execution)await rules.recordRun(id,{...execution,status:'failed',failed:1,warnings:[String(error.message||error)]});
            throw error;
          }
          send(res, 200, {run: result});
        } finally { running.delete(id); }
        return true;
      }

      if (u.pathname === '/api/collect/runs' && method === 'GET') {
        const data = await rules.snapshot();
        const ruleId = text(u.searchParams.get('ruleId'));
        const limit = Math.max(1, Math.min(200, Number(u.searchParams.get('limit')) || 30));
        const requestId=text(u.searchParams.get('requestId'));
        send(res, 200, {runs: data.runs.filter(run => (!ruleId || run.ruleId === ruleId)&&(!requestId||run.requestId===requestId)).slice(0, limit).map(run=>run.status==='running'&&!running.has(run.ruleId)?{...run,status:'interrupted'}:run)});
        return true;
      }

      if (u.pathname === '/api/collect/pending' && method === 'GET') {
        send(res, 200, {models: await pending.list(), ...(await pending.status())});
        return true;
      }

      if (u.pathname === '/api/collect/pending/ack' && method === 'POST') {
        const input = await readBody(req);
        send(res, 200, await pending.ack(input.uids));
        return true;
      }

      send(res, 405, {error: '不支持的请求方式'});
      return true;
    } catch (error) {
      send(res, 400, {error: String(error?.message || '采集请求失败')});
      return true;
    }
  }

  return {handle, routes: ROUTES};
}
