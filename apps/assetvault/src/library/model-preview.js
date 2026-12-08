const status=document.getElementById('state');
const {createGltfPreview}=await import('./gltf-preview.js').catch(error=>{
 if(status){status.textContent=`预览器加载失败：${error.message}`;status.className='error';}
 throw error;
});
const dialog=document.getElementById('preview-dialog');
dialog.setAttribute('open','');
const preview=createGltfPreview();
if(status)status.textContent='正在加载模型…';
let pendingModel=null,currentModel='';
const stage=document.getElementById('viewer-canvas').parentElement;
const startModel=()=>{
 if(!pendingModel||stage.clientWidth===0||stage.clientHeight===0)return;
 const model=pendingModel;pendingModel=null;
 void Promise.resolve().then(()=>preview.loadLocalModel({url:model.url,name:model.name})).then(ok=>{
  if(ok===false&&currentModel===model.key)currentModel='';
 }).catch(error=>{
  if(currentModel!==model.key)return;
  currentModel='';
  if(status){status.textContent=`无法预览 ${model.name}：${error.message}`;status.className='error';}
  console.error('[model-preview]',error);
 });
};
const observer=new ResizeObserver(()=>{preview.resize();startModel();});
observer.observe(document.body);
observer.observe(stage);
window.addEventListener('message',event=>{
 if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='assetvault:model-preview')return;
 const {url,name}=event.data;
 if(typeof url!=='string'||typeof name!=='string')return;
 const source=new URL(url,location.href);
 if(!['http:','https:','blob:','data:'].includes(source.protocol))return;
 const key=JSON.stringify([source.href,name]);
 if(key===currentModel)return;
 currentModel=key;
 if(status)status.textContent=`正在加载 ${name}…`;
 pendingModel={url:source.href,name,key};
 startModel();
});
window.addEventListener('pagehide',()=>{observer.disconnect();preview.close();},{once:true});
window.parent.postMessage({type:'assetvault:model-preview-ready'},location.origin);
