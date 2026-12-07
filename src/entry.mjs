import {sources,pixel} from './pixels/service.mjs';
import {empty,register,registerStream,prepare,apply,undo,coverage,sourceUsage} from './canvas/service.mjs';
import {certify,receive} from './proof/service.mjs';
import {stringify,parse,exportImage,sourceCSV,importPNG,decodePlatformPNG} from './archive/service.mjs';
import {encodings,planFirstBatch,fixedProofImage,sendOriginal} from './stream/sender.mjs';
import {reparseStream} from './stream/source.mjs';
import {encodeNonInterlaced,encodeAdam7} from './stream/codec.mjs';
import {mountReceiverWorkspace} from './stream/ui.mjs';
const $=id=>document.getElementById(id);
let state=empty(20,20),draft=null;
let senderPng=null,adoptedPlan=null;
let receiverIndex=0;
for(const s of Object.values(sources()))state=register(state,s);
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),500);}
function show(canvas,image){canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(image.data),image.width,image.height),0,0);}
function streamIds(){return Object.keys(state.streams??{});}
function selectedSource(){
 const value=$('source').value;
 if(value.startsWith('stream:'))return {stream:true,id:value.slice(7)};
 return {stream:false,id:value};
}
function refresh(){
 show($('result-image'),state.image);
 const sel=selectedSource();
 if(sel.stream){
  const {receiver}=reparseStream(state.streams[sel.id]);
  show($('source-image'),maskImage(receiver));
 }else show($('source-image'),state.sources[sel.id].image);
 const c=coverage(state);$('status').textContent=`${state.history.length} applied patches · ${c.covered}/${c.total} covered pixels`;
 $('history').textContent=JSON.stringify({usage:sourceUsage(state),actions:state.history},null,2);$('apply').disabled=!draft;
}
function maskImage(receiver){
 const w=receiver.header?.width??1,h=receiver.header?.height??1;
 const data=new Array(w*h*4).fill(0);
 for(let i=0;i<w*h;i++){
  if(receiver.known[i]){data.splice(i*4,4,...Array.from(receiver.rgba.subarray(i*4,i*4+4)));}
  else{data[i*4]=255;data[i*4+1]=0;data[i*4+2]=255;data[i*4+3]=255;}
 }
 return {width:w,height:h,data};
}
function safely(fn){try{fn();$('error').textContent='';}catch(e){$('error').textContent=e.message;}}
function spec(){
 const sel=selectedSource();
 const base={window:{x:Number($('sx').value),y:Number($('sy').value),width:Number($('sw').value),height:Number($('sh').value)},turn:Number($('turn').value),x:Number($('dx').value),y:Number($('dy').value),left:Number($('left').value),top:Number($('top').value)};
 return sel.stream?{...base,stream:true,source:sel.id}:{...base,source:sel.id};
}
$('preview').onclick=()=>safely(()=>{draft=prepare(state,spec());show($('preview-image'),apply(state,draft).image);$('plan').textContent=JSON.stringify({cost:draft.seams.cost,changes:draft.changes.length,vertical:draft.seams.vertical?.path,horizontal:draft.seams.horizontal?.path},null,2);refresh();});
$('apply').onclick=()=>safely(()=>{state=apply(state,draft);draft=null;refresh();});
$('undo').onclick=()=>safely(()=>{state=undo(state);draft=null;refresh();});
$('reset').onclick=()=>safely(()=>{const keep=state.sources,keepStreams=state.streams;state=empty(20,20);for(const s of Object.values(keep))state=register(state,s);state.streams=keepStreams??{};draft=null;refresh();});
$('source').onchange=refresh;
$('save').onclick=()=>safely(()=>download('tile-weft.json',stringify(state),'application/json'));
$('png').onclick=()=>safely(()=>download('tile-weft.png',exportImage(state),'image/png'));
$('csv').onclick=()=>safely(()=>download('tile-weft-sources.csv',sourceCSV(state),'text/csv'));
$('check').onclick=()=>safely(()=>{$('proof').textContent=JSON.stringify(certify(state),null,2);});
$('open').onchange=async e=>{try{state=parse(await e.target.files[0].text());state.streams=state.streams??{};draft=null;syncSources();refresh();}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}}
function syncSources(){
 const value=$('source').value;
 const ordinary=Object.keys(state.sources).map(id=>{const o=document.createElement('option');o.value=id;o.textContent=id;return o;});
 const streamOpts=streamIds().map(id=>{const o=document.createElement('option');o.value=`stream:${id}`;o.textContent=`▣ ${id} (stream)`;return o;});
 $('source').replaceChildren(...ordinary,...streamOpts);
 if([...$('source').options].some(o=>o.value===value))$('source').value=value;
}
$('import').onchange=async e=>{try{const file=e.target.files[0];const s=await importPNG(new Uint8Array(await file.arrayBuffer()),file.name);state=register(state,s);syncSources();$('source').value=s.id;draft=null;refresh();}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}};
$('received').onchange=async e=>{try{const image=await decodePlatformPNG(new Uint8Array(await e.target.files[0].arrayBuffer()));$('proof').textContent=JSON.stringify(receive(state,image),null,2);}catch(err){$('proof').textContent=err.message;}finally{e.target.value='';}};
$('result-image').onclick=e=>{const rect=e.target.getBoundingClientRect(),x=Math.floor((e.clientX-rect.left)*state.width/rect.width),y=Math.floor((e.clientY-rect.top)*state.height/rect.height);safely(()=>{$('probe').textContent=JSON.stringify({x,y,rgba:pixel(state.image,x,y),owner:state.owners[y*state.width+x]});});};
// ---------------------------------------------------------------- progressive sender
function setSender(png){senderPng=png;adoptedPlan=null;
 $('sender-report').textContent=JSON.stringify({original:{width:png.original.width,height:png.original.height,fingerprint:png.fingerprint},flatBytes:png.nonInterlaced.length,adam7Bytes:png.adam7.length},null,2);}
