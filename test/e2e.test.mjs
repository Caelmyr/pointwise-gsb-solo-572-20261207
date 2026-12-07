import test from 'node:test';
import assert from 'node:assert/strict';
import {raster} from '../src/pixels/raster.mjs';
import {encodePNG,decodePNG} from '../src/archive/png.mjs';
import {importPNG,exportIndexedSource,importIndexed} from '../src/archive/service.mjs';
import {adoptOrder} from '../src/indexed/order.mjs';
import {decodeIndexedPNGSync} from '../src/indexed/indexpng.mjs';
import {empty,register,adopt,verifyReplay} from '../src/canvas/service.mjs';

test('e2e / real RGBA8 PNG import -> indexed order -> type-3 export -> byte readback',async()=>{
 // 1) a genuine RGBA8 PNG standing in for an uploaded texture
 const rgba=raster(4,2,[
  0,0,0,255, 100,100,100,255, 0,0,0,255, 100,100,100,255,
  0,0,0,255, 0,0,0,255, 255,255,255,255, 0,0,0,0
 ]);
 const bytes=encodePNG(rgba);
 const uploaded=await importPNG(bytes,'Upload');
 assert.equal(uploaded.kind,'rgba');
 // 2) build an indexed job from the imported real pixels
 const result=adoptOrder({
  image:uploaded.image,
  candidates:[[0,0,0],[100,100,100],[255,255,255]],
  K:3,window:{x:1,y:0,width:1,height:1},
  globalBudget:6000,windowBudget:10000
 });
 assert.equal(result.noSolution,false);
 const indexed=result.adopted;
 assert.equal(indexed.kind,'indexed');
 // 3) register, place on canvas, export a real indexed PNG
 let state=register(empty(10,10),indexed);
 state=adopt(state,{source:indexed.id,window:{x:0,y:0,width:4,height:2},turn:0,x:0,y:0,left:0,top:0});
 const png=exportIndexedSource(state,indexed.id);
 // 4) independent readback from actual bytes recovers indices, slots, RGBA
 const dec=decodeIndexedPNGSync(png);
 assert.equal(dec.depth,2);
 assert.ok(dec.paletteRGB.length<=4); // K=3 incl. transparent
 assert.deepEqual(dec.indices,indexed.indices);
 // transparent source pixel stays index 0; opaque never 0
 assert.equal(dec.indices[7],0);
 for(let p=0;p<8;p++)if(rgba.data[p*4+3]===255)assert.notEqual(dec.indices[p],0);
 assert.deepEqual(verifyReplay(state),state);
});
test('e2e / imported indexed PNG can be re-registered and patched',async()=>{
 const rgba=raster(2,1,[5,5,5,255,9,9,9,255]);
 const order=adoptOrder({image:rgba,candidates:[[5,5,5],[9,9,9]],K:3,globalBudget:1,windowBudget:1,window:{x:0,y:0,width:1,height:1}});
 let state=register(empty(6,6),order.adopted);
 state=adopt(state,{source:order.adopted.id,window:{x:0,y:0,width:2,height:1},turn:0,x:0,y:0,left:0,top:0});
 const png=exportIndexedSource(state,order.adopted.id);
 const reImported=importIndexed(png,'RoundTrip');
 assert.deepEqual(Array.from(reImported.indices),Array.from(order.adopted.indices));
 let next=register(empty(6,6),reImported);
 next=adopt(next,{source:'RoundTrip',window:{x:0,y:0,width:2,height:1},turn:2,x:2,y:2,left:0,top:0});
 assert.deepEqual(verifyReplay(next),next);
});
test('e2e / no-solution order keeps the original and produces no indexed source',()=>{
 const rgba=raster(2,1,[200,200,200,255,201,201,201,255]);
 const result=adoptOrder({image:rgba,candidates:[[0,0,0]],K:2,globalBudget:0,windowBudget:0,window:{x:0,y:0,width:1,height:1}});
 assert.equal(result.noSolution,true);
 assert.equal(result.adopted,null);
});
