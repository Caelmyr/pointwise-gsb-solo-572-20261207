import test from 'node:test';
import assert from 'node:assert/strict';
import {raster,fingerprint} from '../src/pixels/raster.mjs';
import {createIndexedSource} from '../src/indexed/service.mjs';
import {empty,register,adopt,prepareSlotEdit,applySlotEdit,undo,verifyReplay} from '../src/canvas/service.mjs';
import {pack,reopen,stringify,parse,exportImage} from '../src/archive/service.mjs';
import {decodePNG} from '../src/archive/png.mjs';

function ixSource(){
 return createIndexedSource({
  id:'IX',jobId:'job-1',paletteId:'pal-A',width:4,height:1,
  indices:Uint8Array.from([1,2,1,2]),
  paletteRGB:[[0,0,0],[0,0,0],[100,100,100]],
  originalRGBA:raster(4,1,[0,0,0,255,100,100,100,255,0,0,0,255,100,100,100,255]),
  quantReport:{adopted:{globalMse:0,regionMse:null,regionEvaluable:true}}
 });
}
function built(){
 let s=register(empty(20,20),ixSource());
 s=adopt(s,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:1,y:1,left:0,top:0});
 s=adopt(s,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:1,x:8,y:1,left:0,top:0});
 return s;
}
test('mobile / a fresh page rebuilds the quilt from bytes, not an RGBA cache',()=>{
 // serialize exactly like the desktop save, then reopen with no shared objects
 const text=stringify(built());
 const {state}=parse(text);
 assert.equal(state.history.length,2);
 assert.equal(state.sources.IX.kind,'indexed');
 // index plane and base palette are reconstructed from the real binding
 assert.deepEqual(Array.from(state.sources.IX.indices),[1,2,1,2]);
 assert.deepEqual(state.sources.IX.basePaletteRGB[2],[100,100,100]);
 assert.deepEqual(verifyReplay(state),state);
});
test('mobile / continuing with a slot edit then a patch then undo stays consistent',()=>{
 let {state}=parse(stringify(built()));
 const before=JSON.stringify(state.image.data);
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 // both rotated copies follow the slot
 assert.deepEqual(state.image.data.slice((1*20+2)*4,(1*20+2)*4+4),[200,200,200,255]);
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:2,height:1},turn:0,x:0,y:5,left:0,top:0});
 assert.equal(state.history.length,4);
 // undo the patch, then the slot edit
 state=undo(state);assert.equal(state.history.length,3);
 state=undo(state);assert.equal(state.history.length,2);
 assert.deepEqual(JSON.stringify(state.image.data),before);
 assert.deepEqual(verifyReplay(state),state);
});
test('mobile / project saved on device reopens again with the edited palette replayed',()=>{
 let {state}=parse(stringify(built()));
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[77,77,77]));
 const deviceText=stringify(state); // saved from the 390px page
 const again=parse(deviceText).state;
 assert.deepEqual(again.sources.IX.paletteRGB[2],[77,77,77]);
 assert.deepEqual(again.image.data,state.image.data);
});
test('mobile / canvas PNG exported on device matches the rebuilt current pixels',()=>{
 let {state}=parse(stringify(built()));
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 const png=exportImage(state);
 const dec=decodePNG(png);
 assert.deepEqual(dec.data,state.image.data);
});
test('mobile / the two requested archive moments both reopen',()=>{
 const afterRotate=built();
 let atMerge=applySlotEdit(afterRotate,prepareSlotEdit(afterRotate,'IX',2,[0,0,0]));
 const a=parse(stringify(afterRotate)).state;
 const b=parse(stringify(atMerge)).state;
 assert.equal(a.history.length,2);
 assert.equal(b.history.length,3);
 // merge moment: slots 1 and 2 share RGB but keep distinct identities
 assert.deepEqual(b.sources.IX.paletteRGB[1],b.sources.IX.paletteRGB[2]);
 assert.notEqual(b.sources.IX.paletteRGB[1],b.sources.IX.paletteRGB[2]);
});
