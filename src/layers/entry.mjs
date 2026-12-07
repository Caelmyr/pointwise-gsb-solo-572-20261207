import {createProject, addLayer, setOpacity, setMode, setVisible, moveUp, moveDown, removeLayer,
 setLayerPixel, undoLayer, redoLayer, preview, setJobInputs, MAX_LAYERS} from './project.mjs';
import {runHandoff} from './handoff.mjs';
import {buildPackage, validatePackage, packagePNG, parsePackage} from './package.mjs';
import {toRgba8, fromRgba8} from './float.mjs';
import {projectJSON, projectFromText} from './archive.mjs';
import {decodePlatformPNG, encodePNG} from '../archive/png.mjs';
import {raster} from '../pixels/raster.mjs';

const $ = id => document.getElementById(id);
let project = createProject(2, 2);
let evaluation = null;          // current trial over the current draft
let adopted = null;             // current adopted package (runtime form)
let adoptedCandidate = null;
let alternative = null;         // the other non-dominated package, baked on demand
let previousPackage = null;     // last actually delivered artifact, kept on no-solution
let bgImages = {A: null, B: null};

function download(name, content, type) {
 const url = URL.createObjectURL(new Blob([content], {type})), a = document.createElement('a');
 a.href = url; a.download = name; a.click();
 setTimeout(() => URL.revokeObjectURL(url), 500);
}
function show(canvas, image) {
 if (!image) {canvas.width = 2; canvas.height = 2; canvas.getContext('2d').clearRect(0, 0, 2, 2); return;}
 canvas.width = image.width; canvas.height = image.height;
 const rgba = image.data instanceof Uint8ClampedArray ? image : toRgba8(image);
 canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(rgba.data), rgba.width, rgba.height), 0, 0);
}
function safely(fn) {try {fn(); $('error').textContent = '';} catch (e) {$('error').textContent = e.message;}}
function currentJobInputs() {
 return {K: Number($('K').value), limits: {A: Number($('limA').value), B: Number($('limB').value)},
  backgroundA: bgImages.A, backgroundB: bgImages.B};
}
function refresh() {
 $('layer-count').textContent = `${project.layers.length}/${MAX_LAYERS}`;
 $('status').textContent = `${project.layers.length} layers · ${project.layers.filter(l => l.visible !== false).length} visible · ${project.width}×${project.height}`;
 renderLayers();
 show($('preview-transparent'), preview(project, null));
 show($('preview-A'), bgImages.A ? preview(project, fromRgba8(bgImages.A)) : null);
 show($('preview-B'), bgImages.B ? preview(project, fromRgba8(bgImages.B)) : null);
 $('bg-status').textContent = bgImages.A && bgImages.B ? 'Both opaque backgrounds loaded.' : 'Load both opaque backgrounds before handoff.';
 // A delivered package stays viewable, but editing layers or backgrounds
 // invalidates its error evidence for the current draft.
 if (adopted && adoptedFingerprint !== fingerprint()) {
  $('package-view').textContent = JSON.stringify({notice: 'The delivered package below predates the current edits; its error evidence applies to the earlier stack, not this draft. Re-run the handoff for a current package.', deliveredAt: adoptedFingerprint, currentDraft: fingerprint()}, null, 2);
 }
}
function fingerprint() {
 return JSON.stringify({layers: project.layers.map(l => ({id: l.id, opacity: l.opacity, mode: l.mode, visible: l.visible, source: l.source.data})),
  K: project.job.K, limits: project.job.limits,
  bgA: project.job.backgroundA?.data, bgB: project.job.backgroundB?.data});
}
let adoptedFingerprint = null;
function renderLayers() {
 const list = $('layer-list');
 list.replaceChildren(...project.layers.map((l, i) => {
  const row = document.createElement('div');
  row.className = 'layer-row';
  const head = document.createElement('div');
  head.innerHTML = `<b>#${l.id} ${l.name}</b> <span class="quiet-inline">${l.mode} · opacity ${l.opacity}</span>`;
  const vis = document.createElement('label');
  vis.className = 'inline';
  vis.innerHTML = `visible <input type="checkbox" ${l.visible !== false ? 'checked' : ''}>`;
  vis.querySelector('input').onchange = e => safely(() => {project = setVisible(project, l.id, e.target.checked); refresh();});
  const mode = document.createElement('select');
  for (const m of ['normal', 'multiply']) {const o = document.createElement('option'); o.value = m; o.textContent = m; if (l.mode === m) o.selected = true; mode.append(o);}
  mode.onchange = e => safely(() => {project = setMode(project, l.id, e.target.value); refresh();});
  const op = document.createElement('input');
  op.type = 'number'; op.min = '0'; op.max = '1'; op.step = 'any'; op.value = l.opacity;
  op.onchange = e => safely(() => {project = setOpacity(project, l.id, Number(e.target.value)); refresh();});
  const buttons = document.createElement('div');
  buttons.className = 'mini-buttons';
  for (const [label, fn, disabled] of [['up', () => moveUp(project, l.id), i === project.layers.length - 1],
   ['down', () => moveDown(project, l.id), i === 0], ['remove', () => removeLayer(project, l.id), false]]) {
   const b = document.createElement('button'); b.textContent = label; b.disabled = disabled;
   b.onclick = () => safely(() => {project = fn(); refresh();});
   buttons.append(b);
  }
  row.append(head, vis, mode, op, buttons);
  return row;
 }));
}

async function readPNG(file) {
 const image = await decodePlatformPNG(new Uint8Array(await file.arrayBuffer()));
 return raster(image.width, image.height, image.data);
}

