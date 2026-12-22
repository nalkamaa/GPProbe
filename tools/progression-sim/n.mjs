import {LF,nmax,order,gauss as N,DAYT,seedIt,run as runOld,sum,ton} from './p2.mjs';
export {runOld,sum,ton,order,seedIt};
const GOAL={squat:[160,30],deadlift:[170,45]};
const t=wk=>wk-1-(wk>10?1:0);
export const PATH={
 tavoite:(k,wk)=>GOAL[k][0]+GOAL[k][1]*(1-Math.exp(-t(wk)/9.1)),
 varovainen:(k,wk)=>GOAL[k][0]+GOAL[k][1]*(1-Math.exp(-t(wk)/22.8)),
 hidas:(k,wk)=>GOAL[k][0]*(1+.0035*t(wk))};
const R25=x=>Math.round(x/2.5)*2.5;
export const CFG={squat:{sets:4,lo:5,hi:6,step:2.5,good:5,add:2,L0:120,appr:[100],back:8,min:.75,max:.825},deadlift:{sets:3,lo:4,hi:5,step:5,good:7.5,add:1,L0:130,appr:[110],back:6,min:.75,max:.825}};
export function runNew(k,seed,opt={}){seedIt(seed);const L=LF[k],C=CFG[k],ord=opt.order||order(k),path=opt.path||PATH.tavoite;const out=[];
 let load=C.L0,R=C.sets*C.lo,lvl=L.T,tr=1.5,nObs=2,lastRir=null,lastSets=null,afterRest=false,badRow=0;
 for(let wk=1;wk<=12;wk++){const type=ord[wk-1];if(type==='rest'){out.push({wk,type});afterRest=true;continue;}
  const Tb=path(k,wk),T=Tb*(1+DAYT[type]+N()*.007);let wj=0;
  const lift=(w,n,work=true)=>{const pct=w/T*100,kk=L.k*L.T/T,v0=L.mvt+kk*(T-w)+N()*.017-(work?.004*wj:0),M=Math.max(1,nmax(Math.min(99.9,pct))-(work?.35*wj:0));const r=Math.min(n,Math.max(1,Math.floor(M+1e-6)));if(work)wj++;const tr=M-r;return {w,r,v:v0,trueRir:+tr.toFixed(1),rir:Math.max(0,Math.round(tr+N()*.8)),pct:w/T*100};};
  // lähestyminen + ankkuri: kahden painon keskiarvo → päivän voima
  const anc=R25((lvl||L.T)*.75);const est=[...C.appr,anc].map(w=>{const s=lift(w,3,false);const kk=L.k*L.T/(lvl||L.T);return w+(s.v-L.mvt)/kk;});const e=est.reduce((a,b)=>a+b)/est.length;
  let rd=null,day='normal';const pred=lvl===null?null:lvl+tr;if(pred!==null)rd=(e-pred)/pred*100;
  if(nObs>=3){if(rd>=3)day='good';else if(rd<=-4)day='bad';}
  // trendi: hyvä/huono päivä päivittää vain vähän
  if(lvl===null)lvl=e;else{const a=day==='normal'?.5:.15;const nl=pred+a*(e-pred);tr=(1-.3)*tr+.3*(nl-lvl);tr=Math.max(-.5,Math.min(4,tr));lvl=nl;}nObs++;
  let why,sets=C.sets,today,reps,act;const minL=R25(lvl*C.min),maxL=R25(e*C.max);
  if(lastRir===null){why='start';act='Aloitus';}
  else if(afterRest){why='return';act='Paluu';}
  else if(day==='bad'){why='bad';act='Kevennys';}
  else if(lastRir<=1){why='hold';act='Toisto sama';}
  else if(day==='good'){load+=C.good;why='good';act='Kuorma';R=Math.max(C.sets*C.lo,R-(R>=C.sets*C.hi?C.sets*(C.hi-C.lo):0));}
  else if(R>=C.sets*C.hi){load+=C.step;R=C.sets*C.lo;why='full';act='Kuorma';}
  else if(lastRir>=4){load+=lastRir>=5?Math.max(5,C.step):C.step;why=lastRir>=5?'vlight':'light';act='Kuorma';}
  else {R=Math.min(C.sets*C.hi,R+C.add);why='reps';act='Toistot';}
  if(!['bad','return','start'].includes(why)&&load<minL){load=minL;why+='+min';}
  let w=load,RR=R;if(day==='bad'){w=R25(load*.93);sets=C.sets-1;RR=Math.round(R/C.sets*sets);}if(afterRest){sets=C.sets-1;RR=Math.round(R/C.sets*sets);}
  if(w>maxL&&why!=='start'){w=maxL;why+='+cap';if(day!=='bad')load=w;}
  const base=Math.floor(RR/sets),extra=RR-base*sets;const plan=Array.from({length:sets},(_,i)=>base+(i<extra?1:0));
  const acts=[];let top=null;if(wk>=3&&day!=='bad'&&!afterRest){top=lift(R25(e*(day==='good'?.9:.875)),1);wj=0;}
  let cw=w,adj=false;for(const r of plan){const s=lift(cw,r);acts.push(s);if(s.rir<=1&&acts.length<sets){cw=R25(cw*.95);adj=true;}}
  const back=lift(R25(e*.65),C.back);
  if(day!=='bad'){lastRir=Math.min(...acts.map(a=>a.rir));}
  const total=ton(acts)+(top?top.w*top.r:0)+(back?back.w*back.r:0);
  out.push({wk,type,day,rd,Tb,T,e,lvl,why,act,plan:[sets,plan,w],acts,top,back,main:ton(acts),total,adj,minRir:Math.min(...acts.map(a=>a.trueRir)),pct:w/Tb*100});afterRest=false;}
 return {k,seed,ord,out};}
if(process.argv[1].endsWith('n.mjs')){for(const k of ['squat','deadlift']){const r=runNew(k,+process.argv[2]||1);console.log('\n#',k);for(const o of r.out)console.log(o.type==='rest'?o.wk+' LEPO':`${o.wk} ${o.type}->${o.day} ${o.rd?.toFixed(1)} T${o.Tb.toFixed(0)}/${o.T.toFixed(0)} e${o.e.toFixed(0)} l${o.lvl.toFixed(0)} ${o.why} | ${o.plan[1].join(',')}@${o.plan[2]} (${o.pct.toFixed(0)}%) teki ${sum(o.acts)} rir ${o.acts.map(a=>a.trueRir).join(' ')} | top ${o.top?o.top.w:'-'} back ${o.back?o.back.r+'@'+o.back.w:'-'} | main ${o.main} tot ${o.total}`);}}
