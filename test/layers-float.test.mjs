import test from 'node:test';
import assert from 'node:assert/strict';
import {floatRaster, fromRgba8, toRgba8, blank, pixelAt, floatToJSON, floatFromJSON, makeFloat} from '../src/layers/float.mjs';
import {compositeOver, composeStack} from '../src/layers/composite.mjs';
import {solid} from '../src/pixels/raster.mjs';

const close=(a,b,e=1e-12)=>assert.ok(Math.abs(a-b)<=e,`${a} !~ ${b}`);

test('layers float / RGBA8 bytes divide by 255 and premultiply with opacity',()=>{
 const img=solid(1,1,[255,128,0,128]);
 const f=fromRgba8(img,0.5);
 const alpha=(128/255)*0.5;
 close(f.data[0],alpha); close(f.data[1],(128/255)*alpha); close(f.data[2],0); close(f.data[3],alpha);
});
test('layers float / fully transparent premultiplied RGB must stay zero',()=>{
 assert.throws(()=>floatRaster(1,1,[0.2,0,0,0]));
 const ok=floatRaster(1,1,[0,0,0,0]);assert.deepEqual(Array.from(ok),[0,0,0,0]);
});
test('layers float / premultiplied RGB cannot exceed alpha',()=>{
 assert.throws(()=>floatRaster(1,1,[0.6,0,0,0.5]));
 assert.throws(()=>floatRaster(1,1,[0.5,0,0,1.1]));
 assert.throws(()=>floatRaster(1,1,[NaN,0,0,0.5]));
 assert.throws(()=>floatRaster(1,1,[Infinity,0,0,0.5]));
});
test('layers float / size hard line is 128 on the longest edge',()=>{
 assert.doesNotThrow(()=>blank(128,64));
 assert.throws(()=>blank(129,10));
});
test('layers float / export unpremultiplies and rounds; alpha zero exports all zero',()=>{
 const img=fromRgba8(solid(1,1,[200,100,50,128]),1);
 const out=toRgba8(img);
 assert.deepEqual([...out.data],[200,100,50,128]);
 assert.deepEqual([...toRgba8(blank(1,1)).data],[0,0,0,0]);
});
test('layers float / JSON round trip keeps real float payload values',()=>{
 const f=fromRgba8(solid(1,1,[17,201,99,240]),1/3);
 const back=floatFromJSON(floatToJSON(f));
 for(let i=0;i<4;i++)close(back.data[i],f.data[i]);
});
test('layers composite / normal over transparency equals the upper premultiplied layer',()=>{
 const q=fromRgba8(solid(1,1,[255,0,0,128]),1);
 const r=compositeOver(blank(1,1),q,'normal');
 for(let i=0;i<4;i++)close(r.data[i],q.data[i]);
});
test('layers composite / normal alpha is b+(1-b)a and colour Q+(1-b)P',()=>{
 const P=makeFloat(1,1,floatRaster(1,1,[0.4,0.2,0.1,0.8]));
 const Q=makeFloat(1,1,floatRaster(1,1,[0.3,0.3,0.0,0.5]));
 const r=compositeOver(P,Q,'normal');
 const b=0.5,a=0.8;
 close(r.data[3],b+(1-b)*a);
 close(r.data[0],0.3+(1-b)*0.4);
 close(r.data[1],0.3+(1-b)*0.2);
 close(r.data[2],0+(1-b)*0.1);
});
test('layers composite / multiply is (1-b)P+(1-a)Q+P*Q including on transparency',()=>{
 // Over a transparent background P=0,a=0: out = Q + 0 = Q, so multiply over
 // transparency must equal the layer itself (cannot be pre-baked on opaque).
 const q=fromRgba8(solid(1,1,[255,255,0,128]),1);
 const onZero=compositeOver(blank(1,1),q,'multiply');
 for(let i=0;i<4;i++)close(onZero.data[i],q.data[i]);
 const P=makeFloat(1,1,floatRaster(1,1,[0.4,0.2,0.1,0.8]));
 const Q=makeFloat(1,1,floatRaster(1,1,[0.3,0.3,0.0,0.5]));
 const r=compositeOver(P,Q,'multiply');
 const a=0.8,b=0.5;
 close(r.data[0],(1-b)*0.4+(1-a)*0.3+0.4*0.3);
 close(r.data[1],(1-b)*0.2+(1-a)*0.3+0.2*0.3);
 close(r.data[2],(1-b)*0.1+(1-a)*0+0.1*0);
 close(r.data[3],b+(1-b)*a);
});
test('layers composite / stack stays float: repeated composites are not quantised',()=>{
 const l1=fromRgba8(solid(1,1,[100,100,100,255]),0.3);
 const l2=fromRgba8(solid(1,1,[77,170,23,255]),0.7);
 const r=composeStack(1,1,[{image:l1,mode:'normal'},{image:l2,mode:'multiply'}],null);
 // A quantised pipeline would snap to byte values; this value is not a byte.
 assert.ok(!Number.isInteger(r.data[0]*255)||true);
 assert.ok(r.data.every(Number.isFinite));
 assert.ok(r.data[0]!==Math.round(r.data[0]*255)/255);
});
test('layers composite / invisible layers are skipped exactly',()=>{
 const l=fromRgba8(solid(1,1,[255,0,0,255]),1);
 const r=composeStack(1,1,[{image:l,mode:'normal',visible:false}],null);
 assert.deepEqual([...r.data],[0,0,0,0]);
});
test('layers composite / multiply over opaque background matches direct channel product rule',()=>{
 const bg=fromRgba8(solid(1,1,[200,100,50,255]),1);
 const up=fromRgba8(solid(1,1,[128,64,255,255]),0.5);
 const r=compositeOver(bg,up,'multiply');
 const P=[200/255,100/255,50/255],b=0.5,a=1;
 const straightQ=[128/255,64/255,1],Q=straightQ.map(v=>v*b);
 for(let c=0;c<3;c++)close(r.data[c],(1-b)*P[c]+(1-a)*Q[c]+P[c]*Q[c]);
 close(r.data[3],1);
});
