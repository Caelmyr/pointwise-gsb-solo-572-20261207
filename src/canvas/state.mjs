import {raster,pixel,validateSource} from '../pixels/service.mjs';
import {patch,placement,patchPixel} from '../geometry/service.mjs';
import {overlapCosts,rectangleSeams} from '../seams/service.mjs';
import {rotatedSize,localToSource} from '../geometry/transform.mjs';
import {StreamRegistry,reparseStream} from '../stream/source.mjs';

export function empty(width=16,height=16){
 const image=raster(width,height,Array(width*height*4).fill(0));
 return {version:'Tile Weft/1',width,height,image,owners:Array(width*height).fill(null),sources:{},streams:{},history:[]};
}
export function register(state,source){
 const checked=validateSource(source);const old=state.sources[checked.id];
 if(old&&old.hash!==checked.hash)throw Error('Source ID already binds different pixels.');
 return {...state,sources:{...state.sources,[checked.id]:checked}};
}
function registryFrom(state){
 const registry=new StreamRegistry();
 for(const raw of Object.values(state.streams??{}))registry.register(raw);
 return registry;
}
export function registerStream(state,raw){
 const registry=registryFrom(state);
 registry.register(raw);
 const streams={};
 for(const id of registry.ids())streams[id]=registry.get(id).raw;
 return {...state,streams};
}
export function prepare(state,spec){
 if(spec.stream){
  return prepareStream(state,spec);
 }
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
// Stream window: every cell must be confirmed known in a non-quarantined
// received piece before ANY canvas pixel changes. Known transparent pixels are
// valid originals (alpha 0 erases old canvas), distinct from uncovered canvas.
function streamWindowKnown(receiver,window,turn){
 const size=rotatedSize(window.width,window.height,turn);
 const cells=[];
 for(let v=0;v<size.height;v++)for(let u=0;u<size.width;u++){
  const pos=localToSource(window,turn,u,v);
  const known=receiver.isKnown(pos.x,pos.y);
  cells.push({u,v,...pos,known,rgba:known?receiver.pixel(pos.x,pos.y):null});
 }
 return cells;
}
export function prepareStream(state,spec){
 const turn=spec.turn??0;
 const registry=registryFrom(state);
 const receiver=registry.get(spec.source).receiver;
 if(receiver.quarantined)throw Error(`Received piece is quarantined (${receiver.reason}); window cannot be adopted.`);
 const window=spec.window;
 const size=rotatedSize(window.width,window.height,turn);
 if(![window.x,window.y,window.width,window.height].every(Number.isInteger)||window.width<1||window.height<1)throw Error('Integer nonempty source window required.');
 if(window.x<0||window.y<0||window.x+window.width>receiver.header.width||window.y+window.height>receiver.header.height)throw Error('Stream window exceeds received image.');
 if(!Number.isInteger(spec.x)||!Number.isInteger(spec.y)||spec.x<0||spec.y<0||spec.x+size.width>state.width||spec.y+size.height>state.height)throw Error('Patch exceeds canvas.');
 const cells=streamWindowKnown(receiver,window,turn);
 const missing=cells.filter(c=>!c.known).map(c=>({x:c.x,y:c.y}));
 if(missing.length){
  const err=Error('Stream window is not fully confirmed; canvas left unchanged.');
  err.code='incomplete-window';err.missing=missing;throw err;
 }
 // All cells known: build the tile with real RGBA (including alpha 0 erasure).
 const tile={source:spec.source,hash:null,window:{...window},turn,...size};
 const targetCells=[];
 for(let v=0;v<size.height;v++)for(let u=0;u<size.width;u++){
  const pos=localToSource(window,turn,u,v);
  targetCells.push({x:spec.x+u,y:spec.y+v,targetIndex:(spec.y+v)*state.width+(spec.x+u),sample:{x:pos.x,y:pos.y,rgba:receiver.pixel(pos.x,pos.y)}});
 }
 const old=targetCells.map(p=>state.owners[p.targetIndex]?pixel(state.image,p.x,p.y):null);
 const incoming=targetCells.map(p=>p.sample.rgba);
 const costs=overlapCosts(old,incoming,size.width,size.height);
 const seams=rectangleSeams(costs,spec.left??0,spec.top??0);
 const changes=targetCells.flatMap((p,i)=>{
  if(!seams.take[i])return [];
  return [{index:p.targetIndex,x:p.x,y:p.y,rgba:p.sample.rgba,owner:{stream:spec.source,x:p.sample.x,y:p.sample.y,step:state.history.length}}];
 });
 if(!changes.length)throw Error('Patch has no writable pixels.');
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
 for(const source of Object.values(raw.sources??{}))state=register(state,source);
 for(const stream of Object.values(raw.streams??{}))state=registerStream(state,stream);
 for(const action of raw.history.slice(0,count)){const p=prepare(state,action.spec);if(JSON.stringify(p.seams)!==JSON.stringify(action.seams)||p.changes.length!==action.changed)throw Error('Seam or change ledger differs.');state=apply(state,p);}
 return state;
}
export function undo(state){if(!state.history.length)throw Error('Nothing to undo.');return rebuild(state,state.history.length-1);}
