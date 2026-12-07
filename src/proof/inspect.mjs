import {pixel,raster,fingerprint} from '../pixels/service.mjs';
import {reparseStream} from '../stream/source.mjs';
export function inspectPixels(image,owners,sources,streams={}){
 raster(image.width,image.height,image.data);
 if(!Array.isArray(owners)||owners.length!==image.width*image.height)throw Error('Ownership raster required.');
 const streamParsed={};
 for(const [id,raw] of Object.entries(streams??{}))streamParsed[id]=reparseStream(raw).receiver;
 const errors=[],missing=[];
 for(let i=0;i<owners.length;i++){
  const x=i%image.width,y=Math.floor(i/image.width),actual=pixel(image,x,y),owner=owners[i];
  if(!owner){missing.push(i);if(actual.some(v=>v!==0))errors.push({x,y,reason:'unowned-visible-pixel'});continue;}
  if(owner.stream!==undefined){
   // Confirmed transparent stream sources are legal owners and must not be
   // merged with the uncovered-canvas state (owner === null).
   const receiver=streamParsed[owner.stream];
   if(!receiver)throw Error('Stream source binding is missing.');
   if(receiver.quarantined){errors.push({x,y,reason:'quarantined-stream-source'});continue;}
   if(!receiver.isKnown(owner.x,owner.y)){errors.push({x,y,reason:'stream-source-not-received'});continue;}
   let expected;
   try{expected=receiver.pixel(owner.x,owner.y);}catch{errors.push({x,y,reason:'stream-source-coordinate'});continue;}
   if(expected.some((v,c)=>v!==actual[c]))errors.push({x,y,reason:'pixel-mismatch',expected,actual});
   continue;
  }
  const source=sources[owner.source];
  if(!source||fingerprint(source.image)!==owner.hash){errors.push({x,y,reason:'source-binding'});continue;}
  let expected;
  try{expected=pixel(source.image,owner.x,owner.y);}catch{errors.push({x,y,reason:'source-coordinate'});continue;}
  if(!expected[3])errors.push({x,y,reason:'unsupported-source'});
  else if(expected.some((v,c)=>v!==actual[c]))errors.push({x,y,reason:'pixel-mismatch',expected,actual});
 }
 return {status:errors.length?'reject':missing.length?'partial':'accept',errors,missing,checked:owners.length-missing.length};
}
export function compareReceived(expected,received){
 if(expected.width!==received.width||expected.height!==received.height)return {status:'reject',reason:'dimensions'};
 const errors=[];
 for(let i=0;i<expected.width*expected.height;i++){
  const a=pixel(expected,i%expected.width,Math.floor(i/expected.width)),b=pixel(received,i%received.width,Math.floor(i/received.width));
  if(a.some((v,c)=>v!==b[c]))errors.push({x:i%expected.width,y:Math.floor(i/expected.width),expected:a,actual:b});
 }
 return {status:errors.length?'reject':'accept',errors,checked:expected.width*expected.height};
}
export function edgeEnergy(image){
 let sum=0,count=0;
 for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++)for(const [u,v] of [[x+1,y],[x,y+1]])if(u<image.width&&v<image.height){
  const a=pixel(image,x,y),b=pixel(image,u,v);if(!a[3]||!b[3])continue;sum+=a.slice(0,3).reduce((s,n,c)=>s+(n-b[c])**2,0)/3;count++;
 }
 return {sum,count,mean:count?sum/count:0};
}
export function seamPairs(owners,width,height){
 const pairs=[];
 for(let i=0;i<owners.length;i++)for(const j of [i%width+1<width?i+1:-1,i+width<owners.length?i+width:-1])if(j>=0&&owners[i]&&owners[j]&&owners[i].step!==owners[j].step)pairs.push([i,j]);
 return pairs;
}
