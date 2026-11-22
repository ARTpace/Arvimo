const rendered=new WeakMap();
/** 只替换发生变化的卡片；未变化的 DOM、图片解码和绑定事件继续复用。 */
export function reconcilePictureCards(root,entries){
 for(const node of [...root.children])if(!rendered.has(node))node.remove();
 const existing=new Map([...root.children].map(node=>[rendered.get(node)?.key,node]).filter(([key])=>key));
 const wanted=new Set(entries.map(entry=>entry.key));
 for(const [key,node]of existing)if(!wanted.has(key))node.remove();
 let cursor=root.firstElementChild;
 for(const entry of entries){
  let node=existing.get(entry.key);
  if(!node||rendered.get(node)?.html!==entry.html){
   const template=root.ownerDocument.createElement('template');template.innerHTML=entry.html;
   const fresh=template.content.firstElementChild;
   if(!fresh)continue;
   const media=node?.querySelector('img.thumbnail,video.thumbnail');
   const nextMedia=fresh.querySelector('img.thumbnail,video.thumbnail');
   if(media&&nextMedia&&media.tagName===nextMedia.tagName&&media.getAttribute('src')===nextMedia.getAttribute('src')){
    for(const attr of [...nextMedia.attributes])if(attr.name!=='src')media.setAttribute(attr.name,attr.value);
    nextMedia.replaceWith(media);
   }
   rendered.set(fresh,entry);
   if(node){if(cursor===node)cursor=fresh;node.replaceWith(fresh);}
   node=fresh;
  }
  if(node!==cursor)root.insertBefore(node,cursor);
  cursor=node.nextElementSibling;
 }
}
