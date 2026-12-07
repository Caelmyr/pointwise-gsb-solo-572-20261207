// Tile Weft — volumetric fog depth model.
// Pure framework-free core: draft/source validation, canonical fingerprints.
// The same module runs under Node (regression + bake) and in the browser.

import { raster, fingerprint } from '../pixels/raster.mjs';

export const PRODUCT_FORMAT = 'Tile Weft fog product/1';
export const PROJECT_FORMAT = 'Tile Weft fog project/1';

export const MAX_SEGMENTS = 10;
export const MIN_SEGMENTS = 1;
export const MAX_DEPTH = 16;
export const MAX_MULTIPLIER = 4;
export const MAX_TEXTURE_EDGE = 32;
export const FLOAT_EPS = 1e-9;

export class FogError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FogError';
    this.code = code;
  }
}

export function assert(condition, code, message) {
  if (!condition) throw new FogError(code, message);
}

export function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

// Validate an RGBA8 image and enforce the fog texture size contract
// (same-size family is checked separately; every texture longest edge <= 32).
export function fogImage(raw, label = '颜色纹理') {
  assert(raw && typeof raw === 'object', 'texture-missing', `缺少${label}。`);
  let image;
  try {
    image = raster(raw.width, raw.height, raw.data);
  } catch (e) {
    throw new FogError('texture-rgba', `${label}不是合法 RGBA8 像素：${e.message}`);
  }
  const edge = Math.max(image.width, image.height);
  assert(edge <= MAX_TEXTURE_EDGE, 'texture-edge',
    `${label}最长边为 ${edge}，超过雾纹理上限 ${MAX_TEXTURE_EDGE}。`);
  return image;
}

// A fog color source keeps the original RGBA image and its content fingerprint
// (source point / provenance is preserved by the caller's registry entry).
export function makeSource(id, input, meta = {}) {
  assert(typeof id === 'string' && id.trim().length > 0 && id.length <= 80,
    'source-id', '来源 ID 必须是 1..80 字符的非空字符串。');
  const image = fogImage(input, meta.label ?? `来源 ${id}`);
  return {
    id,
    name: meta.name ?? id,
    kind: meta.kind ?? 'png',
    file: meta.file ?? null,
    note: meta.note ?? null,
    hash: fingerprint(image),
    image,
  };
}

// Validate the unmerged original draft. Segments form one consecutive chain:
// first near === 0, each near === previous far, last far <= 16, near < far.
// All referenced textures must exist, be RGBA8 and share one dimension pair.
export function validateDraft(draft, sources) {
  assert(draft && Array.isArray(draft.segments), 'draft-shape', '雾稿缺少深度段列表。');
  const segments = draft.segments;
  assert(segments.length >= MIN_SEGMENTS && segments.length <= MAX_SEGMENTS,
    'segment-count', `深度段数必须为 ${MIN_SEGMENTS}..${MAX_SEGMENTS} 段，当前为 ${segments.length} 段。`);

  let width = null;
  let height = null;
  let far = 0;
  const normalized = [];

  segments.forEach((seg, i) => {
    const where = `第 ${i + 1} 段`;
    assert(seg && typeof seg === 'object', 'segment-shape', `${where}数据无效。`);
    const near = seg.near;
    const farEnd = seg.far;
    const multiplier = seg.multiplier;
    assert(finiteNumber(near) && finiteNumber(farEnd) && finiteNumber(multiplier),
      'segment-number', `${where}的 near/far/密度倍率必须是有限数。`);
    assert(multiplier >= 0 && multiplier <= MAX_MULTIPLIER,
      'multiplier-range', `${where}密度倍率 ${multiplier} 不在 0..${MAX_MULTIPLIER} 范围内。`);
    assert(near < farEnd, 'interval-order', `${where} near=${near} 必须小于 far=${farEnd}。`);
    assert(near >= 0, 'interval-negative', `${where}近端深度不能为负（${near}）。`);
    if (i === 0) {
      assert(near === 0, 'first-near-zero', `首段近端必须从 0 开始，当前为 ${near}。`);
    } else {
      const previousFar = segments[i - 1].far;
      assert(near === previousFar, 'interval-gap',
        `${where}与前一段不连续：前段远端 ${previousFar}，本段近端 ${near}。`);
    }
    const sourceId = seg.sourceId;
    const source = sources && sources[sourceId];
    assert(source && source.image, 'source-missing',
      `${where}没有可用的同尺寸 RGBA8 颜色纹理（sourceId=${String(sourceId)}）。`);
    const img = source.image;
    assert(Array.isArray(img.data) && img.data.length === img.width * img.height * 4,
      'source-rgba', `${where}引用的纹理像素不完整。`);
    if (width === null) {
      width = img.width;
      height = img.height;
    } else {
      assert(img.width === width && img.height === height, 'texture-size-mismatch',
        `${where}纹理尺寸 ${img.width}×${img.height} 与首段 ${width}×${height} 不一致；所有段必须同尺寸。`);
    }
    assert(Math.max(img.width, img.height) <= MAX_TEXTURE_EDGE, 'texture-edge',
      `${where}纹理最长边超过 ${MAX_TEXTURE_EDGE}。`);
    far = farEnd;
    normalized.push({
      id: typeof seg.id === 'string' && seg.id ? seg.id : `segment-${i + 1}`,
      near,
      far: farEnd,
      multiplier,
      sourceId,
    });
  });

  assert(far <= MAX_DEPTH, 'depth-max', `雾稿总远端 ${far} 超过深度上限 ${MAX_DEPTH}。`);
  return { width, height, far, segments: normalized };
}

