import test from 'node:test';
import assert from 'node:assert/strict';
import {raster} from '../src/pixels/raster.mjs';
import {encodeIndexedPNG,decodeIndexedPNGSync} from '../src/indexed/indexpng.mjs';
import {runThemeJob,applyTheme,markerDelta,importIndexedPNG,verifyThemeJob} from '../src/indexed/theme.mjs';

// Build a real color-type-3 PNG. slot 0 transparent, slot 1 black, slot 2 white.
function themePNG(indices,paletteRGB){
 const alpha=paletteRGB.map((_,s)=>s===0?0:255);
 return encodeIndexedPNG({width:7,height:2,indices,paletteRGB,alpha,filters:[0,2]});
}
// 7x2 index planes mirroring the two adopted quantizations of the proof image.
// row0 [1,2,1,1,1,2,0], row1 [1,1,2,1,1,2,0]
const IDX_0100=Uint8Array.from([1,2,1,1,1,2,0, 1,1,2,1,1,2,0]); // 0/100: slot1 black slot2 gray
const PAL_0100=[[0,0,0],[0,0,0],[100,100,100]];
const IDX_0255=Uint8Array.from((()=>{
 // 0/255 quantization: 100-valued pixels map nearer to 0 (distance 10000 vs 24025)
 // so every opaque pixel is slot 1 (black); slot 2 white unused there. Build the
 // actual plane by mapping: value 0->1, 100->1, 255->2, T->0.
 const rows=[[0,100,0,0,0,255,null],[0,0,100,0,0,255,null]];
 const out=[];
 for(let y=0;y<2;y++)for(let x=0;x<7;x++){
  const v=rows[y][x];
  out.push(v===null?0:v===255?2:1);
 }
 return out;
})());
const PAL_0255=[[0,0,0],[0,0,0],[255,255,255]];

// Replacement theme: slot1 black, slot2 white.
const THEME_BLACK_WHITE=[[0,0,0],[0,0,0],[255,255,255]];
const FG={x:1,y:0},BG={x:0,y:0};

