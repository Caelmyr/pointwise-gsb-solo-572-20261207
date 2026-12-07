import {raster} from '../pixels/service.mjs';
import {crc32,read32,chunk,deflateStored,inflateStored,inflateAny,paeth} from './zlib.mjs';
const signature=[137,80,78,71,13,10,26,10];
function concat(...arrays){const size=arrays.reduce((s,a)=>s+a.length,0),out=new Uint8Array(size);let at=0;for(const a of arrays){out.set(a,at);at+=a.length;}return out;}
function u32(n){return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];}
export {crc32};
export function encodePNG(raw){
 const image=raster(raw.width,raw.height,raw.data),scan=new Uint8Array(image.height*(image.width*4+1));
 for(let y=0;y<image.height;y++)scan.set(image.data.slice(y*image.width*4,(y+1)*image.width*4),y*(image.width*4+1)+1);
 const packed=deflateStored(scan);
 return concat(signature,chunk('IHDR',Uint8Array.from([...u32(image.width),...u32(image.height),8,6,0,0,0])),chunk('IDAT',packed),chunk('IEND',[]));
}
export function pngChunks(input){
 const a=Uint8Array.from(input);if(a.length<45||signature.some((v,i)=>a[i]!==v))throw Error('Not a PNG image.');
 const chunks=[];let i=8,ended=false;
 while(i<a.length){
  if(i+12>a.length)throw Error('Truncated PNG chunk.');
  const size=read32(a,i);if(i+12+size>a.length)throw Error('Truncated PNG payload.');
  const type=String.fromCharCode(...a.slice(i+4,i+8)),data=a.slice(i+8,i+8+size),expected=read32(a,i+8+size);
  if(crc32(a.slice(i+4,i+8+size))!==expected)throw Error('PNG checksum differs.');
  chunks.push({type,data});i+=size+12;if(type==='IEND'){ended=true;break;}
 }
 if(!ended||i!==a.length||chunks[0].type!=='IHDR'||chunks[0].data.length!==13)throw Error('Invalid PNG structure.');
 return chunks;
}
export function decodeScan(chunks,scan){
 const h=chunks[0].data,width=read32(h,0),height=read32(h,4);
 if(h[8]!==8||h[9]!==6||h[10]||h[11]||h[12])throw Error('Use noninterlaced RGBA8 PNG.');
 if(width<1||height<1||width>512||height>512)throw Error('PNG image exceeds supported dimensions.');
 const stride=width*4;if(scan.length!==height*(stride+1))throw Error('PNG scan size differs.');
 const out=new Uint8Array(width*height*4);
 for(let y=0;y<height;y++){
  const filter=scan[y*(stride+1)];if(filter>4)throw Error('Unknown PNG row filter.');
  for(let x=0;x<stride;x++){
   const i=y*stride+x,raw=scan[y*(stride+1)+x+1],a=x>=4?out[i-4]:0,b=y?out[i-stride]:0,c=y&&x>=4?out[i-stride-4]:0;
   const predictor=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][filter];out[i]=(raw+predictor)&255;
  }
 }
 return raster(width,height,out);
}
export function decodePNG(input){const chunks=pngChunks(input);return decodeScan(chunks,inflateStored(concat(...chunks.filter(c=>c.type==='IDAT').map(c=>c.data))));}
export async function decodePlatformPNG(input){
 const chunks=pngChunks(input),compressed=concat(...chunks.filter(c=>c.type==='IDAT').map(c=>c.data));
 const scan=await inflateAny(compressed);
 return decodeScan(chunks,scan);
}
