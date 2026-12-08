/**
 * 高清金字塔的编码取向：无损 / 有损。
 *
 * 实测（16000×12000 PNG，见 docs/canvas-perf-ux-plan.md 第七轮）：
 *   无损 2587ms / 51.3MB，有损 q92 1718ms / 14.2MB
 * 省时间、省缓存，代价是 100% 放大时不再逐像素无损，所以交给用户选，
 * 默认保持无损（画图工具默认不该替人降画质）。
 */
import {readFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export function createDetailSettings(file,{onChange}={}){
  let state={lossy:false};
  try{
    const saved=JSON.parse(readFileSync(file,'utf8'));
    if(typeof saved?.lossy==='boolean')state={lossy:saved.lossy};
  }catch(error){if(error.code!=='ENOENT')throw error;}
  let saving=Promise.resolve();
  onChange?.(state);
  return {
    get:()=>({...state}),
    save(input){
      if(!input||typeof input!=='object'||Array.isArray(input))throw Error('高清设置无效');
      if(typeof input.lossy!=='boolean')throw Error('高清设置无效');
      const task=saving.then(async()=>{
        const next={...state,lossy:input.lossy};
        await fs.mkdir(path.dirname(file),{recursive:true});
        await fs.writeFile(file+'.tmp',JSON.stringify(next,null,2));
        await fs.rename(file+'.tmp',file);
        state=next;onChange?.(state);
        return {...state};
      });
      saving=task.catch(()=>{});
      return task;
    },
  };
}
