/* BorsaOS Kar Modu */
(function(){
"use strict";
const RMAX=30, STEP=4, MAXTOP=12, rnd=(a,b)=>a+Math.random()*(b-a);
const cv=document.createElement("canvas"), g=cv.getContext("2d");
cv.id="kar-cv";
cv.style.cssText="position:fixed;left:0;top:0;width:100%;height:100%;margin:0;border:0;background:none;pointer-events:none;z-index:90";
document.body.appendChild(cv);
let on=true; try{on=localStorage.getItem("bos_snow")!=="0";}catch(e){}
let W=0,H=0,K=1,box,flakes=[],balls=[],bits=[],piles=new Map(),surf=[],held=null,last=0,raf=0,eatClick=0,measured=0;

/* ---- yüzeyler: tuşlar, hisseler, varlıklar ---- */
function measure(){
  W=cv.clientWidth;H=cv.clientHeight;box=cv.getBoundingClientRect();K=W/(box.width||1);
  const d=Math.min(devicePixelRatio||1,1.5);
  if(cv.width!==Math.round(W*d)||cv.height!==Math.round(H*d)){cv.width=Math.round(W*d);cv.height=Math.round(H*d);}
  g.setTransform(d,0,0,d,0,0);
  surf=[];
  const add=(el,key,max,p,clip)=>{
    const r=el.getBoundingClientRect(); if(!r.width||!r.height)return;
    const x=(r.left-box.left)*K,y=(r.top-box.top)*K,w=r.width*K;
    if(y<4||y>H)return;
    if(clip){const c=clip.getBoundingClientRect(); if(r.top<c.top-1||r.top>c.bottom-4)return;}
    const n=Math.ceil(w/STEP)+1; let h=piles.get(key);
    if(!h||h.length!==n){h=new Float32Array(n);piles.set(key,h);}
    surf.push({key,x,y,w,h,max,p});
  };
  ["btn-buy","btn-max","btn-sell"].forEach(id=>{const e=document.getElementById(id);if(e)add(e,id,MAXTOP,.7,e.closest(".content-panel"));});
  const list=document.getElementById("asset-list");
  if(list)list.querySelectorAll(".asset-item").forEach((e,i)=>{const n=e.querySelector(".asset-name");add(e,"a:"+(n?n.textContent:i),7,.12,list);});
  document.querySelectorAll(".inventory-item").forEach((e,i)=>add(e,"i:"+i,7,.3,e.parentElement));
  const inv=document.querySelector(".inventory-card"); if(inv)add(inv,"inv",9,.25,inv.closest(".content-panel"));
  const bar=document.querySelector(".taskbar"); if(bar)add(bar,"floor",14,.9);
}
function deposit(s,x,a){
  const i=Math.round((x-s.x)/STEP);
  for(let k=-2;k<=2;k++){const j=i+k;if(j>=0&&j<s.h.length){const edge=Math.min(1,(j+1)/3,(s.h.length-j)/3);s.h[j]=Math.min(s.max*edge,s.h[j]+a*(1-Math.abs(k)/3));}}
}
/* yarıçap içindeki karı toplar */
function collect(b,x,y){
  let got=0;
  for(const s of surf){
    if(y+b.r+8<s.y-s.max||y-b.r-8>s.y)continue;
    const a=Math.max(0,Math.floor((x-b.r-s.x)/STEP)),z=Math.min(s.h.length-1,Math.ceil((x+b.r-s.x)/STEP));
    for(let i=a;i<=z;i++){const t=Math.min(s.h[i],2.5);s.h[i]-=t;got+=t;}
  }
  if(got)grow(b,got*2.2);
}
function grow(b,area){b.r=Math.min(RMAX,Math.sqrt(b.r*b.r+area));}

/* ---- şekil: hafif yamuk, yumuşak kenarlı ---- */
function shape(){return{p:Array.from({length:11},()=>rnd(.94,1.06)),sx:rnd(.97,1.04),dots:Array.from({length:7},()=>[rnd(0,6.28),rnd(.15,.8),rnd(.6,1.7)])};}
function ball(x,y,r){return{x,y,r,s:shape(),a:rnd(0,6),vx:0,vy:0,on:null,man:null,sq:0,t:0};}
function drawBall(x,y,r,s,a,sq){
  g.save();g.translate(x,y+r*sq*.6);g.scale(s.sx*(1+sq*.5),(1-sq*.6)/s.sx);
  const n=s.p.length,pt=i=>{const k=(i+n)%n,q=a+k/n*6.2832;return[Math.cos(q)*r*s.p[k],Math.sin(q)*r*s.p[k]];};
  const mid=i=>{const u=pt(i),v=pt(i+1);return[(u[0]+v[0])/2,(u[1]+v[1])/2];};
  g.beginPath();g.moveTo(...mid(-1));
  for(let i=0;i<n;i++)g.quadraticCurveTo(...pt(i),...mid(i));
  const f=g.createRadialGradient(-r*.35,-r*.4,r*.1,0,0,r*1.15);
  f.addColorStop(0,"#fff");f.addColorStop(.6,"#e8f2fc");f.addColorStop(1,"#a9c4de");
  g.fillStyle=f;g.fill();g.strokeStyle="rgba(40,70,100,.35)";g.lineWidth=1;g.stroke();
  g.fillStyle="rgba(130,165,205,.3)";
  for(const d of s.dots){g.beginPath();g.arc(Math.cos(d[0]+a)*r*d[1],Math.sin(d[0]+a)*r*d[1],d[2]*r/22,0,7);g.fill();}
  g.restore();
}
const line=(c,w,...p)=>{g.strokeStyle=c;g.lineWidth=w;g.lineCap="round";g.beginPath();g.moveTo(p[0],p[1]);for(let i=2;i<p.length;i+=2)g.lineTo(p[i],p[i+1]);g.stroke();};
const dot=(x,y,r,c)=>{g.fillStyle=c;g.beginPath();g.arc(x,y,r,0,7);g.fill();};
const headY=b=>b.y-b.r-b.man.r*.7;
const COLORS=["#e23b3b","#2f7fe8","#9b4fe0","#22a565","#f2a81d","#ec5fa4","#14b8c4"];
function style(old){
  const pick=(a,no)=>{const l=a.filter(v=>v!==no);return l[Math.random()*l.length|0];};
  return{c:pick(COLORS,old&&old.c),hat:pick(["top","bere","duba","yok"],old&&old.hat),scarf:Math.random()<.75};
}
const poly=(c,...p)=>{g.fillStyle=c;g.beginPath();g.moveTo(p[0],p[1]);for(let i=2;i<p.length;i+=2)g.lineTo(p[i],p[i+1]);g.fill();};
function drawMan(b,t){
  const R=b.r,r=b.man.r,x=b.x,m=b.man,st=m.st,z=m.sleep,age=t-b.t,pop=Math.min(1,age/500);
  const hy=headY(b)-(1-pop)*18+Math.sin(t/(z?1100:600))*(z?1.5:.6), w=z?0:Math.sin(t/(age<1600?90:520))*r*(age<1600?.35:.1);
  for(const d of [-1,1]){const ex=x+d*(R+r*.8),ey=z?b.y+R*.15:b.y-R*.6+(d>0?-w:w*.3);
    line("#8b5a2b",2.2,x+d*R*.7,b.y-R*.2,ex,ey);line("#8b5a2b",1.4,ex-d*5,ey+2,ex-d*2,ey-5);}
  drawBall(x,b.y,R,b.s,0,b.sq);
  for(let i=0;i<3;i++)dot(x,b.y-R*.4+i*R*.33,Math.max(1.3,R*.08),st.scarf?"#26303a":st.c);
  drawBall(x,hy,r,m.s,0,b.sq);
  for(const d of [-1,1]){if(z||t%3200<130)line("#1c232b",1.5,x+d*r*.45,hy-r*.2,x+d*r*.3,hy-r*.1,x+d*r*.15,hy-r*.2);else dot(x+d*r*.3,hy-r*.2,Math.max(1.2,r*.11),"#1c232b");}
  poly("#fb8c1e",x,hy-r*.05,x+r*.85,hy+r*.12,x,hy+r*.22);
  if(z)dot(x,hy+r*.52,r*.1,"#1c232b");else for(let i=-2;i<=2;i++)dot(x+i*r*.17,hy+r*.52-i*i*r*.035,Math.max(.8,r*.06),"#1c232b");
  if(st.scarf){line(st.c,Math.max(3,r*.3),x-r*.75,hy+r*.82,x,hy+r*.98,x+r*.75,hy+r*.82);
    line(st.c,Math.max(3,r*.26),x-r*.45,hy+r*.95,x-r*.6+w*.4,hy+r*1.55);}
  if(st.hat==="top"){g.fillStyle="#1f2933";g.fillRect(x-r*.85,hy-r*.93,r*1.7,r*.2);g.fillRect(x-r*.52,hy-r*1.75,r*1.04,r*.85);g.fillStyle=st.c;g.fillRect(x-r*.52,hy-r*1.1,r*1.04,r*.18);}
  else if(st.hat==="bere"){g.fillStyle=st.c;g.beginPath();g.arc(x,hy-r*.55,r*.8,Math.PI,0);g.fill();g.fillRect(x-r*.86,hy-r*.68,r*1.72,r*.24);dot(x,hy-r*1.42,r*.22,"#fff");}
  else if(st.hat==="duba"){poly("#ff6a13",x-r*.62,hy-r*.78,x-r*.14,hy-r*2,x+r*.14,hy-r*2,x+r*.62,hy-r*.78);
    poly("#fff",x-r*.45,hy-r*1.2,x-r*.32,hy-r*1.52,x+r*.32,hy-r*1.52,x+r*.45,hy-r*1.2);
    g.fillStyle="#d9540b";g.fillRect(x-r*.85,hy-r*.88,r*1.7,r*.2);}
  if(z){g.fillStyle="#bfe3ff";for(let i=0;i<3;i++){const q=(t/1800+i/3)%1;g.globalAlpha=1-q;g.font="bold "+(9+q*9)+"px sans-serif";g.fillText("z",x+r+q*14,hy-r-q*28);}g.globalAlpha=1;}
}
function burst(x,y,r,n,c){for(let i=0;i<n;i++){const q=rnd(0,6.28),v=rnd(30,200);bits.push({x:x+Math.cos(q)*r*.6,y:y+Math.sin(q)*r*.6,vx:Math.cos(q)*v,vy:Math.sin(q)*v-60,r:rnd(1,3.2),l:rnd(.5,1),c:c||"#fff"});}}
function smash(b){burst(b.x,b.y,b.r,30);if(b.man)burst(b.x,headY(b),b.man.r,20);balls.splice(balls.indexOf(b),1);}

/* ---- kardan adam birleştirme ---- */
function combine(a){
  const b=balls.find(o=>o!==a&&!o.man&&!a.man&&o.r>8&&a.r>8&&Math.hypot(o.x-a.x,o.y-a.y)<(o.r+a.r)*1.15);
  if(!b)return false;
  const [big,small]=a.r>b.r?[a,b]:[b,a];
  b.man={r:Math.min(small.r,big.r*.75),s:small.s,st:style(),sleep:false};
  b.r=Math.max(big.r,13);b.s=big.s;b.man.r=Math.max(b.man.r,10);
  b.t=performance.now();b.sq=.35;balls.splice(balls.indexOf(a),1);
  burst(b.x,b.y-b.r,b.r,22);
  if(navigator.vibrate)navigator.vibrate(30);
  return true;
}

/* ---- dokunma ---- */
const pos=e=>({x:(e.clientX-box.left)*K,y:(e.clientY-box.top)*K,t:performance.now()});
function release(){if(held)clearTimeout(held.timer);held=null;eatClick=0;}
function morph(h){
  if(held!==h||h.moved)return;
  const b=h.b,y=headY(b);h.done=true;
  b.man.st=style(b.man.st);b.man.sleep=false;b.sq=.4;b.t=performance.now();
  burst(b.x,y,b.man.r,30,b.man.st.c);burst(b.x,b.y,b.r,25);burst(b.x,y,b.man.r*2,15,"#ffd84d");
  if(navigator.vibrate)navigator.vibrate(60);
}
function down(e){
  if(!on||!box||!e.isPrimary)return;
  release(); /* takılı kalan tutuş varsa bırak */
  const el=document.elementFromPoint(e.clientX,e.clientY);
  if(el&&el.closest(".modal-overlay,.start-screen,#intro,header,.taskbar"))return;
  const p=pos(e);
  let b=[...balls].reverse().find(o=>Math.hypot(o.x-p.x,o.y-p.y)<o.r+6||(o.man&&Math.hypot(o.x-p.x,headY(o)-p.y)<o.man.r+8));
  if(!b){
    const s=surf.find(s=>p.x>=s.x&&p.x<=s.x+s.w&&p.y<=s.y+3&&p.y>=s.y-s.max-10&&s.h[Math.round((p.x-s.x)/STEP)]>2);
    if(!s)return;
    b=ball(p.x,p.y,5);balls.push(b);if(balls.length>12)balls.shift();
    collect(b,p.x,s.y-4);
  }
  const h=held={b,id:e.pointerId,dx:b.x-p.x,dy:b.y-p.y,start:p,trail:[p],moved:false,done:false};
  if(b.man)h.timer=setTimeout(()=>morph(h),550);
  eatClick=performance.now()+1000;
  e.preventDefault();e.stopPropagation();
}
function move(e){
  if(!held||e.pointerId!==held.id)return;
  e.preventDefault();e.stopPropagation();
  const p=pos(e),b=held.b;
  if(!held.moved){if(Math.hypot(p.x-held.start.x,p.y-held.start.y)<10)return;held.moved=true;clearTimeout(held.timer);b.on=null;b.vx=b.vy=0;}
  const nx=p.x+held.dx,ny=p.y+held.dy;
  if(!b.man){b.a+=(nx-b.x)/b.r;collect(b,nx,ny+b.r*.5);}
  b.x=nx;b.y=ny;held.trail.push(p);if(held.trail.length>6)held.trail.shift();
}
function up(e){
  if(!held||e.pointerId!==held.id)return;
  const p=pos(e),h=held,b=h.b,o=h.trail.find(q=>p.t-q.t<110)||p,dt=Math.max(16,p.t-o.t)/1000;
  release();eatClick=performance.now()+350;
  e.stopPropagation();
  if(!h.moved){if(b.man&&!h.done&&e.type==="pointerup"){b.man.sleep=!b.man.sleep;b.sq=.2;}return;}
  b.vx=(p.x-o.x)/dt;b.vy=(p.y-o.y)/dt;
  if(Math.hypot(b.vx,b.vy)>550)b.thrown=true;
  else{b.vx=b.vy=0;combine(b);}
}
addEventListener("pointerdown",down,true);addEventListener("pointermove",move,true);
addEventListener("pointerup",up,true);addEventListener("pointercancel",up,true);
["blur","pagehide","visibilitychange"].forEach(n=>addEventListener(n,release));
addEventListener("contextmenu",e=>{if(held)e.preventDefault();},true);
/* kar tutulurken sayfa kaymasın, alttaki tuş tetiklenmesin */
["touchstart","touchmove","touchend","touchcancel"].forEach(n=>addEventListener(n,e=>{
  if(held){e.preventDefault();e.stopPropagation();}
  if((n==="touchend"||n==="touchcancel")&&!e.touches.length)setTimeout(release,60);
},{capture:true,passive:false}));
/* sadece gerçek dokunuşun tıklaması yutulur; oyunun kendi tıklamaları ("Evet") geçer */
addEventListener("click",e=>{if(e.isTrusted&&performance.now()<eatClick){e.preventDefault();e.stopImmediatePropagation();eatClick=0;}},true);

/* ---- sallama ---- */
let prev=null,hits=[];
function shake(){
  for(const s of surf)for(let i=0;i<s.h.length;i+=2)if(s.h[i]>1.5&&flakes.length<600)
    flakes.push({x:s.x+i*STEP,y:s.y-s.h[i],r:rnd(1,2.8),vy:rnd(-260,-90),vx:rnd(-120,120),q:rnd(0,6)});
  piles.forEach(h=>h.fill(0));
  for(const f of flakes){f.vy=Math.min(f.vy,rnd(-220,-50));f.vx=rnd(-150,150);}
  for(const b of balls){b.on=null;b.vy=-rnd(250,420);b.vx=rnd(-120,120);}
}
function motion(e){
  const a=e.accelerationIncludingGravity;if(!a||!on)return;
  const t=performance.now();
  if(prev&&Math.abs(a.x-prev.x)+Math.abs(a.y-prev.y)+Math.abs(a.z-prev.z)>22){
    hits=hits.filter(h=>t-h<600);hits.push(t);
    if(hits.length>=3){hits=[];shake();}
  }
  prev={x:a.x,y:a.y,z:a.z};
}
addEventListener("devicemotion",motion);
let asked=false;
function askMotion(){ /* iPhone izni */
  const D=window.DeviceMotionEvent;
  if(!asked&&D&&D.requestPermission){asked=true;D.requestPermission().catch(()=>{asked=false;});}
}
addEventListener("click",()=>{if(on)askMotion();});

["scroll","resize"].forEach(n=>addEventListener(n,()=>{measured=0;},{capture:true,passive:true}));

/* ---- döngü ---- */
function frame(t){
  raf=requestAnimationFrame(frame);
  const dt=Math.min(.033,(t-last)/1000||.016);last=t;
  if(t-measured>100){measured=t;measure();}g.clearRect(0,0,W,H);
  if(flakes.length<Math.min(80,W/8)&&Math.random()<.2)flakes.push({x:rnd(0,W),y:-5,r:rnd(1,2.8),vy:rnd(22,42),vx:0,q:rnd(0,6)});
  g.fillStyle="rgba(255,255,255,.85)";
  for(let i=flakes.length-1;i>=0;i--){
    const f=flakes[i],py=f.y;
    f.vy+=(20+f.r*12-f.vy)*dt*1.6;f.vx*=1-dt;f.q+=dt*2;
    f.x+=(f.vx+Math.sin(f.q)*8)*dt;f.y+=f.vy*dt;
    let gone=f.y>H+5;
    if(f.vy>0)for(const s of surf)if(py<s.y&&f.y>=s.y-4&&f.x>s.x&&f.x<s.x+s.w&&Math.random()<s.p){deposit(s,f.x,f.r*1.5);gone=true;break;}
    if(gone){flakes.splice(i,1);continue;}
    g.beginPath();g.arc(f.x,f.y,f.r,0,7);g.fill();
  }
  for(const s of surf){
    const n=s.h.length;g.beginPath();g.moveTo(s.x,s.y+1);
    for(let i=0;i<n;i++){const v=((s.h[i-1]||0)+2*s.h[i]+(s.h[i+1]||0))/4;g.lineTo(s.x+Math.min(i*STEP,s.w),s.y+1-v);}
    g.lineTo(s.x+s.w,s.y+1);g.fillStyle="#eaf4ff";g.fill();
  }
  for(const b of [...balls]){
    if(!balls.includes(b))continue;
    b.sq*=Math.pow(.004,dt);
    if(held&&held.b===b){}
    else if(b.on){
      const s=surf.find(s=>s.key===b.on);
      if(!s)continue; /* yüzey ekran dışında: gizle */
      b.x=s.x+b.off;b.y=s.y-b.r*.9;
    }else{
      const foot=b.y+b.r*.9;
      b.vy+=900*dt;b.x+=b.vx*dt;b.y+=b.vy*dt;b.a+=b.vx*dt/b.r;
      if(b.thrown){
        const hit=!b.man&&balls.find(o=>o.man&&(Math.hypot(o.x-b.x,o.y-b.y)<o.r+b.r||Math.hypot(o.x-b.x,headY(o)-b.y)<o.man.r+b.r));
        if(hit){smash(hit);smash(b);continue;}if(b.x<b.r||b.x>W-b.r||b.y<b.r||b.y>H-b.r){b.x=Math.max(0,Math.min(W,b.x));b.y=Math.max(0,Math.min(H,b.y));smash(b);continue;}}
      else{
        b.x=Math.max(b.r,Math.min(W-b.r,b.x));
        const s=b.vy>0&&surf.find(s=>b.x>=s.x&&b.x<=s.x+s.w&&foot<=s.y+2&&b.y+b.r*.9>=s.y);
        if(s){b.sq=Math.min(.3,b.vy/1500);b.on=s.key;b.off=b.x-s.x;b.y=s.y-b.r*.9;b.vx=b.vy=0;}
        else if(b.y>H-b.r){b.y=H-b.r;b.vx=b.vy=0;}
      }
    }
    b.man?drawMan(b,t):drawBall(b.x,b.y,b.r,b.s,b.a,b.sq);
  }
  for(let i=bits.length-1;i>=0;i--){const p=bits[i];p.l-=dt;if(p.l<=0){bits.splice(i,1);continue;}
    p.vy+=500*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;g.globalAlpha=Math.min(1,p.l*2);dot(p.x,p.y,p.r,p.c);}
  g.globalAlpha=1;
}

/* ---- üstteki aç/kapa tuşu ---- */
const btn=document.createElement("button");btn.id="kar-btn";btn.type="button";
function paint(){
  const en=window.BOS_LANG==="en";
  btn.textContent="❄ "+(en?(on?"Snow on":"Snow off"):(on?"Kar açık":"Kar kapalı"));
  btn.setAttribute("aria-pressed",on);
  btn.style.cssText="padding:5px 10px;border-radius:14px;font-size:11px;font-weight:bold;cursor:pointer;border:1px solid "+(on?"#7dd3fc;background:#0c4a6e;color:#e0f2fe":"var(--bd2);background:var(--bg2);color:var(--mu)");
}
function run(){
  cancelAnimationFrame(raf);cv.style.display=on?"":"none";
  if(on){last=performance.now();raf=requestAnimationFrame(frame);}
  else{flakes=[];balls=[];bits=[];piles.clear();release();}
}
btn.onclick=()=>{on=!on;try{localStorage.setItem("bos_snow",on?"1":"0");}catch(e){}if(on)askMotion();paint();run();};
(document.querySelector("#main-screen header")||document.body).appendChild(btn);
paint();run();
})();
