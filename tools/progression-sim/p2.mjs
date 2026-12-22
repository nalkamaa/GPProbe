import {A} from './r2.mjs';import {at,api,app,EX} from './r.mjs';
const HIST=JSON.parse(JSON.stringify(A)).filter(w=>w.date>='2026-12-01');HIST.find(w=>w.date==='2026-12-03')?.sets.forEach(s=>s.exercise=EX.deadlift);
let sd0=1;const rnd=()=>{sd0=(sd0*1664525+1013904223)>>>0;return sd0/4294967296;};const N=()=>Math.sqrt(-2*Math.log(1-rnd()))*Math.cos(2*Math.PI*rnd());
const LF={squat:{T:160,mvt:.247,k:.0074,p:1.25,rom:66,warm:[[80,5],[100,3]]},deadlift:{T:170,mvt:.155,k:.0072,p:.85,rom:40,warm:[[60,3],[90,3]]}};
export const GAIN=.0035,SDSET=.017,SDREP=.008;
const nmax=p=>.5*(30*(100/p-1)+Math.max(1,37-.36*p));
const addD=(iso,d)=>{const t=new Date(iso+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+d);return t.toISOString().slice(0,10);};
const DAYT={good:.045,normal:0,bad:-.055};
const COUNT={squat:{good:3,bad:2},deadlift:{good:4,bad:2}};
function order(k){const a=[...Array(COUNT[k].good).fill('good'),...Array(COUNT[k].bad).fill('bad')];while(a.length<11)a.push('normal');for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]];}a.splice(9,0,'rest');return a;}
export function run(k,seed,opt={}){sd0=seed*7919+13;for(let i=0;i<5;i++)rnd();const L=LF[k],ex=EX[k],ord=opt.order||order(k);let H=JSON.parse(JSON.stringify(HIST));const out=[];
 for(let wk=1;wk<=12;wk++){const date=addD('2026-12-28',(wk-1)*7+(k==='squat'?0:3));const type=ord[wk-1];if(type==='rest'){out.push({wk,date,type});continue;}
  const Tb=opt.path?opt.path(k,wk):L.T*(1+GAIN*(wk-1-(wk>10?1:0)));const T=Tb*(1+DAYT[type]+N()*.007);const S=[];let wj=0;
  const lift=(w,n,work,cut)=>{const pct=w/T*100;const v0=L.mvt+L.k*L.T/T*(T-w)+N()*SDSET-(work?.004*wj:0);const M=Math.max(1,nmax(Math.min(99.9,pct))-(work?.35*wj:0));const reps=[];
   for(let i=0;i<n;i++){if(i>0&&i>=M-.0001)break;const f=M>1?Math.pow(i/Math.max(.5,M-1),L.p):0;const v=Math.max(.08,v0-(v0-L.mvt)*Math.min(1.1,f)+N()*SDREP);reps.push({meanVelocity:+v.toFixed(3),propulsiveVelocity:+v.toFixed(3),propulsiveAcceleration:.2,power:600,rangeOfMotionCm:+(L.rom+N()*2).toFixed(1),loweringVelocity:.4,pauseMs:0,t:0});
    if(cut&&i<n-1){const a=api.analyzeSet(reps,ex,w,{dateStr:date});if(a.stopAfterRep!==null)break;}}
   if(work)wj++;return {exercise:ex,weightKg:w,targetReps:n,reps,_M:M};};
  const plan=()=>{at([...H,{date,sets:S}],date);if(ovr)api.setPlanOverride(ex,date,{forceNormal:true});else api.setPlanOverride(ex,date,null);return api.computeDailyPlan(ex,date);};let ovr=false;
  L.warm.forEach(([w,r])=>S.push(lift(w,r)));let p=plan();const refs=[];let g=0;while(p.stage!=='plan'&&g++<4){const w=p.refLoad+(g>1?(g-1)*2.5:0);S.push(lift(w,3));refs.push({w,v:Math.max(...S.at(-1).reps.map(r=>r.meanVelocity))});p=plan();}
  if(p.stage!=='plan'){out.push({wk,date,type,fail:true});H.push({date,sets:S});continue;}
  const first=p;const acts=[];const ev=[];let guard=0;
  let target=first.sets;while(p.remainingSets>0&&acts.length<target&&guard++<8){let w=p.load,r=p.reps;
   if(p.badDayConfirmNormal&&!ovr){ovr=true;ev.push('vahvistus→normaali');p=plan();target=p.sets;w=p.load;r=p.reps;if(p.remainingSets<=0)break;}
   if(p.adjust&&p.adjust.load){const B=opt.B&&p.adjust.repDropOption;w=B?B.load:p.adjust.load;r=B?B.reps:(p.adjust.reps||r);ev.push({t:p.adjust.type,w,r,txt:p.adjust.text.replace(/<[^>]+>/g,' ').slice(0,200)});}
   const s=lift(w,r,true,true);S.push(s);const a=api.analyzeSet(s.reps,ex,w,{dateStr:date});acts.push({w,r:s.reps.length,t:r,v:a.vBest,vl:a.vlFinal,rir:a.rirEnd,trueRir:+(s._M-s.reps.length).toFixed(1),q:a.score,wu:a.isWarmup,pct:a.pct1RM});p=plan();}const left=p.remainingSets;
  H=[...H,{date,sets:S.map(({_M,...s})=>s)}];
  out.push({wk,date,type,Tb,T,refs,day:first.dayState,rd:first.readiness,src:first.readinessSrc,n:first.readinessDetail?.nPrev,e1:first.e1RM,base:first.baseline,plan:[first.sets,first.reps,first.load],mode:first.progression?.mode,fg:first.fatigueGuard?.reasons,notes:first.notes,alts:first.alts?.map(a=>`${a.sets}x${a.reps}@${a.load}`),ovr,ev,acts,left,zone:first.zone?.band,cut:first.cutoff,rv:first.repsVL,rr:first.repsRIR});}
 return {k,seed,ord,out};}
