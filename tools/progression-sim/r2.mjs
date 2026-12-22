import {W,at,api,EX,vAt} from './r.mjs';import {buildFixtures,buildDeadliftFixtures} from './fx.mjs';
const F=buildFixtures(),D=buildDeadliftFixtures();
const by=new Map();for(const w of [F.w1029,D.dl1029,F.w1111,F.w1121,D.dl1124,...W]){const x=by.get(w.date)||{date:w.date,sets:[]};x.sets.push(...JSON.parse(JSON.stringify(w.sets)));by.set(w.date,x);}
export const A=[...by.values()].sort((a,b)=>a.date.localeCompare(b.date));
const med=a=>{a=[...a].sort((x,y)=>x-y);const m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2;},mean=a=>a.reduce((s,x)=>s+x,0)/a.length,sd=a=>{const m=mean(a);return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1));};
export {med,mean,sd};
const sq=A.flatMap(w=>w.sets.filter(s=>s.exercise===EX.squat).map((s,i)=>({d:w.date,i,w:s.weightKg,v:s.reps.map(r=>r.meanVelocity),rom:s.reps.map(r=>r.rangeOfMotionCm),pa:s.reps.map(r=>r.propulsiveAcceleration),eq:s.reps.every(r=>Math.abs(r.propulsiveVelocity-r.meanVelocity)<.0005)})));
if(process.argv[1].endsWith('r2.mjs')){
console.log('== mittauksen laatu (kyykky)');for(const d of [...new Set(sq.map(s=>s.d))]){const S=sq.filter(s=>s.d===d);const rom=S.flatMap(s=>s.rom);console.log(d,'ROM med',med(rom).toFixed(0),'min',Math.min(...rom).toFixed(0),'max',Math.max(...rom).toFixed(0),'sd',sd(rom).toFixed(1),'| kiiht med',med(S.flatMap(s=>s.pa)).toFixed(2),'| MPV==MV',S.every(s=>s.eq));}
console.log('== sama kuorma eri päivinä: tuore 1. sarja, paras toisto');
const ok=sq.filter(s=>!['2026-10-29','2026-12-03'].includes(s.d));
for(const w of [...new Set(ok.map(s=>s.w))].sort((a,b)=>a-b)){const m=new Map();ok.filter(s=>s.w===w).forEach(s=>{if(!m.has(s.d))m.set(s.d,Math.max(...s.v));});if(m.size>1)console.log(w,[...m].map(([d,v])=>d.slice(5)+' '+v.toFixed(3)).join(' | '));}
console.log('== sarjojen välinen hajonta samassa treenissä (paras toisto / 1. toisto)');const within=[];
for(const L of [[EX.squat],['Sotilaspenkkipunnerrus']])for(const w of A){if(w.date==='2026-12-03')continue;const g={};w.sets.filter(s=>s.exercise===L[0]).forEach(s=>(g[s.weightKg]??=[]).push(s.reps.map(r=>r.meanVelocity)));for(const [k,x] of Object.entries(g))if(x.length>=3){const b=x.map(v=>Math.max(...v)),f=x.map(v=>v[0]);within.push([L[0],sd(b),x.length]);console.log(L[0].slice(0,5),w.date,k,'n',x.length,'sd paras',sd(b).toFixed(3),'sd 1.',sd(f).toFixed(3),b.map(x=>x.toFixed(3)).join(' '));}}
for(const e of [EX.squat,'Sotilaspenkkipunnerrus']){const x=within.filter(z=>z[0]===e);const df=x.reduce((s,z)=>s+z[2]-1,0);console.log(e,'yhdistetty sd',Math.sqrt(x.reduce((s,z)=>s+(z[2]-1)*z[1]**2,0)/df).toFixed(4),'df',df);}
console.log('== nopeuskustannus / toisto (kaikki puhtaat ≥3 toiston sarjat, regressio parhaasta toistosta)');
const cost=(v)=>{const b=v.indexOf(Math.max(...v)),t=v.slice(b);if(t.length<3)return null;const n=t.length,mx=(n-1)/2,my=mean(t);return -t.reduce((s,y,i)=>s+(i-mx)*(y-my),0)/t.reduce((s,_,i)=>s+(i-mx)**2,0);};

for(const e of [EX.squat,'Sotilaspenkkipunnerrus',EX.deadlift]){const rows=A.filter(w=>w.date!=='2026-12-03'&&w.date!=='2026-10-29').flatMap(w=>w.sets.filter(s=>s.exercise===e).map(s=>({w:s.weightKg,n:s.reps.length,c:cost(s.reps.map(r=>r.meanVelocity))}))).filter(x=>x.c!==null);
 const f=(p,l)=>{const x=rows.filter(p);if(x.length)console.log(e.slice(0,8),l,'n',x.length,'mediaani',med(x.map(q=>q.c)).toFixed(4),'väli',Math.min(...x.map(q=>q.c)).toFixed(3),Math.max(...x.map(q=>q.c)).toFixed(3));};
 const lo=e===EX.squat?117:e===EX.deadlift?115:85;f(x=>x.w>=lo,'työ');if(e===EX.squat){f(x=>x.w>=117&&x.w<=125,'117-125');f(x=>x.w>125&&x.w<130,'127.5');f(x=>x.w>=130,'>=130');f(x=>x.n>=5&&x.w>=117,'>=5 toistoa');}}
}
