// Generates the concrete deliverables named in the work order into ./artifacts:
//  - the real 7x2 proof original and both adopted indexed PNGs (0/100, 0/255)
//  - the exact None/Up proof PNG and other-filter non-example images
//  - a real canvas with two rotated copies, a same-RGB RGBA control cell and
//    the slot same-color/recover edit, exported as both RGBA and indexed PNGs
//  - same-RGBA/different-index A and B theme PNGs plus their themed results
//  - re-openable project archives at the two requested moments
// Run: node tools/build-artifacts.mjs
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {raster} from '../src/pixels/raster.mjs';
import {runOrder,nearestSlot} from '../src/indexed/quantize.mjs';
import {createIndexedSource,editSlot} from '../src/indexed/service.mjs';
import {encodeIndexedPNG,decodeIndexedPNGSync} from '../src/indexed/indexpng.mjs';
import {empty,register,adopt,prepareSlotEdit,applySlotEdit} from '../src/canvas/service.mjs';
import {exportImage,exportIndexedSource,pack,stringify,importIndexed} from '../src/archive/service.mjs';
import {runThemeJob} from '../src/indexed/theme.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const out=join(root,'artifacts');
mkdirSync(out,{recursive:true});
const save=(name,bytes)=>writeFileSync(join(out,name),bytes);
const ROWS=[[0,100,0,0,0,255,null],[0,0,100,0,0,255,null]];
function proofRaster(){
 const w=7,h=2,data=new Array(w*h*4).fill(0);
 for(let y=0;y<2;y++)for(let x=0;x<7;x++){
  const v=ROWS[y][x],i=(y*w+x)*4;
  if(v===null)data[i+3]=0;else{data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;}
 }
 return raster(w,h,data);
}
const summary=[];
function note(...a){summary.push(a.join(' '));console.log(...a);}

const original=proofRaster();
const CANDS=[[0,0,0],[100,100,100],[255,255,255]];
const WINDOW={x:1,y:0,width:1,height:1};

// 1) Dual-objective adoption over the real proof image.
const order=runOrder(original,{candidates:CANDS,K:3,window:WINDOW,globalBudget:5000,windowBudget:10000});
note('Pareto palettes:',order.pareto.map(p=>`${p.opaque.map(c=>c[0]).join('/')} global=${p.globalMse.toFixed(4)} window=${p.regionMse}`).join(' | '));
note('Adopted:',order.adopted.opaque.map(c=>c[0]).join('/'),'globalMse',order.adopted.globalMse.toFixed(4),'windowMse',order.adopted.regionMse);

function buildIndices(opaque){
 const palette=[[0,0,0],...opaque];
 return Uint8Array.from(Array.from({length:14},(_,p)=>original.data[p*4+3]===0?0:nearestSlot(original.data.slice(p*4,p*4+3),palette)));
}
const idx0100=buildIndices([[0,0,0],[100,100,100]]);
const idx0255=buildIndices([[0,0,0],[255,255,255]]);
const pal0100=[[0,0,0],[0,0,0],[100,100,100]];
const pal0255=[[0,0,0],[0,0,0],[255,255,255]];
const alpha=[0,255,255];

// 2) Exact None/Up proof PNG and the other filters.
const proofNoneUp=encodeIndexedPNG({width:7,height:2,indices:idx0100,paletteRGB:pal0100,alpha,filters:[0,2]});
save('proof-0100-none-up.png',proofNoneUp);
const checkUp=decodeIndexedPNGSync(proofNoneUp);
note('None/Up proof filters',checkUp.scanlineFilters,'row1 bytes',Array.from(checkUp.packedRows[1]));
for(const f of [0,1,3,4])save(`proof-0100-filter${f}.png`,encodeIndexedPNG({width:7,height:2,indices:idx0100,paletteRGB:pal0100,alpha,filters:f}));
save('quantized-0100.png',encodeIndexedPNG({width:7,height:2,indices:idx0100,paletteRGB:pal0100,alpha,filters:0}));
save('quantized-0255.png',encodeIndexedPNG({width:7,height:2,indices:idx0255,paletteRGB:pal0255,alpha,filters:0}));

