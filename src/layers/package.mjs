// Independent handoff package format. A package stores size, group order,
// per-group mode and the REAL float premultiplied RGBA pixels of every group.
// It is self-contained: a receiver never needs the sender's source PNGs,
// hidden original layers, the source project or any compositing cache.
import {floatFromJSON, floatToJSON, toRgba8, fromRgba8} from './float.mjs';
import {checkMode, compositeOver} from './composite.mjs';
import {encodePNG} from '../archive/png.mjs';

export const PACKAGE_VERSION = 'Tile Weft Handoff/1';

function stamp(text) {
 let h = 2166136261;
 for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619) >>> 0;
 return h.toString(16).padStart(8, '0');
}

// Build a package from a chosen handoff candidate. evidence records the
// original layer numbers inside each group so the merge stays traceable.
export function buildPackage(project, candidate, report = {}) {
 const groups = candidate.groups.map((g, i) => ({
  index: i,
  mode: g.mode,
  sourceLayers: g.layers,
  image: floatToJSON(g.image)
 }));
 const payload = {
  format: PACKAGE_VERSION,
  width: project.width,
  height: project.height,
  groups,
  evidence: {
   projectLayerOrder: project.layers.map(l => l.id),
   visibleLayerOrder: project.layers.filter(l => l.visible !== false).map(l => l.id),
   partition: candidate.sizes,
   merged: candidate.groups.map((g, i) => ({group: i, sourceLayers: g.layers, lossyMerge: g.layers.length > 1})),
   note: 'Multi-layer groups are lossy merges composited on full transparency; they are not original operations.'
  },
  errors: {A: report.errorA ?? candidate.errorA, B: report.errorB ?? candidate.errorB,
   limits: structuredClone(project.job.limits), tolerance: 1e-9}
 };
 return {...payload, stamp: stamp(JSON.stringify({...payload, stamp: undefined}))};
}

export function validatePackage(raw) {
 if (!raw || typeof raw !== 'object') throw Error('Package payload missing.');
 // Already-parsed runtime form: trust it once its embedded raw payload
 // re-validates, then return it unchanged so revalidation stays idempotent.
 if (raw.raw && Array.isArray(raw.groups) && raw.groups.every(g => g.image?.data)) {
  validatePackage(raw.raw);
  return raw;
 }
 const {stamp: hash, ...payload} = raw;
 if (payload.format !== PACKAGE_VERSION) throw Error('Unknown handoff package format.');
 if (hash !== stamp(JSON.stringify({...payload, stamp: undefined}))) throw Error('Package stamp differs: payload was tampered with.');
 const {width, height, groups} = payload;
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 128 || height > 128) throw Error('Invalid package dimensions.');
 if (!Array.isArray(groups) || !groups.length || groups.length > 16) throw Error('Package must carry 1..16 groups.');
 const runtime = groups.map((g, i) => {
  if (g.index !== i) throw Error('Group order is not contiguous.');
  const mode = checkMode(g.mode);
  const image = floatFromJSON(g.image);
  if (image.width !== width || image.height !== height) throw Error('Every group must cover the full package size.');
  if (!Array.isArray(g.sourceLayers) || !g.sourceLayers.length) throw Error('Group needs original layer evidence.');
  // floatFromJSON already enforced finite numbers, 0 <= RGB <= alpha <= 1
  // and zero premultiplied RGB at alpha 0. Re-state the check explicitly.
  for (let p = 0; p < image.data.length; p += 4) {
   const a = image.data[p + 3];
   for (let c = 0; c < 3; c++) {
    const v = image.data[p + c];
    if (!(v >= 0 && v <= a && a <= 1)) throw Error('Package pixels violate 0 <= RGB <= alpha <= 1.');
   }
   if (a === 0 && (image.data[p] || image.data[p + 1] || image.data[p + 2])) throw Error('Transparent pixel carries invalid RGB.');
  }
  return {index: i, mode, sourceLayers: g.sourceLayers, image};
 });
 // Evidence must describe an ordered partition of the visible layers with no
 // reordering, gaps or reuse.
 const evidence = payload.evidence;
 if (!evidence || !Array.isArray(evidence.visibleLayerOrder) || !Array.isArray(evidence.partition)) throw Error('Partition evidence missing.');
 const flat = runtime.flatMap(g => g.sourceLayers);
 if (flat.length !== evidence.visibleLayerOrder.length || flat.some((id, i) => id !== evidence.visibleLayerOrder[i])) throw Error('Groups do not form an ordered partition of the visible layers.');
 if (evidence.partition.length !== groups.length || evidence.partition.reduce((s, v) => s + v, 0) !== flat.length) throw Error('Partition sizes do not match the groups.');
 // Runtime form keeps the ORIGINAL payload (with its stamp) untouched and
 // exposes parsed float images separately, so re-validation stays stable.
 return {raw, width, height, groups: runtime, evidence, errors: payload.errors ?? null};
}

// Parse and validate an untrusted JSON text.
export function parsePackage(text) {
 let raw;
 try {raw = JSON.parse(text);} catch {throw Error('Package is not valid JSON.');}
 return validatePackage(raw);
}

// Play the package groups bottom to top over an opaque RGBA8 background using
// each group's own stored mode. Returns the float premultiplied composite.
export function recompose(pkg, backgroundImage) {
 const p = validatePackage(pkg);
 const bg = fromRgba8(backgroundImage);
 if (bg.width !== p.width || bg.height !== p.height) throw Error('Background size does not match the package.');
 if (backgroundImage.data.some((v, i) => i % 4 === 3 && v !== 255)) throw Error('Replacement background must be opaque.');
 let acc = bg;
 for (const group of p.groups) acc = compositeOver(acc, group.image, group.mode);
 return acc;
}

// Independently generate a real RGBA8 PNG for the package on a background.
// Unpremultiply and scale to 255 only at export; alpha 0 stays all zero.
export function packagePNG(pkg, backgroundImage) {
 return encodePNG(toRgba8(recompose(pkg, backgroundImage)));
}

// PNG of the float composite over full transparency (for inspection only).
export function packageTransparentPNG(pkg) {
 const p = validatePackage(pkg);
 const transparent = {width: p.width, height: p.height,
  data: new Uint8ClampedArray(p.width * p.height * 4)};
 let acc = fromRgba8(transparent);
 for (const group of p.groups) acc = compositeOver(acc, group.image, group.mode);
 return encodePNG(toRgba8(acc));
}