export function validateSettings(settings, segmentCount, far) {
  assert(settings && typeof settings === 'object', 'settings-shape', '缺少求解参数。');
  const k = Number(settings.k);
  assert(Number.isInteger(k) && k >= 1 && k <= segmentCount,
    'k-range', `最多交接段数 K 必须是 1..${segmentCount} 的整数，当前为 ${String(settings.k)}。`);
  const dA = Number(settings.dA);
  const dB = Number(settings.dB);
  assert(finiteNumber(dA) && dA >= 0 && dA <= far, 'curtain-range',
    `测试幕深度 dA=${String(settings.dA)} 必须在 0..${far} 内。`);
  assert(finiteNumber(dB) && dB >= 0 && dB <= far, 'curtain-range',
    `测试幕深度 dB=${String(settings.dB)} 必须在 0..${far} 内。`);
  const limitA = Number(settings.limitA);
  const limitB = Number(settings.limitB);
  assert(finiteNumber(limitA) && limitA >= 0, 'limit-range', `误差上限 A 必须是非负有限数，当前为 ${String(settings.limitA)}。`);
  assert(finiteNumber(limitB) && limitB >= 0, 'limit-range', `误差上限 B 必须是非负有限数，当前为 ${String(settings.limitB)}。`);
  return { k, dA, dB, limitA, limitB };
}

// Deterministic canonical JSON so a saved/reopened draft has the same hash.
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function fnv1a32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function stampText(text) {
  return fnv1a32(text).toString(16).padStart(8, '0');
}

// Fingerprint the complete unmerged original draft including every source byte.
// Any real pixel / endpoint / density / source swap changes this hash, so old
// baked evidence can never be reused for a changed manuscript.
export function draftFingerprint(model) {
  const { draft, sources } = model;
  const canonical = {
    width: draft.width,
    height: draft.height,
    segments: (draft.segments ?? []).map((s) => ({
      near: s.near, far: s.far, multiplier: s.multiplier, sourceId: s.sourceId,
    })),
    sources: Object.fromEntries(Object.entries(sources ?? {}).map(([id, s]) => [
      id,
      { hash: s.hash, width: s.image.width, height: s.image.height, data: s.image.data },
    ])),
  };
  return stampText(stableStringify(canonical));
}

export function cloneModel(model) {
  return structuredClone ? structuredClone(model) : JSON.parse(JSON.stringify(model));
}
