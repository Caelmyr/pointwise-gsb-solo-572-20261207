export {rectangle,intersection,contains,area,rotatedSize,localToSource,sourceToLocal,coordinates,neighbors,translate,bounds} from './transform.mjs';
import {rectangle,intersection,contains,rotatedSize,localToSource,coordinates,bounds} from './transform.mjs';
import {validateSource,pixel} from '../pixels/service.mjs';
import {indexedPixel} from '../indexed/service.mjs';
export function patch(source,window,turn=0){
 const src=validateSource(source);rectangle(window.x,window.y,window.width,window.height);
 if(window.x<0||window.y<0||window.x+window.width>src.image.width||window.y+window.height>src.image.height)throw Error('Patch exceeds real source.');
 const size=rotatedSize(window.width,window.height,turn);
 return {source:src.id,hash:src.hash,window:{...window},turn,...size};
}
export function footprint(tile,x,y){return rectangle(x,y,tile.width,tile.height);}
export function patchPixel(source,tile,u,v){
 const src=validateSource(source);if(src.hash!==tile.hash||src.id!==tile.source)throw Error('Patch source is stale.');
 const pos=localToSource(tile.window,tile.turn,u,v);
 const rgba=src.kind==='indexed'?indexedPixel(src,pos.x,pos.y):pixel(src.image,pos.x,pos.y);
 const slot=src.kind==='indexed'?src.indices[pos.y*src.image.width+pos.x]:null;
 return {...pos,rgba,supported:rgba[3]>0,slot};
}
export function placement(source,tile,x,y,width,height){
 if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x+tile.width>width||y+tile.height>height)throw Error('Patch exceeds canvas.');
 const target=footprint(tile,x,y);
 const pixels=coordinates(target).map(pos=>({...pos,...{targetIndex:pos.y*width+pos.x},sample:patchPixel(source,tile,pos.x-x,pos.y-y)}));
 return {target,pixels,unsupported:pixels.filter(p=>!p.sample.supported).map(p=>p.targetIndex)};
}
export function overlapRectangles(old,tile){return old.map(r=>intersection(r,tile)).filter(Boolean);}
export function withinCanvas(tile,x,y,width,height){try{const r=footprint(tile,x,y);return intersection(r,bounds(width,height))?.width===r.width&&intersection(r,bounds(width,height))?.height===r.height;}catch{return false;}}
export function supportMask(source,tile){return Array.from({length:tile.width*tile.height},(_,i)=>patchPixel(source,tile,i%tile.width,Math.floor(i/tile.width)).supported);}
export function sourceMap(source,tile){return Array.from({length:tile.width*tile.height},(_,i)=>{const p=patchPixel(source,tile,i%tile.width,Math.floor(i/tile.width));return {x:p.x,y:p.y};});}
