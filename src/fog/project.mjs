// Tile Weft — sealed JSON depth products and resumable fog projects.
// The stamp is an unkeyed content checksum in the same style as the original
// Tile Weft project archive: any edit of cached colour, density, a verdict
// flag or embedded evidence breaks verification. Semantic source binding is
// additionally checked via draftFingerprint.

import {
  PRODUCT_FORMAT, PROJECT_FORMAT, MAX_TEXTURE_EDGE, MAX_SEGMENTS, MAX_DEPTH,
  FogError, finiteNumber, stableStringify, stampText, validateDraft, draftFingerprint,
} from './model.mjs';

export function sealObject(body) {
  const stamp = stampText(stableStringify(body));
  return { ...body, stamp };
}

export function openSealed(raw, expectedFormat, label) {
  if (!raw || typeof raw !== 'object') throw new FogError('archive-shape', `${label}不是 JSON 对象。`);
  const { stamp, ...body } = raw;
  if (typeof stamp !== 'string' || !/^[0-9a-f]{8}$/.test(stamp)) {
    throw new FogError('archive-stamp', `${label}缺少有效校验戳。`);
  }
  const expected = stampText(stableStringify(body));
  if (stamp !== expected) {
    throw new FogError('archive-tamper', `${label}校验戳不符：缓存的颜色、密度、passed 或证据被改动，旧证据不可复用。`);
  }
  if (body.format !== expectedFormat) {
    throw new FogError('archive-format', `${label}格式标识不是 ${expectedFormat}。`);
  }
  return body;
}

export function sealProduct(productBody, bake) {
  return sealObject({ ...productBody, bake });
}

// Independent structural + numeric verification of a depth product.
// Returns the verified body (without stamp); throws FogError on any defect.
export function verifyProduct(raw) {
  const body = openSealed(raw, PRODUCT_FORMAT, '深度成品');
  const { width, height, depthMax, groups } = body;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      Math.max(width, height) > MAX_TEXTURE_EDGE) {
    throw new FogError('product-size', `成品尺寸非法：${width}×${height}（最长边 ≤ ${MAX_TEXTURE_EDGE}）。`);
  }
  if (!finiteNumber(depthMax) || depthMax < 1 || depthMax > MAX_DEPTH) {
    throw new FogError('product-depth', `成品最远端非法：${String(depthMax)}。`);
  }
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > MAX_SEGMENTS) {
    throw new FogError('product-groups', `成品组数量必须为 1..${MAX_SEGMENTS}。`);
  }
  const n = width * height;
  let previousFar = null;
  groups.forEach((group, i) => {
    const where = `成品第 ${i + 1} 组`;
    if (!group || !finiteNumber(group.near) || !finiteNumber(group.far)) {
      throw new FogError('product-interval', `${where}区间不是有限数。`);
    }
    if (group.near < 0 || group.far > MAX_DEPTH || group.near >= group.far) {
      throw new FogError('product-interval', `${where}区间 [${group.near}, ${group.far}) 非法。`);
    }
    if (i === 0) {
      if (group.near !== 0) throw new FogError('product-continuity', `${where}近端必须从 0 开始。`);
    } else if (group.near !== previousFar) {
      throw new FogError('product-continuity',
        `${where}与前组不连续：前组远端 ${previousFar}，本组近端 ${group.near}。`);
    }
    previousFar = group.far;

    if (!Array.isArray(group.rho) || group.rho.length !== n) {
      throw new FogError('product-rho-length', `${where}逐像素密度长度应为 ${n}。`);
    }
    for (let p = 0; p < n; p++) {
      const rho = group.rho[p];
      if (!finiteNumber(rho) || rho < 0 || rho > 4) {
        throw new FogError('product-rho-range', `${where}像素 ${p} 的 rho=${String(rho)} 超出有限范围 0..4。`);
      }
    }
    if (!Array.isArray(group.rgb) || group.rgb.length !== n * 3) {
      throw new FogError('product-rgb-length', `${where}逐像素雾色长度应为 ${n * 3}。`);
    }
    for (let c = 0; c < n * 3; c++) {
      const channel = group.rgb[c];
      if (!finiteNumber(channel) || channel < 0 || channel > 1) {
        throw new FogError('product-rgb-range', `${where}雾色通道 ${c} 的值 ${String(channel)} 超出有限范围 0..1。`);
      }
    }
  });
  if (previousFar !== depthMax) {
    throw new FogError('product-depth', `depthMax=${depthMax} 与末组远端 ${previousFar} 不一致。`);
  }
  if (body.bake && typeof body.bake === 'object') {
    if (body.bake.draftHash !== undefined && typeof body.bake.draftHash !== 'string') {
      throw new FogError('product-bake', 'bake.draftHash 必须是字符串。');
    }
  }
  return body;
}

export function productDraftHash(product) {
  return product?.bake?.draftHash ?? null;
}

export function productBindsDraft(product, model) {
  return productDraftHash(product) === draftFingerprint(model);
}

export function sealFogProject(data) {
  return sealObject({ format: PROJECT_FORMAT, ...data });
}

export function openFogProject(raw) {
  const body = openSealed(raw, PROJECT_FORMAT, '雾续做工程');
  // The embedded previous product is independently sealed/verified when used.
  if (body.previousProduct) verifyProduct(body.previousProduct);
  if (body.draft && body.sources) validateDraft(body.draft, body.sources);
  return body;
}

export function parseJsonText(text) {
  return JSON.parse(text);
}
