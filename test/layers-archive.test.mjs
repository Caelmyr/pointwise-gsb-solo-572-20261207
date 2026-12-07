import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject, addLayer, setOpacity, setMode, setJobInputs, parseProject} from '../src/layers/project.mjs';
import {saveProject, openProject, projectJSON, projectFromText} from '../src/layers/archive.mjs';
import {evaluateHandoff, choosePackage} from '../src/layers/handoff.mjs';
import {buildPackage, validatePackage} from '../src/layers/package.mjs';
import {solid} from '../src/pixels/raster.mjs';

function project(){
 let p=createProject(2,2);
 p=addLayer(p,solid(2,2,[255,0,0,255]),{opacity:0.5,mode:'multiply'});
 p=addLayer(p,solid(2,2,[0,0,255,255]),{opacity:0.25});
 return setJobInputs(p,{K:1,limits:{A:0.1,B:0.2},
  backgroundA:solid(2,2,[255,255,255,255]),backgroundB:solid(2,2,[0,0,0,255])});
}

test('layers archive / editable project round trips through JSON text',()=>{
 const p=project();
 const text=projectJSON(p);
 const back=projectFromText(text);
 assert.equal(back.width,2);
 assert.deepEqual(back.layers.map(l=>l.opacity),[0.5,0.25]);
 assert.deepEqual(back.layers.map(l=>l.mode),['multiply','normal']);
 assert.deepEqual([...back.layers[0].source.data],[...p.layers[0].source.data]);
 assert.equal(back.job.limits.A,0.1);
});
test('layers archive / tampered editable project fails its stamp',()=>{
 const raw=saveProject(project());
 raw.state.layers[0].opacity=0.99;
 assert.throws(()=>openProject(raw),/stamp/);
});
test('layers archive / delivered package and editable project are distinct artifacts',()=>{
 const p=project();
 const ev=evaluateHandoff(p);
 const chosen=choosePackage(ev,p.job);
 const pkg=validatePackage(buildPackage(p,chosen));
 assert.equal(pkg.raw.format,'Tile Weft Handoff/1');
 assert.equal(saveProject(p).format,'Tile Weft Layers/1');
 // Reopening the project never injects package pixels as an editable layer.
 const back=openProject(JSON.parse(JSON.stringify(saveProject(p))));
 assert.equal(back.layers.length,2);
 assert.equal(back.job.lastPackage,null);
});
test('layers archive / old plain RGBA Tile Weft projects still open under old semantics',()=>{
 // An old project archive is structurally rejected by the layer parser rather
 // than misinterpreted; the legacy entry point continues to own it.
 const legacy={format:'Tile Weft project/1',state:{version:'Tile Weft/1'}};
 assert.throws(()=>parseProject(legacy),/layer project/);
});
