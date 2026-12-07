import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import {compactPreview,previewHeader,setupPreviewDismiss,discoveryPreviewReturn} from '../src/library/preview-sidebar.js';
import {createDragPayload} from '../src/library/drag-payload.js';
import {createLocalFiles} from '../src/library/local-files.js';

test('在线多图与本地单图共用工具栏，平台推荐不替换图集缩略图',async t=>{
 const {document}=parseHTML('<html><body><dialog id="file-preview-dialog"><div id="file-preview-title"></div><div id="file-preview-hint"></div><div id="file-preview-stage"></div><aside id="file-preview-details"></aside></dialog></body></html>');
 for(const [key,value] of Object.entries({document,window:document.defaultView})){
  const prior=globalThis[key];globalThis[key]=value;
  t.after(()=>{if(prior===undefined)delete globalThis[key];else globalThis[key]=prior;});
 }
 document.defaultView.HTMLElement.prototype.scrollIntoView=()=>{};
 const $=selector=>document.querySelector(selector),dlg=$('dialog');
 dlg.showModal=()=>{dlg.open=true;};
 const local=createLocalFiles({$,icon:()=>'',esc:String});
 local.openImageGallery({images:[{url:'/a.png'},{url:'/b.png'}],index:1,onChange:()=>{},relatedNotes:{label:'相似图文',async *load(){}}});
 assert.equal($('[data-gallery-original]').getAttribute('href'),'/b.png');
 assert.equal(dlg.querySelectorAll('[data-gallery-index]').length,2);
 assert.equal($('#file-preview-details .gallery-related-details').getAttribute('aria-label'),'相似图文');
 await local.openFile({name:'one.png',rel:'one.png',root:'R',kind:'image'});
 assert.equal($('[data-gallery-original]').getAttribute('href'),'/api/local/file?root=R&rel=one.png');
 assert.ok($('[data-gallery-zoom="reset"]'));
 assert.equal($('[data-gallery-nav]'),null);
 assert.equal($('[data-gallery-index]'),null);
 assert.equal($('.gallery-related-details'),null);
});

test('预览平移区域不生成资产拖出数据',()=>{
 const {document}=parseHTML('<div data-preview-pan><img class="local-gallery-photo" data-drag-root="R" data-drag-rel="a.png"></div>');
 assert.equal(createDragPayload().sourceOf(document.querySelector('img')),null);
});

test('打开模态预览时窗口控制进入弹窗，关闭后归还主界面',t=>{
 const {document,window}=parseHTML('<html><body><div id="arvimo-window-chrome"></div><dialog></dialog></body></html>');
 const original=globalThis.MutationObserver;let changed;
 globalThis.MutationObserver=class{constructor(callback){changed=callback;}observe(){}};
 t.after(()=>{if(original===undefined)delete globalThis.MutationObserver;else globalThis.MutationObserver=original;});
 const dialog=document.querySelector('dialog'),chrome=document.getElementById('arvimo-window-chrome');
 let raised=0;chrome.matches=()=>false;chrome.showPopover=()=>raised++;
 setupPreviewDismiss(dialog);dialog.open=true;changed();
 assert.equal(chrome.parentElement,dialog);assert.equal(raised,1);
 dialog.open=false;dialog.dispatchEvent(new window.Event('close'));
 assert.equal(chrome.parentElement,document.body);assert.equal(raised,2);
});

