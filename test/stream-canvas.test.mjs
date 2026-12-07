import test from 'node:test';import assert from 'node:assert/strict';
import {fixedProofImage} from '../src/stream/sender.mjs';
import {encodeAdam7,encodeNonInterlaced} from '../src/stream/codec.mjs';
import {ProgressivePNGReceiver} from '../src/stream/receiver.mjs';
import {streamSource} from '../src/stream/source.mjs';
import {empty,register,registerStream,prepare,apply,undo,rebuild} from '../src/canvas/state.mjs';
import {source,texture} from '../src/pixels/service.mjs';
import {pack,reopen} from '../src/archive/service.mjs';
import {certify} from '../src/proof/service.mjs';

function receiver(budget=600){const r=new ProgressivePNGReceiver();r.feed(encodeAdam7(fixedProofImage()).subarray(0,budget));return r;}
test('stream canvas / an incomplete window leaves the canvas untouched and names missing cells',()=>{
 const state=registerStream(empty(20,20),streamSource('S',receiver()));
 try{prepare(state,{stream:true,source:'S',window:{x:13,y:13,width:3,height:3},x:0,y:0,turn:0,left:0,top:0});assert.fail();}
 catch(e){assert.equal(e.code,'incomplete-window');assert.equal(e.missing.length,8);}
 assert.equal(state.history.length,0);
 assert.ok(state.owners.every(o=>o===null));
});
test('stream canvas / confirmed transparent pixel erases old canvas and keeps full original RGBA',()=>{
 let state=register(empty(20,20),source('Weave',texture('Weave')));
 state=apply(state,prepare(state,{source:'Weave',window:{x:0,y:0,width:2,height:2},x:0,y:0,turn:0,left:0,top:0}));
 const opaque=state.image.data.slice(4*21,4*21+4);assert.equal(opaque[3],255);
 state=registerStream(state,streamSource('S',receiver()));
 const spec={stream:true,source:'S',window:{x:14,y:14,width:1,height:1},x:1,y:1,turn:0,left:0,top:0};
 state=apply(state,prepare(state,spec));
 assert.deepEqual(Array.from(state.image.data.slice(4*21,4*21+4)),[238,182,140,0]);
 assert.deepEqual(state.owners[21],{stream:'S',x:14,y:14,step:1});
});
test('stream canvas / undo restores the opaque texture and its ordinary owner after a transparent erase',()=>{
 let state=register(empty(20,20),source('Weave',texture('Weave')));
 state=apply(state,prepare(state,{source:'Weave',window:{x:0,y:0,width:2,height:2},x:0,y:0,turn:0,left:0,top:0}));
 const before=state.image.data.slice(4*21,4*21+4);
 state=registerStream(state,streamSource('S',receiver()));
 state=apply(state,prepare(state,{stream:true,source:'S',window:{x:14,y:14,width:1,height:1},x:1,y:1,turn:0,left:0,top:0}));
 const back=undo(state);
 assert.deepEqual(Array.from(back.image.data.slice(4*21,4*21+4)),Array.from(before));
 assert.equal(back.owners[21].source,'Weave');
});
test('stream canvas / certification treats known transparent ownership as covered, not unsupported',()=>{
 let state=registerStream(empty(20,20),streamSource('S',receiver()));
 state=apply(state,prepare(state,{stream:true,source:'S',window:{x:14,y:14,width:1,height:1},x:1,y:1,turn:0,left:0,top:0}));
 const report=certify(state);
 assert.ok(!report.errors.some(e=>e.x===1&&e.y===1));
 // an uncovered transparent canvas cell stays distinct (owner null) and is only partial
 assert.equal(state.owners[0],null);
 assert.equal(certify(empty(8,8)).status,'partial');
});
test('stream canvas / ordinary rectangle patches and stream adoptions interleave and replay',()=>{
 let state=register(registerStream(empty(20,20),streamSource('S',receiver())),source('Weave',texture('Weave')));
 state=apply(state,prepare(state,{source:'Weave',window:{x:0,y:0,width:4,height:4},x:0,y:0,turn:0,left:0,top:0}));
 state=apply(state,prepare(state,{stream:true,source:'S',window:{x:14,y:14,width:1,height:1},x:5,y:5,turn:0,left:0,top:0}));
 assert.deepEqual(rebuild(state),state);
 assert.equal(state.history.length,2);
});
test('stream canvas / adopted history never changes when more bytes later arrive',()=>{
 const full=encodeAdam7(fixedProofImage());
 const r=new ProgressivePNGReceiver();r.feed(full.subarray(0,600));
 let state=registerStream(empty(20,20),streamSource('S',r));
 state=apply(state,prepare(state,{stream:true,source:'S',window:{x:14,y:14,width:1,height:1},x:2,y:2,turn:0,left:0,top:0}));
 const frozen=structuredClone(state.image.data);
 // a second, independent receiver over the same archive bytes then the tail
 const r2=new ProgressivePNGReceiver();r2.feed(Uint8Array.from(state.streams.S.bytes));r2.feed(full.subarray(600));
 assert.ok(r2.snapshot().complete);
 // the already-adopted canvas is byte-identical despite the progressed stream
 assert.deepEqual(state.image.data,frozen);
});
test('stream canvas / save and reopen re-parses bytes and replays the adoption',()=>{
 let state=registerStream(empty(20,20),streamSource('S',receiver()));
 state=apply(state,prepare(state,{stream:true,source:'S',window:{x:14,y:14,width:1,height:1},x:2,y:2,turn:0,left:0,top:0}));
 const saved=JSON.parse(JSON.stringify(pack(state)));
 assert.ok(!JSON.stringify(saved.state.streams).includes('"known"'));
 const reopened=reopen(saved);
 assert.deepEqual(reopened.image.data,state.image.data);
 assert.deepEqual(reopened.owners,state.owners);
});
test('stream canvas / reopened project can continue receiving and then adopt newly known windows',()=>{
 const full=encodeAdam7(fixedProofImage());
 const r=new ProgressivePNGReceiver();r.feed(full.subarray(0,600));
 let state=registerStream(empty(20,20),streamSource('S',r));
 const saved=JSON.parse(JSON.stringify(pack(state)));
 const reopened=reopen(saved);
 const grown=new ProgressivePNGReceiver();
 grown.feed(Uint8Array.from(reopened.streams.S.bytes));
 grown.feed(full.subarray(600));
 assert.ok(grown.snapshot().complete);
 let next=registerStream(empty(20,20),streamSource('S',grown));
 next=apply(next,prepare(next,{stream:true,source:'S',window:{x:0,y:0,width:2,height:2},x:0,y:0,turn:0,left:0,top:0}));
 assert.equal(next.history.length,1);
 assert.deepEqual(Array.from(next.image.data.slice(0,4)),Array.from(fixedProofImage().data.slice(0,4)));
});
test('stream canvas / rotated stream windows map known cells back to original coordinates',()=>{
 const full=new ProgressivePNGReceiver();full.feed(encodeAdam7(fixedProofImage()));
 const state=registerStream(empty(20,20),streamSource('F',full));
 for(let turn=0;turn<4;turn++){
  const plan=prepare(state,{stream:true,source:'F',window:{x:3,y:5,width:2,height:2},x:6,y:6,turn,left:0,top:0});
  for(const ch of plan.changes){assert.deepEqual(ch.rgba,full.pixel(ch.owner.x,ch.owner.y));}
 }
});
test('stream canvas / non-interlaced partial stream adopts its actually known windows only',()=>{
 const r=new ProgressivePNGReceiver();r.feed(encodeNonInterlaced(fixedProofImage()).subarray(0,600));
 assert.equal(r.snapshot().knownCount,96);
 const state=registerStream(empty(20,20),streamSource('F',r));
 // row 0 is known; a window in row 7 is not
 assert.doesNotThrow(()=>prepare(state,{stream:true,source:'F',window:{x:0,y:0,width:4,height:1},x:0,y:0,turn:0,left:0,top:0}));
 assert.throws(()=>prepare(state,{stream:true,source:'F',window:{x:0,y:7,width:4,height:1},x:0,y:0,turn:0,left:0,top:0}),/not fully confirmed/);
});
test('stream canvas / quarantined stream refuses every window adoption',()=>{
 const bad=Uint8Array.from(encodeAdam7(fixedProofImage()));bad[bad.length-1]^=1;
 const r=new ProgressivePNGReceiver();r.feed(bad);
 assert.ok(r.quarantined);
 const state=registerStream(empty(20,20),streamSource('Q',r));
 assert.throws(()=>prepare(state,{stream:true,source:'Q',window:{x:0,y:0,width:1,height:1},x:0,y:0,turn:0,left:0,top:0}),/quarantined/);
});
test('stream canvas / grown byte generations coexist on one canvas with distinct provenance',()=>{
 const full=encodeAdam7(fixedProofImage());
 const first=new ProgressivePNGReceiver();first.feed(full.subarray(0,600));
 let state=registerStream(empty(20,20),streamSource('S',first));
 // adopt the known transparent cell from generation 1
 state=apply(state,prepare(state,{stream:true,source:'S',window:{x:14,y:14,width:1,height:1},x:0,y:0,turn:0,left:0,top:0}));
 // grow a receiver with the tail and register the second generation
 const grown=new ProgressivePNGReceiver();grown.feed(full.subarray(0,600));grown.feed(full.subarray(600));
 assert.ok(grown.snapshot().complete);
 assert.throws(()=>registerStream(state,streamSource('S',grown)),/different bytes/);
 let next=state;let gid='S-g2';
 next=registerStream(next,streamSource(gid,grown));
 // a window unknown to generation 1 (row 7) is now adoptable from generation 2
 assert.throws(()=>prepare(state,{stream:true,source:'S',window:{x:0,y:7,width:1,height:1},x:1,y:0,turn:0,left:0,top:0}),/not fully confirmed/);
 next=apply(next,prepare(next,{stream:true,source:gid,window:{x:0,y:7,width:1,height:1},x:1,y:0,turn:0,left:0,top:0}));
 // both adopted cells trace to their own generation and original coordinate
 assert.deepEqual(next.owners[0],{stream:'S',x:14,y:14,step:0});
 assert.deepEqual(next.owners[1],{stream:gid,x:0,y:7,step:1});
 assert.deepEqual(rebuild(next),next);
});
