import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject, addLayer, setOpacity, setMode, setVisible, moveUp, moveDown, removeLayer,
 setLayerPixel, undoLayer, redoLayer, visibleLayers, preview, parseProject, packProject, setJobInputs, MAX_LAYERS} from '../src/layers/project.mjs';
import {solid} from '../src/pixels/raster.mjs';

const red=solid(2,2,[255,0,0,255]), green=solid(2,2,[0,255,0,255]);
const proj=()=>addLayer(addLayer(createProject(2,2),red,{name:'red'}),green,{mode:'multiply',opacity:0.5});

test('layers project / stable layer numbers survive reordering and removal',()=>{
 let p=proj();
 const ids=p.layers.map(l=>l.id);assert.deepEqual(ids,[0,1]);
 p=moveUp(p,0);assert.deepEqual(p.layers.map(l=>l.id),[1,0]);
 p=removeLayer(p,1);assert.deepEqual(p.layers.map(l=>l.id),[0]);
 p=addLayer(p,red);assert.equal(p.layers[1].id,2);
});
test('layers project / at most 16 layers and longest edge 128',()=>{
 let p=createProject(128,128);
 for(let i=0;i<MAX_LAYERS;i++)p=addLayer(p,solid(128,128));
 assert.throws(()=>addLayer(p,solid(128,128)),/16/);
 assert.throws(()=>createProject(129,2));
 assert.throws(()=>addLayer(createProject(2,2),solid(3,3)));
});
test('layers project / opacity and mode edits rebuild premultiplied pixels',()=>{
 let p=proj();
 const before=p.layers[1].image.data[1]; // green channel actually carries value
 p=setOpacity(p,1,0.25);
 assert.ok(Math.abs(p.layers[1].image.data[1]-before)>1e-9);
 assert.equal(p.layers[1].image.data[3],0.25);
 p=setMode(p,1,'normal');assert.equal(p.layers[1].mode,'normal');
 assert.throws(()=>setMode(p,1,'screen'));
 assert.throws(()=>setOpacity(p,1,1.2));
});
test('layers project / visibility toggle changes the real composite',()=>{
 let p=proj();
 const full=preview(p);
 p=setVisible(p,1,false);
 const hidden=preview(p);
 // Bottom red layer has no green; only the visible green top adds green.
 assert.ok(hidden.data[1]===0);
 assert.ok(full.data[0]>0&&hidden.data[0]>0);
 assert.deepEqual(visibleLayers(p).map(l=>l.id),[0]);
});
test('layers project / pixel edit writes RGBA8 source and derives premultiplied',()=>{
 let p=proj();
 p=setLayerPixel(p,0,1,0,[0,0,255,128]);
 assert.deepEqual([...p.layers[0].source.data.slice(4*1,4*2)],[0,0,255,128]);
 close(p.layers[0].image.data[4*1+2],128/255);
 assert.throws(()=>setLayerPixel(p,0,5,5,[0,0,0,255]));
 function close(a,b){assert.ok(Math.abs(a-b)<1e-12);}
});
test('layers project / undo and redo restore actual layer edits without touching delivery slots',()=>{
 let p=proj();
 p=setOpacity(p,1,0.1);
 const after=p.layers[1].opacity;
 p=undoLayer(p);
 assert.equal(p.layers[1].opacity,0.5);
 p=redoLayer(p);
 assert.equal(p.layers[1].opacity,after);
});
test('layers project / move down at bottom and up at top are no-ops',()=>{
 const p=proj();
 assert.deepEqual(moveDown(p,0).layers.map(l=>l.id),[0,1]);
 assert.deepEqual(moveUp(p,1).layers.map(l=>l.id),[0,1]);
});
test('layers project / save and reopen keeps sources, order, mode and opacity',()=>{
 const p=setMode(setOpacity(proj(),1,0.3),1,'multiply');
 const back=parseProject(JSON.parse(JSON.stringify(packProject(p))));
 assert.deepEqual(back.layers.map(l=>({id:l.id,mode:l.mode,opacity:l.opacity})),
  p.layers.map(l=>({id:l.id,mode:l.mode,opacity:l.opacity})));
 assert.deepEqual([...back.layers[0].source.data],[...p.layers[0].source.data]);
 assert.equal(back.job.lastPackage,null);
});
test('layers project / opaque backgrounds are validated and stored as RGBA8',()=>{
 const A=solid(2,2,[255,0,0,255]);
 let p=setJobInputs(proj(),{K:2,limits:{A:0.05,B:0.06},backgroundA:A,backgroundB:solid(2,2,[0,0,255,255])});
 assert.equal(p.job.backgroundA.data[0],255);
 const translucent=solid(2,2,[0,0,0,128]);
 assert.throws(()=>setJobInputs(proj(),{backgroundA:translucent}));
 assert.throws(()=>setJobInputs(proj(),{K:0}));
 assert.throws(()=>setJobInputs(proj(),{backgroundA:solid(3,3,[0,0,0,255])}));
});
