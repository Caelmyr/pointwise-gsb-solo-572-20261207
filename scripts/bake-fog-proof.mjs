// Bake the canonical 2x2 proof deliverables for Tile Weft fog.
// Run:  node scripts/bake-fog-proof.mjs
//
// Produces real PNG source files (encoded by the project's own RGBA8 PNG
// encoder, then decoded back through the real decoder), two sealed float
// depth products (the two non-dominated groupings), every black-curtain and
// entity render PNG, a resumable project (pixel-edited unfinished draft +
// previous product), a manifest and REPORT.md. No network, no dependencies.

import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

import { encodePNG, decodePNG } from '../src/archive/png.mjs';
import { solid } from '../src/pixels/raster.mjs';
import { accumulate, prepareDraft, floatToRGBA } from '../src/fog/render.mjs';
import { solveFog, bakeRecord } from '../src/fog/solve.mjs';
import { sealProduct, sealFogProject, verifyProduct, openFogProject } from '../src/fog/project.mjs';
import { draftFingerprint } from '../src/fog/model.mjs';
import {
  PROOF, PROOF_ERRORS, PROOF_PACKS, GROUPING_SIGNATURES,
  buildProofModel, greenObjectImage, findCandidate,
} from '../src/fog/proof.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'deliverables', 'fog-proof');
const DIRS = ['sources', 'products', 'renders', 'project'];
for (const d of DIRS) mkdirSync(path.join(OUT, d), { recursive: true });

const written = [];
function writeFile(rel, bytesOrText) {
  const full = path.join(OUT, rel);
  writeFileSync(full, bytesOrText);
  const size = bytesOrText instanceof Uint8Array ? bytesOrText.length : Buffer.byteLength(bytesOrText);
  written.push({ rel, bytes: size });
  return full;
}
function writePng(rel, image) {
  const bytes = encodePNG(image);
  writeFile(rel, bytes);
  return bytes;
}
function writeFloatPng(rel, rgb, width, height) {
  return writePng(rel, floatToRGBA(rgb, width, height));
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// ---------------------------------------------------------------- sources
const redPng = writePng('sources/red-2x2.png', solid(2, 2, PROOF.colors.red));
const yellowPng = writePng('sources/yellow-2x2.png', solid(2, 2, PROOF.colors.yellow));
const bluePng = writePng('sources/blue-2x2.png', solid(2, 2, PROOF.colors.blue));
const greenPng = writePng('sources/green-object-2x2.png', greenObjectImage());

const editedRed = solid(2, 2, PROOF.colors.red);
editedRed.data.splice((1 * 2 + 1) * 4, 4, ...PROOF.colors.editedRedPixel);
const editedRedPng = writePng('sources/red-2x2-edited.png', editedRed);

// Decode the ACTUAL files back through the project PNG decoder.
const images = {
  red: decodePNG(readFileSync(path.join(OUT, 'sources/red-2x2.png'))),
  yellow: decodePNG(readFileSync(path.join(OUT, 'sources/yellow-2x2.png'))),
  blue: decodePNG(readFileSync(path.join(OUT, 'sources/blue-2x2.png'))),
};
const greenDecoded = decodePNG(readFileSync(path.join(OUT, 'sources/green-object-2x2.png')));
const editedRedDecoded = decodePNG(readFileSync(path.join(OUT, 'sources/red-2x2-edited.png')));
assert.deepEqual(images.red.data, solid(2, 2, PROOF.colors.red).data);
assert.deepEqual(greenDecoded.data, greenObjectImage().data);
assert.equal(editedRedDecoded.data[(1 * 2 + 1) * 4], PROOF.colors.editedRedPixel[0]);

// ------------------------------------------------------------- solve proof
const model = buildProofModel({ images });
const result = solveFog(model);
assert.equal(result.status, 'adopted', 'proof must have an adopted product');
const g1 = findCandidate(result, GROUPING_SIGNATURES.mergeFirstTwo);
const g2 = findCandidate(result, GROUPING_SIGNATURES.keepFirstMergeLastTwo);
const all = findCandidate(result, GROUPING_SIGNATURES.mergeAll);

function close(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= 1e-12, `${label}: ${actual} != ${expected}`);
}
close(g1.errors.a, PROOF_ERRORS.mergeFirstTwo.a, 'G1 errA');
close(g1.errors.b, PROOF_ERRORS.mergeFirstTwo.b, 'G1 errB');
close(g2.errors.a, PROOF_ERRORS.keepFirstMergeLastTwo.a, 'G2 errA');
close(g2.errors.b, PROOF_ERRORS.keepFirstMergeLastTwo.b, 'G2 errB');
close(all.errors.a, PROOF_ERRORS.mergeAll.a, 'ALL errA');
close(all.errors.b, PROOF_ERRORS.mergeAll.b, 'ALL errB');
// Our balanced-minimax strategy must autonomously pick G2.
assert.equal(result.adoptedId, g2.id, `strategy adopted ${result.adoptedId}, expected ${g2.id}`);
assert.deepEqual(result.adopted.grouping, GROUPING_SIGNATURES.keepFirstMergeLastTwo);

