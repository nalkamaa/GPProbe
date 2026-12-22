// Suljettu testi: simuloitu nostaja noudattaa SOVELLUKSEN omaa v3-suunnitelmaa sarja kerrallaan.
// node app-v3.mjs [siemen] | node app-v3.mjs mc [n]
import {A} from './r2.mjs';import {at,api,EX} from './r.mjs';
import {LF,nmax,order,gauss as N,DAYT,seedIt} from './p2.mjs';import {PATH} from './n.mjs';
const HIST=JSON.parse(JSON.stringify(A)).filter(w=>w.date>='2026-11-01');HIST.find(w=>w.date==='2026-12-03')?.sets.forEach(s=>s.exercise=EX.deadlift);
const addD=(iso,d)=>{const t=new Date(iso+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+d);return t.toISOString().slice(0,10);};
export function runApp(k,seed,opt={}){seedIt(seed);const L=LF[k],ex=EX[k],ord=opt.order||order(k),path=opt.path||PATH.tavoite;let H=JSON.parse(JSON.stringify(HIST));const out=[];
 for(let wk=1;wk<=12;wk++){const date=addD('2026-12-28',(wk-1)*7+(k==='squat'?0:3)),type=ord[wk-1];if(type==='rest'){out.push({wk,type});continue;}
  const Tb=path(k,wk),T=Tb*(1+DAYT[type]+N()*.007),S=[];let wj=0;
  const lift=(w,n,work)=>{const v0=L.mvt+L.k*L.T/T*(T-w)+N()*.017-(work?.004*wj:0),M=Math.max(1,nmax(Math.min(99.9,w/T*100))-(work?.35*wj:0)),reps=[];
   for(let i=0;i<n;i++){if(i>0&&i>=M-.0001)break;const f=M>1?Math.pow(i/Math.max(.5,M-1),L.p):0,v=Math.max(.08,v0-(v0-L.mvt)*Math.min(1.1,f)+N()*.008);reps.push({meanVelocity:+v.toFixed(3),propulsiveVelocity:+v.toFixed(3),propulsiveAcceleration:.2,power:600,rangeOfMotionCm:+(L.rom+N()*2).toFixed(1),loweringVelocity:.4,pauseMs:0,t:0});}
   if(work)wj++;const s={exercise:ex,weightKg:w,targetReps:n,reps};S.push(s);const a=api.analyzeSet(reps,ex,w,{dateStr:date});return {w,r:reps.length,trueRir:M-reps.length,rir:a.rirEnd,vl:a.vlFinal,stop:a.stopAfterRep};};
  const plan=()=>{at([...H,{date,sets:S}],date);api.vbtSettings.progressionModel='v3';api.invalidateVbtCaches();return api.computeDailyPlan(ex,date);};
  L.warm.forEach(([w,r])=>lift(w,r));let p=plan(),g=0;while(p.stage!=='plan'&&g++<4){lift(p.refLoad+(g-1)*2.5,3);p=plan();}
  if(p.model!=='v3'){out.push({wk,type,fail:p.stage});H.push({date,sets:S});continue;}
  const first=p,done={top:[],main:[],back:[]};let guard=0,adj=0;
  while(p.v3.nextStep&&guard++<9){const n=p.v3.nextStep;if(p.adjust&&n.role==='main')adj++;done[n.role].push(lift(n.load,n.reps,n.role==='main'));const q=plan();
   if(q.v3.mainLoad!==first.v3.mainLoad||q.v3.repList.join()!==first.v3.repList.join()||q.dayState!==first.dayState)out.unstable=(out.unstable||0)+1;p=q;}
  H=[...H,{date,sets:S}];
  out.push({wk,date,type,Tb,T,e:first.e1RM,day:first.dayState,rd:first.readiness,why:first.v3.why,plan:[first.v3.mainSets,first.v3.repList,first.v3.mainLoad],last:first.v3.last,done,adj,guard,total:p.v3.doneTon,planned:p.v3.plannedTon});}
 return {k,seed,out};}
const med=x=>{x=[...x].sort((a,b)=>a-b);const m=x.length>>1;return x.length%2?x[m]:(x[m-1]+x[m])/2;},mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
if(process.argv[1].endsWith('app-v3.mjs')){const mc=process.argv[2]==='mc';for(const k of process.argv[4]?[process.argv[4]]:['squat','deadlift']){
 if(!mc){console.log('\n# '+k);for(const o of runApp(k,+process.argv[2]||1).out)console.log(o.type==='rest'?`${o.wk} LEPO`:o.fail?`${o.wk} FAIL ${o.fail}`:`${o.wk} ${o.type}->${o.day} ${o.rd?.toFixed(1)} T${o.T.toFixed(0)} e${o.e.toFixed(0)} ${o.why} ${o.plan[1].join(',')}@${o.plan[2]} (viite ${o.last?.repsTxt}@${o.last?.load} rir${o.last?.rir}) | teki ${o.done.main.map(a=>a.r+'@'+a.w).join(' ')} rir ${o.done.main.map(a=>a.trueRir.toFixed(1)+'/'+a.rir).join(' ')} VL ${o.done.main.map(a=>a.vl?.toFixed(0)).join(' ')} | ykk ${o.done.top.map(a=>a.w)} kev ${o.done.back.map(a=>a.r+'@'+a.w)} | ${o.total}`);continue;}
 for(const pn of Object.keys(PATH)){const R=[];let un=0,fail=0;for(let s=0;s<(+process.argv[3]||60);s++){const r=runApp(k,s,{path:PATH[pn]});un+=r.out.unstable||0;fail+=r.out.filter(o=>o.fail).length;R.push(r.out.filter(o=>o.done));}
  const f=(w,g)=>med(R.map(o=>mean(o.filter(z=>w.includes(z.wk)).map(g)))),all=R.flat(),m=all.flatMap(o=>o.done.main),hit=t=>{const y=all.filter(o=>o.type===t&&o.wk>1);return (100*y.filter(o=>o.day===t).length/y.length).toFixed(0)};
  console.log(k,pn.padEnd(10),`kuorma ${f([1,2,3],z=>z.plan[2]).toFixed(1)}->${f([9,11,12],z=>z.plan[2]).toFixed(1)} | %1RM ->${f([9,11,12],z=>z.plan[2]/z.Tb*100).toFixed(0)} | kok ${f([1,2,3],z=>z.total).toFixed(0)}->${f([9,11,12],z=>z.total).toFixed(0)} | tosi RIR med ${med(m.map(a=>a.trueRir)).toFixed(1)}, <1: ${(100*m.filter(a=>a.trueRir<1).length/m.length).toFixed(1)}% | sovelluksen RIR med ${med(m.map(a=>a.rir??9))} | VL-hälytys kesken ${(100*m.filter(a=>a.stop!==null&&a.stop<a.r).length/m.length).toFixed(0)}% | hyvä/norm/huono osuma ${hit('good')}/${hit('normal')}/${hit('bad')} | hold ${(100*all.filter(o=>o.why==='hold').length/all.length).toFixed(0)}% pudotus ${(100*all.filter(o=>o.adj).length/all.length).toFixed(0)}% | epävakaa ${un} fail ${fail}`);}}}
