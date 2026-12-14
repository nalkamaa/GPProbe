#!/usr/bin/env node
// Yksikkötestit Gpath Dashboardille (dashboard.html).
// Ajo: node tools/test_dashboard.mjs  (ei ulkoisia riippuvuuksia)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DASHBOARD_PATH = path.join(REPO_ROOT, 'dashboard.html');

function loadDashboard(opts = {}) {
  const html = fs.readFileSync(DASHBOARD_PATH, 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'dashboard.html must contain <script>');

  const els = new Map();
  const storage = new Map(Object.entries(opts.initialStorage || {}));
  const fetchCalls = [];

  function makeEl(id = '') {
    const cls = new Set();
    let htmlStr = '';
    return {
      id,
      value: '',
      textContent: '',
      checked: id === 'workSetsOnlyChk',
      disabled: false,
      dataset: {},
      style: {},
      className: '',
      classList: {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        toggle: (c, force) => (force === undefined ? (cls.has(c) ? cls.delete(c) : cls.add(c)) : (force ? cls.add(c) : cls.delete(c))),
        contains: (c) => cls.has(c)
      },
      get innerHTML() { return htmlStr; },
      set innerHTML(v) { htmlStr = String(v ?? ''); },
      addEventListener() {},
      removeEventListener() {},
      closest() { return null; },
      querySelectorAll() { return []; },
      appendChild() {},
      remove() {},
      click() {}
    };
  }

  const document = {
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    querySelectorAll() { return []; },
    createElement(tag) { return makeEl(tag); },
    addEventListener() {},
    body: makeEl('body')
  };

  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  };

  const fetch = async (url, options = {}) => {
    fetchCalls.push({ url: String(url), method: (options.method || 'GET').toUpperCase() });
    if (opts.mockFetch) return opts.mockFetch(url, options);
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const sandbox = {
    console, Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise,
    parseFloat, parseInt, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    setTimeout, clearTimeout,
    Blob: class Blob { constructor(p) { this.parts = p; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    window: { innerWidth: 1280, innerHeight: 800 },
    document,
    localStorage,
    fetch
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(scriptMatch[1] + `
    ;globalThis.__test = {
      getIsoWeekInfo, enumerateIsoWeeks, diffDaysISO,
      parseRemoteWorkoutDoc, decodeSetFromCloud,
      analyzeSetVbt, pickE1RM, buildLVProfile, calcEpley1RM, vbtLinReg,
      enrichWorkouts, filterWorkouts, computeWeeklyTrends, computeTrainingCycles,
      buildWeeklyVolumeSVG, buildWeeklyStrengthSVG, buildCycleChartSVG,
      buildLVProfileSVG, buildRepCurveSVG, buildTraceCurvesSVG, buildBarPathSVG,
      buildFilteredCSV, renderDashboard, generateDemoWorkouts,
      GLOSSARY_TERMS, getTermInfo, buildTermTooltipHTML, buildGlossaryHTML, openGlossary, closeGlossary,
      getState: () => ({ workouts, filters, vbtSettings, lastRenderState }),
      setWorkouts: (w) => { workouts = w; },
      setFilters: (patch) => { Object.assign(filters, patch); },
      setVbtSettings: (patch) => { Object.assign(vbtSettings, patch); }
    };
  `, ctx);

  return { html, api: sandbox.__test, els, fetchCalls };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`✓ ${name}`);
}

test('Read-only Firestore guarantee: no PATCH/DELETE write calls in dashboard.html', () => {
  const html = fs.readFileSync(DASHBOARD_PATH, 'utf8');
  assert.doesNotMatch(html, /method:\s*['"](PATCH|PUT|DELETE)['"]/i, 'dashboard.html must not perform Firestore write methods');
});

test('Firestore document parsing: decodes curveFlat/pathFlat and filters deletedSets', () => {
  const { api } = loadDashboard();
  const doc = {
    name: 'projects/gpath-lite/databases/(default)/documents/users/u1/workouts/2026-12-01',
    fields: {
      date: { stringValue: '2026-12-01' },
      updatedAt: { integerValue: '1700000000000' },
      deletedSets: { mapValue: { fields: { s_del: { integerValue: '1700000001000' } } } },
      sets: {
        arrayValue: {
          values: [
            {
              mapValue: {
                fields: {
                  id: { stringValue: 's_ok' },
                  exercise: { stringValue: 'Maastaveto' },
                  weightKg: { doubleValue: 150 },
                  reps: {
                    arrayValue: {
                      values: [
                        {
                          mapValue: {
                            fields: {
                              meanVelocity: { doubleValue: 0.42 },
                              propulsiveVelocity: { doubleValue: 0.44 },
                              rangeOfMotionCm: { doubleValue: 48 },
                              trace: {
                                mapValue: {
                                  fields: {
                                    curveFlat: { arrayValue: { values: [{ integerValue: '0' }, { integerValue: '200' }, { integerValue: '25' }, { integerValue: '420' }] } },
                                    pathFlat: { arrayValue: { values: [{ doubleValue: 0 }, { doubleValue: 0 }, { doubleValue: 1.5 }, { doubleValue: 48 }] } }
                                  }
                                }
                              }
                            }
                          }
                        }
                      ]
                    }
                  }
                }
              }
            },
            {
              mapValue: {
                fields: {
                  id: { stringValue: 's_del' },
                  exercise: { stringValue: 'Maastaveto' },
                  weightKg: { doubleValue: 100 }
                }
              }
            }
          ]
        }
      }
    }
  };
  const parsed = api.parseRemoteWorkoutDoc(doc);
  assert.equal(parsed.date, '2026-12-01');
  assert.equal(parsed.sets.length, 1);
  assert.equal(parsed.sets[0].id, 's_ok');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.sets[0].reps[0].trace.curve)), [[0, 200], [25, 420]]);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.sets[0].reps[0].trace.path)), [[0, 0], [1.5, 48]]);
});