// ------------------------------------------------------------- products
const g1Sealed = sealProduct(g1.product, bakeRecord(result, g1, 'review-nondominated'));
const g2Sealed = sealProduct(g2.product, bakeRecord(result, g2, 'adopted'));
verifyProduct(g1Sealed);
verifyProduct(g2Sealed);
const g1Path = writeFile('products/product-merge-first-two.json', JSON.stringify(g1Sealed, null, 2) + '\n');
const g2Path = writeFile('products/product-keep-first-merge-last-two.json', JSON.stringify(g2Sealed, null, 2) + '\n');

// --------------------------------------------------------------- renders
writeFloatPng('renders/01-draft-full.png', result.references.full, 2, 2);
writeFloatPng('renders/02-reference-curtain-A-d1.png', result.references.a, 2, 2);
writeFloatPng('renders/03-reference-curtain-B-d2.png', result.references.b, 2, 2);

const slug = (c) => c === g1 ? 'merge-first-two' : 'keep-first-merge-last-two';
for (const c of [g1, g2]) {
  const s = slug(c);
  writeFloatPng(`renders/04-product-${s}-full.png`, c.renderFull, 2, 2);
  writeFloatPng(`renders/05-product-${s}-curtain-A-d1.png`, c.renderA, 2, 2);
  writeFloatPng(`renders/06-product-${s}-curtain-B-d2.png`, c.renderB, 2, 2);
  const layers = c.product.groups.map((g) => ({ near: g.near, far: g.far, rho: g.rho, rgb: g.rgb }));
  const entityRgb = accumulate(layers, 2, 2, PROOF.entityDepth, greenDecoded);
  const pack = entityRgb[0] - entityRgb[1]; // pixel (0,0): q=0
  const expectedPack = c === g1 ? PROOF_PACKS.mergeFirstTwo : PROOF_PACKS.keepFirstMergeLastTwo;
  close(pack, expectedPack, `entity pack ${s}`);
  writeFloatPng(`renders/10-entity-${s}-green-d1p5.png`, entityRgb, 2, 2);
}

// Edited-source draft render (the unfinished continuation manuscript).
const editedModel = buildProofModel({ images: { red: editedRedDecoded, yellow: images.yellow, blue: images.blue } });
editedModel.sources['proof-red'].name = 'red-2x2-edited.png';
editedModel.sources['proof-red'].file = 'sources/red-2x2-edited.png';
const editedPrepared = prepareDraft(editedModel.draft, editedModel.sources);
const editedFull = accumulate(editedPrepared.layers, 2, 2, null, null);
writeFloatPng('renders/12-resume-edited-draft-full.png', editedFull, 2, 2);

// ------------------------------------------------------- resumable project
const resumeProject = sealFogProject({
  app: 'Tile Weft fog studio',
  kind: 'fog-resume-order',
  note: '改源后的未完工单：红源 (1,1) 像素已由 (255,0,0) 真实改为 (190,24,48)；上一成品是未改校样稿自主采用的 G2（其 bake.draftHash 绑定旧原稿）。请在 fog.html 或 390px 的 resume.html 打开本工程，重新求解烘制。',
  draft: editedModel.draft,
  sources: editedModel.sources,
  settings: editedModel.settings,
  previousProduct: g2Sealed,
  savedAt: new Date().toISOString(),
});
writeFile('project/fog-resume-project.json', JSON.stringify(resumeProject, null, 2) + '\n');
const reopened = openFogProject(JSON.parse(JSON.stringify(resumeProject)));
assert.equal(reopened.previousProduct.stamp, g2Sealed.stamp);
assert.notEqual(reopened.previousProduct.bake.draftHash, draftFingerprint(editedModel),
  'resume project previous product must bind the OLD pristine draft');

