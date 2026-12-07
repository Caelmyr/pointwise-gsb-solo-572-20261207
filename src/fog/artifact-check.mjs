// Independent verification of the baked fog-proof deliverable directory.
// Re-reads every PNG and product JSON from disk, re-runs the generic solver and
// renderer, and checks: source pixels, product stamp + schema/ranges, the exact
// proof errors and entity packs, and that every render PNG decodes to the
// deterministic rounded RGBA bytes of the scene it claims to be.

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { decodePNG } from '../archive/png.mjs';
import { solveFog } from './solve.mjs';
import { verifyProduct, openFogProject } from './project.mjs';
import { draftFingerprint } from './model.mjs';
import { accumulate, prepareDraft, floatToRGBA } from './render.mjs';
import {
  PROOF, PROOF_ERRORS, PROOF_PACKS, GROUPING_SIGNATURES,
  buildProofModel, findCandidate,
} from './proof.mjs';

const SLUG = {
  mergeFirstTwo: 'merge-first-two',
  keepFirstMergeLastTwo: 'keep-first-merge-last-two',
};

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function checkFogArtifacts(root) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });
  const readBytes = (rel) => readFileSync(path.join(root, rel));
  const readPng = (rel) => decodePNG(readBytes(rel));
  const readJson = (rel) => JSON.parse(readBytes(rel).toString('utf8'));
  const close = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol;

  for (const rel of ['REPORT.md', 'manifest.json',
    'sources/red-2x2.png', 'sources/yellow-2x2.png', 'sources/blue-2x2.png',
    'sources/green-object-2x2.png', 'sources/red-2x2-edited.png',
    'products/product-merge-first-two.json',
    'products/product-keep-first-merge-last-two.json',
    'project/fog-resume-project.json']) {
    add(`exists ${rel}`, existsSync(path.join(root, rel)));
  }

  // --- three real source PNGs carry exactly the proof colours -------------
  const red = readPng('sources/red-2x2.png');
  const yellow = readPng('sources/yellow-2x2.png');
  const blue = readPng('sources/blue-2x2.png');
  const green = readPng('sources/green-object-2x2.png');
  const editedRed = readPng('sources/red-2x2-edited.png');
  const solidBytes = (w, h, rgba) => Array.from({ length: w * h }, () => rgba).flat();
  add('source red PNG is exact (255,0,0)x4 opaque',
    red.width === 2 && red.height === 2 && arraysEqual(red.data, solidBytes(2, 2, PROOF.colors.red)));
  add('source yellow PNG is exact (255,255,0)x4 opaque',
    yellow.width === 2 && yellow.height === 2 && arraysEqual(yellow.data, solidBytes(2, 2, PROOF.colors.yellow)));
  add('source blue PNG is exact (0,0,255)x4 opaque',
    blue.width === 2 && blue.height === 2 && arraysEqual(blue.data, solidBytes(2, 2, PROOF.colors.blue)));
  add('green object PNG is exact (0,255,0)x4 opaque',
    green.width === 2 && green.height === 2 && arraysEqual(green.data, solidBytes(2, 2, PROOF.colors.greenObject)));
  const editedIndex = (1 * 2 + 1) * 4;
  add('edited red PNG has the real changed pixel at (1,1)',
    editedRed.data[editedIndex] === 190 && editedRed.data[editedIndex + 1] === 24 &&
    editedRed.data[editedIndex + 2] === 48 && editedRed.data[editedIndex + 3] === 255 &&
    editedRed.data[0] === 255);

  // --- recompute the proof solution from the decoded source files ---------
  const model = buildProofModel({ images: { red, yellow, blue } });
  const result = solveFog(model);
  const g1 = findCandidate(result, GROUPING_SIGNATURES.mergeFirstTwo);
  const g2 = findCandidate(result, GROUPING_SIGNATURES.keepFirstMergeLastTwo);
  const all = findCandidate(result, GROUPING_SIGNATURES.mergeAll);
  add('solver adopts G2 under proof caps', result.adoptedId === g2.id &&
    JSON.stringify(result.adopted.grouping) === JSON.stringify(GROUPING_SIGNATURES.keepFirstMergeLastTwo),
    `adopted=${result.adoptedId}`);
  add('G1 errors exactly 1/48,1/192', close(g1.errors.a, PROOF_ERRORS.mergeFirstTwo.a) &&
    close(g1.errors.b, PROOF_ERRORS.mergeFirstTwo.b), `${g1.errors.a},${g1.errors.b}`);
  add('G2 errors exactly 0,1/64', close(g2.errors.a, PROOF_ERRORS.keepFirstMergeLastTwo.a) &&
    close(g2.errors.b, PROOF_ERRORS.keepFirstMergeLastTwo.b), `${g2.errors.a},${g2.errors.b}`);
  add('all-merged errors exactly 1/36,1/24', close(all.errors.a, PROOF_ERRORS.mergeAll.a) &&
    close(all.errors.b, PROOF_ERRORS.mergeAll.b));
  const k1 = solveFog(buildProofModel({ settings: { k: 1, dA: 1, dB: 2, limitA: 1 / 40, limitB: 1 / 50 } }));
  const tight = solveFog(buildProofModel({ settings: { k: 2, dA: 1, dB: 2, limitA: 1 / 100, limitB: 1 / 100 } }));
  add('K=1 boundary has no solution', k1.status === 'none');
  add('K=2 with caps 1/100 has no solution', tight.status === 'none');

  // --- product JSON files verify and match the recomputed products --------
  const productFiles = [
    { rel: 'products/product-merge-first-two.json', candidate: g1, signature: GROUPING_SIGNATURES.mergeFirstTwo, expectedPack: PROOF_PACKS.mergeFirstTwo, verdict: false },
    { rel: 'products/product-keep-first-merge-last-two.json', candidate: g2, signature: GROUPING_SIGNATURES.keepFirstMergeLastTwo, expectedPack: PROOF_PACKS.keepFirstMergeLastTwo, verdict: true },
  ];
  const verifiedProducts = {};
  for (const pf of productFiles) {
    const raw = readJson(pf.rel);
    let body;
    try { body = verifyProduct(raw); } catch (e) { add(`verify ${pf.rel}`, false, e.message); continue; }
    verifiedProducts[pf.rel] = body;
    add(`verifyProduct stamp+schema ${pf.rel}`, true);
    add(`product grouping matches ${path.basename(pf.rel)}`,
      JSON.stringify(body.bake.grouping) === JSON.stringify(pf.signature));
    add(`product groups numerically match fresh merge ${path.basename(pf.rel)}`,
      body.groups.length === pf.candidate.product.groups.length &&
      body.groups.every((g, i) => g.near === pf.candidate.product.groups[i].near &&
        g.far === pf.candidate.product.groups[i].far &&
        arraysEqual(g.rho, pf.candidate.product.groups[i].rho) &&
        arraysEqual(g.rgb, pf.candidate.product.groups[i].rgb)));
    add(`product bake errors match ${path.basename(pf.rel)}`,
      close(body.bake.errors.a, pf.candidate.errors.a) && close(body.bake.errors.b, pf.candidate.errors.b));

    // Entity check straight from the VERIFIED product payload.
    const layers = body.groups.map((g) => ({ near: g.near, far: g.far, rho: g.rho, rgb: g.rgb }));
    const entityRgb = accumulate(layers, body.width, body.height, PROOF.entityDepth, green);
    const pack = entityRgb[0] - entityRgb[1];
    add(`entity pack ${path.basename(pf.rel)} = ${pf.expectedPack.toFixed(10)}`,
      close(pack, pf.expectedPack, 1e-9), `got ${pack}`);
    const usable = pack >= PROOF.entityLowerBound - 1e-9;
    add(`entity verdict ${path.basename(pf.rel)} is ${pf.verdict ? 'usable' : 'unusable'}`,
      usable === pf.verdict, `pack=${pack}`);

    // --- every render PNG for this product decodes to exact expected bytes
    const slug = pf === productFiles[0] ? SLUG.mergeFirstTwo : SLUG.keepFirstMergeLastTwo;
    const renderExpectations = [
      [`renders/04-product-${slug}-full.png`, pf.candidate.renderFull],
      [`renders/05-product-${slug}-curtain-A-d1.png`, pf.candidate.renderA],
      [`renders/06-product-${slug}-curtain-B-d2.png`, pf.candidate.renderB],
      [`renders/10-entity-${slug}-green-d1p5.png`, entityRgb],
    ];
    for (const [rel, rgb] of renderExpectations) {
      const decoded = readPng(rel);
      const expected = floatToRGBA(rgb, 2, 2);
      add(`PNG bytes match render ${rel}`,
        decoded.width === 2 && decoded.height === 2 && arraysEqual(decoded.data, expected.data),
        `decoded=${JSON.stringify(decoded.data.slice(0, 8))}`);
    }
  }

  // --- reference renders ---------------------------------------------------
  const refExpectations = [
    ['renders/01-draft-full.png', result.references.full],
    ['renders/02-reference-curtain-A-d1.png', result.references.a],
    ['renders/03-reference-curtain-B-d2.png', result.references.b],
  ];
  for (const [rel, rgb] of refExpectations) {
    const decoded = readPng(rel);
    const expected = floatToRGBA(rgb, 2, 2);
    add(`PNG bytes match render ${rel}`, arraysEqual(decoded.data, expected.data));
  }

  // --- edited resume draft render + resumable project ---------------------
  const editedModel = buildProofModel({ images: { red: editedRed, yellow, blue } });
  const editedPrepared = prepareDraft(editedModel.draft, editedModel.sources);
  const editedFull = accumulate(editedPrepared.layers, 2, 2, null, null);
  const editedPng = readPng('renders/12-resume-edited-draft-full.png');
  add('PNG bytes match edited-draft full render',
    arraysEqual(editedPng.data, floatToRGBA(editedFull, 2, 2).data));

  const project = openFogProject(readJson('project/fog-resume-project.json'));
  add('resume project opens with stamp and valid draft', project.kind === 'fog-resume-order' &&
    project.draft.segments.length === 3);
  add('resume project previous product is the verified G2',
    project.previousProduct.stamp === readJson('products/product-keep-first-merge-last-two.json').stamp);
  add('resume previous product binds the PRISTINE hash, not the edited draft',
    project.previousProduct.bake.draftHash === result.draftHash &&
    project.previousProduct.bake.draftHash !== draftFingerprint(editedModel));

  // --- manifest sanity -----------------------------------------------------
  const manifest = readJson('manifest.json');
  add('manifest records both products and exact boundary statuses',
    manifest.autonomousAdopted.product.endsWith('product-keep-first-merge-last-two.json') &&
    manifest.alternativeReview.product.endsWith('product-merge-first-two.json') &&
    manifest.boundaries.k1NoSolution === 'none' &&
    manifest.boundaries.tightCapsNoSolution === 'none' &&
    Array.isArray(manifest.files) && manifest.files.length >= 20);

  return {
    ok: checks.every((c) => c.ok),
    checks,
    numbers: {
      adopted: { id: result.adoptedId, errors: g2.errors },
      review: { id: g1.id, errors: g1.errors },
      packs: PROOF_PACKS,
    },
  };
}
