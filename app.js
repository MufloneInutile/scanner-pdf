'use strict';
{
const $=s=>document.querySelector(s);
const MAXS=2400,OUTS=2200;
const st={pages:[]};
let E=null,drag=null,undo=null,tt=0;
const mk=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c};
const ctx=c=>c.getContext('2d',{willReadFrequently:true});
const tick=(ms=30)=>new Promise(r=>setTimeout(r,ms));

/* ---------- storage (IndexedDB, solo sul telefono) ---------- */
let dbp=null;
const odb=()=>dbp||(dbp=new Promise((res,rej)=>{try{const r=indexedDB.open('scanpdf',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)}catch(e){rej(e)}}));
async function dget(k){try{const d=await odb();return await new Promise((res,rej)=>{const q=d.transaction('kv').objectStore('kv').get(k);q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)})}catch{return null}}
async function dset(k,v){try{const d=await odb();await new Promise((res,rej)=>{const t=d.transaction('kv','readwrite');t.objectStore('kv').put(v,k);t.oncomplete=res;t.onerror=()=>rej(t.error)})}catch{}}
const persist=()=>dset('pages',st.pages);
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});

/* ---------- immagini ---------- */
const loadImg=url=>new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=url});
const dims=img=>[img.videoWidth||img.naturalWidth||img.width,img.videoHeight||img.naturalHeight||img.height];
function toCanvas(img,max){const[w,h]=dims(img),k=Math.min(1,max/Math.max(w,h)),c=mk(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)));const x=c.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(img,0,0,c.width,c.height);return c}
async function fileToCanvas(f){
  let img;
  try{img=await createImageBitmap(f,{imageOrientation:'from-image'})}
  catch{const u=URL.createObjectURL(f);try{img=await loadImg(u)}finally{setTimeout(()=>URL.revokeObjectURL(u),5000)}}
  return toCanvas(img,MAXS);
}

/* ---------- rilevamento bordi ---------- */
function inset(W,H,p){return[[W*p,H*p],[W*(1-p),H*p],[W*(1-p),H*(1-p)],[W*p,H*(1-p)]]}
function area(q){let a=0;for(let i=0;i<4;i++){const[x1,y1]=q[i],[x2,y2]=q[(i+1)%4];a+=x1*y2-x2*y1}return Math.abs(a)/2}
function detectQ(src,W,H,lim=320){
  const k=Math.min(1,lim/Math.max(W,H)),w=Math.max(8,Math.round(W*k)),h=Math.max(8,Math.round(H*k)),kx=W/w,ky=H/h;
  const s=mk(w,h),x=ctx(s);x.drawImage(src,0,0,w,h);
  const d=x.getImageData(0,0,w,h).data,n=w*h,g=new Uint8Array(n),hist=new Float64Array(256);
  for(let i=0;i<n;i++){const v=(d[i*4]*.299+d[i*4+1]*.587+d[i*4+2]*.114)|0;g[i]=v;hist[v]++}
  let sum=0;for(let i=0;i<256;i++)sum+=i*hist[i];
  let sb=0,wb=0,best=-1,th=128;
  for(let t=0;t<256;t++){wb+=hist[t];if(!wb)continue;const wf=n-wb;if(!wf)break;sb+=t*hist[t];const v=wb*wf*((sb/wb)-((sum-sb)/wf))**2;if(v>best){best=v;th=t}}
  const seen=new Uint8Array(n),stack=new Int32Array(n);let top=null,topN=0;
  for(let i=0;i<n;i++){
    if(seen[i]||g[i]<=th)continue;
    let sp=0,cnt=0;stack[sp++]=i;seen[i]=1;
    let tl=[0,0,1e9],tr=[0,0,-1e9],br=[0,0,-1e9],bl=[0,0,1e9];
    while(sp){const p=stack[--sp],px=p%w,py=(p/w)|0;cnt++;
      const a=px+py,b=px-py;
      if(a<tl[2])tl=[px,py,a];if(a>br[2])br=[px,py,a];if(b>tr[2])tr=[px,py,b];if(b<bl[2])bl=[px,py,b];
      if(px>0){const q=p-1;if(!seen[q]&&g[q]>th){seen[q]=1;stack[sp++]=q}}
      if(px<w-1){const q=p+1;if(!seen[q]&&g[q]>th){seen[q]=1;stack[sp++]=q}}
      if(py>0){const q=p-w;if(!seen[q]&&g[q]>th){seen[q]=1;stack[sp++]=q}}
      if(py<h-1){const q=p+w;if(!seen[q]&&g[q]>th){seen[q]=1;stack[sp++]=q}}
    }
    if(cnt>topN){topN=cnt;top=[tl,tr,br,bl]}
  }
  if(!top||topN<n*.08||topN>n*.97)return null;
  const q=top.map(([px,py])=>[Math.min(W,Math.max(0,(px+.5)*kx)),Math.min(H,Math.max(0,(py+.5)*ky))]);
  return area(q)<W*H*.08?null:q;
}
const detect=c=>detectQ(c,c.width,c.height)||inset(c.width,c.height,.06);
function order(q){
  const cx=q.reduce((s,p)=>s+p[0],0)/4,cy=q.reduce((s,p)=>s+p[1],0)/4;
  const s=[...q].sort((a,b)=>Math.atan2(a[1]-cy,a[0]-cx)-Math.atan2(b[1]-cy,b[0]-cx));
  let k=0;s.forEach((p,i)=>{if(p[0]+p[1]<s[k][0]+s[k][1])k=i});
  return[0,1,2,3].map(i=>s[(k+i)%4]);
}