test('图集当前图片的标签进信息面板，标题与动作行留在侧栏',()=>{
 const {document,window}=parseHTML('<dialog><div class="dialog-header"><span>预览</span><button data-close="d">×</button></div><div class="preview-layout"><aside></aside></div></dialog>');
 const root=document.querySelector('aside');let changes=0;
 const paint=name=>{
  root.innerHTML=`<header class="pv-heading"><h2>${name}</h2></header><div class="gallery-image-actions"><input data-gallery-tags></div><div class="picture-tags"><span>${name}</span></div>`;
  const input=root.querySelector('input');input.addEventListener('change',()=>changes++);
  compactPreview(root,{uid:name,name,platform:'local',assetType:'images'});
  // 动作行留在侧栏（不再被搬进信息面板），标签进面板，且只保留当前这张的一份。
  assert.equal(root.querySelector('input'),input);
  assert.equal(document.querySelectorAll('.pv-info-panel .picture-tags').length,1);
  input.dispatchEvent(new window.Event('change'));
 };
 paint('a.png');paint('b.png');
 assert.equal(changes,2);
 assert.match(document.querySelector('.pv-info-panel .picture-tags').textContent,/b\.png/);
});

test('仅在外部按下并外部松开时关闭预览，内部拖动不误关',t=>{
 const {document,window}=parseHTML('<dialog></dialog>');const dialog=document.querySelector('dialog');let closed=0;
 const query=document.querySelector.bind(document);
 // 此用例没有打开的 popover；LinkeDOM 不识别浏览器的 :popover-open。
 t.mock.method(document,'querySelector',selector=>selector==='[data-tool-insight-island]:popover-open'?null:query(selector));
 dialog.getBoundingClientRect=()=>({left:10,right:100,top:10,bottom:100});dialog.close=()=>closed++;
 setupPreviewDismiss(dialog);setupPreviewDismiss(dialog);
 const pointer=(type,x)=>{const event=new window.Event(type);Object.assign(event,{button:0,clientX:x,clientY:x});dialog.dispatchEvent(event);};
 pointer('pointerdown',50);pointer('pointerup',0);assert.equal(closed,0);
 pointer('pointerdown',0);pointer('pointerup',50);assert.equal(closed,0);
 pointer('pointerdown',0);pointer('pointerup',0);assert.equal(closed,1);
});


test("发现页图站卡只保留封面预览入口，下载与收藏仍独立",()=>{
 const source=readFileSync(new URL("../src/library/library-view.js",import.meta.url),"utf8");
 const card=source.slice(source.indexOf("function pictureCardHtml("),source.indexOf("async function openXhsNote("));
 assert.equal((card.match(/data-pic-preview/g)||[]).length,1);
 assert.match(card,/<button type="button" class="preview-hit" data-pic-preview/);
 assert.match(card,/data-pic-download/);
 assert.match(card,/favoriteButtonHtml/);
});

test("关闭预览归还焦点和滚动，子弹窗关闭不触发归还",()=>{
 const {document,window}=parseHTML(`<html><body data-route="discover"><input id="asset-query" value="海报"><main id="app-scroll"><div id="grid"><button>封面</button></div></main><dialog id="preview"></dialog><dialog id="child"></dialog></body></html>`);
 const q=s=>document.querySelector(s), cover=q("button"), search=q("input"), scroll=q("main"), dialog=q("#preview"), child=q("#child");
 const calls=[];
 for(const el of [cover,search]){
  el.getClientRects=()=>[{}];
  el.focus=options=>calls.push([el,options]);
 }
 scroll.scrollTop=230;scroll.scrollLeft=0;
 scroll.scrollTo=options=>calls.push(options);
 const open=()=>{
  dialog.setAttribute("open","");
  dialog.addEventListener("close",discoveryPreviewReturn(cover),{once:true});
 };
 const close=target=>{
  target.removeAttribute("open");
  target.dispatchEvent(new window.Event("close"));
 };
 open();child.setAttribute("open","");close(child);
 assert.deepEqual(calls,[]);
 close(dialog);
 assert.deepEqual(calls.splice(0),[[cover,{preventScroll:true}],{top:230,left:0,behavior:"instant"}]);
 open();cover.remove();close(dialog);
 assert.deepEqual(calls,[[search,{preventScroll:true}],{top:230,left:0,behavior:"instant"}]);
 assert.equal(search.value,"海报");
});
