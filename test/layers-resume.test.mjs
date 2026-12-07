import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createProject, addLayer, setOpacity, setMode, setJobInputs, undoLayer} from '../src/layers/project.mjs';
import {runHandoff} from '../src/layers/handoff.mjs';
import {buildPackage, validatePackage, parsePackage} from '../src/layers/package.mjs';
import {projectJSON, projectFromText} from '../src/layers/archive.mjs';
import {solid} from '../src/pixels/raster.mjs';

// Simulates: build job, deliver a package, keep editing into an unfinished
// draft, save BOTH artifacts, then "reopen in a fresh 390px page" and continue.
test('resume / edited unfinished project and delivered package reopen independently', async () => {
 const dir = tmpdir();
 const projectPath = join(dir, 'tw-resume-project.json');
 const packagePath = join(dir, 'tw-resume-package.json');
 let p = createProject(2, 2);
 p = addLayer(p, solid(2, 2, [255, 0, 0, 255]), {opacity: 0.5, mode: 'multiply'});
 p = addLayer(p, solid(2, 2, [0, 0, 255, 255]), {opacity: 0.5, mode: 'multiply'});
 p = setJobInputs(p, {K: 1, limits: {A: 1, B: 1},
  backgroundA: solid(2, 2, [255, 255, 255, 255]), backgroundB: solid(2, 2, [0, 0, 0, 255])});

 // Deliver first.
 const run = runHandoff(p);
 assert.equal(run.status, 'adopted');
 const delivered = validatePackage(buildPackage(p, run.chosen));
 await writeFile(packagePath, JSON.stringify(delivered.raw));

 // Then keep editing: this draft is intentionally unfinished and its old
 // error evidence no longer applies to the new stack.
 let draft = setOpacity(p, 1, 0.4);
 draft = setMode(draft, 0, 'normal');
 await writeFile(projectPath, projectJSON(draft));

 // Fresh page: reopen both files from disk, with no in-memory state.
 const reopenedProject = projectFromText(await readFile(projectPath, 'utf8'));
 const reopenedPackage = parsePackage(await readFile(packagePath, 'utf8'));
 assert.equal(reopenedProject.layers[1].opacity, 0.4);
 assert.equal(reopenedProject.layers[0].mode, 'normal');
 assert.equal(reopenedProject.job.lastPackage, null); // never embedded
 assert.deepEqual(reopenedPackage.groups.length, delivered.groups.length);
 assert.equal(reopenedPackage.raw.stamp, delivered.raw.stamp);

 // Continue editing in the reopened draft, including undo; the delivered
 // package on disk is unaffected.
 const undone = undoLayer(reopenedProject);
 assert.equal(undone.layers[0].mode, 'multiply');
 const still = parsePackage(await readFile(packagePath, 'utf8'));
 assert.equal(still.raw.stamp, delivered.raw.stamp);
 await rm(projectPath); await rm(packagePath);
});
