import test from 'node:test';import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {fixedProofImage} from '../src/stream/sender.mjs';
import {encodeAdam7} from '../src/stream/codec.mjs';

// Minimal DOM scaffold so the same ui.mjs used by the page runs under Node.
function dom(){
 const {window}=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{pretendToBeVisual:true});
 globalThis.document=window.document;globalThis.window=window;globalThis.Blob=window.Blob;globalThis.URL=window.URL;
 globalThis.Event=window.Event;
 // jsdom ships no canvas backend; stub just the 2D calls maskCanvas makes.
 window.HTMLCanvasElement.prototype.getContext=function(){
  return {createImageData:(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}),putImageData(){}};
 };
 return window;
}
function setFiles(input,files){
 // jsdom brands .files as a real FileList but provides no DataTransfer ctor;
 // define an own property carrying a FileList-shaped value instead.
 Object.defineProperty(input,'files',{value:fileList(globalThis.window,files),configurable:true});
}
function fileList(win,files){
 // jsdom has no DataTransfer; a FileList-like object is enough for the change handler.
 return {length:files.length,0:files[0],1:files[1],item:i=>files[i]??null,[Symbol.iterator]:function*(){for(const f of files)yield f;}};
}
function file(name,bytes,type='application/octet-stream'){
 const {window}=globalThis;
 return new window.File([new window.Blob([bytes])],name,{type});
}
async function flush(ms=0){await new Promise(r=>setTimeout(r,ms));}

test('receiver UI / fragment feeding updates status, mask and registration',async()=>{
 const win=dom();
 const {mountReceiverWorkspace}=await import('../src/stream/ui.mjs');
 const root=document.getElementById('root');
 let registered=null;
 const ws=mountReceiverWorkspace(root,{index:1,onRegister:raw=>{registered=raw;}});
 assert.ok(root.querySelector('.stream-card'));
 const png=encodeAdam7(fixedProofImage());
 const first600=png.subarray(0,600);
 // emulate feeding a file in 29-byte fragments through the multiple-file input
 const multi=root.querySelector('input[type=file][multiple]');
 const sizeInput=root.querySelectorAll('input[type=number]')[0];
 sizeInput.value='29';
 setFiles(multi,[file('part.bin',first600)]);
 multi.dispatchEvent(new win.Event('change',{bubbles:true}));
 await flush(20);
 const status=root.querySelector('.stream-status').textContent;
 const snap=JSON.parse(status);
 assert.equal(snap.knownCount,64);
 assert.equal(snap.quarantined,false);
 // a mask canvas rendered with real dimensions
 const canvas=root.querySelector('.stream-canvas canvas');
 assert.equal(canvas.width,16);assert.equal(canvas.height,16);
 // receive-window decision: 1x1 transparent accepted, 3x3 pending
 const nums=[...root.querySelectorAll('.grid input[type=number]')];
 const [rx,ry,rw,rh]=nums.slice(-4);
 rx.value=14;ry.value=14;rw.value=1;rh.value=1;
 root.querySelector('button').textContent; // no-op
 const buttons=[...root.querySelectorAll('button')];
 buttons.find(b=>b.textContent==='Decide receive window').click();
 let decision=JSON.parse(root.querySelector('.stream-decision').textContent);
 assert.equal(decision.accepted,true);
 assert.deepEqual(decision.cells[0].rgba,[238,182,140,0]);
 rw.value=3;rh.value=3;rx.value=13;ry.value=13;
 buttons.find(b=>b.textContent==='Decide receive window').click();
 decision=JSON.parse(root.querySelector('.stream-decision').textContent);
 assert.equal(decision.accepted,false);
 assert.equal(decision.missing.length,8);
 // register as canvas stream source
 const idInput=root.querySelector('.stream-source-row input[type=text]');
 idInput.value='ui-stream';
 buttons.find(b=>b.textContent==='Register as canvas stream source').click();
 assert.ok(registered);
 assert.equal(registered.id,'ui-stream');
 assert.deepEqual(Uint8Array.from(registered.bytes),first600);
 assert.equal(registered.hash,null,'partial piece carries no full-image hash');
 // feed the tail via append input -> completes
 const inputs=root.querySelectorAll('input[type=file]');
 const appendInput=inputs[1];
 setFiles(appendInput,[file('tail.bin',png.subarray(600))]);
 appendInput.dispatchEvent(new win.Event('change',{bubbles:true}));
 await flush(20);
 const done=JSON.parse(root.querySelector('.stream-status').textContent);
 assert.equal(done.complete,true);
 assert.equal(done.bytesArrived,png.length);
});

test('receiver UI / a corrupted piece shows the quarantine banner and blocks registration',async()=>{
 dom();
 const {mountReceiverWorkspace}=await import('../src/stream/ui.mjs');
 const root=document.getElementById('root');
 const ws=mountReceiverWorkspace(root,{index:2,onRegister:()=>{throw Error('must not register');}});
 const png=Uint8Array.from(encodeAdam7(fixedProofImage()));png[png.length-1]^=1;
 const multi=root.querySelector('input[type=file][multiple]');
 setFiles(multi,[file('bad.png',png)]);
 multi.dispatchEvent(new globalThis.window.Event('change',{bubbles:true}));
 await flush(20);
 const banner=root.querySelector('.stream-banner');
 assert.equal(banner.hidden,false);
 assert.match(banner.textContent,/Quarantined/);
 const registerBtn=[...root.querySelectorAll('button')].find(b=>/Register/.test(b.textContent));
 assert.equal(registerBtn.disabled,true);
});
