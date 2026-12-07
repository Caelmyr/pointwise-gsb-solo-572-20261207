// Real PNG codec for the progressive wire spec.
// RGBA8 (bit depth 8, colour type 6), two interop encodings:
//   - non-interlaced: one IDAT per scanline, every scanline uses Up (filter 2)
//   - Adam7:          one IDAT per non-empty pass, every scanline uses Up
// Compression is uncompressed zlib stored DEFLATE (BTYPE=00). Each IDAT holds
// exactly one stored block; only the first IDAT carries the 2-byte zlib header,
// only the last block sets BFINAL, and the single Adler32 follows the last
// block. The result is an ordinary PNG any decoder can open.
import {raster} from '../pixels/service.mjs';

export const PNG_SIGNATURE=[137,80,78,71,13,10,26,10];

export function crc32(bytes){
 let c=0xffffffff;
 for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}
 return (c^0xffffffff)>>>0;
}
export function adler32(bytes){
 let a=1,b=0;
 for(const v of bytes){a=(a+v)%65521;b=(b+a)%65521;}
 return ((b<<16)|a)>>>0;
}
function u32(n){return Uint8Array.from([(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]);}
export function readU32(a,i){return (a[i]*16777216+(a[i+1]<<16)+(a[i+2]<<8)+a[i+3])>>>0;}
function concat(parts){
 const size=parts.reduce((s,p)=>s+p.length,0),out=new Uint8Array(size);
 let at=0;for(const p of parts){out.set(p,at);at+=p.length;}
 return out;
}
export function chunk(type,payload){
 const body=concat([Uint8Array.from(Array.from(type,c=>c.charCodeAt(0))),payload]);
 return concat([u32(payload.length),body,u32(crc32(body))]);
}
// Adam7 pass geometry straight from the PNG standard (RFC 2083 interlace
// table). Each entry is [xStart, yStart, xStep, yStep]; empty passes carry no
// scanlines and no IDAT. The seven lattices partition the image with no
// overlap and no uncovered pixel for every dimension.
export const ADAM7=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
export function passGeometry(width,height,pass){
 const [x0,y0,dx,dy]=ADAM7[pass];
 const pw=Math.floor((width-x0+dx-1)/dx);
 const ph=Math.floor((height-y0+dy-1)/dy);
 return {pass,x0,y0,dx,dy,width:Math.max(pw,0),height:Math.max(ph,0)};
}
export function adam7Passes(width,height){return ADAM7.map((_,p)=>passGeometry(width,height,p)).filter(g=>g.width>0&&g.height>0);}
function pixelAt(image,x,y){return Uint8Array.from(image.data.slice(4*(y*image.width+x),4*(y*image.width+x)+4));}
// Build filtered scanlines for one pass. Filter Up keeps per-pass independent
// predictor state: the first row of each pass predicts against zeros.
function filteredScanlines(image,geometry){
 const {x0,y0,dx,dy,width:pw,height:ph}=geometry;
 const stride=pw*4;
 const lines=[];
 let prev=new Uint8Array(stride);
 for(let py=0;py<ph;py++){
  const raw=new Uint8Array(stride+1);raw[0]=2; // filter type Up
  const cur=new Uint8Array(stride);
  for(let px=0;px<pw;px++){
   const p=pixelAt(image,x0+px*dx,y0+py*dy);
   for(let c=0;c<4;c++)cur[px*4+c]=p[c];
  }
  for(let i=0;i<stride;i++)raw[i+1]=(cur[i]-prev[i])&255;
  lines.push(raw);prev=cur;
 }
 return lines;
}
function storedBlock(data,final){
 if(data.length>65535)throw Error('Stored block must fit 65535 bytes.');
 return concat([Uint8Array.from([final?1:0,data.length&255,data.length>>>8,(~data.length)&255,((~data.length)>>>8)&255]),data]);
}
function ihdr(width,height,interlace){
 return chunk('IHDR',concat([u32(width),u32(height),Uint8Array.from([8,6,0,0,interlace])]));
}
function buildPNG(image,interlace,passLineSets){
 const head=concat([u32(image.width),u32(image.height),Uint8Array.from([8,6,0,0,interlace])]);
 const inflated=concat(passLineSets.flat());
 const idats=[];
 for(let i=0;i<passLineSets.length;i++){
  const first=i===0,last=i===passLineSets.length-1;
  const block=storedBlock(concat(passLineSets[i]),last);
  const payload=first?concat([Uint8Array.of(0x78,0x01),block]):block;
  if(last)idats.push(chunk('IDAT',concat([payload,u32(adler32(inflated))])));
  else idats.push(chunk('IDAT',payload));
 }
 return concat([Uint8Array.from(PNG_SIGNATURE),ihdr(image.width,image.height,interlace),...idats,chunk('IEND',Uint8Array.of())]);
}
export function encodeProgressivePNG(image,interlace){
 const checked=raster(image.width,image.height,image.data);
 if(interlace!==0&&interlace!==1)throw Error('Interlace must be 0 (none) or 1 (Adam7).');
 const sets=[];
 if(interlace===0){
  const lines=filteredScanlines(checked,{x0:0,y0:0,dx:1,dy:1,width:checked.width,height:checked.height});
  for(const line of lines)sets.push([line]); // one IDAT per scanline
 }else{
  for(const g of adam7Passes(checked.width,checked.height))sets.push(filteredScanlines(checked,g));
 }
 if(!sets.length)throw Error('Image has no scannable pixels.');
 return buildPNG(checked,interlace,sets);
}
export function encodeNonInterlaced(image){return encodeProgressivePNG(image,0);}
export function encodeAdam7(image){return encodeProgressivePNG(image,1);}
// Structural summary used by tests and the sender report.
export function pngStructure(bytes){
 const a=Uint8Array.from(bytes);
 const chunks=[];let i=8;
 while(i+8<=a.length){
  const size=readU32(a,i),type=String.fromCharCode(...a.slice(i+4,i+8));
  if(i+12+size>a.length){chunks.push({type,size,complete:false});break;}
  chunks.push({type,size,complete:true,offset:i,end:i+12+size});i+=12+size;
 }
 return {total:a.length,chunks};
}
