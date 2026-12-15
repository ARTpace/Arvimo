import fs from 'node:fs/promises';
import path from 'node:path';
import {CANVAS_TOOLS} from './canvas-mcp.mjs';

const string = (maxLength = 200) => ({type:'string',minLength:1,maxLength,pattern:'\\S'});
const number = (minimum, maximum) => ({type:'number',minimum,maximum});
const integer = (minimum, maximum) => ({type:'integer',minimum,maximum});
const enumeration = values => ({type:'string',enum:values});
const object = (properties, required = []) => ({type:'object',properties,required,additionalProperties:false});
const boardId = string();
const ids = {type:'array',items:string(),minItems:1,maxItems:100,uniqueItems:true};
const imageIds = {...ids,maxItems:32};
const generationValue = {$ref:'#/$defs/generationValue'};
const generationParams = {type:'object',maxProperties:256,additionalProperties:false,patternProperties:{'^[A-Za-z0-9_-]{1,128}$':generationValue}};
const confirm = {type:'boolean',const:true};
const boolean = {type:'boolean'};
const read = {readOnlyHint:true,destructiveHint:false,openWorldHint:false};
const write = {readOnlyHint:false,destructiveHint:true,openWorldHint:false};
const tool = (name, description, properties, required = [], writable = false) => ({
  name,description,inputSchema:object(properties,required),annotations:writable?write:read,
});

export const CANVAS_RUNTIME_TOOLS = [
  tool('get_canvas_context','读取在线桌面画布、当前画板、选区与视口。',{}),
  tool('select_canvas_nodes','替换、添加或移除指定画板的选区，需 confirm:true。',
    {boardId,ids:{...ids,minItems:0},mode:enumeration(['replace','add','remove']),confirm},['boardId','ids','mode','confirm'],true),
  tool('focus_canvas_nodes','聚焦指定卡片，省略 ids 时聚焦全画板，需 confirm:true。',
    {boardId,ids,confirm},['boardId','confirm'],true),
  tool('arrange_canvas_nodes','对最多 100 个指定卡片水平/垂直均分、统一面积或随机排版，需 confirm:true。',
    {boardId,ids,action:enumeration(['distribute-h','distribute-v','normalize-area','random']),confirm},['boardId','ids','action','confirm'],true),
  tool('export_canvas_preview','导出画板或指定卡片的 PNG 预览。只有用户明确请求保存到具体路径时才传 path，必须为绝对 PNG 路径且不能覆盖已有文件。',
    {boardId,ids:{...ids,maxItems:1000},scale:number(0.01,8),maxDimension:integer(1,8192),path:string(2048)},['boardId']),
  tool('update_canvas_view','更新画布视口、网格与主题。只修改提供的字段，需 confirm:true。',
    {boardId,zoom:number(0.01,64),panOffset:object({x:number(-1e7,1e7),y:number(-1e7,1e7)},['x','y']),
      grid:boolean,gridSnap:boolean,gridSize:number(8,256),desaturate:boolean,dimUnselected:boolean,
      background:{type:['string','null'],pattern:'^#[a-fA-F0-9]{6}([a-fA-F0-9]{2})?$'},theme:string(100),confirm},['boardId','confirm'],true),
  tool('canvas_history','读取当前画板撤销状态，undo/redo 需要 confirm:true。',
    {boardId,action:enumeration(['status','undo','redo']),confirm},['boardId','action'],true),
  tool('list_canvas_commands','发现 renderer 允许外部调用的插件命令与参数。',{}),
  tool('execute_canvas_command','执行 renderer allowlist 中的命令，需 confirm:true。',
    {commandId:string(),boardId,confirm},['commandId','boardId','confirm'],true),
  tool('process_canvas_images','替换图片、降低分辨率或抠图。replace 需要 source，需 confirm:true。',
    {boardId,ids:imageIds,action:enumeration(['replace','downscale','cutout']),source:string(8*1024*1024),
      maxEdge:integer(1,8192),threshold:number(0,255),confirm},['boardId','ids','action','confirm'],true),
  tool('start_canvas_generation','使用已配置的提供方开始生成并立即返回任务 ID。对同一生成意图使用稳定 requestId，同参数重试返回原任务，不重复收费。需 confirm:true。params 使用提供方公布的参数，最多 64 KiB、16 层。',
    {boardId,providerId:string(),prompt:string(16000),params:generationParams,
      inputIds:{...imageIds,minItems:0},requestId:string(128),confirm},['boardId','providerId','prompt','requestId','confirm'],true),
  tool('get_canvas_generation','默认读取画布生成任务的状态摘要。恢复原始生成产物时需显式传 includeArtifacts:true，响应可能包含较大的 base64 数据。',
    {taskId:string(),includeArtifacts:boolean},['taskId']),
  tool('apply_canvas_generation','生成已完成但自动导入发生冲突时，将已有生成结果重新导入任务的原画板。boardId 必须为任务原画板，需 confirm:true。',
    {taskId:string(),boardId,confirm},['taskId','boardId','confirm'],true),
  tool('cancel_canvas_generation','取消画布生成任务，需 confirm:true。',{taskId:string(),confirm},['taskId','confirm'],true),
  tool('list_canvas_ai_providers','列出画布可用 AI 提供方及其参数约束，不返回密钥。',{}),
];
CANVAS_RUNTIME_TOOLS.find(item=>item.name==='start_canvas_generation').inputSchema.$defs={
  generationValue:{...generationParams,type:['string','number','boolean','null','array','object'],maxLength:16000,maxItems:1024,items:generationValue},
};

const tools = new Map(CANVAS_RUNTIME_TOOLS.map(item=>[item.name,item]));
const editTool=structuredClone(CANVAS_TOOLS.find(item=>item.name==='edit_canvas_nodes'));
editTool.inputSchema.additionalProperties=false;
tools.set(editTool.name,editTool);
const fail = message => {throw Object.assign(Error(message),{status:400});};

