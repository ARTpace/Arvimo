import {importedGroupCard,cardMedia} from './card-shell.js';
import {favoriteButtonHtml,registerFavoriteTarget,favoriteUid} from './favorite-targets.js';

export const MATERIAL_SLOTS = {
  baseColor:'颜色', normal:'法线 GL', normalDX:'法线 DX', roughness:'粗糙度',
  metalness:'金属度', displacement:'高度', alpha:'透明度', emission:'自发光', ao:'环境遮蔽',
};

export const materialImage = file => /\.(?:png|jpe?g|webp|bmp|tga|tiff?|exr|hdr)$/i.test(file?.rel || '');
const tokens = /(?:^|[_. -])(base[_. -]?color|albedo|diffuse|color|normal(?:[_. -]?(?:gl|dx|opengl|directx))?|roughness|metalness|metallic|displacement|height|opacity|alpha|emissive|emission|ambient[_. -]?occlusion|ao)(?=$|[_. -])/gi;
const refKey = file => `${file.root}|${file.rel}`;

export function materialPart(file){
  const stem=file.rel.split(/[\\/]/).pop().replace(/\.[^.]+$/,'');
  const short=stem.match(/^(.*(?:\d|_Grass))[_ .-](bco|d|n|a|c)(?:[._-](?:jpg|tga))?(?:\.\d+)?$/i);
  if(short){
    const slots={bco:'baseColor',d:'baseColor',c:'baseColor',n:'normal',a:'ao'};
    return {root:file.root,rel:file.rel,slot:slots[short[2].toLowerCase()],spec:'默认',name:short[1].replace(/[_ .-]+/g,' ')};
  }
  const sizes=[...stem.matchAll(/(?:^|[_. -])(\d{1,2}k)(?=$|[_. -])/gi)];
  const matches=[...stem.matchAll(tokens)];
  const token=matches.length===1?matches[0][1].toLowerCase().replace(/[_. -]/g,''):'';
  const aliases={albedo:'baseColor',basecolor:'baseColor',diffuse:'baseColor',color:'baseColor',normalgl:'normal',normalopengl:'normal',normaldx:'normalDX',normaldirectx:'normalDX',metallic:'metalness',height:'displacement',opacity:'alpha',emissive:'emission',ambientocclusion:'ao'};
  const slot=aliases[token]||(Object.hasOwn(MATERIAL_SLOTS,token)?token:'');
  return {root:file.root,rel:file.rel,slot,spec:sizes.length===1?sizes[0][1].toUpperCase():'默认',
    name:stem.replace(tokens,'_').replace(/(?:^|[_. -])\d{1,2}k(?=$|[_. -])/gi,'_').split(/[_. -]+/).filter(Boolean).join(' ')};
}

export function materialSuggestions(files){
  const groups=new Map();
  for(const file of new Map(files.filter(materialImage).map(file=>[refKey(file),file])).values()){
    const part=materialPart(file);
    if(!part.slot||!part.name)continue;
    const key=`${part.root}|${part.rel.replace(/[^/\\]+$/,'')}|${part.name}`.toLowerCase();
    if(!groups.has(key))groups.set(key,{key,name:part.name,parts:[]});
    groups.get(key).parts.push(part);
  }
  return [...groups.values()].filter(group=>new Set(group.parts.map(part=>part.slot)).size>=2);
}

export function materialVariants(parts){
  const variants=new Map();
  for(const part of parts){
    if(!part.slot)continue;
    if(!Object.hasOwn(MATERIAL_SLOTS,part.slot))throw Error('未知贴图槽位');
    if(!variants.has(part.spec))variants.set(part.spec,new Map());
    const maps=variants.get(part.spec);
    if(maps.has(part.slot))throw Error(`${part.spec} 有多张${MATERIAL_SLOTS[part.slot]}贴图，请选一张，其余设为不使用`);
    maps.set(part.slot,part);
  }
  if(!variants.size)throw Error('至少指定一张贴图的槽位');
  return variants;
}

