import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject, addLayer, setJobInputs, preview, setOpacity, setMode} from '../src/layers/project.mjs';
import {partitions, buildGroups, rgbMse, evaluateHandoff, choosePackage, runHandoff, verifyPackageErrors} from '../src/layers/handoff.mjs';
import {buildPackage, validatePackage, parsePackage, recompose, packagePNG, packageTransparentPNG} from '../src/layers/package.mjs';
import {fromRgba8} from '../src/layers/float.mjs';
import {decodePNG} from '../src/archive/png.mjs';
import {solid} from '../src/pixels/raster.mjs';

const close=(a,b,e=1e-12)=>assert.ok(Math.abs(a-b)<=e,`${a} !~ ${b}`);
const RED=[255,0,0,255], YELLOW=[255,255,0,255], BLUE=[0,0,255,255];

// The calibration project: three actual opaque 2x2 PNGs, bottom to top pure
// red, pure yellow, pure blue; every opacity is 1/2 and every mode multiply.
function calibration(limits={A:1/20,B:3/50},K=2){
 let p=createProject(2,2);
 p=addLayer(p,solid(2,2,RED),{name:'red'});
 p=addLayer(p,solid(2,2,YELLOW),{name:'yellow'});
 p=addLayer(p,solid(2,2,BLUE),{name:'blue'});
 p=setOpacity(p,0,1/2);p=setOpacity(p,1,1/2);p=setOpacity(p,2,1/2);
 p=setMode(p,0,'multiply');p=setMode(p,1,'multiply');p=setMode(p,2,'multiply');
 p=setJobInputs(p,{K,limits,backgroundA:solid(2,2,RED),backgroundB:solid(2,2,BLUE)});
 return p;
}
function byPattern(evaluation,pattern){
 const c=evaluation.candidates.find(c=>c.sizes.join(',')===pattern);
 assert.ok(c,`partition ${pattern} missing`);
 return c;
}

