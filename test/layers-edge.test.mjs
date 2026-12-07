import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject, addLayer, setOpacity, setVisible, setJobInputs, MAX_LAYERS, preview} from '../src/layers/project.mjs';
import {partitions, evaluateHandoff, runHandoff} from '../src/layers/handoff.mjs';
import {buildPackage, validatePackage} from '../src/layers/package.mjs';
import {fromRgba8, blank, toRgba8, floatRaster} from '../src/layers/float.mjs';
import {solid, raster} from '../src/pixels/raster.mjs';

const close = (a, b, e = 1e-12) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);

test('edge / transparent source pixels keep zero premultiplied RGB through composites', () => {
 const img = solid(2, 2, [0, 0, 0, 0]);
 const f = fromRgba8(img, 1);
 assert.deepEqual(Array.from(f.data), new Array(16).fill(0));
 const two = addLayer(addLayer(createProject(2, 2), img), solid(2, 2, [10, 20, 30, 0]));
 const out = preview(two, null);
 assert.ok(out.data.every(v => v === 0));
 // Export of an all-transparent composite is all zero bytes.
 assert.deepEqual([...toRgba8(out).data], new Array(16).fill(0));
});
test('edge / zero opacity layer contributes nothing but still occupies a handoff slot', () => {
 let p = createProject(2, 2);
 p = addLayer(p, solid(2, 2, [255, 0, 0, 255]));
 p = addLayer(p, solid(2, 2, [0, 255, 0, 255]));
 p = setOpacity(p, 1, 0);
 const out = preview(p, null);
 close(out.data[1], 0); // no green
 p = setJobInputs(p, {K: 1, limits: {A: 1, B: 1}, backgroundA: solid(2, 2), backgroundB: solid(2, 2)});
 const ev = evaluateHandoff(p);
 // Two visible layers (even if one is fully transparent) cannot share one
 // group when K=1 unless merged; the single group is the all-merge partition.
 assert.deepEqual(ev.candidates[0].sizes, [2]);
});
test('edge / hidden layers are excluded from handoff partitions entirely', () => {
 let p = createProject(2, 2);
 p = addLayer(p, solid(2, 2, [255, 0, 0, 255]));
 p = addLayer(p, solid(2, 2, [0, 255, 0, 255]));
 p = setVisible(p, 0, false);
 p = setJobInputs(p, {K: 4, limits: {A: 1, B: 1}, backgroundA: solid(2, 2), backgroundB: solid(2, 2)});
 const ev = evaluateHandoff(p);
 assert.deepEqual(ev.layerIds, [1]);
 assert.deepEqual(ev.candidates.map(c => c.sizes), [[1]]);
});
test('edge / full 16 layer stack enumerates every adjacent partition within budget', () => {
 const all = partitions(16, 16);
 assert.equal(all.length, 32768);
 assert.ok(all.every(s => s.reduce((n, v) => n + v, 0) === 16));
 const limited = partitions(16, 3);
 assert.ok(limited.every(s => s.length <= 3));
 assert.ok(limited.length < all.length);
});
test('edge / no-solution run returns null and leaves the caller to keep the prior package', () => {
 let p = createProject(2, 2);
 p = addLayer(p, solid(2, 2, [255, 0, 0, 255]), {opacity: 0.5, mode: 'multiply'});
 p = addLayer(p, solid(2, 2, [0, 0, 255, 255]), {opacity: 0.5, mode: 'multiply'});
 p = setJobInputs(p, {K: 1, limits: {A: 1e-12, B: 1e-12},
  backgroundA: solid(2, 2, [255, 255, 255, 255]), backgroundB: solid(2, 2, [0, 0, 0, 255])});
 const run = runHandoff(p);
 assert.equal(run.status, 'no-solution');
 assert.equal(run.chosen, null);
 assert.ok(run.evaluation.candidates.length >= 1);
 // The previously built package object is untouched by the failed trial.
 const feasible = createProject(2, 2);
 let q = addLayer(feasible, solid(2, 2, [255, 0, 0, 255]));
 q = setJobInputs(q, {K: 1, limits: {A: 1, B: 1}, backgroundA: solid(2, 2), backgroundB: solid(2, 2)});
 const pkg = validatePackage(buildPackage(q, runHandoff(q).evaluation.candidates[0]));
 const before = JSON.stringify(pkg.raw);
 runHandoff(p);
 assert.equal(JSON.stringify(pkg.raw), before);
});
test('edge / 128px longest edge project composites and hands off', () => {
 let p = createProject(128, 64);
 p = addLayer(p, raster(128, 64, new Uint8ClampedArray(128 * 64 * 4).fill(255)));
 p = setJobInputs(p, {K: 1, limits: {A: 1, B: 1},
  backgroundA: solid(128, 64, [255, 255, 255, 255]), backgroundB: solid(128, 64, [0, 0, 0, 255])});
 const ev = evaluateHandoff(p);
 assert.equal(ev.candidates[0].groups[0].image.width, 128);
 assert.equal(ev.candidates[0].groups[0].image.height, 64);
});
test('edge / opaque background requirement rejects alpha below 255', () => {
 const p = addLayer(createProject(2, 2), solid(2, 2));
 const translucent = solid(2, 2, [10, 10, 10, 200]);
 assert.throws(() => setJobInputs(p, {backgroundA: translucent}));
});
