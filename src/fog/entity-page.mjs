// Tile Weft standalone "place solid entity" entry.
// It opens ONLY a sealed depth product JSON and the user's own opaque object
// PNG, then re-renders the whole image from the product's adopted intervals
// and per-pixel rho/fog colour at the chosen depth. No sender segments, no
// old black-curtain PNGs, no cached verdict are consulted.

import { h, downloadBytes, paintRgbaCanvas } from './dom.mjs';
import { decodePlatformPNG, encodePNG } from '../archive/png.mjs';
import { verifyProduct } from './project.mjs';
import { renderProductFloat, floatToRGBA, pixelRGB } from './render.mjs';
import { FogError } from './model.mjs';
import { FLOAT_EPS } from './model.mjs';

const $ = (id) => document.getElementById(id);
const errorBox = $('entity-error');
const productInfo = $('product-info');
const objectInfo = $('object-info');
const canvas = $('entity-canvas');
const note = $('entity-note');
const verdict = $('verdict');
const readout = $('readout');
const dInput = $('in-d');
const qInput = $('in-q');
const pxInput = $('in-px');
const pyInput = $('in-py');

const state = { product: null, productStamp: null, object: null, objectName: null, lastRgb: null };

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.add('show');
}
function clearError() {
  errorBox.textContent = '';
  errorBox.classList.remove('show');
}
function setVerdict(kind, text) {
  verdict.className = `verdict ${kind}`;
  verdict.textContent = text;
}

function describeProduct(product, stamp) {
  const groups = product.groups.map((g) => `[${g.near}, ${g.far})`).join(' ');
  const bake = product.bake ?? {};
  return `成品校验通过 · 戳 ${stamp ?? '（文件内）'}
尺寸 ${product.width}×${product.height} · 最远端 ${product.depthMax}
采用组区间：${groups}
自主采用策略：${bake.strategy ?? '—'} · 角色 ${bake.role ?? '—'}
绑定原稿 hash：${bake.draftHash ?? '—'}
烘制误差 A=${bake.errors?.a ?? '—'} B=${bake.errors?.b ?? '—'}`;
}

async function loadProductFromBytes(bytes, label) {
  const raw = JSON.parse(new TextDecoder().decode(bytes));
  const product = verifyProduct(raw); // stamp + structure + ranges
  state.product = product;
  state.productStamp = raw.stamp;
  productInfo.textContent = describeProduct(product, raw.stamp) + (label ? `\n来源：${label}` : '');
  dInput.max = String(product.depthMax);
  if (Number(dInput.value) > product.depthMax) dInput.value = String(product.depthMax);
  clearError();
  render();
}

async function loadObjectFromBytes(bytes, name) {
  const image = await decodePlatformPNG(new Uint8Array(bytes));
  if (image.width > 32 || image.height > 32) {
    throw new FogError('object-edge', `物体 PNG 最长边 ${Math.max(image.width, image.height)} 超过 32。`);
  }
  state.object = image;
  state.objectName = name;
  let opaque = true;
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] !== 255) { opaque = false; break; }
  objectInfo.textContent = `物体已装入：${name}\n${image.width}×${image.height} RGBA8 · ${opaque ? '全像素 alpha=255（不透明）' : '含非不透明像素，按不透明物体入口将拒绝'}`;
  if (!opaque) throw new FogError('object-opaque', '物体必须是不透明 PNG（所有像素 alpha=255）。');
  clearError();
  render();
}

$('product-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    await loadProductFromBytes(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (e) {
    state.product = null;
    showError(`成品打开失败：${e.message}`);
    productInfo.textContent = `成品被拒绝：${e.message}`;
    render();
  } finally {
    event.target.value = '';
  }
});

$('object-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    await loadObjectFromBytes(await file.arrayBuffer(), file.name);
  } catch (e) {
    state.object = null;
    showError(`物体装入失败：${e.message}`);
    objectInfo.textContent = `物体被拒绝：${e.message}`;
    render();
  } finally {
    event.target.value = '';
  }
});

async function fetchBytes(rel) {
  const res = await fetch(new URL(rel, document.baseURI));
  if (!res.ok) throw new Error(`HTTP ${res.status} ${rel}`);
  return new Uint8Array(await res.arrayBuffer());
}

$('btn-load-g1').addEventListener('click', async () => {
  try {
    clearError();
    await loadProductFromBytes(
      await fetchBytes('deliverables/fog-proof/products/product-merge-first-two.json'),
      '交付复核件 G1');
    dInput.value = '1.5'; pxInput.value = '0'; pyInput.value = '0'; qInput.value = '0';
    render();
  } catch (e) { showError(e.message); }
});
$('btn-load-g2').addEventListener('click', async () => {
  try {
    clearError();
    await loadProductFromBytes(
      await fetchBytes('deliverables/fog-proof/products/product-keep-first-merge-last-two.json'),
      '交付采用件 G2');
    dInput.value = '1.5'; pxInput.value = '0'; pyInput.value = '0'; qInput.value = '0';
    render();
  } catch (e) { showError(e.message); }
});
$('btn-load-green').addEventListener('click', async () => {
  try {
    clearError();
    await loadObjectFromBytes(await fetchBytes('deliverables/fog-proof/sources/green-object-2x2.png'),
      'green-object-2x2.png（全绿）');
  } catch (e) { showError(e.message); }
});

