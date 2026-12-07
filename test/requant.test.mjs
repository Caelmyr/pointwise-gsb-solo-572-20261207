import test from 'node:test';
import assert from 'node:assert/strict';
import {raster} from '../src/pixels/raster.mjs';
import {runOrder,renderIndexed} from '../src/indexed/quantize.mjs';

test('quantize / re-quantizing must start from the untouched original, not a prior quantized image',()=>{
 // original carries a mid-gray tone that the first coarse palette loses
 const original=raster(3,1,[0,0,0,255, 150,150,150,255, 255,255,255,255]);
 const first=runOrder(original,{
  candidates:[[0,0,0],[255,255,255]],K:3,
  window:{x:0,y:0,width:1,height:1},globalBudget:100000,windowBudget:100000
 });
 assert.ok(first.adopted);
 // the quantized render is a real artifact but is NOT a valid fresh original:
 // feeding it again would erase the 150 tone permanently. The service always
 // requires the original raster (here asserted by distinct pixel content).
 const quantizedRGBA=renderIndexed(3,1,first.adopted.indices,[[0,0,0],...first.adopted.opaque]);
 assert.notDeepEqual(quantizedRGBA.data,original.data); // the 150 tone is gone
 // a correct second order with a 150 candidate, run on the ORIGINAL, recovers it
 const second=runOrder(original,{
  candidates:[[0,0,0],[150,150,150],[255,255,255]],K:4,
  window:{x:0,y:0,width:1,height:1},globalBudget:100000,windowBudget:100000
 });
 const slotOfMid=second.adopted.indices[1];
 assert.deepEqual(second.adopted.opaque[slotOfMid-1],[150,150,150]);
 // whereas running on the degraded render cannot reconstruct 150 exactly
 const degraded=runOrder(quantizedRGBA,{
  candidates:[[0,0,0],[150,150,150],[255,255,255]],K:4,
  window:{x:0,y:0,width:1,height:1},globalBudget:100000,windowBudget:100000
 });
 const midSlot=degraded.adopted.indices[1];
 assert.notDeepEqual(degraded.adopted.opaque[midSlot-1],[150,150,150]);
});
