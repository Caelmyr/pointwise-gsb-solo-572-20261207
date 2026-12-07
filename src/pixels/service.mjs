export {raster,pixel,solid,mapPixels,fingerprint,crop,gray,statistics,compare,resizeNearest,channels,replacePixel} from './raster.mjs';
import {raster,solid,pixel,statistics,fingerprint,mapPixels} from './raster.mjs';
import {validateIndexedSource} from '../indexed/service.mjs';
export function texture(kind='Weave',size=24){
 if(!['Weave','Rings','Window'].includes(kind)||!Number.isInteger(size)||size<8||size>128)throw Error('Choose an original texture and size.');
 const image=solid(size,size);
 return mapPixels(image,(_,x,y)=>{
  const line=((x*3+y*5)%17)<3,bright=((x%7===0)||(y%9===0));
  if(kind==='Weave')return [line?48:178+(x%5)*9,bright?218:104+(y%4)*17,line?79:143,255];
  if(kind==='Rings'){const r=Math.floor(Math.hypot(x-size/2,y-size/2));return [50+(r%4)*51,60+((r+1)%4)*41,80+(r%3)*60,255];}
  return [x*7%256,y*11%256,(x+y)*13%256,x>=size/3&&x<size/2&&y>=size/3&&y<size/2?0:255];
 });
}
export function source(id,image){
 if(typeof id!=='string'||!id.trim()||id.length>80)throw Error('Source ID required.');
 const checked=raster(image.width,image.height,image.data);
 return {kind:'rgba',id,image:checked,hash:fingerprint(checked)};
}
export function sources(){return Object.fromEntries(['Weave','Rings','Window'].map(k=>{const s=source(k,texture(k));return [k,s];}));}
export function validateSource(raw){
 if(raw?.kind==='indexed')return validateIndexedSource(raw);
 const checked=source(raw?.id,raw?.image??{});if(checked.hash!==raw.hash)throw Error('Source pixels changed.');
 return checked;
}
export function atSource(raw,x,y){const s=validateSource(raw);return {id:s.id,hash:s.hash,x,y,rgba:pixel(s.image,x,y),supported:pixel(s.image,x,y)[3]>0};}
export function supported(raw){const s=validateSource(raw);return statistics(s.image).support;}
export function replaceSource(raw,image){validateSource(raw);return source(raw.id,image);}
export function allSourcePixels(raw){const s=validateSource(raw);return Array.from({length:s.image.width*s.image.height},(_,i)=>atSource(s,i%s.image.width,Math.floor(i/s.image.width)));}
export function sampleRow(raw,y){const s=validateSource(raw);return Array.from({length:s.image.width},(_,x)=>atSource(s,x,y));}
export function opaqueBlack(){return source('Black',solid(8,8));}
