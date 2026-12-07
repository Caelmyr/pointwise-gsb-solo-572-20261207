export {encodePNG,decodePNG,decodePlatformPNG,pngChunks,crc32} from './png.mjs';
import {verifyReplay,provenanceRows} from '../canvas/service.mjs';
import {fingerprint} from '../pixels/service.mjs';
import {encodePNG,decodePNG,decodePlatformPNG} from './png.mjs';
import {encodeIndexedPNG,decodeIndexedPNGSync} from '../indexed/indexpng.mjs';
import {createIndexedSource} from '../indexed/service.mjs';
import {renderIndexed} from '../indexed/quantize.mjs';
import {verifyThemeJob} from '../indexed/theme.mjs';
function stamp(text){let h=2166136261;for(const char of text)h=Math.imul(h^char.charCodeAt(0),16777619)>>>0;return h.toString(16).padStart(8,'0');}

// Project packs carry the full state plus optional unfinished indexed orders
// and independent theme jobs. Everything is checksummed, and on reopen every
// derived artifact is recomputed from real bytes / originals and the history.
export function pack(raw,extras={}){
 const state=verifyReplay(raw);
 const data={format:'Tile Weft project/2',state};
 if(extras.orders)data.orders=extras.orders;
 if(extras.themeJobs)data.themeJobs=extras.themeJobs;
 return {...data,stamp:stamp(JSON.stringify(data))};
}
export function reopen(raw){
 const {stamp:hash,...data}=raw??{};
 if(!['Tile Weft project/1','Tile Weft project/2'].includes(data.format)||hash!==stamp(JSON.stringify(data)))throw Error('Project archive checksum differs.');
 const state=verifyReplay(data.state);
 // Re-verify any saved theme job from its actual bytes; cached flags cannot
 // shortcut the pixel decision.
 const themeJobs=(data.themeJobs??[]).map(job=>verifyThemeJob(job));
 return {state,orders:data.orders??[],themeJobs};
}
export function stringify(state,extras={}){return JSON.stringify(pack(state,extras),null,2);}
export function parse(text){return reopen(JSON.parse(text));}
export function exportImage(state){return encodePNG(verifyReplay(state).image);}

// Export one registered indexed source as a real color-type-3 PNG using its
// current (possibly edited) slot colors. Slot 0 stays explicitly transparent.
export function exportIndexedSource(state,sourceId,{filters=0}={}){
 const checked=verifyReplay(state);
 const source=checked.sources[sourceId];
 if(!source||source.kind!=='indexed')throw Error('Registered indexed source required.');
 return encodeIndexedPNG({
  width:source.width,height:source.height,indices:source.indices,
  paletteRGB:source.paletteRGB,alpha:source.alpha,filters
 });
}
export function sourceCSV(state){verifyReplay(state);return ['x,y,r,g,b,a,source,sx,sy,step,slot,palette',...provenanceRows(state).map(r=>[r.x,r.y,...r.rgba,r.owner?.source??'',r.owner?.x??'',r.owner?.y??'',r.owner?.step??'',r.owner?.slot??'',r.owner?.paletteId??''].join(','))].join('\n')+'\n';}
export function manifest(state){const checked=verifyReplay(state);return {format:'Tile Weft raster/2',width:checked.width,height:checked.height,pixels:fingerprint(checked.image),actions:checked.history.length,sources:Object.values(checked.sources).map(s=>({id:s.id,hash:s.hash,kind:s.kind??'rgba',paletteId:s.paletteId??null}))};}
export function exportSources(state){const checked=verifyReplay(state);return Object.values(checked.sources).map(s=>s.kind==='indexed'?{id:s.id,png:exportIndexedSource(checked,s.id)}:{id:s.id,png:encodePNG(s.image)});}
export function checkExport(state){const image=decodePNG(exportImage(state));return fingerprint(image)===fingerprint(state.image);}
export async function importPNG(bytes,id='Imported'){const image=await decodePlatformPNG(bytes);return {kind:'rgba',id,image,hash:fingerprint(image)};}

// Import a real indexed PNG as a new indexed source. The index plane and
// slots come from the file itself; originalRGBA is the rendered file content.
export function importIndexed(bytes,id){
 const decoded=decodeIndexedPNGSync(bytes);
 const source={
  kind:'indexed',id,jobId:`import-${id}`,paletteId:`import-${id}`,
  width:decoded.width,height:decoded.height,
  indices:decoded.indices,
  paletteRGB:decoded.paletteRGB.map((rgb,s)=>s===0?[0,0,0]:[...rgb]),
  alpha:decoded.alpha,
  originalRGBA:decoded.image,
  quantReport:{imported:true},
  image:decoded.image
 };
 return createIndexedSource(source);
}
export {renderIndexed};
