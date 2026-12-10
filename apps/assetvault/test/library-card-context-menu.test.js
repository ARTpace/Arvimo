import {assembleLibraryStyles} from '../scripts/lib/library-styles.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {selectionMenuItems,assetMenuItems,packageMenuItems,fileMenuItems,sequenceMenuItems,copyText} from '../src/library/card-context-menu.js';

const css=assembleLibraryStyles();
const icons=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'..','src','library','icon-set.js'),'utf8');

const uid='u'.repeat(32);
const model={uid,name:'Robot',author:'stud',platform:'sketchfab',url:'https://sketchfab.com/models/abc'};
const labels=items=>items.filter(i=>!i.separator).map(i=>i.label);

test('库内菜单合并本地获取入口，并按当前合集上下文显示移出',()=>{
 const ctx={card:{},model,uid,canDownload:true,revealId:'job',onReveal(){},inLibrary:true,onBoardPicker(){},onDelete(){}};
 const names=labels(assetMenuItems(ctx).items);
 assert.equal(names.filter(name=>/文件夹/.test(name||'')).length,1);
 assert.ok(!names.includes('下载到本地'));
 assert.ok(!names.includes('从合集移出'));
 assert.ok(names.includes('移入回收站（保留文件）'));
 assert.ok(names.includes('删除资产及本地文件…'));
 assert.ok(labels(assetMenuItems({...ctx,inBoard:true}).items).includes('从合集移出'));
});

test('库内资产卡菜单：预览/下载/标签/加入模型库都在，不再有收藏',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:false,isVisitor:false});
 const names=labels(spec.items);
 assert.ok(names.includes('打开预览'));
 assert.ok(names.includes('下载到本地'));
 assert.ok(!names.includes('收藏'),'库内不再给收藏：进库本身就是收藏');
 assert.ok(names.some(n=>String(n||'').startsWith('标签与评分')));
 assert.ok(names.includes('加入模型库'));
 assert.equal(spec.title,'Robot');
});

test('发现页菜单（realm=discover）：只给获取与整理，不给本地管理动作',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:true,revealId:'job-9',canExport:true,favorite:false,inLibrary:false,isTrash:false,isVisitor:false,realm:'discover'});
 const names=labels(spec.items);
 assert.ok(names.includes('打开预览'));
 assert.ok(names.includes('下载到本地'));
 assert.ok(names.includes('加入模型库'),'发现页应能把在线资产收进库');
 assert.ok(names.includes('复制官方链接'),'源链接在发现页就该给');
 assert.ok(!names.includes('打开下载文件夹'),'发现页不该给打开下载文件夹');
 assert.ok(!names.includes('发送到其它软件…'),'发现页不该给发送给软件');
 assert.ok(!names.includes('加入合集…'),'发现页不该给加入合集');
 assert.ok(!names.includes('从模型库移除'),'发现页不该给移除');
 assert.ok(!names.includes('删除'),'发现页不该给删除');
});

test('发现页已收进库的资产：不再给「加入模型库」',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:true,isTrash:false,isVisitor:false,realm:'discover'});
 const names=labels(spec.items);
 assert.ok(!names.includes('加入模型库'),'已在库中不重复给加入');
 assert.ok(!names.includes('从模型库移除'),'移除是库内管理动作，发现页不给');
});

test('已下载的卡片：给「打开下载文件夹」而不是「下载到本地」',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:false,revealId:'job-9',canExport:true,favorite:true,inLibrary:true,isTrash:false,isVisitor:false});
 const names=labels(spec.items);
 assert.ok(names.includes('打开下载文件夹'),'已下载应给打开文件夹');
 assert.ok(!names.includes('下载到本地'),'已下载不该再给下载');
 assert.ok(!names.includes('收藏')&&!names.includes('取消收藏'),'库内已下载卡也不再挂收藏');
 assert.ok(names.includes('移入回收站（保留文件）'),'明确区分保留文件和连文件删除');
 assert.ok(names.includes('发送到其它软件…'),'已下载才有导出');
 // 打开文件夹要用 reveal-download + data-id，和卡片上的按钮同一套动作
 const reveal=spec.items.find(i=>i.label==='打开下载文件夹');
 assert.equal(reveal.action,'reveal-download');
 assert.equal(reveal.attrs.id,'job-9');
});

test('菜单项沿用卡片的 data-action 约定，不另写一套执行逻辑',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:false,isVisitor:false});
 const actions=spec.items.filter(i=>i.action).map(i=>i.action);
 for(const action of actions)assert.ok(['preview','download','reveal-download','favorite','collect','asset-tags','remove','restore','purge'].includes(action),`未知动作 ${action}`);
 // 每个 action 项都要带 uid（除了按任务号定位的 reveal-download）
 for(const item of spec.items.filter(i=>i.action&&i.action!=='reveal-download'))assert.ok(item.attrs.uid,`${item.label} 应带 uid`);
});

