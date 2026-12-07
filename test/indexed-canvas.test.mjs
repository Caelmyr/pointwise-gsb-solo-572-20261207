import test from 'node:test';
import assert from 'node:assert/strict';
import {raster,fingerprint} from '../src/pixels/raster.mjs';
import {createIndexedSource,editSlot,errorLedger,indexedSourceHash,validateIndexedSource} from '../src/indexed/service.mjs';
import {empty,register,adopt,prepareSlotEdit,applySlotEdit,undo,rebuild,verifyReplay} from '../src/canvas/service.mjs';
import {exportIndexedSource} from '../src/archive/service.mjs';
import {decodeIndexedPNGSync} from '../src/indexed/indexpng.mjs';

// A small 4x1 indexed source using palette slot 1 black / slot 2 gray 100.
function indexed4x1(id='IX',paletteId='pal-A'){
 const width=4,height=1;
 const indices=Uint8Array.from([1,2,1,2]);
 const paletteRGB=[[0,0,0],[0,0,0],[100,100,100]];
 const originalRGBA=raster(width,height,[
  0,0,0,255, 100,100,100,255, 0,0,0,255, 100,100,100,255
 ]);
 const report={adopted:{globalMse:0,regionMse:null,regionEvaluable:true}};
 return createIndexedSource({id,jobId:'job-1',paletteId,width,height,indices,paletteRGB,originalRGBA,quantReport:report});
}
test('indexed canvas / source renders index plane to current RGBA',()=>{
 const s=indexed4x1();
 assert.deepEqual(s.image.data.slice(4,8),[100,100,100,255]);
 assert.equal(s.hash,indexedSourceHash(s));
});
test('indexed canvas / hash ignores slot color, so an edit keeps the binding',()=>{
 const s=indexed4x1(),before=s.hash;
 const edited=editSlot(s,2,[200,200,200]);
 assert.equal(edited.hash,before);
 assert.deepEqual(edited.paletteRGB[2],[200,200,200]);
});
test('indexed canvas / two rotated 4x1 patches place index owners on canvas',()=>{
 let state=register(empty(8,8),indexed4x1());
 const win={x:0,y:0,width:4,height:1};
 state=adopt(state,{source:'IX',window:win,turn:0,x:0,y:0,left:0,top:0});
 state=adopt(state,{source:'IX',window:win,turn:1,x:4,y:0,left:0,top:0}); // 90 degrees
 // first patch owner at gray pixel (1,0) references slot 2 and palette identity
 const o1=state.owners[1];
 assert.equal(o1.kind,'indexed');assert.equal(o1.paletteId,'pal-A');assert.equal(o1.slot,2);
 // rotated 90: 4x1 becomes 1x4 footprint at x=4
 assert.equal(state.owners[0*8+4].slot,1);
 assert.equal(state.owners[1*8+4].slot,2);
 assert.deepEqual(verifyReplay(state),state);
});
test('indexed canvas / slot edit follows both rotated copies but not same-RGB RGBA source',()=>{
 let state=register(empty(8,8),indexed4x1());
 const win={x:0,y:0,width:4,height:1};
 state=adopt(state,{source:'IX',window:win,turn:0,x:0,y:0,left:0,top:0});
 state=adopt(state,{source:'IX',window:win,turn:1,x:4,y:0,left:0,top:0});
 // ordinary RGBA source whose pixels are also RGB 100
 const grayImg=raster(1,1,[100,100,100,255]);
 const rgba={kind:'rgba',id:'RG',image:grayImg,hash:fingerprint(grayImg)};
 state=register(state,rgba);
 state=adopt(state,{source:'RG',window:{x:0,y:0,width:1,height:1},turn:0,x:2,y:2,left:0,top:0});
 const plan=prepareSlotEdit(state,'IX',2,[0,0,0]);
 state=applySlotEdit(state,plan);
 // both indexed copies' slot-2 pixels become black ...
 assert.deepEqual(state.image.data.slice(1*4,1*4+4),[0,0,0,255]);
 assert.deepEqual(state.image.data.slice((1*8+4)*4,(1*8+4)*4+4),[0,0,0,255]);
 // ... while the ordinary RGBA 100 cell is untouched
 assert.deepEqual(state.image.data.slice((2*8+2)*4,(2*8+2)*4+4),[100,100,100,255]);
});
test('indexed canvas / same-RGB slots stay distinct identities and recover independently',()=>{
 let state=register(empty(8,8),indexed4x1());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 // slot 2 -> black, now identical RGB to slot 1
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[0,0,0]));
 assert.deepEqual(state.sources.IX.paletteRGB[1],state.sources.IX.paletteRGB[2]);
 assert.notEqual(state.sources.IX.paletteRGB[1],state.sources.IX.paletteRGB[2]); // distinct arrays/identities
 // then slot 2 -> 200: only slot-2 pixels restore to 200, slot-1 stays black
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 assert.deepEqual(state.image.data.slice(1*4,1*4+4),[200,200,200,255]); // was slot 2
 assert.deepEqual(state.image.data.slice(0*4,0*4+4),[0,0,0,255]);     // slot 1 black
});
test('indexed canvas / a later covering patch removes a pixel from slot follow-up',()=>{
 let state=register(empty(8,8),indexed4x1());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 // cover the gray pixel (1,0) with an ordinary RGBA red cell
 const redImg=raster(1,1,[250,10,10,255]);
 const red={kind:'rgba',id:'RED',image:redImg,hash:fingerprint(redImg)};
 state=register(state,red);
 state=adopt(state,{source:'RED',window:{x:0,y:0,width:1,height:1},turn:0,x:1,y:0,left:0,top:0});
 assert.equal(state.owners[1].source,'RED');
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 assert.deepEqual(state.image.data.slice(1*4,1*4+4),[250,10,10,255]); // stays covered red
});
test('indexed canvas / a slot edit is one undoable action and replay stays correct',()=>{
 let state=register(empty(8,8),indexed4x1());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 const before=JSON.stringify(state.image.data);
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 assert.equal(state.history.at(-1).kind,'slot-edit');
 const undone=undo(state);
 assert.equal(JSON.stringify(undone.image.data),before);
 // replay after undo then a further edit still works
 let again=applySlotEdit(undone,prepareSlotEdit(undone,'IX',2,[30,30,30]));
 again=adopt(again,{source:'IX',window:{x:0,y:0,width:2,height:1},turn:0,x:0,y:2,left:0,top:0});
 assert.deepEqual(verifyReplay(again),again);
});
test('indexed canvas / another palette id is not changed by a slot edit',()=>{
 const a=indexed4x1('A','pal-A');
 const b=indexed4x1('B','pal-B');
 let state=register(register(empty(8,8),a),b);
 state=adopt(state,{source:'A',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 state=adopt(state,{source:'B',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:1,left:0,top:0});
 state=applySlotEdit(state,prepareSlotEdit(state,'A',2,[200,200,200]));
 assert.deepEqual(state.image.data.slice(1*4,1*4+4),[200,200,200,255]);
 assert.deepEqual(state.image.data.slice((8+1)*4,(8+1)*4+4),[100,100,100,255]); // palette B unchanged
});
test('indexed canvas / frozen quantization error differs from post-edit current error',()=>{
 const s=indexed4x1();
 const ledger0=errorLedger(s);
 assert.equal(ledger0.frozen.globalMse,0);
 assert.equal(ledger0.current.mse,0);
 const edited=editSlot(s,2,[200,200,200]);
 const ledger1=errorLedger(edited);
 assert.equal(ledger1.frozen.globalMse,0); // frozen stamp untouched
 assert.ok(ledger1.current.mse>0);        // current pixels re-measured
});
test('indexed canvas / exported indexed source is a real type-3 PNG and round trips',()=>{
 let state=register(empty(8,8),indexed4x1());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 const png=exportIndexedSource(state,'IX');
 const dec=decodeIndexedPNGSync(png);
 assert.equal(dec.depth,2);
 assert.deepEqual(Array.from(dec.indices),[1,2,1,2]);
 assert.deepEqual(dec.paletteRGB[2],[200,200,200]); // reflects the actual edit
});
test('indexed canvas / tampered index plane fails source binding validation',()=>{
 const s=indexed4x1();
 const raw=JSON.parse(JSON.stringify({...s,indices:Array.from(s.indices)}));
 raw.indices[0]=2;
 assert.throws(()=>validateIndexedSource(raw),/binding changed/);
});
test('indexed canvas / tampered cached RGBA cannot pass validation',()=>{
 const s=indexed4x1();
 const raw=JSON.parse(JSON.stringify({...s,indices:Array.from(s.indices)}));
 raw.image.data[0]=123;
 assert.throws(()=>validateIndexedSource(raw),/Cached RGBA/);
});
