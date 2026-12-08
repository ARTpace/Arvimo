// artflow-embed.js —— 把 Artflow 完整应用当 iframe 装进画板视图，并接上资产库。
//
// 为什么是 iframe，而不是把 Artflow 源码搬进 AssetVault：
//   Artflow 是独立的 React + TypeScript 应用（自带 Tailwind 编译、插件系统、AI 接入，
//   无限画布的手势状态机约一万行）。搬源码进来等于把它的构建链也搬进来，两边都维护不动；
//   作为 iframe 装载则 Artflow 自己构建、自己升级，AssetVault 只负责「资产通道」这一件事。
//
// 资产通道（postMessage，同源）：
//   宿主 → 画布   assetvault:import-refs { refs: {uid,src,thumbnailSrc?,mediumSrc?,originalSrc?,
//                                             pixelWidth?,pixelHeight?,name,kind,mimeType}[] }   ← 引用导入（不解码、不内嵌）
//                src 是标准档（≤1024）；thumbnail/medium/original 供画布按屏幕像素选档，
//                缺省时画布退回「只用 src」的老行为。
//                assetvault:command     { command: 'fit' | 'arrange' | 'snapshot' | 'toggle-hud' }
//   画布 → 宿主   assetvault:ready
//                assetvault:import-result  { requestId, ok, count, attempted, skipped, message?, boardId?, boardName? }
//                assetvault:snapshot-result { elements }
//
// 为什么传引用（URL）而不是 File：画布只存真实 URL，渲染时按 src 实时取图，
// 存档（projectDocument v2）对 href 透明，只存 URL —— 画布成为资产库的活视图，
// 不把像素再烤成 data URL 存第二份。本地资产端点按 root 白名单鉴权、不强制自定义头，
// iframe 同源直接加载即可。

import {sizedThumbSrc} from './image-src.js';

const LOCAL_HEADERS={'X-SFX-Local':'1'};

/** 老画布里的引用图常常只有一个 href，而且可能是原图地址（4K 封面 ≈64MB 纹理）。
 *  读到存档时按档位重算一次：只改图片 locator 的 preview/thumbnail/medium，
 *  不动节点几何、不动 originalRef。
 *
 *  为什么不顺手补 originalRef：原图准入预算按节点上的真实像素宽高算，
 *  宽高缺失时 `estimateOriginalDecodedBytes(0,0)` 得 Infinity（永远不准入），
 *  补了也白补；有可信宽高才需要开原图档。 */
/** 会按宽度出图的第一方端点。资产库登记本地图片用的是 /api/local/file（原图），
 *  也必须算进来：它就是老画布「图片越大越卡」的直接来源。 */
const TIERED_LOCAL_PATH=new Set(['/api/local/file','/api/local/thumb','/api/image']);

/**
 * base 地址 → 三档地址的缓存。
 *
 * `sizedThumbSrc` 每次都 new URL + 字符串拼接，一份 941 资产的画板就是 2823 次，
 * 而在「缩放→变脏→保存→回拉」的循环里这轮扫描每次保存都要跑一遍 ——
 * 实测它在宿主页面（与画布同根主线程）里能占掉几百毫秒，画布的 rAF 跟着停摆。
 * 纯函数结果只取决于 base 字符串，缓存安全；条目上限防止极端画板把内存顶起来。
 */
const tierSrcCache=new Map();
const tiersOf=base=>{
  let hit=tierSrcCache.get(base);
  if(hit)return hit;
  hit={standard:sizedThumbSrc(base,1024),thumbnail:sizedThumbSrc(base,256),medium:sizedThumbSrc(base,512)};
  if(tierSrcCache.size>4000)tierSrcCache.clear();
  tierSrcCache.set(base,hit);
  return hit;
};

export function upgradeCanvasRefs(document_){
  const assets=document_&&Array.isArray(document_.assets)?document_.assets:null;
  if(!assets)return false;
  let changed=false;
  for(const asset of assets){
    if(!asset||asset.kind!=='image'||!asset.locator)continue;
    // 先看预览地址：老存档里 originalRef 常常就是原图端点，用它判档会把缩略图资产一起漏掉。
    const base=asset.locator.previewRef||asset.locator.originalRef;
    if(typeof base!=='string'||!base.startsWith('/api/'))continue;
    let pathname='';
    try{pathname=new URL(base,'http://av.local').pathname;}catch{continue;}
    if(!TIERED_LOCAL_PATH.has(pathname))continue;
    const {standard,thumbnail,medium}=tiersOf(base);
    if(standard&&asset.locator.previewRef!==standard){asset.locator.previewRef=standard;changed=true;}
    if(thumbnail&&asset.locator.thumbnailRef!==thumbnail){asset.locator.thumbnailRef=thumbnail;changed=true;}
    if(medium&&asset.locator.mediumRef!==medium){asset.locator.mediumRef=medium;changed=true;}
  }
  return changed;
}

