import assert from 'node:assert/strict';
import test from 'node:test';
import {inspectMaterialDrop} from '../server/material-pixels.mjs';
import {materialPart,materialSuggestions,materialVariants} from '../src/library/material-groups.js';

const file=rel=>({root:'D:/素材',rel});

test('像素提示留给用户确认，并拦截法线与文件名冲突',async()=>{
  const result=await inspectMaterialDrop(['001.png','002.png','003.png','good/Oak_Color.png','good/Oak_NormalDX.png','bad/Wall_Color.png','bad/Wall_Roughness.png'].map(file),'材质目录',({rel})=>{
    if(/002|NormalDX|Roughness/.test(rel))return [128,128,255];
    if(rel==='003.png')return [100,100,100];
    return [175,100,60];
  });
  assert.deepEqual(result.groups.map(group=>group.name),['Oak']);
  assert.deepEqual(result.reviews[0].parts.map(part=>part.slot),['baseColor','','']);
  assert.match(result.reviews[0].parts[1].hint,/GL 或 DX/);
  assert.equal(result.reviews[1].parts[1].slot,'');
});

test('材质按同目录和同名归组，交付规格和法线方向独立',()=>{
  const color=file('walls/Stone_Wall_BaseColor_2K.png');
  const suggestions=materialSuggestions([
    color,color,file('walls/Stone_Wall_Normal_GL_2K.png'),
    file('walls/Stone_Wall_4K_Color.jpg'),file('walls/Stone_Wall_4K_Normal_DX.png'),
    file('walls/Oak_Color.png'),file('walls/Oak_Roughness.png'),
    file('other/Oak_Normal.png'),file('walls/Stone_Wall_ARM_4K.png'),
  ]);
  assert.deepEqual(suggestions.map(group=>group.name),['Stone Wall','Oak']);
  const variants=materialVariants(suggestions[0].parts);
  assert.deepEqual([...variants.get('2K').keys()],['baseColor','normal']);
  assert.deepEqual([...variants.get('4K').keys()],['baseColor','normalDX']);
  assert.equal(variants.get('2K').get('baseColor').rel,color.rel);
});

test('同规格的重复槽位必须处理，未识别文件可以手动指定',()=>{
  const parts=['Stone_Color.png','Stone_Albedo.jpg','custom.png'].map(rel=>materialPart(file(rel)));
  assert.throws(()=>materialVariants(parts),/多张颜色/);
  parts[1].slot='';
  parts[2].slot='roughness';
  assert.deepEqual([...materialVariants(parts).get('默认').keys()],['baseColor','roughness']);
});