/* ---------- prospettiva ---------- */
function solve(A,b){const n=b.length;
  for(let i=0;i<n;i++){let m=i;for(let r=i+1;r<n;r++)if(Math.abs(A[r][i])>Math.abs(A[m][i]))m=r;
    [A[i],A[m]]=[A[m],A[i]];[b[i],b[m]]=[b[m],b[i]];
    for(let r=i+1;r<n;r++){const f=A[r][i]/A[i][i];for(let c=i;c<n;c++)A[r][c]-=f*A[i][c];b[r]-=f*b[i]}}
  const x=new Array(n);for(let i=n-1;i>=0;i--){let s=b[i];for(let c=i+1;c<n;c++)s-=A[i][c]*x[c];x[i]=s/A[i][i]}return x}
function homog(q,W,H){const D=[[0,0],[W,0],[W,H],[0,H]],A=[],b=[];
  for(let i=0;i<4;i++){const[x,y]=D[i],[u,v]=q[i];A.push([x,y,1,0,0,0,-x*u,-y*u]);b.push(u);A.push([0,0,0,x,y,1,-x*v,-y*v]);b.push(v)}
  return solve(A,b)}
function warp(c,q){
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  let W=Math.max(dist(q[0],q[1]),dist(q[3],q[2])),H=Math.max(dist(q[0],q[3]),dist(q[1],q[2]));
  const k=Math.min(1,OUTS/Math.max(W,H));W=Math.max(2,Math.round(W*k));H=Math.max(2,Math.round(H*k));
  const h=homog(q,W,H),sw=c.width,sh=c.height,sd=ctx(c).getImageData(0,0,sw,sh).data;
  const o=mk(W,H),ox=ctx(o),od=ox.createImageData(W,H),D=od.data,mu=sw-1.001,mv=sh-1.001,row=sw*4;
  for(let y=0;y<H;y++){const yy=y+.5;
    for(let x=0;x<W;x++){const xx=x+.5,z=h[6]*xx+h[7]*yy+1;
      let u=(h[0]*xx+h[1]*yy+h[2])/z-.5,v=(h[3]*xx+h[4]*yy+h[5])/z-.5;
      u=u<0?0:u>mu?mu:u;v=v<0?0:v>mv?mv:v;
      const x0=u|0,y0=v|0,fx=u-x0,fy=v-y0,i=(y0*sw+x0)*4,j=i+row,o4=(y*W+x)*4;
      for(let ch=0;ch<3;ch++){const a=sd[i+ch]+(sd[i+4+ch]-sd[i+ch])*fx,b=sd[j+ch]+(sd[j+4+ch]-sd[j+ch])*fx;D[o4+ch]=a+(b-a)*fy}
      D[o4+3]=255}}
  ox.putImageData(od,0,0);return o}