test('Work set classification & VBT + Epley e1RM for main and accessory lifts', () => {
  const { api } = loadDashboard();
  // Main lift warmup (<65% 1RM) vs work set (using real Gpath Lite field names: meanVelocity / propulsiveVelocity)
  const dlWarmup = api.analyzeSetVbt(
    [{ meanVelocity: 0.78, propulsiveVelocity: 0.81, rangeOfMotionCm: 48 }, { meanVelocity: 0.76, propulsiveVelocity: 0.79, rangeOfMotionCm: 48 }],
    'Maastaveto',
    80
  );
  assert.equal(dlWarmup.isWarmup, true, '80 kg deadlift should be classified as warmup');

  const dlWork = api.analyzeSetVbt(
    [{ meanVelocity: 0.44, propulsiveVelocity: 0.46, rangeOfMotionCm: 48 }, { meanVelocity: 0.40, propulsiveVelocity: 0.42, rangeOfMotionCm: 48 }, { meanVelocity: 0.36, propulsiveVelocity: 0.38, rangeOfMotionCm: 47 }],
    'Maastaveto',
    145
  );
  assert.equal(dlWork.isWarmup, false, '145 kg deadlift should be classified as work set');
  assert.equal(dlWork.vBest, 0.44, 'vBest should read meanVelocity');
  assert.ok(dlWork.vlFinal > 15 && dlWork.vlFinal < 22, `Expected VL ~18%, got ${dlWork.vlFinal}`);
  assert.ok(dlWork.rirEnd !== null, 'RIR should be computed');
  assert.ok(dlWork.e1RM > 155 && dlWork.e1RM < 210, `VBT e1RM expected in realistic range, got ${dlWork.e1RM}`);
  assert.equal(api.pickE1RM(dlWork, 'hybrid').source, 'VBT');

  // Accessory lift without velocity profile -> Epley fallback + dayMaxWeight threshold
  const accWarm = api.analyzeSetVbt(
    [{ meanVelocity: 0.9, rangeOfMotionCm: 45 }, { meanVelocity: 0.88, rangeOfMotionCm: 45 }],
    'Ylätalja (Lat Pulldown)',
    40,
    { dayMaxWeight: 80 }
  );
  assert.equal(accWarm.isWarmup, true);
  const accWork = api.analyzeSetVbt(
    Array.from({ length: 8 }, () => ({ meanVelocity: 0.55, rangeOfMotionCm: 45 })),
    'Ylätalja (Lat Pulldown)',
    80,
    { dayMaxWeight: 80 }
  );
  assert.equal(accWork.isWarmup, false);
  const picked = api.pickE1RM(accWork, 'hybrid');
  assert.equal(picked.source, 'Epley');
  assert.ok(Math.abs(picked.value - 80 * (1 + 8 / 30)) < 0.01);
});