/** 桌面宿主统一接管右键拖窗，避免 SVG 内部把同一手势解释为相机或节点操作。 */
export function bindCanvasWindowDrag(doc,dragWindow){
  let down=null,suppressUntil=0;
  const editable=target=>target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
  const start=event=>{
    if(event.button!==2||event.buttons&1||editable(event.target))return;
    suppressUntil=0;down={x:event.screenX,y:event.screenY};
    // 单击仍由原来的 contextmenu 处理，只阻止画布内部启动另一套拖动。
    event.stopImmediatePropagation();
  };
  const move=event=>{
    if(!down)return;
    if(!(event.buttons&2)){down=null;return;}
    if(Math.hypot(event.screenX-down.x,event.screenY-down.y)<6)return;
    down=null;suppressUntil=Infinity;
    event.preventDefault();event.stopImmediatePropagation();
    // ponytail: 复用桌面窗口接口，不建立第二套坐标或窗口尺寸状态。
    Promise.resolve().then(dragWindow).catch(error=>console.warn('[canvas] 拖动窗口失败',error));
  };
  const up=()=>{down=null;if(suppressUntil)suppressUntil=Date.now()+350;};
  const context=event=>{
    if(Date.now()>=suppressUntil)return;
    suppressUntil=Date.now()+350;
    event.preventDefault();event.stopImmediatePropagation();
  };
  const win=doc.defaultView;
  doc.addEventListener('mousedown',start,true);
  win.addEventListener('mousemove',move,true);
  win.addEventListener('mouseup',up,true);
  win.addEventListener('blur',up);
  win.addEventListener('contextmenu',context,true);
  return ()=>{
    doc.removeEventListener('mousedown',start,{capture:true});
    win.removeEventListener('mousemove',move,{capture:true});
    win.removeEventListener('mouseup',up,{capture:true});
    win.removeEventListener('blur',up);
    win.removeEventListener('contextmenu',context,{capture:true});
  };
}
const IMPORT_BATCH_SIZE=200;
const READY_TIMEOUT=30000;
const IMPORT_TIMEOUT=30000;
const SAVE_TIMEOUT=25000;
// 仅用于读取旧版浏览器回落存档；新存档由资产库 SQLite 统一管理。
const BOARD_STORE_KEY='sfx-artflow-board-v1';
const SAVE_DELAY=800;
const documentKey=document=>JSON.stringify(document&&{...document,assets:document.assets?.map(asset=>({...asset,metadata:{}}))});
/**
 * 一次 persist 里 documentKey 要算好几遍（判同、结账各一遍）。
 * 文档对象每次保存都是新引用，基准则长期不变，所以按对象身份缓存即可。
 */
const documentKeyCache=new WeakMap();
const cachedDocumentKey=document=>{
  if(!document||typeof document!=='object')return documentKey(document);
  const hit=documentKeyCache.get(document);
  if(hit!==undefined)return hit;
  const key=documentKey(document);
  documentKeyCache.set(document,key);
  return key;
};
/**
 * 服务端只需要 base 的形状：boards/nodes 用于三方合并，assets 只用来算「哪些是新增」。
 * 全量 base 会让服务端多解析+克隆一份 900KB 的资产表（941 个资产每个都要过一遍 normalize），
 * 所以这里只发 id —— 语义等价，成本差一个数量级。
 */
const slimBase=base=>base?{...base,assets:(base.assets||[]).map(asset=>({id:asset.id}))}:base;

