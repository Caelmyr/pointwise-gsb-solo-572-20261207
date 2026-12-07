// Browser-only receiver workspace UI. Pure native HTML/CSS/JS; all parsing and
// business decisions happen in the browser through the streaming receiver.
import {ProgressivePNGReceiver} from './receiver.mjs';
import {streamSource} from './source.mjs';

function el(tag,attrs={},children=[]){
 const node=document.createElement(tag);
 for(const [k,v] of Object.entries(attrs)){
  if(k==='class')node.className=v;
  else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);
  else node[k]=v;
 }
 for(const child of [].concat(children))if(child!=null)node.append(child);
 return node;
}
function bytesOf(file){return file.arrayBuffer().then(b=>new Uint8Array(b));}
function maskCanvas(receiver){
 const canvas=document.createElement('canvas');
 if(!receiver.header)return canvas;
 canvas.width=receiver.header.width;canvas.height=receiver.header.height;
 const ctx=canvas.getContext('2d');const img=ctx.createImageData(canvas.width,canvas.height);
 for(let i=0;i<receiver.header.width*receiver.header.height;i++){
  if(receiver.known[i]){const v=receiver.rgba.subarray(i*4,i*4+4);img.data.set(v,i*4);}
  else{img.data[i*4]=255;img.data[i*4+1]=0;img.data[i*4+2]=255;img.data[i*4+3]=255;}
 }
 ctx.putImageData(img,0,0);
 return canvas;
}
// A workspace is fully self-contained: it owns one receiver fed only from the
// bytes the user selects. It never sees the sender original or the live canvas.
export function mountReceiverWorkspace(container,{onRegister,index}= {}){
 const receiver=new ProgressivePNGReceiver();
 const card=el('article',{class:'stream-card'});
 const title=el('h3',{textContent:`Receiver workspace #${index}`});
 const status=el('pre',{class:'stream-status'});
 const banner=el('div',{class:'stream-banner',hidden:true});
 const canvasWrap=el('div',{class:'stream-canvas'});
 const controls=el('div',{class:'stream-controls'});
 // fragment feeding
 const multi=el('input',{type:'file',accept:'.png,.bin,application/octet-stream',multiple:true});
 const fragSize=el('input',{type:'number',value:'1',min:'1'});
 const feedChunks=el('label',{class:'file',textContent:'Feed selected file in N-byte fragments'});
 feedChunks.append(fragSize,multi);
 const appendFiles=el('input',{type:'file',multiple:true});
 const appendLabel=el('label',{class:'file',textContent:'Append fragment files in selection order'});
 appendLabel.append(appendFiles);
 const reset=el('button',{textContent:'Reset workspace'});
 // independent receive-window decision
 const rx=el('input',{type:'number',value:'0'}),ry=el('input',{type:'number',value:'0'}),rw=el('input',{type:'number',value:'1'}),rh=el('input',{type:'number',value:'1'});
 const decide=el('button',{textContent:'Decide receive window'});
 const decision=el('pre',{class:'stream-decision'});
 // canvas stream registration
 const sourceId=el('input',{type:'text',placeholder:'stream source id',value:`stream-${index}`});
 const registerBtn=el('button',{textContent:'Register as canvas stream source'});
 // workspace persistence (bytes + adoption history only; masks are re-derived)
 const saveWs=el('button',{textContent:'Save receiver workspace'});
 const openWs=el('input',{type:'file',accept:'application/json'});
 const openLabel=el('label',{class:'file',textContent:'Open workspace and continue'});openLabel.append(openWs);
 controls.append(feedChunks,appendLabel,reset,el('div',{class:'grid',style:'grid-template-columns:1fr 1fr 1fr 1fr'},[el('label',{textContent:'rect x'},[rx]),el('label',{textContent:'rect y'},[ry]),el('label',{textContent:'width'},[rw]),el('label',{textContent:'height'},[rh])]),decide,el('div',{class:'stream-source-row'},[sourceId,registerBtn]),saveWs,openLabel);
 card.append(title,banner,status,canvasWrap,controls,decision);
 container.append(card);
 function refresh(){
  const s=receiver.snapshot();
  status.textContent=JSON.stringify(s,null,2);
  banner.hidden=!s.quarantined;
  banner.textContent=s.quarantined?`Quarantined: ${s.reason} — this piece is isolated; prior canvas operations remain undoable.`:'';
  canvasWrap.replaceChildren(maskCanvas(receiver));
  canvasWrap.firstChild && (canvasWrap.firstChild.style.width='220px');
  registerBtn.disabled=s.quarantined;
 }
 multi.addEventListener('change',async()=>{
  const n=Math.max(1,Number(fragSize.value)||1);
  for(const file of multi.files){
   const bytes=await bytesOf(file);
   for(let i=0;i<bytes.length;i+=n)receiver.feed(bytes.subarray(i,Math.min(i+n,bytes.length)));
  }
  multi.value='';refresh();
 });
 appendFiles.addEventListener('change',async()=>{
  for(const file of appendFiles.files){receiver.feed(await bytesOf(file));}
  appendFiles.value='';refresh();
 });
 reset.addEventListener('click',()=>{
  const fresh=mountReceiverWorkspace(container,{onRegister,index});
  card.replaceWith(fresh.card);
 });
 decide.addEventListener('click',()=>{
  try{
   const rect={x:Number(rx.value),y:Number(ry.value),width:Number(rw.value),height:Number(rh.value)};
   const result=receiver.rectDecision(rect);
   decision.textContent=JSON.stringify({accepted:result.accepted,quarantined:result.quarantined,missing:result.missing,cells:result.cells.map(c=>({x:c.x,y:c.y,known:c.known,rgba:c.rgba}))},null,2);
  }catch(e){decision.textContent=e.message;}
 });
 registerBtn.addEventListener('click',()=>{
  try{
   const id=sourceId.value.trim()||`stream-${index}`;
   onRegister?.(streamSource(id,receiver));
   registerBtn.textContent=`Registered ${id}`;
  }catch(e){banner.hidden=false;banner.textContent=e.message;}
 });
 saveWs.addEventListener('click',()=>{
  const data={format:'Tile Weft receiver/1',receiver:{bytes:Array.from(receiver.bytes.flat)}};
  const blob=new Blob([JSON.stringify(data)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`receiver-workspace-${index}.json`;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),500);
 });
 openWs.addEventListener('change',async()=>{
  try{
   const data=JSON.parse(await openWs.files[0].text());
   if(data.format!=='Tile Weft receiver/1'||!data.receiver?.bytes)throw Error('Not a receiver workspace archive.');
   const fresh=new ProgressivePNGReceiver();fresh.feed(Uint8Array.from(data.receiver.bytes));
   Object.assign(receiver,fresh);
   refresh();
  }catch(e){banner.hidden=false;banner.textContent=e.message;}
  finally{openWs.value='';}
 });
 refresh();
 return {card,receiver};
}
