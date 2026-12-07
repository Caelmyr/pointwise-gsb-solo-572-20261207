import {runOrder,renderIndexed} from './quantize.mjs';
import {createIndexedSource} from './service.mjs';
import {fingerprint} from '../pixels/raster.mjs';

// Stable identifiers derived from real inputs, so two runs of the same job are
// recognizable yet distinct source images never collide.
function stableId(prefix,parts){
 let h=2166136261;
 for(const token of parts.map(String))for(let i=0;i<token.length;i++)h=Math.imul(h^token.charCodeAt(i),16777619)>>>0;
 return `${prefix}-${h.toString(16).padStart(8,'0')}`;
}

// Run an order against a real RGBA image and, when a feasible non-dominated
// palette exists, adopt one and return a registered-ready indexed source.
// On no feasible palette the original is kept (null result, never a guess).
export function adoptOrder({image,candidates,K,window,globalBudget,windowBudget,maxSide=128,idPrefix='IX'}){
 const result=runOrder(image,{candidates,K,window,globalBudget,windowBudget,maxSide});
 if(!result)return {adopted:null,noSolution:true,order:null};
 const a=result.adopted;
 const sourceImage=result.source;
 const paletteRGB=[[0,0,0],...a.opaque];
 const jobId=stableId('job',[fingerprint(sourceImage),K,JSON.stringify(result.candidates),JSON.stringify(window),globalBudget,windowBudget]);
 const paletteId=stableId('pal',[jobId,...paletteRGB.map(c=>c.join('.'))]);
 const id=`${idPrefix}-${paletteId.slice(-6)}`;
 const quantReport={
  jobId,paletteId,
  adopted:{globalMse:a.globalMse,regionMse:a.regionMse,regionEvaluable:a.regionEvaluable,globalSquared:a.globalSquared,globalCount:a.globalCount,regionSquared:a.regionSquared,regionCount:a.regionCount},
  budgets:result.budgets,
  window:result.window,
  pareto:result.pareto.map(p=>({opaque:p.opaque.map(rgb=>[...rgb]),globalMse:p.globalMse,regionMse:p.regionMse}))
 };
 const source=createIndexedSource({
  id,jobId,paletteId,
  width:sourceImage.width,height:sourceImage.height,
  indices:a.indices,paletteRGB,
  originalRGBA:sourceImage,quantReport
 });
 return {adopted:source,noSolution:false,order:result,toneLoss:describeToneLoss(result)};
}

// When no single palette wins both metrics, explain in plain terms where the
// adopted image loses tone relative to the other Pareto member.
export function describeToneLoss(order){
 if(order.pareto.length<=1)return 'One palette dominates both error lines; no tone trade-off.';
 const adopted=order.adopted;
 const other=order.pareto.find(p=>p!==adopted);
 const bits=[];
 if(other.globalMse<adopted.globalMse)bits.push(`whole-image MSE is higher (${adopted.globalMse.toFixed(2)} vs ${other.globalMse.toFixed(2)}): distant bright/dark tones are pulled toward the adopted slots`);
 if(adopted.regionMse===null)bits.push('the evaluation window has no opaque original pixel, so it cannot be scored');
 else if(other.regionMse<adopted.regionMse)bits.push(`the marked window MSE is higher (${adopted.regionMse} vs ${other.regionMse}): the marker tone is less faithfully matched`);
 if(!bits.length)return 'Adopted palette is not worse on either metric.';
 return `Tone trade-off: ${bits.join('; ')}. The alternative non-dominated palette was [${other.opaque.map(c=>c.join('/')).join('], [')}].`;
}
