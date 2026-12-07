export function rectangle(x,y,width,height){
 if(![x,y,width,height].every(Number.isInteger)||width<1||height<1)throw Error('Integer nonempty rectangle required.');
 return {x,y,width,height};
}
export function intersection(a,b){const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y),r=Math.min(a.x+a.width,b.x+b.width),t=Math.min(a.y+a.height,b.y+b.height);return r>x&&t>y?rectangle(x,y,r-x,t-y):null;}
export function contains(r,x,y){return x>=r.x&&y>=r.y&&x<r.x+r.width&&y<r.y+r.height;}
export function area(r){return r?r.width*r.height:0;}
export function rotatedSize(width,height,turn){if(![0,1,2,3].includes(turn))throw Error('Quarter turns only.');return turn%2?{width:height,height:width}:{width,height};}
export function localToSource(window,turn,u,v){
 const {width,height}=rotatedSize(window.width,window.height,turn);
 if(!Number.isInteger(u)||!Number.isInteger(v)||u<0||v<0||u>=width||v>=height)throw Error('Rotated pixel outside patch.');
 if(turn===0)return {x:window.x+u,y:window.y+v};
 if(turn===1)return {x:window.x+v,y:window.y+window.height-1-u};
 if(turn===2)return {x:window.x+window.width-1-u,y:window.y+window.height-1-v};
 return {x:window.x+window.width-1-v,y:window.y+u};
}
export function sourceToLocal(window,turn,x,y){
 if(!contains(window,x,y))throw Error('Original pixel outside source window.');
 const a=x-window.x,b=y-window.y;
 if(turn===0)return {u:a,v:b};
 if(turn===1)return {u:window.height-1-b,v:a};
 if(turn===2)return {u:window.width-1-a,v:window.height-1-b};
 if(turn===3)return {u:b,v:window.width-1-a};
 throw Error('Quarter turns only.');
}
export function coordinates(r){return Array.from({length:area(r)},(_,i)=>({x:r.x+i%r.width,y:r.y+Math.floor(i/r.width)}));}
export function neighbors(width,height,index){if(!Number.isInteger(index)||index<0||index>=width*height)throw Error('Invalid pixel index.');const x=index%width,y=Math.floor(index/width);return [[x-1,y],[x+1,y],[x,y-1],[x,y+1]].filter(([a,b])=>a>=0&&b>=0&&a<width&&b<height).map(([a,b])=>b*width+a);}
export function translate(r,dx,dy){return rectangle(r.x+dx,r.y+dy,r.width,r.height);}
export function bounds(width,height){return rectangle(0,0,width,height);}
