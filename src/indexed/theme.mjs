import {decodeIndexedPNGSync} from './indexpng.mjs';
import {encodeIndexedPNG} from './indexpng.mjs';
import {pixel} from '../pixels/raster.mjs';

// The independent theme desk knows nothing about the sender's index arrays,
// original source image or adopted job objects. Its only input is a real
// color-type-3 PNG, decoded here from bytes into its actual index plane.
export function importIndexedPNG(bytes){
 return decodeIndexedPNGSync(bytes);
}

function validRGB(rgb){return Array.isArray(rgb)&&rgb.length===3&&rgb.every(v=>Number.isInteger(v)&&v>=0&&v<=255);}
function gray(rgb){return (rgb[0]+rgb[1]+rgb[2])/3;}
// JSON turns a Uint8Array into an array-like object; rebuild real bytes.
function toBytes(value){
 if(value instanceof Uint8Array)return value;
 if(Array.isArray(value))return Uint8Array.from(value);
 if(value&&typeof value==='object'){
  const len=Object.keys(value).filter(k=>/^\d+$/.test(k)).length;
  return Uint8Array.from({length:len},(_,i)=>value[i]);
 }
 throw Error('Stored PNG bytes are missing.');
}

// Replace slots by their actual index numbers, never by matching current RGB.
// Slot 0 stays transparent; every other slot only changes RGB. The original
// incoming bytes are never rewritten; a brand new PNG is produced.
export function applyTheme(received,themeRGB,{filters=0}={}){
 if(!Array.isArray(themeRGB)||themeRGB.length!==received.paletteRGB.length)throw Error('Theme must name one RGB per actual slot.');
 if(!themeRGB.every(validRGB))throw Error('Theme colors must be integer RGB triples.');
 const paletteRGB=themeRGB.map((rgb,s)=>s===0?[0,0,0]:[...rgb]);
 const alpha=received.alpha.slice();
 if(alpha[0]!==0)throw Error('Incoming transparent slot must be slot 0 with alpha 0.');
 const png=encodeIndexedPNG({width:received.width,height:received.height,indices:received.indices,paletteRGB,alpha,filters});
 return {png,paletteRGB,alpha,indices:Uint8Array.from(received.indices)};
}

// Both marker points must reference real opaque incoming pixels. Transparent
// or out-of-range points leave the purpose pending rather than guessed.
export function markerDelta(received,foreground,background){
 for(const [name,point] of [['foreground',foreground],['background',background]]){
  if(!point||!Number.isInteger(point.x)||!Number.isInteger(point.y)||point.x<0||point.y<0||point.x>=received.width||point.y>=received.height)
   return {ready:false,reason:`${name}-missing`};
  const slot=received.indices[point.y*received.width+point.x];
  if(received.alpha[slot]===0)return {ready:false,reason:`${name}-transparent`};
 }
 const fSlot=received.indices[foreground.y*received.width+foreground.x];
 const bSlot=received.indices[background.y*received.width+background.x];
 // Signed gray difference: foreground minus background, no absolute value.
 const delta=gray(received.paletteRGB[fSlot])-gray(received.paletteRGB[bSlot]);
 return {ready:true,fSlot,bSlot,foregroundGray:gray(received.paletteRGB[fSlot]),backgroundGray:gray(received.paletteRGB[bSlot]),delta};
}

// Full theme job. The verdict is decided from the actual generated theme PNG
// pixels: decode the produced bytes, measure on those pixels. A quantization
// certificate on the original cannot pass a theme it no longer marks.
export function runThemeJob({incomingBytes,themeRGB,foreground,background,minDelta,filters=0}){
 if(!Number.isFinite(minDelta))throw Error('A signed gray-difference lower bound is required.');
 const bytes=toBytes(incomingBytes);
 const inputs={incomingBytes:bytes,themeRGB:themeRGB.map(rgb=>[...rgb]),foreground:{...foreground},background:{...background},minDelta,filters};
 const received=importIndexedPNG(bytes);
 const theme=applyTheme(received,themeRGB,{filters});
 // Re-read the actual generated PNG; conclusions come from these bytes only.
 const reread=decodeIndexedPNGSync(theme.png);
 const measure=markerDeltaOnRaster(reread,foreground,background);
 if(!measure.ready)return {status:'pending',reason:measure.reason,received,theme,reread,measure:null,usable:false,...inputs};
 const usable=measure.delta>=minDelta;
 return {
  status:usable?'usable':'unusable',
  usable,
  minDelta,
  measure,
  received,
  theme,
  reread,
  png:theme.png,
  ...inputs
 };
}

function markerDeltaOnRaster(decoded,foreground,background){
 for(const [name,point] of [['foreground',foreground],['background',background]]){
  if(!point||!Number.isInteger(point.x)||!Number.isInteger(point.y)||point.x<0||point.y<0||point.x>=decoded.width||point.y>=decoded.height)
   return {ready:false,reason:`${name}-missing`};
  const rgba=pixel(decoded.image,point.x,point.y);
  if(rgba[3]===0)return {ready:false,reason:`${name}-transparent`};
 }
 const f=pixel(decoded.image,foreground.x,foreground.y);
 const b=pixel(decoded.image,background.x,background.y);
 const fg=gray(f),bg=gray(b);
 return {ready:true,foregroundGray:fg,backgroundGray:bg,delta:fg-bg};
}

// Re-verify a saved theme job purely from its stored bytes and parameters.
// Tampering with a cached `passed` flag or an index cache cannot bypass it.
export function verifyThemeJob(saved){
 const rerun=runThemeJob({
  incomingBytes:toBytes(saved.incomingBytes),
  themeRGB:saved.themeRGB,
  foreground:saved.foreground,
  background:saved.background,
  minDelta:saved.minDelta,
  filters:saved.filters??0
 });
 if(saved.status&&saved.status!==rerun.status)throw Error('Cached theme verdict does not match the actual image pixels.');
 return rerun;
}
