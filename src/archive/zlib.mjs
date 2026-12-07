// Raw zlib helpers shared by the RGBA and indexed PNG codecs.
// Only zlib stored blocks are produced (valid zlib any decoder can read);
// reading accepts stored streams directly and falls back to the browser
// DecompressionStream API for any other deflate block type.
export function crc32(bytes){
 let c=0xffffffff;
 for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}
 return (c^0xffffffff)>>>0;
}
export function adler32(bytes){
 let a=1,b=0;
 for(const x of bytes){a=(a+x)%65521;b=(b+a)%65521;}
 return ((b<<16)|a)>>>0;
}
function concat(...arrays){
 const size=arrays.reduce((s,a)=>s+a.length,0),out=new Uint8Array(size);
 let at=0;for(const a of arrays){out.set(a,at);at+=a.length;}
 return out;
}
export function u32(n){return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];}
export function read32(a,i){return (a[i]*16777216+(a[i+1]<<16)+(a[i+2]<<8)+a[i+3])>>>0;}
export function chunk(type,payload){
 const text=Uint8Array.from(Array.from(type,c=>c.charCodeAt(0)));
 const body=concat(text,payload);
 return concat(u32(payload.length),body,u32(crc32(body)));
}
// Emit a zlib stream (CM=8/CINFO=0, FCHECK makes header divisible by 31)
// built only from uncompressed stored blocks.
export function deflateStored(scan){
 const blocks=[];
 for(let at=0;at<scan.length;at+=65535){
  const len=Math.min(65535,scan.length-at),final=at+len===scan.length;
  blocks.push(Uint8Array.from([final?1:0,len&255,len>>>8,(~len)&255,((~len)>>>8)&255]));
  blocks.push(scan.slice(at,at+len));
 }
 return concat([0x78,0x01],...blocks,u32(adler32(scan)));
}
export function inflateStored(a){
 if(a.length<6||a[0]!==0x78||(a[0]*256+a[1])%31)throw Error('Invalid zlib stream.');
 let i=2,last=false;const pieces=[];
 while(!last){
  const flag=a[i++];last=Boolean(flag&1);
  if((flag>>>1)!==0)throw Error('PNG compression requires platform decoder.');
  if(i+4>a.length)throw Error('Truncated stored block.');
  const len=a[i]|(a[i+1]<<8),inv=a[i+2]|(a[i+3]<<8);i+=4;
  if((len^inv)!==65535||i+len>a.length-4)throw Error('Invalid stored block length.');
  pieces.push(a.slice(i,i+len));i+=len;
 }
 const out=concat(...pieces);
 if(i!==a.length-4||adler32(out)!==read32(a,i))throw Error('zlib checksum differs.');
 return out;
}
export async function inflateAny(compressed){
 try{return inflateStored(compressed);}catch(e){
  if(!e.message.includes('requires platform'))throw e;
  const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
 }
}
export function paeth(a,b,c){
 const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);
 return da<=db&&da<=dc?a:db<=dc?b:c;
}
