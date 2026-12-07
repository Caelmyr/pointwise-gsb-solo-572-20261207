import test from 'node:test';
import assert from 'node:assert/strict';
import { solid, source } from '../src/pixels/service.mjs';
import {
  PROOF, PROOF_ERRORS, PROOF_PACKS, GROUPING_SIGNATURES,
  buildProofModel, greenObjectImage, findCandidate, approx,
} from '../src/fog/proof.mjs';
import { validateDraft, validateSettings, draftFingerprint, FogError } from '../src/fog/model.mjs';
import { prepareDraft, accumulate, meanSquaredError, floatToRGBA, packDifference } from '../src/fog/render.mjs';
import { allGroupings, buildProduct } from '../src/fog/merge.mjs';
import { solveFog } from '../src/fog/solve.mjs';
import { verifyProduct, sealProduct, sealFogProject, openFogProject } from '../src/fog/project.mjs';

const eps = 1e-9;
function proofResult(settingsOverrides = {}) {
  const model = buildProofModel({ settings: { ...buildProofModel().settings, ...settingsOverrides } });
  return { model, result: solveFog(model) };
}

test('fog proof / reference curtain A at d=1 is exactly half red', () => {
  const { model, result } = proofResult();
  const refA = result.references.a;
  for (let p = 0; p < 4; p++) {
    assert.ok(approx(refA[p * 3], 0.5, eps), `R pixel ${p}`);
    assert.ok(approx(refA[p * 3 + 1], 0, eps));
    assert.ok(approx(refA[p * 3 + 2], 0, eps));
  }
});

test('fog proof / reference curtain B at d=2 is (0.75,0.25,0)', () => {
  const { result } = proofResult();
  const refB = result.references.b;
  for (let p = 0; p < 4; p++) {
    assert.ok(approx(refB[p * 3], 0.75, eps));
    assert.ok(approx(refB[p * 3 + 1], 0.25, eps));
    assert.ok(approx(refB[p * 3 + 2], 0, eps));
  }
});

test('fog proof / the two graceful products carry the exact stated errors', () => {
  const { result } = proofResult();
  const g1 = findCandidate(result, GROUPING_SIGNATURES.mergeFirstTwo);
  const g2 = findCandidate(result, GROUPING_SIGNATURES.keepFirstMergeLastTwo);
  const all = findCandidate(result, GROUPING_SIGNATURES.mergeAll);
  assert.ok(approx(g1.errors.a, PROOF_ERRORS.mergeFirstTwo.a, eps));
  assert.ok(approx(g1.errors.b, PROOF_ERRORS.mergeFirstTwo.b, eps));
  assert.ok(approx(g2.errors.a, PROOF_ERRORS.keepFirstMergeLastTwo.a, eps));
  assert.ok(approx(g2.errors.b, PROOF_ERRORS.keepFirstMergeLastTwo.b, eps));
  assert.ok(approx(all.errors.a, PROOF_ERRORS.mergeAll.a, eps));
  assert.ok(approx(all.errors.b, PROOF_ERRORS.mergeAll.b, eps));
  // Denominator check: error averages all 4 pixels * 3 channels.
  assert.equal(PROOF_ERRORS.mergeFirstTwo.a, 1 / 48);
  assert.equal(PROOF_ERRORS.mergeFirstTwo.b, 1 / 192);
});

