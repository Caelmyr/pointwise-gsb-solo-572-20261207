import test from 'node:test';
import assert from 'node:assert/strict';
import {raster} from '../src/pixels/raster.mjs';
import {
 prepareSource,normalizeCandidates,nearestSlot,rgbLex,runOrder,evaluatePalette,
 renderIndexed,rgbDistance,currentError
} from '../src/indexed/quantize.mjs';

// The fixed 7x2 proof original from the order. Gray value = equal RGB,
// alpha 255; T is [0,0,0,0].
const ROWS=[[0,100,0,0,0,255,null],[0,0,100,0,0,255,null]];
function proofRaster(){
 const w=7,h=2,data=new Array(w*h*4).fill(0);
 for(let y=0;y<2;y++)for(let x=0;x<7;x++){
  const v=ROWS[y][x],i=(y*w+x)*4;
  if(v===null)data[i+3]=0;else{data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;}
 }
 return raster(w,h,data);
}
const CANDS=[[0,0,0],[100,100,100],[255,255,255]];
const WINDOW={x:1,y:0,width:1,height:1};

test('quantize / proof original keeps alpha only 0 or 255 and survives prepare',()=>{
 const prepped=prepareSource(proofRaster());
 assert.equal(prepped.width,7);assert.equal(prepped.height,2);
 assert.deepEqual(prepped.data,proofRaster().data);
});
test('quantize / translucent alpha is refused this round',()=>{
 const img=raster(1,1,[10,10,10,128]);
 assert.throws(()=>prepareSource(img),/alpha 0 or 255/);
});
test('quantize / candidates must be 1..16 distinct opaque RGB',()=>{
 assert.throws(()=>normalizeCandidates([]),/1\.\.16/);
 assert.throws(()=>normalizeCandidates(Array.from({length:17},(_,i)=>[i,0,0])),/1\.\.16/);
 assert.throws(()=>normalizeCandidates([[1,2,3],[1,2,3]]),/distinct/);
 assert.deepEqual(normalizeCandidates([[255,0,0],[0,0,0]]),[[0,0,0],[255,0,0]]);
});
test('quantize / nearest slot uses squared RGB distance and lexicographic ties',()=>{
 const palette=[[0,0,0],[0,0,0],[100,100,100]]; // slot 0 transparent placeholder
 assert.equal(nearestSlot([0,0,0],palette),1);
 assert.equal(nearestSlot([100,100,100],palette),2);
 assert.equal(nearestSlot([255,255,255],palette),2); // closer to 100 than 0
 const tie=[[0,0,0],[10,10,10],[20,20,20]];
 // 15 is equidistant (25 each) -> lexicographically smaller slot 1
 assert.equal(nearestSlot([15,15,15],tie),1);
});
test('quantize / 7x2 order: both non-dominated palettes carry the exact required errors',()=>{
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:WINDOW,globalBudget:5000,windowBudget:10000});
 const found=order.feasible.map(f=>({key:f.opaque.map(c=>c[0]).join('/'),g:f.globalMse,w:f.regionMse}))
  .sort((a,b)=>a.key.localeCompare(b.key));
 assert.deepEqual(found,[
  {key:'0/100',g:24025/6,w:0},
  {key:'0/255',g:5000/3,w:10000}
 ]);
 assert.equal(order.pareto.length,2);
});
test('quantize / system adopts one real palette itself, not a menu choice',()=>{
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:WINDOW,globalBudget:5000,windowBudget:10000});
 assert.ok(order.adopted);
 assert.ok(order.feasible.some(f=>f===order.adopted));
 // deterministic lexicographic tie rule between Pareto members favors neither metric
 assert.deepEqual(order.adopted.opaque,[[0,0,0],[100,100,100]]);
});
test('quantize / adopted slots are all actually used by opaque pixels',()=>{
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:WINDOW,globalBudget:5000,windowBudget:10000});
 for(const slot of order.adopted.used){
  assert.ok(Array.from(order.adopted.indices).some(v=>v===slot));
 }
 // transparent source pixels map to 0, opaque never to 0
 const src=proofRaster();
 for(let p=0;p<14;p++){
  if(src.data[p*4+3]===0)assert.equal(order.adopted.indices[p],0);
  else assert.notEqual(order.adopted.indices[p],0);
 }
});
test('quantize / opaque black is never recorded as transparent to save alpha',()=>{
 const img=raster(2,1,[0,0,0,255, 0,0,0,0]);
 const order=runOrder(img,{candidates:[[0,0,0]],K:2,globalBudget:0,windowBudget:0,window:{x:0,y:0,width:1,height:1}});
 assert.equal(order.adopted.indices[0],1);
 assert.equal(order.adopted.indices[1],0);
});
test('quantize / tightening window line to 1 admits only 0/100',()=>{
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:WINDOW,globalBudget:5000,windowBudget:1});
 assert.equal(order.feasible.length,1);
 assert.deepEqual(order.feasible[0].opaque,[[0,0,0],[100,100,100]]);
});
test('quantize / tightening global line to 2000 leaves no solution and returns null',()=>{
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:WINDOW,globalBudget:2000,windowBudget:1});
 assert.equal(order,null);
});
test('quantize / empty evaluation window (no opaque original) is not evaluable, never error 0',()=>{
 // window over the transparent T cell
 const r=evaluatePalette(proofRaster(),[0,1],CANDS,{x:6,y:0,width:1,height:1});
 assert.equal(r.region.evaluable,false);
 assert.equal(r.region.mse,null);
 // and no palette can be adopted against a budget line that cannot be scored
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:{x:6,y:0,width:1,height:1},globalBudget:5000,windowBudget:10000});
 assert.equal(order,null);
});
test('quantize / K counts the transparent slot and caps opaque colors',()=>{
 assert.throws(()=>runOrder(proofRaster(),{candidates:CANDS,K:1}),/K must be/);
 assert.throws(()=>runOrder(proofRaster(),{candidates:CANDS,K:6}),/K must be/);
 // K=2 leaves one opaque slot; only the single-color subsets are enumerated
 const order=runOrder(proofRaster(),{candidates:CANDS,K:2,window:WINDOW,globalBudget:100000,windowBudget:100000});
 assert.equal(order.adopted.opaque.length,1);
 assert.ok(order.feasible.every(f=>f.opaque.length===1));
});
test('quantize / finite enumeration stays within C(16,4) scale',()=>{
 const cands=Array.from({length:16},(_,i)=>[i*16,0,0]);
 const img=raster(2,2,[1,1,1,255, 2,2,2,255, 3,3,3,255, 4,4,4,255]);
 const order=runOrder(img,{candidates:cands,K:5,globalBudget:100000,windowBudget:100000,window:{x:0,y:0,width:1,height:1}});
 // sum of C(16,1..4) = 16+120+560+1820 = 2516
 assert.equal(order.candidatesChecked,2516);
 assert.ok(order.adopted);
});
test('quantize / rendered RGBA matches index plane and palette',()=>{
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:WINDOW,globalBudget:5000,windowBudget:10000});
 const rgba=renderIndexed(7,2,order.adopted.indices,[[0,0,0],...order.adopted.opaque]);
 const src=proofRaster();
 // transparent cell stays transparent
 assert.deepEqual(rgba.data.slice(6*4,6*4+4),[0,0,0,0]);
 // every opaque rendered pixel is one of the adopted colors
 for(let p=0;p<14;p++)if(src.data[p*4+3])assert.ok(order.adopted.opaque.some(c=>c[0]===rgba.data[p*4]));
});
test('quantize / current error after a color change differs from frozen quantization error',()=>{
 const order=runOrder(proofRaster(),{candidates:CANDS,K:3,window:WINDOW,globalBudget:5000,windowBudget:10000});
 const pal=[[0,0,0],...order.adopted.opaque];
 const frozen=currentError(proofRaster(),order.adopted.indices,pal).mse;
 // move the black slot to white: every black pixel's error strictly grows
 const editedPal=pal.map((c,s)=>s===1?[255,255,255]:c);
 const current=currentError(proofRaster(),order.adopted.indices,editedPal).mse;
 assert.notEqual(frozen,current);
 assert.ok(current>frozen);
});
test('quantize / longest side 128 shrink is nearest neighbor and keeps alpha binary',()=>{
 const big=raster(200,100,Array.from({length:200*100},(_,p)=>[p%256,1,2,p%2?255:0]).flat());
 const out=prepareSource(big,128);
 assert.equal(out.width,128);assert.equal(out.height,64);
 for(let i=3;i<out.data.length;i+=4)assert.ok(out.data[i]===0||out.data[i]===255);
});
