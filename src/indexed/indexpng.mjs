import {raster} from '../pixels/raster.mjs';
import {crc32,read32,u32,chunk,deflateStored,inflateStored,inflateAny,paeth} from '../archive/zlib.mjs';
const signature=[137,80,78,71,13,10,26,10];
function concat(...arrays){const size=arrays.reduce((s,a)=>s+a.length,0),out=new Uint8Array(size);let at=0;for(const a of arrays){out.set(a,at);at+=a.length;}return out;}

// Smallest legal bit depth that can address every palette entry.
export function bitDepthFor(slotCount){
 if(!Number.isInteger(slotCount)||slotCount<2||slotCount>256)throw Error('Palette entries must be 2..256.');
 if(slotCount<=2)return 1;
 if(slotCount<=4)return 2;
 if(slotCount<=16)return 4;
 return 8;
}
export function rowBytes(width,bitDepth){return Math.ceil(width*bitDepth/8);}

// Pack an index plane (MSB first). Trailing bits of the final byte of a row
// are zero padding, never extra pixels.
export function packRow(indices,offset,width,bitDepth){
 const bytes=rowBytes(width,bitDepth);const out=new Uint8Array(bytes);
 for(let x=0;x<width;x++){
  const v=indices[offset+x];
  const bitPos=x*bitDepth,byteIndex=bitPos>>3,shift=8-bitDepth-(bitPos&7);
  out[byteIndex]|=(v<<shift)&255;
 }
 return out;
}
export function unpackRow(row,width,bitDepth){
 const out=new Uint8Array(width);
 for(let x=0;x<width;x++){
  const bitPos=x*bitDepth,byteIndex=bitPos>>3,shift=8-bitDepth-(bitPos&7);
  const mask=(1<<bitDepth)-1;
  out[x]=(row[byteIndex]>>>shift)&mask;
 }
 return out;
}

function filterByte(type,a,b,c){
 switch(type){
  case 0:return 0;
  case 1:return a;
  case 2:return b;
  case 3:return Math.floor((a+b)/2);
  default:return paeth(a,b,c);
 }
}

// Apply filters on the packed bytes. `filters` is either one type 0..4 for
// every row, or an array with one type per row (the None/Up proof uses this).
export function filterScanlines(rows,bitDepth,filters){
 const height=rows.length,bytes=rows[0].length;
 const choice=Array.isArray(filters)?filters:Array(height).fill(filters);
 if(choice.length!==height||choice.some(f=>![0,1,2,3,4].includes(f)))throw Error('Each row needs filter type 0..4.');
 const scan=new Uint8Array(height*(bytes+1));
 const prior=new Uint8Array(bytes);
 for(let y=0;y<height;y++){
  const base=y*(bytes+1);scan[base]=choice[y];
  for(let x=0;x<bytes;x++){
   const a=x?rows[y][x-1]:0,b=prior[x],c=x?prior[x-1]:0;
   scan[base+1+x]=(rows[y][x]-filterByte(choice[y],a,b,c))&255;
  }
  prior.set(rows[y]);
 }
 return scan;
}

// Reverse filtering on the packed bytes first; indices are only unpacked
// afterwards. Splitting two-bit indices before an Up filter is the documented
// wrong path and is never taken here.
export function unfilterScanlines(scan,height,bytes){
 const rows=[];
 const prior=new Uint8Array(bytes);
 for(let y=0;y<height;y++){
  const base=y*(bytes+1),type=scan[base];
  if(![0,1,2,3,4].includes(type))throw Error('Unknown PNG row filter.');
  const row=new Uint8Array(bytes);
  for(let x=0;x<bytes;x++){
   const raw=scan[base+1+x],a=x?row[x-1]:0,b=prior[x],c=x?prior[x-1]:0;
   row[x]=(raw+filterByte(type,a,b,c))&255;
  }
  rows.push(row);prior.set(row);
 }
 return rows;
}

// Real color-type-3 PNG. paletteRGB: slot -> [r,g,b]; alpha: slot -> 0..255.
// This round alpha may only be 0/255 and slot 0 must be transparent.
export function encodeIndexedPNG({width,height,indices,paletteRGB,alpha,filters=0}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>512||height>512)throw Error('Indexed PNG dimensions must be 1..512.');
 if(!Array.isArray(paletteRGB)||paletteRGB.length<2||paletteRGB.length>16)throw Error('Palette needs 2..16 entries.');
 if(!paletteRGB.every(rgb=>Array.isArray(rgb)&&rgb.length===3&&rgb.every(v=>Number.isInteger(v)&&v>=0&&v<=255)))throw Error('Palette entries must be RGB bytes.');
 if(!alpha||alpha.length!==paletteRGB.length||!alpha.every(v=>Number.isInteger(v)&&(v===0||v===255)))throw Error('This round supports alpha 0/255 only, one value per slot.');
 if(alpha[0]!==0)throw Error('Slot 0 must be the explicit transparent slot.');
 if(alpha.slice(1).some(v=>v===0))throw Error('Other transparent slots are not supported this round.');
 if(indices.length!==width*height||Array.from(indices).some(v=>!Number.isInteger(v)||v<0||v>=paletteRGB.length))throw Error('Every index must be smaller than the PLTE entry count.');
 const depth=bitDepthFor(paletteRGB.length);
 const rows=Array.from({length:height},(_,y)=>packRow(indices,y*width,width,depth));
 const scan=filterScanlines(rows,depth,filters);
 const plte=new Uint8Array(paletteRGB.length*3);
 paletteRGB.forEach((rgb,i)=>plte.set(rgb,i*3));
 // Full-length tRNS: every slot's alpha is explicit, slot 0 is literally 0.
 const trns=Uint8Array.from(alpha);
 const ihdr=Uint8Array.from([...u32(width),...u32(height),depth,3,0,0,0]);
 return concat(
  signature,
  chunk('IHDR',ihdr),
  chunk('PLTE',plte),
  chunk('tRNS',trns),
  chunk('IDAT',deflateStored(scan)),
  chunk('IEND',[])
 );
}