test('material drop endpoint scans a real folder and returns a material group',async t=>{
  const fs=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createLibraryServer}=await import('../server/library.mjs');
  const dir=await fs.mkdtemp(join(tmpdir(),'av-material-drop-'));
  const folder=join(dir,'textures');
  await fs.mkdir(folder);
  await Promise.all(['Stone_Color.png','Stone_Roughness.png'].map(name=>fs.writeFile(join(folder,name),'')));
  const server=createLibraryServer({cacheDir:dir,collect:false,backup:false});
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/local/material/drop`,{
    method:'POST',headers:{'Content-Type':'application/json','X-SFX-Local':'1'},body:JSON.stringify({folder}),
  });
  const data=await response.json();
  assert.equal(response.status,200,data.error);
  assert.equal(data.groups.length,1);
  assert.equal(data.groups[0].parts.length,2);
  const batch=await fetch(`http://127.0.0.1:${server.address().port}/api/local/material/drop`,{
    method:'POST',headers:{'Content-Type':'application/json','X-SFX-Local':'1'},
    body:JSON.stringify({paths:['Stone_Color.png','Stone_Roughness.png','missing.png'].map(name=>join(folder,name))}),
  });
  const dropped=await batch.json();
  assert.equal(batch.status,200,dropped.error);
  assert.equal(dropped.groups.length,1);
  assert.equal(dropped.groups[0].key,data.groups[0].key);
  assert.equal(dropped.files.length,0);
  assert.equal(dropped.failures.length,1);
  const commit=async(kind,group)=>{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/local/material/drop/commit`,{
      method:'POST',headers:{'Content-Type':'application/json','X-SFX-Local':'1'},body:JSON.stringify({kind,group}),
    });
    const copied=await response.json();
    assert.equal(response.status,200,copied.error);
    return copied;
  };
  const material=await commit('material',data.groups[0]);
  assert.ok(material.parts[0].root.startsWith(join(dir,'assets','3D资产','材质')));
  assert.equal((await commit('material',data.groups[0])).parts[0].root,material.parts[0].root);
  await fs.mkdir(join(folder,'Textures'));
  await fs.writeFile(join(folder,'Chair.obj'),'chair');
  await fs.writeFile(join(folder,'Textures','wood.png'),'wood');
  const main={root:folder,rel:'Chair.obj'};
  const texture={root:folder,rel:'Textures/wood.png'};
  const model=await commit('model',{key:'chair',name:'Chair',main,files:[main,texture]});
  assert.ok(model.main.root.startsWith(join(dir,'assets','3D资产','3D模型')));
  assert.equal(await fs.readFile(join(model.main.root,texture.rel),'utf8'),'wood');
  assert.equal(await fs.readFile(join(folder,texture.rel),'utf8'),'wood');
});

test('full folder reimport removes missing references while keeping the card identity',async()=>{
  const {mergeDroppedMaterials}=await import('../src/library/material-groups.js');
  const parts=['Stone_Color.png','Stone_Roughness.png','Stone_Normal.png'].map(rel=>materialPart(file(rel)));
  const row={key:'stone',id:'original',name:'My Stone',parts};
  const incoming={key:'stone',name:'Stone',parts:parts.slice(0,2)};
  assert.equal(mergeDroppedMaterials([row],[incoming]).updated,0);
  const result=mergeDroppedMaterials([row],[{...incoming,fullScan:true}]);
  assert.equal(result.updated,1);
  assert.deepEqual(result.rows,[{...row,parts:incoming.parts}]);
  assert.equal(mergeDroppedMaterials(result.rows,[{...incoming,fullScan:true}]).updated,0);
});

test('material references dedupe across folder scan roots',async()=>{
  const {mergeDroppedMaterials,visibleMaterialRows}=await import('../src/library/material-groups.js');
  const parts=[{root:'D:\\Textures',rel:'Wood/color.png',slot:'baseColor',spec:'1K'}];
  const original={id:'original',key:'parent-scan',parts};
  const duplicate={id:'duplicate',key:'child-scan',parts:[{...parts[0],root:'d:/textures/wood',rel:'COLOR.png'}]};
  const distinct={...duplicate,id:'distinct',parts:[{...duplicate.parts[0],rel:'other.png'}]};
  assert.equal(mergeDroppedMaterials([original],[duplicate]).added,0);
  assert.deepEqual(visibleMaterialRows([original,duplicate,distinct]),[original,distinct]);
});

test('scanned PBR maps form stable cards without saving an import', async()=>{
 const {scannedMaterialRows}=await import('../src/library/material-groups.js');
 const groups=materialSuggestions(['Stone/tile_01_d.png','Stone/tile_01_n.png','Stone/tile_01_mso.png','Grass/T_Plant_Grass_BCO.tga.png','Grass/T_Plant_Grass_N.tga.png','Grass/T_Plant_Grass_Opacity.png'].map(file));
 const rows=scannedMaterialRows(groups,[],[]);
 assert.equal(rows.length,2);
 assert.equal(rows.find(row=>row.name==='T Plant Grass').parts.length,3);
 assert.deepEqual(scannedMaterialRows(groups,[],[]),rows);
 assert.deepEqual(scannedMaterialRows(groups,[rows[0]],[rows[1].key]),[]);
});
