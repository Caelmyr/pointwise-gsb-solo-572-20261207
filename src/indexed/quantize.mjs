import {raster,pixel,resizeNearest,statistics,compare} from '../pixels/raster.mjs';

// Canonical RGB lexicographic ordering, used both for initial slot ordering
// and for deterministic, metric-neutral tie breaks.
export function rgbLex(a,b){
 for(let c=0;c<3;c++){if(a[c]!==b[c])return a[c]-b[c];}
 return 0;
}
export function sameRGB(a,b){return rgbLex(a,b)===0;}
export function rgbKey(rgb){return rgb.join(',');}
function validRGB(rgb){return Array.isArray(rgb)&&rgb.length===3&&rgb.every(v=>Number.isInteger(v)&&v>=0&&v<=255);}

// Prepare the source raster for an indexed-color job: real RGBA8, longest
// side at most 128 (nearest neighbor shrink), alpha only 0 or 255 this round.
export function prepareSource(image,maxSide=128){
 const checked=raster(image.width,image.height,image.data);
 for(let i=3;i<checked.data.length;i+=4){
  const a=checked.data[i];
  if(a!==0&&a!==255)throw Error('Indexed jobs this round accept alpha 0 or 255 only.');
 }
 if(!Number.isInteger(maxSide)||maxSide<1||maxSide>128)throw Error('Longest side limit must be 1..128.');
 const longest=Math.max(checked.width,checked.height);
 if(longest<=maxSide)return checked;
 const scale=maxSide/longest;
 const width=Math.max(1,Math.round(checked.width*scale)),height=Math.max(1,Math.round(checked.height*scale));
 const shrunk=resizeNearest(checked,width,height);
 for(let i=3;i<shrunk.data.length;i+=4){
  const a=shrunk.data[i];
  if(a!==0&&a!==255)throw Error('Resampled source produced a translucent alpha.');
 }
 return shrunk;
}

// Normalize the 1..16 distinct opaque candidate RGB colors.
export function normalizeCandidates(candidates){
 if(!Array.isArray(candidates)||candidates.length<1||candidates.length>16)throw Error('Provide 1..16 candidate RGB colors.');
 if(!candidates.every(validRGB))throw Error('Candidates must be integer opaque RGB triples.');
 const seen=new Map();
 for(const rgb of candidates){const key=rgbKey(rgb);if(!seen.has(key))seen.set(key,[...rgb]);}
 if(seen.size!==candidates.length)throw Error('Candidate colors must be pairwise distinct.');
 return [...seen.values()].sort(rgbLex);
}

// Squared RGB distance per channel sum; the /3 mean factor is applied when
// the error totals are reported. Transparent source pixels never participate.
export function rgbDistance(a,b){let d=0;for(let c=0;c<3;c++)d+=(a[c]-b[c])**2;return d;}

// Nearest opaque slot for one opaque pixel. Equal distance takes the
// lexicographically smaller RGB. Opaque pixels can never map to slot 0.
export function nearestSlot(rgb,palette){
 let best=1;
 for(let s=2;s<palette.length;s++){
  const dNow=rgbDistance(rgb,palette[s]),dBest=rgbDistance(rgb,palette[best]);
  if(dNow<dBest||(dNow===dBest&&rgbLex(palette[s],palette[best])<0))best=s;
 }
 return best;
}

// Enumerate every opaque palette subset of size 1..maxOpaque from the
// candidate list (at most C(16,4)=1820 + smaller sets: finite and small).
function combinations(list,maxSize){
 const out=[];
 const visit=(start,chosen)=>{
  if(chosen.length>0&&chosen.length<=maxSize)out.push(chosen.slice());
  if(chosen.length===maxSize||start===list.length)return;
  for(let i=start;i<list.length;i++){chosen.push(i);visit(i+1,chosen);chosen.pop();}
 };
 visit(0,[]);
 return out;
}

// Build the index plane and full/window error totals for one opaque subset.
export function evaluatePalette(source,candidateIndices,candidates,window){
 const opaque=candidateIndices.map(i=>candidates[i]).sort(rgbLex);
 const palette=[[0,0,0],...opaque]; // slot 0 transparent, opaque slots from 1
 const width=source.width,height=source.height;
 const indices=new Uint8Array(width*height);
 const used=new Set();
 let totalSquared=0,totalCount=0;
 const samples=[]; // opaque pixels with coordinates
 for(let p=0;p<width*height;p++){
  const x=p%width,y=Math.floor(p/width),rgba=pixel(source,x,y);
  if(rgba[3]===0){indices[p]=0;continue;}
  const color=rgba.slice(0,3);
  const slot=nearestSlot(color,palette);
  indices[p]=slot;used.add(slot);
  const d=rgbDistance(rgba,palette[slot]);
  totalSquared+=d;totalCount++;
  samples.push({p,x,y,rgb:rgba.slice(0,3),slot,d});
 }
 // Empty opaque slots are not a real palette: every adopted slot must be used.
 if(used.size!==opaque.length)return null;
 const global={squared:totalSquared,count:totalCount,mse:totalCount?totalSquared/(3*totalCount):null};
 let region=null;
 if(window){
  const inside=samples.filter(s=>s.x>=window.x&&s.x<window.x+window.width&&s.y>=window.y&&s.y<window.y+window.height);
  if(!inside.length)region={evaluable:false,squared:0,count:0,mse:null};
  else{
   const squared=inside.reduce((sum,s)=>sum+s.d,0);
   region={evaluable:true,squared,count:inside.length,mse:squared/(3*inside.length)};
  }
 }
 return {opaque,palette,indices,used:[...used].sort((a,b)=>a-b),global,region};
}

