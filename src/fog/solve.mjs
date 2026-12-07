// Tile Weft — autonomous handover solver.
//
// Given the unmerged original draft, K = maximum number of handover groups
// (1..segment count), two black test-curtain depths dA/dB and two error caps,
// every legal adjacent partition with <= K groups is baked into a real merged
// product and rendered at both curtain depths. Errors are the mean squared
// float difference over all pixels and all three RGB channels against the
// unmerged original renders.
//
// The system autonomously adopts exactly ONE feasible Pareto-nondominated
// product. Strategy (no curtain is prioritised): minimise the worst cap
// utilisation max(errA/limitA, errB/limitB) on the nondominated front, then
// prefer fewer groups, then the canonical enumeration order. The full trial
// table is always returned so the alternative non-dominated product can be
// reviewed/exported; trial computation never replaces the adopted handover.

import { validateSettings, draftFingerprint } from './model.mjs';
import { prepareDraft, accumulate, meanSquaredError } from './render.mjs';
import { allGroupings, buildProduct, groupingLabel, groupingKey } from './merge.mjs';

export const STRATEGY_ID = 'balanced-minimax-normalized/v1';

function capRatio(error, limit) {
  if (limit > 0) return error / limit;
  return error === 0 ? 0 : Infinity;
}

function maxChannelDiff(ref, got, width, height) {
  let best = { abs: -1, p: 0, channel: 0, ref: 0, got: 0 };
  const names = ['R', 'G', 'B'];
  for (let p = 0; p < width * height; p++) {
    for (let c = 0; c < 3; c++) {
      const q = p * 3 + c;
      const d = Math.abs(ref[q] - got[q]);
      if (d > best.abs) {
        best = { abs: d, p, channel: c, channelName: names[c], ref: ref[q], got: got[q] };
      }
    }
  }
  best.x = best.p % width;
  best.y = Math.floor(best.p / width);
  return best;
}

// Build the data-driven conflict explanation for the adopted product.
export function conflictExplanation(result) {
  const { adopted, candidates, references, settings, width, height } = result;
  if (!adopted) return null;
  const alternatives = candidates.filter((c) => c.nondominated && c.id !== adopted.id);
  const curtains = [
    { key: 'A', depth: settings.dA, limit: settings.limitA, error: adopted.errors.a,
      ref: references.a, got: adopted.renderA },
    { key: 'B', depth: settings.dB, limit: settings.limitB, error: adopted.errors.b,
      ref: references.b, got: adopted.renderB },
  ];
  const worst = curtains.slice().sort((x, y) => y.error - x.error)[0];
  const diff = maxChannelDiff(worst.ref, worst.got, width, height);
  const fmt = (v) => (Math.abs(v) < 1e-12 ? '0' : Number(v.toFixed(6)).toString());
  const lines = [];
  lines.push(
    `当前实际采用「${adopted.label}」（${adopted.groupCount} 个交接组；策略 ${STRATEGY_ID}：在双硬限内取归一化最大占限最小的非支配件）。`,
  );
  lines.push(
    `两幕真实浮点误差：dA=${settings.dA} 时 ${adopted.errors.a.toPrecision(12)}（上限 ${settings.limitA}）；` +
    `dB=${settings.dB} 时 ${adopted.errors.b.toPrecision(12)}（上限 ${settings.limitB}）。`,
  );
  lines.push(
    `当前雾景失去色调最明显的遮挡深度是黑色测试幕 d${worst.key}=${worst.depth}：像素 (${diff.x},${diff.y}) 的 ${diff.channelName} 通道 ` +
    `参考未合并原稿=${fmt(diff.ref)}，采用成品=${fmt(diff.got)}，绝对差=${fmt(diff.abs)}（该幕 MSE=${worst.error.toPrecision(10)}）。`,
  );
  for (const alt of alternatives) {
    lines.push(
      `另一份可行的非支配分组「${alt.label}」真实误差为 dA 幕 ${alt.errors.a.toPrecision(12)}、dB 幕 ${alt.errors.b.toPrecision(12)}；` +
      `它与采用件互不支配（一项更小、另一项更大），系统不指定先照顾哪个幕，故按上述平衡策略自主交付当前件，该复核件可另行导出。`,
    );
  }
  if (!alternatives.length) {
    lines.push('当前非支配前沿上没有其他可行分组。');
  }
  return {
    lossCurtain: worst.key,
    lossDepth: worst.depth,
    lossPixel: { x: diff.x, y: diff.y },
    lossChannel: diff.channelName,
    refValue: diff.ref,
    gotValue: diff.got,
    maxDiff: diff.abs,
    alternatives: alternatives.map((a) => ({
      id: a.id, label: a.label, grouping: a.grouping,
      groupCount: a.groupCount, errors: { ...a.errors }, score: a.score,
    })),
    text: lines.join('\n'),
  };
}