test('fog solver / K=2 with caps 1/40,1/50 autonomously adopts a nondominated product', () => {
  const { result } = proofResult();
  assert.equal(result.status, 'adopted');
  assert.ok(result.adopted.nondominated);
  assert.ok(result.adopted.feasible);
  // Balanced minimax normalized strategy picks keep-first / merge-last-two.
  assert.deepEqual(result.adopted.grouping, GROUPING_SIGNATURES.keepFirstMergeLastTwo);
  const g1 = findCandidate(result, GROUPING_SIGNATURES.mergeFirstTwo);
  const g2 = findCandidate(result, GROUPING_SIGNATURES.keepFirstMergeLastTwo);
  assert.ok(g1.feasible && g1.nondominated);
  assert.ok(g2.feasible && g2.nondominated);
  assert.deepEqual(result.paretoIds.sort(), [g1.id, g2.id].sort());
  // Neither dominates the other.
  assert.ok(!(g1.errors.a <= g2.errors.a && g1.errors.b <= g2.errors.b &&
    (g1.errors.a < g2.errors.a || g1.errors.b < g2.errors.b)));
  assert.ok(!(g2.errors.a <= g1.errors.a && g2.errors.b <= g1.errors.b &&
    (g2.errors.a < g1.errors.a || g2.errors.b < g1.errors.b)));
  assert.match(result.explanation.text, /dB=2/);
  assert.equal(result.explanation.lossCurtain, 'B');
  assert.equal(result.explanation.lossDepth, 2);
  assert.ok(result.explanation.alternatives.some((a) => a.label.includes('合并第 1–2 段')));
});

test('fog solver / K=1 has no solution under the proof caps', () => {
  const { result } = proofResult({ k: 1 });
  assert.equal(result.status, 'none');
  assert.equal(result.adopted, null);
  assert.equal(result.paretoIds.length, 0);
  const all = findCandidate(result, GROUPING_SIGNATURES.mergeAll);
  assert.equal(all.groupCount, 1);
  assert.equal(all.feasible, false);
});

test('fog solver / K=2 with both caps 1/100 has no solution', () => {
  const { result } = proofResult({ limitA: 1 / 100, limitB: 1 / 100 });
  assert.equal(result.status, 'none');
  for (const c of result.candidates) assert.equal(c.feasible, false);
  assert.ok(result.nearMiss.length >= 1);
});

test('fog solver / same manuscript and settings are deterministic', () => {
  const a = solveFog(buildProofModel());
  const b = solveFog(buildProofModel());
  assert.equal(a.adoptedId, b.adoptedId);
  assert.deepEqual(a.adopted.grouping, b.adopted.grouping);
  assert.equal(a.draftHash, b.draftHash);
});

test('fog entity / green object at d=3/2 gives the exact pack differences and verdicts', () => {
  const model = buildProofModel();
  const result = solveFog(model);
  const green = greenObjectImage();
  for (const [name, signature, expectedPack, expectedUsable] of [
    ['mergeFirstTwo', GROUPING_SIGNATURES.mergeFirstTwo, PROOF_PACKS.mergeFirstTwo, false],
    ['keepFirstMergeLastTwo', GROUPING_SIGNATURES.keepFirstMergeLastTwo, PROOF_PACKS.keepFirstMergeLastTwo, true],
  ]) {
    const candidate = findCandidate(result, signature);
    const product = candidate.product;
    const rgb = accumulate(product.groups.map((g) => ({ near: g.near, far: g.far, rho: g.rho, rgb: g.rgb })),
      PROOF.width, PROOF.height, PROOF.entityDepth, green);
    const pack = packDifference(rgb, PROOF.width, PROOF.height, PROOF.entityX, PROOF.entityY);
    assert.ok(approx(pack, expectedPack, 1e-9), `${name} pack ${pack} vs ${expectedPack}`);
    assert.equal(pack >= PROOF.entityLowerBound - 1e-9, expectedUsable, `${name} verdict`);
  }
});

test('fog entity / endpoint depths d=0 and d=far are legal and place the object correctly', () => {
  const model = buildProofModel();
  const result = solveFog(model);
  const g2 = findCandidate(result, GROUPING_SIGNATURES.keepFirstMergeLastTwo).product;
  const green = greenObjectImage();
  // d=0: no fog traversed, the object is the only colour.
  const at0 = accumulate(g2.groups.map((g) => ({ ...g })), 2, 2, 0, green);
  assert.deepEqual([at0[0], at0[1], at0[2]], [0, 1, 0]);
  // d=3: all fog then the green plane at the far end.
  const at3 = accumulate(g2.groups.map((g) => ({ ...g })), 2, 2, 3, green);
  assert.ok(at3[1] > 0);
});

