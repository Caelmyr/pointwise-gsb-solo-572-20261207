import {raster,pixel,validateSource} from '../pixels/service.mjs';
import {patch,placement,patchPixel} from '../geometry/service.mjs';
import {overlapCosts,rectangleSeams} from '../seams/service.mjs';
export function empty(width=16,height=16){
 const image=raster(width,height,Array(width*height*4).fill(0));
 return {version:'Tile Weft/1',width,height,image,owners:Array(width*height).fill(null),sources:{},history:[]};
}
export function register(state,source){
 const checked=validateSource(source);const old=state.sources[checked.id];
 if(old&&old.hash!==checked.hash)throw Error('Source ID already binds different pixels.');
 return {...state,sources:{...state.sources,[checked.id]:checked}};
}
export function prepare(state,spec){
 const source=state.sources[spec.source];if(!source)throw Error('Register a real source.');
 const tile=patch(source,spec.window,spec.turn??0);
 const placed=placement(source,tile,spec.x,spec.y,state.width,state.height);
 const old=placed.pixels.map(p=>state.owners[p.targetIndex]?pixel(state.image,p.x,p.y):null);
 const incoming=placed.pixels.map(p=>p.sample.supported?p.sample.rgba:null);
 const costs=overlapCosts(old,incoming,tile.width,tile.height);
 const seams=rectangleSeams(costs,spec.left??0,spec.top??0);
 const changes=placed.pixels.flatMap((p,i)=>{
  if(!p.sample.supported||!seams.take[i])return [];
  return [{index:p.targetIndex,x:p.x,y:p.y,rgba:p.sample.rgba,owner:{source:source.id,hash:source.hash,x:p.sample.x,y:p.sample.y,step:state.history.length}}];
 });
 if(!changes.length)throw Error('Patch has no supported writable pixels.');
 return {base:state.history.length,spec:structuredClone(spec),tile,seams,changes};
}
export function apply(state,plan){
 if(plan.base!==state.history.length)throw Error('Plan belongs to another canvas revision.');
 const fresh=prepare(state,plan.spec);if(JSON.stringify(fresh)!==JSON.stringify(plan))throw Error('Patch plan changed.');
 const image=raster(state.width,state.height,state.image.data),owners=structuredClone(state.owners);
 for(const row of fresh.changes){image.data.splice(4*row.index,4,...row.rgba);owners[row.index]=row.owner;}
 return {...state,image,owners,history:[...state.history,{spec:structuredClone(plan.spec),seams:structuredClone(plan.seams),changed:plan.changes.length}]};
}
export function rebuild(raw,count=raw.history.length){
 if(raw?.version!=='Tile Weft/1'||!Array.isArray(raw.history)||!Number.isInteger(count)||count<0||count>raw.history.length)throw Error('Invalid image history.');
 let state=empty(raw.width,raw.height);
 for(const source of Object.values(raw.sources))state=register(state,source);
 for(const action of raw.history.slice(0,count)){const p=prepare(state,action.spec);if(JSON.stringify(p.seams)!==JSON.stringify(action.seams)||p.changes.length!==action.changed)throw Error('Seam or change ledger differs.');state=apply(state,p);}
 return state;
}
export function undo(state){if(!state.history.length)throw Error('Nothing to undo.');return rebuild(state,state.history.length-1);}