/* ---------- filtri ---------- */
function enhance(c){
  const W=c.width,H=c.height,id=ctx(c).getImageData(0,0,W,H),d=id.data,B=32,gw=Math.ceil(W/B),gh=Math.ceil(H/B),G=gw*gh;
  const ms=new Float32Array(G),mc=new Float32Array(G);
  for(let y=0;y<H;y++){const r=((y/B)|0)*gw;for(let x=0;x<W;x++){const i=(y*W+x)*4,b=r+((x/B)|0);ms[b]+=d[i]*.299+d[i+1]*.587+d[i+2]*.114;mc[b]++}}
  for(let b=0;b<G;b++)ms[b]/=mc[b]||1;
  let bg=[new Float32Array(G),new Float32Array(G),new Float32Array(G)];const N=new Float32Array(G);
  for(let y=0;y<H;y++){const r=((y/B)|0)*gw;for(let x=0;x<W;x++){const i=(y*W+x)*4,b=r+((x/B)|0);
    if(d[i]*.299+d[i+1]*.587+d[i+2]*.114>=ms[b]){bg[0][b]+=d[i];bg[1][b]+=d[i+1];bg[2][b]+=d[i+2];N[b]++}}}
  for(const a of bg)for(let b=0;b<G;b++)a[b]=N[b]?a[b]/N[b]:ms[b];
  const sm=a=>{const o=new Float32Array(G);for(let y=0;y<gh;y++)for(let x=0;x<gw;x++){let s=0,n=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const X=x+dx,Y=y+dy;if(X>=0&&Y>=0&&X<gw&&Y<gh){s+=a[Y*gw+X];n++}}o[y*gw+x]=s/n}return o};
  bg=bg.map(a=>sm(sm(a)));
  const lo=55,sc=255/(245-lo);
  for(let y=0;y<H;y++){let gy=(y+.5)/B-.5;gy=gy<0?0:gy>gh-1?gh-1:gy;const y0=gy|0,y1=Math.min(gh-1,y0+1),fy=gy-y0;
    for(let x=0;x<W;x++){let gx=(x+.5)/B-.5;gx=gx<0?0:gx>gw-1?gw-1:gx;const x0=gx|0,x1=Math.min(gw-1,x0+1),fx=gx-x0,i=(y*W+x)*4;
      for(let ch=0;ch<3;ch++){const a=bg[ch],t=a[y0*gw+x0]+(a[y0*gw+x1]-a[y0*gw+x0])*fx,u=a[y1*gw+x0]+(a[y1*gw+x1]-a[y1*gw+x0])*fx,v=t+(u-t)*fy;
        d[i+ch]=(d[i+ch]*255/(v<8?8:v)-lo)*sc}}}
  return id}
function filtered(w,f,cache){
  if(f==='orig')return w;
  const e=cache.enh||(cache.enh=enhance(w)),W=w.width,H=w.height,d=new Uint8ClampedArray(e.data);
  if(f!=='enh')for(let i=0;i<d.length;i+=4){let g=d[i]*.299+d[i+1]*.587+d[i+2]*.114;if(f==='bw')g=(g-150)*255/65;d[i]=d[i+1]=d[i+2]=g}
  const o=mk(W,H);o.getContext('2d').putImageData(new ImageData(d,W,H),0,0);return o}
