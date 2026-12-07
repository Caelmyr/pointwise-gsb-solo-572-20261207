// Stream sources: registered from actual selected PNG bytes or arbitrary
// contiguous fragments. The receiver never sees the sender original, the
// platform-loaded full image, or the live canvas — only bytes fed to it.
import {fingerprint} from '../pixels/service.mjs';
import {ProgressivePNGReceiver} from './receiver.mjs';

export function streamSource(id,receiver){
 if(typeof id!=='string'||!id.trim()||id.length>80)throw Error('Stream source ID required.');
 if(!(receiver instanceof ProgressivePNGReceiver))throw Error('A streaming PNG receiver is required.');
 const header=receiver.header;
 const width=header?.width??0,height=header?.height??0;
 return {
  kind:'stream',
  id,
  bytes:Array.from(receiver.bytes.flat), // actual bytes only; derived state is rebuilt
  width,
  height,
  hash:receiver.complete?fingerprint({width,height,data:receiver.rgba}):null
 };
}
// Re-parse saved bytes from scratch. Saved projects carry no known/passed
// caches: every mask and pixel decision is re-derived here.
export function reparseStream(raw){
 if(raw?.kind!=='stream'||!Array.isArray(raw.bytes)||!raw.id)throw Error('Invalid stream source archive.');
 const receiver=new ProgressivePNGReceiver();
 receiver.feed(Uint8Array.from(raw.bytes));
 return {raw:{...raw,bytes:Array.from(raw.bytes)},receiver};
}
export class StreamRegistry{
 constructor(){this.map=new Map();}
 register(raw){
  const {raw:clean,receiver}=reparseStream(raw);
  const existing=this.map.get(clean.id);
  if(existing&&JSON.stringify(existing.raw.bytes)!==JSON.stringify(clean.bytes))throw Error('Stream source ID already binds different bytes.');
  this.map.set(clean.id,{raw:clean,receiver});
  return this;
 }
 get(id){const entry=this.map.get(id);if(!entry)throw Error(`Unknown stream source ${id}.`);return entry;}
 ids(){return [...this.map.keys()];}
}