/** 画板视图入口。返回一个和旧画布实现同形状的句柄，app.js 的调用点不用改。 */
export function mountArtflow(host,{resolve,onCount,onStatus,onSynced,onOpenLibrary,trackLoading=work=>work()}={}){
  if(!host)return null;
  host.innerHTML='';

  const frame=document.createElement('iframe');
  let disposeWindowDrag=()=>{};
  // 类名必须是 cv-artflow-frame，不能用旧的 .cv-frame：
  // app.css 里 .cv-frame 是 tldraw 时代的类，带 pointer-events:none，
  // 同名会命中这个 iframe，鼠标事件全被吞掉 —— 画布完全点不动。
  frame.className='cv-artflow-frame';
  frame.title='艺团画布';
  frame.allow='clipboard-read; clipboard-write';
  // 相对路径：Web 服务版解析成 /artflow/index.html，Tauri 桌面版解析成 src/artflow/index.html。
  // 带时间戳：artflow 的 chunk 文件名带内容哈希，浏览器缓存住旧 index.html 就会去请求
  // 上一版已被清理掉的 chunk → iframe 白屏。入口每次取新的，chunk 照旧走长缓存。
  frame.src=new URL('artflow/index.html?v='+Date.now(),location.href).href;

  const notice=document.createElement('div');
  notice.className='cv-frame-notice';
  notice.hidden=true;

  host.appendChild(frame);
  host.appendChild(notice);
  let activeBoard='';
  const showBoards=(boards,id=activeBoard)=>{
    if(!Array.isArray(boards))return;
    activeBoard=boards.some(board=>board.id===id)?id:boards[0]?.id||'';
  };
  const openLibrary=async()=>{
    if(dirty){
      post({type:'assetvault:command',command:'export-document'});
      if(!await whenSaved()){
        status('画布保存超时，资产库未打开，请重试','error');
        return;
      }
    }
    if(activeBoard)onOpenLibrary?.(activeBoard);
  };

  let ready=false;
  let count=0;
  let lastSignature='';
  let saveTimer=0;
  let initialized=false,dirty=false,busy=false,baseDocument=null,canvasBaseline=null,pendingBoard='';
  let generation=0;
  const importedSources=new Map();
  const unavailableSources=new Set();
  const waiters=new Set();
  const savedWaiters=new Set();
  const importWaiters=new Map();
  const settleSavedWaiters=result=>{
    for(const waiter of [...savedWaiters]){
      if(waiter.settled)continue;
      waiter.settled=true;
      clearTimeout(waiter.timer);
      savedWaiters.delete(waiter);
      waiter.resolve(result);
    }
  };
  const whenSaved=()=>{
    if(!dirty&&!busy)return Promise.resolve(true);
    return new Promise(resolve=>{
      const waiter={resolve,settled:false,timer:0};
      waiter.timer=setTimeout(()=>{
        if(waiter.settled)return;
        waiter.settled=true;
        savedWaiters.delete(waiter);
        resolve(false);
      },SAVE_TIMEOUT);
      savedWaiters.add(waiter);
    });
  };
  const notifyReady=()=>{
    ready=true;
    for(const waiter of [...waiters]){
      if(waiter.settled)continue;
      waiter.settled=true;
      clearTimeout(waiter.timer);
      waiters.delete(waiter);
      waiter.resolve(true);
    }
  };
  const whenReady=()=>{
    if(ready)return Promise.resolve(true);
    return new Promise(resolve=>{
      const waiter={resolve,settled:false,timer:0};
      waiter.timer=setTimeout(()=>{
        if(waiter.settled)return;
        waiter.settled=true;
        waiters.delete(waiter);
        resolve(false);
      },READY_TIMEOUT);
      waiters.add(waiter);
    });
  };

  const status=(text,tone)=>onStatus?.(text,tone);
  const settleImportWaiter=(requestId,result)=>{
    const waiter=requestId&&importWaiters.get(requestId);
    if(!waiter)return false;
    importWaiters.delete(requestId);
    clearTimeout(waiter.timer);
    waiter.resolve(result);
    return true;
  };

  /** 文件先入库，文档只保存引用；base 用于合并库侧同时发生的成员变更。 */
  const persist=async document=>{
    if(!document||!initialized||busy)return;
    if(cachedDocumentKey(document)===cachedDocumentKey(canvasBaseline)){dirty=false;settleSavedWaiters(true);if(pendingBoard)pull();return;}
    busy=true;const version=generation;
    try{
      // Reuse the streaming file importer; project JSON never needs to contain large media bytes.
      let unavailable=0;
      for(const asset of document.assets||[]){
        const source=asset.locator?.originalRef||asset.locator?.fileRef||asset.locator?.previewRef||'';
        if(!/^(blob:|data:)/.test(source))continue;
        if(unavailableSources.has(source)){unavailable++;continue;}
        let uploaded=importedSources.get(source);
        if(!uploaded){
          let blob;
          try{const response=await fetch(source);if(!response.ok)throw Error('画布素材读取失败');blob=await response.blob();}
          catch(error){if(!source.startsWith('blob:'))throw error;unavailableSources.add(source);unavailable++;continue;}
          const node=document.nodes?.find(node=>node.assetId===asset.id);
          const extension=asset.locator.extension||asset.locator.format||blob.type.split('/')[1]?.replace('jpeg','jpg')||'bin';
          const rawName=node?.properties?.name||`画布素材.${extension}`;
          const name=/\.[a-z0-9]+$/i.test(rawName)?rawName:`${rawName}.${extension}`;
          const res=await fetch('/api/library/drop-import',{method:'POST',headers:{...LOCAL_HEADERS,'X-AV-Drop-Name':encodeURIComponent(name),'X-AV-Canvas-Board':encodeURIComponent(node?.boardId||'')},body:blob});
          const result=await res.json();if(!res.ok||!result.asset)throw Error(result.error||'画布素材入库失败');
          uploaded={...result.asset,canvasImportBoard:node?.boardId};importedSources.set(source,uploaded);
        }
        asset.metadata={...asset.metadata,libraryUid:uploaded.uid,canvasImportBoard:uploaded.canvasImportBoard};
        asset.sourceKind='external-reference';
        asset.locator=asset.kind==='image'
          ? {previewRef:uploaded.url,originalRef:uploaded.url,thumbnailRef:uploaded.thumbnail,mimeType:asset.locator.mimeType||'image/png',byteSize:uploaded.bytes}
          : {...asset.locator,fileRef:uploaded.url};
      }
      const res=await fetch('/api/library/artflow-board',{
        method:'PUT',headers:{...LOCAL_HEADERS,'Content-Type':'application/json'},body:JSON.stringify({document,base:slimBase(canvasBaseline)}),
      });
      const result=await res.json();if(!res.ok)throw Error(result.error||'同步画板失败');
      baseDocument=result.document;canvasBaseline=document;
      // 记住这次写入的版本令牌 + 文档本身：下一次 pull 的 If-None-Match 就能命中 304，
      // 于是既不用重解析 900KB 文档，也不会因为 saved!==baseDocument 再给画布下发一次
      // restore-document（那一次通知实测在宿主页面阻塞 250~330ms，用户看到的就是"卡一下"）。
      const writtenEtag=res.headers.get('ETag');
      if(writtenEtag){savedEtag=writtenEtag;savedDocument=result.document;}
      showBoards(baseDocument.boards);
      if(version===generation){
        dirty=false;
        // 这里的 document 可能在上面的 blob 入库循环里被改写过，缓存键已过期：现算一次，别用缓存。
        if(documentKey(document)!==cachedDocumentKey(baseDocument)){canvasBaseline=baseDocument;post({type:'assetvault:command',command:'restore-document',document:baseDocument});}
      }
      onSynced?.(result);
      if(unavailable)status(`${unavailable} 个旧临时素材已失效，请重新导入；其他画布与画板已同步`,'error');
    }catch(error){dirty=true;settleSavedWaiters(false);status(`画板同步未完成：${error.message}`,'error');}
    finally{busy=false;if(!dirty)settleSavedWaiters(true);if(dirty&&version!==generation)scheduleSave();else if(!dirty&&pendingBoard)pull();}
  };

  /**
   * 读存档：服务端优先，本地回落。
   *
   * 打开画布时这一发请求是整个画布里唯一「没人点也必须发」的网络调用，一旦它抛
   * TypeError（Failed to fetch），画布会空白、只能重开。现实里这种情况多半是瞬时的：
   * 界面刚重载 / 后台刚重启 / 请求被页面导航打断。之前一次失败就直接 toast
   * 「网络请求失败，请检查网络、代理及后台服务」并把初始化整个中断 —— 见 2026-11-13 反馈。
   * 现在：网络层失败先退避重试两次；仍失败才回落到本地副本，并给一句可执行的提示，
   * 不再把画布留白。
   */
  let savedEtag='',savedDocument=null;
  const fetchSaved=async()=>{
    try{
      const res=await fetch('/api/library/artflow-board',{headers:{...LOCAL_HEADERS,...(savedEtag&&savedDocument?{'If-None-Match':savedEtag}:{})},cache:'no-store'});
      if(res.status===304&&savedDocument)return {saved:savedDocument};
      if(res.ok){
        const saved=await res.json();
        savedEtag=res.headers.get('ETag')||'';savedDocument=saved||null;
        return {saved:saved||null};
      }
      if(res.status===404)return {saved:null};
      return {error:Error('无法读取共享画板，请检查后台服务')};
    }catch(error){return {network:error};}
  };
  const readSaved=async()=>{
    let last=null;
    for(const wait of [0,200,600]){
      if(wait)await new Promise(done=>setTimeout(done,wait));
      const result=await fetchSaved();
      if(result.saved!==undefined)return result.saved;
      if(result.error){status(result.error.message,'error');throw result.error;}
      last=result.network;
    }
    if(last)console.warn('[canvas] 画板存档读取失败：',last.message);
    let local=null;
    try{local=JSON.parse(localStorage.getItem(BOARD_STORE_KEY)||'null');}catch{local=null;}
    if(local){status('画板后台暂时没响应，已用本地副本打开','error');return local;}
    const error=Error('画板后台暂时没有响应，请稍后重新打开画布');
    status(error.message,'error');
    throw error;
  };

  /** 画布内容变了就存档。合并高频变化（拖拽一次会连着推几十次快照）。 */
  const scheduleSave=()=>{
    if(!initialized)return;
    dirty=true;generation++;
    clearTimeout(saveTimer);
    saveTimer=setTimeout(()=>{
      saveTimer=0;
      post({type:'assetvault:command',command:'export-document'});
    },SAVE_DELAY);
  };
  /**
   * 文档内容的字符串指纹（按对象身份缓存）。
   * 回拉要判"服务端那份变了没有"，原来是每次都 stringify 两份 ~900KB 文档；
   * 而 baseDocument 的身份在写入/回拉后是稳定的，缓存一次就够，省掉重复的全量序列化。
   */
  const docTextCache=new WeakMap();
  const documentText=doc=>{
    if(!doc)return 'null';
    const hit=docTextCache.get(doc);
    if(hit!==undefined)return hit;
    const text=JSON.stringify(doc);
    docTextCache.set(doc,text);
    return text;
  };
  const pull=async()=>{
    if(!initialized||dirty||busy)return;
    busy=true;
    try{
      const saved=await readSaved();
      // 与手里那份是同一个对象（304 命中 / 刚写完自己那份）→ 什么都不用做。
      // 以前这里会全量 upgradeCanvasRefs + stringify 两份文档，必要时还会再给画布下发一次
      // restore-document：一次通知在宿主页面实测阻塞 250~330ms，画布 rAF 跟着停摆 —— 就是"卡一下"。
      if(saved&&saved===baseDocument){
        if(pendingBoard){post({type:'assetvault:command',command:'select-board',boardId:pendingBoard});pendingBoard='';}
        return;
      }
      upgradeCanvasRefs(saved);
      if(!dirty&&saved&&documentText(saved)!==documentText(baseDocument)){
        baseDocument=saved;canvasBaseline=saved;
        showBoards(saved.boards);
        post({type:'assetvault:command',command:'restore-document',document:saved});
        onSynced?.();
      }else if(!dirty&&saved)baseDocument=saved;
      if(pendingBoard){post({type:'assetvault:command',command:'select-board',boardId:pendingBoard});pendingBoard='';}
    }catch{}finally{busy=false;if(dirty)scheduleSave();}
  };

  const onMessage=event=>{
    if(event.source!==frame.contentWindow)return;
    const data=event.data;
    if(!data||typeof data.type!=='string')return;
    if(data.type==='assetvault:ready'){
      syncAppearance();
      status(null);
      // 首次就绪：把上次的画板恢复回来（服务端存档优先，本地回落）。
      readSaved().then(saved=>{
        // 老存档在送进画布之前先把引用图升级成四档，避免旧画布继续以原图纹理渲染。
        upgradeCanvasRefs(saved);
        baseDocument=saved;canvasBaseline=saved;
        showBoards(saved?.boards);
        initialized=true;
        if(saved)post({type:'assetvault:command',command:'restore-document',document:saved});
        else {notifyReady();scheduleSave();}
        onSynced?.();
      }).catch(()=>{});
      return;
    }
    if(data.type==='assetvault:restore-result'){
      if(!data.ok){status('画布恢复失败，原存档已保留','error');initialized=false;return;}
      canvasBaseline=Array.isArray(baseDocument)?null:data.document;
      notifyReady();
      if(pendingBoard){post({type:'assetvault:command',command:'select-board',boardId:pendingBoard});pendingBoard='';}
      scheduleSave();return;
    }
    if(data.type==='assetvault:document-changed'){showBoards(data.boards,data.activeBoardId);scheduleSave();return;}
    if(data.type==='assetvault:open-library-board'){if(data.boardId)activeBoard=data.boardId;void openLibrary();return;}
    if(data.type==='assetvault:import-result'){
      const pending=settleImportWaiter(data.requestId,data);
      // 没有 requestId 的是旧协议或文件拖入；兼容原提示，新的批量发送由调用方统一展示。
      if(!pending){
        if(data.ok)status(`已导入 ${data.count} 个资产`);
        else status(data.message||'导入失败','error');
      }
      return;
    }
    if(data.type==='assetvault:document-result'){
      if(!data.document){
        settleSavedWaiters(false);
        status('画布没有返回可保存的文档，资产库未打开，请重试','error');
        return;
      }
      persist(data.document);
      return;
    }
    if(data.type==='assetvault:snapshot-result'){
      const list=Array.isArray(data.elements)?data.elements:[];
      count=list.length;
      onCount?.(count);
      // 快照签名变了才算内容变化，避免只是相机移动就触发一次全量存档。
      const signature=list.map(el=>`${el.id}:${el.x},${el.y},${el.width},${el.height}`).join('|');
      if(signature!==lastSignature){
        lastSignature=signature;
        // Document changes (including empty boards, names and media) drive persistence.
      }
    }
  };
  window.addEventListener('message',onMessage);
  const pollTimer=setInterval(()=>{if(!document.hidden){if(dirty&&!busy&&!saveTimer)scheduleSave();else if(document.body.dataset.route==='canvas')pull();}},3000);
  window.addEventListener('focus',pull);
  const onBoardChange=()=>{pull();};
  window.addEventListener('assetvault:board-changed',onBoardChange);

  // 产物没构建时，服务端会回 404 JSON 而不是应用。同源可读文档正文，据此给出可操作的提示。
  function syncAppearance(){
    try{
      const doc=frame.contentDocument;if(!doc?.head)return;
      const palette=getComputedStyle(document.documentElement);
      let style=doc.getElementById('assetvault-theme');
      if(!style){style=doc.createElement('style');style.id='assetvault-theme';doc.head.append(style);}
      // Only the workspace default follows the host; personal board backgrounds win.
      const color=palette.getPropertyValue('--av-bg-color').trim()||'#0d1117';
      style.textContent=`[data-bp-board-background="theme"]{--bp-canvas-bg:${color}!important;--bp-canvas-bg-image:${palette.getPropertyValue('--av-bg-image')||'none'}!important;background-color:${color}!important}`;
      const light=document.documentElement.dataset.theme==='light';
      if(light)style.textContent+=`:root{color-scheme:light;--ui-bg-color:#f7f8fa!important;--ui-text:#26313c!important;--ui-border:#d7dde3!important;--ui-hover:#e4e9ee!important;--button-bg-color:#eef1f4!important;--bp-ui-surface:#f7f8fa!important;--bp-ui-surface-strong:#ffffff!important;--bp-ui-raised:#ffffff!important;--bp-ui-subdued:#edf0f3!important;--bp-ui-text:#26313c!important;--bp-ui-muted:#626e7b!important;--bp-ui-border:#d7dde3!important;--bp-ui-hover:#e4e9ee!important;--bp-accent:#4e751f!important;--bp-accent-soft:#e4ecd9!important}`;

    }catch{/* The frame may still be navigating. */}
  }
  window.addEventListener('assetvault:appearance-changed',syncAppearance);
  frame.addEventListener('load',()=>{
    syncAppearance();
    let text='';
    try{text=frame.contentDocument?.body?.textContent||'';}catch{text='';}
    if(!text.includes('artflow')&&!frame.contentDocument?.querySelector('#root')){
      notice.hidden=false;
      notice.innerHTML='<b>画布产物未构建</b><span>请在 apps/artflow 执行 <code>npm run build</code>，再在 apps/assetvault 执行 <code>npm run build:library</code>。</span>';
      status('画布产物未构建','error');
      return;
    }
    shieldContextMenu();
  });

  /** 画布是独立应用，宿主那条右键拦截管不到它 —— iframe 里的文档空白处右键仍会漏出
   *  WebView2 原生菜单（返回 / 刷新 / 另存为 / 打印 / 检查）。同源就直接挂到子文档上：
   *  不用改画布源码，也不影响它单独运行时的手感（只在这个嵌入场景生效）。
   *  画布自己的节点菜单先 preventDefault 再弹，不受影响；输入框与选中文字仍放行，
   *  复制粘贴不破。 */
  const shieldContextMenu=()=>{
    try{
      const doc=frame.contentDocument;
      if(!doc||doc.__avContextShield)return;
      doc.__avContextShield=true;
      const invoke=window.__TAURI__?.core?.invoke;
      if(typeof invoke==='function'){
        disposeWindowDrag();
        disposeWindowDrag=bindCanvasWindowDrag(doc,()=>invoke('desktop_window_action',{action:'drag-right'}));
      }
      doc.addEventListener('contextmenu',event=>{
        const target=event.target;
        if(target?.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""]'))return;
        if(String(doc.getSelection?.()||'').trim())return;
        event.preventDefault();
      });
    }catch{/* 跨域或还没就绪：跳过，不影响画布本身 */}
  };

  const post=(message)=>{
    try{frame.contentWindow?.postMessage(message,'*');}catch{/* iframe 还没起来或已被销毁 */}
  };

  /**
   * 库页面自己的长帧观测，结果转发给画布里的性能 HUD。
   *
   * 画布是 iframe，与这个页面同源 → 同一个渲染进程、同一根主线程：
   * 库页面被一段长任务占住时，画布的 rAF 一样停摆、掉帧几十上百，
   * 但 LoAF 只会记在"发生阻塞的那个文档"上，画布内的 HUD 拿到的永远是 0 条。
   * 这正好解释了"明显卡顿、日志里却一条长帧都没有"。
   * 上限 3 条/秒，避免长帧风暴把画布的环形缓冲刷满。
   */
  let hostStallObserver=null;
  const watchHostStalls=()=>{
    if(hostStallObserver)return;
    const PO=window.PerformanceObserver;
    if(typeof PO!=='function')return;
    const supported=PO.supportedEntryTypes||[];
    const type=supported.includes('long-animation-frame')?'long-animation-frame'
      :(supported.includes('longtask')?'longtask':'');
    if(!type)return;
    const isLoaf=type==='long-animation-frame';
    let budget=3,windowStart=performance.now();
    try{
      hostStallObserver=new PO(list=>{
        for(const entry of list.getEntries()){
          const now=performance.now();
          if(now-windowStart>=1000){budget=3;windowStart=now;}
          if(budget<=0)continue;
          budget-=1;
          const blocking=isLoaf?Number(entry.blockingDuration??entry.duration):Number(entry.duration);
          post({type:'assetvault:host-long-frame',
            durationMs:Number(entry.duration)||0,
            blockingMs:Number(blocking)||0,
            ts:performance.timeOrigin+entry.startTime});
        }
      });
      hostStallObserver.observe({type});
    }catch{hostStallObserver=null;}
  };
  watchHostStalls();

  /**
   * 嵌入模式没有画布的命令面板，Alt+P 就成了性能 HUD 唯一的常驻开关。
   *
   * 画布自己那条快捷键只在 iframe 有焦点时生效；用户多半是在外层资产库里挂着鼠标，
   * 所以宿主这一层也接一次，转发给画布而不是各写一套 HUD 逻辑。
   */
  const onHudKey=event=>{
    if(!event.altKey||event.ctrlKey||event.metaKey)return;
    if(String(event.key||'').toLowerCase()!=='p')return;
    event.preventDefault();event.stopPropagation();
    post({type:'assetvault:command',command:'toggle-hud'});
  };
  window.addEventListener('keydown',onHudKey,true);

  const api={
    frame,
    ready:()=>ready,
    count:()=>count,
    refresh:pull,
    openBoard(id){return trackLoading(async()=>{pendingBoard=id;await whenReady();await pull();},'正在加载画布…');},
    /** 把资产引用铺到画布，按 200 条顺序发送并等待每一批的真实回执。 */
    async addAssets(list, dropClientPoint, placement){
      if(!await whenReady()){
        return {ok:false,count:0,attempted:Array.isArray(list)?list.length:0,skipped:Array.isArray(list)?list.length:0,
          message:'画布尚未就绪，请稍后重试'};
      }
      const refs=[];
      let unresolved=0;
      for(const item of (list||[])){
        const info=item&&item.src?item:(resolve?resolve(item&&item.uid):null);
        if(!info||!info.src){unresolved++;continue;}
        const kind=info.kind==='video'||info.kind==='audio'?info.kind:'image';
        const src=kind==='video'
          ? (info.playbackSrc||info.videoUrl||info.play||info.src)
          :kind==='audio'
            ? (info.playbackSrc||info.audioUrl||info.play||info.src)
            :info.src;
        if(!src){unresolved++;continue;}
        refs.push({uid:item&&item.uid||info.uid||'',src,
          thumbnailSrc:info.thumbnail||info.cover||'',mediumSrc:info.medium||'',originalSrc:info.original||'',
          pixelWidth:info.pixelWidth||info.width||0,pixelHeight:info.pixelHeight||info.height||0,
          name:info.name||info.title,kind,mimeType:info.mimeType});
      }
      if(!refs.length){
        return {ok:false,count:0,attempted:Array.isArray(list)?list.length:0,skipped:unresolved,
          message:'没有可发送的图片、视频或音频地址'};
      }
      let count=0,skipped=unresolved,duplicateCount=0,boardName='',message='';
      const skippedReasons=[];
      let sequence=0;
      for(let offset=0;offset<refs.length;offset+=IMPORT_BATCH_SIZE){
        const batch=refs.slice(offset,offset+IMPORT_BATCH_SIZE);
        const requestId=`canvas-import-${Date.now()}-${++sequence}`;
        const result=await new Promise(resolve=>{
          const timer=setTimeout(()=>{
            importWaiters.delete(requestId);
            resolve({ok:false,count:0,attempted:batch.length,skipped:batch.length,
              message:'画布导入响应超时，请检查画布是否仍在运行'});
          },IMPORT_TIMEOUT);
          importWaiters.set(requestId,{resolve,timer});
          post({type:'assetvault:import-refs',requestId,refs:batch,dropClientPoint,layout:placement?.layout});
        });
        if(result?.layout&&placement)placement.layout=result.layout;
        count+=Number(result?.count)||0;
        skipped+=Number(result?.skipped)||0;
        duplicateCount+=Number(result?.duplicateCount)||0;
        boardName=result?.boardName||boardName;
        if(Array.isArray(result?.skippedReasons))skippedReasons.push(...result.skippedReasons);
        if(!result?.ok){
          message=result?.message||'画布未完成导入';
          break;
        }
      }
      return {ok:count>0&&!message,count,attempted:Array.isArray(list)?list.length:refs.length,skipped,
        duplicateCount,boardName,skippedReasons:skippedReasons.slice(0,8),message,layout:placement?.layout};
    },
    /** 缩放到刚好装下全部内容（Artflow 自带的适应算法）。 */
    fit(){post({type:'assetvault:command',command:'fit'});},
    /** 用 Artflow 自带的瀑布流排列把画布上的元素重排。 */
    arrange(){post({type:'assetvault:command',command:'arrange'});},
    /** 读回画布元素快照（调试与外部脚本用）。 */
    snapshot(){post({type:'assetvault:command',command:'snapshot'});},
    /** 显示/隐藏性能监测 HUD（与画布内 Alt+P 同一入口）。 */
    toggleHud(){post({type:'assetvault:command',command:'toggle-hud'});},
    destroy(){
      disposeWindowDrag();
      try{hostStallObserver?.disconnect();}catch{/* ignore */}
      hostStallObserver=null;
      window.removeEventListener('keydown',onHudKey,true);
      window.removeEventListener('assetvault:appearance-changed',syncAppearance);
      window.removeEventListener('message',onMessage);
      window.removeEventListener('focus',pull);
      window.removeEventListener('assetvault:board-changed',onBoardChange);
      clearInterval(pollTimer);clearTimeout(saveTimer);
      for(const waiter of importWaiters.values())clearTimeout(waiter.timer);
      importWaiters.clear();
      for(const waiter of waiters){clearTimeout(waiter.timer);waiter.resolve(false);}
      waiters.clear();
      settleSavedWaiters(false);
      importedSources.clear();
      unavailableSources.clear();
      frame.remove();
      notice.remove();
    },
  };
  window.__avArtflow=api;
  return api;
}