// ---------------------------------------------------------------- manifest
const manifest = {
  format: 'Tile Weft fog-proof manifest/1',
  generatedAt: new Date().toISOString(),
  proof: {
    size: [2, 2],
    intervals: PROOF.intervals,
    multipliers: PROOF.multipliers,
    k: PROOF.k,
    dA: PROOF.dA,
    dB: PROOF.dB,
    limitA: PROOF.limitA,
    limitB: PROOF.limitB,
    entity: { object: 'sources/green-object-2x2.png', depth: PROOF.entityDepth, pixel: [0, 0], lowerBound: 0 },
  },
  strategy: result.strategy,
  autonomousAdopted: {
    product: 'products/product-keep-first-merge-last-two.json',
    grouping: GROUPING_SIGNATURES.keepFirstMergeLastTwo,
    errors: g2.errors,
  },
  alternativeReview: {
    product: 'products/product-merge-first-two.json',
    grouping: GROUPING_SIGNATURES.mergeFirstTwo,
    errors: g1.errors,
  },
  boundaries: {
    k1NoSolution: solveFog(buildProofModel({ settings: { k: 1, dA: 1, dB: 2, limitA: 1 / 40, limitB: 1 / 50 } })).status,
    tightCapsNoSolution: solveFog(buildProofModel({ settings: { k: 2, dA: 1, dB: 2, limitA: 1 / 100, limitB: 1 / 100 } })).status,
  },
  expected: {
    errors: PROOF_ERRORS,
    entityPacks: PROOF_PACKS,
    entityVerdicts: { mergeFirstTwo: false, keepFirstMergeLastTwo: true },
  },
  files: written.map((f) => {
    const buf = readFileSync(path.join(OUT, f.rel));
    return { path: f.rel, bytes: buf.length, sha256: sha256(buf) };
  }),
};
writeFile('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

// ----------------------------------------------------------------- report
const pct = (v) => `${v.toExponential(6)} (≈${v.toFixed(6)})`;
const report = `# Tile Weft 体积雾校样交付报告

生成时间：${manifest.generatedAt}

## 1. 校样原稿（三张真实 2×2 不透明 PNG）

- 近→远：全图红 \`(255,0,0)\` → \`sources/red-2x2.png\`，区间 [0,1)
- 全图黄 \`(255,255,0)\` → \`sources/yellow-2x2.png\`，区间 [1,2)
- 全图蓝 \`(0,0,255)\` → \`sources/blue-2x2.png\`，区间 [2,3)
- 三段密度倍率均为 1（不透明 alpha=255，故每像素 rho=1）
- 实体校样物体：全绿 \`(0,255,0)\` → \`sources/green-object-2x2.png\`

RGB 字节 /255 直接作为本轮线性雾色；判定全部使用浮点，容差 1e-9；仅 PNG 导出乘 255 四舍五入。

## 2. 黑幕误差（误差 = 全部 4 像素 × 3 通道浮点平方差平均）

测试幕 dA=1、dB=2，K=2，硬限 1/40=0.025 与 1/50=0.02。参考景按未合并原稿实际渲染。

| 分组 | 成品文件 | 误差 A @dA=1 | 误差 B @dB=2 | 硬限判定 | 非支配 |
|---|---|---|---|---|---|
| 合并前两段 + 保留末段 [[0,1],[2]] | \`products/product-merge-first-two.json\` | ${pct(g1.errors.a)} = 1/48 | ${pct(g1.errors.b)} = 1/192 | 合格 | 是（复核件） |
| 保留首段 + 合并后两段 [[0],[1,2]] | \`products/product-keep-first-merge-last-two.json\` | ${pct(g2.errors.a)} = 0 | ${pct(g2.errors.b)} = 1/64 | 合格 | 是（**系统自主采用**） |
| 全合一段 [[0,1,2]] | （不可交付） | ${pct(all.errors.a)} = 1/36 | ${pct(all.errors.b)} = 1/24 | 不合格 | 否 |

两份合格成品互为双误差非支配：G1 在 dB 幕更准（1/192 vs 1/64），G2 在 dA 幕完全一致（0 vs 1/48）。
策略 \`${result.strategy}\` 不指定先照顾哪个幕：在非支配前沿上最小化 \`max(errA/limitA, errB/limitB)\`
（G1 归一化最大占限 ${g1.score.toFixed(6)}；G2 为 ${g2.score.toFixed(6)}），
平局时取更少组、再取枚举顺序，因此系统自主实际交付 **G2（保留首段、合并后两段）**，G1 作为另一份复核成品一并交付。

## 3. 冲突时色调在哪个遮挡深度失去

${result.explanation.text.split('\n').map((line) => `- ${line}`).join('\n')}

## 4. 无解边界（实际求解，非名称分支）

- K=1（只允许全合一段）：状态 \`${manifest.boundaries.k1NoSolution}\`；全合误差 (1/36,1/24) 双双越限。
- K=2 但双限都为 1/100=0.01：状态 \`${manifest.boundaries.tightCapsNoSolution}\`；
  G1 的 A=1/48≈0.02083、G2 的 B=1/64=0.015625 均越限。
- 无解时工作台保留上一件已采用成品，试算表与实际交接严格区分；换源/改段后 draftHash 改变，必须重新求解另烘。

## 5. 独立“放入实体”校样

只使用深度成品 JSON + 自己的不透明物体 PNG（全绿），深度 d=3/2（位于半段内部，只截取该组到 d 的部分），
查像素 (0,0) 的 R−G 有号下限 0：

| 成品 | 正确包差 R−G | 数值 | 判定（≥0） | 实体渲染 PNG |
|---|---|---|---|---|
| G1 合并前两段 | 1/2 − 3√2/8 | ${PROOF_PACKS.mergeFirstTwo.toFixed(10)} | 不可用 | \`renders/10-entity-merge-first-two-green-d1p5.png\` |
| G2 合并后两段 | 1/2 − √2/4 | ${PROOF_PACKS.keepFirstMergeLastTwo.toFixed(10)} | 可用 | \`renders/10-entity-keep-first-merge-last-two-green-d1p5.png\` |

两件在发送方（黑幕双硬限）都合格；实体用途由新物体的位置、颜色与它遮掉的雾在当前成品上独立决定，
不借用发送方原段、旧黑幕 PNG、同源或总透过率结论。

## 6. 可续工程

\`project/fog-resume-project.json\` 是带校验戳的 Fog project：内含**改源后未完工单**
（红源 (1,1) 像素真实改色，见 \`sources/red-2x2-edited.png\` 与 \`renders/12-resume-edited-draft-full.png\`）
和**上一成品** G2（绑定未改原稿 draftHash）。打开 \`resume.html\`（390px 独立续做页）或 \`fog.html\`
载入该工程即可继续编辑、重新求解与导出。

## 7. 复现与验证

\`\`\`bash
# 回归（无需安装/下载）
node --test --test-reporter=tap
# 重新烘焙本目录
node scripts/bake-fog-proof.mjs
# 独立校验全部成品 JSON 与渲染 PNG
node scripts/verify-fog-artifacts.mjs
# 打开应用
python3 serve.py --port 8000
# 首页 index.html（原 RGBA 拼片工作台）；fog.html 体积雾；entity.html 独立实体放入；resume.html 390px 续做
\`\`\`

## 8. 交付文件

${manifest.files.map((f) => `- \`${f.path}\`（${f.bytes} bytes, sha256 \`${f.sha256.slice(0, 16)}…\`）`).join('\n')}
`;
writeFile('REPORT.md', report);
// Add REPORT to manifest files list after the fact by rewriting manifest.
manifest.files.push({ path: 'REPORT.md', bytes: Buffer.byteLength(report), sha256: sha256(Buffer.from(report)) });
writeFile('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

console.log('fog proof bake complete');
console.log('adopted:', result.adoptedId, g2.label, JSON.stringify(g2.errors));
console.log('review :', g1.id, g1.label, JSON.stringify(g1.errors));
console.log('packs  :', PROOF_PACKS.mergeFirstTwo.toFixed(10), PROOF_PACKS.keepFirstMergeLastTwo.toFixed(10));
console.log('output :', OUT);
