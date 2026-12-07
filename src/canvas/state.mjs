import {raster,pixel,validateSource} from '../pixels/service.mjs';
import {patch,placement,patchPixel} from '../geometry/service.mjs';
import {overlapCosts,rectangleSeams} from '../seams/service.mjs';
import {editSlot,ownerFollowsSlot,indexedSourceHash,resetToBasePalette} from '../indexed/service.mjs';
export function empty(width=16,height=16){
 const image=raster(width,height,Array(width*height*4).fill(0));
 return {version:'Tile Weft/2',width,height,image,owners:Array(width*height).fill(null),sources:{},history:[]};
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
  const owner={source:source.id,hash:source.hash,x:p.sample.x,y:p.sample.y,step:state.history.length};
  if(source.kind==='indexed'){
   owner.kind='indexed';owner.paletteId=source.paletteId;owner.jobId=source.jobId;owner.slot=p.sample.slot;
  }
  return [{index:p.targetIndex,x:p.x,y:p.y,rgba:p.sample.rgba,owner}];
 });
 if(!changes.length)throw Error('Patch has no supported writable pixels.');
 return {base:state.history.length,spec:structuredClone(spec),tile,seams,changes};
}
export function apply(state,plan){
 if(plan.base!==state.history.length)throw Error('Plan belongs to another canvas revision.');
 const fresh=prepare(state,plan.spec);if(JSON.stringify(fresh)!==JSON.stringify(plan))throw Error('Patch plan changed.');
 const image=raster(state.width,state.height,state.image.data),owners=structuredClone(state.owners);
 for(const row of fresh.changes){image.data.splice(4*row.index,4,...row.rgba);owners[row.index]=row.owner;}
 return {...state,image,owners,history:[...state.history,{kind:'patch',spec:structuredClone(plan.spec),seams:structuredClone(plan.seams),changed:plan.changes.length}]};
}

// Plan a real slot edit. Only owners bound to the same palette identity and
// referencing exactly this slot move. Same-RGB ordinary RGBA sources, other
// palette IDs and pixels since overwritten (their owner changed) stay put.
export function prepareSlotEdit(state,sourceId,slot,rgb){
 const source=state.sources[sourceId];
 if(!source||source.kind!=='indexed')throw Error('Select a registered indexed source.');
 const edited=editSlot(source,slot,rgb);
 const changes=[];
 for(let p=0;p<state.owners.length;p++){
  const owner=state.owners[p];
  if(!ownerFollowsSlot(owner,source,slot))continue;
  changes.push({index:p,x:p%state.width,y:Math.floor(p/state.width),rgba:[...edited.paletteRGB[slot],255],owner:structuredClone(owner)});
 }
 return {base:state.history.length,sourceId,paletteId:source.paletteId,jobId:source.jobId,slot,rgb:[...rgb],changes,edited};
}
export function applySlotEdit(state,plan){
 if(plan.base!==state.history.length)throw Error('Slot edit belongs to another canvas revision.');
 const source=state.sources[plan.sourceId];
 if(!source||source.kind!=='indexed'||source.paletteId!==plan.paletteId)throw Error('Slot edit source binding changed.');
 const edited=editSlot(source,plan.slot,plan.rgb);
 const image=raster(state.width,state.height,state.image.data),owners=structuredClone(state.owners);
 for(const row of plan.changes){
  image.data.splice(4*row.index,4,...row.rgba);
  owners[row.index]=structuredClone(row.owner);
 }
 const sources={...state.sources,[plan.sourceId]:edited};
 const history=[...state.history,{kind:'slot-edit',source:plan.sourceId,paletteId:plan.paletteId,jobId:plan.jobId,slot:plan.slot,rgb:[...plan.rgb],changed:plan.changes.length}];
 return {...state,image,owners,sources,history};
}

export function rebuild(raw,count=raw.history.length){
 if(!['Tile Weft/1','Tile Weft/2'].includes(raw?.version)||!Array.isArray(raw.history)||!Number.isInteger(count)||count<0||count>raw.history.length)throw Error('Invalid image history.');
 let state=empty(raw.width,raw.height);
 state.version=raw.version;
 // Indexed sources start from their immutable adopted base palette; every
 // slot edit is then replayed from history instead of inherited as a cache.
 for(const source of Object.values(raw.sources)){
  const checked=validateSource(source); // normalizes JSON array-like indices
  state=register(state,checked.kind==='indexed'?resetToBasePalette(checked):checked);
 }
 for(const action of raw.history.slice(0,count)){
  if(action.kind==='slot-edit'){
   const plan=prepareSlotEdit(state,action.source,action.slot,action.rgb);
   if(plan.changes.length!==action.changed||plan.paletteId!==action.paletteId)throw Error('Slot edit ledger differs.');
   state=applySlotEdit(state,plan); // also persists the edited source binding
  }else{
   const spec=action.spec;
   const p=prepare(state,spec);
   if(JSON.stringify(p.seams)!==JSON.stringify(action.seams)||p.changes.length!==action.changed)throw Error('Seam or change ledger differs.');
   state=apply(state,p);
  }
 }
 return state;
}
export function undo(state){if(!state.history.length)throw Error('Nothing to undo.');return rebuild(state,state.history.length-1);}