export const sum=(a)=>{const m=[];a.forEach(x=>{const l=m.at(-1);if(l&&l.w===x.w&&l.r===x.r)l.n++;else m.push({w:x.w,r:x.r,n:1});});return m.map(x=>`${x.n}x${x.r}@${x.w}`).join(' + ');};
export const ton=a=>a.reduce((s,x)=>s+x.w*x.r,0);
export {LF,nmax,COUNT,order,N as gauss,DAYT};export const seedIt=(s)=>{sd0=s*7919+13;for(let i=0;i<5;i++)rnd();};
if(process.argv[1].endsWith('p2.mjs')){for(const k of ['squat','deadlift']){const R=run(k,+process.argv[2]||1);console.log('\n#',k);for(const o of R.out){if(o.type==='rest'){console.log(o.wk,'LEPO');continue;}if(o.fail){console.log(o.wk,'FAIL');continue;}
 console.log(o.wk,o.date.slice(5),o.type,'->',o.day,o.rd?.toFixed(1),o.src,'n',o.n,'| T',o.T.toFixed(0),'e1',o.e1.toFixed(0),'b',o.base.toFixed(0),'| ref',o.refs.map(r=>r.w+'@'+r.v.toFixed(3)).join(','),'| plan',o.plan.join('/'),o.mode,o.zone,'VL',o.rv,'RIR',o.rr,'| teki',sum(o.acts),'| trueRIR',o.acts.map(a=>a.trueRir).join(' '),'app',o.acts.map(a=>a.rir).join(' '),'| VLs',o.acts.map(a=>a.vl.toFixed(0)).join(' '),o.ev.map(e=>e.t?e.t+' '+e.w+'x'+e.r:e).join(';'),o.left?'JÄLJ '+o.left:'',o.acts.some(a=>a.wu)?'LÄMMITTELYKSI:'+o.acts.filter(a=>a.wu).map(a=>a.w+'('+a.pct.toFixed(0)+'%)').join(','):'',o.fg?'KEV':'' );}}}