test('访客不给「加入模型库 / 从模型库移除」',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:false,isVisitor:true});
 const names=labels(spec.items);
 assert.ok(!names.includes('加入模型库'));
 assert.ok(!names.includes('从模型库移除'));
 assert.ok(!names.includes('收藏'),'库内卡片无论谁看都不再给收藏');
});

test('回收站里的卡片：给「恢复到资产库」和「彻底删除」',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:false,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:true,isVisitor:false});
 const names=labels(spec.items);
 assert.ok(names.includes('恢复到资产库'));
 assert.ok(names.includes('彻底删除记录'));
 assert.ok(!names.includes('收藏'),'回收站里不需要收藏');
 const purge=spec.items.find(i=>i.label==='彻底删除记录');
 assert.equal(purge.danger,true,'删除类动作应标 danger');
});

test('官方链接：库内只留「打开官方页面」，发现页才给「复制官方链接」',()=>{
 const spec=assetMenuItems({card:{},model,uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:false,isVisitor:false});
 const names=labels(spec.items);
 assert.ok(names.includes('在浏览器打开官方页面'));
 assert.ok(!names.includes('复制官方链接'),'库内不重复给复制链接');
 // ArtStation 的作品链接在 artworkUrl 上
 const art=assetMenuItems({card:{},model:{...model,url:'',artworkUrl:'https://x/art/1'},uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:false,isVisitor:false});
 assert.ok(labels(art.items).includes('在浏览器打开官方页面'),'artworkUrl 也应被认作官方链接');
 // 没有链接就不给这一项
 const none=assetMenuItems({card:{},model:{...model,url:'',artworkUrl:''},uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:false,isVisitor:false});
 assert.ok(!labels(none.items).includes('在浏览器打开官方页面'));
});

test('同名入口只出现一条：画板里给「从合集移出」就不再加组拆分那颗',()=>{
 const base={card:{},model,uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:true,isTrash:false,isVisitor:false,onBoardPicker(){},onGroupSplit(){}};
 const inBoard=labels(assetMenuItems({...base,inBoard:true}).items).filter(name=>name==='从合集移出');
 assert.equal(inBoard.length,1);
 const outside=labels(assetMenuItems({...base,inBoard:false}).items).filter(name=>name==='从合集移出');
 assert.equal(outside.length,1);
});

test('素材包菜单：打开素材包 / 下载 ZIP / 复制路径',()=>{
 const spec=packageMenuItems({card:{},pkg:{title:'Pack',rel:'assets/pack'},canRegister:false});
 const names=labels(spec.items);
 assert.ok(names.includes('打开素材包'));
 assert.ok(names.includes('下载为 ZIP'));
 assert.ok(names.includes('复制路径'));
 assert.equal(spec.title,'Pack');
 const withReg=packageMenuItems({card:{},pkg:{title:'Pack',rel:'assets/pack'},canRegister:true});
 assert.ok(labels(withReg.items).includes('登记 info.json'));
});

test('零散文件菜单：打开文件 / 复制路径',()=>{
 const spec=fileMenuItems({card:{click(){}},file:{name:'a.png',rel:'a.png'}});
 const names=labels(spec.items);
 assert.ok(names.includes('打开文件'));
 assert.ok(names.includes('复制路径'));
 assert.equal(spec.title,'a.png');
});

// 2026-11-16 用户要求：右键菜单能直接打开文件在磁盘上的文件夹。
// 四类本地卡都必须有这一项，且真的会去调 onReveal（不是只画一颗键）。
test('四类本地卡的右键菜单都能打开所在文件夹',()=>{
 const revealed=[];
 const asset=assetMenuItems({card:{},model:{...model,storageMode:'linked',localRoot:'C:\\Assets',localRel:'a/b.glb'},uid,canDownload:false,revealId:'',canExport:false,favorite:false,inLibrary:true,isTrash:false,isVisitor:false,onReveal:()=>revealed.push('asset')});
 assert.ok(labels(asset.items).includes('打开所在文件夹'));
 const pkg=packageMenuItems({card:{},pkg:{title:'Pack',root:'C:\\Assets',rel:'assets/pack'},canRegister:false,onReveal:()=>revealed.push('package')});
 assert.ok(labels(pkg.items).includes('打开所在文件夹'));
 const file=fileMenuItems({card:{click(){}},file:{root:'C:\\Assets',name:'a.png',rel:'a.png'},onReveal:()=>revealed.push('file')});
 assert.ok(labels(file.items).includes('打开所在文件夹'));
 const seq=sequenceMenuItems({seq:{root:'C:\\Assets',label:'frames',count:3},uid:'seq:x',onReveal:()=>revealed.push('sequence')});
 assert.ok(labels(seq.items).includes('打开所在文件夹'));
 for(const spec of [asset,pkg,file,seq]){
  const item=spec.items.find(i=>i.label==='打开所在文件夹');
  assert.ok(item.run,'打开所在文件夹必须是 run 型：没有对应的 data-action');
  item.run();
 }
 assert.deepEqual(revealed,['asset','package','file','sequence']);
});