export function solveFog(model) {
  const prepared = prepareDraft(model.draft, model.sources);
  const settings = validateSettings(model.settings, prepared.segments.length, prepared.far);
  const draftHash = draftFingerprint(model);

  // Reference scenes: the UNMERGED original draft at each black curtain depth.
  const references = {
    a: accumulate(prepared.layers, prepared.width, prepared.height, settings.dA, null),
    b: accumulate(prepared.layers, prepared.width, prepared.height, settings.dB, null),
    full: accumulate(prepared.layers, prepared.width, prepared.height, null, null),
  };

  const legal = allGroupings(prepared.segments.length)
    .filter((grouping) => grouping.length <= settings.k);

  const candidates = legal.map((grouping, index) => {
    const product = buildProduct(model, grouping);
    const layers = productLayersLite(product);
    const renderA = accumulate(layers, product.width, product.height, settings.dA, null);
    const renderB = accumulate(layers, product.width, product.height, settings.dB, null);
    const renderFull = accumulate(layers, product.width, product.height, null, null);
    const errors = {
      a: meanSquaredError(renderA, references.a),
      b: meanSquaredError(renderB, references.b),
    };
    const feasible = errors.a <= settings.limitA && errors.b <= settings.limitB;
    const score = Math.max(capRatio(errors.a, settings.limitA), capRatio(errors.b, settings.limitB));
    return {
      id: `P${index}`,
      index,
      grouping,
      key: groupingKey(grouping),
      label: groupingLabel(grouping, prepared.segments.length),
      groupCount: grouping.length,
      product,
      renderA,
      renderB,
      renderFull,
      errors,
      feasible,
      nondominated: false,
      score,
    };
  });

  // Pareto nondominated among the hard-limit-feasible legal products.
  for (const c of candidates) {
    if (!c.feasible) continue;
    c.nondominated = !candidates.some((q) => q !== c && q.feasible &&
      q.errors.a <= c.errors.a && q.errors.b <= c.errors.b &&
      (q.errors.a < c.errors.a || q.errors.b < c.errors.b));
  }

  const front = candidates.filter((c) => c.feasible && c.nondominated);
  let adopted = null;
  if (front.length) {
    front.sort((x, y) => (x.score - y.score) || (x.groupCount - y.groupCount) || (x.index - y.index));
    adopted = front[0];
  }

  const result = {
    status: adopted ? 'adopted' : 'none',
    strategy: STRATEGY_ID,
    draftHash,
    settings,
    width: prepared.width,
    height: prepared.height,
    far: prepared.far,
    segmentCount: prepared.segments.length,
    references,
    candidates,
    paretoIds: front.map((c) => c.id),
    adoptedId: adopted ? adopted.id : null,
    adopted,
    explanation: null,
  };
  result.explanation = conflictExplanation(result);

  // When no grouping meets both caps, report the closest trial candidates so
  // the UI can explain the boundary without touching the previous handover.
  if (!adopted) {
    result.nearMiss = candidates.slice().sort((x, y) =>
      (violation(x, settings) - violation(y, settings)) || (x.index - y.index)).slice(0, 5);
  }
  return result;
}

function productLayersLite(product) {
  return product.groups.map((g) => ({ near: g.near, far: g.far, rho: g.rho, rgb: g.rgb }));
}

function violation(candidate, settings) {
  // Sum of normalized cap overshoots (0 for feasible candidates).
  return Math.max(0, candidate.errors.a - settings.limitA) / Math.max(1e-12, settings.limitA)
    + Math.max(0, candidate.errors.b - settings.limitB) / Math.max(1e-12, settings.limitB);
}

// Bake metadata attached to a sealed product. Every candidate summary is
// included so a product file is self-contained evidence of the autonomous run.
export function bakeRecord(result, candidate, role) {
  return {
    draftHash: result.draftHash,
    strategy: result.strategy,
    role,
    createdAt: new Date().toISOString(),
    settings: { ...result.settings },
    grouping: candidate.grouping.map((g) => [...g]),
    groupingLabel: candidate.label,
    groupCount: candidate.groupCount,
    errors: { ...candidate.errors },
    score: candidate.score,
    adoptedId: result.adoptedId,
    solver: {
      strategy: result.strategy,
      k: result.settings.k,
      dA: result.settings.dA,
      dB: result.settings.dB,
      limitA: result.settings.limitA,
      limitB: result.settings.limitB,
      adoptedId: result.adoptedId,
      candidates: result.candidates.map((c) => ({
        id: c.id,
        label: c.label,
        grouping: c.grouping.map((g) => [...g]),
        groupCount: c.groupCount,
        errors: { a: c.errors.a, b: c.errors.b },
        feasible: c.feasible,
        nondominated: c.nondominated,
        score: c.score,
      })),
    },
  };
}
