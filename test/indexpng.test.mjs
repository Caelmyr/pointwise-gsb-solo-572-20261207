import test from 'node:test';
import assert from 'node:assert/strict';
import {
 bitDepthFor,rowBytes,packRow,unpackRow,filterScanlines,unfilterScanlines,
 encodeIndexedPNG,decodeIndexedPNGSync,decodeIndexedPNG
} from '../src/indexed/indexpng.mjs';
import {pngChunks,encodePNG} from '../src/archive/png.mjs';
import {chunk,u32,deflateStored,crc32,read32} from '../src/archive/zlib.mjs';

const IDX=Uint8Array.from([1,2,1,1,1,2,0, 1,1,2,1,1,2,0]);
const PAL=[[0,0,0],[0,0,0],[100,100,100]];
const ALPHA=[0,255,255];
const SIGNATURE=[137,80,78,71,13,10,26,10];
function concat(...arrays){const size=arrays.reduce((s,a)=>s+a.length,0),out=new Uint8Array(size);let at=0;for(const a of arrays){out.set(a,at);at+=a.length;}return out;}

// Hand-assemble a color-type-3 PNG so tests can force non-minimal bit depth
// or an out-of-range index without bypassing the production encoder's checks.
function handPNG({width,height,depth,paletteRGB,alpha,indices,filters=0}){
 const bytes=rowBytes(width,depth);
 const rows=Array.from({length:height},(_,y)=>packRow(indices,y*width,width,depth));
 const scan=filterScanlines(rows,depth,filters);
 const plte=new Uint8Array(paletteRGB.length*3);
 paletteRGB.forEach((rgb,s)=>plte.set(rgb,s*3));
 const ihdr=Uint8Array.from([...u32(width),...u32(height),depth,3,0,0,0]);
 return concat(Uint8Array.from(SIGNATURE),
  chunk('IHDR',ihdr),chunk('PLTE',plte),chunk('tRNS',Uint8Array.from(alpha)),
  chunk('IDAT',deflateStored(scan)),chunk('IEND',[]));
}