const materialSignature=parts=>JSON.stringify(parts.map(part=>{
  const absolute=`${part.root}/${part.rel}`.replace(/\\/g,'/').replace(/(.)\/{2,}/g,'$1/');
  return [/^(?:[a-z]:\/|\/\/)/i.test(absolute)?absolute.toLowerCase():absolute,part.slot,part.spec];
}).sort());

export function visibleMaterialRows(rows){
  const seen=new Set();
  return rows.filter(row=>{
    if(!row.parts.length)return true;
    const signature=materialSignature(row.parts);
    if(seen.has(signature))return false;
    seen.add(signature);
    return true;
  });
}

export function scannedMaterialRows(groups, saved, ignored){
  const signatures=new Set(saved.map(row=>materialSignature(row.parts)));
  const keys=new Set([...ignored,...saved.map(row=>row.key)]);
  return groups.filter(group=>{
    if(keys.has(group.key)||signatures.has(materialSignature(group.parts)))return false;
    try{return [...materialVariants(group.parts).values()].every(maps=>maps.has('baseColor')&&maps.size>=2);}
    catch{return false;}
  }).map(group=>({...group,id:favoriteUid('scanned-material',group.key),addedAt:0}));
}

export function mergeDroppedMaterials(rows,groups){
  const next=[...rows];
  let added=0,updated=0;
  for(const {fullScan,...group} of groups){
    const index=next.findIndex(row=>row.key===group.key||materialSignature(row.parts)===materialSignature(group.parts));
    if(index<0){
      next.push({...group,id:crypto.randomUUID(),addedAt:Date.now()});
      added++;
    }else if((fullScan||group.managed&&!next[index].managed)&&materialSignature(next[index].parts)!==materialSignature(group.parts)){
      next[index]={...next[index],parts:group.parts,...(group.managed?{managed:true}:{})};
      updated++;
    }
  }
  return {rows:next,added,updated};
}

export function materialPreviewEntries(maps){
  const roles={base:'baseColor',nor:maps.has('normal')?'normal':'normalDX',rough:'roughness',metal:'metalness',ao:'ao',height:'displacement'};
  return Object.entries(roles).flatMap(([role,slot])=>{
   const part=maps.get(slot);
   return part?[{role,flipY:slot==='normalDX',url:`/api/local/thumb?${new URLSearchParams({root:part.root,rel:part.rel,pw:'2048',full:'1'})}`}]:[];
  });
}