test('没有本地路径的资产卡不硬塞「打开所在文件夹」',()=>{
 // 只在线的资产：点了只会报「没有本地路径」，不如不给。
 const spec=assetMenuItems({card:{},model,uid,canDownload:true,revealId:'',canExport:false,favorite:false,inLibrary:false,isTrash:false,isVisitor:false});
 assert.ok(!labels(spec.items).includes('打开所在文件夹'));
 // 没传 onReveal 的本地卡同理（新建的卡片类型还没接路径时也不会出现死按钮）。
 const file=fileMenuItems({card:{click(){}},file:{name:'a.png',rel:'a.png'}});
 assert.ok(!labels(file.items).includes('打开所在文件夹'));
});

test('样式：菜单挂在 body 上（fixed），且有危险项配色',()=>{
 assert.match(css,/\.ctx-menu\{position:fixed[^}]*z-index:\d+/,'右键菜单应固定定位并有层级');
 assert.match(css,/\.ctx-item\.danger\{[^}]*color:/,'危险动作应有单独配色');
 assert.match(css,/\.model-card\.context-target\{/, '被右击的卡片应有高亮');
});

test('图标集里有 trash 图标（删除用垃圾桶，不是叉）',()=>{
 assert.match(icons,/trash:'/,'icon-set 应含 trash 图标');
});

test('copyText 对空值返回 false，不抛错',async()=>{
 assert.equal(await copyText(''),false);
 assert.equal(await copyText(null),false);
});

test('trash ignores ordinary card actions and hides write actions for visitors',()=>{
 const ctx={model,uid,isTrash:true,canDownload:true,canExport:true,onDelete(){},onSendToCanvas(){}};
 assert.deepEqual(assetMenuItems(ctx).items.map(item=>item.action),['restore','purge']);
 assert.deepEqual(assetMenuItems({...ctx,isVisitor:true}).items,[]);
});

test('batch menus only dispatch actions for the selected scope',()=>{
 const run=()=>{};
 const library=selectionMenuItems({count:3,onTrash:run,onBoard:run,onEdit:run});
 const trash=selectionMenuItems({count:3,trash:true,onRestore:run,onPurge:run});
 assert.equal(library.items.length,3);
 assert.equal(trash.items.length,2);
 assert.ok([...library.items,...trash.items].every(item=>item.run===run&&!item.action));
 assert.equal(trash.items[1].danger,true);
});

test('local material menu exposes only its supported actions',()=>{
 const run=()=>{};
 const {items}=assetMenuItems({model,uid,importedLabel:"本地材质",onPreview:run,onReveal:run,onManage:run,manageLabel:"管理贴图…",onRemoveImported:run});
 assert.deepEqual(items.filter(item=>item.run).map(item=>item.run),[run,run,run,run]);
 assert.deepEqual(items.filter(item=>item.action).map(item=>item.action),[],'库内本地材质不再给收藏动作');
 assert.equal(items.at(-1).danger,true);
});

test('imported model menu shares preview, folder and removal without unsupported actions',()=>{
 const run=()=>{};
 const {items}=assetMenuItems({model,importedLabel:'本地模型',onPreview:run,onReveal:run,onRemoveImported:run});
 assert.equal(items.filter(item=>item.run).length,3);
 assert.equal(items.some(item=>item.action),false);
});

test('素材包 / 图片序列在画板里也有「从画板移出」',()=>{
 const pkg={title:'Pack',root:'C:\\Assets',rel:'assets/pack'};
 const off=labels(packageMenuItems({card:{},pkg}).items);
 assert.ok(!off.includes('从画板移出'),'不在画板里不给移出');
 const removed=[];
 const on=labels(packageMenuItems({card:{},pkg,inBoard:true,boardUids:['a'.repeat(32)],onBoardRemove:uids=>removed.push(uids)}).items);
 assert.ok(on.includes('从画板移出'),'画板里必须能移出图集');
 const seqOff=labels(sequenceMenuItems({seq:{label:'frames',count:3},uid:'seq:1',onBoardPicker(){}}).items);
 assert.ok(!seqOff.includes('从画板移出'));
 let mode='';
 const seqOn=sequenceMenuItems({seq:{label:'frames',count:3},uid:'seq:1',inBoard:true,onBoardPicker:(uids,options)=>{mode=options?.mode;}});
 assert.ok(labels(seqOn.items).includes('从画板移出'));
 seqOn.items.find(item=>item.label==='从画板移出').run();
 assert.equal(mode,'remove');
});