test('fog semantics / alpha 0 is vacuum while opaque black with rho>0 absorbs', () => {
  // Transparent black texture, multiplier 1 -> rho 0 everywhere: no absorption.
  const vacuum = buildProofModel();
  vacuum.draft.segments = [{ id: 'v', near: 0, far: 1, multiplier: 1, sourceId: 'vac' }];
  vacuum.sources.vac = source('vac', solid(1, 1, [0, 0, 0, 0]));
  const preparedV = prepareDraft(vacuum.draft, vacuum.sources);
  const green = solid(1, 1, [0, 255, 0, 255]);
  const rgbV = accumulate(preparedV.layers, 1, 1, 1, green);
  assert.ok(approx(rgbV[1], 1, 1e-12), `vacuum should leave full green, got ${rgbV[1]}`);

  // Opaque black -> rho=1 -> transmits 2^-1 = 1/2 to the object.
  const absorbing = buildProofModel();
  absorbing.draft.segments = [{ id: 'b', near: 0, far: 1, multiplier: 1, sourceId: 'blk' }];
  absorbing.sources.blk = source('blk', solid(1, 1, [0, 0, 0, 255]));
  const preparedB = prepareDraft(absorbing.draft, absorbing.sources);
  const rgbB = accumulate(preparedB.layers, 1, 1, 1, green);
  assert.ok(approx(rgbB[1], 0.5, 1e-12), `opaque black must absorb, got ${rgbB[1]}`);

  // Multiplier 0 adds neither colour nor absorption even for opaque red.
  const zeroMult = buildProofModel();
  zeroMult.draft.segments = [{ id: 'z', near: 0, far: 1, multiplier: 0, sourceId: 'red' }];
  zeroMult.sources.red = source('red', solid(1, 1, [255, 0, 0, 255]));
  const preparedZ = prepareDraft(zeroMult.draft, zeroMult.sources);
  const rgbZ = accumulate(preparedZ.layers, 1, 1, 1, green);
  assert.deepEqual([rgbZ[0], rgbZ[1], rgbZ[2]], [0, 1, 0]);
});

test('fog validation / every illegal manuscript is rejected with a code', () => {
  const base = buildProofModel();
  const expectCode = (mutate, code) => {
    const m = buildProofModel();
    mutate(m);
    assert.throws(() => validateDraft(m.draft, m.sources), (e) => e instanceof FogError && e.code === code);
  };
  expectCode((m) => { m.draft.segments = []; }, 'segment-count');
  const eleven = buildProofModel();
  eleven.draft = { width: 2, height: 2, segments: Array.from({ length: 11 }, (_, i) => ({
    id: `s${i}`, near: i, far: i + 1, multiplier: 1, sourceId: 'proof-red',
  })) };
  assert.throws(() => validateDraft(eleven.draft, eleven.sources),
    (e) => e instanceof FogError && e.code === 'segment-count');

  expectCode((m) => { m.draft.segments[0].near = 0.5; }, 'first-near-zero');
  expectCode((m) => { m.draft.segments[1].near = 1.2; }, 'interval-gap');
  expectCode((m) => { m.draft.segments[0].far = 0; }, 'interval-order');
  expectCode((m) => { m.draft.segments[2].far = 17; }, 'depth-max');
  expectCode((m) => { m.draft.segments[0].multiplier = 4.1; }, 'multiplier-range');
  expectCode((m) => { m.draft.segments[0].multiplier = -0.2; }, 'multiplier-range');
  expectCode((m) => { m.draft.segments[0].sourceId = 'missing'; }, 'source-missing');
  expectCode((m) => { m.sources['proof-red'].image = solid(3, 2, [255, 0, 0, 255]); }, 'texture-size-mismatch');
  expectCode((m) => { m.sources['proof-red'].image = solid(33, 1, [255, 0, 0, 255]); }, 'texture-edge');
  expectCode((m) => { m.draft.segments[0].far = NaN; }, 'segment-number');
});

