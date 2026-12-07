import {sources,source,pixel} from './pixels/service.mjs';
import {empty,register,prepare,apply,undo,coverage,sourceUsage,prepareSlotEdit,applySlotEdit,adopt} from './canvas/service.mjs';
import {certify,receive} from './proof/service.mjs';
import {stringify,parse,exportImage,sourceCSV,importPNG,decodePlatformPNG,exportIndexedSource,importIndexed} from './archive/service.mjs';
import {adoptOrder} from './indexed/order.mjs';
import {errorLedger} from './indexed/service.mjs';
import {decodeIndexedPNGSync} from './indexed/indexpng.mjs';
import {runThemeJob} from './indexed/theme.mjs';

const $=id=>document.getElementById(id);
let state=empty(20,20),draft=null,lastTheme=null;
for(const s of Object.values(sources()))state=register(state,s);
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),500);}
function show(canvas,image){canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(image.data),image.width,image.height),0,0);}
function parseLines(text){return text.split('\n').map(l=>l.trim()).filter(Boolean).map(l=>l.split(',').map(v=>Number(v.trim())));}
function parsePoint(text){const [x,y]=text.split(',').map(v=>Number(v.trim()));return {x,y};}
function refresh(){
 const current=$('source').value;
 show($('result-image'),state.image);
 const src=state.sources[current];if(src)show($('source-image'),src.image);
 const c=coverage(state);$('status').textContent=`${state.history.length} actions · ${c.covered}/${c.total} covered pixels`;
 $('history').textContent=JSON.stringify({usage:sourceUsage(state),actions:state.history},null,2);
 $('apply').disabled=!draft;
 syncSourceLists(current);
}
function syncSourceLists(preferred){
 const fill=(sel,filter)=>{
  const value=sel.value;sel.replaceChildren(...Object.values(state.sources).filter(filter).map(s=>{
   const o=document.createElement('option');o.value=s.id;o.textContent=`${s.id}${s.kind==='indexed'?' (indexed)':''}`;return o;}));
  if(state.sources[preferred]&&[...sel.options].some(o=>o.value===preferred))sel.value=preferred;
  else if([...sel.options].some(o=>o.value===value))sel.value=value;
 };
 fill($('source'),()=>true);
 fill($('slot-source'),s=>s.kind==='indexed');
}
function safely(fn){try{const r=fn();if(r&&typeof r.catch==='function')r.catch(e=>{$('error').textContent=e.message;});else $('error').textContent='';}catch(e){$('error').textContent=e.message;}}
function spec(){return {source:$('source').value,window:{x:Number($('sx').value),y:Number($('sy').value),width:Number($('sw').value),height:Number($('sh').value)},turn:Number($('turn').value),x:Number($('dx').value),y:Number($('dy').value),left:Number($('left').value),top:Number($('top').value)};}

$('preview').onclick=()=>safely(()=>{draft=prepare(state,spec());show($('preview-image'),apply(state,draft).image);$('plan').textContent=JSON.stringify({cost:draft.seams.cost,changes:draft.changes.length,vertical:draft.seams.vertical?.path,horizontal:draft.seams.horizontal?.path},null,2);refresh();});
$('apply').onclick=()=>safely(()=>{state=apply(state,draft);draft=null;refresh();});
$('undo').onclick=()=>safely(()=>{state=undo(state);draft=null;refresh();});
$('reset').onclick=()=>safely(()=>{const keep=state.sources;state=empty(20,20);for(const s of Object.values(keep))state=register(state,s);draft=null;refresh();});
$('source').onchange=refresh;

// --- Indexed-color order from the current texture or an imported RGBA PNG ---
$('run-order').onclick=()=>safely(()=>{
 const src=state.sources[$('source').value];if(!src)throw Error('Choose a real source first.');
 const candidates=parseLines($('candidates').value);
 const window={x:Number($('wx').value),y:Number($('wy').value),width:Number($('ww').value),height:Number($('wh').value)};
 const result=adoptOrder({
  image:src.image,candidates,K:Number($('K').value),window,
  globalBudget:Number($('gbudget').value),windowBudget:Number($('wbudget').value),
  maxSide:Number($('maxside').value)
 });
 if(result.noSolution){
  $('order-report').textContent='No palette meets both budget lines and K. Original pixels are kept; nothing was quantized.';
  return;
 }
 state=register(state,result.adopted);
 const a=result.order.adopted;
 const ledger=errorLedger(result.adopted);
 $('order-report').textContent=JSON.stringify({
  adopted:result.adopted.id,paletteId:result.adopted.paletteId,
  slots:result.adopted.paletteRGB,
  usedSlots:a.used,
  wholeImageMse:a.globalMse,windowMse:a.regionEvaluable?a.regionMse:'not evaluable (no opaque original in window)',
  pareto:result.order.pareto.map(p=>({colors:p.opaque,globalMse:p.globalMse,windowMse:p.regionMse})),
  toneLoss:result.toneLoss,
  frozenQuantizationError:ledger.frozen,currentError:ledger.current
 },null,2);
 $('source').value=result.adopted.id;refresh();
});

