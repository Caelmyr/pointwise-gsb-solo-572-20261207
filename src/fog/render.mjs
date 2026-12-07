// Tile Weft — volumetric fog accumulation.
//
// Convention (fixed by the product spec):
//   per screen pixel, near -> far:
//     T = 1, C = (0,0,0)
//     a layer really traversed for length l:
//       t = 2 ** (-rho * l)
//       C += T * (1 - t) * fogColor
//       T *= t
//   rho === 0 adds no colour and no absorption.
//   Default far field is an opaque black curtain (adds T*0).
//   An opaque object/curtain at depth d cuts accumulation at [0, d) and the
//   final colour is C + T * objectRGB (black for a test curtain).
//
// RGB floats are used for every decision; only PNG/display conversion scales
// by 255 and rounds to opaque RGB.

import { FogError, finiteNumber, validateDraft } from './model.mjs';

// Turn a validated draft + source registry into per-pixel layer arrays.
// Layer shape: { near, far, rho: number[W*H], rgb: number[W*H*3] }
export function prepareDraft(draft, sources) {
  const checked = validateDraft(draft, sources);
  const n = checked.width * checked.height;
  const layers = checked.segments.map((seg) => {
    const image = sources[seg.sourceId].image;
    const rho = new Array(n);
    const rgb = new Array(n * 3);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      // RGB bytes are used directly as linear fog colour (no colour management).
      rgb[p * 3] = image.data[i] / 255;
      rgb[p * 3 + 1] = image.data[i + 1] / 255;
      rgb[p * 3 + 2] = image.data[i + 2] / 255;
      // Per-point density: multiplier * original alpha / 255.
      // alpha 0 is genuinely vacuum (rho 0); opaque black still absorbs.
      rho[p] = seg.multiplier * (image.data[i + 3] / 255);
    }
    return { near: seg.near, far: seg.far, rho, rgb, segmentId: seg.id };
  });
  return { ...checked, layers };
}

export function productLayers(product) {
  if (!product || !Array.isArray(product.groups)) {
    throw new FogError('product-shape', '深度成品缺少合并组。');
  }
  return product.groups.map((g) => ({
    near: g.near,
    far: g.far,
    rho: Array.from(g.rho),
    rgb: Array.from(g.rgb),
  }));
}

// Core per-pixel accumulation over ordered uniform-per-pixel layers.
// cutoff: if a curtain/object sits at this depth, only [0, cutoff) is walked.
// objectRGBA: optional opaque {width,height,data(RGBA8)} at the cutoff depth.
export function accumulate(layers, width, height, cutoff = null, objectRGBA = null) {
  const n = width * height;
  const out = new Float64Array(n * 3);
  if (cutoff !== null && (!finiteNumber(cutoff) || cutoff < 0)) {
    throw new FogError('depth-range', `遮挡深度非法：${String(cutoff)}。`);
  }
  if (objectRGBA) {
    if (objectRGBA.width !== width || objectRGBA.height !== height) {
      throw new FogError('object-size',
        `物体 PNG 尺寸 ${objectRGBA.width}×${objectRGBA.height} 与成品 ${width}×${height} 不一致。`);
    }
    for (let i = 3; i < objectRGBA.data.length; i += 4) {
      if (objectRGBA.data[i] !== 255) {
        throw new FogError('object-opaque', '放入的物体必须是不透明 PNG（所有像素 alpha=255）。');
      }
    }
  }

  for (let p = 0; p < n; p++) {
    let transmission = 1;
    let r = 0;
    let g = 0;
    let b = 0;
    const q = p * 3;
    for (let li = 0; li < layers.length; li++) {
      const layer = layers[li];
      let lo = layer.near;
      let hi = layer.far;
      if (cutoff !== null) {
        if (cutoff <= lo) continue; // object/curtain before this layer starts
        if (cutoff < hi) hi = cutoff; // cut inside this layer: only part is walked
      }
      const length = hi - lo;
      if (length <= 0) continue;
      const rho = layer.rho[p];
      const t = Math.pow(2, -rho * length); // 2 ** (-rho * l)
      const added = 1 - t;
      r += transmission * added * layer.rgb[q];
      g += transmission * added * layer.rgb[q + 1];
      b += transmission * added * layer.rgb[q + 2];
      transmission *= t;
    }
    if (objectRGBA) {
      const i = p * 4;
      r += transmission * (objectRGBA.data[i] / 255);
      g += transmission * (objectRGBA.data[i + 1] / 255);
      b += transmission * (objectRGBA.data[i + 2] / 255);
    }
    out[q] = r;
    out[q + 1] = g;
    out[q + 2] = b;
  }
  return out;
}

export function renderDraftFloat(model, options = {}) {
  const prepared = prepareDraft(model.draft, model.sources);
  return accumulate(prepared.layers, prepared.width, prepared.height,
    options.cutoff ?? null, options.object ?? null);
}

export function renderProductFloat(product, options = {}) {
  const layers = productLayers(product);
  return accumulate(layers, product.width, product.height,
    options.cutoff ?? null, options.object ?? null);
}

// Mean squared error over EVERY pixel and all THREE RGB channels
// (denominator = width * height * 3).
export function meanSquaredError(a, b) {
  const length = Math.min(a.length, b.length);
  if (a.length !== b.length) throw new FogError('mse-shape', '误差两边浮点尺寸不一致。');
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return sum / length;
}

// Convert linear float RGB result to opaque RGBA8 for display/PNG only:
// multiply by 255 and round (clamp kills only floating overshoot).
export function floatToRGBA(rgb, width, height) {
  const data = new Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    for (let c = 0; c < 3; c++) {
      const v = rgb[p * 3 + c];
      if (!finiteNumber(v)) throw new FogError('float-nan', '雾景出现非有限浮点结果，拒绝导出。');
      const clamped = Math.min(1, Math.max(0, v));
      data[p * 4 + c] = Math.round(clamped * 255);
    }
    data[p * 4 + 3] = 255;
  }
  return { width, height, data };
}

export function pixelRGB(rgb, width, height, x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) {
    throw new FogError('pixel-range', `像素坐标 (${x},${y}) 超出 ${width}×${height} 画面。`);
  }
  const q = (y * width + x) * 3;
  return [rgb[q], rgb[q + 1], rgb[q + 2]];
}

// Signed R - G pack difference at one pixel from a real object fog render.
export function packDifference(rgb, width, height, x, y) {
  const [r, g] = pixelRGB(rgb, width, height, x, y);
  return r - g;
}

export function formatFloat(v, digits = 9) {
  if (!finiteNumber(v)) return String(v);
  return Number(v.toFixed(digits)).toString();
}
