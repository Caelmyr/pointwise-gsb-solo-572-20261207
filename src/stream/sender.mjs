// Sender workbench: build the <=128 edge RGBA8 send original, produce both
// interoperable PNG encodings, and choose a first-batch scheme against the
// work-order hard lines. Coverage is measured by feeding the real truncated
// bytes through the streaming receiver — never estimated from byte ratios.
import {raster,resizeNearest,fingerprint} from '../pixels/service.mjs';
import {encodeNonInterlaced,encodeAdam7} from './codec.mjs';
import {ProgressivePNGReceiver} from './receiver.mjs';

export const MAX_EDGE=128;
export function sendOriginal(image){
 const checked=raster(image.width,image.height,image.data);
 const longest=Math.max(checked.width,checked.height);
 if(longest<=MAX_EDGE)return checked;
 const scale=MAX_EDGE/longest;
 return resizeNearest(checked,Math.max(1,Math.round(checked.width*scale)),Math.max(1,Math.round(checked.height*scale)));
}
export function encodings(image){
 const original=sendOriginal(image);
 return {
  original,
  fingerprint:fingerprint(original),
  nonInterlaced:encodeNonInterlaced(original),
  adam7:encodeAdam7(original)
 };
}
function rectHits(mask,rect){
 let n=0;
 for(let y=rect.y;y<rect.y+rect.height;y++)for(let x=rect.x;x<rect.x+rect.width;x++)if(mask.known[y*mask.width+x])n++;
 return n;
}
// Simulate the first batch exactly as the receiver will see it: the budget
// counts from the first signature byte and may cut anywhere.
export function firstBatchResult(pngBytes,budget,rect){
 if(!Number.isInteger(budget)||budget<1)throw Error('First batch budget must be a positive byte count.');
 const cut=Math.min(budget,pngBytes.length);
 const receiver=new ProgressivePNGReceiver();
 receiver.feed(pngBytes.subarray(0,cut));
 const mask=receiver.mask();
 return {
  bytes:Uint8Array.from(pngBytes.subarray(0,cut)),
  cut,
  snapshot:receiver.snapshot(),
  mask,
  totalKnown:receiver.snapshot().knownCount,
  rectKnown:rect?rectHits(mask,rect):0,
  quarantined:receiver.quarantined
 };
}
function dominates(a,b){return a.totalKnown>=b.totalKnown&&a.rectKnown>=b.rectKnown&&(a.totalKnown>b.totalKnown||a.rectKnown>b.rectKnown);}
// Work order: {budget, minTotalPixels, rect:{x,y,width,height}, minRectPixels}
// Hard lines are checked against the real first-batch parse. The tool adopts
// exactly one scheme that is feasible and not dominated by the other feasible
// scheme. If neither is feasible, nothing is adopted and the sender keeps the
// original plan. When the two feasible schemes are incomparable, the rule is to
// prefer the larger total confirmed pixel count, then the larger rectangle
// count; the report states what the adopted scheme sacrificed.
export function planFirstBatch(png,order){
 const rect=order.rect;
 if(rect){
  if(![rect.x,rect.y,rect.width,rect.height].every(Number.isInteger)||rect.width<1||rect.height<1)throw Error('Work-order rectangle must be a nonempty integer rectangle.');
  if(rect.x<0||rect.y<0||rect.x+rect.width>png.original.width||rect.y+rect.height>png.original.height)throw Error('Work-order rectangle is outside the send original.');
 }
 const minTotal=order.minTotalPixels??0,minRect=order.minRectPixels??0;
 const candidates=[
  {scheme:'nonInterlaced',label:'non-interlaced scanlines',bytes:png.nonInterlaced,...firstBatchResult(png.nonInterlaced,order.budget,rect)},
  {scheme:'adam7',label:'standard Adam7',bytes:png.adam7,...firstBatchResult(png.adam7,order.budget,rect)}
 ];
 for(const c of candidates){
  c.feasible=!c.quarantined&&c.totalKnown>=minTotal&&c.rectKnown>=minRect;
 }
 const feasible=candidates.filter(c=>c.feasible);
 const report={
  order:structuredClone(order),
  candidates:candidates.map(({bytes,...rest})=>({...rest,fullSize:png[rest.scheme==='nonInterlaced'?'nonInterlaced':'adam7'].length})),
  feasible:feasible.map(c=>c.scheme),
  adopted:null,
  tradeoff:null,
  reason:null
 };
 if(!feasible.length){
  report.reason='no-feasible-encoding';
  return report;
 }
 const front=feasible.filter(c=>!feasible.some(other=>dominates(other,c)));
 let adopted;
 if(front.length===1)adopted=front[0];
 else{
  // Incomparable feasible schemes: deterministic rule, sacrifice disclosed.
  adopted=[...front].sort((a,b)=>b.totalKnown-a.totalKnown||b.rectKnown-a.rectKnown||a.scheme.localeCompare(b.scheme))[0];
  const other=front.find(c=>c!==adopted);
  adopted.sacrificed=other?{scheme:other.scheme,totalKnown:other.totalKnown,rectKnown:other.rectKnown}:null;
 }
 report.adopted=adopted.scheme;
 const picked=candidates.find(c=>c.scheme===adopted.scheme);
 report.firstBytes=picked.bytes;
 report.mask=picked.mask;
 if(front.length>1){
  const other=front.find(c=>c!==adopted);
  report.tradeoff={
   adopted:adopted.scheme,
   sacrificed:other.scheme,
   adoptedTotal:adopted.totalKnown,
   adoptedRect:adopted.rectKnown,
   otherTotal:other.totalKnown,
   otherRect:other.rectKnown,
   note:`Adopted ${adopted.label} for ${adopted.totalKnown} total confirmed pixels; it gives up the ${other.scheme} rectangle advantage (${other.rectKnown} vs ${adopted.rectKnown} in-rectangle pixels).`
  };
 }
 return report;
}
export function proofFormulaImage(size=16){
 const image=raster(size,size,Array(size*size*4).fill(0));
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const i=y*size+x;
  image.data[i*4]=(17*x)%256;
  image.data[i*4+1]=(13*y)%256;
  image.data[i*4+2]=(7*x+3*y)%256;
  image.data[i*4+3]=255;
 }
 return image;
}
// The fixed 16x16 proof is the formula image with exactly one transparent
// original pixel; its RGB channels keep the formula values.
export function fixedProofImage(){
 const image=proofFormulaImage(16);
 image.data[(14*16+14)*4+3]=0;
 return image;
}