test('theme / 0/255 quantization already merged the marker into background: unusable',()=>{
 const png=themePNG(IDX_0255,PAL_0255);
 const job=runThemeJob({incomingBytes:png,themeRGB:THEME_BLACK_WHITE,foreground:FG,background:BG,minDelta:150});
 assert.equal(job.status,'unusable');
 assert.equal(job.usable,false);
 assert.equal(job.measure.delta,0); // both marker and background are slot 1 black
 // the legal quantified original is preserved untouched
 const original=decodeIndexedPNGSync(png);
 assert.deepEqual(Array.from(original.indices),Array.from(IDX_0255));
});
test('theme / 0/100 incoming under the same theme has delta +255 and is usable',()=>{
 const png=themePNG(IDX_0100,PAL_0100);
 const job=runThemeJob({incomingBytes:png,themeRGB:THEME_BLACK_WHITE,foreground:FG,background:BG,minDelta:150});
 assert.equal(job.status,'usable');
 assert.equal(job.measure.delta,255);
 assert.equal(job.measure.foregroundGray,255);
 assert.equal(job.measure.backgroundGray,0);
});
test('theme / generated PNG is a real indexed file whose pixels decide the verdict',()=>{
 const png=themePNG(IDX_0100,PAL_0100);
 const job=runThemeJob({incomingBytes:png,themeRGB:THEME_BLACK_WHITE,foreground:FG,background:BG,minDelta:150});
 // re-decode the produced theme PNG independently
 const produced=decodeIndexedPNGSync(job.png);
 assert.equal(produced.colorType??3,3);
 assert.deepEqual(produced.paletteRGB,THEME_BLACK_WHITE);
 // indices follow slot numbers, not RGB matching: index plane unchanged
 assert.deepEqual(Array.from(produced.indices),Array.from(IDX_0100));
 // original incoming bytes were not rewritten
 assert.notEqual(job.png,png);
});
test('theme / A and B have identical current RGBA but swapped indices -> opposite verdicts',()=>{
 // A: slots 1 and 2 both black, normal indices
 const palBothBlack=[[0,0,0],[0,0,0],[0,0,0]];
 const pngA=themePNG(IDX_0100,palBothBlack);
 // B: identical PLTE/tRNS, but nonzero indices 1<->2 swapped, transparent 0 fixed
 const swapped=Uint8Array.from(IDX_0100.map(v=>v===0?0:v===1?2:1));
 const pngB=themePNG(swapped,palBothBlack);
 // current RGBA of A and B are exactly equal
 const rgbaA=decodeIndexedPNGSync(pngA).image;
 const rgbaB=decodeIndexedPNGSync(pngB).image;
 assert.deepEqual(rgbaA.data,rgbaB.data);
 const jobA=runThemeJob({incomingBytes:pngA,themeRGB:THEME_BLACK_WHITE,foreground:FG,background:BG,minDelta:150});
 const jobB=runThemeJob({incomingBytes:pngB,themeRGB:THEME_BLACK_WHITE,foreground:FG,background:BG,minDelta:150});
 // A: foreground index 2 -> white(255), background index 1 -> black(0): +255 usable
 assert.equal(jobA.measure.delta,255);
 assert.equal(jobA.status,'usable');
 // B: foreground swapped to index 1 -> black(0), background to index 2 -> white(255): -255
 assert.equal(jobB.measure.delta,-255);
 assert.equal(jobB.status,'unusable');
});
test('theme / signed difference is not absolute: a negative delta never passes a positive floor',()=>{
 const palBothBlack=[[0,0,0],[0,0,0],[0,0,0]];
 const swapped=Uint8Array.from(IDX_0100.map(v=>v===0?0:v===1?2:1));
 const pngB=themePNG(swapped,palBothBlack);
 // even with floor 0, -255 must not be accepted
 const job=runThemeJob({incomingBytes:pngB,themeRGB:THEME_BLACK_WHITE,foreground:FG,background:BG,minDelta:0});
 assert.equal(job.measure.delta,-255);
 assert.equal(job.status,'unusable');
});
test('theme / replacement follows actual slot numbers, never current RGB',()=>{
 // both opaque slots currently black; theming still differentiates them by index
 const received=importIndexedPNG(themePNG(IDX_0100,[[0,0,0],[0,0,0],[0,0,0]]));
 const out=applyTheme(received,[[0,0,0],[10,10,10],[200,200,200]]);
 const dec=decodeIndexedPNGSync(out.png);
 assert.deepEqual(dec.paletteRGB,[[0,0,0],[10,10,10],[200,200,200]]);
});
test('theme / transparent or missing marker points leave the purpose pending',()=>{
 const png=themePNG(IDX_0100,PAL_0100);
 // foreground on the transparent T cell (6,0)
 const pending=runThemeJob({incomingBytes:png,themeRGB:THEME_BLACK_WHITE,foreground:{x:6,y:0},background:BG,minDelta:150});
 assert.equal(pending.status,'pending');
 assert.match(pending.reason,/foreground-transparent/);
 const missing=runThemeJob({incomingBytes:png,themeRGB:THEME_BLACK_WHITE,foreground:{x:99,y:0},background:BG,minDelta:150});
 assert.equal(missing.status,'pending');
 assert.match(missing.reason,/foreground-missing/);
});
test('theme / theme slot count must match the actual incoming PLTE',()=>{
 const png=themePNG(IDX_0100,PAL_0100);
 const received=importIndexedPNG(png);
 assert.throws(()=>applyTheme(received,[[0,0,0],[1,1,1]]),/one RGB per actual slot/);
});
test('theme / saved job re-verifies from bytes and rejects a tampered cached verdict',()=>{
 const png=themePNG(IDX_0255,PAL_0255);
 const saved=runThemeJob({incomingBytes:png,themeRGB:THEME_BLACK_WHITE,foreground:FG,background:BG,minDelta:150});
 const serialized=JSON.parse(JSON.stringify({...saved,incomingBytes:Array.from(png)}));
 // honest re-verification agrees
 assert.equal(verifyThemeJob(serialized).status,'unusable');
 // tamper the cached pass flag; pixel re-decision overrides it
 serialized.status='usable';
 assert.throws(()=>verifyThemeJob(serialized),/Cached theme verdict/);
});
test('theme / marker delta reads real opaque incoming pixels before theming',()=>{
 const received=importIndexedPNG(themePNG(IDX_0100,PAL_0100));
 const m=markerDelta(received,FG,BG);
 assert.equal(m.ready,true);
 assert.equal(m.fSlot,2);
 assert.equal(m.bSlot,1);
 assert.equal(m.delta,100); // gray 100 minus black 0 on the incoming image itself
});