function rotate(c,r){r=((r%4)+4)%4;if(!r)return c;const o=mk(r%2?c.height:c.width,r%2?c.width:c.height),x=o.getContext('2d');x.translate(o.width/2,o.height/2);x.rotate(r*Math.PI/2);x.drawImage(c,-c.width/2,-c.height/2);return o}
const process=(src,quad,f,rot)=>rotate(filtered(warp(src,order(quad)),f,{}),rot);
function page(src,srcURL,quad,filter,rot,out){return{id:Date.now()+'-'+Math.random().toString(36).slice(2),src:srcURL||src.toDataURL('image/jpeg',.9),quad,filter,rot,out:out.toDataURL('image/jpeg',.85),w:out.width,h:out.height}}

/* ---------- home ---------- */
const ICON={l:'<path d="m14 6-6 6 6 6"/>',r:'<path d="m10 6 6 6-6 6"/>',d:'<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>'};
const ic=k=>`<svg class="i" viewBox="0 0 24 24">${ICON[k]}</svg>`;
function draw(){
  const n=st.pages.length;
  $('#empty').hidden=!!n;$('#grid').hidden=!n;$('#clr').hidden=!n;
  $('#count').textContent=n?(n===1?'1 pagina':n+' pagine')+' · tocca per modificare':'Foto → documento → PDF';
  $('#mk').disabled=!n;$('#mkt').textContent=n?'PDF ('+n+')':'PDF';
  $('#grid').innerHTML=st.pages.map((p,i)=>`<li><button class="th" data-a="edit" data-i="${i}" aria-label="Modifica pagina ${i+1}"><img src="${p.out}" alt="Pagina ${i+1}"></button><div class="pr"><span>${i+1}</span><button data-a="l" data-i="${i}" aria-label="Sposta prima" ${i?'':'disabled'}>${ic('l')}</button><button data-a="r" data-i="${i}" aria-label="Sposta dopo" ${i<n-1?'':'disabled'}>${ic('r')}</button><button data-a="d" data-i="${i}" aria-label="Elimina pagina ${i+1}">${ic('d')}</button></div></li>`).join('');
  drawDone();pdfBlob=null;
}
function toast(msg,u){undo=u;$('#tmsg').textContent=msg;$('#tundo').hidden=!u;$('#toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>{$('#toast').hidden=true;undo=null},u?6000:3500)}
$('#tundo').onclick=()=>{if(undo){st.pages=undo;persist();draw()}undo=null;$('#toast').hidden=true};
$('#grid').onclick=async e=>{
  const b=e.target.closest('button[data-a]');if(!b)return;const i=+b.dataset.i,a=b.dataset.a,P=st.pages;
  if(a==='edit'){const p=P[i];const img=await loadImg(p.src);openEd(toCanvas(img,MAXS),{quad:p.quad,filter:p.filter,rot:p.rot,idx:i,srcURL:p.src});return}
  const prev=[...P];
  if(a==='l'&&i>0)[P[i-1],P[i]]=[P[i],P[i-1]];
  else if(a==='r'&&i<P.length-1)[P[i+1],P[i]]=[P[i],P[i+1]];
  else if(a==='d'){P.splice(i,1);toast('Pagina '+(i+1)+' eliminata',prev)}
  persist();draw();
};
$('#clr').onclick=()=>{const prev=[...st.pages];st.pages=[];persist();draw();toast('Tutte le pagine eliminate',prev)};

/* ---------- galleria / fotocamera di sistema ---------- */
$('#galb').onclick=()=>$('#gal').click();
$('#cgal').onclick=()=>$('#gal').click();
$('#cam').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
  try{openEd(await fileToCanvas(f),{})}catch{toast('Non riesco ad aprire questa foto.')}};
$('#gal').onchange=async e=>{const fs=[...e.target.files];e.target.value='';if(!fs.length)return;
  const fromCam=!$('#camv').hidden;
  if(fs.length===1){try{pauseLive();openEd(await fileToCanvas(fs[0]),{from:fromCam?'cam':null})}catch{toast('Non riesco ad aprire questa foto.')}return}
  let ok=0;
  for(const[k,f]of fs.entries()){
    toast('Elaboro la foto '+(k+1)+' di '+fs.length+'…');await tick();
    try{const src=await fileToCanvas(f),quad=detect(src),out=process(src,quad,'enh',0);st.pages.push(page(src,null,quad,'enh',0,out));ok++;draw()}catch{}
  }
  persist();toast(ok+(ok===1?' pagina aggiunta':' pagine aggiunte')+'. Tocca una pagina per correggere i bordi.');
};

/* ---------- fotocamera dal vivo ---------- */
const vid=$('#vid'),live=$('#live');
let stream=null,track=null,icap=null,liveT=0,lastQ=null,torchOn=false,snapping=false;
function drawDone(){const n=st.pages.length,b=$('#done');
  b.innerHTML=n?`<img src="${st.pages[n-1].out}" alt=""><b>${n}</b>`:'<svg class="i" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>';
  b.setAttribute('aria-label',n?'Fine: '+n+(n===1?' pagina':' pagine'):'Chiudi')}
async function openCam(){
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){$('#cam').click();return}
  $('#camv').hidden=false;drawDone();
  try{
    if(!stream){
      stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:3840},height:{ideal:2160}}});
      track=stream.getVideoTracks()[0];vid.srcObject=stream;
      try{icap='ImageCapture' in window?new ImageCapture(track):null}catch{icap=null}
      let caps={};try{caps=track.getCapabilities?track.getCapabilities():{}}catch{}
      $('#torch').hidden=!caps.torch;torchOn=false;$('#torch').setAttribute('aria-pressed','false');
      try{if(caps.focusMode&&caps.focusMode.includes('continuous'))await track.applyConstraints({advanced:[{focusMode:'continuous'}]})}catch{}
    }
    await vid.play().catch(()=>{});
    resumeLive();
  }catch(err){
    closeCam();
    toast(err&&err.name==='NotAllowedError'?'Permesso fotocamera negato: abilitalo nelle impostazioni del telefono.':'Fotocamera non disponibile, uso quella del telefono.');
    if(!(err&&err.name==='NotAllowedError'))$('#cam').click();
  }
}
function stopStream(){pauseLive();if(stream)stream.getTracks().forEach(t=>t.stop());stream=track=icap=null;vid.srcObject=null}
function closeCam(){stopStream();$('#camv').hidden=true}
function pauseLive(){clearTimeout(liveT);liveT=0}
function resumeLive(){pauseLive();lastQ=null;live.innerHTML='';liveLoop()}
function liveLoop(){
  if(!stream||$('#camv').hidden)return;
  if(vid.readyState>=2&&vid.videoWidth){
    const W=vid.videoWidth,H=vid.videoHeight;let q=null;
    try{q=detectQ(vid,W,H,200)}catch{}
    if(q&&lastQ)q=q.map((p,i)=>[p[0]*.5+lastQ[i][0]*.5,p[1]*.5+lastQ[i][1]*.5]);
    lastQ=q;
    live.setAttribute('viewBox',`0 0 ${W} ${H}`);
    live.innerHTML=q?`<polygon points="${q.map(p=>p.map(v=>v.toFixed(1)).join(',')).join(' ')}" fill="#2b50ff40" stroke="#5b7bff" stroke-width="4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`:'';
    $('#chint').textContent=q?'Foglio trovato: scatta':'Inquadra tutto il foglio';
  }
  liveT=setTimeout(liveLoop,220);
}
async function snap(){
  if(snapping||!stream)return;snapping=true;
  const fl=$('#flash');fl.classList.add('on');requestAnimationFrame(()=>requestAnimationFrame(()=>fl.classList.remove('on')));
  let c=null;
  try{
    if(icap&&icap.takePhoto){
      const blob=await Promise.race([icap.takePhoto(),tick(4000).then(()=>{throw new Error('timeout')})]);
      c=await fileToCanvas(blob);
    }
  }catch{c=null}
  if(!c&&vid.videoWidth)c=toCanvas(vid,MAXS);
  snapping=false;
  if(!c){toast('Scatto non riuscito, riprova.');return}
  pauseLive();
  openEd(c,{from:'cam'});
}
async function setTorch(on){try{await track.applyConstraints({advanced:[{torch:on}]});torchOn=on;$('#torch').setAttribute('aria-pressed',String(on));$('#torch').style.background=on?'#fff':'';$('#torch').style.color=on?'#000':''}catch{}}
$('#shoot').onclick=openCam;
$('#snap').onclick=snap;
$('#cclose').onclick=closeCam;
$('#done').onclick=closeCam;
$('#torch').onclick=()=>setTorch(!torchOn);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){if(stream)stopStream()}
  else if(!$('#camv').hidden&&$('#ed').hidden)openCam();
});

