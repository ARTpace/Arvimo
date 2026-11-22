const states=new Map(),pending=new Set();
export const xhsCollectionView=ps=>ps?.platform==='xiaohongshu'&&/\/(?:board\/|user\/collect)/.test(ps.url||ps.source||'');
export function xhsNoteId(item){return String(item?.pid||item?.pageUrl?.match(/\/(?:explore|item)\/([a-f0-9]{16,32})/i)?.[1]||'');}
export function xhsCollected(item,ps){const id=String(ps?.accountId||'')+':'+xhsNoteId(item);return states.has(id)?states.get(id):typeof item?.collected==='boolean'?item.collected:xhsCollectionView(ps);}
export async function setXhsNoteCollection(noteId,collected,{onChanged,onPending,toast,request=fetch,note,accountId=''}={}){
   if(pending.has(noteId))return false;
   pending.add(noteId);
   let rollback;
   try{
    rollback=onPending?.({noteId,collected});
    const response=await request('/api/xhs/note-collection',{method:'POST',headers:{'Content-Type':'application/json','X-SFX-Local':'1'},body:JSON.stringify({noteId,collected,...(note?{note}:{})})});
    const data=await response.json();if(!response.ok||data.ok!==true)throw Error(data.error||'小红书未确认操作成功');
    states.set(String(data.accountId||accountId)+':'+noteId,collected);
    onChanged?.({noteId,collected});toast?.(collected?'已收藏到小红书':'已取消小红书收藏');return true;
   }catch(error){rollback?.();toast?.(error.message||'小红书收藏操作失败');return false;}
   finally{pending.delete(noteId);}
}
