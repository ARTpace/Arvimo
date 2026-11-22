export const PICTURE_FIRST_PAGE=24;
export const xhsUnfiledView=ps=>ps?.platform==='xiaohongshu'&&ps.mode!=='boards'&&/\/user\/collect(?:[/?#]|$)/.test(ps.url||ps.source||'');
export function filterXhsUnfiledItems(ps,items){
 return ps?.onlyUnfiled&&xhsUnfiledView(ps)?items.filter(item=>!item.albumId&&!item.albumName&&item.albumMembership!=='filed'):items;
}
export function pictureLocalSearchable(ps){
 return !!pictureSearchScope(ps);
}
export function pictureSearchScope(ps){
 if(ps?.platform!=='xiaohongshu')return '';
 const url=ps.url||ps.source||'';
 if(/\/board\//.test(url))return '当前专辑';
 if(/\/user\/collect(?:[/?#]|$)/.test(url))return ps.mode==='boards'?'收藏专辑':'收藏笔记';
 if(/\/user\/following(?:[/?#]|$)/.test(url))return '关注用户';
 if(/\/user\/history(?:[/?#]|$)/.test(url))return '浏览记录';
 if(/\/user\/likes(?:[/?#]|$)/.test(url))return '赞过的笔记';
 return '';
}
/** ponytail: 只筛选已加载内容，不改源数组及平台顺序，也不逐字请求平台。 */
export function filterPictureAlbumItems(items,query=''){
 const terms=String(query).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
 if(!terms.length)return items;
 return items.filter(item=>{
  const text=[item.title,item.author,item.description,item.desc,...(Array.isArray(item.tags)?item.tags:[])].map(value=>typeof value==='object'?value?.name||'':value||'').join(' ').toLocaleLowerCase();
  return terms.every(term=>text.includes(term));
 });
}
/** A temporarily unchanged window is not proof that its source is exhausted. */
export function mergePicturePage(ps,data,next){
 if(ps.platform==='xiaohongshu'&&/\/(?:user\/collect|board\/)/.test(ps.url||ps.source||'')&&ps.localCollectionChanges){
  const items=(data.items||[]).filter(item=>ps.localCollectionChanges[item.pid||item.key]?.collected!==false);
  const removed=(data.items||[]).length-items.length;
  data={...data,items,total:Math.max(0,(Number(data.total)||0)-removed)};
 }
 const field=ps.mode==='boards'?'boards':'items';
 const key=item=>field==='boards'?item.id||item.url:ps.platform==='xiaohongshu'?item.key||item.url:item.url;
 const have=new Set((ps[field]||[]).map(key));
 const fresh=[];
 for(const item of data[field]||[]){
  const id=key(item);
  if(!id||have.has(id))continue;
  have.add(id);fresh.push(item);
 }
 if(fresh.length)ps[field]=[...(ps[field]||[]),...fresh];
 // 收藏接口返回的是从首条开始的完整窗口，不能把旧的混合列表继续拼回来。
 if(field==='items'&&ps.platform==='xiaohongshu'&&data.order==='collected-desc')ps.items=[...(data.items||[])];
 if(field==='items'&&data.order==='liked-desc'){
  const ordered=new Map();
  for(const item of [...(data.items||[]),...(ps.items||[])])if(!ordered.has(key(item)))ordered.set(key(item),item);
  ps.items=[...ordered.values()];
 }
 ps.truncated=!!data.truncated;
 ps.total=Math.max(0,Number(data.total)||0);
 ps.warning=data.warning||'';
 // Retry the same window if the background crawl has not filled it yet.
 if(fresh.length||!ps.truncated)ps.limit=next;
 return fresh;
}
