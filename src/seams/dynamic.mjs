export function matrix(rows){
 if(!Array.isArray(rows)||!rows.length||!Array.isArray(rows[0])||!rows[0].length||rows.some(r=>r.length!==rows[0].length||r.some(v=>!Number.isFinite(v)||v<0)))throw Error('Finite nonnegative rectangular costs required.');
 return rows.map(r=>r.slice());
}
export function vertical(input){
 const costs=matrix(input),height=costs.length,width=costs[0].length;
 const cumulative=costs.map(r=>r.slice()),parents=costs.map(r=>r.map(()=>null));
 for(let y=1;y<height;y++)for(let x=0;x<width;x++){
  const candidates=[x-1,x,x+1].filter(a=>a>=0&&a<width).sort((a,b)=>cumulative[y-1][a]-cumulative[y-1][b]||a-b);
  const previous=candidates[0];parents[y][x]=previous;cumulative[y][x]+=cumulative[y-1][previous];
 }
 let last=Array.from({length:width},(_,i)=>i).sort((a,b)=>cumulative.at(-1)[a]-cumulative.at(-1)[b]||a-b)[0];
 const path=Array(height);path[height-1]=last;
 for(let y=height-1;y>0;y--)path[y-1]=parents[y][path[y]];
 return {orientation:'vertical',path,cost:cumulative.at(-1)[last],cumulative};
}
export function transpose(input){const m=matrix(input);return m[0].map((_,x)=>m.map(row=>row[x]));}
export function horizontal(input){const found=vertical(transpose(input));return {...found,orientation:'horizontal'};}
export function pathCost(input,path,orientation='vertical'){
 const m=orientation==='vertical'?matrix(input):transpose(input);
 if(path.length!==m.length||path.some((x,y)=>!Number.isInteger(x)||x<0||x>=m[0].length||y>0&&Math.abs(x-path[y-1])>1))throw Error('Invalid connected seam.');
 return path.reduce((sum,x,y)=>sum+m[y][x],0);
}
export function difference(a,b){if(a.length!==4||b.length!==4)throw Error('RGBA required.');return (a.slice(0,3).reduce((s,v,i)=>s+(v-b[i])**2,0))/3;}
export function independentMinimum(input){
 const m=matrix(input);if(m.length>8||m[0].length>8)throw Error('Reference enumerator is restricted to tiny diagnostics.');
 let best=Infinity;
 function visit(row,previous,total){if(row===m.length){best=Math.min(best,total);return;}for(let x=0;x<m[0].length;x++)if(previous===null||Math.abs(x-previous)<=1)visit(row+1,x,total+m[row][x]);}
 visit(0,null,0);return best;
}
