// Generates the downloadable proof artifacts into ../proof by running the same
// browser-core modules used by the page. Run: node tools/generate-proof.mjs
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixedProofImage} from '../src/stream/sender.mjs';
import {encodeNonInterlaced,encodeAdam7} from '../src/stream/codec.mjs';
import {ProgressivePNGReceiver,decodedRaster} from '../src/stream/receiver.mjs';
import {planFirstBatch,encodings} from '../src/stream/sender.mjs';
import {empty,registerStream,prepare,apply} from '../src/canvas/state.mjs';
import {streamSource} from '../src/stream/source.mjs';
import {pack} from '../src/archive/service.mjs';
import {source,texture} from '../src/pixels/service.mjs';
import {register} from '../src/canvas/state.mjs';

const out=join(dirname(fileURLToPath(import.meta.url)),'..','proof');
mkdirSync(out,{recursive:true});
const W=(name,bytes)=>writeFileSync(join(out,name),bytes);
const image=fixedProofImage();
const flat=encodeNonInterlaced(image),adam=encodeAdam7(image);
W('proof-flat.png',Buffer.from(flat));
W('proof-adam7.png',Buffer.from(adam));
W('proof-flat-first600.bin',Buffer.from(flat.subarray(0,600)));
W('proof-adam7-first600.bin',Buffer.from(adam.subarray(0,600)));
// receiver-derived masks for each encoding first 600
for(const [tag,png] of [['flat',flat],['adam7',adam]]){
 const r=new ProgressivePNGReceiver();r.feed(png.subarray(0,600));
 const m=r.mask();
 W(`proof-mask-${tag}-first600.json`,JSON.stringify({encoding:tag,budget:600,width:m.width,height:m.height,knownCount:r.snapshot().knownCount,known:Array.from(m.known),rgba:Array.from(m.rgba)},null,2));
}
// both independent window decisions on the Adam7 first-600 mask
const r600=new ProgressivePNGReceiver();r600.feed(adam.subarray(0,600));
const one=r600.rectDecision({x:14,y:14,width:1,height:1});
const three=r600.rectDecision({x:13,y:13,width:3,height:3});
W('window-decisions-first600.json',JSON.stringify({
 singleTransparent:{rect:one.rect,accepted:one.accepted,cells:one.cells},
 threeByThree:{rect:three.rect,accepted:three.accepted,missing:three.missing}
},null,2));
// planning report across the three work-order hard-line scenarios
const png=encodings(image);
const rect={x:8,y:8,width:8,height:8};
const scenarios={
 default:{order:{budget:600,minTotalPixels:64,rect,minRectPixels:0},report:planFirstBatch(png,{budget:600,minTotalPixels:64,rect,minRectPixels:0})},
 rectLineOne:{order:{budget:600,minTotalPixels:64,rect,minRectPixels:1},report:planFirstBatch(png,{budget:600,minTotalPixels:64,rect,minRectPixels:1})},
 totalLineEighty:{order:{budget:600,minTotalPixels:80,rect,minRectPixels:1},report:planFirstBatch(png,{budget:600,minTotalPixels:80,rect,minRectPixels:1})}
};
W('planning-report.json',JSON.stringify({
 default:{adopted:scenarios.default.report.adopted,feasible:scenarios.default.report.feasible,tradeoff:scenarios.default.report.tradeoff},
 rectLineOne:{adopted:scenarios.rectLineOne.report.adopted,feasible:scenarios.rectLineOne.report.feasible},
 totalLineEighty:{adopted:scenarios.totalLineEighty.report.adopted,feasible:scenarios.totalLineEighty.report.feasible,reason:scenarios.totalLineEighty.report.reason}
},null,2));
// transparent-erase project: opaque texture at (1,1), then the known
// transparent 1x1 stream window adopted over it; bytes only are persisted.
let state=register(empty(20,20),source('Weave',texture('Weave')));
state=apply(state,prepare(state,{source:'Weave',window:{x:0,y:0,width:2,height:2},x:0,y:0,turn:0,left:0,top:0}));
state=registerStream(state,streamSource('proof-adam7-first600',r600));
state=apply(state,prepare(state,{stream:true,source:'proof-adam7-first600',window:{x:14,y:14,width:1,height:1},x:1,y:1,turn:0,left:0,top:0}));
W('project-erase-before.png',Buffer.from(encodeNonInterlaced(texture('Weave')))); // opaque old texture reference
const packed=pack(state);
W('project-with-erase.json',JSON.stringify(packed,null,2));
W('project-canvas-after-erase.png',Buffer.from(encodeNonInterlaced(state.image)));
// a partial project that can be reopened and fed the tail to complete
W('project-partial-adam7.json',JSON.stringify(pack(registerStream(empty(16,16),streamSource('proof-adam7-first600',r600))),null,2));
// full decoded RGBA reference and byte-identity proof
const complete=new ProgressivePNGReceiver();complete.feed(adam);
W('proof-decoded-rgba.json',JSON.stringify({width:16,height:16,data:Array.from(decodedRaster(complete).data)},null,2));
console.log('proof artifacts written to',out);
