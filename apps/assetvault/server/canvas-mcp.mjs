import {randomUUID} from 'node:crypto';

const read = {readOnlyHint:true, destructiveHint:false, openWorldHint:false};
const write = {readOnlyHint:false, destructiveHint:true, openWorldHint:false};
const boardId = {type:'string',description:'list_canvas_boards 返回的画板 ID'};
const nodePatch = {
  type:'object',required:['id'],additionalProperties:false,
  properties:{
    id:{type:'string'},nodeType:{type:'string',enum:['text'],description:'创建文字卡片时传 text；编辑已有卡片时省略'},
    x:{type:'number'},y:{type:'number'},width:{type:'number',exclusiveMinimum:0},height:{type:'number',exclusiveMinimum:0},rotation:{type:'number'},
    properties:{type:'object',additionalProperties:false,properties:{name:{type:'string'},text:{type:'string'},fontSize:{type:'number',exclusiveMinimum:0},fontColor:{type:'string'}}},
  },
};

export const CANVAS_TOOLS = [
  {name:'list_canvas_boards',description:'列出 Arvimo 画板、视口及卡片数量。画板与普通合集共享 ID。',annotations:read,inputSchema:{type:'object',properties:{}}},
  {name:'get_canvas_board',description:'读取画板中的卡片位置、尺寸、文字和资产引用。offset/limit 分页，使用返回的卡片 ID 编辑。',annotations:read,inputSchema:{type:'object',required:['boardId'],properties:{boardId,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}}}},
  {name:'manage_canvas_board',description:'创建、重命名、删除画板或把已有资产加入/移出画板。删除画板不删除素材文件。写入传 confirm:true；create 可指定稳定 boardId 以便重试。',annotations:write,inputSchema:{type:'object',required:['action','confirm'],properties:{action:{type:'string',enum:['create','rename','delete','add_assets','remove_assets']},boardId,name:{type:'string'},uids:{type:'array',items:{type:'string'},maxItems:100},confirm:{type:'boolean'}}}},
  {name:'edit_canvas_nodes',description:'按 ID 批量移动、缩放、旋转或改名已有卡片，编辑/创建文字卡片，删除卡片。新文字卡片提供稳定 id、nodeType:text、properties.text。删除组同时移除子卡片。只修改指定画板，复用现有画布存档同步。',annotations:write,inputSchema:{type:'object',required:['boardId','confirm'],properties:{boardId,upsert:{type:'array',items:nodePatch,maxItems:100},removeIds:{type:'array',items:{type:'string'},maxItems:100},confirm:{type:'boolean'}}}},
];

function text(value, label) {
  if(typeof value!=='string'||!value.trim()||value.length>200)throw Error(`${label} 需要 1–200 字符`);
  return value.trim();
}
function confirm(args) {
  if(args.confirm!==true)throw Error('画布写入需要 confirm:true');
}
function findBoard(document, id) {
  const board=document.boards.find(item=>item.id===id);
  if(!board)throw Error(`画板不存在：${id}`);
  return board;
}
const describe = (document, board) => ({id:board.id,name:board.name,zoom:board.zoom,panOffset:board.panOffset,nodeCount:document.nodes.filter(node=>node.boardId===board.id).length});