export function materialGroupUI({state, $, esc, icon, toast, persist, render, selectedFiles, allowed, showActionCard}){
  const dialog=document.createElement('dialog');
  dialog.className='bd-dialog';
  document.body.append(dialog);
  const button=document.createElement('button');
  button.className='secondary';button.type='button';button.textContent='组成材质';button.hidden=true;
  $('#selection-bar')?.append(button);
  const suggest=document.createElement('button');
  suggest.className='text-button';suggest.type='button';suggest.hidden=true;
  $('#local-file-status')?.after(suggest);
  const rows=()=>state.options.localMaterialGroups||[];
  let suggestions=[];
  const droppedReviews=new Map();
  let indexedFiles=[];
  const scanned=()=>scannedMaterialRows(suggestions,rows(),state.options.ignoredMaterialGroups||[]);
  const find=id=>rows().find(item=>item.id===id)||scanned().find(item=>item.id===id);
  const pending=()=>[...new Map([...suggestions.map(item=>[item.key,item]),...droppedReviews]).values()].filter(item=>(droppedReviews.has(item.key)||!rows().some(row=>row.key===item.key))&&!(state.options.ignoredMaterialGroups||[]).includes(item.key));
  const renderedCovers=new Map();
  const observedCovers=new WeakSet();
  let coverQueue=Promise.resolve();
  const coverObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)continue;
      coverObserver.unobserve(target);
      coverQueue=coverQueue.then(async()=>{
        if(!target.isConnected)return;
        const key=target.dataset.materialCover;
        let url=renderedCovers.get(key);
        if(!url){
          const {renderMaterialCover}=await import('./gltf-preview.js');
          url=await renderMaterialCover(JSON.parse(key));
          if(renderedCovers.size>=64)renderedCovers.delete(renderedCovers.keys().next().value);
          renderedCovers.set(key,url);
        }
        if(target.isConnected)target.src=url;
      }).catch(()=>{});
    }
  }):null;
  const refresh=()=>{
    for(const image of $('#grid')?.querySelectorAll('[data-material-cover]')||[]){
      if(observedCovers.has(image))continue;
      observedCovers.add(image);
      coverObserver?.observe(image);
    }
    button.hidden=!allowed()||!state.selected.size||!selectedFiles().length;
    const count=allowed()?pending().length:0;
    suggest.hidden=!count;suggest.textContent=`材质建议 (${count})`;
  };
  const saveOptions=updates=>{
    const previous=state.options;
    state.options={...previous,...updates};
    if(!persist()){state.options=previous;return false;}
    render();return true;
  };
  const close=()=>dialog.close();
  function paint(title,html){
    dialog.setAttribute('aria-label',title);
    dialog.innerHTML=`<div class="bd-head"><strong>${esc(title)}</strong><button type="button" class="icon-button" data-close aria-label="关闭">×</button></div><div class="dialog-body">${html}<p data-status role="status"></p></div>`;
    dialog.querySelector('[data-close]').onclick=close;
    if(!dialog.open)showActionCard(dialog);
  }
  const status=message=>{const node=dialog.querySelector('[data-status]');if(node)node.textContent=message;};
  function edit({id,key,name,parts},replacementFiles=[]){
    paint('组成材质',`<label class="field">材质名称<input data-name maxlength="120" value="${esc(name)}"></label>${parts.map((part,index)=>`<div class="field" data-part><span title="${esc(part.rel)}">${esc(part.rel.split(/[\\/]/).pop())}</span><select data-slot aria-label="贴图槽位"><option value="">不使用</option>${Object.entries(MATERIAL_SLOTS).map(([slot,label])=>`<option value="${slot}"${part.slot===slot?' selected':''}>${label}</option>`).join('')}</select><input data-spec aria-label="规格" maxlength="24" value="${esc(part.spec)}">${replacementFiles.length?`<select data-replacement aria-label="替换贴图"><option value="">保留当前文件</option>${replacementFiles.map((file,position)=>`<option value="${position}">${esc(file.rel)}</option>`).join('')}</select>`:''}</div>`).join('')}<button type="button" class="primary" data-save>保存材质</button>`);
    dialog.querySelector('[data-save]').onclick=()=>{
      const title=dialog.querySelector('[data-name]').value.trim();
      if(!title)return status('请输入材质名称');
      const nextParts=[...dialog.querySelectorAll('[data-part]')].map((node,index)=>{
        const replacement=node.querySelector('[data-replacement]')?.value;
        const file=replacement?replacementFiles[Number(replacement)]:parts[index];
        return {root:file.root,rel:file.rel,slot:node.querySelector('[data-slot]').value,spec:node.querySelector('[data-spec]').value.trim().toUpperCase()||'默认'};
      }).filter(part=>part.slot);
      try{materialVariants(nextParts);}catch(error){return status(error.message);}
      const inferredKey=key||materialSuggestions(nextParts).find(item=>item.parts.length===nextParts.length)?.key;
      const existing=rows().find(row=>row.key&&row.key===inferredKey||row.parts.length===nextParts.length&&row.parts.every(part=>nextParts.some(next=>refKey(part)===refKey(next)&&part.slot===next.slot&&part.spec===next.spec)));
      const row={id:id||existing?.id||crypto.randomUUID(),key:inferredKey,name:title,parts:nextParts,addedAt:Date.now()};
      if(saveOptions({localMaterialGroups:[...rows().filter(item=>item.id!==row.id),row]}))open(row.id);
    };
    [...dialog.querySelectorAll('[data-part]')].forEach((node,index)=>{
      const part=parts[index];
      if(part.hint===undefined)return;
      const image=document.createElement('img');
      image.src=`/api/local/thumb?${new URLSearchParams({root:part.root,rel:part.rel,w:'96'})}`;
      image.width=64;image.height=64;image.loading='lazy';image.alt='';
      node.prepend(image);
      if(part.hint){const hint=document.createElement('small');hint.textContent=part.hint;node.append(hint);}
    });
  }
  function editMaterial(row){
      const filenames=new Set(row.parts.map(part=>part.rel.split(/[\\/]/).pop().toLowerCase()));
      const replacements=indexedFiles.filter(file=>filenames.has(file.rel.split(/[\\/]/).pop().toLowerCase()));
      edit(row,[...new Map([...selectedFiles(),...replacements].map(file=>[refKey(file),file])).values()]);
  }
  function open(id){
    const row=find(id);
    if(!row||!allowed())return;
    const variants=materialVariants(row.parts);
    paint(row.name,`<label class="field">规格<select data-variant>${[...variants.keys()].map(spec=>`<option>${esc(spec)}</option>`).join('')}</select></label><ul data-maps></ul><div class="bd-foot"><button type="button" class="secondary" data-edit>编辑贴图</button><button type="button" class="secondary" data-dissolve>拆组</button><button type="button" class="primary" data-send>发送到 Blender</button></div>`);
    const select=dialog.querySelector('[data-variant]');
    const list=dialog.querySelector('[data-maps]');
    const send=dialog.querySelector('[data-send]');
    const parts=()=>[...variants.get(select.value).values()];
    const request=async(action,selected)=>{
      const response=await fetch(`/api/local/material/${action}`,{method:'POST',headers:{'Content-Type':'application/json','X-SFX-Local':'1'},body:JSON.stringify({name:row.name,parts:selected})});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||`HTTP ${response.status}`);
      return data;
    };
    let revision=0;
    const draw=async()=>{
      const current=++revision;
      const selected=parts();
      list.innerHTML=selected.map(part=>`<li>${MATERIAL_SLOTS[part.slot]} · ${esc(part.rel)} <a href="/api/local/file?${esc(new URLSearchParams({root:part.root,rel:part.rel}).toString())}" target="_blank" rel="noopener">查看</a></li>`).join('');
      status('');
      send.disabled=true;
      try{
        const {missing}=await request('check',selected);
        if(!list.isConnected||current!==revision)return;
        if(missing.length)status(`贴图缺失或无法访问：${missing.join('、')}。选中替代贴图后，点「编辑贴图」重新关联。`);
        else send.disabled=false;
      }catch(error){if(list.isConnected&&current===revision)status(error.message);}
    };
    select.onchange=draw;draw();
    dialog.querySelector('[data-edit]').onclick=()=>editMaterial(row);
    dialog.querySelector('[data-dissolve]').onclick=()=>{
      if(saveOptions({localMaterialGroups:rows().filter(item=>item.id!==id),ignoredMaterialGroups:[...new Set([...(state.options.ignoredMaterialGroups||[]),...(row.key?[row.key]:[])])]}))close();
    };
    send.onclick=async()=>{
      send.disabled=true;select.disabled=true;status('正在发送…');
      try{
        await request('send-blender',parts());
        toast('材质已发送到 Blender');if(send.isConnected)status('已发送');
      }catch(error){if(send.isConnected)status(error.message);}
      finally{send.disabled=false;select.disabled=false;}
    };
  }
  button.onclick=()=>{
    const files=selectedFiles();
    if(!allowed()||!files.length)return;
    if(files.length!==state.selected.size)return toast('请选择本地贴图，取消其他资产的选中状态');
    const parts=files.map(materialPart);
    const hints=materialSuggestions(files);
    if(hints.length>1)return toast('选中了多套材质，请逐套归组');
    edit({name:hints[0]?.name||parts[0].name||'本地材质',parts,key:hints[0]?.key});
  };
  function showSuggestions(){
    const items=pending();
    paint('材质建议',items.map((item,index)=>`<p><button type="button" class="text-button" data-edit="${index}">${esc(item.name)} · ${item.parts.length} 张</button> <button type="button" class="text-button" data-ignore="${index}">忽略</button></p>`).join('')||'<p>没有待处理的材质建议</p>');
    for(const node of dialog.querySelectorAll('[data-edit]'))node.onclick=()=>edit(items[Number(node.dataset.edit)]);
    for(const node of dialog.querySelectorAll('[data-ignore]'))node.onclick=()=>{
      if(saveOptions({ignoredMaterialGroups:[...new Set([...(state.options.ignoredMaterialGroups||[]),items[Number(node.dataset.ignore)].key])]}))showSuggestions();
    };
  }
  suggest.onclick=showSuggestions;
  return {refresh,open,find,scanned,editMaterial,reviewDropped(groups,show){
    for(const group of groups)droppedReviews.set(group.key,group);
    refresh();
    const items=pending().filter(item=>droppedReviews.has(item.key));
    if(show&&items.length===1)edit(items[0]);
    else if(show&&items.length)showSuggestions();
  },addDropped(groups){
    const result=mergeDroppedMaterials(rows(),groups);
    if(!result.added&&!result.updated)return result;
    return saveOptions({localMaterialGroups:result.rows})?result:null;
  },scan(files){indexedFiles=files.filter(materialImage);suggestions=materialSuggestions(indexedFiles);refresh();},cards(){
    return visibleMaterialRows([...rows(),...scanned()].filter(row=>(state.filter!=='favorites'||state.favorites.has(favoriteUid('material',row.id)))&&(!state.search||row.name.toLowerCase().includes(state.search.toLowerCase())))).map(row=>{
      const cover=row.parts.find(part=>part.slot==='baseColor')||row.parts[0];
      const uid=`material:${row.id}`;
      const params=new URLSearchParams({root:cover.root,rel:cover.rel});
      if(cover.slot==='baseColor'){
        params.set('shape','sphere');
        for(const slot of ['normal','normalDX','roughness']){
          const part=row.parts.find(part=>part.slot===slot&&part.spec===cover.spec&&part.root===cover.root);
          if(part)params.set(slot,part.rel);
        }
      }
      const url=`/api/local/thumb?${params}`;
      const maps=materialVariants(row.parts).get(cover.spec);
      const coverKey=maps?.has('baseColor')?JSON.stringify(materialPreviewEntries(maps)):'';
      const specs=[...new Set(row.parts.map(part=>part.spec).filter(spec=>spec&&spec!=='默认'))].join(' · ');
      const favoriteId=favoriteUid('material',row.id);
      registerFavoriteTarget(favoriteId,{uid:favoriteId, name:row.name, platform:'local', assetType:'textures', thumbnail:url},{skipCollect:true});
      const html=importedGroupCard({
        uid,name:row.name,esc,className:'local-material-card',
        media:cardMedia({src:esc(renderedCovers.get(coverKey)||url),alt:esc(row.name)})
          .replace('<img ',coverKey?`<img data-material-cover="${esc(coverKey)}" `:'<img '),
        overlay:`${favoriteButtonHtml({uid:favoriteId,saved:state.favorites.has(favoriteId),icon,esc})}<button type="button" class="card-facts-btn" data-card-facts aria-label="查看材质信息">${icon('help')}</button><div class="card-facts"><p>${esc(row.name)}</p><p>${row.parts.length} 张贴图</p></div>`,
        byline:specs?`<span class="card-author">${esc(specs)}</span>`:'',
      });
      return {key:uid,name:row.name,mtime:row.addedAt,html};
    });
  }};
}