/* ---------- editor ---------- */
const stage=$('#stage'),box=$('#box'),cv=$('#cv'),ov=$('#ov'),lp=$('#loupe');
function openEd(src,o){
  E={src,W:src.width,H:src.height,quad:o.quad?o.quad.map(p=>[...p]):detect(src),filter:o.filter||'enh',rot:o.rot||0,idx:o.idx??null,srcURL:o.srcURL||null,from:o.from||null,step:1,cache:{},s:1};
  $('#ex').textContent=E.from==='cam'?'Riscatta':'Annulla';
  $('#ed').hidden=false;step(1);
}
function closeEd(){const from=E&&E.from;$('#ed').hidden=true;E=null;if(from==='cam'&&!$('#camv').hidden){if(stream)resumeLive();else openCam()}}
function step(n){E.step=n;$('#b1').hidden=n!==1;$('#b2').hidden=n!==2;ov.style.display=n===1?'':'none';$('#etitle').textContent=n===1?'Ritaglia':'Migliora';
  $('#bsave').textContent=E.idx!==null?'Salva modifiche':E.from==='cam'?'Salva e scatta la prossima':'Salva pagina';chips();fit()}
const shown=()=>E.step===1?E.src:E.out;
function fit(){
  if(!E)return;const c=shown();if(!c)return;const r=stage.getBoundingClientRect(),pad=26;
  if(!r.width||!r.height)return;
  const s=Math.max(.01,Math.min((r.width-pad*2)/c.width,(r.height-pad*2)/c.height));E.s=s;
  const w=c.width*s,h=c.height*s,dpr=Math.min(2,window.devicePixelRatio||1);
  box.style.width=w+'px';box.style.height=h+'px';cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);
  const x=cv.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(c,0,0,cv.width,cv.height);
  if(E.step===1)drawOv();
}
function drawOv(){
  const q=E.quad,r=13/E.s;
  ov.setAttribute('viewBox',`0 0 ${E.W} ${E.H}`);
  ov.innerHTML=`<polygon points="${q.map(p=>p.join(',')).join(' ')}" fill="#2b50ff33" stroke="#2b50ff" stroke-width="2.5" vector-effect="non-scaling-stroke"/>`+
    q.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="${r}" fill="#ffffff" stroke="#2b50ff" stroke-width="3" vector-effect="non-scaling-stroke"/>`).join('');
}
const toImg=e=>{const b=ov.getBoundingClientRect();return[(e.clientX-b.left)/b.width*E.W,(e.clientY-b.top)/b.height*E.H]};
function loupe(p){
  const x=lp.getContext('2d'),R=20/E.s;lp.hidden=false;
  lp.style.left=p[0]<E.W/2?'auto':'10px';lp.style.right=p[0]<E.W/2?'10px':'auto';
  x.fillStyle='#000';x.fillRect(0,0,240,240);x.drawImage(E.src,p[0]-R,p[1]-R,2*R,2*R,0,0,240,240);
  x.strokeStyle='#2b50ff';x.lineWidth=3;x.beginPath();x.moveTo(120,90);x.lineTo(120,150);x.moveTo(90,120);x.lineTo(150,120);x.stroke();
}
ov.addEventListener('pointerdown',e=>{
  if(!E||E.step!==1)return;const p=toImg(e);let bi=-1,bd=1e18;
  E.quad.forEach((q,i)=>{const d=Math.hypot(q[0]-p[0],q[1]-p[1]);if(d<bd){bd=d;bi=i}});
  if(bd*E.s>80)return;
  drag={i:bi,off:[E.quad[bi][0]-p[0],E.quad[bi][1]-p[1]]};ov.setPointerCapture(e.pointerId);loupe(E.quad[bi]);e.preventDefault();
});
ov.addEventListener('pointermove',e=>{if(!drag)return;const p=toImg(e),q=[Math.min(E.W,Math.max(0,p[0]+drag.off[0])),Math.min(E.H,Math.max(0,p[1]+drag.off[1]))];E.quad[drag.i]=q;drawOv();loupe(q)});
const endDrag=()=>{drag=null;lp.hidden=true};
ov.addEventListener('pointerup',endDrag);ov.addEventListener('pointercancel',endDrag);
const ro=new ResizeObserver(()=>fit());ro.observe(stage);

async function busy(fn){$('#busy').hidden=false;await tick();try{fn()}finally{$('#busy').hidden=true}}
function renderOut(){E.out=rotate(filtered(E.warped,E.filter,E.cache),E.rot)}
function chips(){if(!E)return;for(const b of document.querySelectorAll('#chips button'))b.setAttribute('aria-pressed',String(b.dataset.f===E.filter))}
$('#bauto').onclick=()=>{E.quad=detect(E.src);drawOv()};
$('#bfull').onclick=()=>{E.quad=inset(E.W,E.H,0);drawOv()};
$('#bnext').onclick=()=>busy(()=>{E.quad=order(E.quad);E.warped=warp(E.src,E.quad);E.cache={};renderOut();step(2)});
$('#bback').onclick=()=>step(1);
$('#brot').onclick=()=>busy(()=>{E.rot=(E.rot+1)%4;renderOut();fit()});
$('#chips').onclick=e=>{const b=e.target.closest('button');if(!b||!E)return;E.filter=b.dataset.f;chips();busy(()=>{renderOut();fit()})};
$('#ex').onclick=closeEd;
$('#bsave').onclick=()=>{
  const p=page(E.src,E.srcURL,E.quad,E.filter,E.rot,E.out),edit=E.idx!==null;
  if(!edit)st.pages.push(p);else{p.id=st.pages[E.idx].id;st.pages[E.idx]=p}
  const n=edit?E.idx+1:st.pages.length;closeEd();draw();persist();
  toast('Pagina '+n+' salvata');
  requestAnimationFrame(()=>{const li=$('#grid').children[n-1];if(li)li.scrollIntoView({block:'nearest'})});
};

/* ---------- PDF ---------- */
let pdfBlob=null,pdfKey='';
const today=()=>{const d=new Date(),z=n=>String(n).padStart(2,'0');return`${d.getFullYear()}-${z(d.getMonth()+1)}-${z(d.getDate())}`};
const msg=(t,err)=>{const m=$('#pmsg');m.textContent=t;m.classList.toggle('err',!!err)};
const canShare=(()=>{try{return!!(navigator.canShare&&navigator.canShare({files:[new File(['x'],'x.pdf',{type:'application/pdf'})]}))}catch{return false}})();
$('#pshare').hidden=!canShare;
$('#mk').onclick=()=>{$('#fn').value=$('#fn').value||'Scansione '+today();msg('');$('#dlg').hidden=false};
$('#pc').onclick=()=>{$('#dlg').hidden=true};
$('#dlg').onclick=e=>{if(e.target.id==='dlg')$('#dlg').hidden=true};
const fileName=()=>(($('#fn').value||'').trim().replace(/[\\/:*?"<>|]+/g,'-').replace(/\.pdf$/i,'')||'Scansione '+today())+'.pdf';
async function getPdf(){
  const fmt=$('input[name=fmt]:checked').value,ql=$('input[name=q]:checked').value,key=fmt+ql+st.pages.map(p=>p.id).join();
  if(pdfBlob&&pdfKey===key)return pdfBlob;
  const{jsPDF}=window.jspdf;let doc=null;
  for(const[i,p]of st.pages.entries()){
    msg('Creo il PDF… pagina '+(i+1)+' di '+st.pages.length);await tick();
    let url=p.out,w=p.w,h=p.h;
    if(ql==='lo'){const c=toCanvas(await loadImg(p.out),1400);url=c.toDataURL('image/jpeg',.68);w=c.width;h=c.height}
    let pw,ph;
    if(fmt==='fit'){pw=210;ph=210*h/w}else{[pw,ph]=fmt==='a4'?[210,297]:[215.9,279.4];if(w>h)[pw,ph]=[ph,pw]}
    const o=pw>ph?'l':'p';
    if(!doc)doc=new jsPDF({unit:'mm',format:[pw,ph],orientation:o,compress:true});else doc.addPage([pw,ph],o);
    const k=Math.min(pw/w,ph/h),iw=w*k,ih=h*k;
    doc.addImage(url,'JPEG',(pw-iw)/2,(ph-ih)/2,iw,ih);
  }
  pdfBlob=doc.output('blob');pdfKey=key;return pdfBlob;
}
const sizeOf=b=>{const kb=b.size/1024;return kb>1024?(kb/1024).toFixed(1).replace('.',',')+' MB':Math.round(kb)+' KB'};
$('#pf').onsubmit=async e=>{
  e.preventDefault();if(!st.pages.length)return;
  $('#pgo').disabled=true;
  try{
    const b=await getPdf(),name=fileName(),u=URL.createObjectURL(b),a=document.createElement('a');
    a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);
    msg('Salvato in Download: '+name+' ('+sizeOf(b)+')');
  }catch{msg('Non sono riuscito a creare il PDF. Riprova.',1)}
  finally{$('#pgo').disabled=false}
};
$('#pshare').onclick=async()=>{
  if(!st.pages.length)return;
  try{
    const b=await getPdf(),f=new File([b],fileName(),{type:'application/pdf'});
    msg('PDF pronto ('+sizeOf(b)+')');
    await navigator.share({files:[f],title:f.name});
  }catch(err){
    if(err&&err.name==='AbortError')msg('');
    else if(err&&err.name==='NotAllowedError')msg('PDF pronto: tocca di nuovo Condividi.');
    else msg('Condivisione non riuscita. Usa Salva.',1);
  }
};
for(const r of document.querySelectorAll('#pf input[type=radio]'))r.onchange=()=>{pdfBlob=null};

/* ---------- installazione ---------- */
let instEv=null;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();instEv=e;$('#inst').hidden=false});
window.addEventListener('appinstalled',()=>{$('#inst').hidden=true;toast('App installata: la trovi tra le tue app.')});
$('#inst').onclick=async()=>{if(!instEv)return;instEv.prompt();try{await instEv.userChoice}catch{}instEv=null;$('#inst').hidden=true};
if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));

/* ---------- avvio ---------- */
draw();
dget('pages').then(p=>{if(Array.isArray(p)&&p.length&&!st.pages.length){st.pages=p;draw()}});
}