test('fog validation / settings bounds follow K and curtain depth range', () => {
  const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e instanceof FogError ? e.code : String(e); } };
  assert.equal(codeOf(() => validateSettings({ k: 4, dA: 1, dB: 2, limitA: 0.01, limitB: 0.01 }, 3, 3)), 'k-range');
  assert.equal(codeOf(() => validateSettings({ k: 2, dA: 4, dB: 2, limitA: 0.01, limitB: 0.01 }, 3, 3)), 'curtain-range');
  assert.equal(codeOf(() => validateSettings({ k: 2, dA: 1, dB: 2, limitA: -1, limitB: 0.01 }, 3, 3)), 'limit-range');
  assert.equal(codeOf(() => validateSettings({ k: 2, dA: 1, dB: 17, limitA: 0.01, limitB: 0.01 }, 3, 16)), 'curtain-range');
});

test('fog merge / single-segment group preserves alpha-0 RGB and zero rho', () => {
  const model = buildProofModel();
  model.draft.segments = [{ id: 'one', near: 0, far: 2, multiplier: 1, sourceId: 'mixed' }];
  const img = solid(2, 1, [12, 34, 56, 0]);
  img.data[3] = 255; // pixel 0 opaque; pixel 1 transparent but with RGB
  img.data.splice(4, 4, 200, 100, 50, 0);
  model.sources.mixed = source('mixed', img);
  const product = buildProduct(model, [[0]]);
  assert.equal(product.groups[0].rho[1], 0);
  assert.deepEqual(product.groups[0].rgb.slice(3, 6), [200 / 255, 100 / 255, 50 / 255]);
  assert.equal(product.groups[0].rho[0], 1);
});

test('fog merge / all-zero tau multi group yields zero colour and density', () => {
  const model = buildProofModel();
  model.draft.segments = [
    { id: 'a', near: 0, far: 1, multiplier: 0, sourceId: 'proof-red' },
    { id: 'b', near: 1, far: 2, multiplier: 0, sourceId: 'proof-blue' },
  ];
  const product = buildProduct(model, [[0, 1]]);
  const g = product.groups[0];
  assert.ok(g.rho.every((v) => v === 0));
  assert.ok(g.rgb.every((v) => v === 0));
});

test('fog merge / enumeration covers 2^(n-1) partitions and K filters groups', () => {
  assert.equal(allGroupings(1).length, 1);
  assert.equal(allGroupings(3).length, 4);
  assert.equal(allGroupings(10).length, 512);
  const result = solveFog(buildProofModel({ settings: { k: 1, dA: 1, dB: 2, limitA: 1 / 40, limitB: 1 / 50 } }));
  assert.ok(result.candidates.every((c) => c.groupCount <= 1));
});

test('fog fingerprint / real pixel or endpoint change invalidates old binding', () => {
  const m1 = buildProofModel();
  const h1 = draftFingerprint(m1);
  const m2 = buildProofModel({ edited: true });
  assert.notEqual(draftFingerprint(m2), h1);
  const m3 = buildProofModel();
  m3.draft.segments[0].far = 1.25;
  m3.draft.segments[1].near = 1.25;
  assert.notEqual(draftFingerprint(m3), h1);
  const m4 = buildProofModel();
  m4.draft.segments[0].multiplier = 2;
  assert.notEqual(draftFingerprint(m4), h1);
  // Settings alone do not change the manuscript hash.
  const m5 = buildProofModel({ settings: { k: 1, dA: 1, dB: 2, limitA: 0.01, limitB: 0.01 } });
  assert.equal(draftFingerprint(m5), h1);
});

