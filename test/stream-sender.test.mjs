import test from 'node:test';import assert from 'node:assert/strict';
import {fixedProofImage,proofFormulaImage,encodings,planFirstBatch,sendOriginal,firstBatchResult,MAX_EDGE} from '../src/stream/sender.mjs';
import {receiveBytes,decodedRaster} from '../src/stream/receiver.mjs';
import {texture,solid,compare,mapPixels} from '../src/pixels/service.mjs';

const rect={x:8,y:8,width:8,height:8};
test('sender / fixed proof pixels follow the formula with one alpha-zero original',()=>{
 const p=fixedProofImage();
 assert.deepEqual(p.data.slice(0,4),[0,0,0,255]);
 assert.deepEqual(p.data.slice((14*16+14)*4,(14*16+14)*4+4),[238,182,140,0]);
 assert.equal(p.data.filter((_,i)=>i%4===3&&p.data[i]===0).length,1);
 // formula-only image has no forced transparency
 assert.equal(proofFormulaImage(16).data[(14*16+14)*4+3],255);
});
test('sender / send original never exceeds 128 on the longest edge',()=>{
 assert.equal(Math.max(sendOriginal(texture('Weave',128)).width,sendOriginal(texture('Weave',128)).height),128);
 const tall=mapPixels(solid(40,200),()=>[1,2,3,255]);const o=sendOriginal(tall);
 assert.ok(Math.max(o.width,o.height)<=MAX_EDGE);
 assert.equal(o.height,MAX_EDGE);
 const wide=mapPixels(solid(200,60),()=>[1,2,3,255]);const w=sendOriginal(wide);
 assert.equal(w.width,MAX_EDGE);assert.ok(w.height<=MAX_EDGE);
 // images already within the budget pass through untouched
 assert.deepEqual(sendOriginal(mapPixels(solid(40,100),()=>[1,2,3,255])).data.length,40*100*4);
});
test('sender / both full encodings are ordinary complete PNGs of identical RGBA',()=>{
 const png=encodings(fixedProofImage());
 const a=decodedRaster(receiveBytes(png.nonInterlaced)),b=decodedRaster(receiveBytes(png.adam7));
 assert.ok(compare(png.original,a).equal&&compare(png.original,b).equal);
});
test('sender / fixed work order: 600 bytes gives flat 96/0 and Adam7 64/16',()=>{
 const png=encodings(fixedProofImage());
 const f=firstBatchResult(png.nonInterlaced,600,rect),a=firstBatchResult(png.adam7,600,rect);
 assert.equal(f.totalKnown,96);assert.equal(f.rectKnown,0);
 assert.equal(a.totalKnown,64);assert.equal(a.rectKnown,16);
 assert.equal(f.bytes.length,600);assert.equal(a.bytes.length,600);
});
test('sender / tool adopts a feasible non-dominated scheme and discloses the sacrifice',()=>{
 const png=encodings(fixedProofImage());
 const report=planFirstBatch(png,{budget:600,minTotalPixels:64,rect,minRectPixels:0});
 assert.deepEqual([...report.feasible].sort(),['adam7','nonInterlaced']);
 assert.equal(report.adopted,'nonInterlaced');
 assert.equal(report.tradeoff.sacrificed,'adam7');
 assert.equal(report.tradeoff.adoptedTotal,96);assert.equal(report.tradeoff.otherRect,16);
 assert.equal(report.firstBytes.length,600);
 // adopted first bytes are a true prefix; no future bytes borrowed
 const full=png.nonInterlaced;assert.ok(report.firstBytes.every((v,i)=>full[i]===v));
 assert.equal(report.mask.known.reduce((s,v)=>s+v,0),96);
});
test('sender / rectangle hard line of 1 selects Adam7 alone',()=>{
 const png=encodings(fixedProofImage());
 const report=planFirstBatch(png,{budget:600,minTotalPixels:64,rect,minRectPixels:1});
 assert.deepEqual(report.feasible,['adam7']);
 assert.equal(report.adopted,'adam7');
});
test('sender / raising total hard line to 80 with rect line leaves no adoptable scheme',()=>{
 const png=encodings(fixedProofImage());
 const report=planFirstBatch(png,{budget:600,minTotalPixels:80,rect,minRectPixels:1});
 assert.deepEqual(report.feasible,[]);
 assert.equal(report.adopted,null);
 assert.equal(report.reason,'no-feasible-encoding');
 assert.equal(report.firstBytes,undefined);
});
test('sender / budgets recompute from real bytes for other images and rectangles',()=>{
 const png=encodings(texture('Window',32));
 const report=planFirstBatch(png,{budget:400,minTotalPixels:10,rect:{x:0,y:0,width:4,height:4},minRectPixels:0});
 assert.ok(['nonInterlaced','adam7'].includes(report.adopted));
 for(const c of report.candidates)assert.ok(c.totalKnown>=0);
});
test('sender / a truncated budget mid-CRC publishes nothing from the open chunk',()=>{
 const png=encodings(fixedProofImage());
 const cut=8+25+40; // inside first IDAT frame, before its CRC can pass
 const r=firstBatchResult(png.nonInterlaced,cut,rect);
 assert.equal(r.snapshot.knownCount,0);
 assert.ok(r.snapshot.crcBoundary<=33);
});
test('sender / work-order rectangle outside the original is rejected',()=>{
 const png=encodings(fixedProofImage());
 assert.throws(()=>planFirstBatch(png,{budget:600,minTotalPixels:0,rect:{x:10,y:10,width:8,height:8},minRectPixels:0}));
});
