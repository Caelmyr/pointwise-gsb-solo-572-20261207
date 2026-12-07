// Independent acceptance check that reads every deliverable back from its real
// bytes, exactly as a fresh 390px page would. No in-memory adopted objects or
// index arrays are shared with the build step.
import {readFileSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {decodeIndexedPNGSync} from '../src/indexed/indexpng.mjs';
import {decodePNG} from '../src/archive/png.mjs';
import {parse,reopen} from '../src/archive/service.mjs';
import {runThemeJob} from '../src/indexed/theme.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const dir=join(root,'artifacts');
const read=n=>new Uint8Array(readFileSync(join(dir,n)));
let failures=0;
const check=(cond,msg)=>{if(cond)console.log('  ok -',msg);else{failures++;console.log('FAIL -',msg);}};

console.log('Indexed PNG byte-level readback:');
{
 const dec=decodeIndexedPNGSync(read('proof-0100-none-up.png'));
 check(dec.depth===2,'proof uses minimal bit depth 2');
 check(dec.scanlineFilters.join()=== '0,2','first row None, second row Up');
 check(dec.packedRows.map(r=>Array.from(r).join()).join('|')==='101,96|89,96','packed rows are exactly [101,96] and [89,96]');
 check(Array.from(dec.indices).join()==='1,2,1,1,1,2,0,1,1,2,1,1,2,0','index plane matches the fixed 0/100 proof');
 check(dec.image.data.slice(7*4,7*4+4).join()==='0,0,0,255','(0,1) real black stays opaque (the Up wrong-path guard)');
 check(dec.image.data.slice(6*4,6*4+4).join()==='0,0,0,0','transparent T cell stays alpha 0');
}
console.log('Other filter images remain valid and index-identical:');
for(const f of [0,1,3,4]){
 const dec=decodeIndexedPNGSync(read(`proof-0100-filter${f}.png`));
 check(dec.scanlineFilters.every(t=>t===f)&&dec.indices.length===14,`filter ${f} round trips`);
}
console.log('Both quantified PNGs are real color-type-3 files:');
{
 const a=decodeIndexedPNGSync(read('quantized-0100.png'));
 const b=decodeIndexedPNGSync(read('quantized-0255.png'));
 check(a.paletteRGB[2].join()==='100,100,100','0/100 palette slot 2 is gray 100');
 check(b.paletteRGB[2].join()==='255,255,255','0/255 palette slot 2 is white 255');
}
console.log('Same-RGBA A/B read back distinct indices and opposite theme verdicts:');
{
 const A=decodeIndexedPNGSync(read('theme-A.png'));
 const B=decodeIndexedPNGSync(read('theme-B.png'));
 check(JSON.stringify(A.image.data)===JSON.stringify(B.image.data),'A and B current RGBA are byte-identical');
 check(Array.from(A.indices).join()!==Array.from(B.indices).join(),'A and B index planes differ');
 const themeRGB=[[0,0,0],[0,0,0],[255,255,255]];
 const jA=runThemeJob({incomingBytes:read('theme-A.png'),themeRGB,foreground:{x:1,y:0},background:{x:0,y:0},minDelta:150});
 const jB=runThemeJob({incomingBytes:read('theme-B.png'),themeRGB,foreground:{x:1,y:0},background:{x:0,y:0},minDelta:150});
 check(jA.status==='usable'&&jA.measure.delta===255,'A themed marker delta +255 is usable');
 check(jB.status==='unusable'&&jB.measure.delta===-255,'B themed marker delta -255 is unusable (no absolute-value mistake)');
}
console.log('Canvas RGBA export reflects the actual post-edit pixels:');
{
 const rgba=decodePNG(read('canvas-rgba.png'));
 // slot-2 locations in the two copies now show 200; the ordinary RGBA100 cell stays 100
 const at=(x,y)=>rgba.data.slice((y*20+x)*4,(y*20+x)*4+4).join();
 check(at(2,1)==='200,200,200,255','first copy slot-2 pixel restored to 200');
 check(at(14,1)==='100,100,100,255','ordinary RGBA 100 control cell never follows the slot edit');
}
console.log('Projects reopen on a fresh page from bytes and history:');
for(const name of ['project-after-rotate.json','project-at-merge.json','project-full.json']){
 const text=readFileSync(join(dir,name),'utf8');
 const reopened=parse(text);
 check(!!reopened.state.history.length,`${name} rebuilds a real canvas from history`);
 check(Object.values(reopened.state.sources).some(s=>s.kind==='indexed'),`${name} keeps a real indexed source binding`);
}
{
 // full project theme jobs re-verify from stored bytes, not cached flags
 const reopened=parse(readFileSync(join(dir,'project-full.json'),'utf8'));
 check(reopened.themeJobs.length===2,'full project carries both theme jobs');
 check(reopened.themeJobs.map(j=>j.status).join()==='usable,unusable','re-verified theme verdicts survive reopen');
}
console.log('Every artifact file is present and non-empty:');
for(const n of readdirSync(dir))check(read(n).length>0,`${n} exists`);
console.log(failures?`\n${failures} CHECK(S) FAILED`:'\nAll artifact acceptance checks passed.');
process.exit(failures?1:0);