test('indexpng / minimum legal bit depth for slot counts',()=>{
 assert.equal(bitDepthFor(2),1);
 assert.equal(bitDepthFor(3),2);
 assert.equal(bitDepthFor(4),2);
 assert.equal(bitDepthFor(5),4);
 assert.equal(bitDepthFor(16),4);
 assert.equal(bitDepthFor(17),8);
});
test('indexpng / fixed 7x2 indices pack to the exact required bytes',()=>{
 assert.deepEqual(Array.from(packRow(IDX,0,7,2)),[101,96]);
 assert.deepEqual(Array.from(packRow(IDX,7,7,2)),[89,96]);
 assert.deepEqual(Array.from(unpackRow(new Uint8Array([101,96]),7,2)),Array.from(IDX.slice(0,7)));
 assert.equal(rowBytes(7,2),2);
});
test('indexpng / Up filter on packed row bytes yields [244,0] for row two',()=>{
 const r0=packRow(IDX,0,7,2),r1=packRow(IDX,7,7,2);
 const scan=filterScanlines([r0,r1],2,[0,2]);
 assert.deepEqual([scan[4],scan[5]],[244,0]);
 const back=unfilterScanlines(scan,2,2);
 assert.deepEqual(Array.from(back[1]),[89,96]);
});
test('indexpng / per-index Up is a different, forbidden byte stream',()=>{
 const wrong=new Uint8Array(7);
 for(let x=0;x<7;x++)wrong[x]=(IDX[7+x]-IDX[x])&255;
 assert.notDeepEqual(Array.from(wrong),[244,0]);
});
test('indexpng / all five filter types round trip on packed bytes',()=>{
 const r0=packRow(IDX,0,7,2),r1=packRow(IDX,7,7,2);
 for(const f of [0,1,2,3,4]){
  const scan=filterScanlines([r0,r1],2,f);
  const back=unfilterScanlines(scan,2,2);
  assert.deepEqual(Array.from(back[0]),Array.from(r0));
  assert.deepEqual(Array.from(back[1]),Array.from(r1));
 }
});
test('indexpng / real color type 3 export with exact chunks and bit depth',()=>{
 const png=encodeIndexedPNG({width:7,height:2,indices:IDX,paletteRGB:PAL,alpha:ALPHA,filters:[0,2]});
 const chunks=pngChunks(png);
 assert.deepEqual(chunks.map(c=>c.type),['IHDR','PLTE','tRNS','IDAT','IEND']);
 const ihdr=chunks[0].data;
 assert.equal(ihdr[8],2);
 assert.equal(ihdr[9],3);
 assert.deepEqual(Array.from(chunks[1].data),[0,0,0, 0,0,0, 100,100,100]);
 assert.deepEqual(Array.from(chunks[2].data),[0,255,255]);
});
test('indexpng / proof PNG reads back indices, slots, filters and RGBA',async()=>{
 const png=encodeIndexedPNG({width:7,height:2,indices:IDX,paletteRGB:PAL,alpha:ALPHA,filters:[0,2]});
 for(const dec of [decodeIndexedPNGSync(png),await decodeIndexedPNG(png)]){
  assert.deepEqual(Array.from(dec.indices),Array.from(IDX));
  assert.equal(dec.depth,2);
  assert.deepEqual(dec.scanlineFilters,[0,2]);
  assert.deepEqual(dec.packedRows.map(r=>Array.from(r)),[[101,96],[89,96]]);
  assert.deepEqual(dec.paletteRGB,PAL);
  assert.deepEqual(dec.alpha,[0,255,255]);
  assert.deepEqual(dec.image.data.slice(7*4,7*4+4),[0,0,0,255]);
  assert.deepEqual(dec.image.data.slice(6*4,6*4+4),[0,0,0,0]);
 }
});
test('indexpng / other filters produce non-example but valid images',()=>{
 for(const f of [0,1,3,4]){
  const png=encodeIndexedPNG({width:7,height:2,indices:IDX,paletteRGB:PAL,alpha:ALPHA,filters:f});
  const dec=decodeIndexedPNGSync(png);
  assert.deepEqual(Array.from(dec.indices),Array.from(IDX));
  assert.ok(dec.scanlineFilters.every(t=>t===f));
 }
});
test('indexpng / legal bit-depth-8 incoming file with 3 entries is readable',()=>{
 const indices=Uint8Array.from([0,1,2,2,1]);
 const png=handPNG({width:5,height:1,depth:8,paletteRGB:PAL,alpha:ALPHA,indices});
 const dec=decodeIndexedPNGSync(png);
 assert.equal(dec.depth,8);
 assert.deepEqual(Array.from(dec.indices),Array.from(indices));
});
test('indexpng / index equal to PLTE count is rejected',()=>{
 // two entries but a row encoding index 3 at depth 2
 const png=handPNG({width:1,height:1,depth:2,paletteRGB:[[0,0,0],[9,9,9]],alpha:[0,255],indices:Uint8Array.from([3])});
 assert.throws(()=>decodeIndexedPNGSync(png),/PLTE entry count/);
});
test('indexpng / bit depth too small for the palette is rejected',()=>{
 const png=handPNG({width:1,height:1,depth:1,paletteRGB:PAL,alpha:ALPHA,indices:Uint8Array.from([0])});
 assert.throws(()=>decodeIndexedPNGSync(png),/Bit depth cannot address/);
});
test('indexpng / translucent tRNS and non-zero transparent slots are refused',()=>{
 assert.throws(()=>encodeIndexedPNG({width:1,height:1,indices:[0],paletteRGB:[[0,0,0],[1,1,1]],alpha:[0,128],filters:0}),/alpha 0\/255/);
 assert.throws(()=>encodeIndexedPNG({width:1,height:1,indices:[0],paletteRGB:[[0,0,0],[1,1,1]],alpha:[255,255],filters:0}),/Slot 0 must be/);
 assert.throws(()=>encodeIndexedPNG({width:1,height:1,indices:[1],paletteRGB:[[0,0,0],[1,1,1],[2,2,2]],alpha:[0,255,0],filters:0}),/Other transparent/);
});
test('indexpng / CRC, truncation and decompressed length are genuinely checked',()=>{
 const png=encodeIndexedPNG({width:2,height:1,indices:[0,1],paletteRGB:[[0,0,0],[7,7,7]],alpha:[0,255],filters:0});
 const corrupt=Uint8Array.from(png);corrupt[45]^=1;
 assert.throws(()=>decodeIndexedPNGSync(corrupt),/checksum/);
 assert.throws(()=>decodeIndexedPNGSync(png.slice(0,-3)),/Truncated|IEND|structure/);
 // tamper the IHDR height (byte 23) so the decompressed length no longer
 // matches, without crossing the 512 dimension cap
 const resized=Uint8Array.from(png);resized[23]=3; // height 1 -> 3
 recomputeCrc(resized,8);
 assert.throws(()=>decodeIndexedPNGSync(resized),/Decompressed length/);
});
function recomputeCrc(bytes,chunkStart){
 const length=read32(bytes,chunkStart);
 const typeAt=chunkStart+4;
 const body=bytes.slice(typeAt,typeAt+4+length); // type + data
 const crc=crc32(body);
 const at=typeAt+4+length;
 bytes[at]=(crc>>>24)&255;bytes[at+1]=(crc>>>16)&255;
 bytes[at+2]=(crc>>>8)&255;bytes[at+3]=crc&255;
}
test('indexpng / bit depth 1 and 4 slot boundaries round trip',()=>{
 const d1=encodeIndexedPNG({width:8,height:1,indices:Uint8Array.from([0,1,0,1,0,1,0,1]),paletteRGB:[[0,0,0],[9,9,9]],alpha:[0,255],filters:0});
 const r1=decodeIndexedPNGSync(d1);
 assert.equal(r1.depth,1);
 assert.deepEqual(Array.from(r1.indices),[0,1,0,1,0,1,0,1]);
 const pal=[[0,0,0],[1,1,1],[2,2,2],[3,3,3],[4,4,4]];
 const d4=encodeIndexedPNG({width:3,height:1,indices:Uint8Array.from([4,0,1]),paletteRGB:pal,alpha:[0,255,255,255,255],filters:4});
 const r4=decodeIndexedPNGSync(d4);
 assert.equal(r4.depth,4);
 assert.deepEqual(Array.from(r4.indices),[4,0,1]);
 assert.equal(r4.rowBytes,2); // padded row, no phantom fourth pixel
 assert.equal(r4.indices.length,3);
});
test('indexpng / interlacing and bytes after IEND are rejected',()=>{
 const good=encodeIndexedPNG({width:2,height:1,indices:Uint8Array.from([0,1]),paletteRGB:[[0,0,0],[7,7,7]],alpha:[0,255],filters:0});
 assert.throws(()=>decodeIndexedPNGSync(Uint8Array.from([...good,0,0])),/IEND|structure/);
 const bad=Uint8Array.from(good);
 bad[28]=1; // IHDR interlace method byte, with the chunk CRC recomputed
 recomputeCrc(bad,8);
 assert.throws(()=>decodeIndexedPNGSync(bad),/Interlacing/);
});
test('indexpng / row padding bits never create extra pixels',()=>{
 const indices=Uint8Array.from([1,2,1,2,0]);
 const png=encodeIndexedPNG({width:5,height:1,indices,paletteRGB:PAL,alpha:ALPHA,filters:0});
 const dec=decodeIndexedPNGSync(png);
 assert.equal(dec.indices.length,5);
 assert.deepEqual(Array.from(dec.indices),[1,2,1,2,0]);
});
test('indexpng / an RGBA color-type-6 PNG is rejected by the indexed reader',()=>{
 const rgba=encodePNG({width:1,height:1,data:[1,2,3,255]});
 assert.throws(()=>decodeIndexedPNGSync(rgba),/color type 3/);
});
test('indexpng / omitted tRNS tail entries default to alpha 255',()=>{
 // hand-build with a length-1 tRNS (only slot 0 declared transparent)
 const width=2,depth=1,indices=Uint8Array.from([0,1]);
 const rows=[packRow(indices,0,width,depth)];
 const scan=filterScanlines(rows,depth,0);
 const plte=Uint8Array.from([0,0,0, 9,9,9]);
 const ihdr=Uint8Array.from([...u32(width),...u32(1),depth,3,0,0,0]);
 const png=concat(Uint8Array.from(SIGNATURE),chunk('IHDR',ihdr),chunk('PLTE',plte),
  chunk('tRNS',Uint8Array.from([0])),chunk('IDAT',deflateStored(scan)),chunk('IEND',[]));
 const dec=decodeIndexedPNGSync(png);
 assert.deepEqual(dec.alpha,[0,255]);
 assert.deepEqual(dec.image.data.slice(4,8),[9,9,9,255]);
});