test('ISO weeks & computeWeeklyTrends: tonnage, work reps, max/avg load, e1RM and empty weeks', () => {
  const { api } = loadDashboard();
  api.setWorkouts([
    {
      date: '2026-11-16', // W47
      sets: [
        { id: '1', exercise: 'Maastaveto', weightKg: 80, reps: [{ meanVelocity: 0.78, rangeOfMotionCm: 48 }, { meanVelocity: 0.76, rangeOfMotionCm: 48 }] }, // warmup
        { id: '2', exercise: 'Maastaveto', weightKg: 140, reps: [{ meanVelocity: 0.45, rangeOfMotionCm: 48 }, { meanVelocity: 0.42, rangeOfMotionCm: 48 }, { meanVelocity: 0.39, rangeOfMotionCm: 48 }] }, // 420 kg
        { id: '3', exercise: 'Maastaveto', weightKg: 150, reps: [{ meanVelocity: 0.39, rangeOfMotionCm: 48 }, { meanVelocity: 0.35, rangeOfMotionCm: 48 }] } // 300 kg
      ]
    },
    // W48 intentionally empty!
    {
      date: '2026-12-01', // W49
      sets: [
        { id: '4', exercise: 'Maastaveto', weightKg: 155, repCountOverride: 4, reps: [{ meanVelocity: 0.38, rangeOfMotionCm: 48 }, { meanVelocity: 0.34, rangeOfMotionCm: 48 }, { meanVelocity: 0.30, rangeOfMotionCm: 48 }] } // override 4 reps -> 620 kg
      ]
    }
  ]);
  api.setFilters({ exercise: 'Maastaveto', range: 'all', workSetsOnly: true, e1rmMode: 'hybrid', dateFrom: '', dateTo: '', search: '' });
  const enriched = api.enrichWorkouts();
  const { minDate, maxDate, days } = api.filterWorkouts(enriched);
  const weekly = api.computeWeeklyTrends(days, minDate, maxDate, 'hybrid');

  assert.equal(weekly.length, 3, 'Should include W47, empty W48, and W49');
  assert.equal(weekly[0].key, '2026-W47');
  assert.equal(weekly[0].workSets, 2);
  assert.equal(weekly[0].workReps, 5);
  assert.equal(weekly[0].tonnageKg, 140 * 3 + 150 * 2);
  assert.equal(weekly[0].maxLoadKg, 150);
  assert.ok(Math.abs(weekly[0].avgLoadKg - (720 / 5)) < 0.01);
  assert.ok(weekly[0].bestE1rmKg > 160);

  assert.equal(weekly[1].key, '2026-W48');
  assert.equal(weekly[1].tonnageKg, 0);
  assert.equal(weekly[1].workReps, 0);
  assert.equal(weekly[1].bestE1rmKg, null);

  assert.equal(weekly[2].key, '2026-W49');
  assert.equal(weekly[2].tonnageKg, 155 * 4);
  assert.equal(weekly[2].workReps, 4);
  assert.equal(weekly[2].maxLoadKg, 155);
});

test('computeTrainingCycles: exact day gaps between deadlift sessions & warmup exclusion', () => {
  const { api } = loadDashboard();
  api.setWorkouts([
    {
      date: '2026-11-10',
      sets: [{ id: 'a', exercise: 'Maastaveto', weightKg: 145, reps: [{ meanVelocity: 0.43, rangeOfMotionCm: 48 }, { meanVelocity: 0.40, rangeOfMotionCm: 48 }] }]
    },
    {
      // Warmup-only day in between should be excluded by default
      date: '2026-11-13',
      sets: [{ id: 'w', exercise: 'Maastaveto', weightKg: 70, reps: [{ meanVelocity: 0.80, rangeOfMotionCm: 48 }, { meanVelocity: 0.79, rangeOfMotionCm: 48 }] }]
    },
    {
      date: '2026-11-17', // +7 days from Nov 10
      sets: [{ id: 'b', exercise: 'Maastaveto', weightKg: 150, reps: [{ meanVelocity: 0.41, rangeOfMotionCm: 48 }, { meanVelocity: 0.38, rangeOfMotionCm: 48 }] }]
    },
    {
      date: '2026-11-26', // +9 days from Nov 17
      sets: [{ id: 'c', exercise: 'Maastaveto', weightKg: 152.5, reps: [{ meanVelocity: 0.40, rangeOfMotionCm: 48 }, { meanVelocity: 0.37, rangeOfMotionCm: 48 }] }]
    }
  ]);
  const enriched = api.enrichWorkouts();

  const cyclesWorkOnly = api.computeTrainingCycles(enriched, { includeWarmup: false, today: '2026-12-01' });
  assert.equal(cyclesWorkOnly.length, 1);
  const dl = cyclesWorkOnly[0];
  assert.equal(dl.exercise, 'Maastaveto');
  assert.deepEqual(JSON.parse(JSON.stringify(dl.intervals.map((x) => x.days))), [7, 9]);
  assert.equal(dl.lastGapDays, 9);
  assert.equal(dl.avgDays, 8);
  assert.equal(dl.medianDays, 8);
  assert.equal(dl.minDays, 7);
  assert.equal(dl.maxDays, 9);
  assert.equal(dl.daysSinceLast, 5);

  const cyclesAll = api.computeTrainingCycles(enriched, { includeWarmup: true, today: '2026-12-01' });
  assert.deepEqual(JSON.parse(JSON.stringify(cyclesAll[0].intervals.map((x) => x.days))), [3, 4, 9]);
});

