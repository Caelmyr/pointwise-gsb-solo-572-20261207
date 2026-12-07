import {raster,pixel,fingerprint} from '../pixels/raster.mjs';
import {renderIndexed,currentError,rgbLex,sameRGB,nearestSlot} from './quantize.mjs';

// Stable identity hash of an indexed source. It deliberately excludes the
// current slot RGB values: editing a slot must not invalidate the source
// binding or the whole history. It binds the index plane, palette identity
// and the original source pixels instead.
export function indexedSourceHash(raw){
 const parts=[raw.width,raw.height,raw.paletteId,raw.jobId,...Array.from(raw.indices)];
 let h=2166136261;
 for(const v of parts){
  const token=String(v);
  for(let i=0;i<token.length;i++)h=Math.imul(h^token.charCodeAt(i),16777619)>>>0;
 }
 return h.toString(16).padStart(8,'0');
}

// Build an indexed source from an adopted quantization result.
// `paletteRGB[0]` is the transparent slot; originalRGBA is kept for replay,
// proofing and post-edit error recomputation.
export function createIndexedSource({id,jobId,paletteId,width,height,indices,paletteRGB,originalRGBA,quantReport}){
 if(typeof id!=='string'||!id.trim()||id.length>80)throw Error('Indexed source ID required.');
 if(!Array.isArray(paletteRGB)||paletteRGB.length<2||paletteRGB.length>5)throw Error('Adopted palette must have 2..5 slots.');
 if(paletteRGB[0].some(v=>v!==0))throw Error('Slot 0 must be transparent black RGB.');
 if(indices.length!==width*height||Array.from(indices).some(v=>v<0||v>=paletteRGB.length))throw Error('Index plane does not match the palette.');
 if(Array.from(indices).some((v,p)=>v===0&&originalRGBA.data[p*4+3]!==0))throw Error('An opaque original pixel cannot map to the transparent slot.');
 if(Array.from(indices).some((v,p)=>v!==0&&originalRGBA.data[p*4+3]===0))throw Error('A transparent original pixel cannot map to an opaque slot.');
 const alpha=paletteRGB.map((_,s)=>s===0?0:255);
 const image=renderIndexed(width,height,indices,paletteWithAlpha(paletteRGB,alpha));
 const source={
  kind:'indexed',id,jobId,paletteId,
  width,height,
  indices:Uint8Array.from(indices),
  paletteRGB:paletteRGB.map(rgb=>[...rgb]),
  basePaletteRGB:paletteRGB.map(rgb=>[...rgb]), // immutable adopted colors
  alpha,
  originalRGBA:raster(originalRGBA.width,originalRGBA.height,originalRGBA.data),
  quantReport,
  image,
  hash:''
 };
 source.hash=indexedSourceHash(source);
 return source;
}
function paletteWithAlpha(paletteRGB,alpha){
 return paletteRGB.map((rgb,s)=>s===0?[0,0,0]:[...rgb]);
}

// Reset an indexed source to its adopted base palette. Replay starts here so
// undo and project reopen rebuild every slot edit from real history rather
// than inheriting an already-edited cached palette.
export function resetToBasePalette(source){
 const next={...source,paletteRGB:source.basePaletteRGB.map(rgb=>[...rgb]),indices:Uint8Array.from(source.indices)};
 next.image=renderIndexed(next.width,next.height,next.indices,next.paletteRGB);
 next.hash=indexedSourceHash(next);
 return next;
}

// Recompute the displayed RGBA after any slot edit.
export function renderSource(source){
 const image=renderIndexed(source.width,source.height,source.indices,source.paletteRGB);
 return {...source,image};
}

// Read one source pixel at original coordinates, honoring the current slots.
export function indexedPixel(source,x,y){
 if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=source.width||y>=source.height)throw Error('Pixel outside source.');
 const slot=source.indices[y*source.width+x];
 if(slot===0)return [0,0,0,0];
 return [...source.paletteRGB[slot],255];
}

// Validate a serialized indexed source (including reopened projects).
export function validateIndexedSource(raw){
 if(raw?.kind!=='indexed')throw Error('Not an indexed source.');
 // JSON turns a Uint8Array into an array-like object; normalize it back.
 const indexArray=Array.from({length:raw.width*raw.height},(_,p)=>raw.indices[p]);
 if(indexArray.some(v=>!Number.isInteger(v)||v<0||v>255))throw Error('Index plane contains a non-byte value.');
 const restored={
  kind:'indexed',id:raw.id,jobId:raw.jobId,paletteId:raw.paletteId,
  width:raw.width,height:raw.height,
  indices:Uint8Array.from(indexArray),
  paletteRGB:raw.paletteRGB.map(rgb=>[...rgb]),
  basePaletteRGB:(raw.basePaletteRGB??raw.paletteRGB).map(rgb=>[...rgb]),
  alpha:raw.alpha.slice(),
  originalRGBA:raster(raw.originalRGBA.width,raw.originalRGBA.height,raw.originalRGBA.data),
  quantReport:raw.quantReport
 };
 restored.image=renderIndexed(restored.width,restored.height,restored.indices,restored.paletteRGB);
 restored.hash=indexedSourceHash(restored);
 if(raw.hash!==restored.hash)throw Error('Indexed source binding changed.');
 if(raw.image&&JSON.stringify(raw.image.data)!==JSON.stringify(restored.image.data))throw Error('Cached RGBA does not match the real index plane and slots.');
 return restored;
}

// A slot edit changes exactly one slot's RGB. No requantization, no resorting,
// no index merging: two slots sharing an RGB keep distinct identities.
export function editSlot(source,slot,rgb){
 if(!Number.isInteger(slot)||slot<1||slot>=source.paletteRGB.length)throw Error('Slot must be an opaque slot of this palette.');
 if(!Array.isArray(rgb)||rgb.length!==3||rgb.some(v=>!Number.isInteger(v)||v<0||v>255))throw Error('New slot color must be an integer RGB triple.');
 const next={
  ...source,
  paletteRGB:source.paletteRGB.map((old,s)=>s===slot?[...rgb]:[...old]),
  indices:Uint8Array.from(source.indices)
 };
 next.image=renderIndexed(next.width,next.height,next.indices,next.paletteRGB);
 next.hash=indexedSourceHash(next);
 return next;
}

// Frozen quantization error (the moment of adoption) versus the error of the
// current slot colors against the untouched original RGBA.
export function errorLedger(source){
 const frozen=source.quantReport?.adopted?{
  globalMse:source.quantReport.adopted.globalMse,
  regionMse:source.quantReport.adopted.regionMse,
  regionEvaluable:source.quantReport.adopted.regionEvaluable
 }:null;
 const current=currentError(source.originalRGBA,source.indices,source.paletteRGB);
 return {frozen,current};
}

// Which canvas owners follow a slot edit: same palette identity, and the
// specific slot. Ordinary RGBA sources and other palette IDs never follow;
// pixels later overwritten by another patch have a different owner already.
export function ownerFollowsSlot(owner,source,slot){
 return Boolean(owner)&&owner.kind==='indexed'&&owner.paletteId===source.paletteId&&owner.slot===slot;
}

export {rgbLex,sameRGB,nearestSlot,fingerprint};