test('handoff / adjacent partitions never reorder, drop or repeat layers',()=>{
 assert.deepEqual(partitions(3,2),[[3],[1,2],[2,1]]);
 assert.deepEqual(partitions(1,2),[[1]]);
 assert.equal(partitions(16,16).length,2**15);
 for(const sizes of partitions(16,16))assert.equal(sizes.reduce((s,v)=>s+v,0),16);
 assert.ok(partitions(3,2).every(s=>s.length<=2));
});
test('handoff / single layer group keeps mode and pixels; merged group is normal',()=>{
 const p=calibration();
 const groups=buildGroups(p.layers,[2,1]);
 assert.equal(groups[0].mode,'normal');
 assert.deepEqual(groups[0].layers,[0,1]);
 assert.equal(groups[1].mode,'multiply');
 assert.deepEqual(groups[1].layers,[2]);
 const single=buildGroups(p.layers,[1,1,1]);
 assert.deepEqual(single.map(g=>g.mode),['multiply','multiply','multiply']);
});
test('handoff / calibration errors match the exact stated fractions',()=>{
 const ev=evaluateHandoff(calibration());
 const opt1=byPattern(ev,'2,1'), opt2=byPattern(ev,'1,2'), all1=byPattern(ev,'3');
 close(opt1.errorA,1/192); close(opt1.errorB,5/96);
 close(opt2.errorA,1/24);  close(opt2.errorB,3/64);
 close(all1.errorA,1/96);  close(all1.errorB,5/96);
});
test('handoff / the two stated packages are the only non-dominated feasible set',()=>{
 const ev=evaluateHandoff(calibration());
 assert.equal(ev.feasible.length,3);
 const patterns=ev.pareto.map(c=>c.sizes.join(',')).sort();
 assert.deepEqual(patterns,['1,2','2,1']);
 // all-in-one is dominated by option 1 (2,1): both errors no larger, A smaller.
 const opt1=byPattern(ev,'2,1'), all1=byPattern(ev,'3');
 assert.ok(opt1.errorA<all1.errorA&&opt1.errorB===all1.errorB);
});
test('handoff / system autonomously adopts one deterministic package',()=>{
 const run=runHandoff(calibration());
 assert.equal(run.status,'adopted');
 assert.ok(run.chosen);
 const again=runHandoff(calibration());
 assert.deepEqual(again.chosen.sizes,run.chosen.sizes);
 // The other non-dominated package is genuinely available as an alternative.
 const alt=run.evaluation.pareto.find(c=>c!==run.chosen);
 assert.ok(alt);
});
test('handoff / no solution keeps the previous package and reports conflict honestly',()=>{
 // K=2, A limit 1/100, B limit 1/20: nothing fits.
 const tight=calibration({A:1/100,B:1/20},2);
 const run=runHandoff(tight);
 assert.equal(run.status,'no-solution');
 assert.equal(run.chosen,null);
 const ledger=run.evaluation.candidates.map(c=>({pattern:c.sizes.join(','),A:c.errorA,B:c.errorB}));
 assert.ok(ledger.every(c=>c.A>1/100+1e-12||c.B>1/20+1e-12));
 // K=1 with A 1/100 and B 3/50 also has no solution.
 const k1=calibration({A:1/100,B:3/50},1);
 assert.equal(runHandoff(k1).status,'no-solution');
});
test('handoff / tolerance hard line accepts equality and rejects just over it',()=>{
 // The 2,1 package has exact errors (1/192, 5/96). Equality passes; a limit
 // placed strictly below the real error (no tolerance can bridge it) rejects.
 const p=calibration({A:1/192,B:5/96},2);
 assert.equal(evaluateHandoff(p).feasible.some(c=>c.sizes.join(',')==='2,1'),true);
 const p2=calibration({A:1/192-1e-6,B:5/96},2);
 assert.equal(evaluateHandoff(p2).feasible.some(c=>c.sizes.join(',')==='2,1'),false);
 // The 1e-9 tolerance itself admits an error only negligibly over the line.
 const p3=calibration({A:1/192+5e-10,B:5/96},2);
 assert.equal(evaluateHandoff(p3).feasible.some(c=>c.sizes.join(',')==='2,1'),true);
});
test('handoff / package stores real float premultiplied pixels with full evidence',()=>{
 const ev=evaluateHandoff(calibration());
 const chosen=choosePackage(ev,calibration().job);
 const pkg=buildPackage(calibration(),chosen);
 assert.equal(pkg.format,'Tile Weft Handoff/1');
 assert.equal(pkg.width,2);assert.equal(pkg.height,2);
 assert.deepEqual(pkg.evidence.visibleLayerOrder,[0,1,2]);
 assert.deepEqual(pkg.groups.map(g=>g.sourceLayers),chosen.groups.map(g=>g.layers));
 const checked=validatePackage(JSON.parse(JSON.stringify(pkg)));
 assert.equal(checked.groups.length,pkg.groups.length);
 // Stored pixels are float premultiplied, not PNG bytes.
 assert.ok(checked.groups[0].image.data.some(v=>v>0&&v<1));
});
test('handoff / package validates modes, finite numbers and premultiplied bounds',()=>{
 const ev=evaluateHandoff(calibration());
 const pkg=buildPackage(calibration(),ev.candidates[0]);
 const bad=JSON.parse(JSON.stringify(pkg));
 bad.groups[0].mode='screen';assert.throws(()=>validatePackage(bad));
 const bad2=JSON.parse(JSON.stringify(pkg));bad2.groups[0].image.data[0]=2;assert.throws(()=>validatePackage(bad2));
 const bad3=JSON.parse(JSON.stringify(pkg));bad3.groups[0].image.data[4]=0.9;bad3.groups[0].image.data[7]=0.5;assert.throws(()=>validatePackage(bad3));
 const bad4=JSON.parse(JSON.stringify(pkg));bad4.evidence.visibleLayerOrder=[0,1];assert.throws(()=>validatePackage(bad4));
 const bad5=JSON.parse(JSON.stringify(pkg));bad5.width=3;assert.throws(()=>validatePackage(bad5));
 assert.throws(()=>parsePackage('{not json'));
});
test('handoff / tampered payload cannot borrow an old passed stamp',()=>{
 const ev=evaluateHandoff(calibration());
 const pkg=buildPackage(calibration(),ev.candidates[0]);
 const tampered=JSON.parse(JSON.stringify(pkg));
 tampered.groups[0].image.data[0]+=0.01;
 assert.throws(()=>validatePackage(tampered),/stamp/);
});
test('handoff / package independently recomposites on A and B and matches handoff errors',()=>{
 const p=calibration();
 const ev=evaluateHandoff(p);
 for(const pattern of ['2,1','1,2','3']){
  const candidate=byPattern(ev,pattern);
  const pkg=buildPackage(p,candidate);
  const onA=recompose(pkg,p.job.backgroundA), onB=recompose(pkg,p.job.backgroundB);
  close(rgbMse(ev.reference.A,onA),candidate.errorA);
  close(rgbMse(ev.reference.B,onB),candidate.errorB);
  const verified=verifyPackageErrors(p,validatePackage(pkg));
  close(verified.errorA,candidate.errorA);close(verified.errorB,candidate.errorB);
 }
});
test('handoff / package generates real standalone PNGs with no sender source needed',()=>{
 const ev=evaluateHandoff(calibration());
 const pkg=buildPackage(calibration(),ev.candidates[0]);
 const pngA=packagePNG(pkg,calibration().job.backgroundA);
 const decoded=decodePNG(pngA);
 assert.equal(decoded.width,2);assert.equal(decoded.height,2);
 assert.ok(decoded.data.every(v=>Number.isInteger(v)));
 const tpng=packageTransparentPNG(pkg);
 assert.ok(decodePNG(tpng).data.length===16);
});
test('handoff / changing a layer invalidates old error evidence but leaves delivered package viewable',()=>{
 const p=calibration();
 const ev=evaluateHandoff(p);
 const pkg=validatePackage(buildPackage(p,ev.candidates[0]));
 const changed=(()=>{let q=p;q=setOpacity(q,0,0.9);return q;})();
 // The old package still opens and plays on backgrounds.
 assert.doesNotThrow(()=>recompose(pkg,changed.job.backgroundA));
 // Recomputed errors against the new project differ from the recorded ones.
 const fresh=verifyPackageErrors(changed,pkg);
 assert.ok(Math.abs(fresh.errorA-pkg.errors.A)>1e-12||Math.abs(fresh.errorB-pkg.errors.B)>1e-12);
});
test('handoff / reference composites stay float and never quantise between layers',()=>{
 const p=calibration();
 const ref=preview(p,fromRgba8(p.job.backgroundA));
 assert.ok(ref.data.some(v=>v!==Math.round(v*255)/255));
});
