// Päätössäännöt seuraavalle työsarjalle (perusvoima, uusi malli).
// Puhdas funktio: ei sivuvaikutuksia. Sama logiikka simulaatiossa (n.mjs) ja
// myöhemmin sovelluksessa.
//
// state: { day: 'good'|'normal'|'bad', afterRest: bool, lastRir: number|null,
//          load: kg, reps: R (toistoja yhteensä), cfg: { sets, lo, hi, step, good, add }, minLoad: kg }
// palauttaa: { load, reps, why, act }
export function decideNext({ day, afterRest, lastRir, load, reps, cfg, minLoad }) {
  const C = cfg;
  let R = reps, why, act;
  if (lastRir === null) { why = 'start'; act = 'Aloitus'; }
  else if (afterRest) { why = 'return'; act = 'Paluu'; }
  else if (day === 'bad') { why = 'bad'; act = 'Kevennys'; }
  else if (lastRir <= 1) { why = 'hold'; act = 'Toisto sama'; }
  else if (day === 'good') {
    load += C.good; why = 'good'; act = 'Kuorma';
    R = Math.max(C.sets * C.lo, R - (R >= C.sets * C.hi ? C.sets * (C.hi - C.lo) : 0));
  }
  else if (R >= C.sets * C.hi) { load += C.step; R = C.sets * C.lo; why = 'full'; act = 'Kuorma'; }
  else if (lastRir >= 4) { load += lastRir >= 5 ? Math.max(5, C.step) : C.step; why = lastRir >= 5 ? 'vlight' : 'light'; act = 'Kuorma'; }
  else { R = Math.min(C.sets * C.hi, R + C.add); why = 'reps'; act = 'Toistot'; }
  if (!['bad', 'return', 'start'].includes(why) && load < minLoad) { load = minLoad; why += '+min'; }
  return { load, reps: R, why, act };
}
