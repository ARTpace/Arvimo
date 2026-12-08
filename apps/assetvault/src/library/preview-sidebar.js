import {esc} from './html-esc.js';
import {icon} from './icon-set.js';
import {sizeText} from './download-card.js';
import {platformLabel} from './platforms.js';

export function previewHeader(model, {width=model.width,height=model.height,index=0,count=1}={}){
 // 服务端以前给多图笔记标题加过「(1/2)」，这里也兜一层，老缓存打开同样干净。
 const name=String(model.name||model.title||'未命名资产').replace(/\s*[（(]\d+\s*\/\s*\d+[）)]\s*$/,'');
 const ext=String(model.ext||name.match(/\.([a-z0-9]+)$/i)?.[1]||'').replace(/^\./,'').toUpperCase();
 const kind=model.assetType||model.kind||'images';
 const isMedia=!/model|3d/i.test(kind)&&/image|photo|video/i.test(kind);
 const typeLabel=/model|3d/.test(kind)?'3D':/video/i.test(kind)?'视频':'图片';
 const glyph=/model|3d/.test(kind)?'cube':/video/i.test(kind)?'play':'image';
 const fact=(glyph,text,label)=>text?`<span title="${esc(label)}" aria-label="${esc(label+': '+text)}">${icon(glyph)}${esc(text)}</span>`:'';
 const local=model.platform==='local'||!!model.localRoot;
 // 小红书笔记的来源行只留作者 / 日期，平台名由内容区语义承担，不再重复占位。
 const source=local?'本地':model.platform==='xiaohongshu'?'':model.platform?platformLabel(model.platform):'';
 // 图片 / 视频侧栏不要尺寸和「1 / 2」标识，类型并入下面这一行来源信息。
 const facts=isMedia?'':`<div class="pv-facts">${fact(glyph,ext||typeLabel,'类型')}${fact('scan',width&&height?`${width} × ${height}`:'','尺寸')}${fact('file',model.bytes?sizeText(model.bytes):'','大小')}${count>1?fact('image',`${index+1} / ${count}`,'当前内容'):''}</div>`;
 const originKind=isMedia?`${icon(glyph)}<span class="pv-origin-kind">${esc(typeLabel)}</span>`:'';
 // 空 span 会触发 .pv-origin:has(span:empty) 把整行藏掉，连带作者 / 日期一起消失。
 const originText=[source,model.author].filter(Boolean).join(' · ');
 return `<header class="pv-heading"><h2 title="${esc(name)}">${esc(name)}</h2></header>${facts}<div class="pv-origin${isMedia?' pv-origin-compact':''}">${originKind}${icon(local?'folder':'globe')}${originText?`<span>${esc(originText)}</span>`:''}</div>`;
}

/** 图内文字（OCR）：只在这张图真的被提取过文字时出现，收起状态不占版面。
 *  单独请求而不是塞进 model：正文最长 4000 字，塞进每页资产模型会让分页接口白胖一圈。
 *  结果按 uid 缓存在会话内，来回翻图不重复打接口。 */
const ocrCache=new Map();
function hydrateOcr(root,model){
 const uid=String(model?.uid||'');if(!uid)return;
 const paint=text=>{
  if(!text||root.querySelector('.pv-ocr'))return;
  const host=root.querySelector('.pv-origin')||root.querySelector('.pv-heading');
  if(!host)return;
  const details=root.ownerDocument.createElement('details');
  details.className='pv-ocr';
  details.innerHTML=`<summary>${icon('type')}<span>图内文字</span></summary><p>${esc(text)}</p>`;
  host.after(details);
 };
 if(ocrCache.has(uid)){paint(ocrCache.get(uid));return;}
 fetch(`/api/library/ocr/entry?uid=${encodeURIComponent(uid)}`,{headers:{'X-SFX-Local':'1'},cache:'no-store'})
  .then(response=>response.ok?response.json():null)
  .then(data=>{const text=String(data?.text||'').trim();ocrCache.set(uid,text);paint(text);})
  .catch(()=>{});
}