test('fog product / sealed JSON verifies and every tamper is rejected', () => {
  const result = solveFog(buildProofModel());
  const c = findCandidate(result, GROUPING_SIGNATURES.keepFirstMergeLastTwo);
  const sealed = sealProduct(c.product, { draftHash: result.draftHash, role: 'adopted' });
  const verified = verifyProduct(JSON.parse(JSON.stringify(sealed)));
  assert.equal(verified.bake.draftHash, result.draftHash);

  const tamperColor = JSON.parse(JSON.stringify(sealed));
  tamperColor.groups[1].rgb[0] = 0.123456;
  assert.throws(() => verifyProduct(tamperColor), /校验戳/);

  const tamperRho = JSON.parse(JSON.stringify(sealed));
  tamperRho.groups[0].rho[0] = 9;
  assert.throws(() => verifyProduct(tamperRho), /校验戳/);

  const tamperEvidence = JSON.parse(JSON.stringify(sealed));
  tamperEvidence.bake.role = 'passed';
  assert.throws(() => verifyProduct(tamperEvidence), /校验戳/);

  const noStamp = JSON.parse(JSON.stringify(sealed));
  delete noStamp.stamp;
  assert.throws(() => verifyProduct(noStamp), /校验戳|有效校验戳/);

  // A structurally valid but out-of-range product is rejected even with a
  // freshly recomputed stamp (independent range gate).
  const bad = sealProduct({ ...c.product, groups: c.product.groups.map((g, i) => i === 0
    ? { ...g, rho: g.rho.map(() => 5) } : g) }, {});
  assert.throws(() => verifyProduct(bad), (e) => e instanceof FogError && e.code === 'product-rho-range');
});

test('fog project / save reopen round trips manuscript and previous product', () => {
  const model = buildProofModel({ edited: true });
  const result = solveFog(buildProofModel());
  const c = findCandidate(result, GROUPING_SIGNATURES.keepFirstMergeLastTwo);
  const previousProduct = sealProduct(c.product, { draftHash: result.draftHash, role: 'adopted' });
  const project = sealFogProject({
    format: 'Tile Weft fog project/1',
    draft: model.draft,
    sources: model.sources,
    settings: model.settings,
    previousProduct,
  });
  const reopened = openFogProject(JSON.parse(JSON.stringify(project)));
  assert.equal(reopened.draft.segments.length, 3);
  assert.equal(Object.keys(reopened.sources).length, 3);
  assert.equal(reopened.previousProduct.stamp, previousProduct.stamp);
  // The previous product binds the PRISTINE draft, not the edited manuscript.
  const bound = reopened.previousProduct.bake.draftHash === draftFingerprint(model);
  assert.equal(bound, false);
});

test('fog export / float to RGBA rounds opaque bytes deterministically', () => {
  const rgba = floatToRGBA(new Float64Array([0.5, 0.25, 0, 1 / 3, 1, 0]), 2, 1);
  assert.deepEqual(rgba.data, [128, 64, 0, 255, 85, 255, 0, 255]);
});

test('fog solver / a real pixel change changes actual errors, no name branching', () => {
  const pristine = solveFog(buildProofModel());
  const edited = solveFog(buildProofModel({ edited: true }));
  const g1P = findCandidate(pristine, GROUPING_SIGNATURES.mergeFirstTwo);
  const g1E = findCandidate(edited, GROUPING_SIGNATURES.mergeFirstTwo);
  // Edited pixel lives in segment 1; G1 merges segments 1+2 so its A render at
  // d=1 walks the merged group's first length-1 slice and must move.
  assert.ok(Math.abs(g1P.errors.a - g1E.errors.a) > 1e-6);
  assert.notEqual(pristine.draftHash, edited.draftHash);
});

test('fog metric / MSE helper matches the proof hand arithmetic', () => {
  // One pixel, channels diffs (1/8,1/8,1/8): per-pixel sq sum 3/64,
  // denominator 3 channels -> 1/64.
  const a = new Float64Array([0, 0, 0]);
  const b = new Float64Array([1 / 8, 1 / 8, 1 / 8]);
  assert.ok(approx(meanSquaredError(a, b), 1 / 64));
});
