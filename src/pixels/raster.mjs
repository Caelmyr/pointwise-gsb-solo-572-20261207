export function raster(width,height,data){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>512||height>512)throw Error('Image dimensions must be 1..512.');
 if(!data||data.length!==width*height*4||Array.from(data).some(v=>!Number.isInteger(v)||v<0||v>255))throw Error('Expected real RGBA8 pixels.');
 return {width,height,data:Array.from(data)};
}
export function pixel(image,x,y){
 if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=image.width||y>=image.height)throw Error('Pixel outside source.');
 return image.data.slice(4*(y*image.width+x),4*(y*image.width+x)+4);
}
export function solid(width,height,value=[0,0,0,255]){
 if(value.length!==4)throw Error('RGBA value required.');
 return raster(width,height,Array.from({length:width*height},()=>value).flat());
}
export function mapPixels(image,fn){
 return raster(image.width,image.height,Array.from({length:image.width*image.height},(_,i)=>fn(pixel(image,i%image.width,Math.floor(i/image.width)),i%image.width,Math.floor(i/image.width))).flat());
}
export function fingerprint(image){
 let h=2166136261;
 for(const v of [image.width&255,image.width>>>8,image.height&255,image.height>>>8,...image.data])h=Math.imul(h^v,16777619)>>>0;
 return h.toString(16).padStart(8,'0');
}
export function crop(image,x,y,width,height){
 if(![x,y,width,height].every(Number.isInteger)||width<1||height<1||x<0||y<0||x+width>image.width||y+height>image.height)throw Error('Crop lacks original pixels.');
 return raster(width,height,Array.from({length:height},(_,dy)=>Array.from({length:width},(_,dx)=>pixel(image,x+dx,y+dy))).flat(2));
}
export function gray(image){return mapPixels(image,p=>{const g=Math.round((p[0]*54+p[1]*183+p[2]*19)/256);return [g,g,g,p[3]];});}
export function statistics(image){
 const histogram=Array(256).fill(0);let support=0,min=255,max=0,sum=0;
 for(let i=0;i<image.data.length;i+=4){if(!image.data[i+3])continue;const v=Math.round((image.data[i]+image.data[i+1]+image.data[i+2])/3);histogram[v]++;support++;sum+=v;min=Math.min(min,v);max=Math.max(max,v);}
 return {support,min:support?min:null,max:support?max:null,mean:support?sum/support:null,histogram};
}
export function compare(a,b){
 if(a.width!==b.width||a.height!==b.height)return {equal:false,reason:'dimensions'};
 for(let i=0;i<a.data.length;i++)if(a.data[i]!==b.data[i])return {equal:false,x:Math.floor(i/4)%a.width,y:Math.floor(Math.floor(i/4)/a.width),channel:i%4,expected:a.data[i],actual:b.data[i]};
 return {equal:true};
}
export function resizeNearest(image,width,height){
 return raster(width,height,Array.from({length:width*height},(_,i)=>pixel(image,Math.floor((i%width)*image.width/width),Math.floor(Math.floor(i/width)*image.height/height))).flat());
}
export function channels(image){return Array.from({length:4},(_,c)=>image.data.filter((_,i)=>i%4===c));}
export function replacePixel(image,x,y,rgba){const copy=raster(image.width,image.height,image.data);pixel(copy,x,y);if(rgba.length!==4)throw Error('RGBA required.');copy.data.splice(4*(y*image.width+x),4,...rgba);return raster(copy.width,copy.height,copy.data);}