/** 保留平台渲染器及参数事件，只将低频介绍和参数归入同一结构。 */
export function compactPreview(root,model){
 if(!root||!model)return;
 root.classList.add('pv-sidebar');
 const old=root.querySelector('.pv-heading');
 if(!old){
  root.querySelectorAll(':scope > .eyebrow,:scope > h2,:scope > .author-name').forEach(el=>el.remove());
  root.insertAdjacentHTML('afterbegin',previewHeader(model));
  const info=root.ownerDocument.createElement('details');info.className='pv-extra';
  info.innerHTML=`<summary>${icon('help')}<span>详细信息</span></summary>`;
  root.querySelectorAll(':scope > .details-stats,:scope > .detail-license,:scope > .picture-description').forEach(el=>info.append(el));
  if(info.children.length>1)root.append(info);
 }
 // 图内文字排在来源行下面；没有提取过文字的资产不会多出一块空白。
 root.querySelector('.pv-ocr')?.remove();
 hydrateOcr(root,model);
 const sourceLinks=new Set();
 root.querySelectorAll('.source-link').forEach(link=>{
  const href=link.getAttribute('href');if(sourceLinks.has(href)){link.remove();return;}sourceLinks.add(href);
  if(!/^https?:\/\//i.test(link.getAttribute('href')||'')){link.remove();return;}
  link.title='查看原网页';link.setAttribute('aria-label','查看原网页');link.innerHTML=icon('external')+'<span>原网页</span>';
  root.querySelector('.preview-actions')?.append(link);
 });
 root.querySelectorAll('.preview-actions button,.preview-actions a').forEach(el=>{
  const label=el.getAttribute('aria-label')||el.title||el.textContent.trim();
  if(label){el.title=label;el.setAttribute('aria-label',label);}
 });
 const dialog=root.closest('dialog');
 const panel=infoPanelFor(dialog);
 if(!panel)return;
 const infoButton=dialog.querySelector('.pv-info-button');
 const key=model.uid||model.name||model.title||'';
 if(panel.dataset.assetKey!==key){
  panel._pvAnim?.cancel?.();
  panel.replaceChildren();panel.hidden=true;panel.dataset.assetKey=key;
  panel.classList.remove('pv-info-tags-only');
  infoButton?.setAttribute('aria-expanded','false');
 }
 // 面板只装「信息」：标签 + 兜底规格。资产标题/尺寸/来源/动作行都留在侧栏，
 // 不再往面板里塞一份 .gallery-asset-meta —— 那份是给老的底部 HUD 用的，进面板后
 // 和标签挤在同一块区域，两边互相压字。
 // 标签是「信息」，统一收进 ⓘ 面板；侧栏只留标题 / 来源 / 内容正文 / 动作行。
 // 平台原始标签（.picture-tags，图站只读简版）以前压根匹配不到，于是同一个资产在
 // 小红书走 .picture-tags、在已入库资产走 .asset-tags，标签就分散在两个界面里。
 // 上一轮可能只是「还没取到标签」时的保底块：标签一到就把它撤掉，别让
 // 「类型 / 来源 / 标签：暂无」和真标签挤在同一张面板里。
 panel.querySelector('.pv-info-fallback')?.remove();
 for(const node of root.querySelectorAll(':scope > .asset-tags,:scope > .picture-tags')){
  const slot=node.classList.contains('asset-tags')?'.asset-tags':'.picture-tags';
  panel.querySelector(slot)?.remove();
  panel.append(node);
 }
 // ⓘ 是固定的导航入口：面板没内容时给一段保底信息，绝不因为「面板空」把按钮藏掉
 //（以前 anchor.hidden=!panel.children.length，没描述、没入库标签的资产按钮直接消失）。
 if(!panel.children.length)panel.innerHTML=infoFallback(model);
 // 只剩标签时，面板本身不该再画一圈外框；让每个标签的边框去定义形状。
 panel.classList.toggle('pv-info-tags-only',panel.children.length>0&&[...panel.children].every(el=>el.matches('.asset-tags,.picture-tags')));
}

/** Capture the discovery list before a preview (which may open asynchronously). */
export function discoveryPreviewReturn(trigger){
 const grid=trigger?.closest('#grid');
 if(!grid)return;
 const doc=grid.ownerDocument;
 const scroller=doc.getElementById('app-scroll')||doc.scrollingElement;
 const top=scroller?.scrollTop,left=scroller?.scrollLeft;
 return ()=>{
  if(doc.body.dataset.route!=='discover'||doc.querySelector('dialog[open]'))return;
  if(trigger.isConnected&&!trigger.closest('[hidden],[inert]')&&trigger.getClientRects().length){
   trigger.focus({preventScroll:true});
  }else{
   const search=doc.getElementById('asset-query');
   if(search?.getClientRects().length)search.focus({preventScroll:true});
   else{
    grid.tabIndex=-1;
    grid.focus({preventScroll:true});
   }
  }
  scroller?.scrollTo({top,left,behavior:'instant'});
 };
}

/** Only an outside press followed by an outside release dismisses the preview. */
export function setupPreviewDismiss(dialog){
 if(!dialog||dialog.dataset.dismissReady)return;
 dialog.dataset.dismissReady='1';
 let outside=false;
 const isOutside=event=>{
  if(event.target!==dialog)return false;
  // 预览里的 AI 灵动岛是独立 popover，纸条会伸到弹窗几何范围外；
  // 点在岛上（含纸条）不能被当成点遮罩，否则一点解析文本就退出大图预览。
  const insight=event.currentTarget?.ownerDocument?.querySelector('[data-tool-insight-island]:popover-open');
  if(insight){
   const boxes=[insight,...insight.querySelectorAll('.pv-island-drawer,.pv-island-print')].map(el=>el.getBoundingClientRect());
   if(boxes.some(r=>event.clientX>=r.left&&event.clientX<=r.right&&event.clientY>=r.top&&event.clientY<=r.bottom))return false;
  }
  const r=dialog.getBoundingClientRect();
  return event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom;
 };
 dialog.addEventListener('pointerdown',event=>{outside=event.button===0&&isOutside(event);});
 dialog.addEventListener('pointerup',event=>{const close=outside&&isOutside(event);outside=false;if(close)dialog.close();});
 dialog.addEventListener('pointercancel',()=>{outside=false;});
 // 模态弹窗会让 body 的其他子节点 inert；桌面窗口按钮需成为当前弹窗的后代。
 const syncChrome=()=>{
  const chrome=dialog.ownerDocument.getElementById('arvimo-window-chrome');
  if(!chrome)return;
  if(dialog.open)dialog.append(chrome);
  else if(chrome.parentElement===dialog)dialog.ownerDocument.body.append(chrome);
  try{if(chrome.matches(':popover-open'))chrome.hidePopover();chrome.showPopover?.();}catch{}
 };
 if(typeof MutationObserver!=='undefined')new MutationObserver(syncChrome).observe(dialog,{attributes:true,attributeFilter:['open']});
 dialog.addEventListener('close',syncChrome);
}

/** 面板为空时的保底信息：类型 / 尺寸 / 大小 / 来源 —— 这些字段任何资产都有，
 *  不依赖平台补不补标签和描述。ⓘ 因此永远点开有东西。 */
function infoFallback(model){
 const kind=String(model?.assetType||model?.kind||'');
 const typeWord=/model|3d/.test(kind)?'3D':/video/.test(kind)?'视频':'图片';
 const facts=[];
 const ext=String(model?.ext||'').replace(/^\./,'');
 facts.push(['类型',ext?ext.toUpperCase():typeWord]);
 const width=Number(model?.width)||0,height=Number(model?.height)||0;
 if(width&&height)facts.push(['尺寸',`${width} × ${height}`]);
 if(model?.bytes)facts.push(['大小',sizeText(model.bytes)]);
 const local=model?.platform==='local'||!!model?.localRoot;
 const source=local?'本地':model?.platform?platformLabel(model.platform):'';
 if(source||model?.author)facts.push(['来源',[source,model?.author].filter(Boolean).join(' · ')]);
 const rows=facts.map(([label,value])=>`<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('');
 return `<div class="pv-info-fallback"><dl>${rows}</dl><p class="pv-info-empty">标签：暂无</p></div>`;
}

/** 预览弹窗头部的动作组：[ⓘ 资产信息] [▤ 折叠侧栏] [× 关闭]。
 *  以前 ⓘ 是 compactPreview 随手插在 .preview-layout 右下角的一块浮层，图集模式又被
 *  local-files 搬进底部 HUD —— 同一枚按钮在普通 / 3D / 图集 / 小红书四种形态里位置和外观全不同。
 *  收进头部后只有一份：位置、尺寸、间距都跟着标题栏走。 */
function headerActionsFor(dialog){
 const close=dialog?.querySelector('.dialog-header [data-close]');
 if(!close)return null;
 const header=close.closest('.dialog-header')||close.parentElement;
 if(!header)return null;
 let group=header.querySelector('.pv-head-actions');
 if(!group){
  group=dialog.ownerDocument.createElement('div');
  group.className='pv-head-actions';
  close.before(group);
  group.append(close);
 }
 return group;
}

/** 面板展开 / 收起用一段短过渡，而不是 hidden 一刀切。
 *  关闭要等动画结束再 hidden，期间重新打开会先取消上一段，避免闪一下又被藏掉。 */
function setInfoPanelOpen(panel,button,open){
 const doc=panel.ownerDocument;
 const reduced=doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 panel._pvAnim?.cancel?.();
 button?.setAttribute('aria-expanded',String(open));
 if(open){
  panel.hidden=false;
  if(reduced)return;
  panel._pvAnim=panel.animate(
   [{opacity:0,transform:'translateY(-6px) scale(.985)'},{opacity:1,transform:'translateY(0) scale(1)'}],
   {duration:190,easing:'cubic-bezier(.22,.8,.24,1)'}
  );
  return;
 }
 if(panel.hidden)return;
 if(reduced){panel.hidden=true;return;}
 const anim=panel.animate(
  [{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(-4px) scale(.99)'}],
  {duration:130,easing:'ease-in'}
 );
 panel._pvAnim=anim;
 anim.onfinish=()=>{if(panel._pvAnim===anim)panel.hidden=true;};
}

/** ⓘ 与它的信息面板：按钮在头部动作组里，面板挂在画布（.viewer-wrap）自己的右上角，
 *  这样无论哪种预览形态，面板都贴着「左边界面的右边缘」，不会飘到画布中间，也不压侧栏。 */
function infoAnchorFor(dialog){
 const group=headerActionsFor(dialog);
 if(!group)return null;
 const existing=group.querySelector('.pv-info-anchor');
 if(existing)return existing;
 const doc=dialog.ownerDocument;
 const anchor=doc.createElement('div');
 anchor.className='pv-info-anchor';
 anchor.innerHTML=`<button type="button" class="pv-info-button" title="资产信息" aria-label="资产信息" aria-expanded="false"><i><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 10.5v7M12 6.4h.01"/></svg></i></button>`;
 group.prepend(anchor);
 const button=anchor.querySelector('.pv-info-button');
 button.onclick=()=>{
  const panel=infoPanelFor(dialog);
  if(!panel)return;
  setInfoPanelOpen(panel,button,panel.hidden);
 };
 doc.addEventListener('pointerdown',event=>{
  const panel=dialog.querySelector('.pv-info-panel');
  if(!panel||panel.hidden)return;
  if(anchor.contains(event.target)||panel.contains(event.target))return;
  setInfoPanelOpen(panel,button,false);
 },true);
 return anchor;
}

/** 面板的宿主是画布，而不是头部：定在画布右上角（= 侧栏左缘），高度够用即可滚动。 */
function infoPanelFor(dialog){
 if(!dialog)return null;
 const existing=dialog.querySelector('.pv-info-panel');
 if(existing)return existing;
 const stage=dialog.querySelector('.viewer-wrap')||dialog.querySelector('.preview-layout');
 if(!stage)return null;
 const panel=dialog.ownerDocument.createElement('div');
 panel.className='pv-info-panel pv-sidebar';
 panel.hidden=true;
 stage.append(panel);
 return panel;
}

export function setupPreviewSidebarToggle(dialog){
 const group=headerActionsFor(dialog);
 if(!group||group.querySelector('[data-preview-sidebar-toggle]'))return;
 infoAnchorFor(dialog);
 const button=dialog.ownerDocument.createElement('button');
 button.type='button';button.className='icon-button pv-sidebar-toggle';
 button.setAttribute('data-preview-sidebar-toggle','');button.setAttribute('aria-expanded','true');
 button.title='显示 / 隐藏信息栏';button.setAttribute('aria-label',button.title);
 button.innerHTML=dialog.id==='file-preview-dialog'?'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M9 4v16"/></svg>':icon('list');
 // 顺序固定：ⓘ 在折叠键左边，关闭键永远最后。
 group.insertBefore(button,group.querySelector('[data-close]'));
 button.onclick=()=>{
  const hidden=dialog.classList.toggle('pv-sidebar-hidden');
  button.setAttribute('aria-expanded',String(!hidden));
  // 折叠过渡期间侧栏内容仍有少量可见度；立即 inert，避免焦点 / 点击落进正在消失的面板。
  for(const panel of dialog.querySelectorAll('.model-details, #file-preview-details'))panel.inert=hidden;
 };
}
