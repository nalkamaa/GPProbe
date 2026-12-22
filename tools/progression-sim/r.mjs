import fs from 'node:fs';import {api,app,EX,vAt} from './sim.mjs';
const dir=process.env.GPATH_CSV_DIR||'/mnt/user-data/uploads/';const files=(fs.existsSync(dir)?fs.readdirSync(dir):[]).filter(f=>/gpath_2026.*csv$/.test(f)).sort((a,b)=>a.slice(-14).localeCompare(b.slice(-14)));
api.workouts=[];for(const f of files){const r=api.importWorkoutsFromCSV(fs.readFileSync(dir.replace(/\/?$/,'/')+f,'utf8'));}
export const W=JSON.parse(JSON.stringify(api.workouts)).sort((a,b)=>a.date.localeCompare(b.date));
export const at=(ws,d)=>{api.workouts=JSON.parse(JSON.stringify(ws));app.els.get('workoutDate').value=d;api.vbtSettings.goal='baseStrength';api.vbtSettings.cycle=null;api.invalidateVbtCaches();};
export {api,app,EX,vAt};