$('new-project').onclick = () => safely(() => {
 const w = Number($('pw').value), h = Number($('ph').value);
 project = createProject(w, h); evaluation = null; adopted = null; alternative = null;
 bgImages = {A: null, B: null}; refresh();
});
$('import-layer').onchange = async e => safely(async () => {
 const image = await readPNG(e.target.files[0]);
 project = addLayer(project, image, {name: e.target.files[0].name.slice(0, 80)}); refresh();
 e.target.value = '';
});
$('import-quilt').onchange = async e => safely(async () => {
 const image = await readPNG(e.target.files[0]);
 project = addLayer(project, image, {name: `quilt-${e.target.files[0].name}`.slice(0, 80)}); refresh();
 e.target.value = '';
});
$('open-project').onchange = async e => safely(async () => {
 project = projectFromText(await e.target.files[0].text());
 evaluation = null; adopted = null; alternative = null; previousPackage = null; adoptedFingerprint = null;
 bgImages = {A: null, B: null}; refresh(); e.target.value = '';
});
for (const key of ['A', 'B']) $('bg' + key).onchange = async e => safely(async () => {
 bgImages[key] = await readPNG(e.target.files[0]);
 project = setJobInputs(project, currentJobInputs()); refresh(); e.target.value = '';
});
$('K').onchange = () => safely(() => {project = setJobInputs(project, currentJobInputs());});
$('limA').onchange = () => safely(() => {project = setJobInputs(project, currentJobInputs());});
$('limB').onchange = () => safely(() => {project = setJobInputs(project, currentJobInputs());});

$('analyze').onclick = () => safely(() => {
 project = setJobInputs(project, currentJobInputs());
 const run = runHandoff(project);
 evaluation = run.evaluation;
 $('ledger').textContent = JSON.stringify({
  status: run.status,
  candidates: evaluation.candidates.map(c => ({partition: c.sizes.join(','), groups: c.groups.length,
   errorA: c.errorA, errorB: c.errorB, feasible: c.feasible})),
  nonDominated: evaluation.pareto.map(c => c.sizes.join(',')),
  adopted: run.chosen ? run.chosen.sizes.join(',') : null
 }, null, 2);
 if (run.status === 'no-solution') $('error').textContent = 'No legal group meets both hard lines; the previous delivered package is retained and the preview is not treated as delivered.';
});

$('adopt').onclick = () => safely(() => {
 project = setJobInputs(project, currentJobInputs());
 const run = runHandoff(project);
 if (!run.chosen) throw Error('No feasible package under these hard lines; nothing is adopted.');
 const pkg = validatePackage(buildPackage(project, run.chosen));
 if (adopted) previousPackage = adopted;      // keep the prior actual artifact
 adopted = pkg; adoptedCandidate = run.chosen;
 adoptedFingerprint = fingerprint();
 evaluation = run.evaluation;
 const alt = run.evaluation.pareto.find(c => c !== run.chosen);
 alternative = alt ? validatePackage(buildPackage(project, alt)) : null;
 $('save-package').disabled = false;
 $('save-alt').disabled = !alternative;
 renderPackageView(pkg, 'AUTONOMOUSLY ADOPTED');
});

$('bake-alt').onclick = () => safely(() => {
 if (!alternative) throw Error('No alternative non-dominated package exists for the current inputs.');
 download('tile-weft-handoff-alternative.json', JSON.stringify(alternative.raw, null, 2), 'application/json');
});

function renderPackageView(pkg, title) {
 $('package-view').textContent = JSON.stringify({
  title, format: pkg.raw.format, width: pkg.width, height: pkg.height,
  groups: pkg.groups.map(g => ({index: g.index, mode: g.mode, sourceLayers: g.sourceLayers,
   premultipliedSample: Array.from(g.image.data.slice(0, 4))})),
  evidence: pkg.evidence, errors: pkg.errors
 }, null, 2);
}
$('view-old').onclick = () => safely(() => {
 if (!previousPackage && !adopted) throw Error('No delivered package yet.');
 renderPackageView(previousPackage ?? adopted, previousPackage ? 'PREVIOUS DELIVERED PACKAGE' : 'CURRENT PACKAGE');
});
$('save-package').onclick = () => safely(() => {
 if (!adopted) throw Error('Adopt a package first.');
 download('tile-weft-handoff.json', JSON.stringify(adopted.raw, null, 2), 'application/json');
});
$('save-alt').onclick = () => safely(() => {
 if (!alternative) throw Error('No alternative package.');
 download('tile-weft-handoff-alternative.json', JSON.stringify(alternative.raw, null, 2), 'application/json');
});
$('undo').onclick = () => safely(() => {project = undoLayer(project); refresh();});
$('redo').onclick = () => safely(() => {project = redoLayer(project); refresh();});
$('px-apply').onclick = () => safely(() => {
 const id = Number($('px-layer').value);
 if (!project.layers.some(l => l.id === id)) throw Error('Unknown target layer number.');
 const rgba = [Number($('px-r').value), Number($('px-g').value), Number($('px-b').value), Number($('px-a').value)];
 project = setLayerPixel(project, id, Number($('px-x').value), Number($('px-y').value), rgba);
 refresh();
});
$('save-project').onclick = () => safely(() => download('tile-weft-layers-project.json', projectJSON(project), 'application/json'));
for (const key of ['A', 'B']) $('png-' + key).onclick = () => safely(() => {
 if (!bgImages[key]) throw Error(`Background ${key} is not loaded.`);
 const image = preview(project, fromRgba8(bgImages[key]));
 download(`tile-weft-on-${key}.png`, encodePNG(toRgba8(image)), 'image/png');
});
refresh();
