import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject, addLayer, setJobInputs, setOpacity, setMode} from '../src/layers/project.mjs';
import {evaluateHandoff, choosePackage} from '../src/layers/handoff.mjs';
import {buildPackage, validatePackage} from '../src/layers/package.mjs';
import {evaluatePixel, fullComposite, checkBackground} from '../src/layers/receiver.mjs';
import {toRgba8} from '../src/layers/float.mjs';
import {solid} from '../src/pixels/raster.mjs';

const close=(a,b,e=1e-12)=>assert.ok(Math.abs(a-b)<=e,`${a} !~ ${b}`);
const RED=[255,0,0,255], YELLOW=[255,255,0,255], BLUE=[0,0,255,255], GREEN=[0,255,0,255];

function calibrationPackages(){
 let p=createProject(2,2);
 p=addLayer(p,solid(2,2,RED),{name:'red'});
 p=addLayer(p,solid(2,2,YELLOW),{name:'yellow'});
 p=addLayer(p,solid(2,2,BLUE),{name:'blue'});
 for(const id of [0,1,2]){p=setOpacity(p,id,1/2);p=setMode(p,id,'multiply');}
 p=setJobInputs(p,{K:2,limits:{A:1/20,B:3/50},backgroundA:solid(2,2,RED),backgroundB:solid(2,2,BLUE)});
 const ev=evaluateHandoff(p);
 const opt1=ev.candidates.find(c=>c.sizes.join(',')==='2,1'); // merge bottom two
 const opt2=ev.candidates.find(c=>c.sizes.join(',')==='1,2'); // merge top two
 return {p,
  bottomMerged:validatePackage(buildPackage(p,opt1)),
  topMerged:validatePackage(buildPackage(p,opt2))};
}

test('receiver / green background recomposites the whole package from its own pixels',()=>{
 const {bottomMerged}=calibrationPackages();
 const green=solid(2,2,GREEN);
 const r=fullComposite(bottomMerged,green);
 assert.equal(r.ready,true);
 close(r.image.data[0],3/8);close(r.image.data[1],1/4);close(r.image.data[2],0);close(r.image.data[3],1);
});
test('receiver / bottom-two package at (0,0) has signed R-G +1/8 and is usable',()=>{
 const {bottomMerged}=calibrationPackages();
 const verdict=evaluatePixel(bottomMerged,solid(2,2,GREEN),0,0,1/16);
 assert.equal(verdict.status,'evaluated');
 close(verdict.pixel.r,3/8);close(verdict.pixel.g,1/4);close(verdict.pixel.b,0);
 close(verdict.redMinusGreen,1/8);
 assert.equal(verdict.usable,true);
});
test('receiver / top-two package at (0,0) has signed R-G -1/8 and is not usable',()=>{
 const {topMerged}=calibrationPackages();
 const verdict=evaluatePixel(topMerged,solid(2,2,GREEN),0,0,1/16);
 close(verdict.pixel.r,1/4);close(verdict.pixel.g,3/8);close(verdict.pixel.b,1/4);
 close(verdict.redMinusGreen,-1/8);
 assert.equal(verdict.usable,false);
});
test('receiver / the sign is never absolute: negative difference fails a positive threshold',()=>{
 const {topMerged}=calibrationPackages();
 const v=evaluatePixel(topMerged,solid(2,2,GREEN),0,0,1/16);
 assert.equal(v.redMinusGreen<0,true);
 assert.equal(v.usable,false);
});
test('receiver / out of bounds position stays pending rather than borrowing a verdict',()=>{
 const {bottomMerged}=calibrationPackages();
 const v=evaluatePixel(bottomMerged,solid(2,2,GREEN),2,0,1/16);
 assert.equal(v.status,'pending');
 assert.equal(v.reason,'position-out-of-bounds');
});
test('receiver / missing or wrong background stays pending until supplied',()=>{
 const {bottomMerged}=calibrationPackages();
 assert.equal(checkBackground(solid(3,3,GREEN),bottomMerged).ready,false);
 const translucent=solid(2,2,GREEN);translucent.data[3]=128;
 assert.equal(checkBackground(translucent,bottomMerged).reason,'background-not-opaque');
 assert.equal(evaluatePixel(bottomMerged,translucent,0,0).status,'pending');
});
test('receiver / sender pass stamps do not decide the new background use',()=>{
 const {topMerged}=calibrationPackages();
 // This package passed both sender backgrounds, yet fails the green use case.
 assert.ok(topMerged.errors.A<=topMerged.errors.limits.A+1e-9);
 const verdict=evaluatePixel(topMerged,solid(2,2,GREEN),0,0,1/16);
 assert.equal(verdict.usable,false);
 assert.match(verdict.basis,/not consulted/);
});
test('receiver / recomposited use image can be rendered to real RGBA8',()=>{
 const {bottomMerged}=calibrationPackages();
 const r=fullComposite(bottomMerged,solid(2,2,GREEN));
 const bytes=toRgba8(r.image);
 assert.equal(bytes.data[0],Math.round(3/8*255));
 assert.equal(bytes.data[1],Math.round(1/4*255));
 assert.equal(bytes.data[3],255);
});
test('receiver / a tampered package cannot open for any new background',()=>{
 const {bottomMerged}=calibrationPackages();
 const tampered=JSON.parse(JSON.stringify(bottomMerged.raw));
 tampered.groups[0].image.data[0]+=0.02;
 assert.throws(()=>evaluatePixel(tampered,solid(2,2,GREEN),0,0));
});