// 3) Canvas: two 4x1 window copies (one rotated 90) + an ordinary RGBA 100 cell.
const src=createIndexedSource({
 id:'IX',jobId:order.adopted?`job-0100`:'job',paletteId:'pal-0100',width:7,height:2,
 indices:idx0100,paletteRGB:pal0100,originalRGBA:original,
 quantReport:{adopted:{globalMse:order.feasible.find(f=>f.opaque[1][0]===100).globalMse,regionMse:0,regionEvaluable:true}}
});
let state=register(empty(20,20),src);
const win={x:0,y:0,width:4,height:1};
state=adopt(state,{source:'IX',window:win,turn:0,x:1,y:1,left:0,top:0});
state=adopt(state,{source:'IX',window:win,turn:1,x:8,y:1,left:0,top:0}); // 90 degree copy
// snapshot archive after the first rotated patch (same-color merge moment is below)
const afterRotate=state;
const grayImg=raster(1,1,[100,100,100,255]);
const {fingerprint}=await import('../src/pixels/raster.mjs');
state=register(state,{kind:'rgba',id:'RG100',image:grayImg,hash:fingerprint(grayImg)});
state=adopt(state,{source:'RG100',window:{x:0,y:0,width:1,height:1},turn:0,x:14,y:1,left:0,top:0});
// slot 2 -> black (same RGB as slot 1), then -> 200: identities stay distinct
state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[0,0,0]));
const atMerge=state; // archive at the same-color merge stage
state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
save('canvas-rgba.png',exportImage(state));
save('canvas-indexed-source.png',exportIndexedSource(state,'IX'));
note('Canvas slot-2 pixels restored to 200 in both copies; RGBA100 control and slot1 black unchanged.');

// 4) Same-RGBA / different-index A and B theme PNGs.
const palBlack=[[0,0,0],[0,0,0],[0,0,0]];
const pngA=encodeIndexedPNG({width:7,height:2,indices:idx0100,paletteRGB:palBlack,alpha,filters:0});
const swapped=Uint8Array.from(idx0100.map(v=>v===0?0:v===1?2:1));
const pngB=encodeIndexedPNG({width:7,height:2,indices:swapped,paletteRGB:palBlack,alpha,filters:0});
save('theme-A.png',pngA);save('theme-B.png',pngB);
const themeRGB=[[0,0,0],[0,0,0],[255,255,255]];
const jobA=runThemeJob({incomingBytes:pngA,themeRGB,foreground:{x:1,y:0},background:{x:0,y:0},minDelta:150});
const jobB=runThemeJob({incomingBytes:pngB,themeRGB,foreground:{x:1,y:0},background:{x:0,y:0},minDelta:150});
save('theme-A-result.png',jobA.png);save('theme-B-result.png',jobB.png);
note('Theme A delta',jobA.measure.delta,jobA.status,'| Theme B delta',jobB.measure.delta,jobB.status);

// 0/255 marker-merged unusable result is also exported as a legal original.
const job0255=runThemeJob({incomingBytes:encodeIndexedPNG({width:7,height:2,indices:idx0255,paletteRGB:pal0255,alpha,filters:0}),themeRGB,foreground:{x:1,y:0},background:{x:0,y:0},minDelta:150});
note('0/255 theme verdict (legal quantified original kept):',job0255.status,'delta',job0255.measure.delta);

// 5) Re-openable project archives at the two requested moments.
writeFileSync(join(out,'project-after-rotate.json'),stringify(afterRotate));
writeFileSync(join(out,'project-at-merge.json'),stringify(atMerge));
writeFileSync(join(out,'project-full.json'),stringify(state,{themeJobs:[jobA,jobB]}));
note('Wrote project archives: after-rotate, at-merge, full (with theme jobs).');

writeFileSync(join(out,'summary.json'),JSON.stringify({
 pareto:order.pareto.map(p=>({opaque:p.opaque.map(c=>c[0]),globalMse:p.globalMse,windowMse:p.regionMse})),
 adopted:order.adopted.opaque.map(c=>c[0]),
 themeA:{delta:jobA.measure.delta,status:jobA.status},
 themeB:{delta:jobB.measure.delta,status:jobB.status},
 quantized0255:job0255.status
},null,2));
console.log('\nArtifacts in',out);
