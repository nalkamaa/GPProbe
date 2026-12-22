// Lukee v3-säännöt suoraan sovelluksesta (index.html, <v3-rules>-lohko),
// jotta simulaatio ja sovellus käyttävät samaa koodia.
import fs from 'node:fs';
const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const m = html.match(/\/\/ <v3-rules>([\s\S]*?)\/\/ <\/v3-rules>/);
if (!m) throw new Error('v3-rules-lohkoa ei löydy index.html:stä');
export const { V3_RULES, v3TrendStep, decideNextV3, v3SessionPrescription, v3DeloadPrescription } =
  new Function(`${m[1]}; return { V3_RULES, v3TrendStep, decideNextV3, v3SessionPrescription, v3DeloadPrescription };`)();