function parseChunks(input){
 const a=Uint8Array.from(input);
 if(a.length<8||signature.some((v,i)=>a[i]!==v))throw Error('Not a PNG image.');
 const chunks=[];let i=8,ended=false;
 while(i<a.length){
  if(i+12>a.length)throw Error('Truncated PNG chunk.');
  const size=read32(a,i);
  if(i+12+size>a.length)throw Error('Truncated PNG payload.');
  const type=String.fromCharCode(...a.slice(i+4,i+8));
  if(crc32(a.slice(i+4,i+8+size))!==read32(a,i+8+size))throw Error('PNG checksum differs.');
  chunks.push({type,data:a.slice(i+8,i+8+size)});
  i+=size+12;
  if(type==='IEND'){ended=true;break;}
 }
 if(!ended||i!==a.length)throw Error('Invalid PNG structure: IEND missing or trailing bytes.');
 return chunks;
}

function decodeFromScan(chunks,scan){
 const byType={};
 for(const c of chunks){if(byType[c.type]&&c.type!=='IDAT')throw Error(`Duplicate ${c.type} chunk.`);byType[c.type]=c;}
 const ihdr=byType.IHDR?.data;
 if(!ihdr||ihdr.length!==13)throw Error('IHDR missing or malformed.');
 const width=read32(ihdr,0),height=read32(ihdr,4),depth=ihdr[8],colorType=ihdr[9];
 if(ihdr[10]||ihdr[11]||ihdr[12])throw Error('Interlacing and compression/filter method 0 only.');
 if(colorType!==3)throw Error('Only PNG color type 3 (indexed) is accepted here.');
 if(![1,2,4,8].includes(depth))throw Error('Indexed bit depth must be 1, 2, 4 or 8.');
 if(width<1||height<1||width>512||height>512)throw Error('PNG image exceeds supported dimensions.');
 const order=chunks.map(c=>c.type);
 const ih=order.indexOf('IHDR'),pl=order.indexOf('PLTE'),id=order.indexOf('IDAT'),ie=order.indexOf('IEND');
 if(!(ih<pl&&pl<id&&id<ie))throw Error('PLTE/IDAT/IEND order is illegal.');
 const tr=order.indexOf('tRNS');
 if(tr!==-1&&!(pl<tr&&tr<id))throw Error('tRNS must sit between PLTE and IDAT.');
 const plte=byType.PLTE.data;
 if(plte.length<3||plte.length%3||plte.length>3*256)throw Error('PLTE length must be 3..768 in multiples of three.');
 const slotCount=plte.length/3;
 if(2**depth<slotCount)throw Error('Bit depth cannot address every PLTE entry.');
 const paletteRGB=Array.from({length:slotCount},(_,s)=>[plte[s*3],plte[s*3+1],plte[s*3+2]]);
 const alpha=Array(slotCount).fill(255);
 if(tr!==-1){
  const trns=byType.tRNS.data;
  if(trns.length<1||trns.length>slotCount)throw Error('tRNS length must be 1..PLTE entries.');
  for(let s=0;s<trns.length;s++){
   if(trns[s]!==0&&trns[s]!==255)throw Error('This round rejects translucent tRNS entries.');
   alpha[s]=trns[s];
  }
  // Entries beyond tRNS remain 255 per the PNG spec.
 }
 const bytes=rowBytes(width,depth),expected=height*(bytes+1);
 if(scan.length!==expected)throw Error('Decompressed length does not match the IHDR dimensions.');
 const rows=unfilterScanlines(scan,height,bytes);
 const indices=new Uint8Array(width*height);
 for(let y=0;y<height;y++){
  const row=unpackRow(rows[y],width,depth);
  for(let x=0;x<width;x++){
   const slot=row[x];
   if(slot>=slotCount)throw Error('Index exceeds the actual PLTE entry count.');
   indices[y*width+x]=slot;
  }
 }
 if(alpha[0]!==0)throw Error('Received indexed PNG does not keep slot 0 explicitly transparent.');
 const data=new Array(width*height*4).fill(0);
 for(let p=0;p<width*height;p++){
  const slot=indices[p];
  data[p*4]=paletteRGB[slot][0];data[p*4+1]=paletteRGB[slot][1];data[p*4+2]=paletteRGB[slot][2];
  data[p*4+3]=alpha[slot];
 }
 return {width,height,depth,indices,paletteRGB,alpha,image:raster(width,height,data),
  packedRows:rows.map(r=>Uint8Array.from(r)),
  scanlineFilters:Array.from({length:height},(_,y)=>scan[y*(bytes+1)]),rowBytes:bytes};
}

// Async decoder: stored blocks directly, anything else via DecompressionStream.
export async function decodeIndexedPNG(input){
 const chunks=parseChunks(input);
 const scan=await inflateAny(concat(...chunks.filter(c=>c.type==='IDAT').map(c=>c.data)));
 return decodeFromScan(chunks,scan);
}
// Sync decoder for stored-block streams (node tests, proofs, project reopen).
export function decodeIndexedPNGSync(input){
 const chunks=parseChunks(input);
 const scan=inflateStored(concat(...chunks.filter(c=>c.type==='IDAT').map(c=>c.data)));
 return decodeFromScan(chunks,scan);
}