// Validate the published schema at both entry points, including direct HTTP callers.
function validate(schema, value, label, root=schema, depth=0) {
  if(depth>18)fail('参数嵌套过深');
  if(schema.$ref)schema=root.$defs.generationValue;
  const actual = Array.isArray(value)?'array':value===null?'null':typeof value;
  const types = Array.isArray(schema.type)?schema.type:[schema.type];
  if(!types.includes(actual)&&!(types.includes('integer')&&Number.isInteger(value)))fail(`${label} 类型无效`);
  if(schema.const!==undefined&&value!==schema.const)fail(`${label} 必须为 ${schema.const}`);
  if(schema.enum&&!schema.enum.includes(value))fail(`${label} 不在允许范围`);
  if(actual==='string'&&(value.length<(schema.minLength??0)||value.length>(schema.maxLength??65536)))fail(`${label} 长度无效`);
  if(actual==='string'&&schema.pattern&&!new RegExp(schema.pattern).test(value))fail(`${label} 格式无效`);
  if(actual==='number'&&(!Number.isFinite(value)||value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity)))fail(`${label} 数值无效`);
  if(actual==='number'&&schema.exclusiveMinimum!==undefined&&value<=schema.exclusiveMinimum)fail(`${label} 数值无效`);
  if(actual==='array') {
    if(value.length<(schema.minItems??0)||value.length>(schema.maxItems??Infinity))fail(`${label} 数量无效`);
    if(schema.uniqueItems&&new Set(value).size!==value.length)fail(`${label} 不允许重复 ID`);
    value.forEach(item=>validate(schema.items,item,label,root,depth+1));
  }
  if(actual==='object') {
    if(Object.keys(value).length>(schema.maxProperties??Infinity))fail(`${label} 参数过多`);
    for(const key of schema.required||[])if(!Object.hasOwn(value,key))fail(`${label}.${key} 必填`);
    for(const [key,item] of Object.entries(value)) {
      if(['__proto__','prototype','constructor'].includes(key))fail(`${label} 字段无效`);
      const child = Object.hasOwn(schema.properties||{},key)?schema.properties[key]
        : Object.entries(schema.patternProperties||{}).find(([pattern])=>new RegExp(pattern).test(key))?.[1];
      if(!child)fail(`${label}.${key} 不受支持`);
      validate(child,item,`${label}.${key}`,root,depth+1);
    }
  }
}

export function validateCanvasRuntimeCall(operation, args) {
  const entry=tools.get(operation);
  if(!entry)fail('未知画布运行时操作');
  validate(entry.inputSchema,args,'args');
  if(entry.annotations.readOnlyHint===false&&!(operation==='canvas_history'&&args.action==='status')&&args.confirm!==true)fail('画布写入需要 confirm:true');
  if(operation==='process_canvas_images') {
    if(args.action==='replace'&&!args.source)fail('replace 需要 source');
  }
  if(operation==='start_canvas_generation'&&JSON.stringify(args.params??{}).length>65536)fail('params 超过 64 KiB');
  if(operation==='edit_canvas_nodes') {
    if(!args.boardId?.trim()||args.boardId.length>200)fail('boardId 无效');
    const upsert=args.upsert??[],removeIds=args.removeIds??[];
    if(upsert.length+removeIds.length<1||upsert.length+removeIds.length>100)fail('每次需要 1–100 项卡片操作');
    const nodeIds=[...upsert.map(item=>item.id),...removeIds];
    if(nodeIds.some(id=>!id.trim()||id.length>200)||new Set(nodeIds).size!==nodeIds.length)fail('卡片 ID 无效或重复');
  }
  if(operation==='export_canvas_preview'&&args.path) {
    if(!path.isAbsolute(args.path)||path.extname(args.path).toLowerCase()!=='.png'||/[\x00-\x1f]/.test(args.path)
      ||args.path.slice(2).includes(':')||args.path.startsWith('\\\\')||args.path.startsWith('//'))fail('path 必须为本机绝对 PNG 文件路径');
  }
  return args;
}

export function validateCanvasPreview(result) {
  if(result?.mimeType!=='image/png'||typeof result.data!=='string'||result.data.length>24*1024*1024
    ||!result.data.length||result.data.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(result.data))fail('renderer 返回的 PNG 预览无效');
  const bytes=Buffer.from(result.data,'base64');
  if(bytes.length<24||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    ||bytes.toString('ascii',12,16)!=='IHDR'||!bytes.readUInt32BE(16)||!bytes.readUInt32BE(20)
    ||bytes.readUInt32BE(16)>8192||bytes.readUInt32BE(20)>8192)fail('renderer 返回的 PNG 尺寸或文件头无效');
  return bytes;
}

export async function finishCanvasRuntimeResult(operation, args, result) {
  if(operation!=='export_canvas_preview')return result;
  const bytes=validateCanvasPreview(result);
  if(!args.path)return result;
  // wx is atomic and cannot overwrite a file or follow an existing target symlink.
  await fs.writeFile(args.path,bytes,{flag:'wx',mode:0o600});
  return {...result,path:args.path};
}

export function createCanvasRuntimeHandlers(client) {
  return Object.fromEntries(CANVAS_RUNTIME_TOOLS.map(({name})=>[name,async(args={})=>{
    validateCanvasRuntimeCall(name,args);
    return client.callCanvasRuntime(name,args);
  }]));
}

export function canvasPreviewContent(result) {
  validateCanvasPreview(result);
  const {data,...metadata}=result;
  return [{type:'text',text:JSON.stringify(metadata,null,2)},{type:'image',mimeType:'image/png',data}];
}
