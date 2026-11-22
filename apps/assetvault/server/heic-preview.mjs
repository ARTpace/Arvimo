import sharp from 'sharp';

/** Windows 自带 sharp 不含 HEVC 解码器；仅预览转码，下载仍保留原文件。 */
export async function heicPreview(bytes,{card=false}={}){
 const metadata=await sharp(bytes,{limitInputPixels:64*1024*1024}).metadata();
 if(!metadata.width||!metadata.height||metadata.width*metadata.height>64*1024*1024)throw Error('HEIC 图片尺寸无效或超出预览限制');
 const {default:decode}=await import('heic-decode');
 const image=await decode({buffer:bytes});
 let output=sharp(Buffer.from(image.data),{raw:{width:image.width,height:image.height,channels:4}});
 if(card)output=output.resize({width:384,height:384,fit:'inside',withoutEnlargement:true});
 return {bytes:await output.webp({quality:card?80:90}).toBuffer(),mime:'image/webp'};
}