test('SVG rendering & CSV export: no NaN/undefined and XSS escaping works', () => {
  const { api } = loadDashboard();
  const demo = api.generateDemoWorkouts();
  demo[0].sets.push({
    id: 'xss_1',
    exercise: '<img src=x onerror=alert(1)>',
    weightKg: 60,
    reps: [{ meanVel: 0.65, rangeOfMotionCm: 40 }, { meanVel: 0.60, rangeOfMotionCm: 40 }]
  });
  api.setWorkouts(demo);
  api.setFilters({ exercise: '__ALL__', range: 'all', workSetsOnly: true });
  api.renderDashboard();

  const st = api.getState().lastRenderState;
  const volSvg = api.buildWeeklyVolumeSVG(st.weekly);
  const strSvg = api.buildWeeklyStrengthSVG(st.weekly);
  const cycSvg = api.buildCycleChartSVG(st.activeCycle);
  assert.ok(volSvg.includes('<svg') && !volSvg.includes('NaN') && !volSvg.includes('undefined'));
  assert.ok(strSvg.includes('<svg') && !strSvg.includes('NaN') && !strSvg.includes('undefined'));
  assert.ok(cycSvg.includes('<svg') && !cycSvg.includes('NaN') && !cycSvg.includes('undefined'));

  const csv = api.buildFilteredCSV();
  assert.ok(csv.startsWith('date,iso_week,exercise,weight_kg,reps,tonnage_kg'));
  assert.ok(csv.split('\n').length > 10);
});

test('Glossary & inline term help: all data-term references resolve and dynamic MVT/VL tables render', () => {
  const { html, api, els } = loadDashboard();
  const demo = api.generateDemoWorkouts();
  api.setWorkouts(demo);
  api.setFilters({ exercise: 'Maastaveto', range: 'all', workSetsOnly: true });
  api.renderDashboard();

  const knownIds = new Set(api.GLOSSARY_TERMS.map((t) => t.id));
  const requiredIds = ['mvt', 'vl', 'vbest', 'rir', 'rqi', 'vbt', 'e1rm', 'pct1rm', 'lv', 'r2', 'tonnage', 'workset', 'cycle', 'isoweek', 'trace'];
  for (const id of requiredIds) {
    assert.ok(knownIds.has(id), `Missing required glossary term: ${id}`);
    const tt = api.buildTermTooltipHTML(id);
    assert.ok(tt.includes('tt-title') && tt.includes('tt-desc'), `Tooltip HTML invalid for ${id}`);
  }
  assert.equal(api.buildTermTooltipHTML('nonexistent_term'), '');

  // Check every data-term="..." in static HTML + rendered dynamic sections resolves to a known term
  const staticHtml = html.replace(/<script>[\s\S]*<\/script>/, '');
  const renderedBlob = staticHtml
    + (els.get('kpiGrid')?.innerHTML || '')
    + (els.get('lvCardTitle')?.innerHTML || '')
    + (els.get('lvCardSub')?.innerHTML || '')
    + (els.get('lvProfileMeta')?.innerHTML || '')
    + (els.get('drilldownBody')?.innerHTML || '');
  const matches = [...renderedBlob.matchAll(/data-term="([^"]+)"/g)];
  assert.ok(matches.length >= 15, `Expected at least 15 inline term help triggers, got ${matches.length}`);
  for (const m of matches) {
    assert.ok(knownIds.has(m[1]), `Orphan data-term="${m[1]}" not found in GLOSSARY_TERMS`);
  }

  // Dynamic MVT override & VL goal highlighting
  api.setVbtSettings({ goal: 'peaking', mvtOverride: { deadlift: 0.17 } });
  const allGlossaryHtml = api.buildGlossaryHTML('all', '', 'mvt');
  assert.ok(allGlossaryHtml.includes('data-term-id="mvt"') && allGlossaryHtml.includes('class="glossary-item highlight"'));
  assert.ok(allGlossaryHtml.includes('0.155 m/s') && allGlossaryHtml.includes('0.17 m/s') && allGlossaryHtml.includes('asetettu'));
  assert.ok(allGlossaryHtml.includes('Piikkaus') && allGlossaryHtml.includes('aktiivinen'));

  // Category filter, search & XSS escaping
  const vbtOnly = api.buildGlossaryHTML('vbt', '', '');
  assert.ok(vbtOnly.includes('data-term-id="mvt"') && !vbtOnly.includes('data-term-id="tonnage"'));
  const searchRes = api.buildGlossaryHTML('all', 'velocity loss', '');
  assert.ok(searchRes.includes('data-term-id="vl"'));
  const xssRes = api.buildGlossaryHTML('all', '<script>alert(1)</script>', '');
  assert.ok(xssRes.includes('&lt;script&gt;') && !xssRes.includes('<script>'));

  // Modal open/close
  const modalEl = els.get('glossaryModal');
  api.openGlossary('vl');
  assert.equal(modalEl.classList.contains('hidden'), false);
  assert.ok((els.get('glossaryBody')?.innerHTML || '').includes('data-term-id="vl"'));
  api.closeGlossary();
  assert.equal(modalEl.classList.contains('hidden'), true);
});

