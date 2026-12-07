import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';
import {parsePackage, recompose, packagePNG} from '../src/layers/package.mjs';
import {evaluatePixel} from '../src/layers/receiver.mjs';
import {projectFromText} from '../src/layers/archive.mjs';
import {decodePNG} from '../src/archive/png.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const deliver = name => join(root, 'deliverables', name);
const read = name => readFile(deliver(name));
const close = (a, b, e = 1e-12) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);

test('deliverables / real source and background PNGs are independent RGBA8 files', async () => {
 for (const name of ['source-red', 'source-yellow', 'source-blue', 'background-A-red', 'background-B-blue', 'background-green']) {
  const img = decodePNG(await read(name + '.png'));
  assert.equal(img.width, 2);
  assert.equal(img.height, 2);
  assert.ok(img.data.every((v, i) => i % 4 === 3 ? v === 255 : Number.isInteger(v)));
 }
});
test('deliverables / both non-dominated packages validate standalone with real float pixels', async () => {
 for (const name of ['handoff-merge-bottom-two', 'handoff-merge-top-two']) {
  const pkg = parsePackage(await read(name + '.json'));
  assert.equal(pkg.width, 2);
  assert.equal(pkg.groups.length, 2);
  assert.ok(pkg.groups[0].image.data.some(v => v > 0 && v < 1));
  assert.deepEqual(pkg.evidence.visibleLayerOrder, [0, 1, 2]);
 }
});
test('deliverables / recorded errors match the exact calibration fractions', async () => {
 const bottom = parsePackage(await read('handoff-merge-bottom-two.json'));
 const top = parsePackage(await read('handoff-merge-top-two.json'));
 close(bottom.errors.A, 1 / 192); close(bottom.errors.B, 5 / 96);
 close(top.errors.A, 1 / 24); close(top.errors.B, 3 / 64);
});
test('deliverables / output PNGs exist for each package on each background', async () => {
 for (const tag of ['bottom-two', 'top-two']) for (const bg of ['A', 'B', 'green']) {
  const img = decodePNG(await read(`output-${tag}-on-${bg}.png`));
  assert.equal(img.width * img.height, 4);
 }
});
test('deliverables / green re-background use gives the two opposite signed verdicts', async () => {
 const green = decodePNG(await read('background-green.png'));
 const bottom = parsePackage(await read('handoff-merge-bottom-two.json'));
 const top = parsePackage(await read('handoff-merge-top-two.json'));
 const vb = evaluatePixel(bottom, green, 0, 0, 1 / 16);
 const vt = evaluatePixel(top, green, 0, 0, 1 / 16);
 assert.equal(vb.usable, true); close(vb.redMinusGreen, 1 / 8);
 assert.equal(vt.usable, false); close(vt.redMinusGreen, -1 / 8);
});
test('deliverables / editable draft reopens and keeps the post-delivery layer edits', async () => {
 const draft = projectFromText(await read('editable-project-draft.json'));
 assert.equal(draft.layers.length, 3);
 assert.equal(draft.layers[2].opacity, 1 / 3);
 assert.equal(draft.layers[0].mode, 'normal');
});
test('deliverables / receiver needs no sender sources: package plus background alone renders', async () => {
 const green = decodePNG(await read('background-green.png'));
 const bottom = parsePackage(await read('handoff-merge-bottom-two.json'));
 const png = packagePNG(bottom, green);
 const img = decodePNG(png);
 assert.equal(img.data[0], Math.round(3 / 8 * 255));
 assert.equal(img.data[1], Math.round(1 / 4 * 255));
});