$('sender-from-canvas').onclick=()=>safely(()=>setSender(encodings(sendOriginal(state.image))));
$('sender-file').onchange=async e=>{try{const image=await decodePlatformPNG(new Uint8Array(await e.target.files[0].arrayBuffer()));setSender(encodings(sendOriginal(image)));}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}};
$('sender-download-flat').onclick=()=>safely(()=>{if(!senderPng)throw Error('Build a send original first.');download('send-non-interlaced.png',senderPng.nonInterlaced,'image/png');});
$('sender-download-adam').onclick=()=>safely(()=>{if(!senderPng)throw Error('Build a send original first.');download('send-adam7.png',senderPng.adam7,'image/png');});
$('proof-download').onclick=()=>safely(()=>{const img=fixedProofImage();download('proof-flat.png',encodeNonInterlaced(img),'image/png');download('proof-adam7.png',encodeAdam7(img),'image/png');download('proof-adam7-first600.bin',encodeAdam7(img).subarray(0,600),'application/octet-stream');download('proof-flat-first600.bin',encodeNonInterlaced(img).subarray(0,600),'application/octet-stream');});
function workOrder(){return {budget:Number($('order-budget').value),minTotalPixels:Number($('order-total').value),rect:{x:Number($('order-rx').value),y:Number($('order-ry').value),width:Number($('order-rw').value),height:Number($('order-rh').value)},minRectPixels:Number($('order-rmin').value)};}
$('plan-first-batch').onclick=()=>safely(()=>{
 if(!senderPng)setSender(encodings(fixedProofImage()));
 adoptedPlan=planFirstBatch(senderPng,workOrder());
 $('sender-report').textContent=JSON.stringify({adopted:adoptedPlan.adopted,feasible:adoptedPlan.feasible,reason:adoptedPlan.reason,tradeoff:adoptedPlan.tradeoff,candidates:adoptedPlan.candidates.map(c=>({scheme:c.scheme,totalKnown:c.totalKnown,rectKnown:c.rectKnown,feasible:c.feasible,fullSize:c.fullSize,cut:c.cut}))},null,2);
 if(!adoptedPlan.adopted)$('error').textContent='No encoding meets the hard lines; nothing adopted and the original send plan is kept.';
});
$('download-first-batch').onclick=()=>safely(()=>{if(!adoptedPlan?.firstBytes)throw Error('Adopt a first batch first.');download(`first-batch-${adoptedPlan.adopted}.bin`,adoptedPlan.firstBytes,'application/octet-stream');});
$('download-first-mask').onclick=()=>safely(()=>{if(!adoptedPlan?.mask)throw Error('Adopt a first batch first.');const m=adoptedPlan.mask;download(`first-mask-${adoptedPlan.adopted}.json`,JSON.stringify({width:m.width,height:m.height,known:Array.from(m.known),rgba:Array.from(m.rgba)}),'application/json');});
// ---------------------------------------------------------------- receiver workspaces
$('add-receiver').onclick=()=>safely(()=>{
 receiverIndex++;
 mountReceiverWorkspace($('receiver-root'),{index:receiverIndex,onRegister:raw=>{
  // Each byte generation is immutable: an id already bound to different bytes
  // gets a unique suffixed id so prior adopted history stays traceable.
  let id=raw.id,candidate=2;
  while(state.streams[id]&&JSON.stringify(state.streams[id].bytes)!==JSON.stringify(raw.bytes))id=`${raw.id}-g${candidate++}`;
  state=registerStream(state,{...raw,id});
  syncSources();$('source').value=`stream:${id}`;refresh();
 }});
});
syncSources();refresh();
