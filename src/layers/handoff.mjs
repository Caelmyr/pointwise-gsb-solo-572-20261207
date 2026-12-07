// Handoff planning. Visible original layers are split into adjacent
// consecutive groups (no reordering, no dropped or reused layers). A
// single-layer group keeps its real mode and premultiplied pixels; a
// multi-layer group is composited once on full transparency, in original
// order and modes, and handed over as one normal layer carrying the resulting
// float premultiplied image. This is lossy layer merging, never a claim that
// the merged image is an original operation.
import {blank, fromRgba8} from './float.mjs';
import {composeStack, compositeOver, checkMode} from './composite.mjs';

const TOLERANCE = 1e-9;

// All ways to cut n ordered items into 1..k nonempty adjacent groups.
// Represented as arrays of group sizes; total count is 2^(n-1) at most.
export function partitions(n, k) {
 if (!Number.isInteger(n) || n < 1) throw Error('Need at least one visible layer.');
 if (!Number.isInteger(k) || k < 1) throw Error('Group limit must be a positive integer.');
 const out = [];
 // Every subset of the n-1 cut positions defines one adjacent partition.
 for (let mask = 0; mask < (1 << (n - 1)); mask++) {
  const sizes = [];
  let run = 1, cuts = 0;
  for (let i = 0; i < n - 1; i++) {
   if (mask & (1 << i)) {sizes.push(run); run = 1; cuts++;}
   else run++;
  }
  sizes.push(run);
  if (cuts + 1 <= k) out.push(sizes);
 }
 // Deterministic order: fewer groups first, then lexicographic cut pattern.
 return out.sort((a, b) => a.length - b.length || a.join(',').localeCompare(b.join(',')));
}

// Build the handoff groups for one partition of the visible layer list.
export function buildGroups(layers, sizes) {
 let at = 0;
 return sizes.map(size => {
  const members = layers.slice(at, at + size);
  at += size;
  if (members.length === 1) {
   const l = members[0];
   return {layers: [l.id], mode: l.mode, image: l.image};
  }
  const image = composeStack(members[0].image.width, members[0].image.height, members, blank(members[0].image.width, members[0].image.height));
  return {layers: members.map(l => l.id), mode: 'normal', image};
 });
}

// Error metric on the 0..1 working values: per pixel, average the squared
// float difference over its three RGB channels; then average those per-pixel
// means over all pixels. Equivalently: sum over every pixel and RGB channel
// of the squared difference divided by (pixel count * channel count 3).
export function rgbMse(a, b) {
 if (a.width !== b.width || a.height !== b.height) throw Error('Raster dimensions differ.');
 const n = a.width * a.height;
 let sum = 0;
 for (let i = 0; i < n; i++) {
  const j = 4 * i;
  for (let c = 0; c < 3; c++) sum += (a.data[j + c] - b.data[j + c]) ** 2;
 }
 return sum / (n * 3);
}

function playGroups(width, height, groups, background) {
 let acc = background ?? blank(width, height);
 for (const group of groups) acc = compositeOver(acc, group.image, group.mode);
 return acc;
}

// Evaluate every legal adjacent partition against two opaque RGBA8
// backgrounds. Returns the full candidate ledger plus Pareto analysis; the
// system itself adopts one package, the user never chooses cut points.
export function evaluateHandoff(project) {
 const {width, height, job} = project;
 const layers = project.layers.filter(l => l.visible !== false);
 if (!layers.length) throw Error('No visible layers to hand off.');
 if (layers.length > 16) throw Error('At most 16 original layers.');
 if (!job.backgroundA || !job.backgroundB) throw Error('Both opaque backgrounds A and B are required.');
 if (job.limits.A === null || job.limits.B === null) throw Error('Both error hard lines are required.');
 const bgA = fromRgba8(job.backgroundA), bgB = fromRgba8(job.backgroundB);
 const referenceA = composeStack(width, height, layers, bgA);
 const referenceB = composeStack(width, height, layers, bgB);
 const candidates = [];
 for (const sizes of partitions(layers.length, job.K)) {
  const groups = buildGroups(layers, sizes);
  const errorA = rgbMse(referenceA, playGroups(width, height, groups, bgA));
  const errorB = rgbMse(referenceB, playGroups(width, height, groups, bgB));
  candidates.push({sizes, groups, errorA, errorB,
   feasible: errorA <= job.limits.A + TOLERANCE && errorB <= job.limits.B + TOLERANCE});
 }
 const feasible = candidates.filter(c => c.feasible);
 // Double-error non-dominated set among feasible candidates.
 const pareto = feasible.filter(c => !feasible.some(o => o !== c &&
  o.errorA <= c.errorA + TOLERANCE && o.errorB <= c.errorB + TOLERANCE &&
  (o.errorA < c.errorA - TOLERANCE || o.errorB < c.errorB - TOLERANCE)));
 return {candidates, feasible, pareto,
  reference: {A: referenceA, B: referenceB}, layerIds: layers.map(l => l.id)};
}

// Deterministic autonomous adoption from the non-dominated set: minimise the
// worst normalised overrun, then total normalised error, then fewer groups,
// then the lexicographically smallest cut pattern. Same inputs always pick
// the same package.
export function choosePackage(evaluation, job) {
 const {pareto} = evaluation;
 if (!pareto.length) return null;
 const normA = c => c.errorA / (job.limits.A || Number.MIN_VALUE);
 const normB = c => c.errorB / (job.limits.B || Number.MIN_VALUE);
 const rank = c => [
  Math.max(normA(c), normB(c)),
  normA(c) + normB(c),
  c.sizes.length,
  c.sizes.join(',')
 ];
 return pareto.reduce((best, c) => {
  const a = rank(best), b = rank(c);
  for (let i = 0; i < a.length; i++) {
   if (b[i] < a[i]) return c;
   if (b[i] > a[i]) return best;
  }
  return best;
 });
}

export function runHandoff(project) {
 const evaluation = evaluateHandoff(project);
 const chosen = choosePackage(evaluation, project.job);
 return {evaluation, chosen,
  status: chosen ? 'adopted' : 'no-solution'};
}

// Recompute the exact errors of an already built package against a project,
// used to verify payloads independently and to prove conflicts honestly.
export function verifyPackageErrors(project, pkg) {
 const layers = project.layers.filter(l => l.visible !== false);
 const bgA = fromRgba8(project.job.backgroundA), bgB = fromRgba8(project.job.backgroundB);
 const refA = composeStack(project.width, project.height, layers, bgA);
 const refB = composeStack(project.width, project.height, layers, bgB);
 const groups = pkg.groups.map(g => ({mode: checkMode(g.mode), image: g.image}));
 return {errorA: rgbMse(refA, playGroups(project.width, project.height, groups, bgA)),
  errorB: rgbMse(refB, playGroups(project.width, project.height, groups, bgB))};
}