function dominates(a,b){
 // a dominates b on the two real metrics (smaller is better); strict on at
 // least one and never worse on the other. Non-evaluable regions cannot be
 // ranked against each other.
 if(a.regionMse===null||b.regionMse===null)return false;
 const gA=a.globalMse<=b.globalMse,rA=a.regionMse<=b.regionMse;
 return (gA&&rA)&&(a.globalMse<b.globalMse||a.regionMse<b.regionMse);
}

// Run the whole finite search and adopt one feasible, non-dominated palette.
// Returns null (no solution -> keep the original) when nothing fits both
// budget lines. The choice between tied Pareto members is the lexicographically
// smallest opaque RGB tuple, which favors neither error metric.
export function runOrder(sourceImage,{candidates,K=5,window=null,globalBudget=5000,windowBudget=5000,maxSide=128}={}){
 if(!Number.isInteger(K)||K<2||K>5)throw Error('Total slot count K must be 2..5 (slot 0 included).');
 if(![globalBudget,windowBudget].every(v=>Number.isFinite(v)&&v>=0))throw Error('Error budget lines must be nonnegative numbers.');
 if(window){
  if(![window.x,window.y,window.width,window.height].every(Number.isInteger)||window.width<1||window.height<1||
   window.x<0||window.y<0||window.x+window.width>sourceImage.width||window.y+window.height>sourceImage.height)
   throw Error('Evaluation window must be an integer rectangle inside the source.');
 }
 const source=prepareSource(sourceImage,maxSide);
 const cand=normalizeCandidates(candidates);
 const maxOpaque=Math.min(K-1,cand.length);
 const support=statistics(source).support;
 if(!support)throw Error('Source has no opaque pixels to quantize.');
 const evaluated=[];
 for(const combo of combinations(cand,maxOpaque)){
  const result=evaluatePalette(source,combo,cand,window);
  if(!result)continue;
  if(result.global.mse>globalBudget)continue;
  // A window with no opaque original pixel is explicitly not evaluable: it can
  // neither pass nor fail the window line, and is never scored as error 0.
  if(result.region&&!result.region.evaluable)continue;
  if(result.region&&result.region.evaluable&&result.region.mse>windowBudget)continue;
  evaluated.push({
   combo,
   opaque:result.opaque,
   palette:result.palette,
   indices:result.indices,
   used:result.used,
   globalMse:result.global.mse,
   globalSquared:result.global.squared,
   globalCount:result.global.count,
   regionMse:result.region&&result.region.evaluable?result.region.mse:null,
   regionSquared:result.region&&result.region.evaluable?result.region.squared:null,
   regionCount:result.region&&result.region.evaluable?result.region.count:0,
   regionEvaluable:result.region?result.region.evaluable:true
  });
 }
 if(!evaluated.length)return null;
 const pareto=evaluated.filter(c=>!evaluated.some(o=>dominates(o,c)));
 pareto.sort((a,b)=>{
  const la=a.opaque.map(rgbKey).join('|'),lb=b.opaque.map(rgbKey).join('|');
  return la<lb?-1:la>lb?1:0;
 });
 const adopted=pareto[0];
 return {
  source,
  candidates:cand,
  K,
  window:window?{...window}:null,
  budgets:{global:globalBudget,window:windowBudget},
  candidatesChecked:combinations(cand,maxOpaque).length,
  feasible:evaluated,
  pareto,
  adopted
 };
}

// Reconstruct the RGBA raster implied by an index plane and a palette whose
// slot 0 is the transparent [0,0,0,0].
export function renderIndexed(width,height,indices,paletteRGBA){
 const data=new Array(width*height*4).fill(0);
 for(let p=0;p<width*height;p++){
  const slot=indices[p];
  if(slot===0){data[p*4+3]=0;continue;}
  const rgb=paletteRGBA[slot];
  data[p*4]=rgb[0];data[p*4+1]=rgb[1];data[p*4+2]=rgb[2];data[p*4+3]=255;
 }
 return raster(width,height,data);
}

// Current post-edit error of an index plane against the original source:
// never confused with the frozen quantization error.
export function currentError(source,indices,palette){
 let squared=0,count=0;
 for(let p=0;p<source.width*source.height;p++){
  const x=p%source.width,y=Math.floor(p/source.width),rgba=pixel(source,x,y);
  if(rgba[3]===0)continue;
  const slot=indices[p];
  if(slot===0)throw Error('Opaque original pixel is bound to the transparent slot.');
  squared+=rgbDistance(rgba.slice(0,3),palette[slot]);count++;
 }
 return {squared,count,mse:count?squared/(3*count):null};
}

export {compare};