// --- Real slot edit, one undoable action, identity-scoped ---
$('edit-slot').onclick=()=>safely(()=>{
 const sourceId=$('slot-source').value,slot=Number($('slot-n').value),rgb=parsePoint($('slot-rgb').value);
 if(rgb.length!==3||rgb.some(v=>!Number.isInteger(v)||v<0||v>255))throw Error('New slot color must be r,g,b bytes.');
 const plan=prepareSlotEdit(state,sourceId,slot,rgb);
 state=applySlotEdit(state,plan);
 const ledger=errorLedger(state.sources[sourceId]);
 $('order-report').textContent=JSON.stringify({edited:sourceId,slot,changedPixels:plan.changes.length,frozen:ledger.frozen,currentError:ledger.current},null,2);
 refresh();
});
$('save-indexed').onclick=()=>safely(()=>{const id=$('slot-source').value;download(`${id}.png`,exportIndexedSource(state,id),'image/png');});

$('save').onclick=()=>safely(()=>download('tile-weft.json',stringify(state,{orders:[],themeJobs:lastTheme?[lastTheme]:[]}),'application/json'));
$('png').onclick=()=>safely(()=>download('tile-weft.png',exportImage(state),'image/png'));
$('csv').onclick=()=>safely(()=>download('tile-weft-sources.csv',sourceCSV(state),'text/csv'));
$('check').onclick=()=>safely(()=>{$('proof').textContent=JSON.stringify(certify(state),null,2);});
$('open').onchange=async e=>{try{const reopened=parse(await e.target.files[0].text());state=reopened.state;draft=null;lastTheme=(reopened.themeJobs??[])[0]??null;syncSourceLists();refresh();$('order-report').textContent=`Reopened project with ${state.history.length} replayed actions and ${(reopened.themeJobs??[]).length} re-verified theme jobs.`;}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}};
$('import').onchange=async e=>{try{const file=e.target.files[0];const s=await importPNG(new Uint8Array(await file.arrayBuffer()),file.name.replace(/\.png$/i,'')||'Imported');state=register(state,s);syncSourceLists(s.id);$('source').value=s.id;draft=null;refresh();}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}};
$('import-indexed').onchange=async e=>{try{const file=e.target.files[0];const s=importIndexed(new Uint8Array(await file.arrayBuffer()),file.name.replace(/\.png$/i,'')||'Indexed');state=register(state,s);syncSourceLists(s.id);$('source').value=s.id;refresh();}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}};
$('received').onchange=async e=>{try{const image=await decodePlatformPNG(new Uint8Array(await e.target.files[0].arrayBuffer()));$('proof').textContent=JSON.stringify(receive(state,image),null,2);}catch(err){$('proof').textContent=err.message;}finally{e.target.value='';}};

// --- Independent theme desk: only a real indexed PNG plus replacement slots ---
$('theme-file').onchange=()=>{$('theme-report').textContent='File selected; choose replacement slots and run.';};
$('run-theme').onclick=async()=>safely(async()=>{
 const file=$('theme-file').files[0];if(!file)throw Error('Choose an indexed PNG for the theme desk.');
 const bytes=new Uint8Array(await file.arrayBuffer());
 const themeRGB=parseLines($('theme-palette').value);
 const job=runThemeJob({incomingBytes:bytes,themeRGB,foreground:parsePoint($('fg').value),background:parsePoint($('bg').value),minDelta:Number($('mindelta').value)});
 lastTheme=job;
 if(job.status==='pending'){$('theme-report').textContent=`Purpose pending: ${job.reason}. Both marker points must be real opaque incoming pixels.`;$('save-theme').disabled=true;return;}
 $('theme-report').textContent=JSON.stringify({status:job.status,usable:job.usable,measure:job.measure,incomingSlots:job.received.paletteRGB,themedSlots:job.theme.paletteRGB},null,2);
 $('save-theme').disabled=false;
});
$('save-theme').onclick=()=>safely(()=>{if(!lastTheme||!lastTheme.png)throw Error('Generate a theme first.');download('themed-indexed.png',lastTheme.png,'image/png');});

$('result-image').onclick=e=>{const rect=e.target.getBoundingClientRect(),x=Math.floor((e.clientX-rect.left)*state.width/rect.width),y=Math.floor((e.clientY-rect.top)*state.height/rect.height);safely(()=>{$('probe').textContent=JSON.stringify({x,y,rgba:pixel(state.image,x,y),owner:state.owners[y*state.width+x]});});};
syncSourceLists();refresh();
