/** Immediate album feedback; rollback only this mutation so concurrent edits survive. */
export async function mutateAlbumImmediately(ps,input,{request,render,save,token=()=>crypto.randomUUID()}={}){
 const creating=input.action==='create';
 const index=creating?(ps.boards||[]).length:(ps.boards||[]).findIndex(board=>board.id===input.boardId);
 const board=creating?{id:`pending-${token()}`,title:input.name,count:null,countLabel:'正在创建…',pending:true,url:''}:ps.boards?.[index];
 if(!board)throw Error('专辑已不存在');
 if(creating)ps.boards=[...(ps.boards||[]),board];else ps.boards=ps.boards.filter(item=>item!==board);
 render();
 try{
  const result=await request(input);
  if(creating){
   const resolved=result.board||{...board,pending:false,unresolved:true,countLabel:'已创建 · 获取入口中'};
   ps.boards=ps.boards.map(item=>item===board?resolved:item);
  }
  save();render();return result;
 }catch(error){
  if(creating)ps.boards=ps.boards.filter(item=>item!==board);
  else if(!ps.boards.some(item=>item.id===board.id))ps.boards.splice(Math.min(index,ps.boards.length),0,board);
  save();render();throw error;
 }
}
