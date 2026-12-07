#!/usr/bin/env node
// Independently verify every baked fog-proof artifact from disk.
// Usage: node scripts/verify-fog-artifacts.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFogArtifacts } from '../src/fog/artifact-check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'deliverables', 'fog-proof');
const report = checkFogArtifacts(root);
for (const check of report.checks) {
  console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}${check.detail ? `  [${check.detail}]` : ''}`);
}
console.log('');
console.log(`checks ${report.checks.length} · pass ${report.checks.filter((c) => c.ok).length} · fail ${report.checks.filter((c) => !c.ok).length}`);
console.log(report.ok ? 'FOG ARTIFACTS VERIFY OK' : 'FOG ARTIFACT VERIFICATION FAILED');
process.exit(report.ok ? 0 : 1);
