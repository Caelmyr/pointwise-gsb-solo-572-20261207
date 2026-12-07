import {empty,register,adopt,undo,prepareSlotEdit,applySlotEdit,coverage} from './canvas/service.mjs';
import {parse,stringify,exportImage,exportIndexedSource} from './archive/service.mjs';
import {errorLedger} from './indexed/service.mjs';

const $=id=>document.getElementById(id);
let state=null;
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),500);}
function show(canvas,image){canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(image.data),image.width,image.height),0,0);}
function fill(sel,filter){const value=sel.value;sel.replaceChildren(...Object.values(state.sources).filter(filter).map(s=>{const o=document.createElement('option');o.value=s.id;o.textContent=`${s.id}${s.kind==='indexed'?' (idx)':''}`;return o;}));if(value&&state.sources[value])sel.value=value;}
function refresh(){
 if(!state)return;
 show($('result-image'),state.image);
 const c=coverage(state);
 $('status').textContent=`${state.history.length} replayed actions · ${c.covered}/${c.total} covered · ${Object.values(state.sources).filter(s=>s.kind==='indexed').length} indexed source(s)`;
 fill($('source'),()=>true);fill($('slot-source'),s=>s.kind==='indexed');
 $('history').textContent=JSON.stringify(state.history.map(h=>h.kind??'patch'),null,2);
}
function safely(fn){try{const r=fn();if(r&&typeof r.catch==='function')r.catch(e=>{$('error').textContent=e.message;});else $('error').textContent='';}catch(e){$('error').textContent=e.message;}}

$('open').onchange=async e=>{
 try{
  const reopened=parse(await e.target.files[0].text()); // full re-verify from bytes+history
  state=reopened.state;
  $('themes').textContent=JSON.stringify((reopened.themeJobs??[]).map(j=>({status:j.status,delta:j.measure?.delta??null})),null,2);
  refresh();
  $('error').textContent='';
 }catch(err){$('error').textContent=err.message;}finally{e.target.value='';}
};
$('edit-slot').onclick=()=>safely(()=>{
 const rgb=$('slot-rgb').value.split(',').map(Number);
 const plan=prepareSlotEdit(state,$('slot-source').value,Number($('slot-n').value),rgb);
 state=applySlotEdit(state,plan);
 const ledger=errorLedger(state.sources[$('slot-source').value]);
 $('themes').textContent=JSON.stringify({slotEditPixels:plan.changes.length,currentError:ledger.current},null,2);
 refresh();
});
$('undo').onclick=()=>safely(()=>{state=undo(state);refresh();});
$('apply').onclick=()=>safely(()=>{
 state=adopt(state,{source:$('source').value,window:{x:+$('sx').value,y:+$('sy').value,width:+$('sw').value,height:+$('sh').value},turn:+$('turn').value,x:+$('dx').value,y:+$('dy').value,left:+$('left').value,top:+$('top').value});
 refresh();
});
$('png').onclick=()=>safely(()=>download('mobile-canvas.png',exportImage(state),'image/png'));
$('save').onclick=()=>safely(()=>download('mobile-project.json',stringify(state),'application/json'));
