import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFogArtifacts } from '../src/fog/artifact-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'deliverables', 'fog-proof');

test('fog deliverables / baked proof directory passes independent verification', () => {
  const report = checkFogArtifacts(root);
  const failures = report.checks.filter((c) => !c.ok);
  for (const f of failures) console.error(`artifact check failed: ${f.name} — ${f.detail}`);
  assert.equal(failures.length, 0, failures.map((f) => f.name).join('; '));
  assert.ok(report.ok);
});

test('fog deliverables / exact headline numbers are present in the manifest', async () => {
  const { readFileSync } = await import('node:fs');
  const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.ok(Math.abs(manifest.autonomousAdopted.errors.a) < 1e-12);
  assert.ok(Math.abs(manifest.autonomousAdopted.errors.b - 1 / 64) < 1e-12);
  assert.ok(Math.abs(manifest.alternativeReview.errors.a - 1 / 48) < 1e-12);
  assert.ok(Math.abs(manifest.alternativeReview.errors.b - 1 / 192) < 1e-12);
  assert.equal(manifest.boundaries.k1NoSolution, 'none');
  assert.equal(manifest.boundaries.tightCapsNoSolution, 'none');
});
