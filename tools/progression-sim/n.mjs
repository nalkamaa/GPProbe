import {V3_RULES,v3TrendStep,decideNextV3,v3SessionPrescription} from './rules.mjs';
import {LF,nmax,order,gauss as N,DAYT,seedIt,run as runOld,sum,ton} from './p2.mjs';
export {runOld,sum,ton,order,seedIt};
const GOAL={squat:[160,30],deadlift:[170,45]};
const t=wk=>wk-1-(wk>10?1:0);
export const PATH={
 tavoite:(k,wk)=>GOAL[k][0]+GOAL[k][1]*(1-Math.exp(-t(wk)/9.1)),
 varovainen:(k,wk)=>GOAL[k][0]+GOAL[k][1]*(1-Math.exp(-t(wk)/22.8)),
 hidas:(k,wk)=>GOAL[k][0]*(1+.0035*t(wk))};
const R25=x=>Math.round(x/2.5)*2.5;
export const CFG={squat:{...V3_RULES.squat,L0:120,appr:[100]},deadlift:{...V3_RULES.deadlift,L0:130,appr:[110]}};
export function runNew(k,seed,opt={}){seedIt(seed);const L=LF[k],C=CFG[k],ord=opt.order||order(k),path=opt.path||PATH.tavoite;const out=[];
 let load=C.L0,R=C.sets*C.lo,lvl=L.T,tr=1.5,nObs=2,lastRir=null,lastSets=null,afterRest=false,badRow=0;
 for(let wk=1;wk<=12;wk++){const type=ord[wk-1];if(type==='rest'){out.push({wk,type});afterRest=true;continue;}
  const Tb=path(k,wk),T=Tb*(1+DAYT[type]+N()*.007);let wj=0;
  const lift=(w,n,work=true)=>{const pct=w/T*100,kk=L.k*L.T/T,v0=L.mvt+kk*(T-w)+N()*.017-(work?.004*wj:0),M=Math.max(1,nmax(Math.min(99.9,pct))-(work?.35*wj:0));const r=Math.min(n,Math.max(1,Math.floor(M+1e-6)));if(work)wj++;const tr=M-r;return {w,r,v:v0,trueRir:+tr.toFixed(1),rir:Math.max(0,Math.round(tr+N()*.8)),pct:w/T*100};};
  // lähestyminen + ankkuri: kahden painon keskiarvo → päivän voima
  const anc=R25((lvl||L.T)*.75);const est=[...C.appr,anc].map(w=>{const s=lift(w,3,false);const kk=L.k*L.T/(lvl||L.T);return w+(s.v-L.mvt)/kk;});const e=est.reduce((a,b)=>a+b)/est.length;
  const ts=v3TrendStep({lvl,tr,nObs},e);const {rd,day}=ts;({lvl,tr,nObs}=ts.st);
  const dec=decideNextV3({day,afterRest,lastRir,load,reps:R,cfg:C,minLoad:R25(lvl*C.min)});load=dec.load;R=dec.reps;
  const rx=v3SessionPrescription({dec,day,afterRest,cfg:C,maxLoad:R25(e*C.max)});const {load:w,sets,repList:plan}=rx;if(rx.capped&&day!=='bad')load=w;
  const why=dec.why+(dec.floored?'+min':'')+(rx.capped?'+cap':'');
  const acts=[];let top=null;if(wk>=3&&day!=='bad'&&!afterRest){top=lift(R25(e*(day==='good'?.9:.875)),1);wj=0;}
  let cw=w,adj=false;for(const r of plan){const s=lift(cw,r);acts.push(s);if(s.rir<=1&&acts.length<sets){cw=R25(cw*.95);adj=true;}}
  const back=lift(R25(e*.65),C.back);
  if(day!=='bad'){lastRir=Math.min(...acts.map(a=>a.rir));}
  const total=ton(acts)+(top?top.w*top.r:0)+(back?back.w*back.r:0);
  out.push({wk,type,day,rd,Tb,T,e,lvl,why,plan:[sets,plan,w],acts,top,back,main:ton(acts),total,adj,minRir:Math.min(...acts.map(a=>a.trueRir)),pct:w/Tb*100});afterRest=false;}
 return {k,seed,ord,out};}
if(process.argv[1].endsWith('n.mjs')){for(const k of ['squat','deadlift']){const r=runNew(k,+process.argv[2]||1);console.log('\n#',k);for(const o of r.out)console.log(o.type==='rest'?o.wk+' LEPO':`${o.wk} ${o.type}->${o.day} ${o.rd?.toFixed(1)} T${o.Tb.toFixed(0)}/${o.T.toFixed(0)} e${o.e.toFixed(0)} l${o.lvl.toFixed(0)} ${o.why} | ${o.plan[1].join(',')}@${o.plan[2]} (${o.pct.toFixed(0)}%) teki ${sum(o.acts)} rir ${o.acts.map(a=>a.trueRir).join(' ')} | top ${o.top?o.top.w:'-'} back ${o.back?o.back.r+'@'+o.back.w:'-'} | main ${o.main} tot ${o.total}`);}}
