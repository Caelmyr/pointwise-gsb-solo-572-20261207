// Layer project model: stable layer numbers, visibility, 0..1 opacity and
// normal/multiply mode. Layers are ordered bottom to top. Each layer keeps its
// straight RGBA8 source pixels; premultiplied working pixels are derived from
// them and never quantised after compositing.
import {raster} from '../pixels/raster.mjs';
import {fromRgba8, MAX_SIDE} from './float.mjs';
import {checkMode, composeStack} from './composite.mjs';

export const MAX_LAYERS = 16;
export const PROJECT_VERSION = 'Tile Weft Layers/1';

function checkImage(image) {
 const checked = raster(image.width, image.height, image.data);
 if (Math.max(checked.width, checked.height) > MAX_SIDE) throw Error(`Layer images must be at most ${MAX_SIDE} px on the longest edge.`);
 return checked;
}

function derive(layer) {
 return {...layer, image: fromRgba8(layer.source, layer.opacity)};
}

export function createProject(width, height) {
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || Math.max(width, height) > MAX_SIDE) throw Error(`Project dimensions must be 1..${MAX_SIDE}.`);
 return {version: PROJECT_VERSION, width, height, seq: 0, layers: [], undo: [], redo: [],
  job: {K: 1, limits: {A: null, B: null}, backgroundA: null, backgroundB: null, lastPackage: null, lastReport: null}};
}

// Build a same-size layer from an actual RGBA8 raster (imported PNG or the
// current quilt canvas).
export function addLayer(project, image, options = {}) {
 if (project.layers.length >= MAX_LAYERS) throw Error(`At most ${MAX_LAYERS} layers per project.`);
 const checked = checkImage(image);
 if (checked.width !== project.width || checked.height !== project.height) throw Error('Every layer must match the project dimensions.');
 const base = {id: project.seq, name: options.name ?? `Layer ${project.seq}`, source: checked,
  opacity: options.opacity ?? 1, mode: options.mode ?? 'normal', visible: options.visible ?? true};
 if (!Number.isFinite(base.opacity) || base.opacity < 0 || base.opacity > 1) throw Error('Layer opacity must be in 0..1.');
 checkMode(base.mode);
 const layer = derive(base);
 return {...project, seq: project.seq + 1, layers: [...project.layers, layer],
  undo: [...project.undo, snapshot(project)], redo: []};
}

function snapshot(project) {
 return {seq: project.seq, layers: structuredClone(project.layers.map(({image, ...rest}) => rest)),
  job: structuredClone({...project.job, lastPackage: null, lastReport: null})};
}

// History snapshots carry the same shape as projects minus their own history;
// strip derived float images so the archive only keeps RGBA8 sources.
function serialiseHistory(history) {
 return (history ?? []).map(snap => ({
  seq: snap.seq,
  layers: snap.layers.map(({image, ...rest}) => structuredClone(rest)),
  job: structuredClone({...snap.job, lastPackage: null, lastReport: null})
 }));
}
function restoreHistory(history) {
 return (history ?? []).map(snap => ({
  seq: snap.seq,
  layers: snap.layers.map(l => derive({...l, source: raster(l.source.width, l.source.height, l.source.data)})),
  job: snap.job
 }));
}

function restore(project, snap) {
 return {...project, seq: snap.seq, layers: snap.layers.map(derive),
  job: {...project.job, ...snap.job, lastPackage: project.job.lastPackage, lastReport: project.job.lastReport}, redo: []};
}

export function undoLayer(project) {
 if (!project.undo.length) throw Error('No layer edit to undo.');
 const snap = project.undo[project.undo.length - 1];
 const current = snapshot(project);
 return {...restore(project, snap), redo: [...project.redo, current]};
}

export function redoLayer(project) {
 if (!project.redo.length) throw Error('No layer edit to redo.');
 const snap = project.redo[project.redo.length - 1];
 const current = snapshot(project);
 const restored = restore(project, snap);
 return {...restored, undo: [...restored.undo, current]};
}

function edit(project, id, fn) {
 const index = project.layers.findIndex(l => l.id === id);
 if (index < 0) throw Error('Unknown layer number.');
 const before = project.layers[index], after = fn(structuredClone(before));
 const layers = project.layers.map((l, i) => i === index ? derive({...after, source: raster(after.source.width, after.source.height, after.source.data)}) : l);
 return {...project, layers, undo: [...project.undo, snapshot(project)], redo: []};
}

export function setVisible(project, id, visible) {
 return edit(project, id, l => ({...l, visible: Boolean(visible)}));
}

export function setOpacity(project, id, opacity) {
 if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw Error('Layer opacity must be in 0..1.');
 return edit(project, id, l => ({...l, opacity}));
}

export function setMode(project, id, mode) {
 checkMode(mode);
 return edit(project, id, l => ({...l, mode}));
}

