// Editable layer-project archive. The project file keeps the unmerged RGBA8
// sources so work can continue; delivered handoff packages are separate
// independent files and are never embedded as editable content. Undo history
// lives inside the project but can never mutate an already delivered package.
import {packProject, parseProject, PROJECT_VERSION} from './project.mjs';
import {validatePackage} from './package.mjs';

function stamp(text) {
 let h = 2166136261;
 for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619) >>> 0;
 return h.toString(16).padStart(8, '0');
}

export function saveProject(project) {
 const data = {...packProject(project), kind: 'editable-layer-project'};
 return {...data, stamp: stamp(JSON.stringify({...data, stamp: undefined}))};
}

export function openProject(raw) {
 if (!raw || raw.kind !== 'editable-layer-project') throw Error('Not a Tile Weft editable layer project.');
 const {stamp: hash, ...data} = raw;
 if (hash !== stamp(JSON.stringify({...data, stamp: undefined}))) throw Error('Project archive stamp differs: content was tampered with.');
 const project = parseProject(data);
 return project;
}

export function projectJSON(project) {
 return JSON.stringify(saveProject(project), null, 2);
}

export function projectFromText(text) {
 let raw;
 try {raw = JSON.parse(text);} catch {throw Error('Project file is not valid JSON.');}
 return openProject(raw);
}

// A delivered package is re-validated on every open; tampering cannot borrow
// an old preview or a cached "passed" flag.
export function openDelivered(raw) {
 return validatePackage(raw);
}

export {PROJECT_VERSION};
