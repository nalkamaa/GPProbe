import { loadApp } from './h.mjs';
const EX={squat:'Jalkakyykky',bench:'Penkkipunnerrus',deadlift:'Maastaveto'};
let seed=1; const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
const N=()=>Math.sqrt(-2*Math.log(1-rnd()))*Math.cos(2*Math.PI*rnd());
const app=loadApp(); const {api}=app;
const quiet=()=>{}; console.debug=quiet; console.warn=quiet;
const rm=(w,r)=>(w*(1+r/30)+w*36/(37-r))/2;
const T0={squat:rm(140,5),bench:rm(105,5),deadlift:170};
const day=(i)=>{const d=new Date(Date.UTC(2026,0,5)+i*864e5);return d.toISOString().slice(0,10);};
const vAt=(k,p)=>{const t=api.LIFT_ANALYSIS[k].lv;let i=0;while(i<t.length-2&&p>t[i+1][0])i++;const[a,b]=[t[i],t[i+1]];return a[1]+(p-a[0])*(b[1]-a[1])/(b[0]-a[0]);};
const rep=(v)=>({meanVelocity:v,propulsiveVelocity:v*1.05,propulsiveAcceleration:1.5,power:500,rangeOfMotionCm:60,loweringVelocity:.4,pauseMs:50,t:0});
// yksi sarja: päivän todellinen 1RM T, sarjahäiriö sdSet; nopeus laskee kohti MVT:tä
function mkSet(k,T,w,reps,dNoise,sdSet,fat=0){const p=w/T*100;const v0=vAt(k,p)+dNoise+N()*sdSet-fat;const mvt=api.LIFT_ANALYSIS[k].mvt;
 const maxR=Math.max(1,30*(100/p-1));const c=(v0-mvt)/maxR;const out=[];for(let i=0;i<reps;i++)out.push(rep(Math.max(.1,v0-c*i+(i?N()*.006:0))));
 return {exercise:EX[k],weightKg:w,targetReps:reps,reps:out};}
export {api,app,EX,N,T0,day,vAt,rep,mkSet,seedSet};
function seedSet(s){seed=s;}
