require('./register-typescript.cjs');
const assert=require('node:assert/strict');
const {imageCropGeometry,croppedImageElement,imageDownloadSource}=require('../utils/image-editing.ts');
const {detailCanvasFromBitmap}=require('../utils/image-detail.ts');
const {paintScreenLayer}=require('../utils/canvas-screen-layer.ts');
const {serializeProjectDocument,deserializeProjectDocument}=require('../utils/projectDocument.ts');

const element={id:'image',type:'image',assetId:'old-library-id',assetRef:{uid:'old-library-id',src:'/old'},albumUid:'old-album',
 x:100,y:200,width:400,height:200,href:'/preview',originalHref:'/original',thumbnailHref:'/old-thumb',mediumHref:'/old-medium',mimeType:'image/png',fileSize:99};
const crop={x:300,y:200,width:200,height:200};
assert.deepEqual(imageCropGeometry(element,crop,{width:1024,height:512}),{sx:512,sy:0,sw:512,sh:512,width:512,height:512},'crop must select the right half of the source, not 200 source pixels');
assert.deepEqual(imageCropGeometry({x:0,y:0,width:400,height:400},{x:0,y:100,width:400,height:200},{width:1000,height:500}),
 {sx:0,sy:0,sw:1000,sh:500,width:1000,height:500},'SVG meet letterboxing must not shift the crop');
const edited=croppedImageElement(element,crop,'data:image/png;base64,NEW',512,512,'image/png',{thumbnailDataUrl:'data:image/png;base64,THUMB'});
for(const field of ['assetId','assetRef','albumUid','fileSize'])assert.equal(edited[field],undefined,field+' must not identify the original library asset');
assert.equal(edited.originalHref,'data:image/png;base64,NEW');
assert.equal(edited.thumbnailHref,'data:image/png;base64,THUMB');
assert.equal(edited.mediumHref,edited.href);
assert.equal(imageDownloadSource(element),'/original');
assert.equal(imageDownloadSource(edited),edited.originalHref);
const restored=deserializeProjectDocument(serializeProjectDocument([{id:'b',name:'Board',elements:[edited],zoom:1,panOffset:{x:0,y:0},operationHistory:[],operationHistoryIndex:-1}]));
assert.equal(restored[0].elements[0].originalHref,edited.originalHref,'saving a crop must preserve its own pixels');
assert.notEqual(restored[0].elements[0].assetId,element.assetId);

// Failed/unsupported transfers must not produce a surface that would punch holes in the preview.
for(const mode of ['ok','unsupported','throw']){
 let closed=0,transferred=0;
 const bitmap={width:512,height:256,close(){closed++;}};
 const canvas={getContext(){return mode==='unsupported'?null:{transferFromImageBitmap(value){assert.equal(value,bitmap);transferred++;if(mode==='throw')throw Error('transfer failed');}};}};
 global.document={createElement(tag){assert.equal(tag,'canvas');return canvas;}};
 const actual=detailCanvasFromBitmap(bitmap);
 assert.equal(actual,mode==='ok'?canvas:null);
 assert.equal(closed,1);
 if(mode==='ok'){assert.equal(canvas.width,512);assert.equal(canvas.height,256);assert.equal(transferred,1);}
}
delete global.document;

// A finite background must cover the viewport at large positive/negative pans,
// while pattern lines remain at pan + k * (worldStep * zoom), including rebases.
const mod=(v,step)=>((v%step)+step)%step;
let paints=0;
const node={style:new Proxy({}, {set(target,key,value){if(key==='backgroundPosition')paints++;target[key]=value;return true;}})};
paintScreenLayer(node,20,1,0,0,1000,800);
const initialPaints=paints;
for(let i=1;i<20;i++)paintScreenLayer(node,20,1,i,-i,1000,800);
assert.equal(paints,initialPaints,'small camera moves should use only compositor transforms');
for(const step of [20,4000,37])for(let i=0;i<120;i++){
 const zoom=.2*1.07**(i%70),w=i%2?1000:960,h=i%2?800:500,panX=(i-60)*1987,panY=(60-i)*2713;
 paintScreenLayer(node,step,zoom,panX,panY,w,h);
 const [tx,ty,scale]=node.style.transform.match(/translate3d\(([^p]+)px, ([^p]+)px, 0\) scale\(([^)]+)\)/).slice(1).map(Number);
 const [bx,by]=node.style.backgroundPosition.split(' ').map(parseFloat);
 const left=-.2*w+tx,top=-.2*h+ty,period=step*zoom;
 assert.ok(left<=1e-7&&left+1.4*w*scale>=w-1e-7,'background must cover viewport X');
 assert.ok(top<=1e-7&&top+1.4*h*scale>=h-1e-7,'background must cover viewport Y');
 for(const delta of [left+bx*scale-panX,top+by*scale-panY])assert.ok(Math.min(mod(delta,period),period-mod(delta,period))<1e-6,'world grid phase must survive rebasing');
 assert.ok(Math.abs(parseFloat(node.style.backgroundSize)*scale-period)<1e-7,'grid-size changes must take effect');
}
console.log('canvas image fixes: crop pixels/identity/save, original download, atomic surface fallback, periodic background: ok');
