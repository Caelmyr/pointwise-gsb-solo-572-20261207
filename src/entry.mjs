import {sources,source,pixel} from './pixels/service.mjs';
import {empty,register,prepare,apply,undo,coverage,sourceUsage} from './canvas/service.mjs';
import {certify,receive} from './proof/service.mjs';
import {stringify,parse,exportImage,sourceCSV,importPNG,decodePlatformPNG} from './archive/service.mjs';
const $=id=>document.getElementById(id);
let state=empty(20,20),draft=null;
for(const s of Object.values(sources()))state=register(state,s);
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),500);}
function show(canvas,image){canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(image.data),image.width,image.height),0,0);}
function refresh(){
 show($('result-image'),state.image);show($('source-image'),state.sources[$('source').value].image);
 const c=coverage(state);$('status').textContent=`${state.history.length} applied patches · ${c.covered}/${c.total} covered pixels`;
 $('history').textContent=JSON.stringify({usage:sourceUsage(state),actions:state.history},null,2);$('apply').disabled=!draft;
}
function safely(fn){try{fn();$('error').textContent='';}catch(e){$('error').textContent=e.message;}}
function spec(){return {source:$('source').value,window:{x:Number($('sx').value),y:Number($('sy').value),width:Number($('sw').value),height:Number($('sh').value)},turn:Number($('turn').value),x:Number($('dx').value),y:Number($('dy').value),left:Number($('left').value),top:Number($('top').value)};}
$('preview').onclick=()=>safely(()=>{draft=prepare(state,spec());show($('preview-image'),apply(state,draft).image);$('plan').textContent=JSON.stringify({cost:draft.seams.cost,changes:draft.changes.length,vertical:draft.seams.vertical?.path,horizontal:draft.seams.horizontal?.path},null,2);refresh();});
$('apply').onclick=()=>safely(()=>{state=apply(state,draft);draft=null;refresh();});
$('undo').onclick=()=>safely(()=>{state=undo(state);draft=null;refresh();});
$('reset').onclick=()=>safely(()=>{const keep=state.sources;state=empty(20,20);for(const s of Object.values(keep))state=register(state,s);draft=null;refresh();});
$('source').onchange=refresh;
$('save').onclick=()=>safely(()=>download('tile-weft.json',stringify(state),'application/json'));
$('png').onclick=()=>safely(()=>download('tile-weft.png',exportImage(state),'image/png'));
$('csv').onclick=()=>safely(()=>download('tile-weft-sources.csv',sourceCSV(state),'text/csv'));
$('check').onclick=()=>safely(()=>{$('proof').textContent=JSON.stringify(certify(state),null,2);});
$('open').onchange=async e=>{try{state=parse(await e.target.files[0].text());draft=null;syncSources();refresh();}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}};
function syncSources(){const value=$('source').value;$('source').replaceChildren(...Object.keys(state.sources).map(id=>{const o=document.createElement('option');o.value=id;o.textContent=id;return o;}));if(state.sources[value])$('source').value=value;}
$('import').onchange=async e=>{try{const file=e.target.files[0];const s=await importPNG(new Uint8Array(await file.arrayBuffer()),file.name);state=register(state,s);syncSources();$('source').value=s.id;draft=null;refresh();}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}};
$('received').onchange=async e=>{try{const image=await decodePlatformPNG(new Uint8Array(await e.target.files[0].arrayBuffer()));$('proof').textContent=JSON.stringify(receive(state,image),null,2);}catch(err){$('proof').textContent=err.message;}finally{e.target.value='';}};
$('result-image').onclick=e=>{const rect=e.target.getBoundingClientRect(),x=Math.floor((e.clientX-rect.left)*state.width/rect.width),y=Math.floor((e.clientY-rect.top)*state.height/rect.height);safely(()=>{$('probe').textContent=JSON.stringify({x,y,rgba:pixel(state.image,x,y),owner:state.owners[y*state.width+x]});});};
syncSources();refresh();
