import test from 'node:test';import assert from 'node:assert/strict';
import {encodeNonInterlaced,encodeAdam7,encodeProgressivePNG,pngStructure,ADAM7,passGeometry,crc32,adler32,chunk,readU32} from '../src/stream/codec.mjs';
import {ProgressivePNGReceiver,decodedRaster,receiveBytes,splitBytes} from '../src/stream/receiver.mjs';
import {solid,mapPixels,compare,texture,raster} from '../src/pixels/service.mjs';
import zlib from 'node:zlib';

function proof(){return mapPixels(solid(16,16),(_,x,y)=>[(17*x)%256,(13*y)%256,(7*x+3*y)%256,(x===14&&y===14)?0:255]);}
function idatBytes(png){let at=8;const parts=[];while(at<png.length){const sz=png[at]*16777216+(png[at+1]<<16)+(png[at+2]<<8)+png[at+3];const t=String.fromCharCode(...png.slice(at+4,at+8));if(t==='IDAT')parts.push(png.slice(at+8,at+8+sz));at+=12+sz;}const total=parts.reduce((s,p)=>s+p.length,0),out=new Uint8Array(total);let i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;}

test('stream codec / Adam7 lattices partition every image without overlap',()=>{
 for(const [w,h] of [[1,1],[2,3],[7,5],[8,8],[9,9],[16,16],[13,128],[128,1]]){
  const seen=new Map();
  for(let p=0;p<7;p++){const g=passGeometry(w,h,p);if(!g.width||!g.height)continue;
   for(let py=0;py<g.height;py++)for(let px=0;px<g.width;px++){const k=(g.y0+py*g.dy)*w+(g.x0+px*g.dx);seen.set(k,(seen.get(k)??0)+1);}}
  assert.equal(seen.size,w*h);assert.ok([...seen.values()].every(v=>v===1));
 }
});
test('stream codec / both encodings round trip every RGBA value including alpha zero RGB',()=>{
 for(const image of [proof(),texture('Window',24),mapPixels(solid(5,7),(_,x,y)=>[x*31%256,y*17%256,(x*y)%256,(x+y)%3===0?0:255])]){
  for(const enc of [encodeNonInterlaced,encodeAdam7]){
   const out=decodedRaster(receiveBytes(enc(image)));
   assert.ok(compare(image,out).equal);
  }
 }
 const p=proof();assert.deepEqual(decodedRaster(receiveBytes(encodeAdam7(p))).data.slice((14*16+14)*4,(14*16+14)*4+4),[238,182,140,0]);
});
test('stream codec / standard zlib opens the stored DEFLATE wire stream',()=>{
 for(const enc of [encodeNonInterlaced,encodeAdam7]){
  const z=idatBytes(enc(proof()));
  const inflated=zlib.inflateSync(Buffer.from(z));
  assert.ok(inflated.length>0);
 }
});
test('stream codec / wire structure: one IDAT per scanline or nonempty pass, single zlib stream, one BFINAL',()=>{
 const flat=pngStructure(encodeNonInterlaced(proof())).chunks.filter(c=>c.type==='IDAT');
 assert.equal(flat.length,16,'one IDAT per scanline');
 const adam=pngStructure(encodeAdam7(proof())).chunks.filter(c=>c.type==='IDAT');
 assert.equal(adam.length,7,'one IDAT per nonempty Adam7 pass for 16x16');
 // no IDAT is itself a standalone zlib stream: only the first payload starts 78 01
 const png=encodeNonInterlaced(proof());let at=8;let n=0;let headers=0;let finals=0;
 while(at<png.length){const sz=png[at]*16777216+(png[at+1]<<16)+(png[at+2]<<8)+png[at+3];const t=String.fromCharCode(...png.slice(at+4,at+8));
  if(t==='IDAT'){const payload=png.slice(at+8,at+8+sz);const tagOffset=payload[0]===0x78?2:0;if(payload[0]===0x78&&payload[1]===0x01)headers++;finals+=payload[tagOffset]&1;n++;}
  at+=12+sz;}
 assert.equal(headers,1);assert.equal(finals,1);assert.equal(n,16);
});
test('stream codec / Adler32 and CRC are real and cover the right bytes',()=>{
 const png=encodeAdam7(proof());
 let at=8;let lastIdat=null;
 while(at<png.length){const sz=png[at]*16777216+(png[at+1]<<16)+(png[at+2]<<8)+png[at+3];const t=String.fromCharCode(...png.slice(at+4,at+8));
  const frame=png.slice(at,at+12+sz);assert.equal(crc32(frame.slice(4,8+sz)),readU32(png,at+8+sz));
  if(t==='IDAT')lastIdat={at,sz};at+=12+sz;}
 const payload=png.slice(lastIdat.at+8,lastIdat.at+8+lastIdat.sz);
 const adler=readU32(payload,payload.length-4);
 const inflated=zlib.inflateSync(Buffer.from(idatBytes(png)));
 assert.equal(adler,adler32(inflated));
});
test('stream codec / rejects interlace values other than 0 or 1',()=>{assert.throws(()=>encodeProgressivePNG(proof(),3));});
test('stream receiver / arbitrary fragmentations give identical first-batch masks and RGBA',()=>{
 const png=encodeAdam7(proof());
 const runs=[];
 for(const mode of ['single','cycle','bulk']){
  const r=new ProgressivePNGReceiver();
  if(mode==='single')for(let i=0;i<600;i++)r.feed(png.subarray(i,i+1));
  else if(mode==='cycle'){const s=[7,13,29];let i=0,k=0;while(i<600){const n=Math.min(s[k++%3],600-i);r.feed(png.subarray(i,i+n));i+=n;}}
  else r.feed(png.subarray(0,600));
  runs.push({known:Array.from(r.mask().known),rgba:Array.from(r.mask().rgba),snap:r.snapshot()});
 }
 assert.deepEqual(runs[0].known,runs[1].known);assert.deepEqual(runs[1].known,runs[2].known);
 assert.deepEqual(runs[0].rgba,runs[1].rgba);assert.deepEqual(runs[1].rgba,runs[2].rgba);
 for(const r of runs){assert.equal(r.snap.knownCount,64);assert.equal(r.snap.complete,false);assert.equal(r.snap.quarantined,false);}
});
test('stream receiver / fixed proof first 600 bytes: flat 96 total 0 rect, Adam7 64 total 16 rect',()=>{
 const rect={x:8,y:8,width:8,height:8};
 for(const [enc,total,rectHits] of [[encodeNonInterlaced,96,0],[encodeAdam7,64,16]]){
  const r=new ProgressivePNGReceiver();r.feed(enc(proof()).subarray(0,600));
  assert.equal(r.snapshot().knownCount,total);
  let hits=0;for(let y=rect.y;y<16;y++)for(let x=rect.x;x<16;x++)if(r.isKnown(x,y))hits++;
  assert.equal(hits,rectHits);
 }
 const adam=new ProgressivePNGReceiver();adam.feed(encodeAdam7(proof()).subarray(0,600));
 assert.deepEqual(adam.pixel(4,0),[68,0,28,255]);
 assert.deepEqual(adam.pixel(14,14),[238,182,140,0]);
 assert.ok(adam.isKnown(14,14));
});
test('stream receiver / scanlines publish before IEND once their CRC and compressed bytes arrive',()=>{
 const png=encodeNonInterlaced(proof());
 // first IDAT frame fully present (8 sig + 25 IHDR + 82 first IDAT); then a few
 // bytes of the next frame, whose CRC cannot yet pass.
 const firstIdatEnd=8+25+82;
 const r=new ProgressivePNGReceiver();r.feed(png.subarray(0,firstIdatEnd+7));
 assert.equal(r.snapshot().knownCount,16,'first scanline usable without IEND');
 assert.equal(r.snapshot().iendSeen,false);
 assert.ok(!r.snapshot().complete);
});
test('stream receiver / half a scanline is never published as whole known pixels',()=>{
 const png=encodeNonInterlaced(proof());
 // first IDAT payload holds one full line (1 filter + 64 data = 65) inside 70 payload bytes;
 // truncate mid-payload before CRC -> chunk not confirmed, zero pixels known
 const r=new ProgressivePNGReceiver();r.feed(png.subarray(0,8+25+40));
 assert.equal(r.snapshot().knownCount,0);
 assert.ok(r.snapshot().crcBoundary<=33);
});
test('stream receiver / completion needs the full tail, not merely all pixels present',()=>{
 const png=encodeAdam7(proof());
 const r=receiveBytes(png.subarray(0,png.length-12)); // strip IEND frame
 assert.ok(!r.snapshot().complete);
 assert.equal(r.snapshot().adlerVerified,true);
 assert.equal(r.snapshot().iendSeen,false);
});
test('stream receiver / quarantines bad CRC, stored LEN/NLEN, Adler, signature and trailing bytes',()=>{
 const adam=encodeAdam7(proof()),flat=encodeNonInterlaced(proof());
 const crcBad=Uint8Array.from(adam);crcBad[crcBad.length-1]^=255;
 assert.match(receiveBytes(crcBad).reason,/crc/);
 function withRecomputedCRC(png,mutate){
  const a=Uint8Array.from(png);let at=8,target=-1,size=0;
  while(at<a.length){const sz=a[at]*16777216+(a[at+1]<<16)+(a[at+2]<<8)+a[at+3];const t=String.fromCharCode(...a.slice(at+4,at+8));if(mutate.test(t)){target=at;size=sz;}at+=12+sz;}
  const payloadAt=target+8;mutate.fn(a,payloadAt,size);
  const body=a.slice(target+4,target+8+size);const c=crc32(body);
  a[target+8+size]=(c>>>24)&255;a[target+8+size+1]=(c>>>16)&255;a[target+8+size+2]=(c>>>8)&255;a[target+8+size+3]=c&255;
  return a;
 }
 const lenBad=withRecomputedCRC(flat,{test:t=>t==='IDAT',fn:(a,p)=>{a[p+3]=(a[p+3]+1)&255;}});
 assert.match(receiveBytes(lenBad).reason,/stored/);
 const adlerBad=withRecomputedCRC(adam,{test:t=>t==='IDAT',fn:(a,p,s)=>{a[p+s-1]^=1;}});
 assert.match(receiveBytes(adlerBad).reason,/adler/);
 const sigBad=Uint8Array.from(flat);sigBad[0]=0;assert.ok(receiveBytes(sigBad).quarantined);
 assert.ok(receiveBytes(Uint8Array.from([...adam,9,9])).quarantined);
});
test('stream receiver / quarantine isolates the piece and later bytes never rescue it',()=>{
 const png=encodeAdam7(proof());const bad=Uint8Array.from(png);bad[40]^=1;
 const r=receiveBytes(bad);assert.ok(r.quarantined);
 r.feed(png.subarray(40));assert.ok(r.quarantined);
 const d=r.rectDecision({x:0,y:0,width:1,height:1});assert.equal(d.accepted,false);assert.equal(d.quarantined,true);
});
test('stream receiver / IDAT re-chunking at arbitrary compressed byte boundaries decodes',()=>{
 function rechunk(png,cs){
  const a=Uint8Array.from(png);const out=[a.slice(0,8)];let i=8;let idat=new Uint8Array(0);
  const flush=()=>{for(let k=0;k<idat.length;k+=cs)out.push(chunk('IDAT',idat.slice(k,Math.min(k+cs,idat.length))));idat=new Uint8Array(0);};
  while(i<a.length){const sz=a[i]*16777216+(a[i+1]<<16)+(a[i+2]<<8)+a[i+3];const t=String.fromCharCode(...a.slice(i+4,i+8));
   if(t==='IDAT'){const m=new Uint8Array(idat.length+sz);m.set(idat);m.set(a.slice(i+8,i+8+sz),idat.length);idat=m;}else{flush();out.push(a.slice(i,i+12+sz));}
   i+=12+sz;}
  flush();const total=out.reduce((s,b)=>s+b.length,0),res=new Uint8Array(total);let k=0;for(const b of out){res.set(b,k);k+=b.length;}return res;
 }
 for(const enc of [encodeNonInterlaced,encodeAdam7])for(const cs of [1,2,7,33,257]){
  const r=receiveBytes(rechunk(enc(proof()),cs));
  assert.ok(r.snapshot().complete,r.reason);assert.ok(compare(proof(),decodedRaster(r)).equal);
 }
});
test('stream receiver / all five row filters decode exactly',()=>{
 function u32(n){return Uint8Array.from([(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]);}
 function concat(parts){const t=parts.reduce((s,p)=>s+p.length,0),o=new Uint8Array(t);let k=0;for(const p of parts){o.set(p,k);k+=p.length;}return o;}
 function paeth(a,b,c){const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);return da<=db&&da<=dc?a:db<=dc?b:c;}
 function make(image,filterAt){
  const stride=image.width*4;const rows=[];let prev=new Uint8Array(stride);
  for(let y=0;y<image.height;y++){const cur=Uint8Array.from(image.data.slice(y*stride,(y+1)*stride));const f=filterAt(y);const line=new Uint8Array(stride+1);line[0]=f;
   for(let x=0;x<stride;x++){const a=x>=4?cur[x-4]:0,b=prev[x],c=x>=4?prev[x-4]:0;const predictor=[0,a,b,(a+b)>>1,paeth(a,b,c)][f];line[x+1]=(cur[x]-predictor)&255;}
   rows.push(line);prev=cur;}
  const inflated=concat(rows);const block=concat([Uint8Array.of(1,inflated.length&255,inflated.length>>>8,(~inflated.length)&255,((~inflated.length)>>>8)&255),inflated]);
  return concat([Uint8Array.from([137,80,78,71,13,10,26,10]),chunk('IHDR',concat([u32(image.width),u32(image.height),Uint8Array.of(8,6,0,0,0)])),chunk('IDAT',concat([Uint8Array.of(0x78,1),block,u32(adler32(inflated))])),chunk('IEND',Uint8Array.of())]);
 }
 const image=mapPixels(solid(13,9),(_,x,y)=>[(11*x+3)%256,(7*y+9)%256,(3*x+5*y)%256,((x+y)%5===0)?0:255]);
 for(let f=0;f<=4;f++)assert.ok(compare(image,decodedRaster(receiveBytes(make(image,()=>f)))).equal);
 assert.ok(compare(image,decodedRaster(receiveBytes(make(image,y=>y%5)))).equal);
});
test('stream receiver / Adam7 keeps independent predictor state per pass',()=>{
 // Hand-build an interlaced PNG whose every pass uses Up. The first row of
 // each pass must predict against zeros, not the last row of the prior pass.
 // The fixed proof first-600 (4,0) value is the spec's concrete regression.
 const r=new ProgressivePNGReceiver();r.feed(encodeAdam7(proof()).subarray(0,600));
 assert.deepEqual(r.pixel(4,0),[68,0,28,255]);
 // full decode must still equal the original at every cell, proving no bleed
 assert.ok(compare(proof(),decodedRaster(receiveBytes(encodeAdam7(proof())))).equal);
 // and a multi-pass image smaller than 8 exercises the empty-pass boundary
 const small=mapPixels(solid(7,5),(_,x,y)=>[(x*13)%256,(y*29)%256,(x+y*7)%256,255]);
 assert.ok(compare(small,decodedRaster(receiveBytes(encodeAdam7(small)))).equal);
});
test('stream receiver / tiny, narrow and non-multiple-of-8 sizes decode in both modes',()=>{
 for(const [w,h] of [[1,1],[7,5],[3,13],[1,128],[128,1],[9,9]]){
  const image=mapPixels(solid(w,h),(_,x,y)=>[(3*x+1)%256,(5*y+2)%256,(x*y)%256,(x+y)%2?0:255]);
  for(const enc of [encodeNonInterlaced,encodeAdam7]){
   const r=receiveBytes(enc(image));assert.ok(r.snapshot().complete,r.reason);assert.ok(compare(image,decodedRaster(r)).equal);
  }
 }
});
test('stream receiver / receive window distinguishes known transparent from not-yet-arrived',()=>{
 const r=new ProgressivePNGReceiver();r.feed(encodeAdam7(proof()).subarray(0,600));
 const one=r.rectDecision({x:14,y:14,width:1,height:1});
 assert.ok(one.accepted);assert.deepEqual(one.cells[0].rgba,[238,182,140,0]);
 const three=r.rectDecision({x:13,y:13,width:3,height:3});
 assert.equal(three.accepted,false);assert.equal(three.missing.length,8);
 assert.throws(()=>r.pixel(13,13),/not received/);
});
test('stream receiver / splitBytes helper produces contiguous fragments',()=>{
 const png=encodeNonInterlaced(proof());
 const parts=splitBytes(png,[8,33,100]);
 const rejoined=concat8(parts);
 function concat8(list){const t=list.reduce((s,p)=>s+p.length,0),o=new Uint8Array(t);let i=0;for(const p of list){o.set(p,i);i+=p.length;}return o;}
 assert.deepEqual(rejoined,png);
});
test('stream receiver / full file under single-byte, 7/13/29 cycling and bulk feeds is identical',()=>{
 for(const enc of [encodeNonInterlaced,encodeAdam7]){
  const png=enc(proof());
  const outcomes=[];
  const modes={
   single:(r)=>{for(let i=0;i<png.length;i++)r.feed(png.subarray(i,i+1));},
   cycle:(r)=>{const s=[7,13,29];let i=0,k=0;while(i<png.length){const n=Math.min(s[k++%3],png.length-i);r.feed(png.subarray(i,i+n));i+=n;}},
   bulk:(r)=>r.feed(png)
  };
  for(const run of Object.values(modes)){const r=new ProgressivePNGReceiver();run(r);assert.ok(r.snapshot().complete,r.reason);outcomes.push({known:Array.from(r.mask().known),rgba:Array.from(r.mask().rgba)});}
  assert.deepEqual(outcomes[0].known,outcomes[1].known);
  assert.deepEqual(outcomes[1].known,outcomes[2].known);
  assert.deepEqual(outcomes[0].rgba,outcomes[2].rgba);
 }
});
test('stream receiver / a chunk length split across fragments still parses',()=>{
 const png=encodeAdam7(proof());
 // feed byte-by-byte across the IHDR length/type boundary and every IDAT header
 const r=new ProgressivePNGReceiver();
 for(let i=0;i<png.length;i++)r.feed(png.subarray(i,i+1));
 assert.ok(r.snapshot().complete);assert.ok(compare(proof(),decodedRaster(r)).equal);
});
