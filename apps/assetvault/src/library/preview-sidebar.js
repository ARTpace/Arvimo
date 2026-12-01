import {esc} from './html-esc.js';
import {icon} from './icon-set.js';
import {sizeText} from './download-card.js';
import {platformLabel} from './platforms.js';

export function previewHeader(model, {width=model.width,height=model.height,index=0,count=1}={}){
 const name=model.name||model.title||'未命名资产';
 const ext=String(model.ext||name.match(/\.([a-z0-9]+)$/i)?.[1]||'').replace(/^\./,'').toUpperCase();
 const kind=model.assetType||model.kind||'images';
 const typeLabel=/model|3d/.test(kind)?'3D':/video/.test(kind)?'视频':'图片';
 const glyph=/model|3d/.test(kind)?'cube':/video/.test(kind)?'play':'image';
 const fact=(glyph,text,label)=>text?`<span title="${esc(label)}" aria-label="${esc(label+': '+text)}">${icon(glyph)}${esc(text)}</span>`:'';
 const local=model.platform==='local'||!!model.localRoot;
 const source=local?'本地':model.platform?platformLabel(model.platform):'';
 return `<header class="pv-heading"><h2 title="${esc(name)}">${esc(name)}</h2></header><div class="pv-facts">${fact(glyph,ext||typeLabel,'类型')}${fact('scan',width&&height?`${width} × ${height}`:'','尺寸')}${fact('file',model.bytes?sizeText(model.bytes):'','大小')}${count>1?fact('image',`${index+1} / ${count}`,'当前内容'):''}</div><div class="pv-origin">${icon(local?'folder':'globe')}<span>${esc([source,model.author].filter(Boolean).join(' · '))}</span></div>`;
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
  panel.replaceChildren();panel.hidden=true;panel.dataset.assetKey=key;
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
}

/** Only an outside press followed by an outside release dismisses the preview. */
export function setupPreviewDismiss(dialog){
 if(!dialog||dialog.dataset.dismissReady)return;
 dialog.dataset.dismissReady='1';
 let outside=false;
 const isOutside=event=>{
  if(event.target!==dialog)return false;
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
  panel.hidden=!panel.hidden;
  button.setAttribute('aria-expanded',String(!panel.hidden));
 };
 doc.addEventListener('pointerdown',event=>{
  const panel=dialog.querySelector('.pv-info-panel');
  if(!panel||panel.hidden)return;
  if(anchor.contains(event.target)||panel.contains(event.target))return;
  panel.hidden=true;button.setAttribute('aria-expanded','false');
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
 button.onclick=()=>{const hidden=dialog.classList.toggle('pv-sidebar-hidden');button.setAttribute('aria-expanded',String(!hidden));};
}
