#!/usr/bin/env node
// Regressiotestit Gpath Pin VBT -logiikalle (index.html).
// Ajo: node tools/test_vbt.mjs  (ei ulkoisia riippuvuuksia)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INDEX_PATH = path.join(REPO_ROOT, 'index.html');
const VOICE_PATH = path.join(REPO_ROOT, 'assets', 'kevytta-viela-yksi-toisto.mp3');

function loadApp(opts = {}) {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'index.html must contain <script>');

  const els = new Map();
  const storage = new Map(Object.entries(opts.initialStorage || {}));
  const docListeners = new Map();
  const audioSessionLog = [];
  const audioEvents = [];
  const timers = [];
  let clockMs = null;
  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0 && clockMs !== null) super(clockMs);
      else super(...args);
    }
    static now() { return clockMs !== null ? clockMs : RealDate.now(); }
  }

  function makeEl(id = '', tagName = '') {
    const cls = new Set(id === 'tabAnalysis' ? ['hidden'] : []);
    const attrs = new Map();
    const listeners = new Map();
    let htmlStr = '';
    const tagEls = new Map();
    const qCache = new Map();
    const el = {
      id, tagName: String(tagName || '').toUpperCase(),
      value: '', textContent: '', checked: false, disabled: false,
      dataset: {}, style: {}, parentNode: null, children: [],
      get innerHTML() { return htmlStr; },
      set innerHTML(v) {
        htmlStr = String(v ?? '');
        tagEls.clear();
        qCache.clear();
        el.children.length = 0;
      },
      classList: {
        _s: cls,
        add(...c) { c.forEach((x) => this._s.add(x)); },
        remove(...c) { c.forEach((x) => this._s.delete(x)); },
        toggle(c, f) {
          if (f === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); }
          else if (f) this._s.add(c); else this._s.delete(c);
        },
        contains(c) { return this._s.has(c); }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (arr) listeners.set(type, arr.filter((f) => f !== fn));
      },
      dispatch(type, evt = {}) {
        const eventObj = { target: el, currentTarget: el, preventDefault() {}, stopPropagation() {}, ...evt };
        const list = (listeners.get(type) || []).slice();
        const results = [];
        for (const fn of list) results.push(fn(eventObj));
        return results.some((r) => r && typeof r.then === 'function') ? Promise.all(results) : undefined;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        if (!htmlStr || !sel) return [];
        if (qCache.has(sel)) return qCache.get(sel);
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const matchedOffsets = new Set();
        const out = [];
        const tagRe = /<([a-zA-Z0-9-]+)([^>]*)>/g;
        let m;
        while ((m = tagRe.exec(htmlStr)) !== null) {
          const tName = m[1];
          const rawAttrs = m[2] || '';
          const idM = rawAttrs.match(/\bid\s*=\s*"([^"]*)"/);
          const tId = idM ? idM[1] : '';
          const clsM = rawAttrs.match(/\bclass\s*=\s*"([^"]*)"/);
          const tCls = clsM ? clsM[1].split(/\s+/).filter(Boolean) : [];
          const matchesOne = (s) => {
            if (s.startsWith('#')) return tId === s.slice(1);
            if (s.startsWith('.')) return tCls.includes(s.slice(1));
            const attrEq = s.match(/^\[([^\]=]+)=["']?([^\]"']*)["']?\]$/);
            if (attrEq) {
              const esc = attrEq[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              return new RegExp(`\\b${attrEq[1]}\\s*=\\s*["']${esc}["']`).test(rawAttrs);
            }
            const attrOnly = s.match(/^\[([^\]=]+)\]$/);
            if (attrOnly) {
              return new RegExp(`(?:^|\\s)${attrOnly[1]}(?:\\s*=|\\s|$)`).test(rawAttrs);
            }
            if (/^[a-zA-Z0-9-]+$/.test(s)) return tName.toLowerCase() === s.toLowerCase();
            return false;
          };
          if (parts.some(matchesOne) && !matchedOffsets.has(m.index)) {
            matchedOffsets.add(m.index);
            let child = tagEls.get(m.index);
            if (!child) {
              child = makeEl(tId, tName);
              const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g;
              let am;
              while ((am = attrRe.exec(rawAttrs)) !== null) child.setAttribute(am[1], am[2]);
              if (/\bchecked\b/.test(rawAttrs)) child.checked = true;
              if (child.getAttribute('value') !== null) child.value = child.getAttribute('value');
              tCls.forEach((c) => child.classList.add(c));
              tagEls.set(m.index, child);
            }
            out.push(child);
          }
        }
        qCache.set(sel, out);
        return out;
      },
      appendChild(c) { if (c) { c.parentNode = el; el.children.push(c); } return c; },
      remove() { if (el.parentNode && el.parentNode.removeChild) el.parentNode.removeChild(el); },
      removeChild(c) { if (c && c.parentNode === el) c.parentNode = null; return c; },
      closest(sel) {
        if (!sel) return null;
        const m = String(sel).trim().match(/^\[([^\]=]+)\]$/);
        if (m) {
          let cur = el;
          while (cur) {
            if (cur.getAttribute && cur.getAttribute(m[1]) !== null) return cur;
            cur = cur.parentNode;
          }
        }
        return null;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      select() {},
      focus() {},
      blur() {},
      click() { return el.dispatch('click'); }
    };
    return el;
  }

  let sessionType = 'ambient';
  const audioSession = {
    get type() { return sessionType; },
    set type(v) { sessionType = v; audioSessionLog.push(v); }
  };

  let lastAudioEl = null;
  class FakeAudio {
    constructor() {
      this.src = '';
      this.preload = '';
      this.playsInline = false;
      this.currentTime = 0;
      this.onended = null;
      this.onerror = null;
      lastAudioEl = this;
    }
    load() { audioEvents.push('load'); }
    pause() { audioEvents.push('pause'); }
    play() {
      audioEvents.push('play');
      return Promise.resolve();
    }
  }

  let spokenTexts = [];
  class FakeUtterance {
    constructor(text) { this.text = text; this.lang = ''; this.rate = 1; this.pitch = 1; }
  }

  const sandbox = {
    console, Math, Date: MockDate, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise,
    ArrayBuffer, DataView, Uint8Array,
    parseInt, parseFloat, isNaN, isFinite,
    setTimeout(fn, ms) { const id = timers.length + 1; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout(id) { const t = timers.find((x) => x.id === id); if (t) t.cleared = true; },
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    localStorage: {
      get length() { return storage.size; },
      key: (i) => Array.from(storage.keys())[i] ?? null,
      getItem: (k) => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    navigator: {
      userAgent: '',
      clipboard: { writeText: async () => {} },
      audioSession
    },
    location: { href: 'http://localhost/' },
    alert: () => {},
    confirm: () => true,
    prompt: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    Blob: class { constructor(parts = [], opts = {}) { this.parts = parts; this.type = opts.type || ''; } },
    File: class { constructor(parts = [], name = '', opts = {}) { this.parts = parts; this.name = name; this.type = opts.type || ''; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Audio: FakeAudio,
    AudioContext: class {
      constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
      resume() { return Promise.resolve(); }
      createBuffer() { return {}; }
      createBufferSource() { return { connect() {}, start() {} }; }
      createOscillator() { return { type: 'sine', frequency: { value: 0, setValueAtTime() {} }, connect() {}, start() {}, stop() {}, disconnect() {} }; }
      createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
    },
    SpeechSynthesisUtterance: FakeUtterance,
    fetch: opts.fetchImpl || (async () => { throw new Error('Unexpected fetch in test'); }),
    speechSynthesis: {
      cancel: () => {},
      speak: (u) => { spokenTexts.push(u.text); },
      getVoices: () => []
    },
    document: {
      body: makeEl('body'),
      getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      createElement(tag) { return makeEl('', tag); },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      execCommand: undefined,
      visibilityState: 'visible'
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(scriptMatch[1] + `
    this.__api = {
      get workouts() { return workouts; },
      set workouts(v) { workouts = v; bumpWorkoutsVersion(); },
      get vbtSettings() { return vbtSettings; },
      get setActive() { return setActive; },
      set setActive(v) { setActive = v; },
      get zeroing() { return zeroing; },
      set zeroing(v) { zeroing = v; },
      get pinStarted() { return pinStarted; },
      set pinStarted(v) { pinStarted = v; },
      get barMovedSinceZero() { return barMovedSinceZero; },
      set barMovedSinceZero(v) { barMovedSinceZero = v; },
      get pendingRep() { return pendingRep; },
      set pendingRep(v) { pendingRep = v; },
      get traceBuf() { return traceBuf; },
      set traceBuf(v) { traceBuf = v; },
      get bleConnecting() { return bleConnecting; },
      set bleConnecting(v) { bleConnecting = v; },
      get gattConnectPromise() { return gattConnectPromise; },
      get reconnectTimer() { return reconnectTimer; },
      get autoStartAfterZero() { return autoStartAfterZero; },
      get manualDisconnect() { return manualDisconnect; },
      set manualDisconnect(v) { manualDisconnect = v; },
      get dataChar() { return dataChar; },
      set dataChar(v) { dataChar = v; },
      get pinProtocolVersion() { return pinProtocolVersion; },
      get v2ActiveSetId() { return v2ActiveSetId; },
      get v2ActiveSessionId() { return v2ActiveSessionId; },
      get v2BootId() { return v2BootId; },
      get v2CalibrationValid() { return v2CalibrationValid; },
      get v2SessionState() { return v2SessionState; },
      get v2EbState() { return v2EbState; },
      get v2EbSessId() { return v2EbSessId; },
      get v2EbLastReqId() { return v2EbLastReqId; },
      get v2EbLastSeq() { return v2EbLastSeq; },
      get v2LastAckedSeq() { return v2LastAckedSeq; },
      get v2SetStartSeq() { return v2SetStartSeq; },
      get v2WarmupPromise() { return v2WarmupPromise; },
      get v2ReqId() { return v2ReqId; },
      get v2XferPending() { return v2XferPending; },
      get v2LastSeenSetId() { return v2LastSeenSetId; },
      get v2LateStartUntil() { return v2LateStartUntil; },
      get v2StartingSet() { return v2StartingSet; },
      get v2Diag() { return v2Diag; },
      get audioCtx() { return audioCtx; },
      set audioCtx(v) { audioCtx = v; },
      get audioUnlocked() { return audioUnlocked; },
      set audioUnlocked(v) { audioUnlocked = v; },
      get keepWarmOsc() { return keepWarmOsc; },
      get keepWarmStopTimer() { return keepWarmStopTimer; },
      ensureAudio, startAudioKeepWarm, stopAudioKeepWarm, playCue, soundReady, soundRep, soundTargetReached, soundLoweringWarn, soundCutoff,
      CUE_WAV_URIS, SILENT_WAV_URI, createWavDataUri, wavAudioPool, audioDiag, getAudioMode, configureAudioSession,
      speechDiag, refreshSpeechVoices, unlockSpeechSynthesis, speakText, deleteSavedSet, performUndo, hideUndoToast,
      V2_BUILD_TAG, V2_CMD_ACK_RESULT, V2_CMD_END_SET, V2_APP_CTX_IDLE, V2_APP_CTX_WORKOUT, V2_START_MODE_FLAGS,
      KEY_SELECTED_EXERCISE, ADD_NEW_EX_VALUE,
      V2_SERVICE_UUID, V2_CHR_CMD_UUID, V2_CHR_CAPS_UUID, V2_CHR_SESSION_UUID, V2_CHR_CALIB_UUID,
      V2_CHR_SET_UUID, V2_CHR_POWER_UUID, V2_CHR_RESULT_UUID, V2_CHR_TRANSFER_UUID, V2_CHR_SAMPLES_UUID,
      v2Crc32, v2EncodeStartSet, v2EncodeStopSet, v2EncodeEndSet, v2EncodeAckResult, v2DiagSummary,
      v2IsSessionWarm, v2EnsureSessionRunning, v2StopSetCommand, v2WaitForTerminalEb, v2FormatProblemBits, v2StartSetCommand,
      v2ParseCapabilities, v2ParsePowerStatus, v2ParseSessionStatus, v2ParseCalibrationStatus, v2ParseSetStatus, v2ParseSessionEb,
      v2AssembleFragment, v2ParseResultRecord, handleV2ResultRecord, onV2Notification, formatBleDiagLogText, copyBleDiagLog,
      get bleDevice() { return bleDevice; },
      set bleDevice(v) { bleDevice = v; },
      get currentReps() { return currentReps; },
      set currentReps(v) { currentReps = v; },
      get currentSetSaved() { return currentSetSaved; },
      set currentSetSaved(v) { currentSetSaved = v; },
      get lastSavedSetRef() { return lastSavedSetRef; },
      set lastSavedSetRef(v) { lastSavedSetRef = v; },
      get activeSetMeta() { return activeSetMeta; },
      set activeSetMeta(v) { activeSetMeta = v; },
      get activeSetToken() { return activeSetToken; },
      set activeSetToken(v) { activeSetToken = v; },
      get setStartedAt() { return setStartedAt; },
      set setStartedAt(v) { setStartedAt = v; },
      get lastBottomAt() { return lastBottomAt; },
      set lastBottomAt(v) { lastBottomAt = v; },
      get lastEccEndAt() { return lastEccEndAt; },
      set lastEccEndAt(v) { lastEccEndAt = v; },
      get resumeSetAfterReconnect() { return resumeSetAfterReconnect; },
      set resumeSetAfterReconnect(v) { resumeSetAfterReconnect = v; },
      get resumeSetDisconnectedAt() { return resumeSetDisconnectedAt; },
      set resumeSetDisconnectedAt(v) { resumeSetDisconnectedAt = v; },
      get pendingTraceMeta() { return pendingTraceMeta; },
      set pendingTraceMeta(v) { pendingTraceMeta = v; },
      get recentRawTraces() { return recentRawTraces; },
      get lastTraceStatus() { return lastTraceStatus; },
      get lastTraceFailed() { return lastTraceFailed; },
      get keepWarmOsc() { return keepWarmOsc; },
      get extraVoicePlaying() { return extraVoicePlaying; },
      bleDiagLog, logBleDiag, refreshBleDiagUI, BLE_DIAG_MAX,
      EXTRA_REP_VOICE_DATA_URI,
      DEFAULT_REF_MAX, VBT_GOALS, LIFT_ANALYSIS, TRACE_LIFT_RULES,
      CMD_START, CMD_STOP, CMD_END,
      getLiftKey, getLiftCfg, getAnchor1RM, workoutsSignature, bumpWorkoutsVersion, invalidateVbtCaches,
      getVbtCaches, setBatteryText, isValidIsoDate, findCanonicalExercise, addNewExercise,
      getWeightInputKg, getTargetRepsInput, handleWeightChanged, handleTargetRepsChanged,
      recalculateRepsPower, pathTemplateDeviation, vbtLinReg, renderHistoryList, getFilteredWorkouts,
      saveJSON, loadJSON,
      detectMergedReps, splitCurveReps, historyMedianRom, flagSuspectReps,
      analyzeSet, ownVelocityCost, computeDailyPlan, planAltHTML,
      readinessForDate, computeSessionReadiness, evaluateFatigueGuard,
      getEffectiveLvSlopePerPct1RM, velocityDeltaToReadinessPct, getBaseStrengthZone, getCutoffPct, getRedVlPct,
      getPlanOverride, setPlanOverride, isSessionDeloadActive, handleDailyPlanClick,
      sessionProfile, recentProfile, e1rmTrend, weeklyVolume,
      extraRepHint, extraRepSetContext, isReferenceSetContext, liveExtraRepHint,
      setRepCount, setRepCountOverride, setTouchAndGo, isLiveTouchAndGo, planRepsOf,
      snapshotCurrentSetMeta, commitCurrentSetToWorkouts, renderContextAndSteppers,
      renderLiveSet, renderVbtSettingsCard, openSetAnalysisSheet,
      startSetOnPin, stopSetOnPin, disconnectPin, connectPin, onNotification, onDisconnected, openGattSession, rezeroPin, finishCalibrationAndActivate,
      updateSetButton, finishWorkout,
      handleTraceNotification, finalizeTrace, analyzeTrace, attachTraceToRecentSet, matchTraceReps,
      saveCsvFile, saveTextFile, exportCSV, exportRawTracesCSV,
      set exercises(v) { exercises = v; },
      get cloudAuth() { return cloudAuth; },
      set cloudAuth(v) { cloudAuth = v; },
      get syncState() { return syncState; },
      get deletedSets() { return deletedSets; },
      get settingsUpdatedAt() { return settingsUpdatedAt; },
      KEY_WORKOUTS, KEY_VBT_SETTINGS, KEY_CLOUD_AUTH, KEY_SYNC_STATE, KEY_DELETED_SETS,
      pruneSetTraceArrays, pruneOldTraceArrays, estimateStorageUsageChars, setHasPrunedTrace, pushWorkoutDayToCloud,
      renderAnalysisTab, get historyPageLimit() { return historyPageLimit; },
      getFirebaseConfig, setCloudConfigOverride, getPendingSyncCount,
      encodeSetForCloud, decodeSetFromCloud, toFirestoreValue, toFirestoreFields, fromFirestoreValue, fromFirestoreFields,
      mergeWorkoutDay, cloudSignIn, cloudSignOut, ensureFreshIdToken, syncWithCloud, persistWorkoutsChange,
      parseCsvRows, importWorkoutsFromCSV, buildBackupJSON, exportBackupJSON, importBackupJSON,
      updateCloudStatusUI, renderCloudSyncSection,
      buildSetAnalysisHTML, buildTraceSectionHTML, buildVerdict, buildShortRestFinding, buildCSV,
      playExtraRepVoiceCue, speakRepVelocity, startAudioKeepWarm, playWebAudioCue,
      sanitizeWorkouts, isValidCycle, getCycle, getCycleState, advanceToNextBlock, insertDeloadThisWeek, startCycle,
      cycleSuggestions, renderCycleCard, escHtml, buildLVProfileSVG, buildTrendSVG, buildDailyPlanHTML,
      classifyVbtVelocity, qFromTwoVectors, vbtOnNewRep, handlePostLiveRep, VBT_PROFILES,
      get exercises() { return exercises; }
    };
  `, sandbox);

  return {
    api: sandbox.__api,
    sandbox,
    html,
    els,
    storage,
    timers,
    dispatchDoc: (type, evt = {}) => {
      const list = (docListeners.get(type) || []).slice();
      for (const fn of list) fn({ target: sandbox.document, ...evt });
    },
    setNow: (ms) => { clockMs = ms; },
    advanceMs: (d) => { clockMs = (clockMs ?? RealDate.now()) + d; },
    audioSessionLog,
    audioEvents,
    getLastAudioEl: () => lastAudioEl,
    getSpokenTexts: () => spokenTexts
  };
}

// Reaalidata 29.10., 11.11. ja 21.11.2026 treeneistä (tiivistettynä objektirakenteeksi)
function makeRep(v, rom, opts = {}) {
  const hasTrace = opts.stick !== undefined || opts.mid !== undefined || opts.curve || opts.dxMax !== undefined || opts.tilt !== undefined || opts.path !== undefined;
  return {
    meanVelocity: v,
    power: opts.power || 500,
    rangeOfMotionCm: rom,
    loweringVelocity: opts.low ?? null,
    propulsiveVelocity: opts.pv ?? v * 1.05,
    propulsiveAcceleration: opts.pa ?? 1.5,
    pauseMs: opts.pause === undefined ? 50 : opts.pause,
    t: opts.t ?? 0,
    ...(hasTrace ? {
      trace: {
        stick: opts.stick !== undefined ? { vmin: opts.stick, h: opts.stickH ?? 45, ms: opts.stickMs ?? 300 } : null,
        midMin: opts.mid !== undefined ? { v: opts.mid, h: opts.midH ?? 15 } : null,
        dxMax: opts.dxMax ?? null,
        tilt: opts.tilt ?? null,
        path: opts.path ?? null,
        curve: opts.curve || null
      }
    } : {})
  };
}

function makePath(devCm) {
  if (devCm === null || devCm === undefined) return null;
  const x = devCm === 0 ? 0 : devCm * Math.sqrt(21 / 20);
  return Array.from({ length: 21 }, (_, k) => [k === 0 ? 0 : x, k * 2]);
}

function buildDeadliftFixtures() {
  const ts = (d, h) => new Date(`${d}T${h}`).getTime();
  const dl1029 = {
    date: '2026-10-29',
    sets: [
      { exercise: 'Maastaveto', weightKg: 60, targetReps: 5, reps: [
        makeRep(0.107, 31.1, { pause: null, t: ts('2026-10-29', '19:26:46') }),
        makeRep(0.832, 87.2, { low: 0.493, pause: null, t: ts('2026-10-29', '19:26:50') }),
        makeRep(0.937, 57.3, { low: 0.616, pause: null, t: ts('2026-10-29', '19:26:54') }),
        makeRep(0.732, 36.6, { low: 0.615, pause: null, t: ts('2026-10-29', '19:26:58') }),
        makeRep(0.793, 86.7, { low: 0.558, pause: null, t: ts('2026-10-29', '19:27:02') })
      ] },
      { exercise: 'Maastaveto', weightKg: 60, targetReps: 5, reps: [
        makeRep(0.827, 45.5, { low: 0.569, pause: null, t: ts('2026-10-29', '19:27:40') }),
        makeRep(0.829, 91.4, { low: 0.567, pause: null, t: ts('2026-10-29', '19:27:44') }),
        makeRep(0.799, 84.2, { low: 0.551, pause: null, t: ts('2026-10-29', '19:27:48') }),
        makeRep(0.941, 93.1, { low: 0.541, pause: null, t: ts('2026-10-29', '19:27:52') }),
        makeRep(0.591, 59.2, { low: 0.523, pause: null, t: ts('2026-10-29', '19:27:56') })
      ] },
      { exercise: 'Maastaveto', weightKg: 60, targetReps: 5, reps: [
        makeRep(0.883, 51.6, { low: 0.544, pause: null, t: ts('2026-10-29', '19:29:25') }),
        makeRep(0.789, 34.6, { low: 0.647, pause: null, t: ts('2026-10-29', '19:29:29') }),
        makeRep(0.811, 72.1, { low: 0.528, pause: null, t: ts('2026-10-29', '19:29:33') }),
        makeRep(0.703, 72.1, { low: 0.451, pause: null, t: ts('2026-10-29', '19:29:37') }),
        makeRep(0.812, 41.8, { pause: null, t: ts('2026-10-29', '19:29:41') })
      ] },
      { exercise: 'Maastaveto', weightKg: 80, targetReps: 3, reps: [
        makeRep(0.797, 60.3, { low: 0.604, pause: null, t: ts('2026-10-29', '19:31:29') }),
        makeRep(0.653, 71.8, { low: 0.602, pause: null, t: ts('2026-10-29', '19:31:33') }),
        makeRep(0.665, 72.3, { low: 0.495, pause: null, t: ts('2026-10-29', '19:31:37') })
      ] },
      { exercise: 'Maastaveto', weightKg: 100, targetReps: 3, reps: [
        makeRep(0.717, 52.0, { low: 0.469, pause: null, t: ts('2026-10-29', '19:35:00') }),
        makeRep(0.625, 83.7, { low: 0.530, pause: null, t: ts('2026-10-29', '19:35:04') }),
        makeRep(0.449, 52.8, { pause: null, t: ts('2026-10-29', '19:35:08') })
      ] },
      { exercise: 'Maastaveto', weightKg: 120, targetReps: 3, reps: [
        makeRep(0.539, 43.9, { low: 0.443, pause: null, t: ts('2026-10-29', '19:40:11') }),
        makeRep(0.485, 34.0, { low: 0.502, pause: null, t: ts('2026-10-29', '19:40:15') }),
        makeRep(0.543, 43.5, { pause: null, t: ts('2026-10-29', '19:40:19') })
      ] },
      { exercise: 'Maastaveto', weightKg: 140, targetReps: 3, reps: [
        makeRep(0.432, 41.6, { low: 0.546, pause: null, t: ts('2026-10-29', '19:45:00') }),
        makeRep(0.341, 71.0, { pause: null, t: ts('2026-10-29', '19:45:04') })
      ] },
      { exercise: 'Maastaveto', weightKg: 160, targetReps: 1, reps: [
        makeRep(0.238, 37.5, { pause: null, t: ts('2026-10-29', '19:52:06') })
      ] }
    ]
  };

  const dl1124 = {
    date: '2026-11-24',
    sets: [
      { exercise: 'Maastaveto', weightKg: 100, targetReps: 3, time: '18:21:54', reps: [
        makeRep(0.679, 53.5, { low: 0.643, pv: 0.713, pa: 2.618, pause: null, mid: 0.825, dxMax: 12.8, tilt: 1.7, path: makePath(0.9), t: ts('2026-11-24', '18:21:54') }),
        makeRep(0.698, 81.7, { low: 0.708, pv: 0.666, pa: 2.994, pause: 56, stick: 0.304, stickH: 3.9, stickMs: 38, mid: 0.451, dxMax: 47.2, tilt: 1.2, t: ts('2026-11-24', '18:21:58') }),
        makeRep(0.660, 46.5, { pv: 0.684, pa: 3.080, pause: 359, mid: 0.773, dxMax: 13.8, tilt: 0.5, path: makePath(0.0), t: ts('2026-11-24', '18:22:02') })
      ] },
      { exercise: 'Maastaveto', weightKg: 115, targetReps: 2, time: '18:24:33', reps: [
        makeRep(0.563, 40.1, { low: 0.533, pv: 0.577, pa: 2.109, pause: null, mid: 0.628, t: ts('2026-11-24', '18:24:33') }),
        makeRep(0.741, 114.0, { pv: 0.720, pa: 2.358, pause: 59, stick: 0.470, stickH: 33.5, stickMs: 225, mid: 0.470, t: ts('2026-11-24', '18:24:37') })
      ] },
      { exercise: 'Maastaveto', weightKg: 120, targetReps: 3, time: '18:26:53', reps: [
        makeRep(0.567, 46.2, { low: 0.454, pv: 0.570, pa: 1.854, pause: null, mid: 0.657, dxMax: 16.8, tilt: 0.7, path: makePath(0.0), t: ts('2026-11-24', '18:26:53') }),
        makeRep(0.558, 82.8, { low: 0.548, pv: 0.528, pa: 2.109, pause: 59, stick: 0.297, stickH: 19.3, stickMs: 375, mid: 0.297, dxMax: -62.5, tilt: 1.6, t: ts('2026-11-24', '18:26:57') }),
        makeRep(0.466, 38.5, { pv: 0.460, pa: 1.710, pause: 657, t: ts('2026-11-24', '18:27:01') })
      ] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 3, time: '18:29:17', reps: [
        makeRep(0.463, 41.0, { low: 0.475, pv: 0.483, pa: 1.444, pause: null, mid: 0.512, dxMax: 17.2, tilt: 0.9, path: makePath(0.0), t: ts('2026-11-24', '18:29:17') }),
        makeRep(0.426, 43.2, { low: 0.518, pv: 0.465, pa: 1.628, pause: 751, mid: 0.520, dxMax: 16.7, tilt: 1.7, path: makePath(0.3), t: ts('2026-11-24', '18:29:21') }),
        makeRep(0.358, 35.4, { pv: 0.390, pa: 1.266, pause: 1016, mid: 0.421, dxMax: 8.0, tilt: 0.1, path: makePath(6.4), t: ts('2026-11-24', '18:29:25') })
      ] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 3, time: '18:31:35', reps: [
        makeRep(0.490, 46.6, { low: 0.420, pv: 0.505, pa: 1.734, pause: null, mid: 0.572, t: ts('2026-11-24', '18:31:35') }),
        makeRep(0.423, 37.6, { low: 0.462, pv: 0.429, pa: 1.564, pause: 660, mid: 0.511, t: ts('2026-11-24', '18:31:39') }),
        makeRep(0.384, 67.7, { pv: 0.387, pa: 1.689, pause: 68, stick: 0.145, stickH: 11.9, stickMs: 463, mid: 0.234, t: ts('2026-11-24', '18:31:43') })
      ] },
      { exercise: 'Maastaveto', weightKg: 150, targetReps: 1, time: '18:35:00', reps: [
        makeRep(0.291, 34.2, { pv: 0.349, pa: 1.134, pause: null, t: ts('2026-11-24', '18:35:00') })
      ] },
      { exercise: 'Maastaveto', weightKg: 140, targetReps: 3, time: '18:38:50', reps: [
        makeRep(0.328, 32.9, { pv: 0.386, pa: 1.460, pause: null, mid: 0.368, dxMax: 23.0, tilt: 0.8, path: makePath(0.0), t: ts('2026-11-24', '18:38:50') })
      ] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 3, time: '18:42:38', reps: [
        makeRep(0.451, 41.2, { low: 0.561, pv: 0.476, pa: 1.567, pause: null, mid: 0.542, dxMax: 17.4, tilt: 0.6, path: makePath(0.0), t: ts('2026-11-24', '18:42:38') })
      ] }
    ]
  };
  return { dl1029, dl1124 };
}

function buildFixtures() {
  const ts = (d, h) => new Date(`${d}T${h}`).getTime();
  const w1029 = {
    date: '2026-10-29',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 140, targetReps: 3, reps: [
        makeRep(0.420, 40.4, { t: ts('2026-10-29', '19:47:50') }),
        makeRep(0.265, 51.8, { t: ts('2026-10-29', '19:47:54') }),
        makeRep(0.255, 54.9, { t: ts('2026-10-29', '19:47:58') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 160, targetReps: 1, reps: [
        makeRep(0.247, 36.1, { t: ts('2026-10-29', '19:50:39') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 90, targetReps: 3, reps: [
        makeRep(0.484, 26.0, { t: ts('2026-10-29', '20:04:22') }),
        makeRep(0.448, 25.8, { t: ts('2026-10-29', '20:04:25') }),
        makeRep(0.397, 26.9, { t: ts('2026-10-29', '20:04:28') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 100, targetReps: 3, reps: [
        makeRep(0.389, 27.8, { t: ts('2026-10-29', '20:07:51') }),
        makeRep(0.331, 28.6, { t: ts('2026-10-29', '20:07:54') }),
        makeRep(0.276, 29.3, { t: ts('2026-10-29', '20:07:58') })
      ] }
    ]
  };

  const w1111 = {
    date: '2026-11-11',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 80, targetReps: 5, reps: [
        makeRep(0.768, 66.3, { mid: 0.918, t: ts('2026-11-11', '18:41:16') }),
        makeRep(0.805, 66.4, { mid: 0.937, t: ts('2026-11-11', '18:41:20') }),
        makeRep(0.815, 66.3, { mid: 0.945, t: ts('2026-11-11', '18:41:24') }),
        makeRep(0.823, 66.9, { mid: 0.954, t: ts('2026-11-11', '18:41:28') }),
        makeRep(0.794, 67.5, { stick: 0.930, t: ts('2026-11-11', '18:41:32') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 100, targetReps: 5, reps: [
        makeRep(0.703, 68.6, { mid: 0.881, t: ts('2026-11-11', '18:45:12') }),
        makeRep(0.685, 60.8, { t: ts('2026-11-11', '18:45:16') }),
        makeRep(0.704, 60.8, { stick: 0.796, t: ts('2026-11-11', '18:45:20') }),
        makeRep(0.720, 62.1, { stick: 0.790, t: ts('2026-11-11', '18:45:24') }),
        makeRep(0.727, 64.6, { stick: 0.759, t: ts('2026-11-11', '18:45:28') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3, reps: [
        makeRep(0.612, 71.2, { stick: 0.640, t: ts('2026-11-11', '18:49:56') }),
        makeRep(0.581, 66.9, { t: ts('2026-11-11', '18:50:00') }),
        makeRep(0.531, 68.5, { t: ts('2026-11-11', '18:50:04') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3, reps: [
        makeRep(0.514, 68.3, { stick: 0.469, t: ts('2026-11-11', '18:52:53') }),
        makeRep(0.472, 65.6, { stick: 0.391, t: ts('2026-11-11', '18:52:57') }),
        makeRep(0.473, 67.5, { stick: 0.357, t: ts('2026-11-11', '18:53:01') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3, reps: [
        makeRep(0.494, 69.3, { stick: 0.414, t: ts('2026-11-11', '18:55:59') }),
        makeRep(0.438, 63.7, { stick: 0.337, t: ts('2026-11-11', '18:56:03') }),
        makeRep(0.422, 66.1, { stick: 0.295, t: ts('2026-11-11', '18:56:07') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3, reps: [
        makeRep(0.494, 66.2, { stick: 0.423, t: ts('2026-11-11', '18:59:53') }),
        makeRep(0.463, 64.9, { stick: 0.357, t: ts('2026-11-11', '18:59:57') }),
        makeRep(0.400, 65.6, { stick: 0.234, t: ts('2026-11-11', '19:00:01') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3, reps: [
        makeRep(0.558, 73.3, { stick: 0.492, t: ts('2026-11-11', '19:04:01') }),
        makeRep(0.504, 73.1, { stick: 0.383, t: ts('2026-11-11', '19:04:05') }),
        makeRep(0.384, 68.8, { stick: 0.240, t: ts('2026-11-11', '19:04:09') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 85, targetReps: 5, reps: [
        makeRep(0.466, 28.0, { mid: 0.575, t: ts('2026-11-11', '19:17:47') }),
        makeRep(0.424, 27.6, { mid: 0.522, t: ts('2026-11-11', '19:17:50') }),
        makeRep(0.376, 27.8, { mid: 0.541, t: ts('2026-11-11', '19:17:53') }),
        makeRep(0.414, 27.5, { mid: 0.488, t: ts('2026-11-11', '19:17:56') }),
        makeRep(0.406, 29.5, { mid: 0.451, t: ts('2026-11-11', '19:17:59') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 95, targetReps: 5, reps: [
        makeRep(0.478, 29.4, { mid: 0.550, t: ts('2026-11-11', '19:21:44') }),
        makeRep(0.416, 31.2, { mid: 0.427, t: ts('2026-11-11', '19:21:47') }),
        makeRep(0.400, 29.0, { mid: 0.371, t: ts('2026-11-11', '19:21:50') }),
        makeRep(0.347, 30.9, { mid: 0.285, t: ts('2026-11-11', '19:21:53') }),
        makeRep(0.253, 31.7, { mid: 0.167, t: ts('2026-11-11', '19:21:56') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 90, targetReps: 3, reps: [
        makeRep(0.476, 26.2, { mid: 0.577, t: ts('2026-11-11', '19:24:24') }),
        makeRep(0.451, 26.0, { mid: 0.503, t: ts('2026-11-11', '19:24:27') }),
        makeRep(0.407, 27.5, { mid: 0.444, t: ts('2026-11-11', '19:24:30') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 90, targetReps: 3, reps: [
        makeRep(0.497, 26.8, { mid: 0.605, t: ts('2026-11-11', '19:28:01') }),
        makeRep(0.444, 27.2, { mid: 0.496, t: ts('2026-11-11', '19:28:04') }),
        makeRep(0.421, 31.7, { mid: 0.483, t: ts('2026-11-11', '19:28:07') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 95, targetReps: 3, reps: [
        makeRep(0.433, 29.8, { mid: 0.473, t: ts('2026-11-11', '19:31:27') }),
        makeRep(0.417, 30.8, { mid: 0.417, t: ts('2026-11-11', '19:31:30') }),
        makeRep(0.311, 31.2, { mid: 0.275, t: ts('2026-11-11', '19:31:33') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 95, targetReps: 3, reps: [
        makeRep(0.408, 28.1, { mid: 0.440, t: ts('2026-11-11', '19:35:45') }),
        makeRep(0.357, 26.8, { mid: 0.353, t: ts('2026-11-11', '19:35:48') }),
        makeRep(0.266, 28.4, { mid: 0.255, t: ts('2026-11-11', '19:35:51') })
      ] }
    ]
  };

  const w1121 = {
    date: '2026-11-21',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 110, targetReps: 3, reps: [
        makeRep(0.648, 66.5, { stick: 0.730, t: ts('2026-11-21', '13:48:58') }),
        makeRep(0.622, 60.7, { stick: 0.666, t: ts('2026-11-21', '13:49:02') }),
        makeRep(0.617, 61.0, { stick: 0.621, t: ts('2026-11-21', '13:49:06') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 127.5, targetReps: 3, reps: [
        makeRep(0.535, 66.9, { stick: 0.552, t: ts('2026-11-21', '13:53:00') }),
        makeRep(0.512, 63.4, { stick: 0.462, t: ts('2026-11-21', '13:53:04') }),
        makeRep(0.491, 66.4, { stick: 0.410, t: ts('2026-11-21', '13:53:08') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 127.5, targetReps: 3, reps: [
        makeRep(0.538, 69.4, { stick: 0.539, t: ts('2026-11-21', '13:56:04') }),
        makeRep(0.558, 70.5, { stick: 0.514, t: ts('2026-11-21', '13:56:08') }),
        makeRep(0.516, 74.3, { stick: 0.408, t: ts('2026-11-21', '13:56:12') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 127.5, targetReps: 3, reps: [
        makeRep(0.497, 63.4, { stick: 0.431, t: ts('2026-11-21', '14:00:35') }),
        makeRep(0.503, 61.7, { stick: 0.445, t: ts('2026-11-21', '14:00:39') }),
        makeRep(0.454, 63.0, { stick: 0.324, t: ts('2026-11-21', '14:00:43') })
      ] },
      { exercise: 'Jalkakyykky', weightKg: 122.5, targetReps: 3, reps: [
        makeRep(0.551, 67.6, { stick: 0.534, t: ts('2026-11-21', '14:07:46') }),
        makeRep(0.496, 63.4, { stick: 0.428, t: ts('2026-11-21', '14:07:50') }),
        makeRep(0.512, 64.7, { stick: 0.406, t: ts('2026-11-21', '14:07:54') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 60, targetReps: 5, reps: [
        makeRep(0.562, 26.0, { mid: 0.623, t: ts('2026-11-21', '14:18:57') }),
        makeRep(0.476, 26.8, { mid: 0.761, t: ts('2026-11-21', '14:19:00') }),
        makeRep(0.644, 26.6, { mid: 0.765, t: ts('2026-11-21', '14:19:03') }),
        makeRep(0.518, 29.9, { mid: 0.756, t: ts('2026-11-21', '14:19:06') }),
        makeRep(0.472, 34.3, { mid: 0.808, t: ts('2026-11-21', '14:19:09') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 77.5, targetReps: 5, reps: [
        makeRep(0.506, 29.8, { mid: 0.614, t: ts('2026-11-21', '14:21:22') }),
        makeRep(0.200, 50.7, { mid: 0.118, t: ts('2026-11-21', '14:21:26') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 90, targetReps: 3, reps: [
        makeRep(0.458, 26.4, { mid: 0.553, t: ts('2026-11-21', '14:24:26') }),
        makeRep(0.480, 28.9, { mid: 0.534, t: ts('2026-11-21', '14:24:29') }),
        makeRep(0.435, 30.0, { mid: 0.433, t: ts('2026-11-21', '14:24:32') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 87.5, targetReps: 3, reps: [
        makeRep(0.483, 29.6, { mid: 0.600, t: ts('2026-11-21', '14:27:07') }),
        makeRep(0.463, 29.0, { mid: 0.555, t: ts('2026-11-21', '14:27:10') }),
        makeRep(0.434, 29.9, { mid: 0.465, t: ts('2026-11-21', '14:27:13') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 87.5, targetReps: 3, reps: [
        makeRep(0.507, 30.4, { mid: 0.634, t: ts('2026-11-21', '14:29:34') }),
        makeRep(0.488, 29.4, { mid: 0.573, t: ts('2026-11-21', '14:29:37') }),
        makeRep(0.461, 30.6, { mid: 0.505, t: ts('2026-11-21', '14:29:40') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 87.5, targetReps: 3, reps: [
        makeRep(0.500, 28.2, { mid: 0.627, t: ts('2026-11-21', '14:32:35') }),
        makeRep(0.481, 26.5, { mid: 0.568, t: ts('2026-11-21', '14:32:38') }),
        makeRep(0.443, 27.8, { mid: 0.490, t: ts('2026-11-21', '14:32:41') })
      ] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 87.5, targetReps: 3, reps: [
        makeRep(0.474, 29.7, { mid: 0.607, t: ts('2026-11-21', '14:36:13') }),
        makeRep(0.447, 30.2, { mid: 0.534, t: ts('2026-11-21', '14:36:16') }),
        makeRep(0.407, 31.1, { mid: 0.479, t: ts('2026-11-21', '14:36:19') })
      ] }
    ]
  };

  return { w1029, w1111, w1121 };
}

export { loadApp, makeRep };