export function createCanvasHandlers(client) {
  return {
    async list_canvas_boards() {
      const document=await client.readCanvasProject();
      return {boards:document.boards.map(board=>describe(document,board)),total:document.boards.length};
    },
    async get_canvas_board(args) {
      const document=await client.readCanvasProject(), board=findBoard(document,text(args.boardId,'boardId'));
      const offset=args.offset??0,limit=args.limit??100;
      if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>200)throw Error('分页参数无效');
      const all=document.nodes.filter(node=>node.boardId===board.id),nodes=all.slice(offset,offset+limit);
      const ids=new Set(nodes.map(node=>node.assetId));
      return {board:describe(document,board),nodes,assets:document.assets.filter(asset=>ids.has(asset.id)),total:all.length,nextOffset:offset+nodes.length<all.length?offset+nodes.length:null};
    },
    async manage_canvas_board(args) {
      confirm(args);
      const action=args.action;
      if(!['create','rename','delete','add_assets','remove_assets'].includes(action))throw Error('不支持的画板操作');
      const base=await client.readCanvasProject(),document=structuredClone(base);
      const id=args.boardId?text(args.boardId,'boardId'):action==='create'?`canvas-${randomUUID()}`:text(args.boardId,'boardId');
      if(action==='create') {
        const name=text(args.name,'name'),existing=document.boards.find(board=>board.id===id);
        if(existing) {
          if(existing.name!==name)throw Error('该 boardId 已用于其他画板');
          return {ok:true,board:describe(document,existing)};
        }
        document.boards.push({id,name,panOffset:{x:0,y:0},zoom:1,canvasBackgroundColor:'#18181b',operationHistory:[],operationHistoryIndex:-1});
      } else {
        const board=findBoard(document,id);
        if(action==='rename')board.name=text(args.name,'name');
        if(action==='delete') {
          document.boards=document.boards.filter(item=>item.id!==id);
          document.nodes=document.nodes.filter(node=>node.boardId!==id);
        }
        if(action==='add_assets'||action==='remove_assets') {
          if(!Array.isArray(args.uids)||!args.uids.length||args.uids.length>100)throw Error('uids 需要 1–100 个资产 ID');
          const uids=[...new Set(args.uids.map(uid=>text(uid,'uid')))];
          if(action==='add_assets') {
            const matches=await client.queryLibrary({filters:{uids},limit:100});
            const found=new Set((matches.items||[]).map(item=>item.uid));
            const missing=uids.filter(uid=>!found.has(uid));
            if(missing.length)throw Error(`资产尚未入库或不可用：${missing.join(', ')}`);
          }
          await client.setCollectionItems({id,uids,action:action==='add_assets'?'add':'remove'});
          const saved=await client.readCanvasProject();
          return {ok:true,board:describe(saved,findBoard(saved,id))};
        }
      }
      const saved=await client.saveCanvasProject({base,document});
      return {ok:true,boardId:id,...(action==='delete'?{deleted:true}:{board:describe(saved,findBoard(saved,id))})};
    },
    async edit_canvas_nodes(args) {
      confirm(args);
      // Desktop edits share the live undo journal; transport failures never replay as persisted writes.
      if (client.canvasRuntimeStatus && (await client.canvasRuntimeStatus()).online) {
        return client.callCanvasRuntime('edit_canvas_nodes', args);
      }
      const base=await client.readCanvasProject(),document=structuredClone(base);
      const id=text(args.boardId,'boardId');
      findBoard(document,id);
      const upsert=args.upsert??[],removeIds=args.removeIds??[];
      if(!Array.isArray(upsert)||!Array.isArray(removeIds)||upsert.length+removeIds.length===0||upsert.length+removeIds.length>100)throw Error('每次需要 1–100 项卡片操作');
      const removed=new Set(removeIds.map(value=>text(value,'removeIds'))),seen=new Set();
      const byId=new Map(document.nodes.map(node=>[node.id,node]));
      for(const nodeId of removed)if(byId.has(nodeId)&&byId.get(nodeId).boardId!==id)throw Error('不能删除其他画板的卡片');
      for(const patch of upsert) {
        const nodeId=text(patch?.id,'卡片 id');
        if(seen.has(nodeId)||removed.has(nodeId))throw Error('同一请求中的卡片 ID 重复或冲突');
        seen.add(nodeId);
        if(Object.keys(patch).some(key=>!['id','nodeType','x','y','width','height','rotation','properties'].includes(key)))throw Error('包含不支持的卡片字段');
        let node=byId.get(nodeId);
        if(node&&node.boardId!==id)throw Error('不能修改其他画板的卡片');
        if(patch.nodeType!==undefined&&patch.nodeType!=='text')throw Error('新建卡片仅支持 text；素材通过 add_assets 加入');
        if(!node) {
          if(patch.nodeType!=='text'||typeof patch.properties?.text!=='string')throw Error('新文字卡片需要 nodeType:text 和 properties.text');
          node={id:nodeId,boardId:id,nodeType:'text',x:0,y:0,width:320,height:120,zIndex:document.nodes.length,properties:{fontSize:24,fontColor:'#ffffff'}};
          document.nodes.push(node);byId.set(nodeId,node);
        }
        if(patch.nodeType&&patch.nodeType!==node.nodeType)throw Error('不能改变已有卡片类型');
        for(const key of ['x','y','width','height','rotation'])if(patch[key]!==undefined) {
          if(!Number.isFinite(patch[key])||Math.abs(patch[key])>1e7||(['width','height'].includes(key)&&patch[key]<=0))throw Error(`${key} 数值无效`);
          node[key]=patch[key];
        }
        const props=patch.properties??{};
        if(typeof props!=='object'||Array.isArray(props)||props===null)throw Error('properties 需要对象');
        for(const [key,value] of Object.entries(props)) {
          if(!['name','text','fontSize','fontColor'].includes(key))throw Error(`不支持的属性 ${key}`);
          if(key!=='name'&&node.nodeType!=='text')throw Error('文字属性仅适用于文字卡片');
          if(key==='fontSize' ? !Number.isFinite(value)||value<=0||value>1000 : typeof value!=='string'||value.length>20000)throw Error(`${key} 内容无效`);
        }
        node.properties={...node.properties,...props};
      }
      // Group children share their parent's deletion, matching the persisted node hierarchy.
      let previousSize=-1;
      while(previousSize!==removed.size) {
        previousSize=removed.size;
        for(const node of document.nodes)if(node.boardId===id&&removed.has(node.parentId))removed.add(node.id);
      }
      if([...seen].some(nodeId=>removed.has(nodeId)))throw Error('不能同时编辑即将删除的组内卡片');
      document.nodes=document.nodes.filter(node=>!removed.has(node.id));
      const saved=await client.saveCanvasProject({base,document});
      return {ok:true,board:describe(saved,findBoard(saved,id)),updated:[...seen],removed:[...removed]};
    },
  };
}