export function renameLayer(project, id, name) {
 if (typeof name !== 'string' || !name.trim() || name.length > 80) throw Error('Layer name required.');
 return edit(project, id, l => ({...l, name}));
}

// Replace one source RGBA8 pixel; premultiplied working pixels follow.
export function setLayerPixel(project, id, x, y, rgba) {
 return edit(project, id, l => {
  if (rgba.length !== 4 || rgba.some(v => !Number.isInteger(v) || v < 0 || v > 255)) throw Error('RGBA8 pixel required.');
  const source = raster(l.source.width, l.source.height, l.source.data);
  const i = 4 * (y * source.width + x);
  if (i < 0 || i >= source.data.length) throw Error('Pixel outside layer.');
  source.data.splice(i, 4, ...rgba);
  return {...l, source};
 });
}

function move(project, from, to) {
 if (from < 0 || from >= project.layers.length || to < 0 || to >= project.layers.length) throw Error('Layer position outside stack.');
 const layers = [...project.layers];
 const [layer] = layers.splice(from, 1);
 layers.splice(to, 0, layer);
 return {...project, layers, undo: [...project.undo, snapshot(project)], redo: []};
}

export function moveUp(project, id) { // toward the top (later compositing)
 const i = project.layers.findIndex(l => l.id === id);
 return i === project.layers.length - 1 ? project : move(project, i, i + 1);
}

export function moveDown(project, id) {
 const i = project.layers.findIndex(l => l.id === id);
 return i <= 0 ? project : move(project, i, i - 1);
}

export function removeLayer(project, id) {
 const layers = project.layers.filter(l => l.id !== id);
 if (layers.length === project.layers.length) throw Error('Unknown layer number.');
 return {...project, layers, undo: [...project.undo, snapshot(project)], redo: []};
}

export function visibleLayers(project) {
 return project.layers.filter(l => l.visible !== false);
}

// True floating point composite of the current visible stack over either a
// premultiplied background or full transparency.
export function preview(project, background = null) {
 return composeStack(project.width, project.height, project.layers, background);
}

export function setJobInputs(project, inputs) {
 const job = structuredClone(project.job);
 if (inputs.K !== undefined) {
  if (!Number.isInteger(inputs.K) || inputs.K < 1 || inputs.K > MAX_LAYERS) throw Error(`Handed layer limit K must be an integer 1..${MAX_LAYERS}.`);
  job.K = inputs.K;
 }
 for (const key of ['A', 'B']) {
  if (inputs.limits && inputs.limits[key] !== undefined) {
   const v = inputs.limits[key];
   if (v !== null && (!Number.isFinite(v) || v < 0)) throw Error('Error limits must be non-negative finite numbers.');
   job.limits[key] = v;
  }
  const bg = inputs[`background${key}`];
  if (bg !== undefined) {
   if (bg === null) {job[`background${key}`] = null; continue;}
   const checked = checkImage(bg);
   if (checked.width !== project.width || checked.height !== project.height) throw Error('Background must match project dimensions.');
   if (checked.data.some((v, i) => i % 4 === 3 && v !== 255)) throw Error(`Background ${key} must be an opaque RGBA8 image.`);
   job[`background${key}`] = checked;
  }
 }
 return {...project, job};
}

// Serialise without derived float images (they rebuild deterministically).
export function packProject(project) {
 const state = {version: PROJECT_VERSION, width: project.width, height: project.height, seq: project.seq,
  layers: project.layers.map(({image, ...rest}) => structuredClone(rest)),
  undo: serialiseHistory(project.undo), redo: serialiseHistory(project.redo),
  job: structuredClone({...project.job, lastPackage: null, lastReport: null})};
 return {format: PROJECT_VERSION, state};
}

export function parseProject(raw) {
 const state = raw?.format === PROJECT_VERSION ? raw.state : raw;
 if (!state || state.version !== PROJECT_VERSION) throw Error('Not a Tile Weft layer project.');
 const project = createProject(state.width, state.height);
 const rebuilt = {...project, seq: state.seq,
  layers: state.layers.map(l => derive({...l, source: raster(l.source.width, l.source.height, l.source.data)})),
  undo: restoreHistory(state.undo), redo: restoreHistory(state.redo),
  job: {K: state.job?.K ?? 1, limits: {A: state.job?.limits?.A ?? null, B: state.job?.limits?.B ?? null},
   backgroundA: state.job?.backgroundA ? raster(state.job.backgroundA.width, state.job.backgroundA.height, state.job.backgroundA.data) : null,
   backgroundB: state.job?.backgroundB ? raster(state.job.backgroundB.width, state.job.backgroundB.height, state.job.backgroundB.data) : null,
   lastPackage: null, lastReport: null}};
 if (rebuilt.layers.length > MAX_LAYERS) throw Error(`At most ${MAX_LAYERS} layers per project.`);
 return rebuilt;
}

// Serialise without derived float images (they rebuild deterministically).
