export {matrix,vertical,horizontal,transpose,pathCost,difference,independentMinimum} from './dynamic.mjs';
import {vertical,horizontal,difference,pathCost} from './dynamic.mjs';
export function overlapCosts(existing,incoming,width,height){
 if(existing.length!==width*height||incoming.length!==width*height)throw Error('Pixel grid size mismatch.');
 return Array.from({length:height},(_,y)=>Array.from({length:width},(_,x)=>{const i=y*width+x;return existing[i]&&incoming[i]?difference(existing[i],incoming[i]):0;}));
}
export function rectangleSeams(costs,left,top){
 const height=costs.length,width=costs[0].length;
 if(!Number.isInteger(left)||!Number.isInteger(top)||left<0||top<0||left>=width||top>=height)throw Error('Overlap must leave a new region.');
 const v=left?vertical(costs.map(row=>row.slice(0,left))):null;
 const h=top?horizontal(costs.slice(0,top)):null;
 const take=Array.from({length:width*height},(_,i)=>{
  const x=i%width,y=Math.floor(i/width);
  return !(v&&x<v.path[y]||h&&y<h.path[x]);
 });
 return {vertical:v,horizontal:h,take,cost:(v?.cost??0)+(h?.cost??0)};
}
export function seamPreview(costs,left,top){const result=rectangleSeams(costs,left,top);return {...result,newPixels:result.take.filter(Boolean).length};}
export function validateSeams(costs,result,left,top){
 const expected=rectangleSeams(costs,left,top);
 if(JSON.stringify(expected)!==JSON.stringify(result))throw Error('Seam is not the registered minimum path.');
 return true;
}
export function normalizedCost(costs,left,top){const r=rectangleSeams(costs,left,top);const n=(left?costs.length:0)+(top?costs[0].length:0);return n?r.cost/n:0;}
export function boundaryPairs(take,width,height){
 if(take.length!==width*height)throw Error('Mask size mismatch.');const out=[];
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=y*width+x;
  if(x+1<width&&take[i]!==take[i+1])out.push([i,i+1]);
  if(y+1<height&&take[i]!==take[i+width])out.push([i,i+width]);
 }
 return out;
}
export function cutCost(take,old,incoming,width,height){return boundaryPairs(take,width,height).reduce((sum,[a,b])=>sum+difference(old[a],incoming[a])+difference(old[b],incoming[b]),0);}
