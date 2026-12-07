export {empty,register,prepare,apply,rebuild,undo,prepareSlotEdit,applySlotEdit} from './state.mjs';
import {rebuild,prepare,apply} from './state.mjs';
import {pixel} from '../pixels/service.mjs';
export function coverage(state){return {total:state.owners.length,covered:state.owners.filter(Boolean).length,missing:state.owners.flatMap((v,i)=>v?[]:[i])};}
export function ownerAt(state,x,y){pixel(state.image,x,y);return state.owners[y*state.width+x];}
export function previewImage(state,plan){return apply(state,plan).image;}
export function verifyReplay(raw){
 const replay=rebuild(raw);
 if(JSON.stringify(raw.image)!==JSON.stringify(replay.image)||JSON.stringify(raw.owners)!==JSON.stringify(replay.owners)||JSON.stringify(raw.history)!==JSON.stringify(replay.history))throw Error('Pixels or source ownership fail replay.');
 return replay;
}
export function adopt(state,spec){return apply(state,prepare(state,spec));}
export function provenanceRows(state){return state.owners.map((owner,i)=>({x:i%state.width,y:Math.floor(i/state.width),rgba:pixel(state.image,i%state.width,Math.floor(i/state.width)),owner}));}
export function sourceUsage(state){const counts={};for(const owner of state.owners)if(owner)counts[owner.source]=(counts[owner.source]??0)+1;return counts;}
export function unchangedOutside(before,after,rect){
 if(before.width!==after.width||before.height!==after.height)return false;
 for(let y=0;y<before.height;y++)for(let x=0;x<before.width;x++)if(!(x>=rect.x&&y>=rect.y&&x<rect.x+rect.width&&y<rect.y+rect.height)&&JSON.stringify(pixel(before.image,x,y))!==JSON.stringify(pixel(after.image,x,y)))return false;
 return true;
}
export function changeCount(before,after){return before.owners.reduce((sum,p,i)=>sum+Number(JSON.stringify(p)!==JSON.stringify(after.owners[i])),0);}
