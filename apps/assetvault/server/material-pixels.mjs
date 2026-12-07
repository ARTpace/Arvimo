import {materialImage, materialPart, materialSuggestions, materialVariants} from '../src/library/material-groups.js';

export function materialPixelHint(rgb){
  let normal=0, colorful=0;
  for(let index=0;index+2<rgb.length;index+=3){
    const red=rgb[index], green=rgb[index+1], blue=rgb[index+2];
    if(blue>=200&&blue-red>=22&&blue-green>=22&&red>=55&&red<=200&&green>=55&&green<=200&&Math.abs(Math.hypot(red-128,green-128,blue-128)-127)<32)normal++;
    if(Math.max(red,green,blue)-Math.min(red,green,blue)>25)colorful++;
  }
  const count=Math.floor(rgb.length/3);
  if(!count)return '';
  if(normal/count>=0.88)return 'normal';
  if(normal/count<0.15&&colorful/count>=0.42)return 'baseColor';
  return '';
}

export async function inspectMaterialDrop(files,folderName,readPixels){
  const groups=[], reviews=[];
  const named=materialSuggestions(files);
  const byDirectory=new Map();
  let remainingReads=96;
  for(const file of files.filter(materialImage)){
    const directory=file.rel.replace(/[^/\\]+$/,'');
    if(!byDirectory.has(directory))byDirectory.set(directory,[]);
    byDirectory.get(directory).push(file);
  }
  for(const [directory,images] of byDirectory){
    const candidates=named.filter(group=>group.parts[0].rel.replace(/[^/\\]+$/,'')===directory);
    const hints=new Map();
    if(images.length>=2&&images.length<=24&&images.length<=remainingReads){
      remainingReads-=images.length;
      for(const image of images){
        try{hints.set(image.rel,materialPixelHint(await readPixels(image)));}catch{}
      }
    }
    const review=group=>({...group,parts:group.parts.map(part=>{
      const hint=hints.get(part.rel);
      if(hint==='normal'&&part.slot!=='normal'&&part.slot!=='normalDX')return {...part,slot:'',hint:'像法线贴图，请选择 GL 或 DX'};
      if(!part.slot&&hint==='baseColor')return {...part,slot:'baseColor',hint:'像素建议：颜色'};
      return {...part,hint:part.slot?'':'请手动选择槽位'};
    })});
    const covered=new Set(candidates.flatMap(group=>group.parts.map(part=>part.rel)));
    const remaining=images.filter(image=>!covered.has(image.rel));
    if(candidates.length===1&&remaining.some(image=>hints.get(image.rel)==='normal')){
      const [group]=candidates;
      reviews.push(review({...group,parts:[...group.parts,...remaining.map(materialPart)]}));
      continue;
    }
    for(const group of candidates){
      const conflict=group.parts.some(part=>hints.get(part.rel)==='normal'&&!['normal','normalDX'].includes(part.slot));
      let complete=false;
      try{complete=[...materialVariants(group.parts).values()].every(maps=>maps.has('baseColor')&&maps.size>=2);}catch{}
      if(complete&&!conflict)groups.push(group);
      else reviews.push(review(group));
    }
    if(!candidates.length&&remaining.length>=2&&remaining.some(image=>hints.get(image.rel)==='normal')){
      reviews.push(review({key:`${images[0].root}|${directory}|pixels`.toLowerCase(),name:directory.split('/').filter(Boolean).pop()||folderName,parts:remaining.map(materialPart)}));
    }
  }
  return {groups,reviews};
}

// Project the color map onto a lit sphere for the static library cover.
export async function materialSphereCover(input,{normal,flipNormalY=false,roughness}={}){
  const sharp=(await import('sharp')).default;
  const size=384;
  const read=buffer=>buffer?sharp(buffer).resize(size,size,{fit:'fill'}).toColourspace('srgb').removeAlpha().raw().toBuffer():null;
  const [texture,normals,roughnessMap]=await Promise.all([input,normal,roughness].map(read));
  const pixels=Buffer.alloc(size*size*4);
  const radius=size*0.439;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const nx=(x+0.5-size/2)/radius,ny=(size/2-y-0.5)/radius;
    const distance=Math.hypot(nx,ny);
    if(distance>1+0.5/radius)continue;
    const nz=Math.sqrt(Math.max(0,1-distance*distance));
    const u=Math.floor((0.5+Math.atan2(nx,nz)/(2*Math.PI))*size);
    const v=Math.min(size-1,Math.max(0,Math.floor((0.5-Math.asin(Math.max(-1,Math.min(1,ny)))/Math.PI)*size)));
    const from=(v*size+u)*3,to=(y*size+x)*4;
    let sx=nx,sy=ny,sz=nz;
    if(normals){
      const tangentLength=Math.hypot(nx,nz)||1;
      const tx=nz/tangentLength,tz=-nx/tangentLength;
      const mx=(normals[from]/255*2-1)*0.72;
      const my=(normals[from+1]/255*2-1)*(flipNormalY?-0.72:0.72);
      const mz=Math.max(0.08,normals[from+2]/255*2-1);
      sx=nx*mz+tx*mx+ny*tz*my;
      sy=ny*mz+(nz*tx-nx*tz)*my;
      sz=nz*mz+tz*mx-ny*tx*my;
      const length=Math.hypot(sx,sy,sz)||1;
      sx/=length;sy/=length;sz/=length;
    }
    const diffuse=Math.max(0,-0.42*sx+0.58*sy+0.69*sz);
    const rough=roughnessMap?roughnessMap[from]/255:0.68;
    const highlight=Math.max(0,-0.23*sx+0.31*sy+0.92*sz)**(8+52*(1-rough));
    const light=0.29+0.72*diffuse+0.09*Math.max(0,0.8*sx+0.6*sz);
    for(let channel=0;channel<3;channel++){
      pixels[to+channel]=Math.min(255,texture[from+channel]*light+highlight*(5+27*(1-rough)));
    }
    pixels[to+3]=Math.round(255*Math.max(0,Math.min(1,(1-distance)*radius+0.5)));
  }
  return sharp(pixels,{raw:{width:size,height:size,channels:4}}).webp({quality:88}).toBuffer();
}
