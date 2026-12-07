import test from 'node:test';
import assert from 'node:assert/strict';
import {raster,fingerprint} from '../src/pixels/raster.mjs';
import {createIndexedSource} from '../src/indexed/service.mjs';
import {empty,register,adopt,prepareSlotEdit,applySlotEdit,verifyReplay} from '../src/canvas/service.mjs';
import {pack,reopen,stringify,parse,exportImage,exportIndexedSource,importIndexed,manifest} from '../src/archive/service.mjs';
import {decodeIndexedPNGSync} from '../src/indexed/indexpng.mjs';
import {runThemeJob} from '../src/indexed/theme.mjs';
import {decodePNG as decodeRgba} from '../src/archive/png.mjs';
import {texture as baseTexture,source as makeSource} from '../src/pixels/service.mjs';

function ixSource(){
 return createIndexedSource({
  id:'IX',jobId:'job-1',paletteId:'pal-A',width:4,height:1,
  indices:Uint8Array.from([1,2,1,2]),
  paletteRGB:[[0,0,0],[0,0,0],[100,100,100]],
  originalRGBA:raster(4,1,[0,0,0,255,100,100,100,255,0,0,0,255,100,100,100,255]),
  quantReport:{adopted:{globalMse:0,regionMse:null,regionEvaluable:true}}
 });
}
test('project / v2 quilt with slot edits reopens from real indices and history',()=>{
 let state=register(empty(8,8),ixSource());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:1,x:4,y:0,left:0,top:0});
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 const archive=JSON.parse(JSON.stringify(pack(state)));
 const {state:reopened}=reopen(archive);
 assert.deepEqual(reopened.image.data,state.image.data);
 assert.deepEqual(reopened.owners,state.owners);
 assert.deepEqual(reopened.history,state.history);
 // slot color recovered from history, not from an RGBA cache
 assert.deepEqual(reopened.sources.IX.paletteRGB[2],[200,200,200]);
});
test('project / reopening continues with another correct slot edit and patch',()=>{
 let state=register(empty(8,8),ixSource());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 const {state:reopened}=reopen(JSON.parse(JSON.stringify(pack(state))));
 let next=applySlotEdit(reopened,prepareSlotEdit(reopened,'IX',2,[33,33,33]));
 next=adopt(next,{source:'IX',window:{x:0,y:0,width:2,height:1},turn:0,x:0,y:3,left:0,top:0});
 assert.deepEqual(verifyReplay(next),next);
 assert.deepEqual(next.sources.IX.paletteRGB[2],[33,33,33]);
});
test('project / an unfinished order and a theme job are saved and re-verified',()=>{
 const png=exportIndexedSource((()=>{
  let s=register(empty(8,8),ixSource());
  s=adopt(s,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
  return s;
 })(),'IX');
 const theme=runThemeJob({incomingBytes:png,themeRGB:[[0,0,0],[0,0,0],[255,255,255]],foreground:{x:1,y:0},background:{x:0,y:0},minDelta:150});
 let state=register(empty(8,8),ixSource());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 const orders=[{id:'open-order',candidates:[[0,0,0]],K:3,draft:true}];
 const text=stringify(state,{orders,themeJobs:[theme]});
 const recovered=parse(text);
 assert.deepEqual(recovered.orders,orders);
 assert.equal(recovered.themeJobs[0].status,theme.status);
});
test('project / tampering a cached pass flag cannot bypass pixel verification',()=>{
 // Build a genuinely unusable theme job (marker quantized into background,
 // real delta 0 against a 150 floor), then forge a cached usable verdict.
 const png=exportIndexedSource(ixState(),'IX');
 const theme=runThemeJob({incomingBytes:png,themeRGB:[[0,0,0],[0,0,0],[0,0,0]],foreground:{x:0,y:0},background:{x:1,y:0},minDelta:150});
 assert.equal(theme.status,'unusable');
 // parse first so the archive checksum is valid, then only forge the cached
 // theme verdict; the pixel-level re-verification must still reject it.
 const archive=JSON.parse(JSON.stringify(pack(ixState(),{themeJobs:[theme]})));
 delete archive.stamp;
 const {stamp}=archive; // no-op to keep linters calm
 archive.themeJobs[0].status='usable';
 archive.themeJobs[0].usable=true;
 assert.throws(()=>reopen(archive),/Cached theme verdict|checksum/);
 // and specifically the theme-layer guard fires when the outer stamp matches
 const forged=JSON.parse(JSON.stringify(pack(ixState(),{themeJobs:[{...theme,status:'usable',usable:true}]})));
 assert.throws(()=>reopen(forged),/Cached theme verdict/);
});
function ixState(){
 let s=register(empty(8,8),ixSource());
 return adopt(s,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
}
test('project / tampered index cache or source binding fails reopen',()=>{
 const state=ixState();
 const archive=JSON.parse(JSON.stringify(pack(state)));
 archive.state.sources.IX.indices[0]=2;
 assert.throws(()=>reopen(archive),/binding changed|checksum/);
});
test('project / ordinary RGBA canvas PNG and indexed source PNG both reflect content',()=>{
 let state=register(empty(8,8),ixSource());
 state=adopt(state,{source:'IX',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 state=applySlotEdit(state,prepareSlotEdit(state,'IX',2,[200,200,200]));
 const rgbaPng=exportImage(state); // color type 6 canvas export
 const idxPng=exportIndexedSource(state,'IX'); // color type 3 source export
 const rgbaDec=decodeRgba(rgbaPng);
 assert.deepEqual(rgbaDec.data.slice(4,8),[200,200,200,255]);
 const idxDec=decodeIndexedPNGSync(idxPng);
 assert.equal(idxDec.depth,2);
 assert.deepEqual(idxDec.paletteRGB[2],[200,200,200]);
});
test('project / imported real indexed PNG becomes a re-openable indexed source',()=>{
 const png=exportIndexedSource(ixState(),'IX');
 const source=importIndexed(png,'In');
 assert.equal(source.kind,'indexed');
 assert.deepEqual(Array.from(source.indices),[1,2,1,2]);
 let state=register(empty(8,8),source);
 state=adopt(state,{source:'In',window:{x:0,y:0,width:4,height:1},turn:0,x:0,y:0,left:0,top:0});
 const {state:reopened}=reopen(JSON.parse(JSON.stringify(pack(state))));
 assert.deepEqual(reopened.image.data,state.image.data);
});
test('project / legacy project/1 archive opens under old RGBA semantics',()=>{
 // Hand-build a v1 archive (no indexed sources) exactly like the old workbench.
 const legacy=makeSource('Legacy',baseTexture('Weave',8));
 let s=register(empty(10,10),legacy);
 s=adopt(s,{source:'Legacy',window:{x:0,y:0,width:6,height:6},x:0,y:0,left:0,top:0});
 s.version='Tile Weft/1';
 const data={format:'Tile Weft project/1',state:s};
 const archive={...data,stamp:legacyStampFn(JSON.stringify(data))};
 const {state:reopened}=reopen(JSON.parse(JSON.stringify(archive)));
 assert.equal(reopened.history.length,1);
 assert.equal(reopened.sources.Legacy.kind,'rgba');
 assert.deepEqual(reopened.image.data,s.image.data);
});
function legacyStampFn(text){let h=2166136261;for(const ch of text)h=Math.imul(h^ch.charCodeAt(0),16777619)>>>0;return h.toString(16).padStart(8,'0');}
test('project / manifest records indexed palette identity',()=>{
 const m=manifest(ixState());
 assert.equal(m.format,'Tile Weft raster/2');
 assert.deepEqual(m.sources,[{id:'IX',hash:ixState().sources.IX.hash,kind:'indexed',paletteId:'pal-A'}]);
});