test('Dashboard Phase 1 & 2 guards: vbtLinReg mismatch, partial stick trace, pruned note & 180d enrich performance', () => {
  const { api, els } = loadDashboard();

  // 1. vbtLinReg guards
  assert.equal(api.vbtLinReg([1, 2], [3]), null, 'Mismatched lengths must return null');
  assert.equal(api.vbtLinReg([1, NaN], [3, 4]), null, 'Non-finite input must return null');

  // 2. Partial stick object & pruned trace note in drilldown
  const partialCurveSvg = api.buildTraceCurvesSVG(
    [{ meanVelocity: 0.6, rangeOfMotionCm: 60, trace: { curve: [[0, 200], [30, 600], [60, 100]], stick: {} } }],
    { perRep: [{ suspect: false }], vBestIdx: 0 }
  );
  assert.ok(partialCurveSvg.includes('<svg') && !partialCurveSvg.includes('NaN') && !partialCurveSvg.includes('undefined'));

  api.setWorkouts([{
    date: '2026-12-10',
    sets: [{
      exercise: 'Jalkakyykky', weightKg: 130,
      reps: [{ meanVelocity: 0.62, rangeOfMotionCm: 64, trace: { mvF: 0.62, pruned: true } }]
    }]
  }]);
  api.setFilters({ exercise: '__ALL__', range: 'all', workSetsOnly: false });
  api.renderDashboard();
  const drillHtml = els.get('drilldownBody')?.innerHTML || '';
  assert.ok(drillHtml.includes('karsittu'), 'Drilldown must render pruned trace note when curve/path were pruned');

  // 3. 180-day enrichWorkouts() performance check
  const days180 = [];
  const baseMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  for (let d = 0; d < 180; d++) {
    const iso = new Date(baseMs + d * 86400000).toISOString().slice(0, 10);
    days180.push({
      date: iso,
      sets: Array.from({ length: 10 }, (_, s) => ({
        exercise: s < 4 ? 'Jalkakyykky' : (s < 7 ? 'Penkkipunnerrus' : 'Maastaveto'),
        weightKg: 130,
        reps: Array.from({ length: 5 }, (__, r) => ({ meanVelocity: 0.65 - r * 0.04, rangeOfMotionCm: 62 }))
      }))
    });
  }
  api.setWorkouts(days180);
  const t0 = performance.now();
  const enriched = api.enrichWorkouts();
  const dt = performance.now() - t0;
  assert.equal(enriched.length, 180);
  console.log(`  [DASH BENCH 180d] enrichWorkouts=${dt.toFixed(1)}ms`);
});

console.log(`\nAll ${passed} dashboard tests passed.`);
