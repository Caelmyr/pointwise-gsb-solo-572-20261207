export {encodePNG,decodePNG,decodePlatformPNG,pngChunks,crc32} from './png.mjs';
import {verifyReplay,provenanceRows} from '../canvas/service.mjs';
import {fingerprint} from '../pixels/service.mjs';
import {encodePNG,decodePNG,decodePlatformPNG} from './png.mjs';
function stamp(text){let h=2166136261;for(const char of text)h=Math.imul(h^char.charCodeAt(0),16777619)>>>0;return h.toString(16).padStart(8,'0');}
export function pack(raw){const state=verifyReplay(raw),data={format:'Tile Weft project/1',state};return {...data,stamp:stamp(JSON.stringify(data))};}
export function reopen(raw){const {stamp:hash,...data}=raw??{};if(data.format!=='Tile Weft project/1'||hash!==stamp(JSON.stringify(data)))throw Error('Project archive checksum differs.');return verifyReplay(data.state);}
export function stringify(state){return JSON.stringify(pack(state),null,2);}
export function parse(text){return reopen(JSON.parse(text));}
export function exportImage(state){return encodePNG(verifyReplay(state).image);}
export function sourceCSV(state){verifyReplay(state);return ['x,y,r,g,b,a,source,sx,sy,step',...provenanceRows(state).map(r=>[r.x,r.y,...r.rgba,r.owner?.source??'',r.owner?.x??'',r.owner?.y??'',r.owner?.step??''].join(','))].join('\n')+'\n';}
export function manifest(state){const checked=verifyReplay(state);return {format:'Tile Weft raster/1',width:checked.width,height:checked.height,pixels:fingerprint(checked.image),actions:checked.history.length,sources:Object.values(checked.sources).map(s=>({id:s.id,hash:s.hash}))};}
export function exportSources(state){const checked=verifyReplay(state);return Object.values(checked.sources).map(s=>({id:s.id,png:encodePNG(s.image)}));}
export function checkExport(state){const image=decodePNG(exportImage(state));return fingerprint(image)===fingerprint(state.image);}
export async function importPNG(bytes,id='Imported'){const image=await decodePlatformPNG(bytes);return {id,image,hash:fingerprint(image)};}
