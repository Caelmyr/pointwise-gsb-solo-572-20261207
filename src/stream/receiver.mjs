// Incremental PNG receiver for the progressive wire spec.
// Feeds are arbitrary-length contiguous fragments of the original PNG bytes.
// Nothing is published as known until its chunk CRC has passed; half scanlines
// and half pixels stay buffered. Scanlines whose compressed bytes have already
// arrived become usable immediately, without waiting for IEND.
import {raster} from '../pixels/service.mjs';
import {PNG_SIGNATURE,crc32,readU32,adler32,adam7Passes} from './codec.mjs';

function concat(a,b){const out=new Uint8Array(a.length+b.length);out.set(a,0);out.set(b,a.length);return out;}
function paeth(a,b,c){const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);return da<=db&&da<=dc?a:db<=dc?b:c;}
const KNOWN_CRITICAL=new Set(['IHDR','IDAT','IEND']);

class Growable{
 constructor(){this.parts=[];this.length=0;this.flat=new Uint8Array(0);}
 push(bytes){const b=Uint8Array.from(bytes);this.parts.push(b);this.length+=b.length;this.flat=concat(this.flat,b);}
}

export class ProgressivePNGReceiver{
 constructor(){
  this.bytes=new Growable();
  this.frameAt=0;          // chunk parser cursor inside this.bytes.flat
  this.pending=null;       // {type,size,end} once a full 8-byte header is seen
  this.signatureOk=false;
  this.header=null;        // {width,height,interlace}
  this.crcThrough=8;       // offsets fully verified (signature counts once seen)
  this.idat=new Growable();
  this.zpos=0;             // inflator cursor over concatenated IDAT bytes
  this.zlibHeaderSeen=false;
  this.blockFinalSeen=false;
  this.adlerSeen=false;
  this.adlerOk=false;
  this.inflated=new Growable();
  this.inflatedRead=0;    // scanline pump cursor over inflated bytes
  this.runningAdler={a:1,b:0};
  this.scanBuf=[];        // partial filtered line bytes
  this.passes=[];
  this.passIndex=0;
  this.passRows=0;
  this.prevLine=null;
  this.known=null;
  this.rgba=null;
  this.knownCount=0;
  this.idatChunks=0;
  this.iendSeen=false;
  this.quarantined=false;
  this.reason=null;
  this.complete=false;
 }
 fail(reason){if(!this.quarantined){this.quarantined=true;this.reason=reason;}return this.snapshot();}
 feed(incoming){
  const add=Uint8Array.from(incoming);
  this.bytes.push(add);
  if(this.quarantined)return this.snapshot(); // isolated pieces never recover
  this.#checkSignature();
  if(this.quarantined)return this.snapshot();
  this.#parseChunks();
  if(!this.quarantined)this.#pumpInflator();
  if(!this.quarantined)this.#pumpScanlines();
  if(!this.quarantined)this.#checkCompletion();
  return this.snapshot();
 }
 #checkSignature(){
  if(this.signatureOk)return;
  const a=this.bytes.flat,n=Math.min(a.length,8);
  for(let i=0;i<n;i++)if(a[i]!==PNG_SIGNATURE[i])return this.fail('bad-png-signature');
  if(a.length>=8){this.signatureOk=true;this.frameAt=8;this.crcThrough=8;}
 }
 #parseChunks(){
  const a=this.bytes.flat;
  while(!this.quarantined){
   if(!this.signatureOk)return;
   if(this.iendSeen){if(this.frameAt!==a.length)return this.fail('bytes-after-iend');return;}
   if(!this.pending){
    if(a.length-this.frameAt<8)return; // header itself may span feeds
    const size=readU32(a,this.frameAt);
    const type=String.fromCharCode(...a.slice(this.frameAt+4,this.frameAt+8));
    this.pending={size,type,end:this.frameAt+12+size};
   }
   const {size,type,end}=this.pending;
   if(a.length<end)return; // wait for payload + CRC; truncation may land anywhere
   const frame=a.slice(this.frameAt,end);
   if(crc32(frame.slice(4,8+size))!==readU32(frame,8+size))return this.fail('bad-chunk-crc');
   const payload=frame.slice(8,8+size);
   this.pending=null;
   this.#acceptChunk(type,payload,size);
   this.frameAt=end;
   this.crcThrough=end;
  }
 }
 #acceptChunk(type,payload,size){
  const ancillary=type.charCodeAt(0)>=97; // lowercase first letter
  if(!this.header){
   if(type!=='IHDR')return this.fail('first-chunk-not-ihdr');
   if(size!==13)return this.fail('bad-ihdr-length');
   const width=readU32(payload,0),height=readU32(payload,4);
   if(payload[8]!==8||payload[9]!==6)return this.fail('only-rgba8-supported');
   if(payload[10]!==0||payload[11]!==0)return this.fail('unsupported-png-compression-or-filter');
   if(payload[12]!==0&&payload[12]!==1)return this.fail('unknown-interlace-method');
   if(width<1||height<1||width>512||height>512)return this.fail('unsupported-dimensions');
   this.header={width,height,interlace:payload[12]};
   this.known=new Uint8Array(width*height);
   this.rgba=new Uint8Array(width*height*4);
   this.passes=this.header.interlace===1?adam7Passes(width,height):[{x0:0,y0:0,dx:1,dy:1,width,height}];
   return;
  }
  if(type==='IHDR')return this.fail('duplicate-ihdr');
  if(type==='IDAT'){
   if(this.adlerSeen)return this.fail('idat-after-zlib-end');
   this.idat.push(payload);this.idatChunks++;return;
  }
  if(type==='IEND'){if(size!==0)return this.fail('bad-iend-length');this.iendSeen=true;return;}
  if(ancillary)return; // ancillary chunks are ignored but CRC-verified
  if(!KNOWN_CRITICAL.has(type))return this.fail('unsupported-critical-chunk');
 }
 #pumpInflator(){
  if(!this.zlibHeaderSeen){
   const z=this.idat.flat;
   if(z.length-this.zpos<2)return;
   const cmf=z[this.zpos],flg=z[this.zpos+1];
   if((cmf&0x0f)!==8||cmf>0x78||(cmf*256+flg)%31!==0||flg&0x20)return this.fail('bad-zlib-header');
   this.zlibHeaderSeen=true;this.zpos+=2;
  }
  while(!this.quarantined){
   const z=this.idat.flat; // re-read: later IDAT chunks replace the flat buffer
   if(this.adlerSeen)return;
   if(!this.blockFinalSeen){
    if(z.length-this.zpos<1)return;
    const tag=z[this.zpos];
    const final=Boolean(tag&1),btype=tag>>>1;
    if(btype!==0)return this.fail('only-stored-deflate-supported');
    if(z.length-this.zpos<5)return; // tag + LEN/NLEN not all present
    const len=z[this.zpos+1]|(z[this.zpos+2]<<8),nlen=z[this.zpos+3]|(z[this.zpos+4]<<8);
    if((len^nlen)!==0xffff)return this.fail('bad-stored-block-length');
    if(z.length-this.zpos<5+len)return; // whole stored body must arrive first
    this.zpos+=5;
    this.#emitInflated(z.slice(this.zpos,this.zpos+len));
    this.zpos+=len;
    this.blockFinalSeen=final;
    continue;
   }
   // final block finished: Adler32 over every inflated byte
   if(z.length-this.zpos<4)return;
   const expected=readU32(z,this.zpos);this.zpos+=4;
   const actual=((this.runningAdler.b<<16)|this.runningAdler.a)>>>0;
   if(actual!==expected)return this.fail('bad-adler32');
   if(!this.blockFinalSeen)return this.fail('missing-bfinal-block');
   this.adlerSeen=true;this.adlerOk=true;
   return;
  }
 }
 #emitInflated(data){
  for(const v of data){this.runningAdler.a=(this.runningAdler.a+v)%65521;this.runningAdler.b=(this.runningAdler.b+this.runningAdler.a)%65521;}
  this.inflated.push(data);
  this.#pumpScanlines();
 }
 #pumpScanlines(){
  if(!this.header)return;
  const flat=this.inflated.flat;
  while(!this.quarantined&&this.passIndex<this.passes.length){
   const g=this.passes[this.passIndex];
   const lineBytes=1+g.width*4;
   let buf=this.scanBuf.length?Uint8Array.from(this.scanBuf):new Uint8Array(0);
   if(buf.length<lineBytes){
    const need=lineBytes-buf.length,available=flat.length-this.inflatedRead;
    if(available<=0){this.scanBuf=Array.from(buf);return;}
    const take=Math.min(need,available);
    buf=concat(buf,flat.subarray(this.inflatedRead,this.inflatedRead+take));
    this.inflatedRead+=take;
   }
   if(buf.length<lineBytes){this.scanBuf=Array.from(buf);return;}
   this.scanBuf=buf.length>lineBytes?Array.from(buf.subarray(lineBytes)):[];
   this.#publishLine(g,buf.subarray(0,lineBytes));
   this.passRows++;
   if(this.passRows===g.height){
    this.passIndex++;this.passRows=0;this.prevLine=null;
   }
  }
 }
 #publishLine(g,line){
  const filter=line[0];
  if(filter>4)return this.fail('unknown-row-filter');
  const stride=g.width*4;
  const cur=line.slice(1);
  for(let x=0;x<stride;x++){
   const a=x>=4?cur[x-4]:0;
   const b=this.prevLine?this.prevLine[x]:0;
   const c=this.prevLine&&x>=4?this.prevLine[x-4]:0;
   const predictor=[0,a,b,(a+b)>>1,paeth(a,b,c)][filter];
   cur[x]=(cur[x]+predictor)&255;
  }
  for(let px=0;px<g.width;px++){
   const fullX=g.x0+px*g.dx,fullY=g.y0+this.passRows*g.dy,index=fullY*this.header.width+fullX;
   this.rgba.set(cur.subarray(px*4,px*4+4),index*4);
   if(!this.known[index])this.knownCount++;
   this.known[index]=1;
  }
  this.prevLine=cur;
 }
 #checkCompletion(){
  if(!this.adlerSeen||!this.iendSeen)return;
  if(this.scanBuf.length)return this.fail('trailing-filter-bytes');
  if(this.passIndex!==this.passes.length||this.passRows!==0)return this.fail('scanline-count-mismatch');
  if(this.knownCount!==this.header.width*this.header.height)return this.fail('incomplete-pixel-coverage');
  if(this.frameAt!==this.bytes.length)return this.fail('bytes-after-iend');
  this.complete=true;
 }
 // Business decisions ------------------------------------------------------
 isKnown(x,y){this.#bounds(x,y);return this.known[y*this.header.width+x]===1;}
 pixel(x,y){
  this.#bounds(x,y);
  if(!this.isKnown(x,y))throw Error('Pixel not received yet.');
  return Array.from(this.rgba.subarray(4*(y*this.header.width+x),4*(y*this.header.width+x)+4));
 }
 mask(){
  if(!this.header)return {width:0,height:0,known:new Uint8Array(0),rgba:new Uint8Array(0)};
  return {width:this.header.width,height:this.header.height,known:Uint8Array.from(this.known),rgba:Uint8Array.from(this.rgba)};
 }
 rectDecision(rect){
  if(!this.header)throw Error('No IHDR received yet.');
  const {x,y,width,height}=rect;
  if(![x,y,width,height].every(Number.isInteger)||width<1||height<1)throw Error('Integer nonempty rectangle required.');
  if(x<0||y<0||x+width>this.header.width||y+height>this.header.height)throw Error('Rectangle outside received image.');
  const cells=[];
  for(let ry=0;ry<height;ry++)for(let rx=0;rx<width;rx++){
   const px=x+rx,py=y+ry,known=this.isKnown(px,py);
   cells.push({x:px,y:py,known,rgba:known?this.pixel(px,py):null});
  }
  const missing=cells.filter(c=>!c.known).map(c=>({x:c.x,y:c.y}));
  return {rect:{x,y,width,height},accepted:!missing.length&&!this.quarantined,missing,cells,quarantined:this.quarantined};
 }
 #bounds(x,y){
  if(!this.header)throw Error('No IHDR received yet.');
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=this.header.width||y>=this.header.height)throw Error('Pixel outside received image.');
 }
 snapshot(){
  const header=this.header?{...this.header}:null;
  return {
   bytesArrived:this.bytes.length,crcBoundary:this.crcThrough,header,
   idatChunks:this.idatChunks,inflatedBytes:this.inflated.length,
   knownCount:this.knownCount,
   totalPixels:this.header?this.header.width*this.header.height:null,
   complete:this.complete,quarantined:this.quarantined,reason:this.reason,
   adlerVerified:this.adlerOk,iendSeen:this.iendSeen
  };
 }
}
export function receiveFragments(fragments){
 const r=new ProgressivePNGReceiver();
 for(const f of fragments)r.feed(f);
 return r;
}
export function receiveBytes(bytes){return receiveFragments([bytes]);}
export function splitBytes(bytes,sizes){
 const out=[];let at=0;
 for(const n of sizes){out.push(bytes.slice(at,at+n));at+=n;}
 if(at<bytes.length)out.push(bytes.slice(at));
 return out;
}
export function decodedRaster(receiver){
 if(!receiver.complete)throw Error('Receiver is not a complete verified PNG.');
 return raster(receiver.header.width,receiver.header.height,receiver.rgba);
}
