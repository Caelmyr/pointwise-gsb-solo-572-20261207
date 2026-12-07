// Generates the calibration deliverables from the actual layer engine:
// real 2x2 RGBA8 source and background PNGs, both non-dominated handoff
// packages, real output PNGs on each background, and an editable resumable
// project (a deliberately modified, unfinished draft). Run with node only.
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createProject, addLayer, setOpacity, setMode, setJobInputs, parseProject} from '../src/layers/project.mjs';
import {evaluateHandoff, choosePackage} from '../src/layers/handoff.mjs';
import {buildPackage, validatePackage, packagePNG, recompose} from '../src/layers/package.mjs';
import {toRgba8} from '../src/layers/float.mjs';
import {projectJSON, projectFromText} from '../src/layers/archive.mjs';
import {encodePNG} from '../src/archive/png.mjs';
import {solid, raster} from '../src/pixels/raster.mjs';

const OUT = new URL('../deliverables/', import.meta.url).pathname;
const RED = [255, 0, 0, 255], YELLOW = [255, 255, 0, 255], BLUE = [0, 0, 255, 255], GREEN = [0, 255, 0, 255];
const write = (name, bytes) => writeFile(join(OUT, name), bytes);

async function main() {
 await mkdir(OUT, {recursive: true});
 // 1. Real source and background PNGs.
 const sources = {red: RED, yellow: YELLOW, blue: BLUE};
 for (const [name, rgba] of Object.entries(sources)) await write(`source-${name}.png`, encodePNG(solid(2, 2, rgba)));
 const bgA = solid(2, 2, RED), bgB = solid(2, 2, BLUE), bgGreen = solid(2, 2, GREEN);
 await write('background-A-red.png', encodePNG(bgA));
 await write('background-B-blue.png', encodePNG(bgB));
 await write('background-green.png', encodePNG(bgGreen));

 // 2. The calibration project: red, yellow, blue bottom to top, opacity 1/2,
 // all multiply, K=2, hard lines A=1/20 and B=3/50.
 let p = createProject(2, 2);
 p = addLayer(p, solid(2, 2, RED), {name: 'red'});
 p = addLayer(p, solid(2, 2, YELLOW), {name: 'yellow'});
 p = addLayer(p, solid(2, 2, BLUE), {name: 'blue'});
 for (const id of [0, 1, 2]) {p = setOpacity(p, id, 1 / 2); p = setMode(p, id, 'multiply');}
 p = setJobInputs(p, {K: 2, limits: {A: 1 / 20, B: 3 / 50}, backgroundA: bgA, backgroundB: bgB});

 const evaluation = evaluateHandoff(p);
 const byPattern = pattern => evaluation.candidates.find(c => c.sizes.join(',') === pattern);
 const opt1 = byPattern('2,1');  // merge bottom two; blue stays multiply
 const opt2 = byPattern('1,2');  // red stays multiply; merge top two
 const all1 = byPattern('3');

 // 3. Both real non-dominated packages plus the dominated all-in-one record.
 const pkgBottom = validatePackage(buildPackage(p, opt1));
 const pkgTop = validatePackage(buildPackage(p, opt2));
 await write('handoff-merge-bottom-two.json', JSON.stringify(pkgBottom.raw, null, 2));
 await write('handoff-merge-top-two.json', JSON.stringify(pkgTop.raw, null, 2));
 const manifest = {
  calibration: '2x2 red/yellow/blue, opacity 1/2, all multiply; A=red, B=blue; K=2',
  hardLines: {A: 1 / 20, B: 3 / 50},
  candidates: evaluation.candidates.map(c => ({partition: c.sizes.join(','),
   errorA: c.errorA, errorB: c.errorB, feasible: c.feasible,
   fractions: {A: fractionName(c.errorA), B: fractionName(c.errorB)}})),
  nonDominated: evaluation.pareto.map(c => c.sizes.join(',')),
  adopted: runAdopted(evaluation),
  adoptionBasis: 'Deterministic autonomous rule over feasible non-dominated packages: minimise the worst normalised error (error / hard line), then the sum of normalised errors, then fewer groups, then the lexicographically smallest cut pattern. Here 1,2 has the smaller worst-normalised error (0.833 vs 0.868) because it keeps more margin on background B.',
  alternative: 'merge-bottom-two is baked as the other non-dominated package for comparison; it sacrifices less on A but more on B',
  conflictNote: 'The two packages trade backgrounds against each other: 2,1 is best on A (1/192) but uses the full B hard line (5/96); 1,2 is best on B (3/64) but costs more on A (1/24). Neither dominates the other.',
  dominated: {'all-in-one': {partition: '3', errorA: all1.errorA, errorB: all1.errorB,
   reason: 'dominated by merge-bottom-two: equal B error, larger A error'}}
 };
 await write('manifest.json', JSON.stringify(manifest, null, 2));

 // 4. Real output PNGs for each package on each background.
 for (const [tag, pkg] of [['bottom-two', pkgBottom], ['top-two', pkgTop]]) {
  await write(`output-${tag}-on-A.png`, packagePNG(pkg, bgA));
  await write(`output-${tag}-on-B.png`, packagePNG(pkg, bgB));
  await write(`output-${tag}-on-green.png`, packagePNG(pkg, bgGreen));
 }

 // 5. A deliberately modified, unfinished editable project (draft). Layer
 // edits after the delivered job mean the old error evidence no longer
 // applies to this draft; the delivered packages above stay untouched.
 let draft = setOpacity(p, 2, 1 / 3);
 draft = setMode(draft, 0, 'normal');
 const saved = projectJSON(draft);
 await write('editable-project-draft.json', saved);
 const reopened = projectFromText(saved);
 if (reopened.layers[2].opacity !== 1 / 3 || reopened.layers[0].mode !== 'normal') throw Error('Draft did not round trip.');

 // 6. Independent verification record, recomputed from the saved packages.
 const verify = ['package,background,errorA,errorB,green-pixel-00-r,green-pixel-00-g,green-r-minus-g'];
 for (const [tag, pkg] of [['bottom-two', pkgBottom], ['top-two', pkgTop]]) {
  const greenComposite = recompose(pkg, bgGreen);
  const px = greenComposite.data;
  verify.push([tag, 'A/B measured', pkg.errors.A, pkg.errors.B, px[0], px[1], px[0] - px[1]].join(','));
 }
 await write('verification.csv', verify.join('\n') + '\n');
 console.log(JSON.stringify(manifest, null, 2));
 console.log('Deliverables written to', OUT);
}
function fractionName(v) {
 const table = [[1 / 192, '1/192'], [5 / 96, '5/96'], [1 / 24, '1/24'], [3 / 64, '3/64'], [1 / 96, '1/96']];
 for (const [value, name] of table) if (Math.abs(value - v) < 1e-15) return name;
 return String(v);
}
function runAdopted(evaluation) {
 const chosen = choosePackage(evaluation, {limits: {A: 1 / 20, B: 3 / 50}});
 return chosen.sizes.join(',') === '1,2' ? 'merge-top-two (partition 1,2)'
  : chosen.sizes.join(',') === '2,1' ? 'merge-bottom-two (partition 2,1)' : `partition ${chosen.sizes.join(',')}`;
}
main().catch(e => {console.error(e); process.exit(1);});