for (const input of [dInput, qInput, pxInput, pyInput]) {
  input.addEventListener('input', render);
  input.addEventListener('change', render);
}

function paintCanvas(rgb, w, h) {
  const rgba = floatToRGBA(rgb, w, h);
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(rgba.data), w, h), 0, 0);
  note.classList.remove('show');
  note.textContent = '';
}

function render() {
  clearError();
  if (!state.product) {
    state.lastRgb = null;
    canvas.width = 2; canvas.height = 2;
    note.textContent = '待补：请先打开实际深度成品 JSON（或点按交付成品按钮）。';
    note.classList.add('show');
    setVerdict('pending', '待补：缺少深度成品');
    readout.textContent = '入口只接受深度成品 JSON + 自己的不透明物体 PNG。';
    return;
  }
  if (!state.object) {
    state.lastRgb = null;
    canvas.width = state.product.width; canvas.height = state.product.height;
    note.textContent = '待补：请装入一张自己的不透明物体 PNG。';
    note.classList.add('show');
    setVerdict('pending', '待补：缺少物体 PNG');
    readout.textContent = `成品 ${state.product.width}×${state.product.height}，最远端 ${state.product.depthMax}；等待物体。`;
    return;
  }

  const d = Number(dInput.value);
  const q = Number(qInput.value);
  const x = Number(pxInput.value);
  const y = Number(pyInput.value);
  const { width: w, height: h, depthMax } = state.product;

  if (!Number.isFinite(d) || d < 0 || d > depthMax) {
    state.lastRgb = null;
    note.textContent = `深度越界：d 必须在 0..${depthMax} 闭区间内。`;
    note.classList.add('show');
    setVerdict('pending', '越界：物体深度非法');
    readout.textContent = `d=${d} 超出 [0, ${depthMax}]。`;
    return;
  }
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= w || y >= h) {
    state.lastRgb = null;
    note.textContent = `像素越界：请选择 0..${w - 1} 的 x 与 0..${h - 1} 的 y。`;
    note.classList.add('show');
    setVerdict('pending', '越界：像素坐标非法');
    readout.textContent = `(x,y)=(${x},${y}) 超出 ${w}×${h}。`;
    return;
  }
  if (!Number.isFinite(q)) {
    state.lastRgb = null;
    setVerdict('pending', '下限非法：R−G 下限必须是有限数');
    readout.textContent = `R−G 下限 q=${String(qInput.value)} 不是有限数。`;
    return;
  }
  if (state.object.width !== w || state.object.height !== h) {
    state.lastRgb = null;
    showError(`物体尺寸 ${state.object.width}×${state.object.height} 与成品 ${w}×${h} 不齐，明确拒绝，不拉伸替代。`);
    note.textContent = '物体尺寸与成品不一致。';
    note.classList.add('show');
    setVerdict('unusable', '不可用：尺寸不齐');
    readout.textContent = `物体 ${state.object.width}×${state.object.height} ≠ 成品 ${w}×${h}。`;
    return;
  }

  try {
    const rgb = renderProductFloat(state.product, { cutoff: d, object: state.object });
    state.lastRgb = { rgb, w, h, d, x, y };
    paintCanvas(rgb, w, h);
    const [R, G, B] = pixelRGB(rgb, w, h, x, y);
    const pack = R - G;
    const usable = pack >= q - FLOAT_EPS;
    setVerdict(usable ? 'usable' : 'unusable', usable ? `可用：R−G=${pack.toFixed(6)} ≥ ${q}` : `不可用：R−G=${pack.toFixed(6)} < ${q}`);
    readout.textContent =
      `真实物体雾景 · 像素 (${x},${y}) · 物体深度 d=${d}\n` +
      `浮点 RGB = (${R.toPrecision(12)}, ${G.toPrecision(12)}, ${B.toPrecision(12)})\n` +
      `R − G = ${pack.toPrecision(17)}\n` +
      `有号下限 q = ${q}（判定容差 ${FLOAT_EPS}）\n` +
      `判定：${usable ? '可用' : '不可用'}\n` +
      `成品：${state.product.bake?.groupingLabel ?? state.product.groups.map((g) => `[${g.near},${g.far})`).join(' ')}`;
  } catch (e) {
    state.lastRgb = null;
    showError(`实体重渲失败：${e.message}`);
    setVerdict('unusable', '不可用：渲染被拒绝');
  }
}

$('btn-export-entity').addEventListener('click', () => {
  try {
    if (!state.lastRgb) throw new FogError('entity-empty', '还没有可导出的实体雾景（先补完成品与物体并修正输入）。');
    const { rgb, w, h, d } = state.lastRgb;
    const png = encodePNG(floatToRGBA(rgb, w, h));
    downloadBytes(`tile-weft-entity-d${String(d).replace('.', 'p')}.png`, png, 'image/png');
  } catch (e) {
    showError(e.message);
  }
});

// Expose a tiny handle for the browser walkthrough / independent console checks.
window.__tileWeftEntity = {
  getState: () => ({
    hasProduct: Boolean(state.product),
    productStamp: state.productStamp,
    hasObject: Boolean(state.object),
    d: Number(dInput.value), q: Number(qInput.value), x: Number(pxInput.value), y: Number(pyInput.value),
    verdict: verdict.textContent,
    readout: readout.textContent,
  }),
  render,
};

render();
