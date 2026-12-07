// Tile Weft — adjacent depth-group partition and the finite-layer handover
// merge. A partition keeps every original segment, in order, without dropping
// or reordering anything and without changing the total depth.
//
// A group of one segment is kept exactly as the original per-pixel rho/colour.
// A multi-segment group becomes ONE uniform depth segment whose density and
// fog colour are computed per pixel from the original tau_i = rho_i * length_i:
//   totalTau = sum tau_i
//   newRho   = totalTau / groupLength
//   newColor = sum(tau_i * color_i) / totalTau   (or 0 when totalTau === 0)
// This is a depth-aware merge, never "stack the RGBA images into one plane".

import { FogError } from './model.mjs';
import { prepareDraft } from './render.mjs';

// All 2^(n-1) adjacent partitions. Each grouping is an ordered list of groups,
// each group an ordered list of segment indices, e.g. [[0,1],[2]].
export function allGroupings(segmentCount) {
  if (!Number.isInteger(segmentCount) || segmentCount < 1 || segmentCount > 10) {
    throw new FogError('group-count', `段数非法：${segmentCount}`);
  }
  const result = [];
  const cuts = segmentCount - 1;
  for (let mask = 0; mask < 1 << cuts; mask++) {
    const groups = [];
    let start = 0;
    for (let j = 0; j < cuts; j++) {
      if (mask & (1 << j)) {
        groups.push(rangeIndices(start, j));
        start = j + 1;
      }
    }
    groups.push(rangeIndices(start, segmentCount - 1));
    result.push(groups);
  }
  return result;
}

function rangeIndices(from, to) {
  const out = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

export function groupingKey(grouping) {
  return grouping.map((group) => group.join('.')).join('|');
}

export function groupingLabel(grouping, segmentCount) {
  if (grouping.length === 1 && grouping[0].length === segmentCount) return `全合并为 1 段（${segmentCount} 原段）`;
  return grouping.map((group) => {
    if (group.length === 1) return `保留第 ${group[0] + 1} 段`;
    if (group.length === 2) return `合并第 ${group[0] + 1}–${group[group.length - 1] + 1} 段`;
    return `合并第 ${group[0] + 1}–${group[group.length - 1] + 1} 段（${group.length} 段）`;
  }).join(' + ');
}

// Validate that a grouping is a legal ordered partition of all segments.
export function assertLegalGrouping(grouping, segmentCount) {
  if (!Array.isArray(grouping) || grouping.length < 1 || grouping.length > segmentCount) {
    throw new FogError('grouping-shape', '分组不是合法的相邻连续划分。');
  }
  let expected = 0;
  for (const group of grouping) {
    if (!Array.isArray(group) || group.length === 0) throw new FogError('grouping-shape', '存在空组。');
    for (const idx of group) {
      if (idx !== expected) throw new FogError('grouping-order', '分组丢失、重排或交叉了原段。');
      expected++;
    }
  }
  if (expected !== segmentCount) throw new FogError('grouping-cover', '分组没有覆盖全部原段。');
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampRho = (v) => (v < 0 ? 0 : v > 4 ? 4 : v);

// Build the handover product body (no stamp yet) for one grouping.
// The product carries ONLY the adopted groups' intervals and actual per-pixel
// density/fog colour — no hidden original segments.
export function buildProduct(model, grouping) {
  const prepared = prepareDraft(model.draft, model.sources);
  const { width, height, far, segments, layers } = prepared;
  const n = width * height;
  assertLegalGrouping(grouping, segments.length);

  const groups = grouping.map((indices) => {
    const first = segments[indices[0]];
    const last = segments[indices[indices.length - 1]];
    const near = first.near;
    const farEnd = last.far;
    const groupLength = farEnd - near;
    if (groupLength <= 0) throw new FogError('group-length', '组合长度必须为正。');

    if (indices.length === 1) {
      // Single-segment group: preserve the original per-pixel values exactly
      // (including e.g. RGB on alpha-0 vacuum pixels).
      const layer = layers[indices[0]];
      return {
        near, far: farEnd,
        rho: Array.from(layer.rho),
        rgb: Array.from(layer.rgb),
      };
    }

    const rhoOut = new Array(n);
    const rgbOut = new Array(n * 3);
    const lengths = indices.map((i) => segments[i].far - segments[i].near);

    for (let p = 0; p < n; p++) {
      let totalTau = 0;
      let wr = 0;
      let wg = 0;
      let wb = 0;
      for (let k = 0; k < indices.length; k++) {
        const li = indices[k];
        const layer = layers[li];
        const tau = layer.rho[p] * lengths[k];
        totalTau += tau;
        const q = p * 3;
        wr += tau * layer.rgb[q];
        wg += tau * layer.rgb[q + 1];
        wb += tau * layer.rgb[q + 2];
      }
      rhoOut[p] = clampRho(totalTau / groupLength);
      if (totalTau === 0) {
        rgbOut[p * 3] = 0;
        rgbOut[p * 3 + 1] = 0;
        rgbOut[p * 3 + 2] = 0;
      } else {
        rgbOut[p * 3] = clamp01(wr / totalTau);
        rgbOut[p * 3 + 1] = clamp01(wg / totalTau);
        rgbOut[p * 3 + 2] = clamp01(wb / totalTau);
      }
    }
    return { near, far: farEnd, rho: rhoOut, rgb: rgbOut };
  });

  // Adjacent groups must stay continuous and cover [0, far].
  for (let i = 0; i < groups.length; i++) {
    if (i === 0 && groups[i].near !== 0) throw new FogError('product-continuity', '成品首组近端不是 0。');
    if (i > 0 && groups[i].near !== groups[i - 1].far) {
      throw new FogError('product-continuity', '成品组区间不连续。');
    }
    if (groups[i].far <= groups[i].near) throw new FogError('product-interval', '成品组 near>=far。');
  }
  if (groups[groups.length - 1].far !== far) throw new FogError('product-depth', '成品总深度被改变。');

  return {
    format: 'Tile Weft fog product/1',
    version: 1,
    width,
    height,
    depthMax: far,
    groups,
  };
}
