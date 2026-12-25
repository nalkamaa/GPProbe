#!/usr/bin/env node
// Regressiotestit Gpath Pin VBT -logiikalle (index.html).
// Ajo: node tools/test_vbt.mjs  (ei ulkoisia riippuvuuksia)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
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
      V3_RULES, decideNextV3, v3SessionPrescription, v3TrendStep, isV3Active, v3AnchorBefore,
      getEffectiveLvSlopePerPct1RM, velocityDeltaToReadinessPct, getBaseStrengthZone, getCutoffPct, getRedVlPct,
      getPlanOverride, setPlanOverride, isSessionDeloadActive, handleDailyPlanClick,
      sessionProfile, recentProfile, e1rmTrend, weeklyVolume,
      extraRepHint, extraRepSetContext, isReferenceSetContext, liveExtraRepHint,
      setRepCount, setRepCountOverride, setTouchAndGo, changeSetExercise, performUndo, isLiveTouchAndGo, planRepsOf,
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
      mergeWorkoutDay, applyRemoteSettingsObj, cloudSignIn, cloudSignOut, ensureFreshIdToken, syncWithCloud, persistWorkoutsChange,
      parseCsvRows, importWorkoutsFromCSV, buildBackupJSON, exportBackupJSON, importBackupJSON,
      updateCloudStatusUI, renderCloudSyncSection,
      buildSetAnalysisHTML, buildTraceSectionHTML, buildVerdict, buildShortRestFinding, buildCSV,
      playExtraRepVoiceCue, speakRepVelocity, startAudioKeepWarm, playWebAudioCue,
      sanitizeWorkouts, isValidCycle, getCycle, getCycleState, advanceToNextBlock, insertDeloadThisWeek, startCycle,
      cycleSuggestions, renderCycleCard, escHtml, buildLVProfileSVG, buildTrendSVG, buildDailyPlanHTML,
      classifyVbtVelocity, qFromTwoVectors, vbtOnNewRep, vbtResetAlerts() { vbtCutoffAlerted = false; vbtFailureAlerted = false; }, handlePostLiveRep, VBT_PROFILES,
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

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('1. Merged-rep detection: zero false positives for fresh user (n=1,2,3 squat & generic)', () => {
  const { api } = loadApp();
  const { w1121 } = buildFixtures();
  api.workouts = [];
  for (const k of [1, 2, 3]) {
    const a = api.analyzeSet(w1121.sets[0].reps.slice(0, k), 'Jalkakyykky', 110, { dateStr: '2026-11-21' });
    assert.equal(a.mergedCount, 0, `Fresh squat rep ${k} should not be flagged merged`);
    assert.equal(a.valid.length, k);
  }
  const generic = api.analyzeSet([makeRep(0.55, 48), makeRep(0.52, 47)], 'Pystypunnerrus', 50, { dateStr: '2026-11-21' });
  assert.equal(generic.mergedCount, 0, 'Generic exercise normal ROM must not be flagged merged');
});

test('2. Merged-rep detection: Bench Set #7 detected both with and without history', () => {
  const { api } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  const s7 = w1121.sets[6];

  // Ilman historiaa (n=2 keskinäinen vertailu)
  api.workouts = [];
  const aNoHist = api.analyzeSet(s7.reps, s7.exercise, s7.weightKg, { dateStr: '2026-11-21' });
  assert.equal(aNoHist.mergedCount, 1);
  assert.equal(aNoHist.mergedReps[0].refSrc, 'set');
  assert.equal(aNoHist.mergedReps[0].est, 2);
  assert.equal(aNoHist.valid.length, 1);

  // Historian kanssa (refSrc='history', own velocity cost)
  api.workouts = [w1029, w1111, w1121];
  api.vbtSettings.goal = 'baseStrength';
  const aHist = api.analyzeSet(s7.reps, s7.exercise, s7.weightKg, { dateStr: '2026-11-21' });
  assert.equal(aHist.mergedCount, 1);
  assert.equal(aHist.mergedReps[0].refSrc, 'history');
  assert.equal(aHist.costSource, 'own');
  assert.equal(aHist.score, 100);
  assert.ok(aHist.e1RM > 115 && aHist.e1RM < 125, `Unexpected Set #7 e1RM: ${aHist.e1RM}`);
});

test('3. Merged-rep detection: n=1 without history uses trace.curve split only', () => {
  const { api } = loadApp();
  api.workouts = [];
  // 40 Hz käyrä kahdella selkeällä huipulla (>= 8 cm kumpikin) ja välidipillä <= 0.05 m/s
  const curve = [];
  let pos = 0;
  for (let i = 0; i < 40; i++) {
    const v = i < 16 ? Math.sin((i / 15) * Math.PI) * 500 : (i < 22 ? 20 : Math.sin(((i - 22) / 17) * Math.PI) * 480);
    pos += (v / 1000) * (1 / 40) * 100;
    curve.push([+pos.toFixed(1), Math.round(v)]);
  }
  const a = api.analyzeSet([makeRep(0.25, 65, { curve })], 'Sotilaspenkkipunnerrus', 77.5, { dateStr: '2026-11-21' });
  assert.equal(a.mergedCount, 1);
  assert.equal(a.mergedReps[0].estSrc, 'trace');
  assert.equal(a.mergedReps[0].est, 2);
});

test('4. ownVelocityCost filters todayObs by +-7.5% 1RM & avoids mid-session false missedReps', () => {
  const { api } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [w1029, w1111, w1121];

  const sqCost = api.ownVelocityCost('Jalkakyykky', '2026-11-21', 80, 2);
  assert.equal(sqCost.scope, 'today');
  assert.equal(sqCost.n, 4, 'Squat 110 kg (70%) ref set should be excluded from 80% todayObs');
  assert.ok(sqCost.cost > 0.025, `Expected ~0.032 without 110kg ref set, got ${sqCost.cost}`);

  for (const ex of ['Jalkakyykky', 'Sotilaspenkkipunnerrus']) {
    const plan = api.computeDailyPlan(ex, '2026-11-21');
    assert.equal(plan.stage, 'plan');
    assert.equal(plan.reps, 3, `${ex} reps should stay 3 at end of 2026-11-21`);
    // Kyykky: 110 kg (~69 % < 70 % REF_PCT_MIN) jää lämmittelyksi → 1. 127.5 kg on ankkuri, 3 työsarjaa tehty -> 1 jäljellä (4×3);
    // Penkki: 90 kg ankkuri 0.480 vs. 29.10. 0.484 m/s (−0.8 %, suora nopeusvalmius normaali) → 4×3 tehty (remainingSets=0)
    if (ex === 'Jalkakyykky') {
      assert.equal(plan.remainingSets, 1, `${ex} remainingSets mismatch`);
    } else {
      assert.equal(plan.dayState, 'normal');
      assert.equal(plan.sets, 4);
      assert.equal(plan.remainingSets, 0);
    }
    assert.equal(plan.adjust, null, `${ex} should have no false fatigue adjust`);
  }
});

test('5. Rep progression: 2026-11-25 squat progresses reps, bench falls back to load (no stall)', () => {
  const { api } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  api.vbtSettings.goal = 'baseStrength';
  // 110 kg (~69 % < 70 % REF_PCT_MIN) ei vielä yksin lukitse suunnitelmaa -> needRef
  api.workouts = [w1029, w1111, w1121, {
    date: '2026-11-25',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 110, targetReps: 3, reps: w1121.sets[0].reps }
    ]
  }];
  assert.equal(api.computeDailyPlan('Jalkakyykky', '2026-11-25').stage, 'needRef', '110 kg (<70%) alone must stay needRef');

  // 120 kg (~75 %) ja penkki 85 kg (~71 %) ankkurisarjojen jälkeen päivän suunnitelma aktivoituu
  api.workouts = [w1029, w1111, w1121, {
    date: '2026-11-25',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 110, targetReps: 3, reps: w1121.sets[0].reps },
      { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.575, 65), makeRep(0.560, 65), makeRep(0.545, 65)] },
      { exercise: 'Sotilaspenkkipunnerrus', weightKg: 85, targetReps: 3, reps: [makeRep(0.475, 29.8)] }
    ]
  }];

  const sq = api.computeDailyPlan('Jalkakyykky', '2026-11-25');
  assert.equal(sq.stage, 'plan');
  assert.equal(sq.progression.mode, 'reps');
  assert.equal(sq.load, 127.5);
  assert.equal(sq.reps, 4);
  assert.ok(sq.alt && sq.alt.kind === 'load' && sq.alt.load === 132.5);
  const altHtml = api.planAltHTML(sq, { withButtons: true });
  assert.ok(altHtml.includes(`${sq.alt.sets} × ${sq.alt.reps} @ ${sq.alt.load} kg`));
  assert.ok(altHtml.includes(`data-plan-apply="${sq.alt.load}|${sq.alt.reps}"`));

  const bp = api.computeDailyPlan('Sotilaspenkkipunnerrus', '2026-11-25');
  assert.equal(bp.stage, 'plan');
  // v2.1: Bench 87.5 kg (~74.5 % 1RM) is in 70-75% band (6-8 reps, VL 25%, RIR 2-4) -> cleanly progresses 3 -> 4 reps with 90 kg load alt
  assert.equal(bp.progression.mode, 'reps', 'Bench 70-75% with 25% VL cutoff progresses reps 3 -> 4');
  assert.equal(bp.load, 87.5);
  assert.equal(bp.reps, 4);
  assert.ok(bp.alt && bp.alt.kind === 'load' && bp.alt.load === 90);

  // Peaking must never offer rep progression alternative
  api.vbtSettings.goal = 'peaking';
  const sqPeak = api.computeDailyPlan('Jalkakyykky', '2026-11-25');
  assert.ok(!sqPeak.alt || sqPeak.alt.kind !== 'reps', 'Peaking must not propose rep progression alt');
});

test('6. "+1 toisto ok" skips ref set, allows mid-session RIR>=4, uses valid.length, and voice cue toggles audioSession', () => {
  const { api, audioSessionLog, audioEvents, getLastAudioEl, getSpokenTexts } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  api.vbtSettings.goal = 'baseStrength';

  // Viitesarja-tilanne (ei vielä aiempaa viitesarjaa tänään)
  api.workouts = [w1029, w1111];
  assert.equal(api.isReferenceSetContext('Jalkakyykky', '2026-11-21'), true);
  const aRef = api.analyzeSet(w1121.sets[0].reps, 'Jalkakyykky', 110, { dateStr: '2026-11-21' });
  assert.equal(api.extraRepHint(aRef, 3, 3, { isRef: true }), null);

  // Kelvollinen työsarja (#10 penkki 87.5 kg x 3, VL 9.1 %, RIR 4)
  api.workouts = [w1029, w1111, w1121];
  const aWork = api.analyzeSet(w1121.sets[9].reps, 'Sotilaspenkkipunnerrus', 87.5, { dateStr: '2026-11-21' });
  assert.equal(api.extraRepHint(aWork, 3, 3), null, 'extraRepHint must fail closed without isWorkSet: true');
  assert.ok(api.extraRepHint(aWork, 3, 3, { isRef: false, isWorkSet: true, isLastWorkSet: false }), 'Mid-session clean work set with RIR>=4 and VL<0.5*cutoff must prompt +1 rep');
  assert.ok(api.extraRepHint(aWork, 3, 3, { isRef: false, isWorkSet: true, isLastWorkSet: true }), 'Clean last work set should allow +1 rep');
  // Kesken treenin RIR 3 ei vielä anna +1 toistoa (jotta ei vedetä RIR 2:een), viimeisessä sarjassa RIR 3 riittää
  const aMidRir3 = api.analyzeSet([makeRep(0.375, 30), makeRep(0.365, 30), makeRep(0.355, 30)], 'Sotilaspenkkipunnerrus', 92.5, { dateStr: '2026-11-21' });
  assert.equal(aMidRir3.rirEnd, 3);
  assert.equal(api.extraRepHint(aMidRir3, 3, 3, { isRef: false, isWorkSet: true, isLastWorkSet: false }), null, 'Mid-session RIR=3 must not prompt +1 rep');
  assert.ok(api.extraRepHint(aMidRir3, 3, 3, { isRef: false, isWorkSet: true, isLastWorkSet: true }), 'Last work set RIR=3 may still prompt +1 rep');
  // Enintään +2 lisätoistoa / sarja
  assert.equal(api.extraRepHint(aWork, 3, 1, { isRef: false, isWorkSet: true, isLastWorkSet: false }), null, 'Must cap extra rep cue at +2 reps over target');

  // Epäilyttävä telineestä otto (1 suspect + 2 valid) ei saa täyttää targetReps=3
  const withUnrack = [makeRep(0.18, 28), makeRep(0.50, 29), makeRep(0.49, 29)];
  const aSus = api.analyzeSet(withUnrack, 'Sotilaspenkkipunnerrus', 87.5, { dateStr: '2026-11-21' });
  assert.equal(aSus.valid.length, 2);
  assert.equal(api.extraRepHint(aSus, 3, 3, { isRef: false, isWorkSet: true, isLastWorkSet: true }), null);

  // Upotettu MP3 täsmää levytiedostoon
  const m = api.EXTRA_REP_VOICE_DATA_URI.match(/^data:audio\/mpeg;base64,(.+)$/);
  assert.ok(m, 'EXTRA_REP_VOICE_DATA_URI must be base64 MP3');
  const embedded = Buffer.from(m[1], 'base64');
  const onDisk = fs.readFileSync(VOICE_PATH);
  assert.ok(embedded.equals(onDisk), 'Embedded MP3 must match assets/kevytta-viela-yksi-toisto.mp3');

  // Äänikehotteen audioSession-siirtymä (ambient-tilassa): transient-solo -> play -> ended -> ambient + keepWarm palautuu
  api.vbtSettings.audioMode = 'ambient';
  api.setActive = true;
  api.startAudioKeepWarm();
  assert.ok(api.keepWarmOsc, 'keepWarmOsc should start');
  audioSessionLog.length = 0;
  audioEvents.length = 0;

  api.playExtraRepVoiceCue();
  assert.equal(api.extraVoicePlaying, true);
  assert.equal(api.keepWarmOsc, null, 'keepWarmOsc must pause during solo voice cue');
  assert.equal(audioSessionLog[0], 'transient-solo');
  assert.ok(audioEvents.includes('play'));

  // speakRepVelocity ei saa puhua päälle kesken kehotteen
  api.vbtSettings.voiceVelocity = true;
  api.speakRepVelocity(0.50);
  assert.equal(getSpokenTexts().length, 0);

  // Toiston päättyessä palataan ambient-tilaan ja keepWarm käynnistyy uudelleen
  getLastAudioEl().onended();
  assert.equal(api.extraVoicePlaying, false);
  assert.equal(audioSessionLog[audioSessionLog.length - 1], 'ambient');
  assert.ok(api.keepWarmOsc, 'keepWarmOsc must resume after voice cue ends while setActive');
});

test('7. B1 determinism, setRepCountOverride, getAnchor1RM, buildSetAnalysisHTML & cache key', () => {
  const { api } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [w1029, w1111, w1121];

  const aBefore = api.analyzeSet(w1121.sets[6].reps, 'Sotilaspenkkipunnerrus', 77.5, { dateStr: '2026-11-21' });
  const romBefore = api.historyMedianRom('bench', '2026-11-21');

  // Lisätään tulevaisuuden treeni (2026-11-28) -> 2026-11-21 tulokset eivät saa muuttua
  api.workouts = [w1029, w1111, w1121, {
    date: '2026-11-28',
    sets: Array.from({ length: 4 }, () => ({
      exercise: 'Sotilaspenkkipunnerrus', weightKg: 90, targetReps: 3,
      reps: [makeRep(0.50, 42), makeRep(0.38, 42), makeRep(0.26, 42)]
    }))
  }];
  const aAfter = api.analyzeSet(w1121.sets[6].reps, 'Sotilaspenkkipunnerrus', 77.5, { dateStr: '2026-11-21' });
  const romAfter = api.historyMedianRom('bench', '2026-11-21');
  assert.equal(aAfter.cost, aBefore.cost);
  assert.equal(aAfter.rirEnd, aBefore.rirEnd);
  assert.equal(romAfter, romBefore);

  // setRepCountOverride säilyttää korjauksen arvoon s.reps.length jos sarjassa on merged-toisto
  api.workouts = [w1029, w1111, JSON.parse(JSON.stringify(w1121))];
  api.setRepCountOverride('2026-11-21', 6, 2);
  assert.equal(api.workouts[2].sets[6].repCountOverride, 2);
  assert.equal(api.setRepCount(api.workouts[2].sets[6]), 2);

  // buildSetAnalysisHTML laskee keskinopeuden ja ROM:n vain kelvollisista toistoista (Set #7: 0.51 m/s, 30 cm)
  const html = api.buildSetAnalysisHTML(api.workouts[2].sets[6], { dateStr: '2026-11-21' });
  assert.ok(html.includes('0.51 m/s'), 'avgVel should come from valid rep (0.506 -> 0.51)');
  assert.ok(html.includes('30 cm'), 'avgRom should come from valid rep (29.8 -> 30)');

  // getAnchor1RM ei saa laskea merged/suspect-toistoja mukaan
  api.workouts = [{
    date: '2026-11-21',
    sets: [{
      exercise: 'Sotilaspenkkipunnerrus', weightKg: 105, targetReps: 5,
      reps: [makeRep(0.45, 29), makeRep(0.44, 29), makeRep(0.43, 29), makeRep(0.42, 29), makeRep(0.41, 29), makeRep(0.18, 55)]
    }]
  }];
  // Ilman suspect-suodatusta 6x105 = 124.0 kg; suodatettuna 5x105 = 120.3 kg (= oletusankkuri)
  assert.ok(api.getAnchor1RM('Sotilaspenkkipunnerrus') < 121, 'getAnchor1RM must exclude merged/suspect rep');

  // workoutsSignature muuttuu asetusten vaihtuessa
  const sig1 = api.workoutsSignature();
  api.vbtSettings.goal = 'peaking';
  const sig2 = api.workoutsSignature();
  assert.notEqual(sig1, sig2, 'workoutsSignature must include goal');
});

test('8. Manual-only deadlift TnG & vBest fallback never picks suspect/drift rep', () => {
  const { api } = loadApp();
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [dl1029, dl1124];

  // Set #3 (120 kg): pauset [59 ms (drift), 657 ms] < 800 ms -> oletuksena SILTI tng=false
  const s3 = dl1124.sets[2];
  const a3Default = api.analyzeSet(s3.reps, s3.exercise, s3.weightKg, { dateStr: '2026-11-24' });
  assert.equal(a3Default.tng, false, 'Deadlift must default to dead-stop (tng=false) even with <800 ms pauses');
  assert.equal(a3Default.vBest, 0.567);
  assert.equal(a3Default.vBestIdx, 0);
  assert.ok(Math.abs(a3Default.vlFinal - 17.813) < 0.2, `Expected ~17.8% VL on Set #3, got ${a3Default.vlFinal}`);

  // Kun opts.touchAndGo === true -> tng=true, 1. toisto ohitetaan
  const a3Tng = api.analyzeSet(s3.reps, s3.exercise, s3.weightKg, { dateStr: '2026-11-24', touchAndGo: true });
  assert.equal(a3Tng.tng, true);
  assert.equal(a3Tng.perRep[0].vl, null);
  assert.equal(a3Tng.vBest, 0.466);
  assert.equal(a3Tng.vBestIdx, 2);

  // Ei-maastavedossa opts.touchAndGo ei aktivoi TnG:tä
  const sqTng = api.analyzeSet([makeRep(0.60, 65), makeRep(0.55, 65)], 'Jalkakyykky', 110, { dateStr: '2026-11-24', touchAndGo: true });
  assert.equal(sqTng.tng, false);

  // vBest fallback Set #2 (115 kg: r1=0.563/40.1cm, r2=0.741/114.0cm drift):
  // Vaikka tng=true ohittaa r1:n pääsilmukassa, fallback valitsee kelvollisen r1:n (0.563), EI drift/suspect r2:ta (0.741)
  const s2 = dl1124.sets[1];
  const a2Tng = api.analyzeSet(s2.reps, s2.exercise, s2.weightKg, { dateStr: '2026-11-24', touchAndGo: true });
  assert.equal(a2Tng.vBest, 0.563, 'Fallback must pick non-suspect rep over drift/suspect rep');
  assert.equal(a2Tng.vBestIdx, 0);

  // Jos kaikki toistot ovat suspect, vBest ja e1RM jäävät nulliksi (ei drift-nopeutta)
  const allSus = api.analyzeSet([makeRep(0.741, 114)], 'Maastaveto', 115, { dateStr: '2026-11-24' });
  assert.equal(allSus.driftCount, 1);
  assert.equal(allSus.vBest, null);
  assert.equal(allSus.e1RM, null);
});

test('9. Deadlift drift vs merged: excluded from velocity/e1RM, counted in reps/volume/anchor/plan', () => {
  const { api } = loadApp();
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [dl1029, dl1124];

  // historyMedianRom suodattaa >1.6x drift-lämmittelyt pois
  const medRom = api.historyMedianRom('deadlift', '2026-11-24');
  assert.ok(medRom > 35 && medRom < 50, `Expected trimmed deadlift median ROM ~42-47 cm, got ${medRom}`);

  // Set #5 (130 kg: r1=0.490/46.6, r2=0.423/37.6, r3=0.384/67.7 drift)
  const s5 = dl1124.sets[4];
  const a5 = api.analyzeSet(s5.reps, s5.exercise, s5.weightKg, { dateStr: '2026-11-24' });
  assert.equal(a5.driftCount, 1);
  assert.equal(a5.mergedCount, 0);
  assert.equal(a5.valid.length, 2);
  assert.equal(a5.completedCount, 3);
  assert.deepEqual([...a5.perRep[2].flags], ['drift']);
  assert.equal(a5.perRep[2].suspect, true);
  assert.equal(a5.perRep[2].drift, true);
  assert.equal(a5.perRep[2].merged, false);
  assert.equal(a5.vBest, 0.490);
  assert.ok(Math.abs(a5.vlFinal - 13.673) < 0.2, `Expected ~13.7% VL (r1->r2), got ${a5.vlFinal}`);

  // epleyRir laskee completedCount (3) + rirEnd (5, lopun drift-toisto vähennetty -> 8 toistoa)
  assert.equal(a5.rirEnd, 5);
  const expectedEpley5 = 0.5 * (130 * (1 + 8 / 30) + 130 * (36 / (37 - 8)));
  assert.ok(Math.abs(a5.epleyRir - expectedEpley5) < 0.15, `Expected epleyRir for 8 reps (~163.0), got ${a5.epleyRir}`);

  // planRepsOf & weeklyVolume laskevat drift-toistot mukaan (Set #1 lämmittely pois, Set #3=3 ja Set #5=3 -> 6)
  assert.equal(api.planRepsOf({ set: s5, a: a5 }), 3);
  api.workouts = [dl1029, { date: '2026-11-24', sets: [dl1124.sets[0], dl1124.sets[2], dl1124.sets[4]] }];
  const wv = api.weeklyVolume('Maastaveto', '2026-11-23');
  assert.equal(wv.reps, 6);
  assert.equal(wv.sets, 2);

  // extraRepHint käyttää completedCount (3 >= target 3) kun viimeinen toisto on valid ja keskellä on drift-toisto
  api.workouts = [dl1029, { date: '2026-11-24', sets: [dl1124.sets[2]] }]; // 120 kg ref set
  const lightWork = [makeRep(0.58, 41), makeRep(0.56, 85), makeRep(0.55, 41)];
  const aLight = api.analyzeSet(lightWork, 'Maastaveto', 120, { dateStr: '2026-11-24' });
  assert.equal(aLight.valid.length, 2);
  assert.equal(aLight.driftCount, 1);
  assert.equal(aLight.completedCount, 3);
  assert.ok(api.extraRepHint(aLight, 3, 3, { isRef: false, isWorkSet: true, isLastWorkSet: true }), 'extraRepHint should count drift rep in completedCount on last work set');

  // getAnchor1RM laskee maastavedon drift-toiston validCountiin (5x155 = 177.6 > 4x155 = 172.2)
  api.vbtSettings.refMax.deadlift = { weight: 100, reps: 1 };
  api.workouts = [{
    date: '2026-11-24',
    sets: [{
      exercise: 'Maastaveto', weightKg: 155, targetReps: 5,
      reps: [makeRep(0.34, 42), makeRep(0.33, 42), makeRep(0.32, 82), makeRep(0.31, 42), makeRep(0.30, 42)]
    }]
  }];
  assert.ok(api.getAnchor1RM('Maastaveto') > 177, `getAnchor1RM must include deadlift drift rep, got ${api.getAnchor1RM('Maastaveto')}`);

  // Aito 2-huippuinen käyrä maastavedossa luokitellaan edelleen 'merged'-lipulla
  const curve = [];
  let pos = 0;
  for (let i = 0; i < 40; i++) {
    const v = i < 16 ? Math.sin((i / 15) * Math.PI) * 500 : (i < 22 ? 20 : Math.sin(((i - 22) / 17) * Math.PI) * 480);
    pos += (v / 1000) * (1 / 40) * 100;
    curve.push([+pos.toFixed(1), Math.round(v)]);
  }
  const aTrueMerged = api.analyzeSet([makeRep(0.30, 82, { curve })], 'Maastaveto', 120, { dateStr: '2026-11-24' });
  assert.equal(aTrueMerged.mergedCount, 1);
  assert.equal(aTrueMerged.driftCount, 0);
  assert.equal(aTrueMerged.completedCount, 0);
  assert.deepEqual([...aTrueMerged.perRep[0].flags], ['merged']);

  // buildCSV säilyttää alkuperäiset 44 saraketta (uudet vain loppuun) ja tulostaa drift-lipun sekä tng=0/1 oikein
  api.workouts = [dl1029, { date: '2026-11-24', sets: [{ ...s5, touchAndGo: false }] }];
  const csvRows = api.buildCSV().split('\n');
  const csvHead = csvRows[0].split(',');
  assert.equal(csvHead[43], 'bar_tilt_deg', 'Original 44 CSV columns must keep their positions');
  assert.deepEqual(csvHead.slice(44), ['peak_velocity_m_s', 'rep_interval_ms']);
  const dl24Rows = csvRows.filter((r) => r.startsWith('2026-11-24,'));
  assert.equal(dl24Rows.length, 3);
  const s5r3Cols = dl24Rows[2].split(',');
  assert.equal(s5r3Cols[31], '0', 'set_touch_and_go should be 0 when dead-stop');
  assert.equal(s5r3Cols[34], 'drift', 'rep_flags should emit drift');

  api.workouts = [dl1029, { date: '2026-11-24', sets: [{ ...s5, touchAndGo: true }] }];
  const s5r3TngCols = api.buildCSV().split('\n').filter((r) => r.startsWith('2026-11-24,'))[2].split(',');
  assert.equal(s5r3TngCols[31], '1', 'set_touch_and_go should be 1 when touchAndGo=true');

  // buildSetAnalysisHTML näyttää IMU-ajautuman ja manuaalisen TnG-valinnan maastavedolle
  const htmlAna = api.buildSetAnalysisHTML(s5, { allowRepDelete: true, dateStr: '2026-11-24' });
  assert.ok(htmlAna.includes('IMU-ajautuma'));
  assert.ok(htmlAna.includes('data-toggle-tng="1"'));
});

test('10. Deadlift constants (VL 20%, redVl 25%, dxMax null, refMax 170 kg) & redVl-anchored VL->RIR', () => {
  const { api } = loadApp();
  const { dl1029, dl1124 } = buildDeadliftFixtures();

  assert.equal(api.VBT_GOALS.baseStrength.vl.deadlift, 20);
  assert.equal(api.VBT_GOALS.maxStrength.vl.deadlift, 15);
  assert.equal(api.LIFT_ANALYSIS.deadlift.redVl, 25);
  assert.equal(api.TRACE_LIFT_RULES.deadlift.dxMax, null);
  assert.deepEqual({ ...api.DEFAULT_REF_MAX.deadlift }, { weight: 170, reps: 1 });
  assert.equal(api.getAnchor1RM('Maastaveto'), 170);

  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [dl1029, dl1124];
  const prof = api.recentProfile('Maastaveto', '2026-11-24');

  // Set #7 (140 kg x 1, dxMax=23.0): ei 'dx'-lippua ja quality='good'
  const a7 = api.analyzeSet(dl1124.sets[6].reps, 'Maastaveto', 140, { profile: prof, dateStr: '2026-11-24' });
  assert.deepEqual([...a7.perRep[0].flags], []);
  assert.equal(a7.perRep[0].quality, 'good');

  // Kyykyssä dxMax=6.0 on yhä käytössä
  const sq = api.analyzeSet([makeRep(0.55, 65, { dxMax: 8.0, path: makePath(0) })], 'Jalkakyykky', 120, { dateStr: '2026-11-24' });
  assert.ok(sq.perRep[0].flags.includes('dx'));

  // Set #3 (120 kg, RIR=8): RIR ei leikkaudu VL:stä, score=100
  const a3 = api.analyzeSet(dl1124.sets[2].reps, 'Maastaveto', 120, { profile: prof, dateStr: '2026-11-24' });
  assert.equal(a3.rirEnd, 8);
  assert.equal(a3.score, 100);

  // Set #4 (130 kg, 0.358 m/s = RIR >= 4, VL=22.7%): maastavedossa VL ei pakota RIR:iä 2:een kun nopeus on korkea
  const a4 = api.analyzeSet(dl1124.sets[3].reps, 'Maastaveto', 130, { profile: prof, dateStr: '2026-11-24' });
  assert.ok(a4.rirEnd >= 4, `Expected deadlift RIR >= 4 at 0.358 m/s, got ${a4.rirEnd}`);
  assert.notEqual(a4.perRep[2].quality, 'bad');

  // Aito väsymyssarja maastavedossa (130 kg: 0.46 -> 0.36 -> 0.23 m/s, VL=50% ja RIR<=3): VL/MVT rajoittaa RIR<=1 ja laatu='bad'
  const aHard = api.analyzeSet([makeRep(0.46, 42), makeRep(0.36, 42), makeRep(0.23, 42)], 'Maastaveto', 130, { profile: prof, dateStr: '2026-11-24' });
  assert.ok(aHard.rirEnd <= 1, `Expected deadlift RIR <= 1 on hard 50% VL grind, got ${aHard.rirEnd}`);
  assert.equal(aHard.perRep[2].quality, 'bad');

  // Peaking (cutoffPct=5%): VL=12.3% on alle redVl*0.85 (21.25%), joten RIR ei leikkaudu vanhan cutoff*0.70=3.5% mukaan 3:een
  api.vbtSettings.goal = 'peaking';
  const aPeak = api.analyzeSet([makeRep(0.57, 42), makeRep(0.50, 42)], 'Maastaveto', 120, { dateStr: '2026-11-24' });
  assert.ok(aPeak.rirEnd > 3, `Peaking 12% VL must not clamp RIR to <=3, got ${aPeak.rirEnd}`);
});

test('11. readinessForDate compares fresh ascending 120 kg (+4.4% GREEN) instead of back-off 140 kg', () => {
  const { api } = loadApp();
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [dl1029, dl1124];

  const rd = api.readinessForDate('Maastaveto', '2026-11-24');
  assert.ok(rd, 'readinessForDate must return match');
  assert.equal(rd.weight, 120);
  assert.equal(rd.today, 0.567);
  assert.equal(rd.baseline, 0.543);
  assert.ok(Math.abs(rd.deltaPct - 4.42) < 0.1, `Expected +4.42% readiness, got ${rd.deltaPct}`);

  // Myös aiemman treenin back-off-sarja (150 kg -> 135 kg) suodattuu pois vertailusta
  api.workouts = [
    {
      date: '2026-11-10',
      sets: [
        { exercise: 'Maastaveto', weightKg: 150, targetReps: 1, reps: [makeRep(0.28, 36)] },
        { exercise: 'Maastaveto', weightKg: 135, targetReps: 3, reps: [makeRep(0.32, 38)] }
      ]
    },
    {
      date: '2026-11-24',
      sets: [
        { exercise: 'Maastaveto', weightKg: 135, targetReps: 3, reps: [makeRep(0.43, 41)] }
      ]
    }
  ];
  assert.equal(api.readinessForDate('Maastaveto', '2026-11-24'), null, 'Prior post-drop back-off set must not be used for readiness');
});

test('12. Full 2026-10-29 + 2026-11-24 deadlift replay & computeDailyPlan checkpoints', () => {
  const { api } = loadApp();
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [dl1029, dl1124];

  const sp = api.sessionProfile('Maastaveto', '2026-11-24');
  assert.equal(sp.valid, true);
  assert.ok(sp.r2 > 0.90, `Expected sessionProfile r^2 > 0.90, got ${sp.r2}`);
  assert.ok(sp.e1RM >= 165 && sp.e1RM <= 172, `Expected e1RM ~168.4, got ${sp.e1RM}`);

  const prof = api.recentProfile('Maastaveto', '2026-11-24');
  const a3 = api.analyzeSet(dl1124.sets[2].reps, 'Maastaveto', 120, { profile: prof, dateStr: '2026-11-24' });
  const a4 = api.analyzeSet(dl1124.sets[3].reps, 'Maastaveto', 130, { profile: prof, dateStr: '2026-11-24' });
  const a5 = api.analyzeSet(dl1124.sets[4].reps, 'Maastaveto', 130, { profile: prof, dateStr: '2026-11-24' });

  assert.equal(a3.score, 100);
  assert.equal(a3.rirEnd, 8);
  assert.ok(a3.e1RM > 165 && a3.e1RM < 175);

  assert.equal(a4.score, 97);
  assert.ok(a4.rirEnd >= 4);
  assert.ok(a4.perRep[2].flags.includes('tech') && !a4.perRep[2].flags.includes('dx'));

  assert.equal(a5.score, 100);
  assert.equal(a5.rirEnd, 5);
  assert.ok(a5.e1RM > 166 && a5.e1RM < 175);

  const planAt = (nSets, override78 = false) => {
    const w = JSON.parse(JSON.stringify(dl1124));
    w.sets = w.sets.slice(0, nSets);
    if (override78) {
      if (w.sets[6]) w.sets[6].repCountOverride = 3;
      if (w.sets[7]) w.sets[7].repCountOverride = 3;
    }
    api.workouts = [dl1029, w];
    return api.computeDailyPlan('Maastaveto', '2026-11-24');
  };

  const p2 = planAt(2);
  assert.equal(p2.stage, 'needRef', '115 kg must remain needRef before deadlift anchor');

  const p3 = planAt(3);
  assert.equal(p3.stage, 'needRef', '120 kg (< 127.5 - 2.5 = 125 kg) must remain needRef until anchor set');
  assert.equal(p3.canConfirmLastAnchor && p3.canConfirmLastAnchor.weightKg, 120);

  const p4 = planAt(4);
  assert.equal(p4.stage, 'plan', '130 kg (>= 125 kg) unlocks deadlift plan');
  assert.equal(p4.ref.set.weightKg, 130);
  assert.equal(p4.rirMin, 2);
  assert.equal(p4.doneSets, 0);
  assert.equal(p4.adjust, null);

  const pFullRaw = planAt(8, false);
  assert.equal(pFullRaw.doneSets, 4);
  assert.equal(pFullRaw.doneReps, 6);

  const pFullOvr = planAt(8, true);
  assert.equal(pFullOvr.doneSets, 4);
  assert.equal(pFullOvr.doneReps, 10);
  assert.equal(pFullOvr.adjust, null);
});

test('13. BLE pauseMs jitter guard, partial burst, reconnect resume, rezero, 80 Hz trace & TnG persistence', async () => {
  const { api, els, storage, timers, setNow, advanceMs } = loadApp();
  setNow(1700000000000);

  const pkt2 = (a, b) => ({ target: { value: new DataView(new Uint8Array([a, b]).buffer) } });
  const pkt5 = (type, floatVal) => {
    const buf = new ArrayBuffer(5);
    const dv = new DataView(buf);
    dv.setUint8(0, type);
    dv.setFloat32(1, floatVal, true);
    return { target: { value: dv } };
  };
  const drainTimers = async (promise, maxMs = 500) => {
    let done = false;
    const tracked = promise.then((v) => { done = true; return v; }, (e) => { done = true; throw e; });
    for (let i = 0; i < 60 && !done; i++) {
      for (const t of timers) {
        if (!t.cleared && t.ms <= maxMs) { t.cleared = true; t.fn(); }
      }
      await Promise.resolve();
    }
    return tracked;
  };

  // A. touchAndGo UI & tallennus
  api.renderContextAndSteppers();
  const exSel = els.get('exerciseSelect');
  const wInp = els.get('weightInput');
  const rInp = els.get('targetRepsInput');
  const dInp = els.get('workoutDate');
  const tngChk = els.get('tngToggle');
  const tngRow = els.get('tngToggleRow');

  dInp.value = '2026-11-24';
  exSel.value = 'Maastaveto';
  wInp.value = '130';
  rInp.value = '3';
  tngChk.checked = true;
  api.renderContextAndSteppers();
  assert.equal(tngRow.classList.contains('hidden'), false, '#tngToggleRow visible for deadlift');
  assert.equal(api.snapshotCurrentSetMeta().touchAndGo, true);

  exSel.value = 'Jalkakyykky';
  api.renderContextAndSteppers();
  assert.equal(tngRow.classList.contains('hidden'), true, '#tngToggleRow hidden for squat');
  assert.equal(tngChk.checked, false, '#tngToggle unchecked when switching away from deadlift');

  // Takaisin maastavetoon & TnG päälle -> commit + setTouchAndGo
  exSel.value = 'Maastaveto';
  tngChk.checked = true;
  api.renderContextAndSteppers();
  api.activeSetMeta = api.snapshotCurrentSetMeta();
  api.currentReps = [makeRep(0.49, 44, { pause: null }), makeRep(0.45, 44, { pause: 650 })];
  api.currentSetSaved = false;
  assert.equal(api.commitCurrentSetToWorkouts(), true);
  assert.equal(api.workouts[0].sets[0].touchAndGo, true);
  assert.ok(JSON.parse(storage.get('gpath_workouts_v1'))[0].sets[0].touchAndGo === true);

  const sigOn = api.workoutsSignature();
  assert.equal(api.setTouchAndGo('2026-11-24', 0, false), true);
  assert.equal(api.workouts[0].sets[0].touchAndGo, undefined);
  assert.notEqual(api.workoutsSignature(), sigOn, 'workoutsSignature must reflect touchAndGo change');

  // B. Live BLE pauseMs jitter-suoja + osittainen pakettiryhmä
  api.workouts = [];
  api.currentReps = [];
  api.currentSetSaved = false;
  api.lastSavedSetRef = null;
  tngChk.checked = false;
  api.activeSetMeta = api.snapshotCurrentSetMeta();
  api.setActive = true;
  api.setStartedAt = Date.now();
  api.lastBottomAt = 0;
  api.lastEccEndAt = 0;

  // Sarjan alussa (<1500 ms) pelkkä 0x02 ilman 0x03/0x04/0x05 suodatetaan haamuna
  advanceMs(300);
  api.onNotification(pkt5(0x02, 480));
  assert.equal(api.currentReps.length, 0);
  assert.equal(api.bleDiagLog[api.bleDiagLog.length - 1].kind, 'ghost-filtered');

  // Täysi Rep 1
  advanceMs(500);
  api.onNotification(pkt2(0x01, 0x01));
  api.onNotification(pkt5(0x03, 500));
  api.onNotification(pkt5(0x05, 420));
  api.onNotification(pkt5(0x04, 1500));
  api.onNotification(pkt5(0x02, 490));
  assert.equal(api.currentReps.length, 1);

  // Lasku päättyy (0x06) -> toistuvat 0x01 0x03 -värähtelyt lattialla EIVÄT saa nollata taukokelloa
  advanceMs(1000);
  api.onNotification(pkt5(0x06, 450)); // lastEccEndAt = T0+1800
  advanceMs(100);
  api.onNotification(pkt2(0x01, 0x03)); // T0+1900 (ensimmäinen lepopaketti)
  advanceMs(500);
  api.onNotification(pkt2(0x01, 0x03)); // T0+2400 (lattiavärähtely)
  advanceMs(600);
  api.onNotification(pkt2(0x01, 0x03)); // T0+3000 (lattiavärähtely)
  advanceMs(100);
  api.onNotification(pkt2(0x01, 0x01)); // T0+3100 -> todellinen tauko 3100 - 1800 = 1300 ms
  // Rep 2: osittainen paketti (vain 0x02, ilman 0x03/0x04/0x05) hyväksytään >1500 ms ikkunan jälkeen!
  advanceMs(500);
  api.onNotification(pkt5(0x02, 430));
  assert.equal(api.currentReps.length, 2, 'Partial burst on Rep 2 must be accepted');
  assert.equal(api.currentReps[1].pauseMs, 1300, 'pauseMs must anchor to lastEccEndAt, ignoring floor jitter');
  assert.equal(api.currentReps[1].rangeOfMotionCm, 0);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'partial-accepted'));

  // C. 80 Hz trace (0xB1 + 0xA4): korvaa pauseMs, palauttaa puuttuvan toiston automaattisesti & hylkää matalan kohinan
  const samples = [];
  const pushQuiet = (n) => { for (let i = 0; i < n; i++) samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, 0]); };
  const pushConc = (n, peak) => {
    for (let i = 0; i < n; i++) {
      const v = Math.round(Math.sin(((i + 0.5) / n) * Math.PI) * peak);
      samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, v]);
    }
  };
  const pushEcc = (n) => {
    for (let i = 0; i < n; i++) {
      const v = -Math.round(Math.sin(((i + 0.5) / n) * Math.PI) * 500);
      samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, v]);
    }
  };
  pushQuiet(30);
  pushConc(56, 740); // ~33 cm, mv ~0.49
  pushEcc(24);
  pushQuiet(80); // ~1000 ms dead-stop pause before Rep 2
  pushConc(56, 650); // ~29 cm, mv ~0.43
  pushEcc(24);
  pushQuiet(48); // ~600 ms pause before Rep 3 (missed live, valid ROM ~28.5 cm >= 25 cm)
  pushConc(64, 560);
  pushQuiet(20);
  // Lisätään 17 cm haamukohina (>= 12 cm segmentointi, < 25 cm liftMinRom), joka hylätään palautuksessa
  pushConc(36, 600);
  pushQuiet(20);

  const b1 = new ArrayBuffer(15);
  const b1dv = new DataView(b1);
  b1dv.setUint8(0, 0xb1);
  b1dv.setUint32(1, 0, true);
  b1dv.setUint32(5, 4000, true);
  b1dv.setUint16(9, 4, true);
  b1dv.setUint32(11, samples.length, true);
  api.handleTraceNotification(b1dv);

  const perPkt = 23;
  const totalPkts = Math.ceil(samples.length / perPkt);
  for (let p = 0; p < totalPkts; p++) {
    const chunk = samples.slice(p * perPkt, (p + 1) * perPkt);
    const buf = new ArrayBuffer(6 + chunk.length * 34);
    const dv = new DataView(buf);
    dv.setUint8(0, 0xa4);
    dv.setUint16(1, p, true);
    dv.setUint16(3, totalPkts, true);
    dv.setUint8(5, chunk.length);
    chunk.forEach((row, idx) => {
      const o = 6 + idx * 34;
      dv.setUint16(o, row[0], true);
      for (let c = 0; c < 8; c++) dv.setInt32(o + 2 + c * 4, row[c + 1], true);
    });
    api.handleTraceNotification(dv);
  }
  assert.equal(api.currentReps.length, 3, '80 Hz trace must auto-recover missing 3rd rep and reject low-ROM noise');
  assert.equal(api.currentReps[2].recoveredFromTrace, true);
  assert.equal(api.lastTraceFailed, false, 'Auto-recovered trace with rejected noise must clear lastTraceFailed');
  assert.ok(api.lastTraceStatus.includes('+1 palautettu 80 Hz') && api.lastTraceStatus.includes('1 kohinaa hylätty'));
  assert.ok(api.currentReps[1].pauseMs >= 800 && api.currentReps[1].pauseMs <= 1350, `Expected trace pauseMs ~1000 ms, got ${api.currentReps[1].pauseMs}`);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'trace-recovered'));

  const aLive = api.analyzeSet(api.currentReps, 'Maastaveto', 130, { dateStr: '2026-11-24' });
  const verdict = api.buildVerdict(aLive, 'Maastaveto', { traceMeta: { segments: 3, extraReps: 1 }, count: 2 });
  assert.ok(verdict.includes('3 nostoa') && verdict.includes('+1 puuttuvaa'));
  const finding = api.buildShortRestFinding(aLive, 'Maastaveto', { traceMeta: { segments: 3, extraReps: 1 }, count: 2 });
  assert.ok(finding && finding.text.includes('+1 puuttuvaa'));

  // D. Katkenneen BLE-yhteyden automaattinen sarjan jatkaminen + rezeroPin() + diagnostiikka-UI
  const writtenBytes = [];
  const fakeChar = {
    async startNotifications() {},
    addEventListener() {},
    removeEventListener() {},
    async writeValue(arr) { writtenBytes.push(arr[0]); }
  };
  api.bleDevice = {
    gatt: {
      connected: true,
      async connect() {
        return {
          async getPrimaryService() {
            return { async getCharacteristic() { return fakeChar; } };
          }
        };
      }
    }
  };
  api.dataChar = fakeChar;
  api.manualDisconnect = false;
  api.setActive = true;
  api.onDisconnected();
  assert.equal(api.resumeSetAfterReconnect, true);
  assert.equal(api.setActive, false);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'disconnect'));

  advanceMs(5000);
  await drainTimers(api.openGattSession());
  assert.equal(api.zeroing, true);
  assert.equal(api.resumeSetAfterReconnect, false);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'reconnect-resumed'));

  // Kalibroinnin valmistuttua sarja jatkuu vanhoilla toistoilla (2 live + 1 palautettu = 3) & activeSetMeta säilyy
  api.finishCalibrationAndActivate(api.activeSetToken);
  assert.equal(api.setActive, true);
  assert.equal(api.currentReps.length, 3);
  assert.equal(api.activeSetMeta.weightKg, 130);

  // Lopeta sarja ja testaa manuaalinen rezeroPin() -> [CMD_STOP, CMD_START] järjestyksessä
  await drainTimers(api.stopSetOnPin(true));
  writtenBytes.length = 0;
  await drainTimers(api.rezeroPin());
  assert.equal(api.zeroing, true);
  assert.deepEqual(writtenBytes, [api.CMD_STOP, api.CMD_START], 'rezeroPin must send [CMD_STOP, CMD_START] in order');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'rezero'));

  api.refreshBleDiagUI();
  assert.ok(els.get('bleDiagSummary').textContent.includes(String(api.bleDiagLog.length)));
  assert.ok(els.get('bleDiagList').innerHTML.includes('rezero'));
});

function buildSyntheticTracePackets(concPeaks, samplesBetween = 60, concSamples = 32, eccPeak = 500, eccSamples = 24) {
  const samples = [];
  const pushQuiet = (n) => { for (let i = 0; i < n; i++) samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, 0]); };
  const pushConc = (n, peak) => {
    for (let i = 0; i < n; i++) {
      const v = Math.round(Math.sin(((i + 0.5) / n) * Math.PI) * peak);
      samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, v]);
    }
  };
  const pushEcc = (n, peak) => {
    for (let i = 0; i < n; i++) {
      const v = -Math.round(Math.sin(((i + 0.5) / n) * Math.PI) * peak);
      samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, v]);
    }
  };
  pushQuiet(30);
  concPeaks.forEach((pk, idx) => {
    if (idx > 0) pushQuiet(samplesBetween);
    pushConc(concSamples, pk);
    pushEcc(eccSamples, eccPeak);
  });
  pushQuiet(30);
  if (samples.length < 180) pushQuiet(180 - samples.length);

  const pkts = [];
  const b1 = new ArrayBuffer(15);
  const b1dv = new DataView(b1);
  b1dv.setUint8(0, 0xb1);
  b1dv.setUint32(1, 0, true);
  b1dv.setUint32(5, Math.round((samples.length / 80) * 1000), true);
  b1dv.setUint16(9, concPeaks.length, true);
  b1dv.setUint32(11, samples.length, true);
  pkts.push(b1dv);

  const perPkt = 23;
  const totalPkts = Math.ceil(samples.length / perPkt);
  for (let p = 0; p < totalPkts; p++) {
    const chunk = samples.slice(p * perPkt, (p + 1) * perPkt);
    const buf = new ArrayBuffer(6 + chunk.length * 34);
    const dv = new DataView(buf);
    dv.setUint8(0, 0xa4);
    dv.setUint16(1, p, true);
    dv.setUint16(3, totalPkts, true);
    dv.setUint8(5, chunk.length);
    chunk.forEach((row, idx) => {
      const o = 6 + idx * 34;
      dv.setUint16(o, row[0], true);
      for (let c = 0; c < 8; c++) dv.setInt32(o + 2 + c * 4, row[c + 1], true);
    });
    pkts.push(dv);
  }
  return pkts;
}

test('14. BLE visibilitychange + 1200ms timer race & saveUnsavedSetBtn / clearRepsBtn reset resumeSetAfterReconnect', async () => {
  const { api, els, sandbox, timers, dispatchDoc, setNow, advanceMs } = loadApp();
  setNow(1700000000000);

  let connectCalls = 0;
  let deferredConnect = null;
  const fakeChar = {
    async startNotifications() {},
    addEventListener() {},
    removeEventListener() {},
    async writeValue() {}
  };
  api.bleDevice = {
    gatt: {
      connected: false,
      async connect() {
        connectCalls++;
        if (deferredConnect) {
          await deferredConnect.promise;
        }
        this.connected = true;
        return {
          async getPrimaryService() {
            return { async getCharacteristic() { return fakeChar; } };
          }
        };
      }
    }
  };
  const drainShort = async (maxMs = 500, untilFn = null) => {
    for (let i = 0; i < 200; i++) {
      let ran = false;
      for (const t of timers) {
        if (!t.cleared && t.ms <= maxMs) { t.cleared = true; t.fn(); ran = true; }
      }
      await Promise.resolve();
      if (untilFn && untilFn() && !timers.some((t) => !t.cleared && t.ms <= maxMs)) break;
      if (!untilFn && !ran && i > 10 && !timers.some((t) => !t.cleared && t.ms <= maxMs)) break;
    }
  };

  // A. visibilitychange laukeaa ennen 1200 ms ajastinta -> peruu ajastimen, openGattSession vain kerran, sarja jatkuu
  els.get('exerciseSelect').value = 'Maastaveto';
  els.get('weightInput').value = '130';
  els.get('targetRepsInput').value = '3';
  els.get('workoutDate').value = '2026-11-24';
  api.dataChar = fakeChar;
  api.bleDevice.gatt.connected = true;
  api.manualDisconnect = false;
  api.setActive = true;
  api.activeSetMeta = api.snapshotCurrentSetMeta();
  api.currentReps = [makeRep(0.49, 44)];

  api.bleDevice.gatt.connected = false;
  api.onDisconnected();
  assert.equal(api.resumeSetAfterReconnect, true);
  const rcTimerA = timers.find((t) => !t.cleared && t.ms === 1200);
  assert.ok(rcTimerA, 'onDisconnected must schedule 1200 ms reconnect timer');

  sandbox.document.visibilityState = 'visible';
  dispatchDoc('visibilitychange');
  assert.equal(rcTimerA.cleared, true, 'visibilitychange must cancel pending 1200 ms reconnectTimer');
  await drainShort(500, () => api.zeroing && api.gattConnectPromise === null);
  assert.equal(connectCalls, 1, 'visibilitychange + canceled timer must call gatt.connect only once');
  assert.equal(api.zeroing, true);
  assert.equal(api.autoStartAfterZero, true);

  // 3000 ms zeroTimer laukeaa -> sarja aktivoituu keskeytyksettä
  const zTimerA = timers.find((t) => !t.cleared && t.ms === 3000);
  assert.ok(zTimerA, '3000 ms calibration timer must be scheduled');
  zTimerA.cleared = true;
  zTimerA.fn();
  assert.equal(api.setActive, true, 'Set must resume after 3000 ms calibration');
  assert.equal(api.currentReps.length, 1);

  // B. 1200 ms ajastin käynnistää openGattSession():n ja visibilitychange osuu keskelle kesken olevaa connect()-kutsua
  connectCalls = 0;
  let resolveConn;
  deferredConnect = { promise: new Promise((r) => { resolveConn = r; }) };
  api.bleDevice.gatt.connected = false;
  api.onDisconnected();
  const rcTimerB = timers.find((t) => !t.cleared && t.ms === 1200);
  assert.ok(rcTimerB, 'Second disconnect must schedule 1200 ms reconnect timer');
  advanceMs(1200);
  rcTimerB.cleared = true;
  const timerPromise = rcTimerB.fn();
  await Promise.resolve();
  assert.equal(connectCalls, 1);
  assert.ok(api.gattConnectPromise, 'gattConnectPromise must be active while connecting');

  dispatchDoc('visibilitychange');
  await Promise.resolve();
  assert.equal(connectCalls, 1, 'visibilitychange during in-flight gattConnectPromise must not connect twice');

  deferredConnect = null;
  resolveConn();
  let timerDoneB = false;
  timerPromise.then(() => { timerDoneB = true; });
  await drainShort(500, () => timerDoneB);
  await timerPromise;
  assert.equal(connectCalls, 1);
  const zTimerB = timers.find((t) => !t.cleared && t.ms === 3000);
  assert.ok(zTimerB);
  zTimerB.cleared = true;
  zTimerB.fn();
  assert.equal(api.setActive, true);
  assert.equal(api.currentReps.length, 1);

  // C. #saveUnsavedSetBtn katkoksen aikana nollaa resumeSetAfterReconnect eikä kadota uusia toistoja
  api.workouts = [];
  api.currentReps = [makeRep(0.51, 43), makeRep(0.46, 43)];
  api.currentSetSaved = false;
  api.lastSavedSetRef = null;
  api.bleDevice.gatt.connected = false;
  api.onDisconnected();
  assert.equal(api.resumeSetAfterReconnect, true);
  assert.equal(api.setActive, false);

  await els.get('saveUnsavedSetBtn').dispatch('click');
  assert.equal(api.currentSetSaved, true);
  assert.equal(api.resumeSetAfterReconnect, false, '#saveUnsavedSetBtn must clear resumeSetAfterReconnect');
  assert.equal(api.resumeSetDisconnectedAt, 0);
  assert.equal(api.workouts[0].sets.length, 1);

  const rcTimerC = timers.find((t) => !t.cleared && t.ms === 1200);
  assert.ok(rcTimerC);
  rcTimerC.cleared = true;
  let timerDoneC = false;
  const pC = rcTimerC.fn().then(() => { timerDoneC = true; });
  await drainShort(500, () => timerDoneC);
  await pC;
  const zTimerC = timers.find((t) => !t.cleared && t.ms === 3000);
  if (zTimerC) { zTimerC.cleared = true; zTimerC.fn(); }
  assert.equal(api.setActive, false, 'Reconnect after manual save must NOT auto-resume saved set');

  // Uusi sarja tallennuksen jälkeen: uudet toistot tallentuvat uutena sarjana eivätkä katoa
  let startDone = false;
  const pStart = api.startSetOnPin().then(() => { startDone = true; });
  await drainShort(500, () => startDone);
  await pStart;
  assert.equal(api.setActive, true);
  const pkt2 = (a, b) => ({ target: { value: new DataView(new Uint8Array([a, b]).buffer) } });
  const pkt5 = (type, floatVal) => {
    const buf = new ArrayBuffer(5);
    const dv = new DataView(buf);
    dv.setUint8(0, type);
    dv.setFloat32(1, floatVal, true);
    return { target: { value: dv } };
  };
  advanceMs(600);
  api.onNotification(pkt2(0x01, 0x01));
  api.onNotification(pkt5(0x03, 520));
  api.onNotification(pkt5(0x05, 430));
  api.onNotification(pkt5(0x04, 1400));
  api.onNotification(pkt5(0x02, 500));
  await api.stopSetOnPin(true);
  assert.equal(api.workouts[0].sets.length, 2, 'New reps after saving unsaved set must be preserved');
  assert.equal(api.workouts[0].sets[1].reps.length, 1);

  // D. #clearRepsBtn katkoksen aikana nollaa resumeSetAfterReconnect ja pendingTraceMeta
  api.currentReps = [makeRep(0.48, 43)];
  api.currentSetSaved = false;
  api.pendingTraceMeta = { segments: 1 };
  api.setActive = true;
  api.bleDevice.gatt.connected = false;
  api.onDisconnected();
  assert.equal(api.resumeSetAfterReconnect, true);

  await els.get('clearRepsBtn').dispatch('click');
  assert.equal(api.currentReps.length, 0);
  assert.equal(api.pendingTraceMeta, null);
  assert.equal(api.resumeSetAfterReconnect, false, '#clearRepsBtn must clear resumeSetAfterReconnect');
  assert.equal(api.resumeSetDisconnectedAt, 0);

  const rcTimerD = timers.find((t) => !t.cleared && t.ms === 1200);
  assert.ok(rcTimerD);
  rcTimerD.cleared = true;
  let timerDoneD = false;
  const pD = rcTimerD.fn().then(() => { timerDoneD = true; });
  await drainShort(500, () => timerDoneD);
  await pD;
  const zTimerD = timers.find((t) => !t.cleared && t.ms === 3000);
  if (zTimerD) { zTimerD.cleared = true; zTimerD.fn(); }
  assert.equal(api.setActive, false, 'Reconnect after #clearRepsBtn must NOT auto-start empty set');
});

test('15. BLE pauseMs without 0x06 anchors to first 0x01 0x03 & partial burst excluded then filled by 80 Hz trace', () => {
  const app = loadApp();
  const { els, setNow, advanceMs } = app;
  const aApi = app.api;
  setNow(1700001000000);

  const pkt2 = (a, b) => ({ target: { value: new DataView(new Uint8Array([a, b]).buffer) } });
  const pkt5 = (type, floatVal) => {
    const buf = new ArrayBuffer(5);
    const dv = new DataView(buf);
    dv.setUint8(0, type);
    dv.setFloat32(1, floatVal, true);
    return { target: { value: dv } };
  };

  els.get('workoutDate').value = '2026-11-24';
  els.get('exerciseSelect').value = 'Maastaveto';
  els.get('weightInput').value = '130';
  els.get('targetRepsInput').value = '4';
  aApi.workouts = [];
  aApi.currentReps = [];
  aApi.currentSetSaved = false;
  aApi.activeSetMeta = aApi.snapshotCurrentSetMeta();
  aApi.setActive = true;
  aApi.setStartedAt = Date.now();
  aApi.lastBottomAt = 0;
  aApi.lastEccEndAt = 0;

  // Toisto 1 (täysi burst)
  advanceMs(500);
  aApi.onNotification(pkt2(0x01, 0x01));
  aApi.onNotification(pkt5(0x03, 520));
  aApi.onNotification(pkt5(0x05, 420));
  aApi.onNotification(pkt5(0x04, 1500));
  aApi.onNotification(pkt5(0x02, 500)); // T0+500
  assert.equal(aApi.currentReps.length, 1);

  // Ei 0x06-pakettia! Lattiavaiheen 0x01 0x03 tulee kolme kertaa -> lukittuu ensimmäiseen (T0+1100)
  advanceMs(600);
  aApi.onNotification(pkt2(0x01, 0x03)); // T0+1100 (ensimmäinen 0x01 0x03)
  advanceMs(500);
  aApi.onNotification(pkt2(0x01, 0x03)); // T0+1600 (lattiavärähtely)
  advanceMs(400);
  aApi.onNotification(pkt2(0x01, 0x03)); // T0+2000 (lattiavärähtely)
  advanceMs(200);
  aApi.onNotification(pkt2(0x01, 0x01)); // T0+2200 -> tauko = 2200 - 1100 = 1100 ms
  advanceMs(500);
  aApi.onNotification(pkt5(0x03, 490));
  aApi.onNotification(pkt5(0x05, 415));
  aApi.onNotification(pkt5(0x04, 1400));
  aApi.onNotification(pkt5(0x02, 470)); // T0+2700
  assert.equal(aApi.currentReps.length, 2);
  assert.equal(aApi.currentReps[1].pauseMs, 1100, 'pauseMs without 0x06 must anchor to first 0x01 0x03 and ignore floor jitter');

  // Toisto 3: osittainen burst (vain 0x02, romCm = 0, keinotekoisen nopea mv=0.72)
  advanceMs(1200);
  aApi.onNotification(pkt2(0x01, 0x03));
  advanceMs(800);
  aApi.onNotification(pkt2(0x01, 0x01));
  advanceMs(400);
  aApi.onNotification(pkt5(0x02, 720));
  assert.equal(aApi.currentReps.length, 3);
  assert.equal(aApi.currentReps[2].partial, true);
  assert.equal(aApi.currentReps[2].rangeOfMotionCm, 0);

  const aPartial = aApi.analyzeSet(aApi.currentReps, 'Maastaveto', 130, { dateStr: '2026-11-24' });
  assert.equal(aPartial.partialCount, 1);
  assert.equal(aPartial.perRep[2].partial, true);
  assert.equal(aPartial.perRep[2].suspect, true);
  assert.ok(aPartial.perRep[2].flags.includes('partial'));
  assert.equal(aPartial.vBest, 0.50, 'Partial rep must be excluded from vBest');
  assert.equal(aPartial.vBestIdx, 0);
  assert.ok(Math.abs(aPartial.vlFinal - 6.0) < 0.2, `VL must be computed from valid reps (0.50 -> 0.47 = 6%), got ${aPartial.vlFinal}`);
  assert.equal(aPartial.completedCount, 3, 'Partial rep counts in completedCount');
  const htmlPartial = aApi.buildSetAnalysisHTML({ exercise: 'Maastaveto', weightKg: 130, reps: aApi.currentReps }, { dateStr: '2026-11-24' });
  assert.ok(htmlPartial.includes('vajaa data'), 'Set analysis HTML must label partial rep as vajaa data');

  // 80 Hz trace täydentää osittaisen toiston rangeOfMotionCm:n ja poistaa partial-lipun
  for (const dv of buildSyntheticTracePackets([785, 738, 1130], 60)) {
    aApi.handleTraceNotification(dv);
  }
  assert.ok(aApi.currentReps[2].rangeOfMotionCm > 0, '80 Hz trace must fill rangeOfMotionCm on partial rep');
  assert.equal(aApi.currentReps[2].partial, undefined, '80 Hz trace must clear partial flag once ROM is filled');
  const aAfterTrace = aApi.analyzeSet(aApi.currentReps, 'Maastaveto', 130, { dateStr: '2026-11-24' });
  assert.equal(aAfterTrace.partialCount, 0);
});

test('16. rezeroPin() [CMD_STOP, CMD_START] order, #rezeroStatusText disconnect clear & #bleDiagCopyBtn UI', async () => {
  const { api, els, sandbox, timers } = loadApp();
  const writtenBytes = [];
  const fakeChar = {
    async startNotifications() {},
    addEventListener() {},
    removeEventListener() {},
    async writeValue(arr) { writtenBytes.push(arr[0]); }
  };
  api.bleDevice = { gatt: { connected: true, async disconnect() { this.connected = false; } } };
  api.dataChar = fakeChar;
  api.manualDisconnect = false;
  api.setActive = false;
  api.zeroing = false;
  api.bleConnecting = false;

  const drainPromise = async (p, maxMs = 500) => {
    let done = false;
    const tracked = Promise.resolve(p).then((v) => { done = true; return v; }, (e) => { done = true; throw e; });
    for (let i = 0; i < 200 && !done; i++) {
      for (const t of timers) {
        if (!t.cleared && t.ms <= maxMs) { t.cleared = true; t.fn(); }
      }
      await Promise.resolve();
    }
    return tracked;
  };

  // Klikataan #rezeroBtn -> rezeroPin() lähettää [CMD_STOP, CMD_START] järjestyksessä
  await drainPromise(els.get('rezeroBtn').dispatch('click'));
  assert.deepEqual(writtenBytes, [api.CMD_STOP, api.CMD_START]);
  assert.equal(api.zeroing, true);
  assert.equal(els.get('rezeroStatusText').classList.contains('hidden'), false);
  assert.ok(els.get('rezeroStatusText').textContent.includes('Nollataan anturia'));

  // Katkos tyhjentää #rezeroStatusText-tilatekstin
  api.onDisconnected();
  assert.equal(els.get('rezeroStatusText').classList.contains('hidden'), true);
  assert.equal(els.get('rezeroStatusText').textContent, '');

  // Sama varmistus disconnectPin():ssä
  api.dataChar = fakeChar;
  api.bleDevice.gatt.connected = true;
  api.bleConnecting = false;
  api.zeroing = false;
  await drainPromise(api.rezeroPin());
  assert.equal(els.get('rezeroStatusText').classList.contains('hidden'), false);
  await drainPromise(api.disconnectPin());
  assert.equal(els.get('rezeroStatusText').classList.contains('hidden'), true);
  assert.equal(els.get('rezeroStatusText').textContent, '');

  // #bleDiagCopyBtn UI-testi: clipboard -> execCommand fallback -> epäonnistuminen
  let copiedText = '';
  sandbox.navigator.clipboard = {
    async writeText(txt) { copiedText = txt; }
  };
  api.logBleDiag('info', 'diag-smoke-check');
  api.renderVbtSettingsCard();
  const settingsEl = els.get('anaSettingsCard');
  const copyBtn = settingsEl.querySelector('#bleDiagCopyBtn');
  const msgEl = settingsEl.querySelector('#bleDiagCopyMsg');
  assert.ok(copyBtn, 'renderVbtSettingsCard must render #bleDiagCopyBtn');

  await copyBtn.dispatch('click');
  assert.ok(copiedText.includes('diag-smoke-check'));
  assert.equal(msgEl.textContent, 'Kopioitu!');

  sandbox.navigator.clipboard = undefined;
  sandbox.document.execCommand = () => true;
  await copyBtn.dispatch('click');
  assert.equal(msgEl.textContent, 'Kopioitu!');

  sandbox.document.execCommand = () => false;
  await copyBtn.dispatch('click');
  assert.equal(msgEl.textContent, 'Kopiointi epäonnistui');
});

test('17. flagSuspectReps drift guard, drift-only set isolation, 2-of-3 drift, TnG >1.6x merged & UI toggles', async () => {
  const { api, els } = loadApp();
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [dl1029, dl1124];

  // 1. Nopea drift-toisto #2 ei liputa kelvollista 1. toistoa suspect:ksi
  const aFastDrift = api.analyzeSet([makeRep(0.36, 42), makeRep(0.74, 85)], 'Maastaveto', 140, { dateStr: '2026-11-24' });
  assert.equal(aFastDrift.perRep[0].suspect, false, 'Valid 1st rep must NOT be flagged suspect by fast 2nd drift rep');
  assert.equal(aFastDrift.perRep[1].drift, true);
  assert.equal(aFastDrift.vBest, 0.36);
  assert.equal(aFastDrift.valid.length, 1);

  // 2. Pelkkä drift-sarja ei saastuta sessionProfile / e1rmTrend / readinessForDate -laskentaa
  api.workouts = [
    {
      date: '2026-11-10',
      sets: [
        { exercise: 'Maastaveto', weightKg: 115, targetReps: 3, reps: [makeRep(0.55, 42), makeRep(0.51, 42)] },
        { exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.45, 42), makeRep(0.41, 42)] }
      ]
    },
    {
      date: '2026-11-24',
      sets: [
        { exercise: 'Maastaveto', weightKg: 100, targetReps: 3, reps: [makeRep(0.65, 42), makeRep(0.62, 42)] },
        { exercise: 'Maastaveto', weightKg: 115, targetReps: 1, reps: [makeRep(0.85, 114)] }, // pelkkä drift
        { exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.45, 42), makeRep(0.42, 42)] },
        { exercise: 'Maastaveto', weightKg: 150, targetReps: 1, reps: [makeRep(0.30, 40)] }
      ]
    }
  ];
  const sp = api.sessionProfile('Maastaveto', '2026-11-24');
  assert.equal(sp.points.some((p) => p.load === 115), false, 'sessionProfile must exclude drift-only set');
  const rd = api.readinessForDate('Maastaveto', '2026-11-24');
  assert.ok(rd && rd.weight === 130, `readinessForDate must skip drift-only 115 kg and match 130 kg, got ${rd && rd.weight}`);

  api.workouts = [
    { date: '2026-11-10', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.45, 42)] }] },
    { date: '2026-11-24', sets: [{ exercise: 'Maastaveto', weightKg: 115, targetReps: 1, reps: [makeRep(0.85, 114)] }] }
  ];
  const trend = api.e1rmTrend('Maastaveto');
  assert.equal(trend.some((t) => t.date === '2026-11-24'), false, 'e1rmTrend must exclude date with only drift reps');

  // 3. Kaksi drift-toistoa 3 toiston sarjassa tunnistetaan historyMedianRom:n avulla
  api.workouts = [dl1029, dl1124];
  const aTwoDrift = api.analyzeSet(
    [makeRep(0.48, 42), makeRep(0.68, 85), makeRep(0.70, 88)],
    'Maastaveto', 120, { dateStr: '2026-11-24' }
  );
  assert.equal(aTwoDrift.driftCount, 2, 'Two drift reps in 3-rep set must both be detected via historyMedianRom');
  assert.equal(aTwoDrift.valid.length, 1);
  assert.equal(aTwoDrift.vBest, 0.48);

  // 4. Eksplisiittinen touchAndGo: true luokittelee >1.6x ROM:n merged:ksi (ei driftiksi)
  const aTngMerged = api.analyzeSet(
    [makeRep(0.50, 42), makeRep(0.45, 80)],
    'Maastaveto', 120, { dateStr: '2026-11-24', touchAndGo: true }
  );
  assert.equal(aTngMerged.mergedCount, 1);
  assert.equal(aTngMerged.driftCount, 0);
  assert.equal(aTngMerged.perRep[1].merged, true);

  // 5. UI-käsittelijät #tngToggle ja [data-toggle-tng]
  els.get('workoutDate').value = '2026-11-24';
  els.get('exerciseSelect').value = 'Maastaveto';
  els.get('weightInput').value = '120';
  els.get('targetRepsInput').value = '3';
  api.currentReps = [];
  api.currentSetSaved = false;
  api.activeSetMeta = api.snapshotCurrentSetMeta();
  const tngChk = els.get('tngToggle');
  tngChk.checked = true;
  await tngChk.dispatch('change');
  assert.equal(api.activeSetMeta.touchAndGo, true, '#tngToggle change must update activeSetMeta.touchAndGo');
  tngChk.checked = false;
  await tngChk.dispatch('change');
  assert.equal(api.activeSetMeta.touchAndGo, false);

  api.openSetAnalysisSheet('2026-11-24', 2);
  const sheetBody = els.get('setAnalysisSheetBody');
  const sheetTng = sheetBody.querySelector('[data-toggle-tng]');
  assert.ok(sheetTng, 'openSetAnalysisSheet must render [data-toggle-tng] for deadlift');
  sheetTng.checked = true;
  await sheetTng.dispatch('change');
  assert.equal(api.workouts[1].sets[2].touchAndGo, true, '[data-toggle-tng] change must persist touchAndGo on set');
});

test('18. computeDailyPlan safeStopRep with drift rep & readinessForDate 65-83% tier + TnG vs dead-stop', () => {
  const { api } = loadApp();
  const { dl1029 } = buildDeadliftFixtures();
  api.vbtSettings.goal = 'baseStrength';

  // safeStopRep drift-toiston kanssa: 3 valid + 1 drift ennen VL-ylitystä? Ei vaan [valid, valid, drift, valid-over]
  // stopAfterRep = 3 (raw idx), valid.length = 3 -> vanha koodi (3 < 3 epätosi) antoi 1, uusi stopAfterCompleted = 3!
  api.workouts = [
    dl1029,
    {
      date: '2026-11-24',
      sets: [
        { exercise: 'Maastaveto', weightKg: 125, targetReps: 3, reps: [makeRep(0.50, 42), makeRep(0.48, 42), makeRep(0.46, 42)] },
        {
          exercise: 'Maastaveto', weightKg: 130, targetReps: 4,
          reps: [
            makeRep(0.49, 42),
            makeRep(0.45, 42),
            makeRep(0.52, 85), // drift rep #3
            makeRep(0.25, 42)  // valid rep #4, VL = 49% > 20% cutoff & RIR <= 3 (stopAfterRep=3, stopAfterCompleted=3)
          ]
        }
      ]
    }
  ];
  const plan = api.computeDailyPlan('Maastaveto', '2026-11-24');
  assert.ok(plan.adjust && plan.adjust.repDropOption, 'computeDailyPlan must suggest repDropOption when VL exceeded');
  assert.equal(plan.adjust.repDropOption.reps, 3, 'safeStopRep must use stopAfterCompleted (3) instead of falling back to 1');

  // readinessForDate suosii 65–83 % (120–130 kg) yli raskaan 150 kg huipun
  api.workouts = [
    {
      date: '2026-11-10',
      sets: [
        { exercise: 'Maastaveto', weightKg: 125, targetReps: 3, reps: [makeRep(0.50, 42), makeRep(0.47, 42)] },
        { exercise: 'Maastaveto', weightKg: 150, targetReps: 1, reps: [makeRep(0.28, 36)] }
      ]
    },
    {
      date: '2026-11-24',
      sets: [
        { exercise: 'Maastaveto', weightKg: 125, targetReps: 3, reps: [makeRep(0.52, 42), makeRep(0.49, 42)] },
        { exercise: 'Maastaveto', weightKg: 150, targetReps: 1, reps: [makeRep(0.26, 36)] }
      ]
    }
  ];
  const rdTier = api.readinessForDate('Maastaveto', '2026-11-24');
  assert.ok(rdTier, 'readinessForDate must find match');
  assert.equal(rdTier.weight, 125, 'readinessForDate must prefer 65-83% tier (125 kg) over fatigued 150 kg peak');

  // TnG vs dead-stop erottelu: pelkkä TnG-historia ei vertaudu dead-stop-sarjaan
  api.workouts = [
    {
      date: '2026-11-10',
      sets: [
        { exercise: 'Maastaveto', weightKg: 125, targetReps: 3, touchAndGo: true, reps: [makeRep(0.50, 42), makeRep(0.49, 42)] }
      ]
    },
    {
      date: '2026-11-24',
      sets: [
        { exercise: 'Maastaveto', weightKg: 125, targetReps: 3, touchAndGo: false, reps: [makeRep(0.52, 42), makeRep(0.49, 42)] }
      ]
    }
  ];
  assert.equal(api.readinessForDate('Maastaveto', '2026-11-24'), null, 'TnG baseline must not match dead-stop today set');
  api.workouts[1].sets[0].touchAndGo = true;
  api.invalidateVbtCaches();
  const rdTngMatch = api.readinessForDate('Maastaveto', '2026-11-24');
  assert.ok(rdTngMatch && rdTngMatch.weight === 125, 'TnG baseline must match TnG today set');
});

test('19. traceExtra override clear, workoutsSignature trace+override, DEFAULT_REF_MAX null, squat/bench redVl & 15 raw traces', () => {
  // 1. DEFAULT_REF_MAX ei ylikirjoita eksplisiittistä null-arvoa
  const appNull = loadApp({
    initialStorage: {
      gpath_vbt_settings_v1: JSON.stringify({ refMax: { deadlift: null, squat: null } })
    }
  });
  assert.equal(appNull.api.vbtSettings.refMax.deadlift, null, 'Explicit null refMax.deadlift must be preserved');
  assert.equal(appNull.api.vbtSettings.refMax.squat, null, 'Explicit null refMax.squat must be preserved');
  assert.deepEqual({ ...appNull.api.vbtSettings.refMax.bench }, { weight: 105, reps: 5 }, 'Missing bench refMax gets default');

  const { api, setNow } = loadApp();
  setNow(1700002000000);

  // 2. 80 Hz trace palauttaa täysimittaisen 3. noston, ja traceExtra-varoitus (kun repCountOverride < segments) poistuu korjauksella + workoutsSignature muuttuu tracesta & overridesta
  const s = {
    exercise: 'Maastaveto',
    weightKg: 130,
    targetReps: 3,
    reps: [makeRep(0.49, 44, { t: Date.now() - 4000 }), makeRep(0.45, 43, { t: Date.now() - 1000 })]
  };
  api.workouts = [{ date: '2026-11-24', sets: [s] }];
  api.lastSavedSetRef = s;
  api.currentReps = s.reps.map((r) => ({ ...r }));
  api.currentSetSaved = true;

  const sigBeforeTrace = api.workoutsSignature();
  for (const dv of buildSyntheticTracePackets([770, 710, 650], 60, 56)) {
    api.handleTraceNotification(dv);
  }
  const sigAfterTrace = api.workoutsSignature();
  assert.notEqual(sigAfterTrace, sigBeforeTrace, 'workoutsSignature must change when trace attaches');
  assert.equal(s.reps.length, 3, '80 Hz trace must auto-recover 3rd full-ROM deadlift rep');
  assert.equal(s.traceMeta.recovered, 1);
  assert.equal(api.lastTraceFailed, false);

  // Simuloidaan puuttuva toisto käsin alennetulla repCountOverridella -> varoitus näkyy ja poistuu korjauksella
  s.reps.pop();
  s.traceMeta.extraReps = 1;
  assert.equal(api.setRepCountOverride('2026-11-24', 0, 2), true);
  const aBeforeOvr = api.analyzeSet(s.reps, s.exercise, s.weightKg, { dateStr: '2026-11-24' });
  assert.ok(api.buildVerdict(aBeforeOvr, s.exercise, { traceMeta: s.traceMeta, count: api.setRepCount(s) }).includes('puuttuvaa'));
  assert.ok(api.buildShortRestFinding(aBeforeOvr, s.exercise, { traceMeta: s.traceMeta, count: api.setRepCount(s) }).text.includes('puuttuvaa'));
  assert.ok(api.buildSetAnalysisHTML(s, { showTraceStatus: true, allowRepDelete: true, dateStr: '2026-11-24' }).includes('puuttuvaa'));

  assert.equal(api.setRepCountOverride('2026-11-24', 0, 3), true);
  const sigAfterOvr = api.workoutsSignature();
  assert.notEqual(sigAfterOvr, sigAfterTrace, 'workoutsSignature must change on repCountOverride');
  assert.equal(api.lastTraceFailed, false, 'setRepCountOverride >= segments must clear lastTraceFailed');
  assert.equal(api.buildVerdict(aBeforeOvr, s.exercise, { traceMeta: s.traceMeta, count: api.setRepCount(s) }).includes('puuttuvaa'), false);
  const findingAfter = api.buildShortRestFinding(aBeforeOvr, s.exercise, { traceMeta: s.traceMeta, count: api.setRepCount(s) });
  assert.ok(!findingAfter || !findingAfter.text.includes('puuttuvaa'), 'buildShortRestFinding must clear traceExtra warning after repCountOverride');
  assert.equal(api.buildSetAnalysisHTML(s, { showTraceStatus: true, allowRepDelete: true, dateStr: '2026-11-24' }).includes('puuttuvaa'), false);

  // 3. Kyykky ja penkki redVl-ankkuroitu VL->RIR
  api.workouts = [];
  api.vbtSettings.goal = 'peaking';
  // Kyykky: redVl = 25, redVl*0.85 = 21.25%. VL = 18% (<21.25%, vaikka > peaking cutoff*1.1=11%) ei leikkaa RIR:ää <= 2
  const sqLowVl = api.analyzeSet([makeRep(0.65, 65), makeRep(0.59, 65), makeRep(0.533, 65)], 'Jalkakyykky', 120, { dateStr: '2026-11-24' });
  assert.ok(sqLowVl.rirEnd > 2, `Squat 18% VL (< 21.25% redVl*0.85) must not clamp RIR to <=2, got ${sqLowVl.rirEnd}`);
  // Kyykky VL = 22% (>= 21.25% ja < 25%) -> RIR = 2
  const sqMidVl = api.analyzeSet([makeRep(0.66, 65), makeRep(0.59, 65), makeRep(0.515, 65)], 'Jalkakyykky', 120, { dateStr: '2026-11-24' });
  assert.equal(sqMidVl.rirEnd, 2, `Squat 22% VL must clamp RIR to 2, got ${sqMidVl.rirEnd}`);
  // Kyykky VL = 26% (>= 25%) -> RIR <= 1
  const sqRedVl = api.analyzeSet([makeRep(0.66, 65), makeRep(0.57, 65), makeRep(0.488, 65)], 'Jalkakyykky', 120, { dateStr: '2026-11-24' });
  assert.ok(sqRedVl.rirEnd <= 1, `Squat 26% VL (>= redVl 25%) must clamp RIR to <=1, got ${sqRedVl.rirEnd}`);

  // Penkki: redVl = 28, redVl*0.85 = 23.8%. VL = 20% (<23.8%, vaikka > maxStrength cutoff*1.1=19.8%) ei leikkaa RIR:ää <= 2
  api.vbtSettings.goal = 'maxStrength';
  const bpLowVl = api.analyzeSet([makeRep(0.55, 29), makeRep(0.495, 29), makeRep(0.44, 29)], 'Penkkipunnerrus', 85, { dateStr: '2026-11-24' });
  assert.ok(bpLowVl.rirEnd > 2, `Bench 20% VL (< 23.8% redVl*0.85) must not clamp RIR to <=2, got ${bpLowVl.rirEnd}`);
  // Penkki VL = 25% (>= 23.8% ja < 28%) -> RIR = 2
  const bpMidVl = api.analyzeSet([makeRep(0.55, 29), makeRep(0.48, 29), makeRep(0.412, 29)], 'Penkkipunnerrus', 85, { dateStr: '2026-11-24' });
  assert.equal(bpMidVl.rirEnd, 2, `Bench 25% VL must clamp RIR to 2, got ${bpMidVl.rirEnd}`);
  // Penkki VL = 30% (>= 28%) -> RIR <= 1
  const bpRedVl = api.analyzeSet([makeRep(0.55, 29), makeRep(0.47, 29), makeRep(0.385, 29)], 'Penkkipunnerrus', 85, { dateStr: '2026-11-24' });
  assert.ok(bpRedVl.rirEnd <= 1, `Bench 30% VL (>= redVl 28%) must clamp RIR to <=1, got ${bpRedVl.rirEnd}`);

  // 4. recentRawTraces säilyttää >5 (15) sarjaa
  api.recentRawTraces.length = 0;
  const tracePkts = buildSyntheticTracePackets([700, 650], 60);
  for (let i = 0; i < 15; i++) {
    for (const dv of tracePkts) api.handleTraceNotification(dv);
  }
  assert.equal(api.recentRawTraces.length, 15, 'recentRawTraces must retain 15 sets (not cap at 5)');
  for (const dv of tracePkts) api.handleTraceNotification(dv);
  assert.equal(api.recentRawTraces.length, 15, 'recentRawTraces must cap at 15 sets');
});

test('20. Live BLE 0x02 fallback (0x01-0x01, 0x06, stopSet) & expanded diagnostics (BLE_DIAG_MAX=120)', async () => {
  const { api, els, sandbox, setNow, advanceMs } = loadApp();
  setNow(1700003000000);

  const pkt2 = (a, b) => ({ target: { value: new DataView(new Uint8Array([a, b]).buffer) } });
  const pkt5 = (type, floatVal) => {
    const buf = new ArrayBuffer(5);
    const dv = new DataView(buf);
    dv.setUint8(0, type);
    dv.setFloat32(1, floatVal, true);
    return { target: { value: dv } };
  };

  assert.equal(api.BLE_DIAG_MAX, 600);
  for (let i = 0; i < 610; i++) api.logBleDiag('test', `entry-${i}`);
  assert.equal(api.bleDiagLog.length, 600, 'bleDiagLog must cap at BLE_DIAG_MAX=600');
  api.bleDiagLog.length = 0;

  // dropped-inactive & trace-b1 & trace-truncated / trace-short
  api.setActive = false;
  api.zeroing = false;
  api.onNotification(pkt5(0x02, 500));
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'dropped-inactive'));

  const b1 = new ArrayBuffer(15);
  const b1dv = new DataView(b1);
  b1dv.setUint8(0, 0xb1); b1dv.setUint32(1, 0, true); b1dv.setUint32(5, 3500, true);
  b1dv.setUint16(9, 2, true); b1dv.setUint32(11, 280, true);
  api.handleTraceNotification(b1dv);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'trace-b1' && e.msg.includes('reps=2')));

  // trace-short
  const shortPkt = new ArrayBuffer(6 + 34 * 2);
  const shortDv = new DataView(shortPkt);
  shortDv.setUint8(0, 0xa4); shortDv.setUint16(1, 0, true); shortDv.setUint16(3, 1, true); shortDv.setUint8(5, 2);
  api.handleTraceNotification(shortDv);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'trace-short'));

  // trace-truncated
  const truncPkt = new ArrayBuffer(6 + 34 * 1);
  const truncDv = new DataView(truncPkt);
  truncDv.setUint8(0, 0xa4); truncDv.setUint16(1, 0, true); truncDv.setUint16(3, 1, true); truncDv.setUint8(5, 5);
  api.handleTraceNotification(truncDv);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'trace-truncated'));

  // Setup live set
  els.get('workoutDate').value = '2026-11-24';
  els.get('exerciseSelect').value = 'Maastaveto';
  els.get('weightInput').value = '120';
  els.get('targetRepsInput').value = '5';
  api.workouts = [];
  api.currentReps = [];
  api.currentSetSaved = false;
  api.lastSavedSetRef = null;
  api.activeSetMeta = api.snapshotCurrentSetMeta();
  api.setActive = true;
  api.setStartedAt = Date.now();
  api.lastBottomAt = 0;
  api.lastEccEndAt = 0;

  // Rep 1: 0x03 + 0x05 + 0x04 ilman 0x02 -> 0x01 0x01 triggeröi fallbackin repTimestamp = lastPacketAt
  advanceMs(2000);
  api.onNotification(pkt2(0x01, 0x01));
  advanceMs(300);
  api.onNotification(pkt5(0x03, 540));
  advanceMs(100);
  api.onNotification(pkt5(0x05, 420));
  advanceMs(50);
  api.onNotification(pkt5(0x04, 1400));
  const rep1LastPktAt = sandbox.Date.now();
  assert.equal(api.pendingRep.lastPacketAt, rep1LastPktAt);

  advanceMs(800);
  api.onNotification(pkt2(0x01, 0x03)); // bottom at rep1LastPktAt + 800
  const bottomAt = sandbox.Date.now();
  advanceMs(900);
  api.onNotification(pkt2(0x01, 0x01)); // Trigger 1: 0x01-0x01!

  assert.equal(api.currentReps.length, 1, '0x01 0x01 must commit pending Rep 1 fallback');
  assert.equal(api.currentReps[0].fallback02, true);
  assert.equal(api.currentReps[0].partial, undefined, 'Full 0x03+0x04+0x05 fallback must not be marked partial');
  assert.equal(api.currentReps[0].t, rep1LastPktAt, 'Fallback rep timestamp must use lastPacketAt to preserve next pauseMs');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'fallback-02-missing' && e.msg.includes('0x01-0x01')));

  // Rep 2: 0x03 + 0x05 (ilman 0x02 ja 0x04) -> 0x06 triggeröi fallbackin ennen loweringVelocity-liitosta
  advanceMs(400);
  api.onNotification(pkt5(0x03, 510));
  api.onNotification(pkt5(0x05, 410));
  advanceMs(400);
  api.onNotification(pkt5(0x06, 480)); // Trigger 2: 0x06!

  assert.equal(api.currentReps.length, 2, '0x06 must commit pending Rep 2 fallback');
  assert.equal(api.currentReps[1].fallback02, true);
  assert.equal(api.currentReps[1].partial, undefined, 'Fallback with rawRomCm > 0 must not be marked partial');
  assert.equal(api.currentReps[1].loweringVelocity, 0.48, '0x06 must attach loweringVelocity to the newly committed fallback rep');
  assert.equal(api.currentReps[1].pauseMs, sandbox.Date.now() - 800 - bottomAt, 'Rep 2 pauseMs preserved via Rep 1 lastPacketAt');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'fallback-02-missing' && e.msg.includes('0x06')));

  // Rep 3: pelkkä 0x05 (ei 0x02 eikä 0x03) -> commitPendingRepFallback palauttaa null ja loggaa odotetaan 80 Hz palautusta
  advanceMs(500);
  api.onNotification(pkt2(0x01, 0x01));
  api.onNotification(pkt5(0x05, 400));
  advanceMs(200);
  api.onNotification(pkt2(0x01, 0x01));
  assert.equal(api.currentReps.length, 2, 'Missing both 0x02 and 0x03 must not create ghost rep');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'fallback-02-missing' && e.msg.includes('odotetaan 80 Hz palautusta')));

  // Rep 4: pelkkä 0x03 (ilman 0x02/0x04/0x05) -> stopSetOnPin(true) triggeröi fallbackin (partial: true) ja tallentaa
  api.onNotification(pkt5(0x03, 470));
  await api.stopSetOnPin(true);
  assert.equal(api.currentReps.length, 3, 'stopSetOnPin must commit pending Rep 3 fallback');
  assert.equal(api.currentReps[2].fallback02, true);
  assert.equal(api.currentReps[2].partial, true, 'Fallback without ROM must be marked partial');
  assert.equal(api.workouts[0].sets[0].reps.length, 3);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'fallback-02-missing' && e.msg.includes('stopSet')));
});

test('21. 80 Hz trace: propAcc, power, loweringVelocity, fallback02 refinement, chronological recovery & noise rejection', () => {
  const { api, els, sandbox, setNow } = loadApp();
  setNow(1700004000000);

  // 1. analyzeTrace propAcc (firmware rows[k][7] vs aVert), power ja loweringVelocity (>= 10 cm)
  const rowsFw = [];
  const pushQ = (n) => { for (let i = 0; i < n; i++) rowsFw.push([12500, 0, 0, 0, 0, 2048, 2048, 0, 0]); };
  pushQ(30);
  for (let i = 0; i < 56; i++) {
    const v = Math.round(Math.sin(((i + 0.5) / 56) * Math.PI) * 800);
    rowsFw.push([12500, 0, 0, 0, 0, 2048, 2048, 2200, v]); // fw acc = 2.2 m/s^2
  }
  for (let i = 0; i < 40; i++) {
    const v = -Math.round(Math.sin(((i + 0.5) / 40) * Math.PI) * 550); // ~14 cm downward >= 10 cm
    rowsFw.push([12500, 0, 0, 0, 0, 2048, 2048, 0, v]);
  }
  pushQ(60);
  const taFw = api.analyzeTrace(rowsFw, 'Maastaveto', 120);
  assert.equal(taFw.reps.length, 1);
  assert.ok(taFw.reps[0].startSample >= 25 && taFw.reps[0].endSample > taFw.reps[0].startSample);
  assert.ok(Math.abs(taFw.reps[0].propAcc - 2.2) < 0.05, `Expected firmware propAcc ~2.2, got ${taFw.reps[0].propAcc}`);
  assert.ok(taFw.reps[0].power > 400, `Expected positive power for 120 kg, got ${taFw.reps[0].power}`);
  assert.ok(taFw.reps[0].loweringVelocity > 0.25 && taFw.reps[0].loweringVelocity < 0.50, `Expected loweringVelocity ~0.35, got ${taFw.reps[0].loweringVelocity}`);

  // 2. matchTraceReps lievä ROM-rangaistus (0.08 < 2*SKIP) suosii oikeaa ROM:ia saman nopeuden yli
  const mapRom = api.matchTraceReps(
    [{ mv: 0.50, romCm: 15 }, { mv: 0.50, romCm: 42 }],
    [{ meanVelocity: 0.50, rangeOfMotionCm: 42 }]
  );
  assert.equal(mapRom[0], 1, 'matchTraceReps must prefer matching ROM (42 cm) over short segment (15 cm)');

  // 3. attachTraceToRecentSet: fallback02 refine + keskimmäinen & viimeinen palautus kronologisessa järjestyksessä + kohinan hylkäys
  els.get('workoutDate').value = '2026-11-24';
  els.get('exerciseSelect').value = 'Maastaveto';
  els.get('weightInput').value = '130';
  els.get('targetRepsInput').value = '4';

  const tBase = sandbox.Date.now() - 12000;
  // Live-toistot: #1 fallback02, #2 puuttuu (keskellä), #3 normaali, #4 puuttuu (lopussa)
  const liveReps = [
    { meanVelocity: 0.55, propulsiveVelocity: 0.55, propulsiveAcceleration: 0, rangeOfMotionCm: 0, loweringVelocity: null, power: 0, t: tBase, pauseMs: null, fallback02: true, partial: true },
    { meanVelocity: 0.44, propulsiveVelocity: 0.45, propulsiveAcceleration: 1.4, rangeOfMotionCm: 38, loweringVelocity: null, power: 600, t: tBase + 3500, pauseMs: 800 }
  ];
  const savedSet = { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: liveReps.map((r) => ({ ...r })) };
  api.workouts = [{ date: '2026-11-24', sets: [savedSet] }];
  api.activeSetMeta = api.snapshotCurrentSetMeta();
  api.lastSavedSetRef = savedSet;
  api.currentReps = liveReps;
  api.currentSetSaved = true;

  // Rakennetaan 80 Hz trace: [Rep1 (mv~0.55, rom~41), Rep2 missed (mv~0.49, rom~36), Rep3 (mv~0.44, rom~32), lyhyt kohina (7 cm), Rep4 missed (mv~0.38, rom~29)]
  const rows = [];
  const pushQuiet = (n) => { for (let i = 0; i < n; i++) rows.push([12500, 0, 0, 0, 0, 0, 2048, 0, 0]); };
  const pushC = (n, peak) => { for (let i = 0; i < n; i++) rows.push([12500, 0, 0, 0, 0, 0, 2048, 0, Math.round(Math.sin(((i + 0.5) / n) * Math.PI) * peak)]); };
  const pushE = (n, peak) => { for (let i = 0; i < n; i++) rows.push([12500, 0, 0, 0, 0, 0, 2048, 0, -Math.round(Math.sin(((i + 0.5) / n) * Math.PI) * peak)]); };
  pushQuiet(30);
  pushC(60, 820); pushE(40, 500); pushQuiet(40); // Rep 1
  pushC(60, 730); pushE(40, 480); pushQuiet(40); // Rep 2 (missed middle)
  pushC(60, 650); pushE(40, 460); pushQuiet(40); // Rep 3
  pushC(36, 600); pushQuiet(30);                 // Kohina (~17 cm >= 12 cm, < 25 cm liftMinRom)
  pushC(64, 560); pushE(40, 440); pushQuiet(30); // Rep 4 (missed end)

  const b1 = new ArrayBuffer(15);
  const b1dv = new DataView(b1);
  b1dv.setUint8(0, 0xb1); b1dv.setUint32(1, 0, true); b1dv.setUint32(5, 6000, true);
  b1dv.setUint16(9, 5, true); b1dv.setUint32(11, rows.length, true);
  api.handleTraceNotification(b1dv);

  const perPkt = 23;
  const totalPkts = Math.ceil(rows.length / perPkt);
  for (let p = 0; p < totalPkts; p++) {
    const chunk = rows.slice(p * perPkt, (p + 1) * perPkt);
    const buf = new ArrayBuffer(6 + chunk.length * 34);
    const dv = new DataView(buf);
    dv.setUint8(0, 0xa4); dv.setUint16(1, p, true); dv.setUint16(3, totalPkts, true); dv.setUint8(5, chunk.length);
    chunk.forEach((row, idx) => {
      const o = 6 + idx * 34;
      dv.setUint16(o, row[0], true);
      for (let c = 0; c < 8; c++) dv.setInt32(o + 2 + c * 4, row[c + 1], true);
    });
    api.handleTraceNotification(dv);
  }

  assert.equal(savedSet.reps.length, 4, 'Must have 2 live + 2 recovered = 4 reps (noise rejected)');
  assert.equal(api.currentReps.length, 4, 'currentReps must also receive recovered reps in place');
  // Rep #1: refinedFromTrace
  assert.equal(savedSet.reps[0].refinedFromTrace, true);
  assert.equal(savedSet.reps[0].fallback02, undefined);
  assert.equal(savedSet.reps[0].partial, undefined);
  assert.ok(savedSet.reps[0].rangeOfMotionCm >= 30);
  assert.ok(savedSet.reps[0].loweringVelocity > 0.2);
  assert.ok(savedSet.reps[0].power > 100);
  // Rep #2: recovered middle rep, strictly between #1 and #3 in velocity & timestamp
  assert.equal(savedSet.reps[1].recoveredFromTrace, true);
  assert.ok(savedSet.reps[1].meanVelocity < savedSet.reps[0].meanVelocity && savedSet.reps[1].meanVelocity > savedSet.reps[2].meanVelocity);
  assert.ok(savedSet.reps[1].t > savedSet.reps[0].t && savedSet.reps[1].t < savedSet.reps[2].t, 'Middle recovered rep timestamp must be strictly chronological');
  // Rep #3: original live rep 2, filled loweringVelocity
  assert.equal(savedSet.reps[2].recoveredFromTrace, undefined);
  assert.ok(savedSet.reps[2].loweringVelocity > 0.2);
  // Rep #4: recovered end rep
  assert.equal(savedSet.reps[3].recoveredFromTrace, true);
  assert.ok(savedSet.reps[3].t > savedSet.reps[2].t);
  // traceMeta
  assert.equal(savedSet.traceMeta.recovered, 2);
  assert.equal(savedSet.traceMeta.segments, 4);
  assert.equal(savedSet.traceMeta.rawSegments, 5);
  assert.equal(savedSet.traceMeta.extraReps, 0);
  assert.equal(api.lastTraceFailed, false);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'trace-recovered'));

  // 📡 80 Hz badge näkyy buildSetAnalysisHTML, renderRestSummaryCard ja buildTraceSectionHTML
  const anaHtml = api.buildSetAnalysisHTML(savedSet, { dateStr: '2026-11-24', showTraceStatus: true });
  assert.ok(anaHtml.includes('📡 80 Hz'), 'buildSetAnalysisHTML must render 📡 80 Hz badge for recovered rep');
  api.renderLiveSet();
  assert.ok(els.get('repList').children.some((c) => c.innerHTML.includes('📡 80 Hz')), 'renderRestSummaryCard must render 📡 80 Hz badge');
  const setA = api.analyzeSet(savedSet.reps, 'Maastaveto', 130, { dateStr: '2026-11-24' });
  assert.ok(api.buildTraceSectionHTML(savedSet, setA).includes('📡'), 'buildTraceSectionHTML must mark recovered rep with 📡');
});

test('22. Movement-based auto-rezero at set start (0x04 -> 0x03) & traceBuf finalize before next set', async () => {
  const { api, els, timers, setNow, advanceMs } = loadApp();
  setNow(1700005000000);

  const pkt2 = (a, b) => ({ target: { value: new DataView(new Uint8Array([a, b]).buffer) } });
  const pkt5 = (type, floatVal) => {
    const buf = new ArrayBuffer(5);
    const dv = new DataView(buf);
    dv.setUint8(0, type);
    dv.setFloat32(1, floatVal, true);
    return { target: { value: dv } };
  };
  const drainTimers = async (promise, maxMs = 500) => {
    let done = false;
    const tracked = promise.then((v) => { done = true; return v; }, (e) => { done = true; throw e; });
    for (let i = 0; i < 60 && !done; i++) {
      for (const t of timers) {
        if (!t.cleared && t.ms <= maxMs) { t.cleared = true; t.fn(); }
      }
      await Promise.resolve();
    }
    return tracked;
  };

  const writtenBytes = [];
  const fakeChar = {
    async startNotifications() {},
    addEventListener() {},
    removeEventListener() {},
    async writeValue(arr) { writtenBytes.push(arr[0]); }
  };
  api.bleDevice = {
    gatt: {
      connected: true,
      async connect() {
        return { async getPrimaryService() { return { async getCharacteristic() { return fakeChar; } }; } };
      }
    }
  };

  els.get('workoutDate').value = '2026-11-24';
  els.get('exerciseSelect').value = 'Jalkakyykky';
  els.get('weightInput').value = '100';
  els.get('targetRepsInput').value = '3';

  await drainTimers(api.openGattSession());
  api.finishCalibrationAndActivate(api.activeSetToken);
  assert.equal(api.pinStarted, true);
  assert.equal(api.barMovedSinceZero, false);

  // Sarja #1 alkaa kun tanko EI ole liikkunut -> välitön aloitus ilman 0x04
  writtenBytes.length = 0;
  await drainTimers(api.startSetOnPin());
  assert.equal(api.setActive, true);
  assert.equal(api.zeroing, false);
  assert.equal(writtenBytes.includes(api.CMD_STOP), false, 'Stationary bar must start immediately without CMD_STOP');

  // Toisto tapahtuu -> barMovedSinceZero = true
  advanceMs(2000);
  api.onNotification(pkt2(0x01, 0x01));
  api.onNotification(pkt5(0x03, 600));
  api.onNotification(pkt5(0x05, 620));
  api.onNotification(pkt5(0x04, 1500));
  api.onNotification(pkt5(0x02, 580));
  assert.equal(api.barMovedSinceZero, true);

  // stopSetOnPin ei saa KOSKAAN lähettää CMD_STOP (0x04)
  writtenBytes.length = 0;
  await api.stopSetOnPin(true);
  assert.equal(writtenBytes.includes(api.CMD_STOP), false, 'stopSetOnPin must NEVER send CMD_STOP');
  assert.equal(api.workouts[0].sets.length, 1);

  // Jätetään osittainen 80 Hz traceBuf auki (>= 160 näytettä, viimeinen paketti puuttuu) ennen seuraavan sarjan aloitusta
  const tracePkts = buildSyntheticTracePackets([750], 60, 56);
  for (let i = 0; i < tracePkts.length - 1; i++) {
    api.handleTraceNotification(tracePkts[i]);
  }
  assert.ok(api.traceBuf && api.traceBuf.pkts.size === tracePkts.length - 2);

  // Sarja #2 alkaa kun barMovedSinceZero === true -> finalizeTrace + auto-rezero (0x04 -> 0x03)
  writtenBytes.length = 0;
  await drainTimers(api.startSetOnPin());
  assert.equal(api.traceBuf, null, 'startSetOnPin must finalize open traceBuf before clearing currentReps');
  assert.ok(api.workouts[0].sets[0].reps[0].trace, 'Finalized traceBuf must attach to Set #1 before clearing');
  assert.equal(api.zeroing, true);
  assert.deepEqual(writtenBytes, [api.CMD_STOP, api.CMD_START], 'Moved bar must trigger CMD_STOP -> CMD_START');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'auto-rezero'));

  api.finishCalibrationAndActivate(api.activeSetToken);
  assert.equal(api.setActive, true);
  assert.equal(api.barMovedSinceZero, false);

  // Myös kun !setActive ja !zeroing, 0x02..0x06 merkitsee barMovedSinceZero = true
  await api.stopSetOnPin(true);
  assert.equal(api.barMovedSinceZero, false);
  api.onNotification(pkt5(0x06, 450));
  assert.equal(api.barMovedSinceZero, true, '0x02..0x06 while !setActive && !zeroing must mark barMovedSinceZero');

  // rezeroPin & onDisconnected nollaavat barMovedSinceZero
  await drainTimers(api.rezeroPin());
  assert.equal(api.barMovedSinceZero, false);
  api.barMovedSinceZero = true;
  api.onDisconnected();
  assert.equal(api.barMovedSinceZero, false);
});

test('23. Vie raakadata CSV: saveCsvFile(), exportRawTracesCSV(), exportCSV() & #anaRawExportMsg', async () => {
  const { api, els, sandbox } = loadApp();
  api.renderVbtSettingsCard();
  const settingsEl = els.get('anaSettingsCard');
  const rawBtn = settingsEl.querySelector('#anaRawExport');
  const msgEl = settingsEl.querySelector('#anaRawExportMsg');
  assert.ok(rawBtn && msgEl, 'renderVbtSettingsCard must render #anaRawExport and #anaRawExportMsg');

  // 1. Tyhjä muisti -> 'Ei raakadataa'
  api.recentRawTraces.length = 0;
  await api.exportRawTracesCSV();
  assert.equal(msgEl.textContent, 'Ei raakadataa');

  // Lisätään 1 raakadata
  api.recentRawTraces.push({ receivedAt: 1700005000000, rows: [[12500, 1, 2, 3, 4, 5, 2048, 0, 500]] });

  // 2. showSaveFilePicker-polku -> 'Tallennettu!'
  let writtenBlob = null;
  let pickedName = '';
  sandbox.showSaveFilePicker = async (opts) => {
    pickedName = opts.suggestedName;
    return {
      async createWritable() {
        return {
          async write(b) { writtenBlob = b; },
          async close() {}
        };
      }
    };
  };
  await api.exportRawTracesCSV();
  assert.equal(msgEl.textContent, 'Tallennettu!');
  assert.ok(pickedName.startsWith('gpath_raw_'));
  assert.ok(writtenBlob && writtenBlob.parts[0].includes('trace,received_at,sample'));

  // 3. showSaveFilePicker AbortError -> 'Peruttu'
  sandbox.showSaveFilePicker = async () => { const e = new Error('cancel'); e.name = 'AbortError'; throw e; };
  await api.exportRawTracesCSV();
  assert.equal(msgEl.textContent, 'Peruttu');

  // 4. iOS navigator.share-polku -> 'Jaettu!' + File-olio
  delete sandbox.showSaveFilePicker;
  sandbox.navigator.userAgent = 'iPhone';
  let sharedFiles = null;
  sandbox.navigator.canShare = ({ files }) => files && files.length === 1;
  sandbox.navigator.share = async ({ files }) => { sharedFiles = files; };
  await api.exportRawTracesCSV();
  assert.equal(msgEl.textContent, 'Jaettu!');
  assert.ok(sharedFiles && sharedFiles[0] instanceof sandbox.File && sharedFiles[0].name.endsWith('.csv'));

  // 5. iOS share virhe -> 'Vienti epäonnistui'
  sandbox.navigator.share = async () => { throw new Error('share failed'); };
  await api.exportRawTracesCSV();
  assert.equal(msgEl.textContent, 'Vienti epäonnistui');

  // 6. Fallback <a download> + URL.revokeObjectURL (sekä exportRawTracesCSV että exportCSV)
  sandbox.navigator.userAgent = 'Windows';
  let revokedUrl = '';
  sandbox.URL.revokeObjectURL = (u) => { revokedUrl = u; };
  let clickedDownload = false;
  const origCreate = sandbox.document.createElement.bind(sandbox.document);
  sandbox.document.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === 'a') {
      const origDispatch = el.dispatch.bind(el);
      el.click = () => { clickedDownload = true; return origDispatch('click'); };
    }
    return el;
  };
  await api.exportRawTracesCSV();
  assert.equal(msgEl.textContent, 'Tallennettu!');
  assert.equal(clickedDownload, true);

  // exportCSV jakaa saman saveCsvFile-polun
  api.workouts = [{ date: '2026-11-24', sets: [{ exercise: 'Maastaveto', weightKg: 120, targetReps: 1, reps: [makeRep(0.5, 42)] }] }];
  clickedDownload = false;
  await api.exportCSV();
  assert.equal(clickedDownload, true);
  assert.equal(revokedUrl, '', 'revokeObjectURL runs in 1000ms timeout');
});

test('24. Drift anomaly guard (second pass + histClean), green start buttons & disconnectPin notice', async () => {
  const { api, els, timers } = loadApp();
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = [dl1029, dl1124];

  // 1. Drift anomaly guard: hidas eka toisto + lievästi venynyt ROM (<1.6x, >=1.35x) vs nopea seuraava toisto -> drift
  const aDrift2 = api.analyzeSet(
    [makeRep(0.28, 60), makeRep(0.52, 42)],
    'Maastaveto', 120, { dateStr: '2026-11-24' }
  );
  assert.equal(aDrift2.driftCount, 1);
  assert.equal(aDrift2.perRep[0].drift, true, 'Slow rep #1 with 1.43x inflated ROM vs fast rep #2 must be flagged drift');
  assert.equal(aDrift2.perRep[1].drift, false);
  assert.equal(aDrift2.vBest, 0.52);

  // TnG:ssä second pass ei merkitse driftiksi
  const aTng = api.analyzeSet(
    [makeRep(0.28, 60), makeRep(0.52, 42)],
    'Maastaveto', 120, { dateStr: '2026-11-24', touchAndGo: true }
  );
  assert.equal(aTng.driftCount, 0);

  // n >= 3 histClean & trimmed.length === 1 (ääriarvot siivotaan)
  const m3 = api.detectMergedReps(
    [makeRep(0.50, 42), makeRep(0.45, 90), makeRep(0.42, 95)],
    api.LIFT_ANALYSIS.deadlift, '2026-11-24', { touchAndGo: false }
  );
  assert.equal(m3[0], null);
  assert.equal(m3[1].drift, true);
  assert.equal(m3[2].drift, true);

  // 2. Vihreä "Aloita sarja" & done summary #resumeWorkoutBtn
  const fakeChar = {
    async startNotifications() {},
    addEventListener() {},
    removeEventListener() {},
    async writeValue() {}
  };
  api.bleDevice = { gatt: { connected: true, async disconnect() { this.connected = false; } } };
  api.dataChar = fakeChar;
  api.setActive = false;
  api.zeroing = false;
  api.bleConnecting = false;
  api.updateSetButton();
  const mainBtn = els.get('mainSetActionBtn');
  assert.equal(mainBtn.className, 'success main-action-btn');
  assert.ok(mainBtn.textContent.includes('ALOITA SARJA'));

  const drainTimers = async (promise) => {
    let done = false;
    const p = promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 60 && !done; i++) {
      for (const t of timers) { if (!t.cleared && t.ms <= 500) { t.cleared = true; t.fn(); } }
      await Promise.resolve();
    }
    return p;
  };
  api.currentReps = [];
  await drainTimers(api.finishWorkout());
  const resumeBtn = els.get('doneSummaryCard').querySelector('#resumeWorkoutBtn');
  assert.ok(resumeBtn && resumeBtn.classList.contains('success'), '#resumeWorkoutBtn must have class="success"');

  // 3. disconnectPin() katkaisee yhteyden: #rezeroStatusText jää piiloon, #statusText & #pinNoticeToast näyttävät katkaisuilmoituksen
  api.bleDevice.gatt.connected = true;
  api.dataChar = fakeChar;
  await drainTimers(api.disconnectPin());
  assert.equal(els.get('rezeroStatusText').classList.contains('hidden'), true, 'disconnectPin must keep #rezeroStatusText hidden');
  assert.equal(els.get('rezeroStatusText').textContent, '');
  assert.equal(els.get('statusText').textContent, 'Yhteys Gpath Pin -anturiin on katkaistu');
  assert.equal(els.get('pinNoticeToast').classList.contains('hidden'), false);
  assert.equal(els.get('pinNoticeToastText').textContent, 'Yhteys Gpath Pin -anturiin on katkaistu');

  // Uudelleenyhdistäminen nollaa disconnectedByUser:n
  api.bleDevice.gatt.connect = async () => ({ async getPrimaryService() { return { async getCharacteristic() { return fakeChar; } }; } });
  await drainTimers(api.openGattSession());
  assert.notEqual(els.get('statusText').textContent, 'Yhteys Gpath Pin -anturiin on katkaistu');
});

test('25. Gpath Pin V2 (fw-2.90.8+) BLE protocol: discovery, handshake, 0x60/0x61/0x65, 0xD2 fragments & calibration guard', async () => {
  const { api, els, sandbox, timers, setNow, advanceMs } = loadApp();
  setNow(1700001000000);

  const bootId = new Uint8Array([0xA8, 0x7A, 0xA7, 0x7C, 0xF1, 0x0E, 0x7D, 0xE7]);

  // 1. Unit checks: V2 command encoders & CRC32
  const cmd60 = api.v2EncodeStartSet(1, 0x40, bootId);
  assert.equal(cmd60.length, 14);
  assert.equal(cmd60[0], 0x60);
  assert.equal(new DataView(cmd60.buffer).getUint32(1, true), 1);
  assert.equal(cmd60[5], 0x40);
  assert.deepEqual(Array.from(cmd60.slice(6)), Array.from(bootId));

  const cmd61 = api.v2EncodeStopSet(2, 7, bootId);
  assert.equal(cmd61.length, 17);
  assert.equal(cmd61[0], 0x61);
  assert.equal(new DataView(cmd61.buffer).getUint32(1, true), 2);
  assert.equal(new DataView(cmd61.buffer).getUint32(5, true), 7);
  assert.deepEqual(Array.from(cmd61.slice(9)), Array.from(bootId));

  assert.equal(api.V2_BUILD_TAG, 'v2-r11');
  assert.equal(api.V2_CHR_RESULT_UUID, 'd8a1fb32-0f18-46ed-a6bd-1d807c8a1153', 'V2_CHR_RESULT_UUID must be d8a1fb32 (0xD2 Results Stream)');
  assert.equal(api.V2_CHR_SAMPLES_UUID, '58e5c291-a7b2-4f17-9289-5e6b21db742e', 'V2_CHR_SAMPLES_UUID must be 58e5c291 (0xD0 Samples Stream)');
  assert.equal(api.V2_CMD_ACK_RESULT, 0x65);
  assert.equal(api.V2_APP_CTX_IDLE, 0x01);
  assert.equal(api.V2_APP_CTX_WORKOUT, 0x03);
  assert.deepEqual(Array.from(api.V2_START_MODE_FLAGS), [0x80, 0x00, 0x40], '0x80 compact mode must be tried first');

  const ack65 = api.v2EncodeAckResult(7, 3, 0xAF60DFA4);
  assert.equal(ack65.length, 13, '0x65 Result ACK must be exactly 13 bytes');
  assert.equal(ack65[0], 0x65);
  assert.equal(new DataView(ack65.buffer).getUint32(1, true), 7);
  assert.equal(new DataView(ack65.buffer).getUint32(5, true), 3);
  assert.equal(new DataView(ack65.buffer).getUint32(9, true), 0xAF60DFA4);

  // Real 2026-12-02 20:31:43 fw-2.90.8 128-byte kind=2 record (flags=0x0002 -> unqualified sub-50mm noise: 29.3 mm/s, 23.8 mm!)
  const realHex203143 = '4750563202020200f8dad48bbb674d670100000003000000010000000000000001000000010000000000000000000000481d0e00000000001c831a000000000016b2ea41d4991742b1b0be4100000000000000000000484201000000020405007e892000000000000000000000000000000000000000000000000000a4df60af';
  const realRecBytes = Uint8Array.from(realHex203143.match(/../g).map((x) => parseInt(x, 16)));
  const realParsed = api.v2ParseResultRecord(realRecBytes);
  assert.ok(realParsed, 'Real fw-2.90.8 kind=2 raw record must pass CRC32 and parse');
  assert.equal(realParsed.kind, 2);
  assert.equal(realParsed.flags, 0x0002);
  assert.equal(realParsed.validBit, false, 'flags=0x0002 (bit 0 == 0) is unqualified noise and must have validBit=false');
  assert.equal(realParsed.sessionId, 1);
  assert.equal(realParsed.recSeq, 3);
  assert.equal(realParsed.crc32, 0xAF60DFA4);
  assert.equal(realParsed.phase, 2);
  assert.ok(Math.abs(realParsed.meanVel - 0.029337) < 1e-4, `Expected meanVel ~0.0293 m/s (29.3 mm/s), got ${realParsed.meanVel}`);
  assert.ok(Math.abs(realParsed.peakVel - 0.037900) < 1e-4, `Expected peakVel ~0.0379 m/s (37.9 mm/s), got ${realParsed.peakVel}`);
  assert.ok(Math.abs(realParsed.romCm - 2.3836) < 1e-2, `Expected romCm ~2.38 cm (23.8 mm), got ${realParsed.romCm}`);

  // Build synthetic 128-byte GPV2 record with valid CRC32 (official libapp.so units: mm/s, mm, mm/s², flags bit 0 = qualified)
  function buildV2Result({ kind = 2, flags = 1, sessionId = 7, setId = null, recSeq = 1, segmentId = 1, phaseId = 1, e4SetId = 1, fwRepCount = 1, startUs = 1000000, endUs = 1500000, meanVelMmS = 620, peakVelMmS = 780, romMm = 480, propVelMmS = 660, propAccMmS2 = 2400, phase = 1, subKind = 1, setEvent = 0 }) {
    const sid = setId !== null ? setId : sessionId;
    const rec = new Uint8Array(128);
    const dv = new DataView(rec.buffer);
    rec[0] = 0x47; rec[1] = 0x50; rec[2] = 0x56; rec[3] = 0x32;
    rec[4] = 2;
    rec[5] = kind;
    dv.setUint16(6, flags, true);
    rec.set(bootId, 8);
    dv.setUint32(0x10, sid, true);
    dv.setUint32(0x14, recSeq, true);
    dv.setUint32(0x18, 1, true); // operationId lo
    dv.setUint32(0x20, segmentId, true);
    dv.setUint32(0x24, phaseId, true);
    dv.setUint32(0x28, e4SetId, true);
    dv.setUint32(0x2C, fwRepCount, true);
    dv.setUint32(0x30, startUs >>> 0, true);
    dv.setUint32(0x34, Math.floor(startUs / 4294967296), true);
    dv.setUint32(0x38, endUs >>> 0, true);
    dv.setUint32(0x3C, Math.floor(endUs / 4294967296), true);
    dv.setFloat32(0x40, meanVelMmS, true);
    dv.setFloat32(0x44, peakVelMmS, true);
    dv.setFloat32(0x48, romMm, true);
    dv.setFloat32(0x4C, propVelMmS, true);
    dv.setFloat32(0x68, propAccMmS2, true);
    rec[0x5C] = phase;
    rec[0x5D] = 0;
    rec[0x5E] = subKind;
    rec[0x5F] = setEvent;
    dv.setUint32(124, api.v2Crc32(rec, 124), true);
    return rec;
  }

  function fragmentD2(seq, rec128, chunkSize = 50) {
    const frags = [];
    for (let off = 0; off < rec128.length; off += chunkSize) {
      const slice = rec128.slice(off, Math.min(rec128.length, off + chunkSize));
      const f = new Uint8Array(8 + slice.length);
      const dv = new DataView(f.buffer);
      f[0] = 0xD2; f[1] = 0x02;
      dv.setUint32(2, seq, true);
      dv.setUint16(6, off, true);
      f.set(slice, 8);
      frags.push(new DataView(f.buffer));
    }
    return frags;
  }

  // 2. Mock full V2 GATT device (disjoint from V1 SERVICE_UUID)
  const makeChar = (initialBytes = null, onWrite = null) => {
    const listeners = [];
    return {
      _listeners: listeners,
      addEventListener(type, fn) { if (type === 'characteristicvaluechanged') listeners.push(fn); },
      removeEventListener(type, fn) {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      },
      async startNotifications() {},
      async readValue() {
        const b = initialBytes ? new Uint8Array(initialBytes) : new Uint8Array(0);
        return new DataView(b.buffer);
      },
      async writeValueWithResponse(val) { if (onWrite) await onWrite(new Uint8Array(val)); },
      emit(bytes) {
        const dv = bytes instanceof DataView ? bytes : new DataView(new Uint8Array(bytes).buffer);
        listeners.slice().forEach((fn) => fn({ target: { value: dv } }));
      }
    };
  };

  const writes = [];
  let startBehavior = 'cal_required'; // first test E0 60 06, then 0x80->EB+E4
  let cmdChar, sessChar, setChar, resultChar, samplesChar;
  let mockEbState = 0;
  let mockEbSessId = 0;
  let mockEbLastReq = 10;

  const capsBytes = new Uint8Array([0xEA, 0x02, 0x02, 0x08, ...bootId, 0xFF, 0x03, 0x00, 0x00, 0x02, 0x01, 0x02, 0x02]);
  const powerBytes = new Uint8Array([0xEC, 0x01, 0x11, 0x42, 0xF1, 0x0E, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const sessBytes = new Uint8Array([0xE1, 0x02, 0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01, 0, 0]);
  const calibBytes = new Uint8Array([0xE2, 0x01, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0x06, 0, 0, 0, 0x01, 0, 0]);
  const initSetBytes = new Uint8Array(20); initSetBytes[0] = 0xE4; initSetBytes[1] = 0x01;
  const makeEbPkt = (state, sid, lastReq, lastSeq = 0, pending = 0) => {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xEB; b[1] = 0x02; b[2] = state;
    dv.setUint32(4, sid, true); dv.setUint32(8, lastReq, true);
    dv.setUint32(12, lastSeq, true); dv.setUint16(16, pending, true);
    return b;
  };

  cmdChar = makeChar(sessBytes, async (bytes) => {
    writes.push(Array.from(bytes));
    const op = bytes[0];
    if (op === 0x06) {
      queueMicrotask(() => cmdChar.emit([0x86]));
    } else if (op === 0x69) {
      queueMicrotask(() => cmdChar.emit([0xE5, 0x01, bytes[1], 0x03, 0x60, 0xEA, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    } else if (op === 0x64) {
      queueMicrotask(() => cmdChar.emit(makeEbPkt(mockEbState, mockEbSessId, mockEbLastReq)));
    } else if (op === 0x61) {
      mockEbState = 8; // complete
      mockEbLastReq = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1, true);
      const idleE4 = new Uint8Array(20);
      idleE4[0] = 0xE4; idleE4[1] = 0x01; idleE4[2] = 0x00;
      const idleE1 = new Uint8Array(sessBytes);
      idleE1[4] = 0x00;
      queueMicrotask(() => { cmdChar.emit(makeEbPkt(8, mockEbSessId, mockEbLastReq)); setChar.emit(idleE4); sessChar.emit(idleE1); });
    } else if (op === 0x60) {
      const reqId = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1, true);
      if (startBehavior === 'cal_required') {
        queueMicrotask(() => cmdChar.emit([0xE0, 0x60, 0x06]));
      } else if (startBehavior === 'busy_80' && bytes[5] === 0x80) {
        queueMicrotask(() => cmdChar.emit([0xE0, 0x60, 0x03]));
      } else if (startBehavior === 'slow_start') {
        mockEbState = 2; mockEbSessId = 8; mockEbLastReq = reqId;
        const e4 = new Uint8Array(20);
        e4[0] = 0xE4; e4[1] = 0x01; e4[2] = 0x03;
        new DataView(e4.buffer).setUint32(4, 8, true);
        sandbox.setTimeout(() => { cmdChar.emit(makeEbPkt(2, 8, reqId)); setChar.emit(e4); }, 3500);
      } else {
        const sid = startBehavior === 'session_9' ? 9 : 7;
        mockEbState = 2; mockEbSessId = sid; mockEbLastReq = reqId;
        const e4 = new Uint8Array(20);
        const dv = new DataView(e4.buffer);
        e4[0] = 0xE4; e4[1] = 0x01; e4[2] = 0x02;
        dv.setUint32(4, sid, true);
        queueMicrotask(() => { cmdChar.emit(makeEbPkt(2, sid, reqId)); setChar.emit(e4); });
      }
    }
  });
  sessChar = makeChar(sessBytes);
  setChar = makeChar(initSetBytes);
  resultChar = makeChar();
  samplesChar = makeChar();
  const charMap = new Map([
    [api.V2_CHR_CMD_UUID, cmdChar],
    [api.V2_CHR_CAPS_UUID, makeChar(capsBytes)],
    [api.V2_CHR_SESSION_UUID, sessChar],
    [api.V2_CHR_CALIB_UUID, makeChar(calibBytes)],
    [api.V2_CHR_SET_UUID, setChar],
    [api.V2_CHR_POWER_UUID, makeChar(powerBytes)],
    [api.V2_CHR_RESULT_UUID, resultChar],
    [api.V2_CHR_SAMPLES_UUID, samplesChar]
  ]);

  let requestedOpts = null;
  const mockV2Device = {
    name: 'GPATH_Sensor',
    addEventListener() {},
    removeEventListener() {},
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return {
          async getPrimaryService(uuid) {
            if (uuid === api.V2_SERVICE_UUID) {
              return {
                async getCharacteristic(cuuid) {
                  if (!charMap.has(cuuid)) throw new Error('NotFound ' + cuuid);
                  return charMap.get(cuuid);
                }
              };
            }
            const err = new Error('No Services matching UUID ' + uuid);
            err.name = 'NotFoundError';
            throw err;
          }
        };
      },
      disconnect() { this.connected = false; }
    }
  };
  sandbox.navigator.bluetooth = {
    async requestDevice(opts) { requestedOpts = opts; return mockV2Device; }
  };

  // Connect via connectPin() -> verifies Bluefy requestDevice filters & V2 handshake
  await api.connectPin();
  assert.ok(requestedOpts.filters.some((f) => f.services && f.services.includes(api.V2_SERVICE_UUID)), 'requestDevice must include V2_SERVICE_UUID in filters');
  assert.ok(requestedOpts.optionalServices.includes(api.V2_SERVICE_UUID), 'optionalServices must include V2_SERVICE_UUID');
  assert.equal(api.pinProtocolVersion, 2);
  assert.equal(resultChar._listeners.length, 1, 'Must subscribe to resultChar (d8a1fb32-... = 0xD2 Results Stream)');
  assert.equal(samplesChar._listeners.length, 0, 'Must NOT subscribe to unused samplesChar (58e5c291-... = 0xD0 Samples Stream)');
  assert.deepEqual(Array.from(api.v2BootId), Array.from(bootId));
  assert.equal(els.get('batteryText').textContent, '• 66%');
  assert.equal(api.zeroing, false, 'V2 connect must be ready immediately without V1 3s zeroing');
  assert.ok(writes.some((w) => w.length === 1 && w[0] === 0x06), 'Must send 0x06 wake handshake');
  assert.ok(writes.some((w) => w.length === 2 && w[0] === 0x69 && w[1] === 0x03), 'Must send 0x69 0x03 workoutFg app context');
  assert.ok(writes.some((w) => w.length === 1 && w[0] === 0x64), 'Must prime 0xEB session status with 0x64 on connect');

  // 3. Start set when Pin replies E0 60 06 -> calibration required notice, set does NOT activate
  els.get('exerciseSelect').value = 'Penkkipunnerrus';
  els.get('weightInput').value = '100';
  els.get('targetRepsInput').value = '5';
  els.get('workoutDate').value = '2026-11-29';
  await api.startSetOnPin();
  assert.equal(api.setActive, false, 'E0 60 06 must abort set start');
  assert.ok(els.get('pinNoticeToastText').textContent.includes('6-sivukalibroinnin'), 'Must show Finnish calibration notice');

  // 4. Start set uses mode 0x80 FIRST and syncs reqId > 0xEB[8..11] (10) -> EB+E4 sessionId=7!
  startBehavior = 'normal';
  writes.length = 0;
  await api.startSetOnPin();
  assert.equal(api.setActive, true);
  assert.equal(api.v2ActiveSessionId, 7);
  assert.equal(api.v2ActiveSetId, 7);
  const start60 = writes.find((w) => w[0] === 0x60);
  assert.ok(start60 && start60[5] === 0x80, 'Must start directly with mode 0x80 (no wasted 0x40)');
  assert.ok(new DataView(new Uint8Array(start60).buffer).getUint32(1, true) > 10, '0x60 requestId must be strictly > 0xEB lastRequestId (10)');

  // 5. Stream fragmented 0xD2 Rep #1 on resultChar (d8a1fb32), verify exact 13 B 0x65 ACK with CRC32, dedup, eccentric & Rep #2!
  writes.length = 0;
  const rep1Conc = buildV2Result({ kind: 2, flags: 1, sessionId: 7, recSeq: 1, segmentId: 1, startUs: 1_000_000, endUs: 1_600_000, meanVelMmS: 620, romMm: 480, propVelMmS: 660, propAccMmS2: 2400, phase: 1, subKind: 1 });
  const rep1Crc = new DataView(rep1Conc.buffer).getUint32(124, true);
  for (const frag of fragmentD2(1, rep1Conc, 50)) resultChar.emit(frag);
  // Retransmit exact same record -> must be deduplicated for reps (still ACKed)!
  for (const frag of fragmentD2(1, rep1Conc, 50)) resultChar.emit(frag);
  await Promise.resolve();
  assert.equal(api.currentReps.length, 1, 'Rep #1 must be recorded once (deduplicated)');
  assert.ok(Math.abs(api.currentReps[0].meanVelocity - 0.62) < 1e-3);
  assert.ok(Math.abs(api.currentReps[0].rangeOfMotionCm - 48.0) < 1e-2);
  assert.ok(Math.abs(api.currentReps[0].propulsiveVelocity - 0.66) < 1e-3);
  assert.ok(Math.abs(api.currentReps[0].propulsiveAcceleration - 2.4) < 1e-2);
  const ackW = writes.find((w) => w[0] === 0x65);
  assert.ok(ackW && ackW.length === 13, 'Must ACK 0xD2 with exact 13-byte 0x65 command');
  const ackDv = new DataView(new Uint8Array(ackW).buffer);
  assert.equal(ackDv.getUint32(1, true), 7, '0x65[1..4] must be sessionId');
  assert.equal(ackDv.getUint32(5, true), 1, '0x65[5..8] must be resultId');
  assert.equal(ackDv.getUint32(9, true), rep1Crc, '0x65[9..12] must be GPV2 CRC32');

  const rep1Ecc = buildV2Result({ kind: 2, flags: 1, sessionId: 7, recSeq: 2, segmentId: 1, startUs: 1_700_000, endUs: 2_500_000, meanVelMmS: 380, romMm: 480, propVelMmS: 0, propAccMmS2: 0, phase: 2, subKind: 0 });
  for (const frag of fragmentD2(2, rep1Ecc, 64)) resultChar.emit(frag);
  assert.ok(Math.abs(api.currentReps[0].loweringVelocity - 0.38) < 1e-3);

  advanceMs(1500);
  const rep2Conc = buildV2Result({ kind: 2, flags: 1, sessionId: 7, recSeq: 3, segmentId: 2, startUs: 3_000_000, endUs: 3_650_000, meanVelMmS: 560, romMm: 470, propVelMmS: 590, propAccMmS2: 1900, phase: 1, subKind: 1 });
  for (const frag of fragmentD2(3, rep2Conc, 40)) resultChar.emit(frag);
  assert.equal(api.currentReps.length, 2);
  assert.equal(api.currentReps[1].pauseMs, 500, 'Rep #2 pauseMs must reflect exact 500ms gap between eccEndUs (2.5s) and concStartUs (3.0s)');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-rec-raw' && e.msg.startsWith('kind=2 ph=1 ')), 'Must log raw hex for kind=2 ph=1');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-rec-raw' && e.msg.startsWith('kind=2 ph=2 ')), 'Must log raw hex for kind=2 ph=2');

  // Unqualified noise record (real 20:31:43 flags=0x0002) is ACKed with 0x65 (sessionId=1, resultId=3, crc32=0xAF60DFA4) but NOT counted as a rep
  for (let k = 0; k < 30; k++) await Promise.resolve();
  writes.length = 0;
  for (const frag of fragmentD2(3, realRecBytes, 128)) resultChar.emit(frag);
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.currentReps.length, 2, 'Unqualified flags=0x0002 noise must NOT become a rep');
  const noiseAck = writes.find((w) => w.length === 13 && w[0] === 0x65);
  assert.ok(noiseAck, 'Unqualified CRC-valid record must still be ACKed with 0x65');
  const noiseAckDv = new DataView(new Uint8Array(noiseAck).buffer);
  assert.equal(noiseAckDv.getUint32(1, true), 1);
  assert.equal(noiseAckDv.getUint32(5, true), 3);
  assert.equal(noiseAckDv.getUint32(9, true), 0xAF60DFA4);

  // 6. Stop set -> keeps workout session untouched (NO 0x6C, NO 0x61!), saves set;
  //    then explicit v2StopSetCommand sends 17-byte 0x61 with sessionId=7
  writes.length = 0;
  const drainAllTimers = async (promise) => {
    let done = false;
    const p = promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 400 && !done; i++) {
      for (let k = 0; k < 30; k++) await Promise.resolve();
      const pending = timers.filter((t) => !t.cleared).sort((a, b) => a.ms - b.ms);
      if (pending.length) { pending[0].cleared = true; pending[0].fn(); }
    }
    return p;
  };
  await drainAllTimers(api.stopSetOnPin(true));
  assert.equal(api.setActive, false);
  assert.equal(api.v2ActiveSessionId, 7, 'stopSetOnPin must keep workout-level 0x60 session alive');
  assert.ok(!writes.some((w) => w[0] === 0x6C), 'stopSetOnPin must NOT send 0x6C (drops E4 to state=0x00)');
  assert.ok(!writes.some((w) => w[0] === 0x61), 'stopSetOnPin must NOT send 0x61 Stop Session between sets');
  assert.equal(api.currentSetSaved, true);

  writes.length = 0;
  await drainAllTimers(api.v2StopSetCommand());
  assert.equal(api.v2ActiveSessionId, 0);
  assert.ok(writes.some((w) => w.length === 17 && w[0] === 0x61 && w[5] === 7), 'v2StopSetCommand must send 0x61 with sessionId=7');

  // 6b. Persistent E0 60 03 (busy) in mode 0x80 -> retries, escalation (0x64, 0x69 0x01), then mode 0x00
  startBehavior = 'busy_80';
  writes.length = 0;
  await drainAllTimers(api.startSetOnPin());
  assert.equal(api.setActive, true, 'Persistent busy in 0x80 must fall back to mode 0x00 and start the set');
  assert.equal(writes.filter((w) => w[0] === 0x60 && w[5] === 0x80).length, 4, 'Mode 0x80: first try + 3 busy retries');
  assert.ok(writes.some((w) => w.length === 1 && w[0] === 0x64), 'Busy escalation must query session status (0x64)');
  assert.ok(writes.some((w) => w.length === 2 && w[0] === 0x69 && w[1] === 0x01), 'Busy escalation must reset app context to idleFg (0x01)');
  assert.ok(writes.some((w) => w[0] === 0x60 && w[5] === 0x00), 'Must try mode 0x00 after persistent busy');
  await drainAllTimers(api.stopSetOnPin(true));
  await drainAllTimers(api.v2StopSetCommand());

  // 6c. Slow start reply (3.5 s zeroing, new sessionId=8, E4 state 0x03) must still start the set
  startBehavior = 'slow_start';
  await drainAllTimers(api.startSetOnPin());
  assert.equal(api.setActive, true, 'Start reply after 3.5 s must be accepted (wait is 6 s)');
  assert.equal(api.v2ActiveSessionId, 8);
  assert.equal(api.v2ActiveSetId, 8);
  await drainAllTimers(api.stopSetOnPin(true));
  await drainAllTimers(api.v2StopSetCommand());

  // 6d. Session-based backlog filtering: old session (sessionId=7) record is ACKed with 0x65 (drains queue) and NOT counted as a rep in session 9!
  startBehavior = 'session_9';
  await drainAllTimers(api.startSetOnPin());
  assert.equal(api.setActive, true);
  assert.equal(api.v2ActiveSessionId, 9);
  const repsBefore = api.currentReps.length;
  writes.length = 0;
  const oldRec = buildV2Result({ kind: 2, flags: 1, sessionId: 7, recSeq: 25, segmentId: 1, startUs: 1_000_000, endUs: 1_600_000, meanVelMmS: 600, romMm: 480, propVelMmS: 640, propAccMmS2: 2000, phase: 1, subKind: 1 });
  for (const frag of fragmentD2(25, oldRec, 60)) resultChar.emit(frag);
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.currentReps.length, repsBefore, 'Record from prior session (7 != 9) must NOT become a rep');
  assert.ok(writes.some((w) => w.length === 13 && w[0] === 0x65 && w[1] === 7 && w[5] === 25), 'Old session record must still be ACKed with 13 B 0x65');
  // New record in active session 9 counts as a rep and is ACKed with 0x65
  writes.length = 0;
  const newRec = buildV2Result({ kind: 2, flags: 1, sessionId: 9, recSeq: 1, segmentId: 1, startUs: 5_000_000, endUs: 5_600_000, meanVelMmS: 580, romMm: 470, propVelMmS: 610, propAccMmS2: 1900, phase: 1, subKind: 1 });
  for (const frag of fragmentD2(1, newRec, 60)) resultChar.emit(frag);
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.currentReps.length, repsBefore + 1, 'Record in active session 9 must count as a rep');
  assert.ok(writes.some((w) => w.length === 13 && w[0] === 0x65 && w[1] === 9 && w[5] === 1), 'Active session record must be ACKed with 13 B 0x65');
  await drainAllTimers(api.stopSetOnPin(true));

  // 7. Disconnect -> sends 0x69 0x01 idleFg release
  const drainTimers = async (promise) => {
    let done = false;
    const p = promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 60 && !done; i++) {
      for (const t of timers) { if (!t.cleared && t.ms <= 500) { t.cleared = true; t.fn(); } }
      await Promise.resolve();
    }
    return p;
  };
  await drainTimers(api.disconnectPin());
  assert.ok(writes.some((w) => w.length === 2 && w[0] === 0x69 && w[1] === 0x01), 'disconnectPin must release V2 workout context to idleFg (0x69 0x01)');
});

test('26. Anchor warmup guard (2026-11-29 Set #3), light-day +1 set priority & last-work-set-only "+1 toisto"', () => {
  const { api, els } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  api.vbtSettings.goal = 'baseStrength';
  els.get('workoutDate').value = '2026-11-29';

  // 2026-11-29 Jalkakyykky CSV-sarjat (#1 80kg, #2 100kg, #3 120kg ankkurisarja, #4-#7 132.5kg työsarjat)
  const sets1129 = [
    { exercise: 'Jalkakyykky', weightKg: 80.0, targetReps: 5, reps: [
      makeRep(0.758, 67.4), makeRep(0.773, 67.7), makeRep(0.752, 66.8), makeRep(0.819, 66.6), makeRep(0.770, 67.4)
    ] },
    { exercise: 'Jalkakyykky', weightKg: 100.0, targetReps: 5, reps: [
      makeRep(0.661, 64.5), makeRep(0.637, 63.0), makeRep(0.645, 63.7, { stick: 0.719 }), makeRep(0.679, 64.5), makeRep(0.687, 65.4, { stick: 0.722 })
    ] },
    { exercise: 'Jalkakyykky', weightKg: 120.0, targetReps: 3, reps: [
      makeRep(0.552, 65.7), makeRep(0.551, 63.4, { stick: 0.515 }), makeRep(0.526, 63.9, { stick: 0.471 })
    ] },
    { exercise: 'Jalkakyykky', weightKg: 132.5, targetReps: 3, reps: [
      makeRep(0.516, 69.8, { stick: 0.477 }), makeRep(0.493, 63.5, { stick: 0.413 }), makeRep(0.427, 63.6, { stick: 0.309 })
    ] },
    { exercise: 'Jalkakyykky', weightKg: 132.5, targetReps: 3, reps: [
      makeRep(0.512, 67.3, { stick: 0.464 }), makeRep(0.516, 67.8, { stick: 0.418 }), makeRep(0.440, 66.2, { stick: 0.315 })
    ] },
    { exercise: 'Jalkakyykky', weightKg: 132.5, targetReps: 2, reps: [
      makeRep(0.488, 68.4, { stick: 0.347 }), makeRep(0.457, 67.4, { stick: 0.329 }), makeRep(0.486, 76.1)
    ] },
    { exercise: 'Jalkakyykky', weightKg: 132.5, targetReps: 2, reps: [
      makeRep(0.527, 68.6, { stick: 0.443 }), makeRep(0.488, 67.9, { stick: 0.367 }), makeRep(0.537, 82.1, { stick: 0.400 }), makeRep(0.481, 77.0, { stick: 0.328 })
    ] }
  ];

  // 1. Lämmittelysarja #2 (100 kg, ~62 %, isWarmup) EI saa kelvata ankkurisarjaksi
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: sets1129.slice(0, 2) }];
  const planBeforeSet3 = api.computeDailyPlan('Jalkakyykky', '2026-11-29');
  assert.equal(planBeforeSet3.stage, 'needRef', '100 kg (<65% warmup) must not satisfy anchor/ref set');
  assert.equal(api.isReferenceSetContext('Jalkakyykky', '2026-11-29'), true);

  // 2. Sarja #3 (120 kg x 3) on ankkurisarja -> "+1 toisto" EI saa laueta
  api.activeSetMeta = { exercise: 'Jalkakyykky', weightKg: 120 };
  api.currentReps = sets1129[2].reps;
  assert.equal(api.liveExtraRepHint(3), null, 'Set #3 (120 kg anchor/warmup) must never prompt +1 rep');

  // Ankkurisarjan #3 jälkeen suunnitelma aktivoituu
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: sets1129.slice(0, 3) }];
  const planAfterSet3 = api.computeDailyPlan('Jalkakyykky', '2026-11-29');
  assert.equal(planAfterSet3.stage, 'plan');
  assert.equal(planAfterSet3.ref.set.weightKg, 120);

  // 3. Työsarja #6 (3/4, remainingSets=2) on kevyt (VL 0.4 %, RIR 4): kesken treenin sallitaan "+1 toisto" kun RIR >= 4 ja VL < 0.5*raja
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: sets1129.slice(0, 5) }];
  const ctxSet6 = api.extraRepSetContext('Jalkakyykky', '2026-11-29', 132.5);
  assert.equal(ctxSet6.isWorkSet, true);
  assert.equal(ctxSet6.isLastWorkSet, false, 'Set #6 (2 remaining sets) must not be marked as last work set');
  api.activeSetMeta = { exercise: 'Jalkakyykky', weightKg: 132.5 };
  api.currentReps = sets1129[5].reps;
  assert.ok(api.liveExtraRepHint(2), 'Set #6 with VL 0.4% and RIR 4 must prompt +1 rep mid-session');
  // Jos RIR on kesken treenin vain 3 (ei >=4), "+1 toisto" ei laukea ennen viimeistä työsarjaa
  api.currentReps = [makeRep(0.455, 67, { stick: 0.410 }), makeRep(0.445, 67, { stick: 0.395 })];
  assert.equal(api.liveExtraRepHint(2), null, 'Mid-session set with RIR 3 must not prompt +1 rep');

  // 4. Työsarja #7 (4/4, remainingSets=1) ON viimeinen työsarja -> "+1 toisto" on sallittu kevyellä sarjalla (myös RIR 3)
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: sets1129.slice(0, 6) }];
  const ctxSet7 = api.extraRepSetContext('Jalkakyykky', '2026-11-29', 132.5);
  assert.equal(ctxSet7.isWorkSet, true);
  assert.equal(ctxSet7.isLastWorkSet, true, 'Set #7 (remainingSets=1) must be recognized as last work set');
  api.activeSetMeta = { exercise: 'Jalkakyykky', weightKg: 132.5 };
  api.currentReps = [makeRep(0.550, 67), makeRep(0.545, 67), makeRep(0.535, 67)];
  assert.ok(api.liveExtraRepHint(3), 'Light last work set must allow +1 rep cue');

  // 5. Kun päivän kaikki työsarjat on jo tehty (remainingSets=0), "+1 toisto" ei enää laukea
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: sets1129 }];
  const ctxAfterDone = api.extraRepSetContext('Jalkakyykky', '2026-11-29', 132.5);
  assert.equal(ctxAfterDone.isWorkSet, false);
  assert.equal(ctxAfterDone.isLastWorkSet, false);
  assert.equal(api.liveExtraRepHint(3), null);

  // 6. Kevyt päivä ankkurisarjan hyvän valmiuden perusteella:
  //    - Kun sarjat jäävät RIR 5+:aan perusvoimassa, nostetaan ensin toistoja (3 -> 4, tavoite RIR 3–4)
  //    - Kun sarjat ovat jo RIR 4 -haarukassa, lisätään +1 työsarja (4×3 -> 5×3)
  const fastAnchor = {
    exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3,
    reps: [makeRep(0.610, 66), makeRep(0.605, 66), makeRep(0.595, 66)]
  };
  const lightWorkSetRir5 = {
    exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3,
    reps: [makeRep(0.545, 66), makeRep(0.540, 66), makeRep(0.525, 66)]
  };
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: [fastAnchor, lightWorkSetRir5, lightWorkSetRir5] }];
  const pRir5Nudge = api.computeDailyPlan('Jalkakyykky', '2026-11-29');
  assert.equal(pRir5Nudge.adjust && pRir5Nudge.adjust.type, 'up');
  assert.equal(pRir5Nudge.adjust && pRir5Nudge.adjust.kind, 'reps');
  assert.equal(pRir5Nudge.reps, 4, 'baseStrength RIR 5 set should nudge reps 3 -> 4 toward RIR 3-4');

  const lightWorkSet = {
    exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3,
    reps: [makeRep(0.505, 66), makeRep(0.500, 66), makeRep(0.490, 66)]
  };
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: [fastAnchor, lightWorkSet, lightWorkSet] }];
  const pLightReadiness = api.computeDailyPlan('Jalkakyykky', '2026-11-29');
  assert.ok(pLightReadiness.readiness >= 3, `Expected readiness >= 3%, got ${pLightReadiness.readiness}`);
  assert.equal(pLightReadiness.lightDay, true);
  assert.equal(pLightReadiness.lightDayBonusSets, 1);
  assert.equal(pLightReadiness.reps, 3);
  assert.equal(pLightReadiness.sets, 5, 'Light day with RIR 4 sets must increase heavy 3-rep sets from 4 to 5');
  assert.equal(pLightReadiness.remainingSets, 3);

  // 4. työsarja (3 tehty / 5): lightWorkSet (VL 3.0 %, RIR 4) laukaisee "+1 toisto" kesken treenin
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: [fastAnchor, lightWorkSet, lightWorkSet, lightWorkSet] }];
  api.activeSetMeta = { exercise: 'Jalkakyykky', weightKg: 135 };
  api.currentReps = lightWorkSet.reps;
  assert.ok(api.liveExtraRepHint(3), 'Set 4 of 5 with VL 3.0% and RIR>=4 must trigger +1 rep mid-session');

  // 5. työsarja (4 tehty / 5) ON viimeinen -> "+1 toisto" laukeaa myös RIR 3:lla
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: [fastAnchor, lightWorkSet, lightWorkSet, lightWorkSet, lightWorkSet] }];
  assert.ok(api.liveExtraRepHint(3), 'Set 5 of 5 (last work set) on light day must trigger +1 rep');

  // 7. Kevyt päivä kesken treenin (normaali valmius, mutta 2 ensimmäistä työsarjaa kevyitä RIR 4 -haarukassa) -> lisää +1 työsarja (4 -> 5)
  const normAnchor = {
    exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3,
    reps: [makeRep(0.530, 66), makeRep(0.525, 66), makeRep(0.515, 66)]
  };
  const lightWork132 = {
    exercise: 'Jalkakyykky', weightKg: 132.5, targetReps: 3,
    reps: [makeRep(0.480, 66), makeRep(0.475, 66), makeRep(0.460, 66)]
  };
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: [normAnchor, lightWork132] }];
  const pAfter1 = api.computeDailyPlan('Jalkakyykky', '2026-11-29');
  assert.ok(pAfter1.readiness < 3, `Expected normal readiness < 3%, got ${pAfter1.readiness}`);
  assert.equal(pAfter1.lightDay, false, 'Single light set with normal readiness must not yet bump sets');
  assert.equal(pAfter1.sets, 4, 'After 1 normal-readiness set, base sets should be 4');

  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: [normAnchor, lightWork132, lightWork132] }];
  const pAfter2 = api.computeDailyPlan('Jalkakyykky', '2026-11-29');
  assert.equal(pAfter2.lightDay, true, 'Two consecutive light working sets must trigger lightDay');
  assert.equal(pAfter2.lightDayBonusSets, 1);
  assert.equal(pAfter2.sets, 5, 'Light working sets must increase set count from 4 to 5');
  assert.equal(pAfter2.adjust, null, 'Primary response on light day is +1 set, not load-up adjust');

  // 8. Kevennysviikolla (deload) ei lisätä kevyen päivän lisäsarjaa
  api.vbtSettings.cycle = { active: true, startDate: '2026-11-02', blocks: [{ phase: 'accum', weeks: 4 }], insertedDeloads: [] }; // vk 4/4 (2026-11-23..29) = deload
  api.workouts = [w1029, w1111, w1121, { date: '2026-11-29', sets: [fastAnchor, lightWorkSet, lightWorkSet] }];
  const pDeload = api.computeDailyPlan('Jalkakyykky', '2026-11-29');
  assert.equal(pDeload.lightDay, false, 'Deload week must not enable lightDay bonus sets');
  assert.equal(pDeload.lightDayBonusSets, 0);
  api.vbtSettings.cycle = null;
});

test('27. V2 r4: 0x64 stale-session cleanup, lastRequestId sync, armed E1/E4 session, 0x65 ACK & post-stop drain, double-tap lock, unified copy-log & reconnect reset', async () => {
  const { api, els, sandbox, timers, setNow } = loadApp();
  setNow(1700002000000);

  // Pre-seed all 5 legacy pre-v2-r4 localStorage keys to verify complete purge on connect
  sandbox.localStorage.setItem('gpath_v2_ackfmt', '4');
  sandbox.localStorage.setItem('gpath_v2_ackcand2', '0x10+0x14');
  sandbox.localStorage.setItem('gpath_v2_ackcand3', 'recSeq+sess');
  sandbox.localStorage.setItem('gpath_v2_ackcand4', 'req+recSeq');
  sandbox.localStorage.setItem('gpath_v2_stopfmt', 'ebSess');

  const bootId = new Uint8Array([0x6B, 0x0C, 0x3B, 0x5D, 0x23, 0xFC, 0xCF, 0x73]);
  const makeChar = (initialBytes = null, onWrite = null) => {
    const listeners = [];
    return {
      _listeners: listeners,
      addEventListener(type, fn) { if (type === 'characteristicvaluechanged') listeners.push(fn); },
      removeEventListener(type, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
      async startNotifications() {},
      async readValue() {
        const b = initialBytes ? new Uint8Array(initialBytes) : new Uint8Array(0);
        return new DataView(b.buffer);
      },
      async writeValueWithResponse(val) { if (onWrite) await onWrite(new Uint8Array(val)); },
      emit(bytes) {
        const dv = bytes instanceof DataView ? bytes : new DataView(new Uint8Array(bytes).buffer);
        listeners.slice().forEach((fn) => fn({ target: { value: dv } }));
      }
    };
  };

  // Build 128 B GPV2 record using verified official libapp.so units (mm/s, mm, mm/s^2)
  function buildRec({ kind = 2, flags = 1, sessId = 4, recSeq = 1, repIndex = 1, meanVelMmS = 610.0, peakVelMmS = 820.0, romMm = 470.0, propVelMmS = 640.0, propAccMmS2 = 2100.0, phase = 1, subKind = 1 }) {
    const rec = new Uint8Array(128);
    const dv = new DataView(rec.buffer);
    rec[0] = 0x47; rec[1] = 0x50; rec[2] = 0x56; rec[3] = 0x32;
    rec[4] = 2; rec[5] = kind;
    dv.setUint16(6, flags, true);
    rec.set(bootId, 8);
    dv.setUint32(0x10, sessId, true);
    dv.setUint32(0x14, recSeq, true);
    dv.setUint32(0x20, repIndex, true);
    dv.setUint32(0x24, recSeq, true);
    dv.setUint32(0x30, 1_000_000, true);
    dv.setUint32(0x38, 1_600_000, true);
    dv.setFloat32(0x40, meanVelMmS, true);
    dv.setFloat32(0x44, peakVelMmS, true);
    dv.setFloat32(0x48, romMm, true);
    dv.setFloat32(0x4C, propVelMmS, true);
    dv.setFloat32(0x68, propAccMmS2, true);
    rec[0x5C] = phase; rec[0x5D] = 0; rec[0x5E] = subKind;
    dv.setUint32(124, api.v2Crc32(rec, 124), true);
    return rec;
  }
  function makeSingleFrag(seq, rec128) {
    const f = new Uint8Array(8 + 128);
    const dv = new DataView(f.buffer);
    f[0] = 0xD2; f[1] = 0x02;
    dv.setUint32(2, seq, true);
    dv.setUint16(6, 0, true);
    f.set(rec128, 8);
    return new DataView(f.buffer);
  }
  function makeE1(connSeq, state, sessionSeq) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xE1; b[1] = 0x02;
    dv.setUint16(2, connSeq, true);
    b[4] = state;
    dv.setUint16(6, sessionSeq, true);
    b[17] = 0x02;
    return b;
  }
  function makeE4(state, setId, repCount, elapsedMs) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xE4; b[1] = 0x01; b[2] = state;
    dv.setUint32(4, setId, true);
    dv.setUint16(8, repCount, true);
    dv.setUint32(12, elapsedMs, true);
    return b;
  }
  function makeEB(state, sessId, lastRequestId, lastSeq, resultCount, flags = 0, mode = 0) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xEB; b[1] = 0x02; b[2] = state; b[3] = 0;
    dv.setUint32(4, sessId, true);
    dv.setUint32(8, lastRequestId, true);
    dv.setUint32(12, lastSeq, true);
    dv.setUint16(16, resultCount, true);
    b[18] = flags;
    b[19] = mode;
    return b;
  }

  // Verify 0xE4 parses repCount & elapsedMs (NOT reqId)
  const parsedE4 = api.v2ParseSetStatus(new DataView(makeE4(0x03, 32, 3, 3500).buffer));
  assert.equal(parsedE4.state, 3);
  assert.equal(parsedE4.setId, 32);
  assert.equal(parsedE4.repCount, 3);
  assert.equal(parsedE4.elapsedMs, 3500);
  assert.equal(parsedE4.reqId, undefined);

  const writes = [];
  let ebStateCur = 2;      // Stale active session (state=2, sessionId=3, lastRequestId=27)
  let ebSessCur = 3;
  let ebLastReqCur = 27;

  const capsBytes = new Uint8Array([0xEA, 0x02, 0x02, 0x08, ...bootId, 0xFF, 0x03, 0x00, 0x00, 0x02, 0x01, 0x02, 0x02]);
  const powerBytes = new Uint8Array([0xEC, 0x01, 0x11, 0x55, 0xF1, 0x0E, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const calibBytes = new Uint8Array([0xE2, 0x01, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0x06, 0, 0, 0, 0x03, 0, 0]);
  const initEbBytes = makeEB(ebStateCur, ebSessCur, ebLastReqCur, 0, 0, 0, 0);

  let cmdChar, sessChar, setChar, resultChar, transferChar, samplesChar;
  let samplesSubscribed = false;
  cmdChar = makeChar(null, async (bytes) => {
    writes.push(Array.from(bytes));
    const op = bytes[0];
    const dvb = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (op === 0x06) {
      queueMicrotask(() => cmdChar.emit([0x86]));
    } else if (op === 0x69) {
      queueMicrotask(() => cmdChar.emit([0xE5, 0x01, bytes[1], 0x03, 0x60, 0xEA, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    } else if (op === 0x64) {
      queueMicrotask(() => transferChar.emit(makeEB(ebStateCur, ebSessCur, ebLastReqCur, 0, 0, 0, 0)));
    } else if (op === 0x60) {
      const reqId = dvb.getUint32(1, true);
      assert.ok(reqId > ebLastReqCur, `0x60 reqId (${reqId}) must be strictly > lastRequestId (${ebLastReqCur})`);
      ebLastReqCur = reqId;
      ebSessCur = 4;
      ebStateCur = 2;
      // Real fw-2.90.8 mode 0x80 sequence: EB(state=1, sess=4, lastReq=reqId) -> E1 1->2 -> E4 st=1 -> E1 st=3 (~3.9 s)
      sandbox.setTimeout(() => {
        transferChar.emit(makeEB(1, 4, reqId, 0, 0, 0, bytes[5]));
        sessChar.emit(makeE1(0x336, 1, 7));
      }, 100);
      sandbox.setTimeout(() => sessChar.emit(makeE1(0x337, 2, 7)), 800);
      sandbox.setTimeout(() => setChar.emit(makeE4(1, 0, 0, 0)), 3000);
      sandbox.setTimeout(() => {
        transferChar.emit(makeEB(2, 4, reqId, 0, 0, 0, bytes[5]));
        sessChar.emit(makeE1(0x33b, 3, 7));
      }, 3900);
    } else if (op === 0x61) {
      const reqId = dvb.getUint32(1, true);
      const sessParam = dvb.getUint32(5, true);
      assert.ok(reqId > ebLastReqCur, `0x61 reqId (${reqId}) must be strictly > lastRequestId (${ebLastReqCur})`);
      ebLastReqCur = reqId;
      if (sessParam === ebSessCur) {
        ebStateCur = 8; // terminal complete
        queueMicrotask(() => {
          transferChar.emit(makeEB(8, sessParam, reqId, 0, 0, 0, 0));
          setChar.emit(makeE4(0, 0, 0, 0));
          sessChar.emit(makeE1(0x370, 0, 7));
        });
      } else {
        queueMicrotask(() => cmdChar.emit([0xE0, 0x61, 0x09]));
      }
    } else if (op === 0x65) {
      assert.equal(bytes.length, 13, '0x65 Result ACK must be exact 13 bytes');
    } else if (op === 0x52) {
      throw new Error('v2-r4 must NEVER send 0x52 sample-stream credit command');
    }
  });
  sessChar = makeChar(makeE1(0x335, 0, 6));
  setChar = makeChar(makeE4(0, 0, 0, 0));
  resultChar = makeChar();
  transferChar = makeChar(initEbBytes);
  samplesChar = makeChar();
  samplesChar.startNotifications = async () => { samplesSubscribed = true; };

  const charMap = new Map([
    [api.V2_CHR_CMD_UUID, cmdChar],
    [api.V2_CHR_CAPS_UUID, makeChar(capsBytes)],
    [api.V2_CHR_SESSION_UUID, sessChar],
    [api.V2_CHR_CALIB_UUID, makeChar(calibBytes)],
    [api.V2_CHR_SET_UUID, setChar],
    [api.V2_CHR_POWER_UUID, makeChar(powerBytes)],
    [api.V2_CHR_RESULT_UUID, resultChar],
    [api.V2_CHR_TRANSFER_UUID, transferChar],
    [api.V2_CHR_SAMPLES_UUID, samplesChar]
  ]);
  const mockDev = {
    name: 'GPATH_Sensor',
    addEventListener() {},
    removeEventListener() {},
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return {
          async getPrimaryService(u) {
            if (u !== api.V2_SERVICE_UUID) { const e = new Error('NotFound'); e.name = 'NotFoundError'; throw e; }
            return { async getCharacteristic(c) { if (!charMap.has(c)) throw new Error('NotFound'); return charMap.get(c); } };
          }
        };
      },
      disconnect() { this.connected = false; }
    }
  };
  sandbox.navigator.bluetooth = { async requestDevice() { return mockDev; } };

  const drainAllTimers = async (promise) => {
    let done = false;
    const p = promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 400 && !done; i++) {
      for (let k = 0; k < 30; k++) await Promise.resolve();
      const pending = timers.filter((t) => !t.cleared).sort((a, b) => a.ms - b.ms);
      if (pending.length) { pending[0].cleared = true; pending[0].fn(); }
    }
    return p;
  };

  // 1. Connect: legacy keys purged, 0xEB primed (sess=3, lastRequestId=27 -> v2ReqId>=27), samplesChar NOT subscribed, 0x69 0x03 sent
  await api.connectPin();
  for (const k of ['gpath_v2_ackfmt', 'gpath_v2_ackcand2', 'gpath_v2_ackcand3', 'gpath_v2_ackcand4', 'gpath_v2_stopfmt']) {
    assert.equal(sandbox.localStorage.getItem(k), null, `Legacy ${k} must be purged`);
  }
  assert.equal(samplesSubscribed, false, 'V2_CHR_SAMPLES_UUID (58e5c291) must NOT be subscribed');
  assert.equal(api.v2EbSessId, 3, '0xEB sessionId must be primed on connect');
  assert.equal(api.v2EbLastReqId, 27, '0xEB lastRequestId must be primed on connect');
  assert.ok(api.v2ReqId >= 27, 'v2ReqId must sync to >= 0xEB lastRequestId');
  assert.ok(writes.some((w) => w[0] === 0x69 && w[1] === 0x03), 'Connect must send 0x69 0x03 (workoutFg)');
  assert.equal(api.V2_BUILD_TAG, 'v2-r11');
  assert.ok(api.v2DiagSummary().includes('ver=v2-r11'), 'SUMMARY must include ver=v2-r11');
  assert.ok(api.v2DiagSummary().includes('audio='), 'SUMMARY must include audio diagnostics');

  // 2. Start set joins background warm-up (0x64 probe -> 0x61 stale stop sess=3 -> 0x60 mode 0x80 with reqId > 27);
  //    double-tap is locked; armed E1=3/E4=1 activates set with sessionId=4 and ONLY 1 x 0x60!
  els.get('exerciseSelect').value = 'Penkkipunnerrus';
  els.get('weightInput').value = '100';
  els.get('targetRepsInput').value = '5';
  els.get('workoutDate').value = '2026-12-02';
  const startPromise = api.startSetOnPin();
  await Promise.resolve();
  assert.equal(api.v2StartingSet, true, 'v2StartingSet lock must be active during start flow');
  assert.equal(els.get('mainSetActionBtn').disabled, true, 'Main start button must be disabled during V2 start');
  // Double-tap while starting must be ignored (no second 0x60)
  await api.startSetOnPin();
  await drainAllTimers(startPromise);
  assert.equal(api.v2StartingSet, false);
  assert.equal(api.setActive, true, 'Armed session (E1=3, E4=1) must activate set');
  assert.equal(api.v2ActiveSessionId, 4, 'v2ActiveSessionId must match 0xEB sessionId=4');

  const preProbeIdx = writes.findIndex((w) => w[0] === 0x64);
  const preStopIdx = writes.findIndex((w) => w[0] === 0x61);
  const start60Idx = writes.findIndex((w) => w[0] === 0x60);
  assert.ok(preProbeIdx >= 0 && preStopIdx > preProbeIdx && start60Idx > preStopIdx,
    'Start sequence must be 0x64 probe -> 0x61 stale stop -> 0x60 start');
  assert.equal(new DataView(new Uint8Array(writes[preStopIdx]).buffer).getUint32(5, true), 3, 'Pre-start 0x61 must stop stale sessionId=3');
  assert.equal(writes.filter((w) => w[0] === 0x60).length, 1, 'Background warm-up + Start + double-tap must send ONLY 1 x 0x60');
  assert.equal(writes[start60Idx][5], 0x80, 'Primary start mode must be 0x80');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-tx' && e.msg.includes('start60:0x80')), 'Outgoing 0x60 hex must be logged');

  // 3. Auto-segmented E4 bouts (30 -> 0 -> 32) keep setActive=true and track activeSetId=32 (while sessionId remains 4)
  setChar.emit(makeE4(2, 30, 0, 0));
  assert.equal(api.v2ActiveSetId, 30);
  setChar.emit(makeE4(1, 0, 0, 0));
  assert.equal(api.setActive, true, 'Returning E4 to armed state 0x01 must NOT deactivate set');
  setChar.emit(makeE4(2, 32, 1, 400));
  assert.equal(api.v2ActiveSetId, 32);
  assert.equal(api.v2ActiveSessionId, 4, 'E4 setId changes must NOT overwrite 0xEB sessionId');

  // 4. 0xD2 records: kind=4 session-start, kind=2 unqualified (flags=2), kind=2 qualified (flags=1), AND old-session backlog (sess=3):
  //    ALL 4 must be ACKed immediately with exact 13 B 0x65 [0x65, sessId, recSeq, crc32]; ONLY qualified sess=4 becomes a rep!
  writes.length = 0;
  const sessionStartRec = buildRec({ kind: 4, flags: 0, sessId: 4, recSeq: 1 });
  const noiseRec = buildRec({ kind: 2, flags: 2, sessId: 4, recSeq: 2, meanVelMmS: 29.3, romMm: 23.8 });
  const qualRepRec = buildRec({ kind: 2, flags: 1, sessId: 4, recSeq: 3, meanVelMmS: 640.0, romMm: 500.0, propVelMmS: 670.0, propAccMmS2: 2200.0, subKind: 1 });
  const oldBacklogRec = buildRec({ kind: 2, flags: 1, sessId: 3, recSeq: 9, meanVelMmS: 550.0, romMm: 450.0 });

  resultChar.emit(makeSingleFrag(1, sessionStartRec));
  resultChar.emit(makeSingleFrag(2, noiseRec));
  resultChar.emit(makeSingleFrag(3, qualRepRec));
  resultChar.emit(makeSingleFrag(9, oldBacklogRec));
  for (let k = 0; k < 25; k++) await Promise.resolve();

  const ack65s = writes.filter((w) => w[0] === 0x65);
  assert.equal(ack65s.length, 4, 'All 4 CRC-valid 0xD2 records (kind=4, flags=2 noise, flags=1 rep, old sess=3 backlog) must get 13 B 0x65 ACK');
  const expectedRecs = [sessionStartRec, noiseRec, qualRepRec, oldBacklogRec];
  for (let idx = 0; idx < 4; idx++) {
    const ackDv = new DataView(new Uint8Array(ack65s[idx]).buffer);
    const recDv = new DataView(expectedRecs[idx].buffer);
    assert.equal(ack65s[idx].length, 13);
    assert.equal(ackDv.getUint32(1, true), recDv.getUint32(0x10, true), `ACK #${idx} sessionId must match GPV2[0x10]`);
    assert.equal(ackDv.getUint32(5, true), recDv.getUint32(0x14, true), `ACK #${idx} resultId must match GPV2[0x14]`);
    assert.equal(ackDv.getUint32(9, true), recDv.getUint32(0x7C, true), `ACK #${idx} crc32 must match GPV2[0x7C]`);
  }
  assert.equal(api.currentReps.length, 1, 'Only qualified (flags&1) current-session (sess=4) rep must be recorded');
  assert.ok(Math.abs(api.currentReps[0].meanVelocity - 0.64) < 0.001, `Expected 0.64 m/s from 640 mm/s, got ${api.currentReps[0].meanVelocity}`);
  assert.ok(Math.abs(api.currentReps[0].rangeOfMotionCm - 50.0) < 0.05, `Expected 50.0 cm from 500 mm, got ${api.currentReps[0].rangeOfMotionCm}`);
  assert.ok(Math.abs(api.currentReps[0].propulsiveVelocity - 0.67) < 0.001);
  assert.ok(Math.abs(api.currentReps[0].propulsiveAcceleration - 2.2) < 0.01);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-rec-raw' && e.msg.length > 250), 'Full 128 B v2-rec-raw hex must be logged');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-old-rec'), 'Old-session backlog skip must be logged');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-tx' && e.msg.startsWith('ack65 ')), 'Outgoing 0x65 ACK hex must be logged');

  // 5. stopSetOnPin leaves 0x60 workout session untouched (NO 0x6C, NO 0x61!) so E4 stays armed;
  //    post-stop draining 0xD2 record (kind=5 terminal while !setActive) is STILL ACKed with 13 B 0x65!
  writes.length = 0;
  await drainAllTimers(api.stopSetOnPin(true));
  assert.equal(writes.filter((w) => w[0] === 0x6C).length, 0, 'stopSetOnPin must NOT send 0x6C between sets');
  assert.equal(writes.filter((w) => w[0] === 0x61).length, 0, 'stopSetOnPin must NOT send 0x61 between sets');
  assert.equal(api.setActive, false);
  assert.equal(api.v2ActiveSessionId, 4, 'Workout-level session must remain warm after stopSetOnPin');

  // Emit kind=5 terminal record AFTER set stopped (!setActive) -> must STILL send 13 B 0x65 ACK
  writes.length = 0;
  const terminalRec = buildRec({ kind: 5, flags: 0, sessId: 4, recSeq: 4 });
  resultChar.emit(makeSingleFrag(4, terminalRec));
  for (let k = 0; k < 20; k++) await Promise.resolve();
  const postStopAcks = writes.filter((w) => w[0] === 0x65);
  assert.equal(postStopAcks.length, 1, 'Post-stop kind=5 terminal record while !setActive must still be ACKed with 0x65');
  const termAckDv = new DataView(new Uint8Array(postStopAcks[0]).buffer);
  assert.equal(termAckDv.getUint32(1, true), 4);
  assert.equal(termAckDv.getUint32(5, true), 4);
  assert.equal(termAckDv.getUint32(9, true), new DataView(terminalRec.buffer).getUint32(0x7C, true));
  assert.equal(api.v2Diag.ackSent, 5);
  assert.equal(api.v2Diag.ackErr, 0);

  // 6. Unified copy-log: both #bleDiagCopyBtn and copyBleDiagLog() emit identical text with SUMMARY ver=v2-r11 & ack65=5/0
  let clipSettings = '';
  sandbox.navigator.clipboard = { async writeText(txt) { clipSettings = txt; } };
  api.renderVbtSettingsCard();
  assert.ok(els.get('bleDiagSummary').textContent.includes('v2-r11'), '#bleDiagSummary must display v2-r11');
  await els.get('anaSettingsCard').querySelector('#bleDiagCopyBtn').dispatch('click');
  const directText = api.formatBleDiagLogText();
  assert.equal(clipSettings, directText, '#bleDiagCopyBtn and copyBleDiagLog must produce identical output');
  assert.ok(clipSettings.includes('SUMMARY ver=v2-r11'), 'Settings Kopioi loki must include SUMMARY ver=v2-r11');
  assert.ok(clipSettings.includes('ack65=5/0'), 'SUMMARY must report ack65=5/0');
  assert.ok(clipSettings.includes('audio='), 'SUMMARY must report audio state');

  // 7. Disconnect sends 0x61 (Stop Session sess=4) + 0x69 0x01 (idleFg) and resets all V2 runtime state cleanly
  writes.length = 0;
  await drainAllTimers(api.disconnectPin());
  const discStop61 = writes.filter((w) => w[0] === 0x61);
  assert.equal(discStop61.length, 1, 'Disconnect must send deterministic 0x61 Stop Session');
  assert.equal(new DataView(new Uint8Array(discStop61[0]).buffer).getUint32(5, true), 4, 'Disconnect 0x61 must stop sessionId=4');
  assert.ok(writes.some((w) => w[0] === 0x69 && w[1] === 0x01), 'Disconnect must send 0x69 0x01 (idleFg)');
  assert.equal(api.v2BootId, null);
  assert.equal(api.v2ActiveSetId, 0);
  assert.equal(api.v2ActiveSessionId, 0);
  assert.equal(api.v2SessionState, 0);
  assert.equal(api.v2EbState, 0);
  assert.equal(api.v2EbSessId, 0);
  assert.equal(api.v2EbLastReqId, 0);
  assert.equal(api.v2XferPending, null);
  assert.equal(api.v2LastSeenSetId, 0);
  assert.equal(api.v2LateStartUntil, 0);
});

test('28. V2 r4 edge-case guards: retransmitted fragSeq dedup with 0x65 re-ACK, E0 65 error counter, stop write-error & mid-stop disconnect races', async () => {
  const { api, els, sandbox, timers, setNow, advanceMs } = loadApp();
  setNow(1700003000000);

  const bootId = new Uint8Array([0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]);
  const makeChar = (initialBytes = null, onWrite = null) => {
    const listeners = [];
    return {
      _listeners: listeners,
      addEventListener(type, fn) { if (type === 'characteristicvaluechanged') listeners.push(fn); },
      removeEventListener(type, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
      async startNotifications() {},
      async readValue() {
        const b = initialBytes ? new Uint8Array(initialBytes) : new Uint8Array(0);
        return new DataView(b.buffer);
      },
      async writeValueWithResponse(val) { if (onWrite) await onWrite(new Uint8Array(val)); },
      emit(bytes) {
        const dv = bytes instanceof DataView ? bytes : new DataView(new Uint8Array(bytes).buffer);
        listeners.slice().forEach((fn) => fn({ target: { value: dv } }));
      }
    };
  };
  function buildRec({ kind = 2, flags = 1, sessId = 5, recSeq = 1, meanVelMmS = 620.0, romMm = 480.0, phase = 1, subKind = 1 }) {
    const rec = new Uint8Array(128);
    const dv = new DataView(rec.buffer);
    rec[0] = 0x47; rec[1] = 0x50; rec[2] = 0x56; rec[3] = 0x32;
    rec[4] = 2; rec[5] = kind;
    dv.setUint16(6, flags, true);
    rec.set(bootId, 8);
    dv.setUint32(0x10, sessId, true);
    dv.setUint32(0x14, recSeq, true);
    dv.setUint32(0x20, 1, true);
    dv.setUint32(0x24, recSeq, true);
    dv.setUint32(0x30, 1_000_000, true);
    dv.setUint32(0x38, 1_600_000, true);
    dv.setFloat32(0x40, meanVelMmS, true);
    dv.setFloat32(0x44, meanVelMmS + 150.0, true);
    dv.setFloat32(0x48, romMm, true);
    dv.setFloat32(0x4C, meanVelMmS + 20.0, true);
    dv.setFloat32(0x68, 2000.0, true);
    rec[0x5C] = phase; rec[0x5D] = 0; rec[0x5E] = subKind;
    dv.setUint32(124, api.v2Crc32(rec, 124), true);
    return rec;
  }
  function makeFrag(fragSeq, rec128) {
    const f = new Uint8Array(8 + 128);
    const dv = new DataView(f.buffer);
    f[0] = 0xD2; f[1] = 0x02;
    dv.setUint32(2, fragSeq, true);
    dv.setUint16(6, 0, true);
    f.set(rec128, 8);
    return new DataView(f.buffer);
  }
  function makeE1(state, sessionSeq = 9) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xE1; b[1] = 0x02; dv.setUint16(2, 1, true); b[4] = state; dv.setUint16(6, sessionSeq, true); b[17] = 2;
    return b;
  }
  function makeE4(state, setId = 0) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xE4; b[1] = 0x01; b[2] = state; dv.setUint32(4, setId, true);
    return b;
  }
  function makeEB(state, sessId, lastReqId) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xEB; b[1] = 0x02; b[2] = state; b[3] = 0;
    dv.setUint32(4, sessId, true);
    dv.setUint32(8, lastReqId, true);
    return b;
  }

  let stopMode = 'e0_reject';
  let nextSessId = 5;
  let lastReqId = 0;
  const writes = [];
  let cmdChar, sessChar, setChar, resultChar, transferChar;
  cmdChar = makeChar(null, async (bytes) => {
    writes.push(Array.from(bytes));
    const op = bytes[0];
    const dvb = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (op === 0x06) queueMicrotask(() => cmdChar.emit([0x86]));
    else if (op === 0x69) queueMicrotask(() => cmdChar.emit([0xE5, 0x01, bytes[1], 0x03, 0x60, 0xEA, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    else if (op === 0x64) queueMicrotask(() => transferChar.emit(makeEB(0, 0, lastReqId)));
    else if (op === 0x60) {
      const reqId = dvb.getUint32(1, true);
      lastReqId = reqId;
      const sid = nextSessId++;
      queueMicrotask(() => {
        transferChar.emit(makeEB(2, sid, reqId));
        setChar.emit(makeE4(1, 0));
        sessChar.emit(makeE1(3, 9));
      });
    } else if (op === 0x61) {
      lastReqId = dvb.getUint32(1, true);
      if (stopMode === 'write_err') {
        throw new Error('GATT write error');
      } else if (stopMode === 'e0_reject') {
        queueMicrotask(() => cmdChar.emit([0xE0, 0x61, 0x09]));
      } else if (stopMode === 'disconnect_mid_stop') {
        queueMicrotask(() => api.onDisconnected());
      }
    }
  });
  sessChar = makeChar(makeE1(0, 9));
  setChar = makeChar(makeE4(0, 0));
  resultChar = makeChar();
  transferChar = makeChar(makeEB(0, 0, 0));
  const capsBytes = new Uint8Array([0xEA, 0x02, 0x02, 0x08, ...bootId, 0xFF, 0x03, 0, 0, 2, 1, 2, 2]);
  const calibBytes = new Uint8Array([0xE2, 0x01, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 3, 0, 0]);
  const powerBytes = new Uint8Array([0xEC, 0x01, 0x11, 0x50, 0xF1, 0x0E, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const charMap = new Map([
    [api.V2_CHR_CMD_UUID, cmdChar],
    [api.V2_CHR_CAPS_UUID, makeChar(capsBytes)],
    [api.V2_CHR_SESSION_UUID, sessChar],
    [api.V2_CHR_CALIB_UUID, makeChar(calibBytes)],
    [api.V2_CHR_SET_UUID, setChar],
    [api.V2_CHR_POWER_UUID, makeChar(powerBytes)],
    [api.V2_CHR_RESULT_UUID, resultChar],
    [api.V2_CHR_TRANSFER_UUID, transferChar]
  ]);
  const mockDev = {
    name: 'GPATH_Sensor',
    addEventListener() {},
    removeEventListener() {},
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return {
          async getPrimaryService(u) {
            if (u !== api.V2_SERVICE_UUID) { const e = new Error('NotFound'); e.name = 'NotFoundError'; throw e; }
            return { async getCharacteristic(c) { if (!charMap.has(c)) throw new Error('NotFound'); return charMap.get(c); } };
          }
        };
      },
      disconnect() { this.connected = false; }
    }
  };
  sandbox.navigator.bluetooth = { async requestDevice() { return mockDev; } };

  const drainAllTimers = async (promise) => {
    let done = false;
    const p = promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 200 && !done; i++) {
      for (let k = 0; k < 20; k++) await Promise.resolve();
      const pending = timers.filter((t) => !t.cleared).sort((a, b) => a.ms - b.ms);
      if (pending.length) { pending[0].cleared = true; pending[0].fn(); }
    }
    return p;
  };

  // 1. Retransmitted record (same sessionId=5, recSeq=1, fragSeq=1):
  //    must NOT double-count rep, MUST re-send 13 B 0x65 ACK so firmware clears its queue!
  await api.connectPin();
  els.get('exerciseSelect').value = 'Penkkipunnerrus';
  els.get('weightInput').value = '100';
  els.get('targetRepsInput').value = '5';
  els.get('workoutDate').value = '2026-12-02';
  await drainAllTimers(api.startSetOnPin());
  assert.equal(api.setActive, true);
  assert.equal(api.v2ActiveSessionId, 5);
  writes.length = 0;
  const repRec = buildRec({ kind: 2, flags: 1, sessId: 5, recSeq: 1 });
  resultChar.emit(makeFrag(1, repRec));
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.currentReps.length, 1);
  assert.equal(writes.filter((w) => w[0] === 0x65).length, 1);

  advanceMs(2000); // ~2 s Pin retransmission with matching fragSeq=1
  resultChar.emit(makeFrag(1, repRec));
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.currentReps.length, 1, 'Retransmitted record must NOT double-count rep');
  assert.equal(writes.filter((w) => w[0] === 0x65).length, 2, 'Retransmitted record must still get 0x65 ACK');

  // 2. E0 65 09 increments v2Diag.ackErr and is reflected in SUMMARY ack65=sent/err
  assert.equal(api.v2Diag.ackErr, 0);
  cmdChar.emit([0xE0, 0x65, 0x09]);
  assert.equal(api.v2Diag.ackErr, 1, 'E0 65 non-zero status must increment v2Diag.ackErr');
  assert.ok(api.v2DiagSummary().includes('ack65=2/1'));

  // 3. E0 61 09 rejection on v2StopSetCommand resolves cleanly and clears active session/set state
  stopMode = 'e0_reject';
  writes.length = 0;
  await drainAllTimers(api.v2StopSetCommand());
  assert.equal(writes.filter((w) => w[0] === 0x61).length, 1);
  assert.equal(api.v2ActiveSessionId, 0);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-stop-err' && e.msg.includes('E0 61 09')));

  // 4. Write error on 0x61 resolves cleanly without hanging and logs v2-stop-err
  await drainAllTimers(api.startSetOnPin());
  assert.equal(api.setActive, true);
  stopMode = 'write_err';
  await drainAllTimers(api.v2StopSetCommand());
  assert.equal(api.v2ActiveSessionId, 0);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-stop-err' && e.msg.includes('kirjoitusvirhe')));

  // 5. Mid-stop disconnect resolves cleanly without hanging and resets V2 state
  await drainAllTimers(api.startSetOnPin());
  assert.equal(api.setActive, true);
  stopMode = 'disconnect_mid_stop';
  await drainAllTimers(api.v2StopSetCommand());
  assert.equal(api.setActive, false);
  assert.equal(api.dataChar, null);
  assert.equal(api.v2ActiveSessionId, 0);
  assert.equal(api.v2BootId, null);
});

test('29. V2 r7: dual iOS/Bluefy WAV+WebAudio engine, frozen-clock watchdog, audioMode UI, background 0x60 warm-up, E4>=1 warm guard, 0 ms Set #1/#2 (NO 0x6C), v2SetStartSeq rest filter, E5 leaseMs=0 & rezero 0x61->0x60', async () => {
  const { api, els, sandbox, timers, setNow, advanceMs } = loadApp();
  setNow(1700004000000);

  // --- Part A: iOS WebKit / Bluefy AudioContext mock (starts 'suspended', async resume, interrupted recovery) ---
  let silentUnlockStarts = 0;
  let resumeCalls = 0;
  let scheduledNotes = [];
  let resumeResolvers = [];
  let fakeTime = 0.0;
  class MockWebKitAudioContext {
    constructor() {
      this.state = 'suspended';
      this.destination = { _dest: true };
    }
    get currentTime() { return fakeTime; }
    resume() {
      resumeCalls++;
      return new Promise((resolve) => {
        resumeResolvers.push(() => {
          this.state = 'running';
          fakeTime = 1.25;
          resolve();
        });
      });
    }
    createBuffer(ch, len, sr) { return { ch, len, sr }; }
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start() { silentUnlockStarts++; }
      };
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { value: 440, setValueAtTime(v, t) { osc._freq = v; osc._startAt = t; } },
        connect() {},
        disconnect() {},
        start(t) { if (t !== undefined) scheduledNotes.push({ freq: osc._freq, startAt: t }); },
        stop() {}
      };
      return osc;
    }
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        disconnect() {}
      };
    }
  }
  sandbox.window.AudioContext = MockWebKitAudioContext;
  sandbox.AudioContext = MockWebKitAudioContext;

  // A0. Default audioMode==='ambient' (background music must keep playing); 'loud' is opt-in. WAV PCM headers & amplitude for every cue
  assert.equal(api.getAudioMode(), 'ambient', 'Default audioMode must be ambient (never interrupts background music)');
  api.vbtSettings.audioMode = 'loud';
  for (const key of ['ready', 'rep', 'target', 'warn', 'cutoff', 'rest']) {
    const uri = api.CUE_WAV_URIS[key];
    assert.ok(uri && uri.startsWith('data:audio/wav;base64,'), `CUE_WAV_URIS.${key} must be valid WAV data URI`);
    const raw = Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64');
    assert.equal(raw.toString('ascii', 0, 4), 'RIFF');
    assert.equal(raw.toString('ascii', 8, 12), 'WAVE');
    assert.equal(raw.readUInt16LE(20), 1, 'PCM format');
    assert.equal(raw.readUInt32LE(24), 22050, '22050 Hz sample rate');
    let peak = 0;
    for (let off = 44; off + 1 < raw.length; off += 2) {
      peak = Math.max(peak, Math.abs(raw.readInt16LE(off)) / 32768);
    }
    assert.ok(peak > 0.20, `WAV cue ${key} must have strong PCM amplitude (>0.20), got ${peak.toFixed(3)}`);
  }

  // A0b. In 'loud' mode, ensureAudio() sets audioSession.type='playback', unlocks wavAudioPool, and soundReady plays WAV
  api.ensureAudio();
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.equal(sandbox.navigator.audioSession.type, 'playback', 'loud mode must set audioSession.type=playback');
  assert.equal(api.wavAudioPool.length, 2, 'wavAudioPool must contain 2 reusable <audio> slots');
  assert.ok(api.wavAudioPool.every((s) => s.unlocked), 'ensureAudio must unlock all wavAudioPool slots on user gesture');
  api.soundReady();
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.equal(api.audioDiag.wavPlayed, 1, 'loud mode soundReady must play via HTML5 WAV pool');
  assert.equal(api.audioDiag.err, 0);

  // A1. Switch to 'ambient' mode (Spotify-safe Web Audio): audioSession='ambient', async resume scheduling & frozen-clock watchdog!
  api.vbtSettings.audioMode = 'ambient';
  api.audioCtx = null;
  api.audioUnlocked = false;
  silentUnlockStarts = 0;
  resumeCalls = 0;
  api.ensureAudio();
  assert.equal(sandbox.navigator.audioSession.type, 'ambient');
  assert.ok(api.audioCtx instanceof MockWebKitAudioContext);
  assert.equal(api.audioCtx.state, 'suspended');
  assert.equal(silentUnlockStarts, 1, 'ensureAudio must play 1-sample silent buffer synchronously even while suspended');
  assert.equal(api.audioUnlocked, false, 'audioUnlocked stays false until resume transitions state to running');
  assert.equal(resumeCalls, 1);

  // A2. playCue() in 'ambient' while suspended must NOT schedule at stale currentTime=0; schedules AFTER resume resolves with fresh currentTime=1.25!
  scheduledNotes.length = 0;
  api.soundReady();
  assert.equal(scheduledNotes.length, 0, 'playCue must wait for resume() before scheduling oscillators');
  while (resumeResolvers.length) resumeResolvers.shift()();
  for (let k = 0; k < 10; k++) await Promise.resolve();
  assert.equal(api.audioUnlocked, true, 'audioUnlocked must become true once resume finishes');
  assert.ok(scheduledNotes.length >= 2, 'soundReady oscillators must schedule after resume() resolves');
  assert.ok(scheduledNotes[0].startAt >= 1.25, `Oscillator must use post-resume currentTime (>=1.25), got ${scheduledNotes[0].startAt}`);

  // A2b. WebKit frozen-clock watchdog: if currentTime stays frozen >300 ms later, logs audio-err and falls back to WAV!
  advanceMs(500); // fakeTime is STILL 1.25 -> frozen clock!
  const wavBeforeWatchdog = api.audioDiag.wavPlayed;
  api.soundRep();
  for (let k = 0; k < 10; k++) await Promise.resolve();
  assert.equal(api.audioDiag.wavPlayed, wavBeforeWatchdog + 1, 'Frozen WebKit clock must fall back to HTML5 WAV cue');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'audio-err' && e.msg.includes('frozen-clock')), 'Frozen clock must log audio-err');
  // Restore running audioCtx with advancing clock
  while (resumeResolvers.length) resumeResolvers.shift()();
  for (let k = 0; k < 5; k++) await Promise.resolve();
  fakeTime = 2.0;

  // A3. startAudioKeepWarm() recovers when iOS moves AudioContext to 'interrupted'
  api.startAudioKeepWarm();
  const firstKeepOsc = api.keepWarmOsc;
  assert.ok(firstKeepOsc, 'keepWarmOsc created');
  api.audioCtx.state = 'interrupted';
  api.startAudioKeepWarm();
  assert.notEqual(api.keepWarmOsc, firstKeepOsc, 'startAudioKeepWarm must recreate keepWarmOsc after interrupted state');
  while (resumeResolvers.length) resumeResolvers.shift()();
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.equal(api.audioCtx.state, 'running');
  assert.ok(api.v2DiagSummary().includes('audio=ambient:running/u1/s1/t'), `SUMMARY must contain detailed audio telemetry, got ${api.v2DiagSummary()}`);

  // A4. Delayed stopAudioKeepWarm(700) keeps keepWarmOsc alive during fanfare & is cancelled if new set starts
  api.stopAudioKeepWarm(700);
  assert.ok(api.keepWarmOsc, 'Delayed stopAudioKeepWarm(700) must keep oscillator alive during 530ms fanfare');
  assert.ok(api.keepWarmStopTimer, 'Delayed stop timer must be scheduled');
  api.startAudioKeepWarm();
  assert.equal(api.keepWarmStopTimer, null, 'Starting new set must cancel pending delayed keepWarm stop');
  assert.ok(api.keepWarmOsc);

  // A5. Settings UI #anaAudioMode select & #anaTestAudioBtn test button
  api.renderVbtSettingsCard();
  const modeSel = els.get('anaSettingsCard').querySelector('#anaAudioMode');
  const testBtn = els.get('anaSettingsCard').querySelector('#anaTestAudioBtn');
  assert.ok(modeSel && testBtn, 'Settings card must render #anaAudioMode and #anaTestAudioBtn');
  modeSel.value = 'loud';
  modeSel.dispatch('change');
  assert.equal(api.getAudioMode(), 'loud');
  const wavBeforeTest = api.audioDiag.wavPlayed;
  testBtn.dispatch('click');
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.equal(api.audioDiag.wavPlayed, wavBeforeTest + 1, '#anaTestAudioBtn must play audio cue');
  // Switch back to ambient for Part B synchronous WebAudio oscillator check on Set #1
  api.vbtSettings.audioMode = 'ambient';
  fakeTime = 3.5;

  // --- Part B: Workout-level 0x60 warm-up, deduplicated join, 0 ms warm Set #1/#2, v2SetStartSeq, 0x6C, rezero 0x61->0x60 & cold E1=3-before-E4=1 ---
  const bootId = new Uint8Array([0x21, 0x32, 0x43, 0x54, 0x65, 0x76, 0x87, 0x98]);
  const makeChar = (initialBytes = null, onWrite = null) => {
    const listeners = [];
    return {
      _listeners: listeners,
      addEventListener(type, fn) { if (type === 'characteristicvaluechanged') listeners.push(fn); },
      removeEventListener(type, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
      async startNotifications() {},
      async readValue() {
        const b = initialBytes ? new Uint8Array(initialBytes) : new Uint8Array(0);
        return new DataView(b.buffer);
      },
      async writeValueWithResponse(val) { if (onWrite) await onWrite(new Uint8Array(val)); },
      emit(bytes) {
        const dv = bytes instanceof DataView ? bytes : new DataView(new Uint8Array(bytes).buffer);
        listeners.slice().forEach((fn) => fn({ target: { value: dv } }));
      }
    };
  };
  function buildRec({ kind = 2, flags = 1, sessId = 10, recSeq = 1, meanVelMmS = 650, romMm = 480, phase = 1, subKind = 1 }) {
    const rec = new Uint8Array(128);
    const dv = new DataView(rec.buffer);
    rec[0] = 0x47; rec[1] = 0x50; rec[2] = 0x56; rec[3] = 0x32;
    rec[4] = 2; rec[5] = kind;
    dv.setUint16(6, flags, true);
    rec.set(bootId, 8);
    dv.setUint32(0x10, sessId, true);
    dv.setUint32(0x14, recSeq, true);
    dv.setUint32(0x20, 1, true);
    dv.setUint32(0x24, recSeq, true);
    dv.setUint32(0x30, 1_000_000, true);
    dv.setUint32(0x38, 1_600_000, true);
    dv.setFloat32(0x40, meanVelMmS, true);
    dv.setFloat32(0x48, romMm, true);
    dv.setFloat32(0x4C, meanVelMmS + 20, true);
    dv.setFloat32(0x68, 2000, true);
    rec[0x5C] = phase; rec[0x5E] = subKind;
    dv.setUint32(124, api.v2Crc32(rec, 124), true);
    return rec;
  }
  function makeFrag(seq, rec128) {
    const f = new Uint8Array(8 + 128);
    const dv = new DataView(f.buffer);
    f[0] = 0xD2; f[1] = 0x02;
    dv.setUint32(2, seq, true);
    dv.setUint16(6, 0, true);
    f.set(rec128, 8);
    return new DataView(f.buffer);
  }
  function makeE1(state) {
    const b = new Uint8Array(20);
    b[0] = 0xE1; b[1] = 0x02; b[4] = state; b[17] = 2;
    return b;
  }
  function makeE4(state, setId = 0) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xE4; b[1] = 0x01; b[2] = state; dv.setUint32(4, setId, true);
    return b;
  }
  function makeEB(state, sessId, lastReqId, lastSeq = 0) {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    b[0] = 0xEB; b[1] = 0x02; b[2] = state;
    dv.setUint32(4, sessId, true);
    dv.setUint32(8, lastReqId, true);
    dv.setUint32(12, lastSeq, true);
    return b;
  }

  let nextSess = 10;
  let curSess = 0;
  let curEbState = 0;
  let curLastReq = 0;
  let startOrder = 'e1_before_e4'; // Test E1=3 arriving BEFORE E4=1 (no 6s stall!)
  let end6cMode = 'ok';
  const writes = [];
  let cmdChar, sessChar, setChar, resultChar, transferChar;
  cmdChar = makeChar(null, async (bytes) => {
    writes.push(Array.from(bytes));
    const op = bytes[0];
    const dvb = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (op === 0x06) queueMicrotask(() => cmdChar.emit([0x86]));
    else if (op === 0x69) {
      // Real fw-2.90.8 reply: 0x69 0x03 (workoutFg) returns flags=0x02, leaseMs=0; 0x69 0x01 returns flags=0x03, leaseMs=60000
      const flags = bytes[1] === 0x03 ? 0x02 : 0x03;
      const leaseBytes = bytes[1] === 0x03 ? [0, 0, 0, 0] : [0x60, 0xEA, 0, 0];
      queueMicrotask(() => cmdChar.emit([0xE5, 0x01, bytes[1], flags, ...leaseBytes, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    }
    else if (op === 0x64) queueMicrotask(() => transferChar.emit(makeEB(curEbState, curSess, curLastReq, 0)));
    else if (op === 0x60) {
      const reqId = dvb.getUint32(1, true);
      curLastReq = reqId;
      curSess = nextSess++;
      curEbState = 1;
      sandbox.setTimeout(() => {
        transferChar.emit(makeEB(1, curSess, reqId, 0));
        sessChar.emit(makeE1(1));
      }, 80);
      sandbox.setTimeout(() => sessChar.emit(makeE1(2)), 500);
      if (startOrder === 'e1_before_e4') {
        // E1=3 arrives BEFORE E4=1! Must resolve immediately on E1=3 (NOT stall for 6000ms timeout!)
        sandbox.setTimeout(() => {
          curEbState = 2;
          transferChar.emit(makeEB(2, curSess, reqId, 0));
          sessChar.emit(makeE1(3));
        }, 1200);
      } else {
        sandbox.setTimeout(() => setChar.emit(makeE4(1, 0)), 1000);
        sandbox.setTimeout(() => {
          curEbState = 2;
          transferChar.emit(makeEB(2, curSess, reqId, 0));
          sessChar.emit(makeE1(3));
        }, 1500);
      }
    } else if (op === 0x6C) {
      throw new Error('v2-r6 must NEVER send 0x6C (drops E4 to state=0x00 waitingForQuality)');
    } else if (op === 0x61) {
      curLastReq = dvb.getUint32(1, true);
      curEbState = 8;
      queueMicrotask(() => {
        transferChar.emit(makeEB(8, curSess, curLastReq, 0));
        setChar.emit(makeE4(0, 0));
        sessChar.emit(makeE1(0));
      });
    }
  });
  sessChar = makeChar(makeE1(0));
  setChar = makeChar(makeE4(0, 0));
  resultChar = makeChar();
  transferChar = makeChar(makeEB(0, 0, 0, 0));
  const capsBytes = new Uint8Array([0xEA, 0x02, 0x02, 0x08, ...bootId, 0xFF, 0x03, 0, 0, 2, 1, 2, 2]);
  const calibBytes = new Uint8Array([0xE2, 0x01, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 3, 0, 0]);
  const powerBytes = new Uint8Array([0xEC, 0x01, 0x11, 0x55, 0xF1, 0x0E, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const charMap = new Map([
    [api.V2_CHR_CMD_UUID, cmdChar],
    [api.V2_CHR_CAPS_UUID, makeChar(capsBytes)],
    [api.V2_CHR_SESSION_UUID, sessChar],
    [api.V2_CHR_CALIB_UUID, makeChar(calibBytes)],
    [api.V2_CHR_SET_UUID, setChar],
    [api.V2_CHR_POWER_UUID, makeChar(powerBytes)],
    [api.V2_CHR_RESULT_UUID, resultChar],
    [api.V2_CHR_TRANSFER_UUID, transferChar]
  ]);
  const mockDev = {
    name: 'GPATH_Sensor',
    addEventListener() {},
    removeEventListener() {},
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return {
          async getPrimaryService(u) {
            if (u !== api.V2_SERVICE_UUID) { const e = new Error('NotFound'); e.name = 'NotFoundError'; throw e; }
            return { async getCharacteristic(c) { if (!charMap.has(c)) throw new Error('NotFound'); return charMap.get(c); } };
          }
        };
      },
      disconnect() { this.connected = false; }
    }
  };
  sandbox.navigator.bluetooth = { async requestDevice() { return mockDev; } };

  const drainAllTimers = async (promise) => {
    let done = false;
    const p = promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 400 && !done; i++) {
      for (let k = 0; k < 30; k++) await Promise.resolve();
      const pending = timers.filter((t) => !t.cleared).sort((a, b) => a.ms - b.ms);
      if (pending.length) { pending[0].cleared = true; pending[0].fn(); }
    }
    return p;
  };

  // B1. Connect sends 0x69 0x03 (E5 leaseMs=0 flags=0x02) & triggers background 0x60 warm-up;
  //     E1=3 arrives BEFORE E4=1 -> resolves without 6s stall, and v2IsSessionWarm() requires E4 >= 0x01!
  await api.connectPin();
  assert.ok(api.v2DiagSummary().includes('lease=ctx3/0x2'), `Expected lease=ctx3/0x2 for E5 leaseMs=0, got ${api.v2DiagSummary()}`);
  assert.ok(api.v2WarmupPromise, 'connectPin must kick off non-blocking background 0x60 warm-up');
  await drainAllTimers(api.v2WarmupPromise);
  assert.equal(api.v2ActiveSessionId, 10);
  assert.equal(api.v2IsSessionWarm(), false, 'v2IsSessionWarm() must be FALSE while E4 state===0x00 (waitingForQuality)');
  setChar.emit(makeE4(1, 0)); // Pin arms E4 -> state=0x01
  assert.equal(api.v2IsSessionWarm(), true, 'v2IsSessionWarm() must become TRUE once E4 >= 0x01 (armed)');
  assert.equal(writes.filter((w) => w[0] === 0x60).length, 1);

  // B2. Set #1 starts INSTANTLY (0 ms, 0 new 0x60 writes, synchronous soundReady() inside tap!)
  els.get('exerciseSelect').value = 'Penkkipunnerrus';
  els.get('weightInput').value = '100';
  els.get('targetRepsInput').value = '5';
  els.get('workoutDate').value = '2026-12-03';
  writes.length = 0;
  scheduledNotes.length = 0;
  const set1P = api.startSetOnPin();
  // Synchronous check BEFORE any await/timer: setActive is ALREADY true and soundReady already fired!
  assert.equal(api.setActive, true, 'Warm Set #1 must activate SYNCHRONOUSLY (0 ms wait!)');
  assert.ok(scheduledNotes.length >= 2, 'Warm Set #1 must play soundReady() synchronously inside user gesture');
  await set1P;
  assert.equal(writes.filter((w) => w[0] === 0x60).length, 0, 'Warm Set #1 must send ZERO 0x60 packets');

  // Record 1 rep (recSeq=1) in Set #1, mark E4 active bout, then stopSetOnPin -> NO 0x6C, NO 0x61!
  setChar.emit(makeE4(3, 50));
  resultChar.emit(makeFrag(1, buildRec({ sessId: 10, recSeq: 1, meanVelMmS: 650, romMm: 480 })));
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.currentReps.length, 1);
  assert.equal(api.v2LastAckedSeq, 1);

  writes.length = 0;
  await drainAllTimers(api.stopSetOnPin(true));
  assert.equal(writes.filter((w) => w[0] === 0x6C).length, 0, 'stopSetOnPin must NOT send 0x6C (keeps E4 armed)');
  assert.equal(writes.filter((w) => w[0] === 0x61).length, 0, 'stopSetOnPin must NOT kill session with 0x61');
  assert.equal(api.v2IsSessionWarm(), true, 'Session stays warm and armed during rest');

  // B3. Rest-period stray records (recSeq=2 already arrived during rest; recSeq=3 queued in Pin per EB lastSeq=3)
  writes.length = 0;
  resultChar.emit(makeFrag(2, buildRec({ sessId: 10, recSeq: 2, meanVelMmS: 500, romMm: 400 })));
  transferChar.emit(makeEB(2, 10, curLastReq, 3)); // Pin already has stray recSeq=3 queued
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(writes.filter((w) => w[0] === 0x65).length, 1, 'Rest-period stray record must still be ACKed with 0x65');

  // B4. Set #2 starts INSTANTLY (0 ms), snapshots v2SetStartSeq=3 -> late-arriving recSeq=3 is ACKed & skipped, recSeq=4 counts as Rep #1!
  writes.length = 0;
  await api.startSetOnPin();
  assert.equal(api.setActive, true);
  assert.equal(api.v2SetStartSeq, 3, 'v2SetStartSeq must snapshot max(v2EbLastSeq=3, v2LastAckedSeq=2) = 3');
  assert.equal(writes.filter((w) => w[0] === 0x60).length, 0, 'Warm Set #2 must send ZERO 0x60 packets');

  resultChar.emit(makeFrag(3, buildRec({ sessId: 10, recSeq: 3, meanVelMmS: 520, romMm: 420 })));
  resultChar.emit(makeFrag(4, buildRec({ sessId: 10, recSeq: 4, meanVelMmS: 680, romMm: 490 })));
  for (let k = 0; k < 30; k++) await Promise.resolve();
  assert.equal(writes.filter((w) => w[0] === 0x65).length, 2, 'Both rest-period recSeq=3 and live recSeq=4 must be ACKed with 0x65');
  assert.equal(api.currentReps.length, 1, 'Rest-period stray recSeq=3 (<= v2SetStartSeq=3) must NOT count as a rep in Set #2');
  assert.ok(Math.abs(api.currentReps[0].meanVelocity - 0.68) < 0.001, 'Live recSeq=4 (> 3) must be recorded as Set #2 Rep #1');

  await drainAllTimers(api.stopSetOnPin(true));

  // B4b. If E4 ever drops to state=0x00 (waitingForQuality), v2IsSessionWarm() becomes FALSE and startSetOnPin() self-heals via 0x61->0x60!
  setChar.emit(makeE4(0, 0));
  assert.equal(api.v2IsSessionWarm(), false, 'E4 state=0x00 must disqualify warm fast-path');
  startOrder = 'e4_before_e1';
  writes.length = 0;
  await drainAllTimers(api.startSetOnPin());
  assert.equal(api.setActive, true);
  assert.equal(api.v2ActiveSessionId, 11, 'Dropping to E4=0x00 must trigger clean 0x61 -> 0x60 recovery to session 11');
  assert.ok(writes.some((w) => w[0] === 0x61) && writes.some((w) => w[0] === 0x60), 'Recovery from E4=0x00 must run 0x61 -> 0x60');
  assert.equal(writes.filter((w) => w[0] === 0x69).length, 0, 'E5 leaseMs=0 must NOT cause spurious 0x69 renewal before 40s');
  await drainAllTimers(api.stopSetOnPin(true));

  // B5. Manual rezeroPin() on V2 sends 0x61 (stop session 11) -> 0x60 (fresh session 12)
  writes.length = 0;
  await drainAllTimers(api.rezeroPin());
  const rzStopIdx = writes.findIndex((w) => w[0] === 0x61);
  const rzStartIdx = writes.findIndex((w) => w[0] === 0x60);
  assert.ok(rzStopIdx >= 0 && rzStartIdx > rzStopIdx, 'V2 rezeroPin must send 0x61 -> 0x60');
  assert.equal(api.v2ActiveSessionId, 12, 'V2 rezeroPin must start fresh session 12');
  assert.equal(api.v2IsSessionWarm(), true);

  // B6. Disconnect sends 0x61 (session 12) + 0x69 0x01
  writes.length = 0;
  await drainAllTimers(api.disconnectPin());
  assert.ok(writes.some((w) => w[0] === 0x61 && new DataView(new Uint8Array(w).buffer).getUint32(5, true) === 12), 'Disconnect must stop session 12 with 0x61');
  assert.ok(writes.some((w) => w[0] === 0x69 && w[1] === 0x01), 'Disconnect must send 0x69 0x01 idleFg');
});

test('30. V2 r8: loweringWarnSound toggle (default false), iOS speech synthesis unlock/no-blind-cancel/deferred-interrupt/fi-voice/tts telemetry & set delete remaining-count toast + dismiss + undo', async () => {
  const { api, els, sandbox, timers, setNow } = loadApp();
  setNow(1700005000000);

  // 1. loweringWarnSound defaults to false; fast lowering (>0.60 m/s) records loweringVelocity WITHOUT firing soundLoweringWarn!
  assert.equal(api.vbtSettings.loweringWarnSound, false, 'loweringWarnSound must default to false');
  api.renderVbtSettingsCard();
  const lwChk = els.get('anaSettingsCard').querySelector('#anaLoweringWarnSound');
  assert.ok(lwChk && lwChk.checked === false, '#anaLoweringWarnSound checkbox must render unchecked by default');

  api.setActive = true;
  api.currentReps = [{ meanVelocity: 1.2, propulsiveVelocity: 1.2, propulsiveAcceleration: 3.0, rangeOfMotionCm: 48, loweringVelocity: null, power: 1200, t: Date.now() }];
  api.audioDiag.played = 0; api.audioDiag.wavPlayed = 0;
  // Simulate V1 0x06 fast eccentric (1300 mm/s = 1.30 m/s > 0.60)
  const mkEccPkt = (mmS) => {
    const b = new Uint8Array(5);
    const d = new DataView(b.buffer);
    b[0] = 0x06; d.setFloat32(1, mmS, true);
    return { target: { value: d } };
  };
  api.onNotification(mkEccPkt(1300));
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.ok(Math.abs(api.currentReps[0].loweringVelocity - 1.30) < 0.001, 'Fast eccentric velocity must still be recorded');
  assert.equal(api.audioDiag.played, 0, 'With loweringWarnSound=false, fast eccentric must NOT play soundLoweringWarn');

  // Enable loweringWarnSound via settings checkbox -> fast eccentric now plays soundLoweringWarn!
  lwChk.checked = true;
  lwChk.dispatch('change');
  assert.equal(api.vbtSettings.loweringWarnSound, true);
  api.onNotification(mkEccPkt(1350));
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.equal(api.audioDiag.played, 1, 'With loweringWarnSound=true, fast eccentric must play soundLoweringWarn');
  api.setActive = false;

  // 2. Speech synthesis: Finnish voice selection, gesture unlock without cancel, NO blind cancel when idle,
  //    60 ms deferred speak when interrupting speaking/pending, #anaTestSpeechBtn & tts= in SUMMARY
  const spoken = [];
  let cancelCount = 0;
  const fiVoice = { name: 'Satu', lang: 'fi-FI', default: false };
  const enVoice = { name: 'Samantha', lang: 'en-US', default: true };
  sandbox.speechSynthesis = {
    speaking: false,
    pending: false,
    getVoices: () => [enVoice, fiVoice],
    cancel() { cancelCount++; this.speaking = false; this.pending = false; },
    speak(u) {
      spoken.push(u);
      if (typeof u.onstart === 'function') u.onstart();
    }
  };
  api.refreshSpeechVoices();
  assert.equal(api.speechDiag.voices, 2);
  assert.equal(api.speechDiag.voiceName, 'Satu', 'Must prefer fi-FI voice');

  // Toggle #anaVoiceVelocity ON -> unlocks speechSynthesis with silent utterance (NO cancel!)
  const vvChk = els.get('anaSettingsCard').querySelector('#anaVoiceVelocity');
  vvChk.checked = true;
  vvChk.dispatch('change');
  assert.equal(api.speechDiag.unlocked, true);
  assert.equal(cancelCount, 0, 'Unlock must NOT call speechSynthesis.cancel()');
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].volume, 0);

  // Idle speakText via #anaTestSpeechBtn -> NO cancel() when idle, attaches fi-FI voice, updates speechDiag & SUMMARY
  const testSpeechBtn = els.get('anaSettingsCard').querySelector('#anaTestSpeechBtn');
  assert.ok(testSpeechBtn, '#anaTestSpeechBtn must exist in settings card');
  testSpeechBtn.dispatch('click');
  assert.equal(cancelCount, 0, 'Idle speakText must NOT call speechSynthesis.cancel()');
  assert.equal(spoken.length, 2);
  assert.equal(spoken[1].voice, fiVoice);
  assert.equal(spoken[1].lang, 'fi-FI');
  assert.equal(api.speechDiag.spoken, 1);
  assert.equal(api.speechDiag.started, 1);
  assert.ok(api.v2DiagSummary().includes('tts=v2/s1/1ok/0err'), `SUMMARY must include tts telemetry, got ${api.v2DiagSummary()}`);

  // Interrupting while speaking===true -> calls cancel() ONCE and defers speak() by 60 ms (iOS WebKit bug guard!)
  sandbox.speechSynthesis.speaking = true;
  const countBeforeInterrupt = spoken.length;
  api.speakRepVelocity(0.85);
  assert.equal(cancelCount, 1, 'Must call cancel() when interrupting active speech');
  assert.equal(spoken.length, countBeforeInterrupt, 'Speak after cancel() must be deferred 60 ms, not called synchronously');
  const deferTimer = timers.find((t) => !t.cleared && t.ms === 60);
  assert.ok(deferTimer, '60 ms defer timer must be scheduled');
  deferTimer.cleared = true;
  deferTimer.fn();
  assert.equal(spoken.length, countBeforeInterrupt + 1, 'Deferred utterance must speak after 60 ms');
  assert.equal(spoken[spoken.length - 1].text, 'nolla kahdeksan viisi');

  // 3. Set deletion: shows remaining-count toast, supports dismiss [✕] without restoring AND [Kumoa] restoring!
  const d = '2026-12-03';
  const mkSet = (tm) => ({ time: tm, exercise: 'Penkkipunnerrus', weightKg: 100, targetReps: 3, reps: [{ meanVelocity: 0.8, propulsiveVelocity: 0.8, propulsiveAcceleration: 2, rangeOfMotionCm: 45, loweringVelocity: 0.4, power: 800, t: Date.now() }] });
  api.workouts = [{ date: d, sets: [mkSet('08:53:20'), mkSet('08:53:58'), mkSet('08:54:28')] }];
  api.deleteSavedSet(d, 1);
  assert.equal(api.workouts[0].sets.length, 2, 'Set #2 must be removed from workouts');
  assert.equal(els.get('undoToastText').textContent, '✓ Sarja #2 poistettu (2 jäljellä)');
  assert.equal(els.get('undoToast').classList.contains('hidden'), false);
  // Dismiss via hideUndoToast() -> set stays deleted
  api.hideUndoToast();
  assert.equal(els.get('undoToast').classList.contains('hidden'), true);
  assert.equal(api.workouts[0].sets.length, 2);
  // Delete again and undo -> set restores!
  api.deleteSavedSet(d, 0);
  assert.equal(api.workouts[0].sets.length, 1);
  assert.equal(els.get('undoToastText').textContent, '✓ Sarja #1 poistettu (1 jäljellä)');
  api.performUndo();
  assert.equal(api.workouts[0].sets.length, 2, 'performUndo must restore deleted set');
});

test('31. Regression suite for BUG-01..BUG-14: storage/cycle sanitization, V2 drain/magic/fragSeq/loss, bench 0.72, qFromTwoVectors, advanceToNextBlock, escHtml XSS, empty SVGs, cutoff+rep, audio/TTS & connectPin cancel', async () => {
  // 1. BUG-01 & BUG-02: Corrupted storage & cycle must NOT crash startup; valid data & legacy sets preserved
  const validOldSet = {
    exercise: 'Maastaveto', weightKg: 140, targetReps: 3, touchAndGo: true, time: '19:26:46',
    reps: [{ meanVelocity: 0.45, rangeOfMotionCm: 42, power: 618, loweringVelocity: null, propulsiveVelocity: 0.48 }]
  };
  const { api: corruptApi, els: corruptEls } = loadApp({
    initialStorage: {
      gpath_exercises_v1: JSON.stringify([null, 123, '', '   ']),
      gpath_workouts_v1: JSON.stringify([
        null,
        { date: 'bad-date', sets: [validOldSet] },
        { date: '2026-10-29', sets: [null, {}, { exercise: '', reps: [null, {}] }, validOldSet] }
      ]),
      gpath_vbt_settings_v1: JSON.stringify({
        goal: 'bad', audioMode: 'bad', mvtOverride: [], refMax: { squat: 'bad', bench: null },
        cycle: { active: true }
      })
    }
  });
  assert.ok(corruptApi.exercises.includes('Jalkakyykky') && corruptApi.exercises.length >= 4, 'Corrupt exercises falls back to defaults');
  assert.equal(corruptApi.workouts.length, 1, 'Only valid 2026-10-29 workout retained');
  assert.equal(corruptApi.workouts[0].sets.length, 1, 'Empty/null sets pruned while valid legacy set retained');
  assert.equal(corruptApi.workouts[0].sets[0].touchAndGo, true, 'Extra set fields preserved');
  assert.equal(corruptApi.workouts[0].sets[0].reps[0].loweringVelocity, null, 'Null loweringVelocity preserved');
  assert.equal(corruptApi.workouts[0].sets[0].reps[0].propulsiveVelocity, 0.48, 'Extra rep fields preserved');
  assert.equal(corruptApi.vbtSettings.cycle, null, 'Corrupt cycle reset to null');
  assert.equal(corruptApi.getCycle(), null);
  assert.equal(corruptApi.getCycleState('2026-12-03'), null);
  assert.ok(!Array.isArray(corruptApi.vbtSettings.mvtOverride));
  assert.ok(!Array.isArray(corruptApi.vbtSettings.refMax));
  // Verify startup event listeners actually bound (click connectBtn shouldn't throw)
  assert.ok(corruptEls.get('connectBtn'));

  // 2. BUG-04, BUG-05, BUG-07: V2 magic, fragSeq, problemBits/terminalLoss & disconnectPin drain
  const { api, els, sandbox, timers, setNow, advanceMs } = loadApp();
  setNow(1700006000000);

  const bootId = new Uint8Array([0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]);
  function makeGpv2({ magic = 'GPV2', kind = 2, flags = 1, sessId = 20, recSeq = 1, problemBits = 0, terminalLoss = 0, fragSeq = recSeq } = {}) {
    const rec = new Uint8Array(128);
    const dv = new DataView(rec.buffer);
    for (let i = 0; i < 4; i++) rec[i] = magic.charCodeAt(i);
    rec[4] = 2; rec[5] = kind;
    dv.setUint16(6, flags, true);
    rec.set(bootId, 8);
    dv.setUint32(0x10, sessId, true);
    dv.setUint32(0x14, recSeq, true);
    dv.setUint32(0x20, 1, true);
    dv.setUint32(0x24, recSeq, true);
    dv.setFloat32(0x40, 620, true);
    dv.setFloat32(0x48, 460, true);
    rec[0x5C] = 1; rec[0x5E] = 1;
    dv.setUint32(0x70, problemBits, true);
    dv.setUint32(0x78, terminalLoss, true);
    dv.setUint32(124, api.v2Crc32(rec, 124), true);
    if (fragSeq !== null) rec.fragSeq = fragSeq;
    return rec;
  }

  assert.equal(api.v2ParseResultRecord(makeGpv2({ magic: 'BAD!' })), null, 'BUG-07: non-GPV2 magic must return null');
  assert.equal(api.v2ParseResultRecord(makeGpv2({ recSeq: 5, fragSeq: 9 })), null, 'BUG-07: recSeq !== fragSeq must return null');
  const lossRec = api.v2ParseResultRecord(makeGpv2({ kind: 5, recSeq: 7, problemBits: 0x05, terminalLoss: 2 }));
  assert.ok(lossRec);
  assert.equal(lossRec.problemBits, 0x05, 'BUG-05: problemBits must be parsed');
  assert.equal(lossRec.terminalLoss, 2, 'BUG-05: terminalLoss must be parsed');
  assert.equal(lossRec.hasTerminalLoss, true, 'BUG-05: hasTerminalLoss must be true');

  // disconnectPin drains delayed 0xD2 (including kind=5 terminalLoss) before state=8 and 0x69 0x01
  const makeChar = (initialBytes = null, onWrite = null) => {
    const listeners = [];
    return {
      addEventListener(t, fn) { if (t === 'characteristicvaluechanged') listeners.push(fn); },
      removeEventListener(t, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
      async startNotifications() {},
      async readValue() { return new DataView(new Uint8Array(initialBytes || []).buffer); },
      async writeValueWithResponse(v) { if (onWrite) await onWrite(new Uint8Array(v)); },
      emit(b) {
        const dv = b instanceof DataView ? b : new DataView(new Uint8Array(b).buffer);
        listeners.slice().forEach((fn) => fn({ target: { value: dv } }));
      }
    };
  };
  const makeEB = (state, sessId, reqId, lastSeq = 0) => {
    const b = new Uint8Array(20); const dv = new DataView(b.buffer);
    b[0] = 0xEB; b[1] = 0x02; b[2] = state; dv.setUint32(4, sessId, true); dv.setUint32(8, reqId, true); dv.setUint32(12, lastSeq, true);
    return b;
  };
  const makeFrag = (seq, rec) => {
    const f = new Uint8Array(8 + 128); const dv = new DataView(f.buffer);
    f[0] = 0xD2; f[1] = 0x02; dv.setUint32(2, seq, true); dv.setUint16(6, 0, true); f.set(rec, 8);
    return new DataView(f.buffer);
  };

  let curSess = 0, curReq = 0, curEbState = 0;
  const writes = [];
  let cmdChar, sessChar, setChar, resultChar, transferChar;
  cmdChar = makeChar(null, async (bytes) => {
    writes.push(Array.from(bytes));
    const op = bytes[0];
    const dvb = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (op === 0x06) queueMicrotask(() => cmdChar.emit([0x86]));
    else if (op === 0x69) queueMicrotask(() => cmdChar.emit([0xE5, 0x01, bytes[1], 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    else if (op === 0x64) queueMicrotask(() => transferChar.emit(makeEB(curEbState, curSess, curReq, 0)));
    else if (op === 0x60) {
      curReq = dvb.getUint32(1, true); curSess = 20; curEbState = 2;
      queueMicrotask(() => {
        transferChar.emit(makeEB(2, curSess, curReq, 0));
        const e1 = new Uint8Array(20); e1[0] = 0xE1; e1[1] = 0x02; e1[4] = 3; e1[17] = 2;
        sessChar.emit(e1);
        const e4 = new Uint8Array(20); e4[0] = 0xE4; e4[1] = 0x01; e4[2] = 1;
        setChar.emit(e4);
      });
    } else if (op === 0x61) {
      curReq = dvb.getUint32(1, true);
      curEbState = 7; // draining first!
      queueMicrotask(() => transferChar.emit(makeEB(7, curSess, curReq, 0)));
      sandbox.setTimeout(() => {
        resultChar.emit(makeFrag(1, makeGpv2({ kind: 5, sessId: curSess, recSeq: 1, problemBits: 0x04, terminalLoss: 3 })));
      }, 120);
      sandbox.setTimeout(() => {
        curEbState = 8;
        transferChar.emit(makeEB(8, curSess, curReq, 1));
      }, 220);
    }
  });
  sessChar = makeChar([0xE1, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0]);
  setChar = makeChar([0xE4, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  resultChar = makeChar();
  transferChar = makeChar(makeEB(0, 0, 0, 0));
  const charMap = new Map([
    [api.V2_CHR_CMD_UUID, cmdChar],
    [api.V2_CHR_CAPS_UUID, makeChar([0xEA, 0x02, 0x02, 0x08, ...bootId, 0xFF, 0x03, 0, 0, 2, 1, 2, 2])],
    [api.V2_CHR_SESSION_UUID, sessChar],
    [api.V2_CHR_CALIB_UUID, makeChar([0xE2, 0x01, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 3, 0, 0])],
    [api.V2_CHR_SET_UUID, setChar],
    [api.V2_CHR_POWER_UUID, makeChar([0xEC, 0x01, 0x11, 0x55, 0xF1, 0x0E, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    [api.V2_CHR_RESULT_UUID, resultChar],
    [api.V2_CHR_TRANSFER_UUID, transferChar]
  ]);
  const mockDev = {
    name: 'GPATH_Sensor', addEventListener() {}, removeEventListener() {},
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return {
          async getPrimaryService(u) {
            if (u !== api.V2_SERVICE_UUID) throw new Error('NotFound');
            return { async getCharacteristic(c) { if (!charMap.has(c)) throw new Error('NotFound'); return charMap.get(c); } };
          }
        };
      },
      disconnect() { this.connected = false; }
    }
  };
  sandbox.navigator.bluetooth = { async requestDevice() { return mockDev; } };
  const drainTimers = async (promise) => {
    let done = false;
    const p = promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 400 && !done; i++) {
      for (let k = 0; k < 25; k++) await Promise.resolve();
      const pending = timers.filter((t) => !t.cleared).sort((a, b) => a.ms - b.ms);
      if (pending.length) { pending[0].cleared = true; pending[0].fn(); }
    }
    return p;
  };
  await api.connectPin();
  await drainTimers(api.v2WarmupPromise);
  writes.length = 0;
  await drainTimers(api.disconnectPin());
  const ackIdx = writes.findIndex((w) => w[0] === 0x65);
  const idleIdx = writes.findIndex((w) => w[0] === 0x69 && w[1] === 0x01);
  assert.ok(ackIdx >= 0 && idleIdx > ackIdx, 'BUG-04: disconnectPin must drain & ACK 0xD2 before 0x69 0x01');
  assert.equal(api.v2Diag.loss, 1, 'BUG-05: kind=5 terminalLoss must increment v2Diag.loss');
  assert.ok(api.v2DiagSummary().includes('loss=1'), 'BUG-05: SUMMARY must include loss=1');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-loss' && e.msg.includes('0x4') && e.msg.includes('terminalLoss=3')));

  // 3. BUG-06: Bench 0.72 m/s zone
  const benchZone = api.classifyVbtVelocity('Penkkipunnerrus', 0.72);
  assert.ok(benchZone && benchZone.key === 'str-spd', `BUG-06: 0.72 m/s bench must be str-spd, got ${benchZone && benchZone.key}`);

  // 4. BUG-10: qFromTwoVectors antiparallel X-axis
  const q180 = api.qFromTwoVectors([1, 0, 0], [-1, 0, 0]);
  assert.ok(Math.abs(Math.hypot(...q180) - 1) < 1e-6, 'BUG-10: unit quaternion');
  // Rotate [1,0,0] by q180: q * [0,1,0,0] * q^-1 -> [-1, 0, 0]
  const [qw, qx, qy, qz] = q180;
  const rx = qw*qw + qx*qx - qy*qy - qz*qz;
  assert.ok(Math.abs(rx - (-1)) < 1e-6, `BUG-10: q180 must rotate [1,0,0] to [-1,0,0], got rx=${rx}`);

  // 5. BUG-11: advanceToNextBlock clears current week insert
  els.get('workoutDate').value = '2026-11-02';
  api.startCycle('2026-11-02', [{ phase: 'accum', weeks: 2 }, { phase: 'trans', weeks: 2 }]);
  api.insertDeloadThisWeek();
  assert.equal(api.getCycleState('2026-11-02').wave, 'deload');
  api.advanceToNextBlock();
  const stAfter = api.getCycleState('2026-11-02');
  assert.equal(stAfter.phase.key, 'trans');
  assert.ok(!stAfter.inserted, 'BUG-11: inserted deload must be cleared on advanceToNextBlock');
  assert.notEqual(stAfter.wave, 'deload');

  // 6. BUG-12: escHtml XSS protection
  const xssName = 'Jalkakyykky <img src=x onerror=alert(1)>';
  assert.equal(api.escHtml(xssName), 'Jalkakyykky &lt;img src=x onerror=alert(1)&gt;');
  api.workouts = [
    { date: '2026-10-15', sets: [{ exercise: xssName, weightKg: 100, targetReps: 5, reps: [makeRep(0.7, 50)] }] },
    { date: '2026-11-02', sets: [{ exercise: xssName, weightKg: 100, targetReps: 5, reps: [makeRep(0.5, 50)] }] }
  ];
  api.renderCycleCard();
  assert.ok(!els.get('anaCycleCard').innerHTML.includes('<img src=x'), 'BUG-12: renderCycleCard must escape exercise HTML');
  const planHtml = api.buildDailyPlanHTML({ stage: 'needRef', exercise: xssName, goal: { short: 'Voima' }, refVel: [0.5, 0.7], refRange: [80, 100] }, { fullDetails: true });
  assert.ok(!planHtml.includes('<img src=x'), 'BUG-12: buildDailyPlanHTML must escape exercise HTML');

  // 7. BUG-13: Empty SVG guards
  assert.equal(api.buildTrendSVG([]), '', 'BUG-13: buildTrendSVG([]) returns empty string');
  assert.equal(api.buildLVProfileSVG({ points: [], allPoints: [] }), '', 'BUG-13: buildLVProfileSVG empty returns empty string');

  // 8. BUG-08: cutoff + rep sound deduplication when autoStopOnCutoff === false
  api.vbtSettings.mode = 'guided';
  api.vbtSettings.autoStopOnCutoff = false;
  api.vbtSettings.cutoffSound = true;
  api.vbtSettings.audioMode = 'loud';
  els.get('exerciseSelect').value = 'Penkkipunnerrus';
  els.get('weightInput').value = '100';
  els.get('targetRepsInput').value = '5';
  api.activeSetMeta = { exercise: 'Penkkipunnerrus', weightKg: 100, targetReps: 5 };
  api.currentReps = [makeRep(0.80, 45), makeRep(0.40, 45)]; // 50% VL > 15% cutoff
  const wavBeforeCut = api.audioDiag.wavPlayed;
  api.handlePostLiveRep(0.40);
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.equal(api.audioDiag.wavPlayed, wavBeforeCut + 1, 'BUG-08: only soundCutoff() plays (no duplicate soundRep())');

  // 9. BUG-09: Frozen-clock keepWarm restart, unlockSpeechSynthesis order, speakText onDone, playExtraRepVoiceCue cancel timestamp
  let fakeCtxTime = 1.0;
  sandbox.AudioContext = class {
    constructor() { this.state = 'running'; this.destination = {}; }
    get currentTime() { return fakeCtxTime; }
    resume() { return Promise.resolve(); }
    createBuffer() { return {}; }
    createBufferSource() { return { connect() {}, start() {} }; }
    createOscillator() { return { type: 'sine', frequency: { value: 0, setValueAtTime() {} }, connect() {}, start() {}, stop() {}, disconnect() {} }; }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
  };
  api.vbtSettings.audioMode = 'ambient';
  api.audioCtx = null;
  api.setActive = true;
  api.playWebAudioCue([{ freq: 880, durationMs: 100 }], 'rep', true);
  const oldOsc = api.keepWarmOsc;
  advanceMs(500); // fakeCtxTime still 1.0 -> frozen!
  api.playWebAudioCue([{ freq: 880, durationMs: 100 }], 'rep', true);
  assert.ok(api.keepWarmOsc && api.keepWarmOsc !== oldOsc, 'BUG-09: frozen-clock watchdog must restart keepWarmOsc');
  api.setActive = false;

  api.speechDiag.unlocked = false;
  sandbox.speechSynthesis = {
    speaking: false, pending: false,
    getVoices: () => [],
    cancel() {},
    speak() { throw new Error('tts-blocked'); }
  };
  api.unlockSpeechSynthesis();
  assert.equal(api.speechDiag.unlocked, false, 'BUG-09: failed speak() must NOT mark speechDiag.unlocked = true');

  const spoken = [];
  let speakingFlag = true;
  sandbox.speechSynthesis = {
    get speaking() { return speakingFlag; },
    set speaking(v) { speakingFlag = v; },
    pending: false,
    getVoices: () => [],
    cancel() { speakingFlag = false; },
    speak(u) { spoken.push(u); }
  };
  let done1 = false, done2 = false;
  api.speakText('eka', { onDone: () => { done1 = true; } });
  api.speakText('toka', { onDone: () => { done2 = true; } });
  assert.equal(done1, true, 'BUG-09: superseded deferred speakText must invoke previous onDone');
  assert.equal(done2, false);
  const t2 = timers.find((t) => !t.cleared && t.ms >= 10 && t.ms <= 60);
  assert.ok(t2, 'BUG-09: second speakText after recent cancel must defer ~60 ms');
  t2.cleared = true; t2.fn();
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].text, 'toka');

  // playExtraRepVoiceCue cancel updates speechLastCancelAt -> subsequent fallback speakText defers 60 ms
  speakingFlag = true;
  const spokenBeforeCue = spoken.length;
  sandbox.Audio = class {
    constructor() {}
    load() {} pause() {}
    play() { return Promise.reject(new Error('blocked')); }
  };
  api.playExtraRepVoiceCue();
  for (let k = 0; k < 5; k++) await Promise.resolve();
  assert.equal(spoken.length, spokenBeforeCue, 'BUG-09: speakText right after playExtraRepVoiceCue cancel() must defer');

  // 10. BUG-14: connectPin cancellation does NOT call console.error
  const origErr = sandbox.console.error;
  let errCount = 0;
  sandbox.console.error = () => { errCount++; };
  sandbox.navigator.bluetooth = { async requestDevice() { const e = new Error('User cancelled'); e.name = 'NotFoundError'; throw e; } };
  api.bleDevice = null;
  api.dataChar = null;
  await api.connectPin();
  sandbox.console.error = origErr;
  assert.equal(errCount, 0, 'BUG-14: User-cancelled connectPin must not call console.error');
});

test('32. Selected exercise persistence, V2 15s drain wait, IMU_RANGE_LIMIT & uncapped kind=2 logging', async () => {
  // 1. KEY_SELECTED_EXERCISE persistence + ADD_NEW_EX_VALUE keeps lastSelectedExercise
  const app1 = loadApp();
  assert.equal(app1.els.get('exerciseSelect').value, 'Jalkakyykky', 'Default without saved exercise must be exercises[0] (Jalkakyykky)');
  app1.els.get('exerciseSelect').value = 'Maastaveto';
  app1.els.get('exerciseSelect').dispatch('change');
  assert.equal(JSON.parse(app1.storage.get(app1.api.KEY_SELECTED_EXERCISE)), 'Maastaveto');

  const app2 = loadApp({ initialStorage: Object.fromEntries(app1.storage) });
  assert.equal(app2.els.get('exerciseSelect').value, 'Maastaveto', 'Reload must restore saved KEY_SELECTED_EXERCISE');
  app2.els.get('exerciseSelect').value = app2.api.ADD_NEW_EX_VALUE;
  app2.els.get('exerciseSelect').dispatch('change');
  assert.equal(app2.els.get('exerciseSelect').value, 'Maastaveto', 'Selecting ADD_NEW_EX_VALUE must restore Maastaveto instead of Jalkakyykky');
  assert.equal(app2.els.get('inlineExerciseForm').classList.contains('hidden'), false);

  // 2. V2 rezeroPin() with 15,000 ms eb.state=7 -> eb.state=9 drain simulation (no duplicate 0x61 or E0 60 03)
  const { api, els, sandbox, timers, setNow, advanceMs } = loadApp();
  setNow(1700007000000);
  const bootId = [0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88];
  const makeChar = (initialBytes = null, onWrite = null) => {
    const listeners = [];
    return {
      addEventListener(t, fn) { if (t === 'characteristicvaluechanged') listeners.push(fn); },
      removeEventListener(t, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
      async startNotifications() {},
      async readValue() { return new DataView(new Uint8Array(initialBytes || []).buffer); },
      async writeValueWithResponse(v) { if (onWrite) await onWrite(new Uint8Array(v)); },
      emit(b) {
        const dv = b instanceof DataView ? b : new DataView(new Uint8Array(b).buffer);
        listeners.slice().forEach((fn) => fn({ target: { value: dv } }));
      }
    };
  };
  const makeEB = (state, sessId, reqId, lastSeq = 0, flags = 0) => {
    const b = new Uint8Array(20); const dv = new DataView(b.buffer);
    b[0] = 0xEB; b[1] = 0x02; b[2] = state; dv.setUint32(4, sessId, true); dv.setUint32(8, reqId, true); dv.setUint32(12, lastSeq, true);
    b[18] = flags;
    return b;
  };
  const makeGpv2 = ({ kind = 2, flags = 1, sessId = 10, recSeq = 1, meanVelMmS = 650, romMm = 480, phase = 1, reasonCode = 0, subKind = 1, problemBits = 0, terminalLoss = 0 }) => {
    const rec = new Uint8Array(128);
    const dv = new DataView(rec.buffer);
    rec[0] = 0x47; rec[1] = 0x50; rec[2] = 0x56; rec[3] = 0x32;
    rec[4] = 2; rec[5] = kind;
    dv.setUint16(6, flags, true);
    rec.set(bootId, 8);
    dv.setUint32(0x10, sessId, true);
    dv.setUint32(0x14, recSeq, true);
    dv.setUint32(0x20, 1, true);
    dv.setUint32(0x24, recSeq, true);
    dv.setFloat32(0x40, meanVelMmS, true);
    dv.setFloat32(0x48, romMm, true);
    rec[0x5C] = phase;
    rec[0x5D] = reasonCode;
    rec[0x5E] = subKind;
    dv.setUint32(0x70, problemBits, true);
    dv.setUint32(0x78, terminalLoss, true);
    dv.setUint32(124, api.v2Crc32(rec, 124), true);
    return rec;
  };
  const makeFrag = (seq, rec) => {
    const f = new Uint8Array(8 + 128); const dv = new DataView(f.buffer);
    f[0] = 0xD2; f[1] = 0x02; dv.setUint32(2, seq, true); dv.setUint16(6, 0, true); f.set(rec, 8);
    return new DataView(f.buffer);
  };

  let curSess = 0, curReq = 0, curEbState = 0, nextSessId = 10;
  const writes = [];
  let cmdChar, sessChar, setChar, resultChar, transferChar;
  cmdChar = makeChar(null, async (bytes) => {
    writes.push(Array.from(bytes));
    const op = bytes[0];
    const dvb = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (op === 0x06) queueMicrotask(() => cmdChar.emit([0x86]));
    else if (op === 0x69) queueMicrotask(() => cmdChar.emit([0xE5, 0x01, bytes[1], 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    else if (op === 0x64) queueMicrotask(() => transferChar.emit(makeEB(curEbState, curSess, curReq, 0)));
    else if (op === 0x60) {
      if (curEbState === 7) {
        queueMicrotask(() => cmdChar.emit([0xE0, 0x60, 0x03]));
        return;
      }
      curReq = dvb.getUint32(1, true);
      curSess = nextSessId++;
      curEbState = 2;
      queueMicrotask(() => {
        transferChar.emit(makeEB(2, curSess, curReq, 0));
        const e1 = new Uint8Array(20); e1[0] = 0xE1; e1[1] = 0x02; e1[4] = 3; e1[17] = 2;
        sessChar.emit(e1);
        const e4 = new Uint8Array(20); e4[0] = 0xE4; e4[1] = 0x01; e4[2] = 1;
        setChar.emit(e4);
      });
    } else if (op === 0x61) {
      curReq = dvb.getUint32(1, true);
      curEbState = 7;
      queueMicrotask(() => transferChar.emit(makeEB(7, curSess, curReq, 0, 0x03)));
      sandbox.setTimeout(() => {
        curEbState = 9;
        transferChar.emit(makeEB(9, curSess, curReq, 0, 0x00));
      }, 15000);
    }
  });
  sessChar = makeChar([0xE1, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0]);
  setChar = makeChar([0xE4, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  resultChar = makeChar();
  transferChar = makeChar(makeEB(0, 0, 0, 0));
  const charMap = new Map([
    [api.V2_CHR_CMD_UUID, cmdChar],
    [api.V2_CHR_CAPS_UUID, makeChar([0xEA, 0x02, 0x02, 0x08, ...bootId, 0xFF, 0x03, 0, 0, 2, 1, 2, 2])],
    [api.V2_CHR_SESSION_UUID, sessChar],
    [api.V2_CHR_CALIB_UUID, makeChar([0xE2, 0x01, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 3, 0, 0])],
    [api.V2_CHR_SET_UUID, setChar],
    [api.V2_CHR_POWER_UUID, makeChar([0xEC, 0x01, 0x11, 0x55, 0xF1, 0x0E, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    [api.V2_CHR_RESULT_UUID, resultChar],
    [api.V2_CHR_TRANSFER_UUID, transferChar]
  ]);
  const mockDev = {
    name: 'GPATH_Sensor', addEventListener() {}, removeEventListener() {},
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return {
          async getPrimaryService(u) {
            if (u !== api.V2_SERVICE_UUID) throw new Error('NotFound');
            return { async getCharacteristic(c) { if (!charMap.has(c)) throw new Error('NotFound'); return charMap.get(c); } };
          }
        };
      },
      disconnect() { this.connected = false; }
    }
  };
  sandbox.navigator.bluetooth = { async requestDevice() { return mockDev; } };
  const drainTimers = async (promise) => {
    let done = false;
    let val;
    const p = promise.then((v) => { done = true; val = v; }, (e) => { done = true; throw e; });
    for (let i = 0; i < 400 && !done; i++) {
      for (let k = 0; k < 25; k++) await Promise.resolve();
      const pending = timers.filter((t) => !t.cleared).sort((a, b) => a.ms - b.ms);
      if (pending.length) { pending[0].cleared = true; advanceMs(pending[0].ms); pending[0].fn(); }
    }
    await p;
    return val;
  };

  await api.connectPin();
  await drainTimers(api.v2WarmupPromise);
  assert.equal(api.v2ActiveSessionId, 10);

  writes.length = 0;
  api.bleDiagLog.length = 0;
  await drainTimers(api.rezeroPin());
  assert.equal(writes.filter((w) => w[0] === 0x61).length, 1, 'rezeroPin must send only one 0x61 during 15s drain');
  assert.equal(writes.filter((w) => w[0] === 0x60).length, 1, 'rezeroPin must start fresh session with 0x60 after drain completes');
  assert.ok(!api.bleDiagLog.some((e) => e.kind === 'v2-start-err'), 'rezeroPin must NOT trigger E0 60 03');
  assert.equal(api.v2ActiveSessionId, 11);
  assert.equal(api.v2IsSessionWarm(), true);

  // Verify drain_timeout when waitMs < 15000 and v2StartSetCommand waits without duplicate 0x61
  writes.length = 0;
  api.bleDiagLog.length = 0;
  const stopRes = await drainTimers(api.v2StopSetCommand({ waitTerminal: true, waitMs: 500 }));
  assert.equal(stopRes.ok, false);
  assert.equal(stopRes.reason, 'drain_timeout');
  assert.equal(stopRes.ebState, 7);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-stop-timeout'));
  assert.ok(!api.bleDiagLog.some((e) => e.kind === 'v2-stop'));
  await drainTimers(api.v2StartSetCommand());
  assert.equal(writes.filter((w) => w[0] === 0x61).length, 1, 'v2StartSetCommand in state=7 must wait via v2WaitForTerminalEb without duplicate 0x61');
  assert.equal(api.v2ActiveSessionId, 12);

  // 3. IMU_RANGE_LIMIT (kind=3, problemBits=0x08) warning once per set vs kind=5 stat0x70=0x248
  await api.startSetOnPin();
  assert.equal(api.setActive, true);
  api.bleDiagLog.length = 0;
  resultChar.emit(makeFrag(1, makeGpv2({ kind: 3, sessId: 12, recSeq: 1, problemBits: 0x08, terminalLoss: 0 })));
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.v2Diag.imuRange, 1);
  assert.ok(api.v2DiagSummary().includes('imuRange=1'));
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-loss' && e.msg.includes('[IMU_RANGE_LIMIT]')));
  assert.equal(els.get('pinNoticeToast').classList.contains('hidden'), false, 'IMU_RANGE_LIMIT must show #pinNoticeToast');
  assert.ok(els.get('pinNoticeToastText').textContent.includes('IMU_RANGE_LIMIT'));

  els.get('pinNoticeToast').classList.add('hidden');
  resultChar.emit(makeFrag(2, makeGpv2({ kind: 3, sessId: 12, recSeq: 2, problemBits: 0x08, terminalLoss: 0 })));
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.v2Diag.imuRange, 2);
  assert.equal(els.get('pinNoticeToast').classList.contains('hidden'), true, 'IMU_RANGE_LIMIT toast must show at most once per set');

  api.bleDiagLog.length = 0;
  resultChar.emit(makeFrag(3, makeGpv2({ kind: 5, sessId: 12, recSeq: 3, problemBits: 0x248, terminalLoss: 0 })));
  for (let k = 0; k < 20; k++) await Promise.resolve();
  assert.equal(api.v2Diag.imuRange, 2, 'kind=5 0x70=0x248 must NOT increment v2Diag.imuRange');
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-loss' && e.msg.includes('stat0x70=0x248(584)')));
  assert.ok(!api.bleDiagLog.some((e) => e.msg.includes('IMU_RANGE_LIMIT')), 'kind=5 must NOT emit IMU_RANGE_LIMIT');

  // 4. Uncapped kind=2 logging (even when v2Diag.recLogged = 50, both valid=1 and valid=0)
  api.v2Diag.recLogged = 50;
  api.bleDiagLog.length = 0;
  resultChar.emit(makeFrag(4, makeGpv2({ kind: 2, flags: 0x0001, sessId: 12, recSeq: 4, meanVelMmS: 650, romMm: 480, phase: 1, reasonCode: 0, subKind: 1 })));
  resultChar.emit(makeFrag(5, makeGpv2({ kind: 2, flags: 0x0002, sessId: 12, recSeq: 5, meanVelMmS: 120, romMm: 150, phase: 2, reasonCode: 4, subKind: 0 })));
  for (let k = 0; k < 25; k++) await Promise.resolve();
  const recLogs = api.bleDiagLog.filter((e) => e.kind === 'v2-rec');
  assert.equal(recLogs.length, 2, 'Both valid=1 and valid=0 kind=2 records must log even when recLogged >= 40');
  assert.ok(recLogs[0].msg.includes('kind=2 ph=1 valid=1') && recLogs[0].msg.includes('rom=48.0cm') && recLogs[0].msg.includes('fl=0x1') && recLogs[0].msg.includes('rc=0') && recLogs[0].msg.includes('sub=1'));
  assert.ok(recLogs[1].msg.includes('kind=2 ph=2 valid=0') && recLogs[1].msg.includes('rom=15.0cm') && recLogs[1].msg.includes('fl=0x2') && recLogs[1].msg.includes('rc=4') && recLogs[1].msg.includes('sub=0'));

  await drainTimers(api.disconnectPin());
});

test('33. 2026-12-08 Jalkakyykky baseStrength replay: 70% anchor guard, RIR 3-4 targeting, dynamic plan scaling & mid-session "+1 toisto" cue', () => {
  const { api, els } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';
  els.get('workoutDate').value = '2026-12-08';

  // Exact 2026-12-08 squat session from user CSV
  const s1_110x5 = {
    exercise: 'Jalkakyykky', weightKg: 110, targetReps: 5,
    reps: [
      makeRep(0.604, 69.4, { low: 0.547 }),
      makeRep(0.642, 67.5, { low: 0.348 }),
      makeRep(0.585, 62.9, { low: 0.336 }),
      makeRep(0.588, 61.0, { low: 0.654 }),
      makeRep(0.594, 65.4, { low: 0.136 })
    ]
  };
  const sAnchor_125x3 = {
    exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3,
    reps: [
      makeRep(0.531, 69.7, { low: 0.264 }),
      makeRep(0.520, 66.9, { low: 0.356 }),
      makeRep(0.461, 60.5, { low: 0.617 })
    ]
  };
  const s2_125x6 = {
    exercise: 'Jalkakyykky', weightKg: 125, targetReps: 6,
    reps: [
      makeRep(0.531, 69.7, { low: 0.264 }),
      makeRep(0.520, 66.9, { low: 0.356 }),
      makeRep(0.461, 60.5, { low: 0.617 }),
      makeRep(0.467, 65.4, { low: 0.614 }),
      makeRep(0.420, 63.1, { low: 0.631 }),
      makeRep(0.386, 63.6, { low: 0.148 })
    ]
  };
  const s3_125x4 = {
    exercise: 'Jalkakyykky', weightKg: 125, targetReps: 4,
    reps: [
      makeRep(0.534, 66.1, { low: 0.591 }),
      makeRep(0.539, 68.1, { low: 0.666 }),
      makeRep(0.531, 70.3, { low: 0.555 }),
      makeRep(0.486, 70.4, { low: 0.086 })
    ]
  };
  const s4_125x3 = {
    exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3,
    reps: [
      makeRep(0.553, 65.7, { low: 0.548 }),
      makeRep(0.495, 66.9, { low: 0.610 }),
      makeRep(0.505, 65.6, { low: 0.222 })
    ]
  };
  const s5_125x3 = {
    exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3,
    reps: [
      makeRep(0.535, 65.5, { low: 0.593 }),
      makeRep(0.501, 64.5, { low: 0.604 }),
      makeRep(0.467, 64.8, { low: 0.134 })
    ]
  };
  const s6_125x3 = {
    exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3,
    reps: [
      makeRep(0.545, 66.7, { low: 0.619 }),
      makeRep(0.531, 67.0, { low: 0.644 }),
      makeRep(0.521, 68.4, { low: 0.249 })
    ]
  };
  const s7_125x6 = {
    exercise: 'Jalkakyykky', weightKg: 125, targetReps: 6,
    reps: [
      makeRep(0.526, 66.4, { low: 0.585 }),
      makeRep(0.495, 65.0, { low: 0.332 }),
      makeRep(0.446, 60.8, { low: 0.612 }),
      makeRep(0.462, 65.9, { low: 0.624 }),
      makeRep(0.428, 67.4, { low: 0.628 }),
      makeRep(0.367, 70.2, { low: 0.117 })
    ]
  };

  // 1. Set 1 (5x110 kg, ~66% 1RM, RIR 7) must NOT lock daily work sets -> needRef (asks for ~75% anchor like 3x125)
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5] }];
  const pAfter1 = api.computeDailyPlan('Jalkakyykky', '2026-12-08');
  assert.equal(pAfter1.stage, 'needRef', '5x110 kg (~66% 1RM) must stay in needRef and request an anchor set');
  assert.ok(pAfter1.refLoad >= 117.5 && pAfter1.refLoad <= 127.5, `Expected ~75% anchor recommendation, got ${pAfter1.refLoad}`);

  // 2. With clean 3x125 kg anchor after 5x110, baseStrength v2.1 uses rirMin=2 (RIR 2-4 target) and stays within 76-80% window (4-6 reps)
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5, sAnchor_125x3] }];
  const pAfterAnchor = api.computeDailyPlan('Jalkakyykky', '2026-12-08');
  assert.equal(pAfterAnchor.stage, 'plan');
  assert.equal(pAfterAnchor.rirMin, 2, 'baseStrength v2.1 must use rirMin=2 (RIR 2-4 target)');
  assert.ok(pAfterAnchor.reps >= 3 && pAfterAnchor.reps <= 6, `After 3x125 anchor, reps must fit 76-80% window, got ${pAfterAnchor.reps}`);

  // 3. Replaying actual session: Set 2 (6x125, VL 27.4%, RIR 1) without prior anchor must NOT lock 4x6x125!
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5, s2_125x6] }];
  const pAfter2 = api.computeDailyPlan('Jalkakyykky', '2026-12-08');
  assert.equal(pAfter2.stage, 'plan');
  assert.equal(pAfter2.doneSets, 1, 'Fatigued 6x125 set must count in doneSets');
  assert.equal(pAfter2.doneReps, 6, 'Fatigued 6x125 set must count in doneReps');
  assert.equal(pAfter2.sets, 4, 'baseStrength v2.1 set-based target stays 4 sets (no Prilepin 24-rep inflation)');
  assert.equal(pAfter2.remainingSets, 3, 'remainingSets = max(0, 4 - 1) = 3');
  assert.ok(pAfter2.adjust && pAfter2.adjust.repDropOption, 'Set 2 (VL 27.4%, RIR 1) must suggest autoregulation');
  assert.equal(pAfter2.adjust.repDropOption.reps, 4, 'Option B after Set 2 must suggest 4x125');
  assert.ok(pAfter2.reps < 6, `Plan headline reps must dynamically scale down from 6, got ${pAfter2.reps}`);
  assert.equal(pAfter2.sets, pAfter2.doneSets + pAfter2.remainingSets, 'Plan total sets must scale dynamically with doneSets + remainingSets');

  // 4. After Set 3 (4x125, VL 9.9%, RIR 5): Set 2 fatigue must NOT poison Set 3! No false drop to 3 reps; instead nudges out of RIR 5
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5, s2_125x6, s3_125x4] }];
  const pAfter3 = api.computeDailyPlan('Jalkakyykky', '2026-12-08');
  assert.ok(!pAfter3.adjust || pAfter3.adjust.type !== 'down', 'Clean Set 3 (VL 9.9%, RIR 5) must clear Set 2 fatigue and never drop to 3 reps');
  assert.equal(pAfter3.adjust && pAfter3.adjust.type, 'up', 'baseStrength RIR 5 set must nudge next set toward RIR 2-4');
  assert.equal(pAfter3.adjust.kind, 'reps');
  assert.ok(pAfter3.reps >= 4 && pAfter3.reps <= 5, `Next target reps after RIR 5 4x125 should stay in 4-5 range, got ${pAfter3.reps}`);
  const htmlAfter3 = api.buildDailyPlanHTML(pAfter3, { withButtons: true, dateStr: '2026-12-08' });
  assert.ok(htmlAfter3.includes('tavoite RIR 2–4'), 'Compact plan UI must explain RIR 2-4 rep nudge instead of weight-increase text');
  assert.ok(!htmlAfter3.includes('Prilepin'), 'baseStrength v2.1 UI card must not mention Prilepin');

  // 5. During Set 4 (3x125, VL 8.7%, RIR 5): mid-session work set MUST trigger "+1 toisto" voice cue
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5, s2_125x6, s3_125x4] }];
  api.activeSetMeta = { exercise: 'Jalkakyykky', weightKg: 125 };
  api.currentReps = s4_125x3.reps;
  const hint4 = api.liveExtraRepHint(3);
  assert.ok(hint4, 'Set 4 (3x125, VL 8.7%, RIR 5) must trigger "+1 toisto" cue mid-session');

  // 6. During Set 5 (3x125, VL 12.6%, RIR 5): VL >= 10% (0.5*20%) -> NO voice cue ("Ok sarja")
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5, s2_125x6, s3_125x4, s4_125x3] }];
  api.currentReps = s5_125x3.reps;
  assert.equal(api.liveExtraRepHint(3), null, 'Set 5 (3x125, VL 12.6% >= 10%) must NOT trigger "+1 toisto" cue');

  // 7. After Set 4 (3 done of 4 -> 1 remaining set): RIR 5 nudges reps 3 -> 4 (RIR 2-4), and after Set 5 (4 done of 4) work sets are complete
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5, s2_125x6, s3_125x4, s4_125x3] }];
  const pAfter4 = api.computeDailyPlan('Jalkakyykky', '2026-12-08');
  assert.equal(pAfter4.remainingSets, 1, 'After 3 of 4 work sets, remainingSets = 1');
  assert.equal(pAfter4.adjust && pAfter4.adjust.type, 'up');
  assert.equal(pAfter4.reps, 4, 'After RIR 5 3x125 set, next target must rise to 4x125');

  // 8. During Set 6 (4th work set, 3 done): MUST trigger "+1 toisto" cue (and cap at +2 reps max)
  api.currentReps = s6_125x3.reps;
  const hint6 = api.liveExtraRepHint(3);
  assert.ok(hint6, 'Set 6 (3x125, VL 4.3%, RIR 6) must trigger "+1 toisto" cue');
  // Cap check: 5 reps when target was 3 (+2 already added) -> must stop cueing
  api.currentReps = [...s6_125x3.reps, makeRep(0.518, 67), makeRep(0.515, 67)];
  assert.equal(api.liveExtraRepHint(3), null, 'Extra rep cue must stop after +2 bonus reps');

  // 9. Set 7 (6x125, VL 30.2%, RIR 1): RIR 1 confirmed & volume complete
  api.workouts = [w1029, w1111, w1121, { date: '2026-12-08', sets: [s1_110x5, s2_125x6, s3_125x4, s4_125x3, s5_125x3, s6_125x3, s7_125x6] }];
  const a7 = api.analyzeSet(s7_125x6.reps, 'Jalkakyykky', 125, { dateStr: '2026-12-08' });
  assert.equal(a7.rirEnd, 1, 'Set 7 (6x125, VL 30.2%) RIR estimate must remain 1');
  const pAfter7 = api.computeDailyPlan('Jalkakyykky', '2026-12-08');
  assert.equal(pAfter7.remainingReps, 0);
  assert.equal(pAfter7.remainingSets, 0);
});

test('34. 2026-12-14 deadlift improvements: V2 missed-concentric recovery, anchor gating, RIR 2-3 & progression', async () => {
  // 34a: BLE V2 missed concentric rep recovery (deadlift only)
  const { api, els, setNow } = loadApp();
  setNow(1700010000000);
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.cutoffSound = false;
  els.get('exerciseSelect').value = 'Maastaveto';
  els.get('weightInput').value = '120';
  els.get('targetRepsInput').value = '4';

  const makeRec = ({ kind, phase, validBit = true, windowId = 1, recSeq = 1, meanVel = 0.45, romCm = 42, startUs = 1000000, endUs = 2000000 } = {}) => ({
    sessionId: 1, recSeq, windowId, kind, phase, validBit,
    meanVel, peakVel: meanVel * 1.4, romCm, propVel: meanVel, propAcc: 0.1,
    startUs, endUs, flags: validBit ? 3 : 2, reasonCode: validBit ? 2 : 4, subKind: phase, problemBits: 0, hasTerminalLoss: false
  });

  api.setActive = true;
  api.setStartedAt = Date.now() - 5000;
  api.activeSetMeta = { exercise: 'Maastaveto', weightKg: 120, targetReps: 4, touchAndGo: false };
  api.currentReps = [];

  // Exact 2026-12-14 rep 1 pattern: win=7 kind=1 ph=1 -> kind=3 -> win=8 kind=2 ph=2 valid=1 mv=0.47 rom=73.4
  api.handleV2ResultRecord(makeRec({ kind: 1, phase: 1, validBit: false, windowId: 7, recSeq: 19, startUs: 1000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 3, phase: 0, validBit: false, windowId: 0, recSeq: 20 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 2, validBit: true, windowId: 8, recSeq: 23, meanVel: 0.47, romCm: 73.4, endUs: 3000000 }));

  assert.equal(api.currentReps.length, 1, 'Deadlift must recover missed concentric rep from valid >=25cm lowering');
  assert.equal(api.currentReps[0].partial, true);
  assert.equal(api.currentReps[0].inferredFromEcc, true);
  assert.equal(api.currentReps[0].loweringVelocity, 0.47);
  assert.equal(api.currentReps[0].eccRomCm, 73.4);
  assert.ok(api.bleDiagLog.some((e) => e.kind === 'v2-dl-ecc-recover'), 'Must log v2-dl-ecc-recover');

  // Tiny valid=0 fidget (win=9) must NOT trigger recovery on subsequent lowering
  api.handleV2ResultRecord(makeRec({ kind: 1, phase: 1, validBit: false, windowId: 9, recSeq: 24, startUs: 4000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 1, validBit: false, windowId: 9, recSeq: 26, meanVel: 0.06, romCm: 0.4 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 2, validBit: false, windowId: 10, recSeq: 29, meanVel: 0.04, romCm: 0.2 }));
  assert.equal(api.currentReps.length, 1, 'Small valid=0 fidget must not add a rep');

  // Normal reps #2 and #3 -> total 3 reps; analyzeSet counts 3 completed reps and ignores rep #1 in vBest/e1RM
  api.handleV2ResultRecord(makeRec({ kind: 1, phase: 1, validBit: false, windowId: 11, recSeq: 30, startUs: 5000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 1, validBit: true, windowId: 11, recSeq: 32, meanVel: 0.433, romCm: 42.7, startUs: 5000000, endUs: 6000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 2, validBit: true, windowId: 12, recSeq: 34, meanVel: 0.264, romCm: 42.0, endUs: 7000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 1, phase: 1, validBit: false, windowId: 14, recSeq: 39, startUs: 8000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 1, validBit: true, windowId: 14, recSeq: 41, meanVel: 0.468, romCm: 38.6, startUs: 8000000, endUs: 9000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 2, validBit: true, windowId: 15, recSeq: 43, meanVel: 0.296, romCm: 38.0, endUs: 10000000 }));

  assert.equal(api.currentReps.length, 3, 'Total rep count after recovered + 2 normal reps must be 3');
  const aRec = api.analyzeSet(api.currentReps, 'Maastaveto', 120, { dateStr: '2026-12-14' });
  assert.equal(aRec.completedCount, 3);
  assert.equal(aRec.partialCount, 1);
  assert.equal(aRec.vBest, 0.468, 'vBest must exclude inferred rep #1');
  const csvWithRecovered = api.buildCSV();
  assert.ok(csvWithRecovered !== null);
  api.setActive = false;

  // Negative check: squat must NOT recover from missing concentric
  api.activeSetMeta = { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 4 };
  api.currentReps = [];
  api.setActive = true;
  api.handleV2ResultRecord(makeRec({ kind: 1, phase: 1, validBit: false, windowId: 20, recSeq: 50, startUs: 11000000 }));
  api.handleV2ResultRecord(makeRec({ kind: 2, phase: 2, validBit: true, windowId: 21, recSeq: 51, meanVel: 0.45, romCm: 65.0, endUs: 12000000 }));
  assert.equal(api.currentReps.length, 0, 'Squat must NOT recover missed concentric from lowering');
  api.setActive = false;

  // 34b: 2026-12-14 full deadlift workout replay
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  const s1_120 = {
    exercise: 'Maastaveto', weightKg: 120, targetReps: 3,
    reps: [makeRep(0.225, 46.4), makeRep(0.433, 42.7), makeRep(0.468, 38.6)]
  };
  const s2_130 = {
    exercise: 'Maastaveto', weightKg: 130, targetReps: 3,
    reps: [makeRep(0.479, 46.1), makeRep(0.373, 37.7), makeRep(0.336, 31.5)]
  };
  const s3_150 = {
    exercise: 'Maastaveto', weightKg: 150, targetReps: 3,
    reps: [makeRep(0.271, 30.9), makeRep(0.274, 37.3), makeRep(0.256, 39.4)]
  };
  const s4_150 = {
    exercise: 'Maastaveto', weightKg: 150, targetReps: 2,
    reps: [makeRep(0.301, 38.1), makeRep(0.285, 70.9)]
  };

  // After Set 1 (3x120 kg): plan stays needRef (anchor was 127.5 kg -> threshold 125 kg) + offers confirm-anchor button
  api.workouts = [dl1029, dl1124, { date: '2026-12-14', sets: [s1_120] }];
  const pAfter120 = api.computeDailyPlan('Maastaveto', '2026-12-14');
  assert.equal(pAfter120.stage, 'needRef', '3x120 kg must NOT end anchor search when refLoad is 127.5 kg');
  assert.equal(pAfter120.refLoad, 127.5);
  assert.equal(pAfter120.canConfirmLastAnchor && pAfter120.canConfirmLastAnchor.weightKg, 120);

  // Confirm-anchor button click unlocks plan if user explicitly overrides
  const planHtmlNeedRef = api.buildDailyPlanHTML(pAfter120, { withButtons: true, dateStr: '2026-12-14' });
  assert.ok(planHtmlNeedRef.includes('data-plan-confirm-anchor="0"'), 'NeedRef card must include manual anchor confirm button');
  els.get('dailyPlanCard').innerHTML = planHtmlNeedRef;
  els.get('workoutDate').value = '2026-12-14';
  const confirmBtn = els.get('dailyPlanCard').querySelector('[data-plan-confirm-anchor]');
  await els.get('dailyPlanCard').dispatch('click', { target: confirmBtn });
  assert.equal(api.workouts[2].sets[0].isAnchor, true, 'Confirm button must set isAnchor=true on set');
  assert.equal(api.computeDailyPlan('Maastaveto', '2026-12-14').stage, 'plan', 'Confirmed manual anchor must unlock plan');
  delete api.workouts[2].sets[0].isAnchor;
  api.invalidateVbtCaches();

  // After Set 2 (3x130 kg): RIR >= 5 (specifically 5), no false fatigue/e1RM crash, unlocks plan cleanly with doneSets=0
  api.workouts = [dl1029, dl1124, { date: '2026-12-14', sets: [s1_120, s2_130] }];
  const prof14 = api.recentProfile('Maastaveto', '2026-12-14');
  const a130 = api.analyzeSet(s2_130.reps, 'Maastaveto', 130, { profile: prof14, dateStr: '2026-12-14' });
  assert.ok(a130.rirEnd >= 5, `3x130 kg (0.336 m/s) must have RIR >= 5, got ${a130.rirEnd}`);
  assert.ok(a130.e1RM > 165, `3x130 kg e1RM must not collapse to 154 kg, got ${a130.e1RM}`);
  assert.equal(a130.perRep[2].quality, 'good');

  const pAfter130 = api.computeDailyPlan('Maastaveto', '2026-12-14');
  assert.equal(pAfter130.stage, 'plan', '3x130 kg must unlock daily working sets');
  assert.equal(pAfter130.ref.set.weightKg, 130);
  assert.equal(pAfter130.doneSets, 0, '3x130 kg (RIR 5) anchor must not count as consumed working set');
  assert.equal(pAfter130.rirMin, 2, 'Deadlift working sets must target RIR 2-3');

  // Sets 3 & 4 (150 kg x 3 & 150 kg x 2): RIR = 2 on both
  const a150_3 = api.analyzeSet(s3_150.reps, 'Maastaveto', 150, { profile: prof14, dateStr: '2026-12-14' });
  const a150_2 = api.analyzeSet(s4_150.reps, 'Maastaveto', 150, { profile: prof14, dateStr: '2026-12-14' });
  assert.equal(a150_3.rirEnd, 2, '3x150 kg (0.256 m/s) must remain RIR 2');
  assert.equal(a150_2.driftCount, 1, '2x150 kg rep 2 (70.9 cm) must be flagged as drift');
  assert.equal(a150_2.rirEnd, 2, '2x150 kg (0.301 + drift) must remain RIR 2');

  // 34c: Deadlift weekly progression (prev: 3x4x130 kg, RIR 2-3 target)
  const prev3x4x130 = {
    date: '2026-12-07',
    sets: [
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.46, 42), makeRep(0.42, 42), makeRep(0.38, 42), makeRep(0.34, 42)] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.45, 42), makeRep(0.41, 42), makeRep(0.37, 42), makeRep(0.33, 42)] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.44, 42), makeRep(0.40, 42), makeRep(0.36, 42), makeRep(0.32, 42)] }
    ]
  };

  // Normal / heavy day (anchor 130 @ 0.44 -> readiness ~ -0.5%): +1 set -> 4x4x130, alt: 3x4x135
  api.workouts = [prev3x4x130, { date: '2026-12-14', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.44, 42), makeRep(0.41, 42), makeRep(0.37, 42)] }] }];
  const pNorm = api.computeDailyPlan('Maastaveto', '2026-12-14');
  assert.equal(pNorm.sets, 4, 'Normal/heavy day must prescribe +1 set (4x4x130)');
  assert.equal(pNorm.reps, 4);
  assert.equal(pNorm.load, 130);
  assert.deepEqual({ ...pNorm.alt }, { kind: 'load', load: 135, reps: 4, sets: 3 });

  // Good day (anchor 130 @ 0.51 -> readiness +3.1%): +5 kg load -> 3x4x135, alt: 4x4x130
  api.workouts = [prev3x4x130, { date: '2026-12-14', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.51, 42), makeRep(0.47, 42), makeRep(0.43, 42)] }] }];
  const pGood = api.computeDailyPlan('Maastaveto', '2026-12-14');
  assert.equal(pGood.sets, 3, 'Good day must prescribe load progression (3x4x135)');
  assert.equal(pGood.reps, 4);
  assert.equal(pGood.load, 135);
  assert.deepEqual({ ...pGood.alt }, { kind: 'sets', load: 130, reps: 4, sets: 4 });
  assert.ok(api.planAltHTML(pGood).includes('sarjaprogressio'), 'Alt HTML must label set progression');

  // Very heavy day (anchor 130 @ 0.28 -> readiness <= -5%): must NOT force 4x4x130 or 3x4x135
  api.workouts = [prev3x4x130, { date: '2026-12-14', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.28, 42), makeRep(0.25, 42)] }] }];
  const pVeryHeavy = api.computeDailyPlan('Maastaveto', '2026-12-14');
  assert.ok(pVeryHeavy.readiness <= -5, `Expected readiness <= -5%, got ${pVeryHeavy.readiness}`);
  assert.equal(pVeryHeavy.progression, null, 'Very heavy day must not force weekly progression');
  assert.ok(pVeryHeavy.load <= 130, `Very heavy day load must not exceed 130 kg, got ${pVeryHeavy.load}`);
});

test('35. Cloud Sync: Firestore Value serialization, nested 2D trace arrays & window.name token isolation', () => {
  const { api, sandbox } = loadApp();

  const sampleSet = {
    id: 's_test_1',
    updatedAt: 1765740000000,
    time: '19:10:00',
    exercise: 'Jalkakyykky',
    weightKg: 135,
    targetReps: 5,
    goal: 'baseStrength',
    isAnchor: true,
    reps: [
      {
        meanVelocity: 0.612,
        power: 810.5,
        loweringVelocity: 0.48,
        rangeOfMotionCm: 64.2,
        pauseMs: 1200,
        trace: {
          romCm: 64.2,
          mvF: 0.610,
          vPeak: 0.920,
          stick: { h: 22.1, vmin: 0.34, v1: 0.45, v2: 0.62, ms: 180, pct: 34 },
          midMin: { v: 0.34, h: 22.1 },
          dxMax: -2.4,
          dxNet: -1.1,
          tilt: 1.8,
          path: [[0, 0], [-1.2, 30.5], [-2.4, 64.2]],
          curve: [[0.5, 120], [15.0, 480], [32.0, 340], [64.2, 180]],
          pauseMs: 1200
        }
      }
    ]
  };

  const plain = (v) => JSON.parse(JSON.stringify(v));
  const encoded = api.encodeSetForCloud(sampleSet);
  assert.equal(encoded.reps[0].trace.path, undefined, '2D path must be flattened before Firestore');
  assert.equal(encoded.reps[0].trace.curve, undefined, '2D curve must be flattened before Firestore');
  assert.deepEqual(plain(encoded.reps[0].trace.pathFlat), [0, 0, -1.2, 30.5, -2.4, 64.2]);
  assert.deepEqual(plain(encoded.reps[0].trace.curveFlat), [0.5, 120, 15.0, 480, 32.0, 340, 64.2, 180]);

  const fsFields = api.toFirestoreFields({ date: '2026-12-14', updatedAt: 1765740000000, sets: [encoded], deletedSets: {} });

  // Verify NO direct arrayValue inside arrayValue anywhere in Firestore payload
  function assertNoNestedArrays(node, insideArray = false) {
    if (!node || typeof node !== 'object') return;
    if ('arrayValue' in node) {
      assert.equal(insideArray, false, 'Firestore rejects nested arrayValue inside arrayValue');
      const vals = (node.arrayValue && node.arrayValue.values) || [];
      for (const v of vals) assertNoNestedArrays(v, true);
      return;
    }
    if ('mapValue' in node) {
      const f = (node.mapValue && node.mapValue.fields) || {};
      for (const v of Object.values(f)) assertNoNestedArrays(v, false);
      return;
    }
    for (const v of Object.values(node)) assertNoNestedArrays(v, false);
  }
  assertNoNestedArrays(fsFields, false);

  const roundTripped = api.fromFirestoreFields(fsFields);
  const decoded = api.decodeSetFromCloud(roundTripped.sets[0]);
  assert.deepEqual(plain(decoded.reps[0].trace.path), sampleSet.reps[0].trace.path);
  assert.deepEqual(plain(decoded.reps[0].trace.curve), sampleSet.reps[0].trace.curve);
  assert.deepEqual(plain(decoded.reps[0].trace.stick), sampleSet.reps[0].trace.stick);
  assert.equal(decoded.isAnchor, true);
  assert.equal(decoded.id, 's_test_1');

  // Verify auth tokens are NEVER written into window.name
  api.setCloudConfigOverride('AIzaTestKey', 'gpath-test-proj');
  sandbox.localStorage.setItem(api.KEY_CLOUD_AUTH, JSON.stringify({ uid: 'u1', refreshToken: 'secret_rt' }));
  // Trigger saveJSON via cloudSignOut/load check
  api.cloudSignOut();
  assert.ok(!String(sandbox.window.name || '').includes('secret_rt'), 'refreshToken must never leak into window.name');
});

test('36. Cloud Sync: Auth sign-in, silent token refresh, initial localStorage migration, incremental pull & offline queue', async () => {
  const remoteDocs = new Map();
  let remoteSettings = null;
  let tokenRefreshCalls = 0;
  let failNetwork = false;
  let currentIdToken = 'id_tok_1';

  const makeResp = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; }
  });

  const fetchMock = async (url, opts = {}) => {
    if (failNetwork) throw new Error('Network offline');
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();

    if (u.includes('accounts:signInWithPassword')) {
      return makeResp(200, {
        localId: 'uid_owner_1',
        email: 'user@example.com',
        idToken: currentIdToken,
        refreshToken: 'perm_refresh_tok_1',
        expiresIn: '3600'
      });
    }
    if (u.includes('securetoken.googleapis.com/v1/token')) {
      tokenRefreshCalls++;
      currentIdToken = `id_tok_refreshed_${tokenRefreshCalls}`;
      return makeResp(200, {
        user_id: 'uid_owner_1',
        id_token: currentIdToken,
        refresh_token: 'perm_refresh_tok_1',
        expires_in: '3600'
      });
    }
    if (u.includes('firestore.googleapis.com')) {
      const authHdr = (opts.headers && opts.headers.Authorization) || '';
      if (authHdr !== `Bearer ${currentIdToken}`) {
        return makeResp(401, { error: { message: 'UNAUTHENTICATED' } });
      }
      if (u.endsWith('/meta/settings')) {
        if (method === 'GET') {
          if (!remoteSettings) return makeResp(404, { error: { message: 'NOT_FOUND' } });
          return makeResp(200, { name: '.../meta/settings', fields: remoteSettings });
        }
        if (method === 'PATCH') {
          remoteSettings = JSON.parse(opts.body).fields;
          return makeResp(200, { name: '.../meta/settings', fields: remoteSettings });
        }
      }
      if (u.includes(':runQuery')) {
        const body = JSON.parse(opts.body);
        const since = Number(body.structuredQuery.where.fieldFilter.value.integerValue);
        const rows = [];
        for (const [dateStr, fields] of remoteDocs.entries()) {
          const upd = Number(fields.updatedAt && fields.updatedAt.integerValue || 0);
          if (upd > since) rows.push({ document: { name: `.../workouts/${dateStr}`, fields } });
        }
        return makeResp(200, rows.length ? rows : [{ readTime: '2026-12-14T20:00:00Z' }]);
      }
      if (u.includes('/workouts?')) {
        const documents = [];
        for (const [dateStr, fields] of remoteDocs.entries()) {
          documents.push({ name: `.../workouts/${dateStr}`, fields });
        }
        return makeResp(200, { documents });
      }
      const m = u.match(/\/workouts\/(\d{4}-\d{2}-\d{2})$/);
      if (m && method === 'PATCH') {
        remoteDocs.set(m[1], JSON.parse(opts.body).fields);
        return makeResp(200, { name: `.../workouts/${m[1]}`, fields: remoteDocs.get(m[1]) });
      }
    }
    return makeResp(404, { error: { message: 'UNKNOWN_URL ' + u } });
  };

  // Pre-existing localStorage workout (from iPhone Bluefy before cloud sync)
  const initialWorkouts = [{
    date: '2026-12-10',
    sets: [{
      time: '18:00:00',
      exercise: 'Jalkakyykky',
      weightKg: 120,
      targetReps: 5,
      reps: [{ meanVelocity: 0.62, power: 750, loweringVelocity: 0.45, rangeOfMotionCm: 65 }]
    }]
  }];

  const { api, storage, sandbox, setNow } = loadApp({
    fetchImpl: fetchMock,
    initialStorage: {
      gpath_workouts_v1: JSON.stringify(initialWorkouts)
    }
  });
  setNow(1765740000000);
  api.setCloudConfigOverride('AIzaTestKey', 'gpath-test-proj');

  // 1) Sign in -> automatically uploads existing localStorage workout + settings
  const r1 = await api.cloudSignIn('user@example.com', 'pass123');
  assert.equal(r1.ok, true, 'Initial sign-in sync must succeed');
  assert.ok(remoteDocs.has('2026-12-10'), 'Existing local workout must migrate to Firestore');
  assert.ok(remoteSettings !== null, 'Settings must migrate to Firestore');
  assert.equal(api.getPendingSyncCount(), 0);
  assert.ok(!String(sandbox.window.name || '').includes('perm_refresh_tok_1'), 'Auth must stay out of window.name');

  // 2) Simulate gym offline: record a new set while offline -> stays in dirty queue
  failNetwork = true;
  setNow(1765740100000);
  api.workouts.push({
    date: '2026-12-14',
    sets: [{
      id: 's_offline_1',
      updatedAt: 1765740100000,
      time: '19:00:00',
      exercise: 'Maastaveto',
      weightKg: 140,
      targetReps: 3,
      reps: [{ meanVelocity: 0.41, power: 560, loweringVelocity: 0.35, rangeOfMotionCm: 52 }]
    }]
  });
  api.persistWorkoutsChange(['2026-12-14'], { skipSchedule: true });
  assert.equal(api.getPendingSyncCount(), 1, 'Offline edit must stay queued');

  const rOffline = await api.syncWithCloud({ fullPull: false });
  assert.equal(rOffline.ok, false);
  assert.equal(api.getPendingSyncCount(), 1, 'Failed sync must preserve dirty queue');
  assert.ok(api.cloudAuth !== null, 'Offline failure must NOT sign user out');

  // 3) Advance clock past 1h token expiry + restore network -> silent refresh + queue flush
  failNetwork = false;
  setNow(1765740100000 + 3700 * 1000);
  const rOnline = await api.syncWithCloud({ fullPull: false });
  assert.equal(rOnline.ok, true, 'Online recovery must silently refresh token and flush queue');
  assert.equal(tokenRefreshCalls, 1, 'Expired idToken must refresh automatically via refreshToken');
  assert.equal(api.getPendingSyncCount(), 0);
  assert.ok(remoteDocs.has('2026-12-14'), 'Queued offline day must be pushed to Firestore');
  assert.ok(storage.get(api.KEY_CLOUD_AUTH).includes('id_tok_refreshed_1'));
});

test('37. Cloud Sync: Multi-device mergeWorkoutDay, deletion tombstones & Undo resurrection', () => {
  const { api, setNow } = loadApp();
  setNow(1765750000000);

  const sA_old = { id: 's_a', updatedAt: 1000, time: '18:00:00', exercise: 'Jalkakyykky', weightKg: 120, targetReps: 5, reps: [{ meanVelocity: 0.60, power: 700, loweringVelocity: 0.4, rangeOfMotionCm: 62 }] };
  const sA_new = { ...sA_old, updatedAt: 2000, repCountOverride: 6 };
  const sB = { id: 's_b', updatedAt: 1500, time: '18:05:00', exercise: 'Jalkakyykky', weightKg: 130, targetReps: 5, reps: [{ meanVelocity: 0.52, power: 680, loweringVelocity: 0.4, rangeOfMotionCm: 61 }] };
  const sC = { id: 's_c', updatedAt: 1200, time: '18:10:00', exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3, reps: [{ meanVelocity: 0.46, power: 610, loweringVelocity: 0.4, rangeOfMotionCm: 60 }] };

  // Device 1 edited s_a (t=2000) and added s_b; Device 2 still has old s_a (t=1000) and deleted s_c at t=1800
  const merged = api.mergeWorkoutDay('2026-12-14', [sA_new, sB, sC], {}, [sA_old, sC], { s_c: 1800 });
  assert.equal(merged.sets.length, 2, 'Deleted s_c must be removed while s_a and s_b survive');
  assert.equal(merged.sets[0].id, 's_a');
  assert.equal(merged.sets[0].repCountOverride, 6, 'Newer updatedAt for s_a must win');
  assert.equal(merged.sets[1].id, 's_b');
  assert.equal(merged.deletedSets.s_c, 1800);
  assert.equal(merged.changedLocal, true);
  assert.equal(merged.changedRemote, true);

  // Undo resurrection: delete a set locally, then performUndo -> updatedAt > tombstone so merge keeps it alive!
  api.workouts = [{ date: '2026-12-14', sets: [sA_new, sB] }];
  api.deleteSavedSet('2026-12-14', 1); // deletes s_b
  assert.equal(api.workouts[0].sets.length, 1);
  const delTs = api.deletedSets['2026-12-14'].s_b;
  assert.ok(delTs > 0, 'Deleting a set must record a tombstone');

  setNow(delTs + 500);
  api.performUndo();
  assert.equal(api.workouts[0].sets.length, 2, 'Undo must restore s_b locally');
  const restoredB = api.workouts[0].sets.find((s) => s.id === 's_b');
  assert.ok(restoredB.updatedAt > delTs, 'Undo must bump updatedAt above tombstone');
  // Even if remote still had the deletion tombstone from before undo, restored set wins!
  const mergedAfterUndo = api.mergeWorkoutDay('2026-12-14', api.workouts[0].sets, api.deletedSets['2026-12-14'] || {}, [sA_new], { s_b: delTs });
  assert.equal(mergedAfterUndo.sets.length, 2, 'Restored set after undo must beat remote tombstone');
});

test('38. CSV Import (15-col legacy + 44-col VBT, deduplicated) & JSON Backup/Restore round-trip', () => {
  const { api } = loadApp();
  const csv1029 = fs.readFileSync(path.join(REPO_ROOT, 'local-data', 'gpath_2026-10-29.csv'), 'utf8');
  const csv1203 = fs.readFileSync(path.join(REPO_ROOT, 'local-data', 'gpath_2026-12-03.csv'), 'utf8');

  const r1 = api.importWorkoutsFromCSV(csv1029);
  assert.ok(r1.importedSets >= 10, `Expected >= 10 sets from 2026-10-29 CSV, got ${r1.importedSets}`);
  assert.equal(r1.skippedDuplicates, 0);
  assert.deepEqual([...r1.dates], ['2026-10-29']);

  // Re-importing the exact same CSV must skip 100% as duplicates
  const r1Dup = api.importWorkoutsFromCSV(csv1029);
  assert.equal(r1Dup.importedSets, 0, 'Re-importing same CSV must add 0 duplicates');
  assert.equal(r1Dup.skippedDuplicates, r1.importedSets);

  // Import 44-column VBT CSV (2026-12-03)
  const r2 = api.importWorkoutsFromCSV(csv1203);
  assert.equal(r2.importedSets, 7, `Expected 7 sets from 2026-12-03 CSV, got ${r2.importedSets}`);
  assert.deepEqual([...r2.dates], ['2026-12-03']);
  const d1203 = api.workouts.find((w) => w.date === '2026-12-03');
  assert.equal(d1203.sets[0].exercise, 'Maastaveto');
  assert.equal(d1203.sets[0].goal, 'baseStrength');
  assert.equal(d1203.sets[0].reps[2].pauseMs, 825);
  assert.equal(d1203.sets[6].weightKg, 150);

  // JSON Backup & Restore into a fresh app instance
  const backupJson = api.buildBackupJSON();
  const { api: api2 } = loadApp();
  assert.equal(api2.workouts.length, 0);
  const restored = api2.importBackupJSON(backupJson);
  assert.equal(restored.importedSets, r1.importedSets + r2.importedSets);
  assert.equal(api2.workouts.length, 2);
  assert.equal(api2.workouts.find((w) => w.date === '2026-12-03').sets.length, 7);
});

test('39. Phase 1 guards: ISO date, sanitizeWorkouts, input bounds, trace HTML/SVG, vbtLinReg, 0x81 battery & case-insensitive exercise', () => {
  const { api, els, sandbox } = loadApp();

  // 1. Strict ISO date validation
  assert.equal(api.isValidIsoDate('2026-13-45'), false);
  assert.equal(api.isValidIsoDate('2026-02-29'), false);
  assert.equal(api.isValidIsoDate('2024-02-29'), true);
  assert.equal(api.isValidIsoDate('2026-12-14'), true);

  // 2. sanitizeWorkouts rejects negative meanVelocity & invalid dates, clamps negatives, preserves mv===0 for inferredFromEcc
  const sanitized = api.sanitizeWorkouts([
    { date: '2026-13-45', sets: [{ exercise: 'Jalkakyykky', weightKg: 100, reps: [{ meanVelocity: 0.6 }] }] },
    { date: '2026-02-29', sets: [{ exercise: 'Jalkakyykky', weightKg: 100, reps: [{ meanVelocity: 0.6 }] }] },
    {
      date: '2026-12-14',
      sets: [{
        exercise: 'Maastaveto',
        weightKg: -25,
        targetReps: 0,
        reps: [
          { meanVelocity: -0.35, rangeOfMotionCm: 50, power: 400 },
          { meanVelocity: 0, rangeOfMotionCm: -10, power: -120, loweringVelocity: -0.4, inferredFromEcc: true },
          { meanVelocity: 0.55, rangeOfMotionCm: 55, power: 620, loweringVelocity: 0.32 }
        ]
      }]
    }
  ]);
  assert.equal(sanitized.length, 1, 'Invalid calendar dates must be rejected');
  assert.equal(sanitized[0].sets[0].weightKg, 0, 'Negative weightKg must clamp to 0');
  assert.equal(sanitized[0].sets[0].reps.length, 2, 'Negative mv rep rejected while mv===0 preserved');
  assert.equal(sanitized[0].sets[0].reps[0].meanVelocity, 0);
  assert.equal(sanitized[0].sets[0].reps[0].rangeOfMotionCm, 0);
  assert.equal(sanitized[0].sets[0].reps[0].power, 0);
  assert.equal(sanitized[0].sets[0].reps[0].loweringVelocity, null);
  assert.equal(sanitized[0].sets[0].reps[1].loweringVelocity, 0.32);

  // 3. Weight & targetReps direct input bounds (no negative power, no <=0 auto-stop)
  els.get('weightInput').value = '-25';
  api.currentReps = [makeRep(0.70, 65, { t: Date.now() })];
  api.currentSetSaved = false;
  api.handleWeightChanged({ type: 'input' });
  assert.equal(els.get('weightInput').value, '0', 'Negative weight input must clamp to 0');
  assert.equal(api.getWeightInputKg(), 0);
  assert.equal(api.currentReps[0].power, 0, 'Power must never become negative');
  els.get('weightInput').value = '';
  api.handleWeightChanged({ type: 'input' });
  assert.equal(els.get('weightInput').value, '', 'Backspacing empty weight input must stay editable during typing');
  assert.equal(api.getWeightInputKg(), 0);

  els.get('targetRepsInput').value = '-4';
  api.handleTargetRepsChanged({ type: 'input' });
  assert.equal(els.get('targetRepsInput').value, '1');
  assert.equal(api.getTargetRepsInput(), 1);
  els.get('targetRepsInput').value = '0';
  api.handleTargetRepsChanged({ type: 'input' });
  assert.equal(api.getTargetRepsInput(), 1);
  els.get('targetRepsInput').value = '';
  api.handleTargetRepsChanged({ type: 'input' });
  assert.equal(els.get('targetRepsInput').value, '', 'Empty targetRepsInput must stay editable during typing');
  assert.equal(api.getTargetRepsInput(), 5, 'Fallback targetReps when empty must be 5');

  // 4. buildTraceSectionHTML with partial/undefined/empty/pruned trace never throws
  const partialTraceSet = {
    exercise: 'Jalkakyykky',
    weightKg: 100,
    targetReps: 3,
    reps: [
      { meanVelocity: 0.65, rangeOfMotionCm: 65, power: 600, trace: { stick: {}, dxMax: undefined, tilt: undefined, path: [], curve: [], pruned: true } },
      { meanVelocity: 0.60, rangeOfMotionCm: 64, power: 550, trace: {} }
    ]
  };
  const aPart = api.analyzeSet(partialTraceSet.reps, 'Jalkakyykky', 100, { dateStr: '2026-12-14' });
  const traceHtml = api.buildTraceSectionHTML(partialTraceSet, aPart);
  assert.ok(traceHtml.includes('karsittu') && !traceHtml.includes('NaN') && !traceHtml.includes('undefined'));

  // 5. pathTemplateDeviation & vbtLinReg guards
  assert.equal(api.pathTemplateDeviation([], []), null, 'Empty paths must return null, not NaN');
  assert.equal(api.vbtLinReg([1, 2], [3]), null, 'Mismatched array lengths must return null');
  assert.equal(api.vbtLinReg([1, NaN], [3, 4]), null, 'Non-finite input must return null');

  // 6. 0x81 battery packet bounds
  sandbox.document.getElementById('batteryText').textContent = '• 82%';
  const mkBatDv = (v) => { const b = new ArrayBuffer(5); const dv = new DataView(b); dv.setUint8(0, 0x81); dv.setFloat32(1, v, true); return dv; };
  api.onNotification({ target: { value: mkBatDv(NaN) } });
  assert.equal(els.get('batteryText').textContent, '• 82%', 'NaN battery must be ignored');
  api.onNotification({ target: { value: mkBatDv(250) } });
  assert.equal(els.get('batteryText').textContent, '• 82%', 'Out-of-range >100 battery must be ignored');
  api.onNotification({ target: { value: mkBatDv(-5) } });
  assert.equal(els.get('batteryText').textContent, '• 82%', 'Negative battery must be ignored');
  api.onNotification({ target: { value: mkBatDv(78.4) } });
  assert.equal(els.get('batteryText').textContent, '• 78%', 'Valid battery must update');

  // 7. Case-insensitive addNewExercise deduplication
  const beforeLen = api.exercises.length;
  assert.equal(api.addNewExercise('etukyykky'), true);
  assert.equal(api.addNewExercise('Etukyykky'), true);
  assert.equal(api.exercises.length, beforeLen + 1, 'Case variant must not create duplicate exercise');
  assert.equal(api.findCanonicalExercise('ETUKYYKKY'), 'etukyykky');
});

test('40. Phase 2 cache invalidation, history pagination & 90d/180d performance stress benchmark', () => {
  const { api, els } = loadApp();

  // 1. Cycle #workoutDate change must invalidate dailyPlan/analyzeSet cache
  api.startCycle('2026-11-02', [{ phase: 'accum', weeks: 2 }, { phase: 'real', weeks: 2 }]);
  const sSq = { id: 'sq_1', exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, updatedAt: 1000, reps: [makeRep(0.62, 65), makeRep(0.58, 65), makeRep(0.55, 65)] };
  api.workouts = [{ date: '2026-11-04', sets: [sSq] }];
  els.get('workoutDate').value = '2026-11-04'; // accum -> baseStrength
  const planAccum = api.computeDailyPlan('Jalkakyykky', '2026-11-04');
  assert.equal(planAccum.goal.key, 'baseStrength');
  els.get('workoutDate').value = '2026-11-18'; // real -> peaking
  const planReal = api.computeDailyPlan('Jalkakyykky', '2026-11-04');
  assert.equal(planReal.goal.key, 'peaking', 'Changing #workoutDate during active cycle must invalidate dailyPlan cache');

  // 2. Build 90d synthetic dataset (900 sets / 4500 reps) and 180d + 80Hz traces dataset (1800 sets)
  const buildDataset = (daysCount, withTraces) => {
    const baseMs = Date.UTC(2026, 5, 1, 12, 0, 0);
    const out = [];
    const sampleCurve = Array.from({ length: 24 }, (_, k) => [k * 2.5, Math.round(400 + 350 * Math.sin(k / 7))]);
    const samplePath = Array.from({ length: 24 }, (_, k) => [Number((k * 0.1).toFixed(1)), k * 2.5]);
    for (let d = 0; d < daysCount; d++) {
      const dt = new Date(baseMs + d * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      const sets = [];
      for (let s = 0; s < 10; s++) {
        const ex = s < 4 ? 'Jalkakyykky' : (s < 7 ? 'Penkkipunnerrus' : 'Maastaveto');
        const wt = ex === 'Jalkakyykky' ? 120 + (s % 3) * 10 : (ex === 'Penkkipunnerrus' ? 90 + (s % 3) * 5 : 150 + (s % 2) * 10);
        const reps = Array.from({ length: 5 }, (_, r) => {
          const rep = makeRep(0.68 - r * 0.04, ex === 'Penkkipunnerrus' ? 40 : 62);
          if (withTraces) {
            rep.trace = {
              mvF: rep.meanVelocity, vPeak: rep.meanVelocity + 0.18,
              stick: { h: 25, vmin: 0.35 - r * 0.03, ms: 200 },
              midMin: { v: 0.38 }, dxMax: 2.1, tilt: 1.8, pauseMs: 120,
              curve: sampleCurve.map((p) => [...p]),
              path: samplePath.map((p) => [...p])
            };
          }
          return rep;
        });
        sets.push({ id: `s_${d}_${s}`, time: `10:0${s}:00`, exercise: ex, weightKg: wt, targetReps: 5, updatedAt: 1000 + d, reps });
      }
      out.push({ date: iso, sets });
    }
    return out;
  };

  // Pagination test on 30d unfiltered history
  const ds30 = buildDataset(30, false);
  const appPag = loadApp();
  appPag.api.workouts = ds30;
  appPag.els.get('filterDateChk').checked = false;
  appPag.api.renderHistoryList();
  const histEl = appPag.els.get('historyContainer');
  assert.equal(histEl.children.length, 11, '30d unfiltered history must render 10 day cards + 1 load-more card');
  const moreBtn = histEl.children[10].querySelector('#historyLoadMoreBtn');
  assert.ok(moreBtn, 'Load-more button must exist');
  moreBtn.click();
  assert.equal(histEl.children.length, 21, 'Clicking load-more must show 20 day cards + 1 load-more card');
  const fullCsv30 = appPag.api.buildCSV();
  assert.equal(fullCsv30.trim().split('\n').length, 1 + 30 * 10 * 5, 'Pagination must NOT truncate buildCSV() export');

  // 90d & 180d performance stress benchmark
  const app90 = loadApp();
  app90.els.get('workoutDate').value = '2026-08-29';
  app90.els.get('weightInput').value = '130';
  app90.api.workouts = buildDataset(90, false);
  app90.api.currentReps = [makeRep(0.60, 62), makeRep(0.56, 62), makeRep(0.51, 62)];
  const t0_90 = performance.now();
  app90.api.renderLiveSet();
  const tLive90Cold = performance.now() - t0_90;
  const t0_90w = performance.now();
  app90.api.renderLiveSet();
  const tLive90Warm = performance.now() - t0_90w;
  const t1_90 = performance.now();
  app90.api.computeDailyPlan('Jalkakyykky', '2026-08-29');
  const tPlan90 = performance.now() - t1_90;
  const t2_90 = performance.now();
  app90.api.renderAnalysisTab();
  const tAna90 = performance.now() - t2_90;
  const t3_90 = performance.now();
  const csv90 = app90.api.buildCSV();
  const tCsv90 = performance.now() - t3_90;
  assert.equal(csv90.trim().split('\n').length, 1 + 90 * 10 * 5);
  assert.ok(app90.api.getVbtCaches().anchor1RM.size <= 3, 'Cache must hold at most 3 lift keys');

  const app180 = loadApp();
  app180.els.get('workoutDate').value = '2026-11-27';
  app180.els.get('weightInput').value = '130';
  app180.api.workouts = buildDataset(180, true);
  app180.api.currentReps = [makeRep(0.60, 62), makeRep(0.56, 62), makeRep(0.51, 62)];
  const t0_180 = performance.now();
  app180.api.renderLiveSet();
  const tLive180Cold = performance.now() - t0_180;
  const t0_180w = performance.now();
  app180.api.renderLiveSet();
  const tLive180Warm = performance.now() - t0_180w;
  const t1_180 = performance.now();
  app180.api.computeDailyPlan('Jalkakyykky', '2026-11-27');
  const tPlan180 = performance.now() - t1_180;
  const t2_180 = performance.now();
  app180.api.renderAnalysisTab();
  const tAna180 = performance.now() - t2_180;
  const t3_180 = performance.now();
  const csv180 = app180.api.buildCSV();
  const tCsv180 = performance.now() - t3_180;
  assert.equal(csv180.trim().split('\n').length, 1 + 180 * 10 * 5);
  console.log(`  [BENCH 90d]       renderLiveSet(cold=${tLive90Cold.toFixed(1)}ms, warm=${tLive90Warm.toFixed(1)}ms) computeDailyPlan=${tPlan90.toFixed(1)}ms renderAnalysisTab=${tAna90.toFixed(1)}ms buildCSV=${tCsv90.toFixed(1)}ms`);
  console.log(`  [BENCH 180d+80Hz] renderLiveSet(cold=${tLive180Cold.toFixed(1)}ms, warm=${tLive180Warm.toFixed(1)}ms) computeDailyPlan=${tPlan180.toFixed(1)}ms renderAnalysisTab=${tAna180.toFixed(1)}ms buildCSV=${tCsv180.toFixed(1)}ms`);
});

test('41. Phase 3 quota pruning, scalar preservation, window.name cleanup, single-day Undo & cloud sync preservation', async () => {
  // 1. window.name cleanup & no redundant writes on normal saveJSON
  const appWn = loadApp();
  appWn.sandbox.window.name = JSON.stringify({ gpath_workouts_v1: [{ date: '2026-01-01', sets: [] }], gpath_exercises_v1: ['Old'] });
  appWn.api.saveJSON(appWn.api.KEY_WORKOUTS, []);
  assert.ok(!String(appWn.sandbox.window.name || '').includes('gpath_workouts_v1'), 'Successful saveJSON must remove stale key from window.name');
  assert.equal(appWn.api.saveJSON('gpath_temp_test', { ok: 1 }), true);
  assert.ok(!String(appWn.sandbox.window.name || '').includes('gpath_temp_test'), 'Normal saveJSON must NOT write into window.name');
  appWn.api.saveJSON('gpath_temp_test', null);
  assert.deepEqual(appWn.api.loadJSON('gpath_temp_test', 'fallback'), 'fallback', 'Deleted key must not resurrect from window.name');

  // 2. Derived scalars (splitCount, pathDev) preserve analyzeSet() output identically before vs after pruning
  const mergedCurve = [];
  for (let i = 0; i < 40; i++) {
    const v = i < 16 ? Math.round(500 * Math.sin((i / 15) * Math.PI)) : (i < 22 ? 10 : Math.round(450 * Math.sin(((i - 22) / 17) * Math.PI)));
    mergedCurve.push([i * 2.5, Math.max(0, v)]);
  }
  const pathBest = [[0, 0], [1, 20], [1, 40], [0, 60]];
  const pathDrift = [[0, 0], [5, 20], [6, 40], [4, 60]];
  const singleCurve = Array.from({ length: 16 }, (_, i) => [i * 2.5, Math.max(0, Math.round(480 * Math.sin((i / 15) * Math.PI)))]);
  const setWithTrace = {
    id: 's_prune_1',
    exercise: 'Penkkipunnerrus',
    weightKg: 90,
    targetReps: 3,
    updatedAt: 5000,
    reps: [
      { meanVelocity: 0.55, rangeOfMotionCm: 42, power: 500, trace: { mvF: 0.55, vPeak: 0.72, stick: { h: 15, vmin: 0.31, ms: 200 }, midMin: { v: 0.35 }, dxMax: 1.5, tilt: 1.2, pauseMs: 100, path: pathBest, curve: singleCurve } },
      { meanVelocity: 0.42, rangeOfMotionCm: 43, power: 400, trace: { mvF: 0.42, vPeak: 0.60, stick: { h: 16, vmin: 0.25, ms: 250 }, midMin: { v: 0.29 }, dxMax: 2.0, tilt: 1.5, pauseMs: 120, path: pathDrift, curve: mergedCurve } },
      { meanVelocity: 0.50, rangeOfMotionCm: 42, power: 460, trace: { mvF: 0.50, vPeak: 0.66, stick: { h: 16, vmin: 0.28, ms: 210 }, midMin: { v: 0.31 }, dxMax: 2.2, tilt: 1.4, pauseMs: 110, path: pathDrift, curve: singleCurve } }
    ]
  };
  const appPrune = loadApp();
  appPrune.api.workouts = [{ date: '2026-09-01', sets: [setWithTrace] }];
  const beforeA = appPrune.api.analyzeSet(setWithTrace.reps, 'Penkkipunnerrus', 90, { dateStr: '2026-09-01' });
  assert.equal(beforeA.mergedCount, 1, 'Rep 2 must be detected as merged via curve before pruning');
  assert.ok(beforeA.perRep[2].flags.includes('tech'), 'Rep 3 path deviation must trigger tech flag before pruning');

  // Simulate QuotaExceededError until old >30d curve/path arrays are pruned
  let quotaThreshold = 1100;
  const origSetItem = appPrune.sandbox.localStorage.setItem;
  appPrune.sandbox.localStorage.setItem = (k, v) => {
    if (k === appPrune.api.KEY_WORKOUTS && String(v).length > quotaThreshold) {
      const err = new Error('Quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    }
    return origSetItem(k, v);
  };
  const savedOk = appPrune.api.saveJSON(appPrune.api.KEY_WORKOUTS, appPrune.api.workouts);
  assert.equal(savedOk, true, 'saveJSON must recover from QuotaExceededError by pruning >30d trace arrays');
  assert.equal(appPrune.api.setHasPrunedTrace(setWithTrace), true);
  assert.equal(setWithTrace.updatedAt, 5000, 'Pruning must NOT mutate set.updatedAt');
  assert.equal(setWithTrace.reps[1].trace.splitCount, 2, 'splitCount scalar must be saved before deleting curve');
  assert.ok(Number.isFinite(setWithTrace.reps[2].trace.pathDev) && setWithTrace.reps[2].trace.pathDev > 3, 'pathDev scalar must be saved before deleting path');
  assert.ok((appPrune.els.get('pinNoticeToastText').textContent || '').includes('karsittiin'));

  appPrune.api.invalidateVbtCaches();
  const afterA = appPrune.api.analyzeSet(setWithTrace.reps, 'Penkkipunnerrus', 90, { dateStr: '2026-09-01' });
  assert.equal(afterA.mergedCount, beforeA.mergedCount, 'analyzeSet mergedCount must match pre-prune');
  assert.equal(afterA.score, beforeA.score, 'analyzeSet quality score must match pre-prune');
  assert.equal(afterA.rirEnd, beforeA.rirEnd, 'analyzeSet rirEnd must match pre-prune');
  assert.deepEqual(afterA.perRep.map((p) => p.flags), beforeA.perRep.map((p) => p.flags), 'analyzeSet rep flags must match pre-prune');

  // Persistent warning when quota stays exceeded even after pruning
  quotaThreshold = 10;
  const savedFail = appPrune.api.saveJSON(appPrune.api.KEY_WORKOUTS, appPrune.api.workouts);
  assert.equal(savedFail, false);
  assert.ok((appPrune.els.get('pinNoticeToastText').textContent || '').includes('Tallennustila täynnä'));

  // 3. Single-day Undo + Cloud Sync preservation (pruned >30d sets never pushed by today's Undo, nor overwritten/re-inflated on fullPull)
  const remoteStore = new Map();
  let patchCalls = [];
  let getCalls = [];
  const fullCurve = [[0, 100], [5, 500], [10, 100]];
  const fullPath = [[0, 0], [0.5, 20], [0.8, 40]];
  const oldSetRemote = {
    id: 's_old_1', time: '09:00:00', exercise: 'Jalkakyykky', weightKg: 130, targetReps: 3, updatedAt: 2000,
    reps: [{ meanVelocity: 0.60, rangeOfMotionCm: 65, power: 700, trace: { mvF: 0.60, vPeak: 0.78, stick: { h: 22, vmin: 0.42, ms: 150 }, dxMax: 1.1, tilt: 1.0, curve: fullCurve, path: fullPath } }]
  };
  const todaySet1 = { id: 's_today_1', time: '10:00:00', exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3, updatedAt: 9000, reps: [makeRep(0.58, 65)] };
  const todaySet2 = { id: 's_today_2', time: '10:05:00', exercise: 'Jalkakyykky', weightKg: 135, targetReps: 3, updatedAt: 9100, reps: [makeRep(0.55, 65)] };

  const oldSetPrunedLocal = JSON.parse(JSON.stringify(oldSetRemote));
  oldSetPrunedLocal.reps[0].trace = { mvF: 0.60, vPeak: 0.78, stick: { h: 22, vmin: 0.42, ms: 150 }, dxMax: 1.1, tilt: 1.0, pathDev: 0, pruned: true };

  const mergeRes = appPrune.api.mergeWorkoutDay('2026-09-01', [oldSetPrunedLocal], {}, [oldSetRemote], {});
  assert.equal(mergeRes.changedLocal, false, 'fullPull merge must NOT re-inflate pruned local sets onto quota-constrained device');
  assert.equal(mergeRes.changedRemote, false, 'fullPull merge must NOT mark pruned local set as changedRemote');
  assert.equal(appPrune.api.setHasPrunedTrace(mergeRes.sets[0]), true);

  // Undo on today ONLY marks today dirty — never the >30d pruned day!
  const appCloud = loadApp({
    fetchImpl: async (url, options = {}) => {
      const u = String(url);
      const m = (options.method || 'GET').toUpperCase();
      if (m === 'GET') getCalls.push(u);
      if (m === 'PATCH') patchCalls.push({ url: u, body: JSON.parse(options.body) });
      if (u.includes('/workouts/2026-09-01') && m === 'GET') {
        return {
          ok: true, status: 200,
          json: async () => ({ fields: appPrune.api.toFirestoreFields({ date: '2026-09-01', updatedAt: 2000, sets: [appPrune.api.encodeSetForCloud(oldSetRemote)], deletedSets: {} }) })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }
  });
  appCloud.api.workouts = [
    { date: '2026-09-01', sets: [oldSetPrunedLocal] },
    { date: '2026-12-14', sets: [todaySet1, todaySet2] }
  ];
  appCloud.api.deleteSavedSet('2026-12-14', 1);
  appCloud.api.performUndo();
  assert.deepEqual([...appCloud.api.syncState.dirtyDates], ['2026-12-14'], 'Single-day Undo must ONLY mark today dirty, never pruned old days');
  assert.equal(appCloud.api.workouts[0].sets[0].updatedAt, 2000, 'Undo on today must NOT bump updatedAt on other days');

  // If user explicitly edits a pruned day and pushes it, pushWorkoutDayToCloud restores remote curveFlat/pathFlat before PATCH
  appCloud.api.cloudAuth = { uid: 'uid1', idToken: 'tok1', refreshToken: 'rt1', expiresAt: Date.now() + 3600000 };
  await appCloud.api.pushWorkoutDayToCloud({ apiKey: 'k', projectId: 'p' }, 'uid1', '2026-09-01');
  assert.equal(patchCalls.length, 1);
  const pushedSetFields = patchCalls[0].body.fields.sets.arrayValue.values[0].mapValue.fields;
  const pushedTraceFields = pushedSetFields.reps.arrayValue.values[0].mapValue.fields.trace.mapValue.fields;
  assert.ok(pushedTraceFields.curveFlat && pushedTraceFields.pathFlat, 'pushWorkoutDayToCloud must preserve remote curveFlat/pathFlat for pruned sets');
  assert.equal(pushedTraceFields.pruned, undefined, 'pruned flag must be stripped when remote curves are restored for cloud PATCH');
});

test('42. 2026-12-20 Jalkakyykky replay: velocity readiness, bad/good day progression, volume protection, RIR floor & squat re-rack', () => {
  const { api, els } = loadApp();
  const { w1029, w1111, w1121 } = buildFixtures();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';

  // Exact 2026-12-08 session as recent history
  const w1208 = {
    date: '2026-12-08',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 110, targetReps: 5, reps: [makeRep(0.604, 69.4, { low: 0.547 }), makeRep(0.642, 67.5, { low: 0.348 }), makeRep(0.585, 62.9, { low: 0.336 }), makeRep(0.588, 61.0, { low: 0.654 }), makeRep(0.594, 65.4, { low: 0.136 })] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 6, reps: [makeRep(0.531, 69.7, { low: 0.264 }), makeRep(0.520, 66.9, { low: 0.356 }), makeRep(0.461, 60.5, { low: 0.617 }), makeRep(0.467, 65.4, { low: 0.614 }), makeRep(0.420, 63.1, { low: 0.631 }), makeRep(0.386, 63.6, { low: 0.148 })] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 4, reps: [makeRep(0.534, 66.1, { low: 0.591 }), makeRep(0.539, 68.1, { low: 0.666 }), makeRep(0.531, 70.3, { low: 0.555 }), makeRep(0.486, 70.4, { low: 0.086 })] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3, reps: [makeRep(0.553, 65.7, { low: 0.548 }), makeRep(0.495, 66.9, { low: 0.610 }), makeRep(0.505, 65.6, { low: 0.222 })] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3, reps: [makeRep(0.535, 65.5, { low: 0.593 }), makeRep(0.501, 64.5, { low: 0.604 }), makeRep(0.467, 64.8, { low: 0.134 })] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3, reps: [makeRep(0.545, 66.7, { low: 0.619 }), makeRep(0.531, 67.0, { low: 0.644 }), makeRep(0.521, 68.4, { low: 0.249 })] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 6, reps: [makeRep(0.526, 66.4, { low: 0.585 }), makeRep(0.495, 65.0, { low: 0.332 }), makeRep(0.446, 60.8, { low: 0.612 }), makeRep(0.462, 65.9, { low: 0.624 }), makeRep(0.428, 67.4, { low: 0.628 }), makeRep(0.367, 70.2, { low: 0.117 })] }
    ]
  };

  // Exact 2026-12-20 Jalkakyykky sets from user CSV
  const s1_110x5 = { exercise: 'Jalkakyykky', weightKg: 110, targetReps: 5, reps: [
    makeRep(0.594, 63.1, { low: 0.321 }), makeRep(0.572, 60.1, { low: 0.348 }), makeRep(0.574, 58.8, { low: 0.359 }), makeRep(0.552, 59.3, { low: 0.341 }), makeRep(0.557, 61.2, { low: 0.149 })
  ] };
  const s2_1275x3 = { exercise: 'Jalkakyykky', weightKg: 127.5, targetReps: 3, reps: [
    makeRep(0.493, 65.3, { low: 0.605 }), makeRep(0.470, 66.4, { low: 0.628 }), makeRep(0.450, 67.5, { low: 0.200 })
  ] };
  const s3_120x6 = { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 6, reps: [
    makeRep(0.583, 69.9, { low: 0.573 }), makeRep(0.514, 63.6, { low: 0.345 }), makeRep(0.474, 62.2, { low: 0.300 }), makeRep(0.442, 61.3, { low: 0.653 }), makeRep(0.480, 67.2, { low: 0.625 }), makeRep(0.423, 67.7, { low: 0.113 })
  ] };
  const s4_120x3 = { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [
    makeRep(0.545, 64.0, { low: 0.604 }), makeRep(0.545, 66.7, { low: 0.628 }), makeRep(0.429, 66.5, { low: 0.124 })
  ] };
  const s5_120x2 = { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 2, reps: [
    makeRep(0.532, 67.8, { low: 0.605 }), makeRep(0.548, 70.5, { low: 0.092 })
  ] };
  const s6_120x2 = { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 2, reps: [
    makeRep(0.528, 66.0, { low: 0.673 }), makeRep(0.513, 66.0, { low: 0.107 })
  ] };
  const s7_120x3 = { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [
    makeRep(0.518, 62.1, { low: 0.641 }), makeRep(0.524, 64.8, { low: 0.654 }), makeRep(0.501, 69.5, { low: 0.228 })
  ] };

  els.get('workoutDate').value = '2026-12-20';

  // 42a. Set 1 (110x5): stays needRef; last-rep re-rack lowering (<0.20) must NOT penalize RQI or mark RED in CSV
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5] }];
  const a1 = api.analyzeSet(s1_110x5.reps, 'Jalkakyykky', 110, { dateStr: '2026-12-20' });
  assert.equal(a1.score, 100, 'Squat last-rep re-rack lowering (0.149 m/s) must not penalize set quality score');
  const csv1 = api.buildCSV([{ date: '2026-12-20', sets: [s1_110x5] }]);
  assert.ok(csv1.includes('0.149,RERACK'), 'Squat last-rep re-rack lowering must export as RERACK instead of RED');
  assert.equal(api.computeDailyPlan('Jalkakyykky', '2026-12-20').stage, 'needRef');

  // 42b. Set 2 (127.5x3 anchor): anchor readiness must prioritize >=70% anchor (S2 alone = -0.042/0.01164 = -3.61%, NOT pulled to -3.99% by S1 110x5).
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3] }];
  const p2Orig = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(p2Orig.dayState, 'normal', 'S2 127.5x3 alone (-3.61% e1RM) must stay normal, not pulled down by 110x5 warmup');
  assert.ok(Math.abs(p2Orig.readiness - (p2Orig.readinessDeltaV / p2Orig.readinessSlope)) < 0.01,
    `Anchor readiness (${p2Orig.readiness}) must match deltaV/slope (${p2Orig.readinessDeltaV / p2Orig.readinessSlope})`);

  // Clearly slowed anchor (0.480 m/s -> -0.055/0.01164 = -4.72% e1RM) triggers MEV bad day with conservative rep cap (3x4, NOT 3x7)!
  const s2_1275x3_bad = { exercise: 'Jalkakyykky', weightKg: 127.5, targetReps: 3, reps: [
    makeRep(0.480, 65.3, { low: 0.605 }), makeRep(0.460, 66.4, { low: 0.628 }), makeRep(0.440, 67.5, { low: 0.200 })
  ] };
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3_bad] }];
  const p2 = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(p2.stage, 'plan');
  assert.equal(p2.dayState, 'bad', 'Clearly slowed anchor (<= -4% e1RM) must be classified as bad day');
  assert.equal(p2.isBadDay, true);
  assert.ok(p2.readiness <= -4, `Expected negative e1RM readiness <= -4%, got ${p2.readiness}`);
  assert.equal(p2.load, 117.5, 'Bad day must drop load ~7% from 125 kg -> 117.5 kg');
  assert.equal(p2.sets, 3, 'v2.1 MEV bad day targets 3 work sets (never > 4)');
  assert.ok(p2.reps <= 5 && p2.reps === 4, `Bad day MEV must cap reps at normal target (4, never 7), got ${p2.reps}`);

  // 42b-2. Bad day 1st work set (S3 120x6, VL 27.4%, RIR ~2) must NOT stop after 1 set — offers A/B for >=2nd work set!
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3_bad, s3_120x6] }];
  const p3Bad = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(p3Bad.badDayDone, false, 'Bad day must require >= 2 work sets before MEV early stop');
  assert.equal(p3Bad.doneSets, 1);
  assert.equal(p3Bad.remainingSets, 2);
  assert.ok(p3Bad.adjust && p3Bad.adjust.backoffOption && p3Bad.adjust.repDropOption, 'Over-shot 1st bad-day work set must offer A/B backoff');
  assert.ok(p3Bad.adjust.backoffOption.reps <= 4, `Bad day A option must stay capped (<= 4), got ${p3Bad.adjust.backoffOption.reps}`);
  assert.equal(p3Bad.adjust.repDropOption.reps, 3, 'Bad day B option respects 3-rep floor');

  // 42b-3. Normal day S3 (120x6, VL 27.4%): Option A must NOT inflate reps above lastSetReps (110x6, NOT 110x7!)
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3, s3_120x6] }];
  const p3Norm = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.ok(p3Norm.adjust && p3Norm.adjust.backoffOption, 'S3 fatigue must offer Option A');
  assert.equal(p3Norm.adjust.backoffOption.load, 110);
  assert.equal(p3Norm.adjust.backoffOption.reps, 6, 'Option A must cap reps at lastSetReps (6, never 7)');

  // 42c. Early RIR <= 2 or VL >= 20% on bad day after >= 2 work sets (S3 & S4): v2.1 MEV stops cleanly — NO forced -5% drop, NO volume marathon!
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3_bad, s3_120x6, s4_120x3] }];
  const p4 = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(p4.badDayDone, true, 'v2.1 MEV bad day must stop cleanly on RIR <= 2 / VL >= 20% once >= 2 sets done');
  assert.equal(p4.doneSets, 2);
  assert.equal(p4.remainingSets, 0);
  assert.equal(p4.adjust && p4.adjust.kind, 'badDayDone');
  assert.ok(p4.adjust.text.includes('Ylläpitotyö tehty'));
  assert.equal(p4.adjust.backoffOption, undefined, 'Bad day must NEVER recommend forced load drop to continue after >= 2 sets');

  // 42d. S5 & S6 (2x120, RIR ~6, VL 0-2.8%): too short/light -> NOT counted in completedWorkSets, clear notice shown; S7 (3x120) counts as 3/4!
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3, s3_120x6, s4_120x3, s5_120x2] }];
  const a5 = api.analyzeSet(s5_120x2.reps, 'Jalkakyykky', 120, { dateStr: '2026-12-20' });
  assert.ok(a5.rirEnd <= 7, `S5 RIR with lift floor must be realistic (~6), not 9-10, got ${a5.rirEnd}`);
  assert.ok(a5.cost >= 0.044, `S5 squat ownVelocityCost must respect lift floor (~0.045), got ${a5.cost}`);
  const p5 = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(p5.sets, 4, 'baseStrength v2.1 set target stays 4 (short 2-rep set never distorts set count)');
  assert.equal(p5.doneSets, 2, 'S5 (2 reps, RIR ~6, VL 0%) must NOT increment completedWorkSets');
  assert.equal(p5.remainingSets, 2, 'After S3, S4 and light S5, remainingSets stays 2');
  assert.ok(p5.ignoredShortSetNotice && p5.ignoredShortSetNotice.includes('ei laskettu työsarjaksi'));
  const html5 = api.buildDailyPlanHTML(p5, { withButtons: true, dateStr: '2026-12-20' });
  assert.ok(html5.includes('ei laskettu työsarjaksi'), 'Plan card HTML must display notice for ignored short/light set');

  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3, s3_120x6, s4_120x3, s5_120x2, s6_120x2] }];
  const p6 = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(p6.doneSets, 2, 'S6 (2 reps, RIR ~6, VL 2.8%) must also NOT increment completedWorkSets');
  assert.equal(p6.remainingSets, 2);
  assert.equal(p6.ignoredShortSetsCount, 2);

  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3, s3_120x6, s4_120x3, s5_120x2, s6_120x2, s7_120x3] }];
  const p7 = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(p7.doneSets, 3, 'S7 (3 reps) MUST increment completedWorkSets from 2 -> 3');
  assert.equal(p7.remainingSets, 1);
  assert.equal(p7.ignoredShortSetNotice, null);

  // 42e. Bad day MEV cap: 3 clean sets complete MEV cleanly (never recommends > 4 sets!)
  const clean4x117 = { exercise: 'Jalkakyykky', weightKg: 117.5, targetReps: 4, reps: [makeRep(0.555, 66), makeRep(0.540, 66), makeRep(0.525, 66), makeRep(0.510, 66)] };
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [s1_110x5, s2_1275x3_bad, clean4x117, clean4x117, clean4x117] }];
  const pBadDone = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(pBadDone.badDayDone, true);
  assert.equal(pBadDone.sets, 3, 'Bad day MEV stops at 3 work sets');
  assert.equal(pBadDone.remainingSets, 0);
  assert.equal(pBadDone.adjust && pBadDone.adjust.kind, 'badDayDone');
  assert.ok(pBadDone.adjust.text.includes('Ylläpitotyö tehty'));

  // 42f. Good day (>= +3% e1RM fast anchor) after >7d old fatigued session:
  // v2.1 baseStrength prioritizes +1 rep/set first (when window has room), with +5 kg load & +1 set always clickable right beside it!
  const fast110 = { exercise: 'Jalkakyykky', weightKg: 110, targetReps: 5, reps: [makeRep(0.695, 66), makeRep(0.688, 66), makeRep(0.680, 66), makeRep(0.672, 66), makeRep(0.665, 66)] };
  const fast1275 = { exercise: 'Jalkakyykky', weightKg: 127.5, targetReps: 3, reps: [makeRep(0.585, 66), makeRep(0.572, 66), makeRep(0.560, 66)] };
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [fast110, fast1275] }];
  const pGood = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(pGood.dayState, 'good', 'Fast anchor (>= +3% e1RM) must be classified as good day');
  assert.equal(pGood.progression.mode, 'good-reps', 'baseStrength v2.1 good day defaults to +1 rep/set when window allows');
  assert.equal(pGood.load, 125, 'Good day +1 rep keeps 125 kg');
  assert.equal(pGood.reps, 5, 'Prev 4 reps/set -> +1 rep = 5 reps/set');
  assert.ok(Array.isArray(pGood.alts) && pGood.alts[0] && pGood.alts[0].kind === 'load' && pGood.alts[0].load === 130, 'Good day must show +5 kg load bump right next to primary');
  assert.ok(pGood.alts.some((a) => a.kind === 'sets'), 'Good day must also offer clickable +1 set alternative');
  const altHtml = api.planAltHTML(pGood, { withButtons: true });
  assert.ok(altHtml.includes('data-plan-apply='), 'planAltHTML must render clickable apply buttons for good-day alternatives');

  // 42g. Normal day baseStrength autoregulation: never drops below 3 reps (3-rep set over VL -> -5% load drop instead of 2 reps) & set count stays protected on 2-rep set
  const norm110 = { exercise: 'Jalkakyykky', weightKg: 110, targetReps: 5, reps: [makeRep(0.642, 66), makeRep(0.635, 66), makeRep(0.628, 66), makeRep(0.620, 66), makeRep(0.618, 66)] };
  const norm1275 = { exercise: 'Jalkakyykky', weightKg: 127.5, targetReps: 3, reps: [makeRep(0.535, 66), makeRep(0.520, 66), makeRep(0.505, 66)] };
  const fatigued3x125 = { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3, reps: [makeRep(0.545, 66), makeRep(0.540, 66), makeRep(0.425, 66)] };
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [norm110, norm1275] }];
  const pNorm0 = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(pNorm0.dayState, 'normal');
  assert.equal(pNorm0.load, 125, 'Normal day after >7d old fatigued session must hold 125 kg (not force -5 kg)');

  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [norm110, norm1275, fatigued3x125] }];
  const pNormFat3 = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(pNormFat3.adjust && pNormFat3.adjust.type, 'down');
  assert.equal(pNormFat3.adjust.repDropOption, undefined, 'baseStrength 3-rep set over VL must NOT drop to 2 reps');
  assert.ok(pNormFat3.adjust.backoffOption && pNormFat3.adjust.backoffOption.load < 125 && pNormFat3.adjust.backoffOption.reps === 3, 'Must recommend -5% load drop keeping 3 reps');

  // If lifter manually logs a light 2-rep set after fatigue (RIR >= 5, VL < 10%), it must NOT consume a work set!
  const clean2x125 = { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 2, reps: [makeRep(0.530, 66), makeRep(0.542, 66)] };
  api.workouts = [w1029, w1111, w1121, w1208, { date: '2026-12-20', sets: [norm110, norm1275, s3_120x6, fatigued3x125, clean2x125] }];
  const pNormNoCollapse = api.computeDailyPlan('Jalkakyykky', '2026-12-20');
  assert.equal(pNormNoCollapse.sets, 4, 'Set target stays 4 after short 2-rep set');
  assert.equal(pNormNoCollapse.doneSets, 2, 'Light 2-rep set (RIR >= 5, VL < 10%) must NOT increment completedWorkSets');
  assert.equal(pNormNoCollapse.remainingSets, 2, 'Remaining sets must stay 2 (4 - 2) after light 2-rep set');
});

test('43. VBT baseStrength v2.1: e1RM readiness normalization, MEV + confirmation set, tiered VL/RIR 2-4, set-based volume, DL +3.5% & fatigue guard', async () => {
  // --- 43a. Readiness unit normalization to % e1RM ---
  const { api, els } = loadApp();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';

  assert.equal(api.getEffectiveLvSlopePerPct1RM('Jalkakyykky', null).value, 0.010, 'Squat default slope = 0.010 m/s per 1% 1RM');
  assert.equal(api.getEffectiveLvSlopePerPct1RM('Penkkipunnerrus', null).value, 0.0085, 'Bench default slope = 0.0085 m/s per 1% 1RM');
  assert.equal(api.getEffectiveLvSlopePerPct1RM('Maastaveto', null).value, 0.0085, 'Deadlift default slope = 0.0085 m/s per 1% 1RM');

  // Concrete checklist verification: Squat vRef=0.55, slope=0.010 -> vToday=0.53 => -2.0% (normal); vToday=0.51 => -4.0% (bad)
  const rdMinus2 = api.velocityDeltaToReadinessPct(0.53, 0.55, 0.010);
  const rdMinus4 = api.velocityDeltaToReadinessPct(0.51, 0.55, 0.010);
  const rdPlus3 = api.velocityDeltaToReadinessPct(0.58, 0.55, 0.010);
  assert.ok(Math.abs(rdMinus2 - (-2.0)) < 1e-6, `Expected -2.0%, got ${rdMinus2}`);
  assert.ok(Math.abs(rdMinus4 - (-4.0)) < 1e-6, `Expected -4.0%, got ${rdMinus4}`);
  assert.ok(Math.abs(rdPlus3 - 3.0) < 1e-6, `Expected +3.0%, got ${rdPlus3}`);

  // End-to-end sameLoad readiness classification without personal L-V profile (uses default slope 0.010)
  const sqHistRef = {
    date: '2026-12-10',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 6, reps: [makeRep(0.550, 66), makeRep(0.530, 66), makeRep(0.510, 66), makeRep(0.490, 66), makeRep(0.470, 66), makeRep(0.450, 66)] },
      { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 6, reps: [makeRep(0.545, 66), makeRep(0.525, 66), makeRep(0.505, 66), makeRep(0.485, 66), makeRep(0.465, 66), makeRep(0.445, 66)] }
    ]
  };
  api.workouts = [sqHistRef, { date: '2026-12-14', sets: [{ exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.530, 66), makeRep(0.515, 66), makeRep(0.500, 66)] }] }];
  const pSqNormal = api.computeDailyPlan('Jalkakyykky', '2026-12-14');
  assert.ok(Math.abs(pSqNormal.readiness - (-2.0)) < 0.05, `0.53 vs 0.55 @ slope 0.010 must be -2.0% e1RM, got ${pSqNormal.readiness}`);
  assert.equal(pSqNormal.dayState, 'normal', '-2.0% e1RM must stay normal (not bad day)');
  assert.ok(Math.abs(pSqNormal.readinessDeltaV - (-0.02)) < 0.001);

  api.workouts = [sqHistRef, { date: '2026-12-14', sets: [{ exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.510, 66), makeRep(0.495, 66), makeRep(0.480, 66)] }] }];
  const pSqBad = api.computeDailyPlan('Jalkakyykky', '2026-12-14');
  assert.ok(Math.abs(pSqBad.readiness - (-4.0)) < 0.05, `0.51 vs 0.55 @ slope 0.010 must be -4.0% e1RM, got ${pSqBad.readiness}`);
  assert.equal(pSqBad.dayState, 'bad', '-4.0% e1RM must classify as bad day');
  assert.equal(pSqBad.isBadDay, true);
  assert.equal(pSqBad.sets, 3, 'MEV bad day starts at 3 work sets');
  const badCardHtml = api.buildDailyPlanHTML(pSqBad, { withButtons: true, dateStr: '2026-12-14' });
  assert.ok(badCardHtml.includes('Δv') && badCardHtml.includes('% e1RM'), 'UI card must show both deltaV and % e1RM readiness');
  assert.ok(!badCardHtml.includes('Prilepin'), 'baseStrength card must not mention Prilepin');

  // --- 43b. Bad day 1st work set confirmation rule (1-click return to normal) ---
  const fastWorkSet1 = {
    exercise: 'Jalkakyykky', weightKg: 112.5, targetReps: 6,
    reps: [makeRep(0.665, 66), makeRep(0.655, 66), makeRep(0.648, 66), makeRep(0.640, 66), makeRep(0.632, 66), makeRep(0.625, 66)]
  };
  api.workouts = [sqHistRef, { date: '2026-12-14', sets: [{ exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.510, 66), makeRep(0.495, 66), makeRep(0.480, 66)] }, fastWorkSet1] }];
  const pBadConfirm = api.computeDailyPlan('Jalkakyykky', '2026-12-14');
  assert.equal(pBadConfirm.isBadDay, true);
  assert.ok(pBadConfirm.badDayConfirmNormal, 'Fast/light 1st work set on bad day must offer 1-click return to normal plan');
  const confirmHtml = api.buildDailyPlanHTML(pBadConfirm, { withButtons: true, dateStr: '2026-12-14' });
  assert.ok(confirmHtml.includes('data-plan-override="normal"'), 'Card must render 1-click normal-day override button');
  els.get('workoutDate').value = '2026-12-14';
  els.get('exerciseSelect').value = 'Jalkakyykky';
  els.get('dailyPlanCard').innerHTML = confirmHtml;
  const normBtn = els.get('dailyPlanCard').querySelector('[data-plan-override="normal"]');
  await els.get('dailyPlanCard').dispatch('click', { target: normBtn });
  const pAfterConfirm = api.computeDailyPlan('Jalkakyykky', '2026-12-14');
  assert.equal(pAfterConfirm.isBadDay, false, 'Clicking confirmation button must switch to normal day plan');
  assert.equal(pAfterConfirm.dayState, 'normal');
  assert.equal(pAfterConfirm.sets, 4, 'Normal baseStrength plan uses 4 work sets');
  api.setPlanOverride('Jalkakyykky', '2026-12-14', null);

  // --- 43c. Intensity-tiered VL & redVl, 70-75% x 6-8 (no Prilepin 6-rep cap!), RIR 2 allowed ---
  assert.deepEqual({ ...api.getBaseStrengthZone('squat', 73) }, { band: '70-75', label: '70–75 %', repsMin: 6, repsMax: 8, cutoff: 24, redVl: 28 });
  assert.deepEqual({ ...api.getBaseStrengthZone('squat', 78) }, { band: '76-80', label: '76–80 %', repsMin: 4, repsMax: 6, cutoff: 20, redVl: 25 });
  assert.deepEqual({ ...api.getBaseStrengthZone('squat', 83) }, { band: '>80', label: '> 80 %', repsMin: 3, repsMax: 5, cutoff: 15, redVl: 20 });
  assert.deepEqual({ ...api.getBaseStrengthZone('bench', 73) }, { band: '70-75', label: '70–75 %', repsMin: 6, repsMax: 8, cutoff: 25, redVl: 30 });
  assert.deepEqual({ ...api.getBaseStrengthZone('bench', 78) }, { band: '76-80', label: '76–80 %', repsMin: 4, repsMax: 6, cutoff: 20, redVl: 26 });
  assert.deepEqual({ ...api.getBaseStrengthZone('bench', 83) }, { band: '>80', label: '> 80 %', repsMin: 3, repsMax: 5, cutoff: 16, redVl: 22 });

  // Verify 70-75% squat allows 7-8 reps (NOT cut at old Prilepin repsMax=6) & extraRepHint allows rep 7!
  const aSq72 = api.analyzeSet(
    [makeRep(0.65, 66), makeRep(0.64, 66), makeRep(0.63, 66), makeRep(0.62, 66), makeRep(0.61, 66), makeRep(0.60, 66)],
    'Jalkakyykky', 115, { dateStr: '2026-12-14' }
  );
  assert.equal(aSq72.cutoffPct, 24, '70-75% squat must use 24% VL cutoff');
  assert.equal(aSq72.redVl, 28, '70-75% squat must use 28% redVl');
  const hint7th = api.extraRepHint(aSq72, 6, 6, { isRef: false, isWorkSet: true, isLastWorkSet: false });
  assert.ok(hint7th && hint7th.max === 8, '70-75% squat extraRepHint must allow up to 8 reps (not capped at Prilepin 6)');

  // Verify RIR 2 on last work set (VL 22% <= redVl 25%, RQI >= 65) does NOT block next session progression
  const sqPrevRir2 = {
    date: '2026-12-10',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 5, reps: [makeRep(0.56, 66), makeRep(0.54, 66), makeRep(0.52, 66), makeRep(0.50, 66), makeRep(0.47, 66)] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 5, reps: [makeRep(0.55, 66), makeRep(0.53, 66), makeRep(0.51, 66), makeRep(0.49, 66), makeRep(0.46, 66)] },
      { exercise: 'Jalkakyykky', weightKg: 125, targetReps: 5, reps: [makeRep(0.55, 66), makeRep(0.52, 66), makeRep(0.49, 66), makeRep(0.46, 66), makeRep(0.43, 66)] }
    ]
  };
  const lastSetCheck = api.analyzeSet(sqPrevRir2.sets[2].reps, 'Jalkakyykky', 125, { dateStr: '2026-12-10' });
  assert.ok(lastSetCheck.rirEnd >= 2 && lastSetCheck.vlFinal <= lastSetCheck.redVl && lastSetCheck.score >= 65);
  api.workouts = [sqPrevRir2, { date: '2026-12-14', sets: [{ exercise: 'Jalkakyykky', weightKg: 125, targetReps: 3, reps: [makeRep(0.56, 66), makeRep(0.54, 66), makeRep(0.52, 66)] }] }];
  const pAfterRir2 = api.computeDailyPlan('Jalkakyykky', '2026-12-14');
  assert.equal(pAfterRir2.lastInfo.ok, true, 'RIR 2 final set with RQI >= 65 and VL <= redVl must allow next-session progression');
  assert.ok(pAfterRir2.load >= 125 && (pAfterRir2.reps > 5 || pAfterRir2.load > 125), 'Must progress reps or load after clean RIR 2 session');

  // Verify 70-75% good day progresses 6 -> 7 reps (breaking past old Prilepin 6-rep cap!) with +5 kg load & +1 set alts right beside it
  const sqHist72 = {
    date: '2026-12-10',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 115, targetReps: 6, reps: [makeRep(0.610, 66), makeRep(0.595, 66), makeRep(0.580, 66), makeRep(0.565, 66), makeRep(0.550, 66), makeRep(0.535, 66)] },
      { exercise: 'Jalkakyykky', weightKg: 115, targetReps: 6, reps: [makeRep(0.605, 66), makeRep(0.590, 66), makeRep(0.575, 66), makeRep(0.560, 66), makeRep(0.545, 66), makeRep(0.530, 66)] }
    ]
  };
  api.workouts = [sqHist72, { date: '2026-12-14', sets: [{ exercise: 'Jalkakyykky', weightKg: 115, targetReps: 3, reps: [makeRep(0.655, 66), makeRep(0.645, 66), makeRep(0.635, 66)] }] }];
  const pGood7 = api.computeDailyPlan('Jalkakyykky', '2026-12-14');
  assert.equal(pGood7.dayState, 'good');
  assert.equal(pGood7.zone.band, '70-75', '115 kg @ 0.655 m/s must sit in 70-75% zone');
  assert.equal(pGood7.progression.mode, 'good-reps', 'Good day at 70-75% x 6 must prioritize +1 rep -> 7 reps');
  assert.equal(pGood7.reps, 7, 'Must progress 6 -> 7 reps without Prilepin 6-rep ceiling');
  assert.equal(pGood7.sets, 4);
  assert.equal(pGood7.alts[0].kind, 'load', '+5 kg load bump must be first clickable alternative');
  assert.equal(pGood7.alts[0].load, 120);
  assert.ok(pGood7.alts.some((a) => a.kind === 'sets' && a.sets === 5), '+1 set (5 sets) must be second clickable alternative');

  // Verify 76-80% good day when rep window (4-6) is FULL (prev 6 reps) -> Priority #2: +1 set (5 sets) with +5 kg load alt!
  api.workouts = [sqHistRef, { date: '2026-12-14', sets: [{ exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.590, 66), makeRep(0.580, 66), makeRep(0.570, 66)] }] }];
  const pGoodFullWin = api.computeDailyPlan('Jalkakyykky', '2026-12-14');
  assert.equal(pGoodFullWin.dayState, 'good');
  assert.equal(pGoodFullWin.zone.band, '76-80');
  assert.equal(pGoodFullWin.progression.mode, 'good-sets', 'When rep window (4-6) is full, good day prioritizes +1 work set');
  assert.equal(pGoodFullWin.sets, 5, '+1 work set caps at 5 sets');
  assert.equal(pGoodFullWin.alts[0].kind, 'load', '+5 kg load bump must still be clickable right beside it');
  assert.equal(pGoodFullWin.alts[0].load, 125);

  // --- 43d. Deadlift good-day threshold raised to >= +3.5% & light+rising-e1RM shortcut ---
  const dlPrev1 = { date: '2026-11-28', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.42, 42), makeRep(0.40, 42), makeRep(0.38, 42), makeRep(0.36, 42)] }] };
  const dlPrev2 = {
    date: '2026-12-05',
    sets: [
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.46, 42), makeRep(0.42, 42), makeRep(0.38, 42), makeRep(0.34, 42)] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.45, 42), makeRep(0.41, 42), makeRep(0.37, 42), makeRep(0.33, 42)] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.44, 42), makeRep(0.40, 42), makeRep(0.36, 42), makeRep(0.32, 42)] }
    ]
  };
  // Anchor 130 @ 0.465 vs avg(0.42, 0.46)=0.44 -> deltaV = +0.025 -> +0.025 / 0.0085 = +2.94% (< +3.5%!) -> must STAY on step loading 3 -> 4 sets!
  api.workouts = [dlPrev1, dlPrev2, { date: '2026-12-12', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.465, 42), makeRep(0.43, 42), makeRep(0.40, 42)] }] }];
  const pDlBelow35 = api.computeDailyPlan('Maastaveto', '2026-12-12');
  assert.ok(pDlBelow35.readiness >= 2.0 && pDlBelow35.readiness < 3.5, `Expected DL readiness between +2.0% and +3.5%, got ${pDlBelow35.readiness}`);
  assert.equal(pDlBelow35.progression.mode, 'dl-sets', 'DL readiness < +3.5% must stay on 3 -> 4 set step loading (no early +5 kg jump)');
  assert.equal(pDlBelow35.load, 130);
  assert.equal(pDlBelow35.sets, 4);

  // Anchor 130 @ 0.475 vs 0.44 -> deltaV = +0.035 -> +4.12% (>= +3.5%!) -> +5 kg load progression!
  api.workouts = [dlPrev1, dlPrev2, { date: '2026-12-12', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.475, 42), makeRep(0.44, 42), makeRep(0.41, 42)] }] }];
  const pDlAbove35 = api.computeDailyPlan('Maastaveto', '2026-12-12');
  assert.ok(pDlAbove35.readiness >= 3.5, `Expected DL readiness >= +3.5%, got ${pDlAbove35.readiness}`);
  assert.equal(pDlAbove35.progression.mode, 'dl-load', 'DL readiness >= +3.5% with ok prev session triggers +5 kg');
  assert.equal(pDlAbove35.load, 135);

  // Secondary shortcut: prev work sets clearly light (RIR >= 4, VL < 12%) + 3-session rolling e1RM rising -> allows +5 kg even at normal readiness!
  const dlRise1 = { date: '2026-11-21', sets: [{ exercise: 'Maastaveto', weightKg: 125, targetReps: 3, reps: [makeRep(0.41, 42), makeRep(0.39, 42), makeRep(0.37, 42)] }] };
  const dlRise2 = {
    date: '2026-11-28',
    sets: [
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.46, 42), makeRep(0.45, 42), makeRep(0.43, 42), makeRep(0.42, 42)] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.46, 42), makeRep(0.45, 42), makeRep(0.43, 42), makeRep(0.42, 42)] },
      { exercise: 'Maastaveto', weightKg: 130, targetReps: 4, reps: [makeRep(0.46, 42), makeRep(0.44, 42), makeRep(0.43, 42), makeRep(0.42, 42)] }
    ]
  };
  api.workouts = [dlRise1, dlRise2, { date: '2026-12-05', sets: [{ exercise: 'Maastaveto', weightKg: 130, targetReps: 3, reps: [makeRep(0.47, 42), makeRep(0.45, 42), makeRep(0.43, 42)] }] }];
  const pDlLightShortcut = api.computeDailyPlan('Maastaveto', '2026-12-05');
  assert.ok(pDlLightShortcut.readiness < 3.5, `Shortcut must work below +3.5%, got ${pDlLightShortcut.readiness}`);
  assert.equal(pDlLightShortcut.progression.mode, 'dl-load', 'Light prev sets (RIR >= 4, VL < 12%) + rising rolling e1RM must unlock +5 kg shortcut');
  assert.equal(pDlLightShortcut.load, 135);

  // --- 43e. Calendar-free session-based fatigue guard (2 consecutive bad sessions OR 3-session anchor e1RM drop > 3.5%) ---
  const fgBase = {
    date: '2026-11-20',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 5, reps: [makeRep(0.60, 66), makeRep(0.58, 66), makeRep(0.56, 66), makeRep(0.54, 66), makeRep(0.52, 66)] },
      { exercise: 'Jalkakyykky', weightKg: 120, targetReps: 5, reps: [makeRep(0.59, 66), makeRep(0.57, 66), makeRep(0.55, 66), makeRep(0.53, 66), makeRep(0.51, 66)] }
    ]
  };
  const fgBad1 = {
    date: '2026-11-27',
    sets: [{ exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.55, 66), makeRep(0.53, 66), makeRep(0.51, 66)] }]
  };
  const fgBad2 = {
    date: '2026-12-04',
    sets: [{ exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.52, 66), makeRep(0.50, 66), makeRep(0.48, 66)] }]
  };
  api.workouts = [fgBase, fgBad1, fgBad2];
  const pFg = api.computeDailyPlan('Jalkakyykky', '2026-12-04');
  assert.ok(pFg.fatigueGuard && pFg.fatigueGuard.triggered, '2 consecutive bad sessions (<= -4% e1RM) must trigger fatigue guard');
  assert.equal(pFg.fatigueGuard.status, 'suggested');
  assert.ok(pFg.fatigueGuard.loadOption.load <= 110 && pFg.fatigueGuard.loadOption.cutoff === 15);
  assert.equal(pFg.fatigueGuard.setsOption.sets, 2);

  // Accept -10% load deload with 1 click -> applies VL cap 15%, 3 sets, -10% load
  const fgHtml = api.buildDailyPlanHTML(pFg, { withButtons: true, dateStr: '2026-12-04' });
  assert.ok(fgHtml.includes('data-plan-override="deload-load"') && fgHtml.includes('data-plan-override="deload-dismiss"'));
  els.get('workoutDate').value = '2026-12-04';
  els.get('dailyPlanCard').innerHTML = fgHtml;
  await els.get('dailyPlanCard').dispatch('click', { target: els.get('dailyPlanCard').querySelector('[data-plan-override="deload-load"]') });
  const pFgAccepted = api.computeDailyPlan('Jalkakyykky', '2026-12-04');
  assert.equal(pFgAccepted.isSessionDeload, true);
  assert.equal(pFgAccepted.cutoff, 15, 'Accepted session deload must enforce 15% VL cap');
  assert.equal(pFgAccepted.sets, 3);
  assert.equal(pFgAccepted.load, 107.5, '-10% from 120 kg -> 107.5 kg');

  // Next session after accepted deload: NO load penalty (skips deload day in last lookup!) and fatigue streak is reset!
  const fgDeloadDone = {
    date: '2026-12-04',
    sets: [
      { exercise: 'Jalkakyykky', weightKg: 107.5, targetReps: 5, reps: [makeRep(0.60, 66), makeRep(0.58, 66), makeRep(0.56, 66), makeRep(0.54, 66), makeRep(0.52, 66)] },
      { exercise: 'Jalkakyykky', weightKg: 107.5, targetReps: 5, reps: [makeRep(0.60, 66), makeRep(0.58, 66), makeRep(0.56, 66), makeRep(0.54, 66), makeRep(0.52, 66)] }
    ]
  };
  const fgRecovered = {
    date: '2026-12-11',
    sets: [{ exercise: 'Jalkakyykky', weightKg: 120, targetReps: 3, reps: [makeRep(0.60, 66), makeRep(0.58, 66), makeRep(0.56, 66)] }]
  };
  api.workouts = [fgBase, fgBad1, fgDeloadDone, fgRecovered];
  const pPostDeload = api.computeDailyPlan('Jalkakyykky', '2026-12-11');
  assert.equal(pPostDeload.lastInfo.load, 120, 'Next session after accepted deload must ignore 107.5 kg deload weight (no load penalty)');
  assert.ok(!pPostDeload.fatigueGuard, 'Accepted deload must reset fatigue guard streak');

  // Trigger 2: 3-session anchor e1RM declining trend > 3.5% (even if no 2 consecutive bad days) + 1-click dismiss
  const fgTrend1 = { date: '2026-11-01', sets: [{ exercise: 'Penkkipunnerrus', weightKg: 90, targetReps: 3, reps: [makeRep(0.50, 30), makeRep(0.48, 30), makeRep(0.46, 30)] }] };
  const fgTrend2 = { date: '2026-11-08', sets: [{ exercise: 'Penkkipunnerrus', weightKg: 90, targetReps: 3, reps: [makeRep(0.45, 30), makeRep(0.43, 30), makeRep(0.41, 30)] }] };
  const fgTrend3 = { date: '2026-11-15', sets: [{ exercise: 'Penkkipunnerrus', weightKg: 90, targetReps: 3, reps: [makeRep(0.40, 30), makeRep(0.38, 30), makeRep(0.36, 30)] }] };
  api.workouts = [fgTrend1, fgTrend2, fgTrend3];
  const pFgTrend = api.computeDailyPlan('Penkkipunnerrus', '2026-11-15');
  assert.ok(pFgTrend.fatigueGuard && pFgTrend.fatigueGuard.triggered, '3-session anchor e1RM drop > 3.5% must trigger fatigue guard');
  assert.ok(pFgTrend.fatigueGuard.anchorDropPct < -3.5, `Expected anchorDropPct < -3.5%, got ${pFgTrend.fatigueGuard.anchorDropPct}`);
  els.get('workoutDate').value = '2026-11-15';
  els.get('exerciseSelect').value = 'Penkkipunnerrus';
  els.get('dailyPlanCard').innerHTML = api.buildDailyPlanHTML(pFgTrend, { withButtons: true, dateStr: '2026-11-15' });
  await els.get('dailyPlanCard').dispatch('click', { target: els.get('dailyPlanCard').querySelector('[data-plan-override="deload-dismiss"]') });
  const pFgDismissed = api.computeDailyPlan('Penkkipunnerrus', '2026-11-15');
  assert.equal(pFgDismissed.fatigueGuard.status, 'dismissed', 'Clicking Ohita must dismiss fatigue guard cleanly');
  assert.equal(pFgDismissed.isSessionDeload, false);
  const dismissedHtml = api.buildDailyPlanHTML(pFgDismissed, { withButtons: true, dateStr: '2026-11-15' });
  assert.ok(!dismissedHtml.includes('Kevennysehdotus'), 'Dismissed fatigue guard must not keep showing deload banner');
});

test('44. Progressiomalli v3 (kokeellinen): oletuksena pois, säännöt, rooli- ja päivälogiikka, vakaus kesken treenin & käyttöliittymä', async () => {
  const { api, els } = loadApp();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';
  assert.equal(api.vbtSettings.progressionModel, 'v2.1', 'v3 pitää olla oletuksena pois päältä');

  // Synteettinen nostaja: nopeus sovelluksen omasta %1RM-taulukosta, 1RM = T
  const v0 = (k, w, T) => {
    const t = api.LIFT_ANALYSIS[k].lv, p = w / T * 100;
    let i = 0;
    while (i < t.length - 2 && p > t[i + 1][0]) i++;
    return t[i][1] + (p - t[i][0]) * (t[i + 1][1] - t[i][1]) / (t[i + 1][0] - t[i][0]);
  };
  const mk = (k, ex, w, n, T, cost, target = n) => ({ exercise: ex, weightKg: w, targetReps: target,
    reps: Array.from({ length: n }, (_, i) => makeRep(+(v0(k, w, T) - cost * i).toFixed(3), k === 'squat' ? 66 : 42, { low: 0.4 })) });
  const SQ = 'Jalkakyykky', DL = 'Maastaveto';
  const sq = (w, n, cost = 0.02, T = 162) => mk('squat', SQ, w, n, T, cost);
  const session = (date, main, T = 162) => ({ date, sets: [sq(100, 3, 0.005, T), sq(120, 3, 0.01, T), ...main] });
  const plan = (ws, date, model = 'v3', ex = SQ) => {
    api.workouts = JSON.parse(JSON.stringify(ws));
    api.vbtSettings.progressionModel = model;
    api.invalidateVbtCaches();
    return api.computeDailyPlan(ex, date);
  };
  const warm = (date, T = 162) => session(date, [], T);
  const rep4 = (w, n, cost) => Array.from({ length: 4 }, () => sq(w, n, cost));

  // --- 44a. Pois päältä: v2.1-suunnitelma ei muutu eikä sisällä v3-kenttiä ---
  const base = [session('2026-12-01', rep4(122.5, 5, 0.03)), warm('2026-12-08')];
  const off = plan(base, '2026-12-08', 'v2.1');
  assert.equal(off.model, undefined);
  assert.equal(api.getCutoffPct(SQ, 78), 20, 'v2.1 VL-raja ei saa muuttua');

  // --- 44b. Päällä: kaikki sarjat ja roolit ---
  const on = plan(base, '2026-12-08');
  assert.equal(on.model, 'v3');
  assert.equal(on.v3.repList.length, 4);
  assert.ok(on.v3.repList.every((r) => r >= 5 && r <= 6), `Kyykyn toistot 5–6, sai ${on.v3.repList}`);
  assert.equal(on.v3.backReps, 8);
  assert.equal(api.getCutoffPct(SQ, 78), 30, 'v3 VL-raja sallii 5–6 toistoa');
  assert.equal(plan(base, '2026-12-08').goal.key, 'baseStrength');

  // --- 44c. Säännöt puhtaasta funktiosta (sama koodi simulaattorissa) ---
  const C = api.V3_RULES.squat;
  const d = (o) => api.decideNextV3({ day: 'normal', afterRest: false, lastRir: 3, load: 125, reps: 20, cfg: C, minLoad: 100, ...o });
  assert.deepEqual([d({ lastRir: 1 }).why, d({ lastRir: 1 }).load], ['hold', 125]);
  assert.deepEqual([d({ lastRir: 1, minLoad: 130 }).load, d({ lastRir: 1, day: 'good' }).why], [125, 'hold'], 'Liian raskas treeni ei saa nostaa kuormaa');
  assert.deepEqual([d({}).why, d({}).reps, d({}).load], ['reps', 22, 125]);
  assert.deepEqual([d({ lastRir: 4 }).why, d({ lastRir: 4 }).load, d({ lastRir: 5 }).load], ['light', 127.5, 130]);
  assert.deepEqual([d({ reps: 24 }).why, d({ reps: 24 }).load, d({ reps: 24 }).reps], ['full', 127.5, 20]);
  assert.deepEqual([d({ day: 'good' }).load, d({ day: 'bad' }).load, d({ afterRest: true }).why], [130, 125, 'return']);
  const rx = api.v3SessionPrescription({ dec: d({ day: 'bad' }), day: 'bad', afterRest: false, cfg: C, maxLoad: 200 });
  assert.deepEqual([rx.load, rx.sets], [117.5, 3], 'Huono päivä −7 % ja −1 sarja');

  // --- 44d. Lyhyet sarjat (3 × 135) eivät saa muuttua vitosiksi samalla painolla ---
  const short = plan([session('2026-12-01', rep4(135, 3, 0.03)), warm('2026-12-08')], '2026-12-08');
  assert.ok(short.v3.mainLoad <= 125, `3 × 135 → vitoset kevyemmällä, sai ${short.v3.mainLoad}`);

  // --- 44e. Tauko 14 pv → sama kuorma, 1 sarja vähemmän, ei ykköstä ---
  const rest = plan([session('2026-11-24', rep4(122.5, 5, 0.03)), warm('2026-12-08')], '2026-12-08');
  assert.equal(rest.v3.why, 'return');
  assert.deepEqual([rest.v3.repList.length, rest.v3.mainLoad, rest.v3.topLoad], [3, 122.5, null]);

  // --- 44f. Hyvä ja huono päivä oman trendin mukaan; huono päivä ei muuta seuraavaa vertailua ---
  const hist = ['2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01'].map((x) => session(x, rep4(122.5, 5, 0.03)));
  const good = plan([...hist, warm('2026-12-08', 173)], '2026-12-08');
  const bad = plan([...hist, warm('2026-12-08', 151)], '2026-12-08');
  assert.equal(good.dayState, 'good');
  assert.equal(bad.dayState, 'bad');
  assert.equal(bad.v3.topLoad, null);
  assert.ok(good.v3.topLoad > good.v3.mainLoad);
  api.workouts = JSON.parse(JSON.stringify([...hist, warm('2026-12-08', 151)]));
  api.setPlanOverride(SQ, '2026-12-08', { forceNormal: true });
  const forced = api.computeDailyPlan(SQ, '2026-12-08');
  assert.ok(forced.v3.forcedNormal && forced.v3.mainLoad > bad.v3.mainLoad && forced.v3.repList.length === 4, 'Normaaliksi valittu päivä ei saa olla huonoa päivää kevyempi');
  api.setPlanOverride(SQ, '2026-12-08', null);
  const afterBad = plan([...hist, session('2026-12-08', rep4(112.5, 5, 0.02).slice(1), 151), warm('2026-12-15')], '2026-12-15');
  assert.equal(afterBad.v3.last.load, 122.5, 'Huonon päivän kevennys ei saa olla seuraavan treenin lähtökuorma');

  // --- 44g. Vakaus: päivän pääkuorma ei muutu, kun sarjoja tallentuu; vaiheet etenevät ja −5 % laukeaa ---
  const days = [...hist];
  const today = warm('2026-12-08');
  let p = plan([...days, today], '2026-12-08');
  const first = JSON.stringify([p.v3.mainLoad, p.v3.repList, p.v3.topLoad, p.v3.backLoad]);
  const roles = [];
  for (let g = 0; p.v3.nextStep && g < 10; g++) {
    const n = p.v3.nextStep;
    roles.push(n.role);
    today.sets.push(sq(n.load, n.reps, n.role === 'main' ? 0.03 : 0.015));
    p = plan([...days, today], '2026-12-08');
    assert.equal(JSON.stringify([p.v3.mainLoad, p.v3.repList, p.v3.topLoad, p.v3.backLoad]), first, `Suunnitelma muuttui sarjan ${g + 1} jälkeen`);
  }
  assert.deepEqual(roles, ['top', 'main', 'main', 'main', 'main', 'back']);
  assert.equal(p.v3.doneTon, today.sets.slice(2).reduce((s, x) => s + x.weightKg * x.reps.length, 0));
  const hard = warm('2026-12-08');
  hard.sets.push(sq(p.v3.topLoad, 1), sq(p.v3.mainLoad, 5, 0.075));
  const ph = plan([...days, hard], '2026-12-08');
  assert.ok(ph.adjust && ph.v3.nextStep.load < p.v3.mainLoad, 'Raskas sarja → loput −5 %');

  // --- 44h. Maastaveto käyttää v3:a, penkki ja muut tavoitteet pysyvät v2.1:ssä, kevennystreeni ohittaa v3:n ---
  const dl = (w, n, cost = 0.02) => mk('deadlift', DL, w, n, 172, cost);
  const dlPlan = plan([{ date: '2026-12-01', sets: [dl(110, 3, 0.005), dl(130, 3), dl(135, 4), dl(135, 4), dl(135, 4)] },
    { date: '2026-12-08', sets: [dl(110, 3, 0.005), dl(130, 3)] }], '2026-12-08', 'v3', DL);
  assert.equal(dlPlan.model, 'v3');
  assert.equal(dlPlan.v3.repList.length, 3);
  const bench = { date: '2026-12-08', sets: [mk('bench', 'Penkkipunnerrus', 90, 3, 120, 0.02)] };
  assert.notEqual((plan([bench], '2026-12-08', 'v3', 'Penkkipunnerrus') || {}).model, 'v3');
  api.vbtSettings.goal = 'maxStrength';
  assert.notEqual(plan(base, '2026-12-08').model, 'v3');
  api.vbtSettings.goal = 'baseStrength';
  api.workouts = JSON.parse(JSON.stringify(base));
  api.setPlanOverride(SQ, '2026-12-08', { deload: 'load' });
  assert.notEqual(api.computeDailyPlan(SQ, '2026-12-08').model, 'v3');
  api.setPlanOverride(SQ, '2026-12-08', null);

  // --- 44i. Kortti: molemmat näkymät ilman undefined/NaN-arvoja ---
  for (const pl of [on, rest, good, bad, ph, p]) {
    for (const o of [{ withButtons: true }, { withButtons: true, fullDetails: true }]) {
      const html = api.buildDailyPlanHTML(pl, { ...o, dateStr: '2026-12-08' });
      assert.ok(!/undefined|NaN|null/.test(html), html.match(/.{40}(undefined|NaN|null).{20}/)?.[0]);
      assert.ok(html.includes('Kokonaiskuorma') && html.includes('v3'));
    }
  }
});

test('45. v3 jaksosuunnittelijassa: oma kevennysviikko, jatko kevennystä edeltäneestä kuormasta, 12 vk Kerääminen & vaiheiden säilyminen', async () => {
  const { api, els } = loadApp();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';
  api.vbtSettings.progressionModel = 'v3';
  const SQ = 'Jalkakyykky', T = 162;
  const v0 = (w) => {
    const t = api.LIFT_ANALYSIS.squat.lv, p = w / T * 100;
    let i = 0;
    while (i < t.length - 2 && p > t[i + 1][0]) i++;
    return t[i][1] + (p - t[i][0]) * (t[i + 1][1] - t[i][1]) / (t[i + 1][0] - t[i][0]);
  };
  const sq = (w, n, cost = 0.03, cycle) => ({ exercise: SQ, weightKg: w, targetReps: n, ...(cycle ? { cycle } : {}),
    reps: Array.from({ length: n }, (_, i) => makeRep(+(v0(w) - cost * i).toFixed(3), 66, { low: 0.4 })) });
  const day = (date, main, cycle) => ({ date, sets: [sq(100, 3, 0.005, cycle), sq(120, 3, 0.01, cycle), ...main] });
  const x = (n, w, r, cycle) => Array.from({ length: n }, () => sq(w, r, 0.03, cycle));
  const plan = (ws, date, cycle) => {
    api.workouts = JSON.parse(JSON.stringify(ws));
    els.get('workoutDate').value = date;
    api.vbtSettings.cycle = cycle ? { active: true, inserts: [], ...cycle } : null;
    api.invalidateVbtCaches();
    return api.computeDailyPlan(SQ, date);
  };
  // 4 vk Kerääminen alkaa ma 7.12. → kevennysviikko 28.12.
  const cyc = { startDate: '2026-12-07', blocks: [{ phase: 'accum', weeks: 4 }, { phase: 'trans', weeks: 4 }] };
  const train = [day('2026-12-07', x(4, 122.5, 5)), day('2026-12-14', x(4, 125, 5)), day('2026-12-21', x(4, 127.5, 5))];

  // --- 45a. Kevennysviikko on v3:n oma ja oikeasti kevyempi ---
  const dl = plan([...train, day('2026-12-28', [])], '2026-12-28', cyc);
  assert.equal(dl.model, 'v3');
  assert.deepEqual([dl.v3.mainLoad, dl.v3.repList, dl.v3.topLoad, dl.v3.backLoad], [115, [5, 5, 5], null, null]);
  assert.equal(dl.cutoff, 20);
  const done = plan([...train, day('2026-12-28', x(3, 115, 5))], '2026-12-28', cyc);
  assert.equal(done.v3.nextStep, null);
  for (const pl of [dl, done]) for (const fullDetails of [true, false]) {
    const html = api.buildDailyPlanHTML(pl, { withButtons: true, fullDetails, dateStr: '2026-12-28' });
    assert.ok(html.includes('Kevennysviikko') && !html.includes('Kevennyssarja'));
    assert.ok(!/undefined|NaN|null/.test(html), html.match(/.{40}(undefined|NaN|null).{20}/)?.[0]);
  }

  // --- 45b. Käsin lisätty kevennysviikko: seuraava treeni jatkaa sitä edeltäneestä kuormasta ---
  const long = { startDate: '2026-12-07', blocks: [{ phase: 'accum', weeks: 12 }], inserts: ['2026-12-28'] };
  assert.equal(plan([...train, day('2026-12-28', [])], '2026-12-28', long).v3.why, 'deload');
  const next = plan([...train, day('2026-12-28', x(3, 115, 5)), day('2027-01-04', [])], '2027-01-04', long);
  assert.equal(next.v3.last.load, 127.5);
  assert.ok(next.v3.mainLoad >= 127.5, `Jatko ei saa pudota, sai ${next.v3.mainLoad}`);

  // --- 45c. Sarjoihin tallennettu jaksotieto riittää, vaikka jakso on lopetettu ---
  const tag = { phase: 'accum', week: 4, wave: 'deload' };
  const stopped = plan([...train, day('2026-12-28', x(3, 115, 5, tag), tag), day('2027-01-04', [])], '2027-01-04', null);
  assert.equal(stopped.v3.last.load, 127.5);

  // --- 45d. Muuntaminen kuuluu v2.1:lle ---
  assert.notEqual((plan([...train, day('2027-01-04', [])], '2027-01-04', cyc) || {}).model, 'v3');

  // --- 45e. Viitesarja, jonka paino on sama kuin −5 % pudotetuissa pääsarjoissa, ei ole pääsarja ---
  const drop = { date: '2026-12-21', sets: [sq(100, 3, 0.005), sq(120, 3, 0.01), sq(127.5, 6, 0.05), sq(120, 6), sq(120, 5), sq(120, 5)] };
  const afterDrop = plan([train[0], train[1], drop, day('2026-12-28', [])], '2026-12-28', null);
  assert.equal(afterDrop.v3.last.load, 127.5);

  // --- 45f. Asetuksissa 12 vk ja kaikki vaiheet, vaikka jonkin pituus oli 0 ---
  api.vbtSettings.cycle = { active: false, startDate: '2026-12-07', blocks: [{ phase: 'accum', weeks: 12 }, { phase: 'real', weeks: 2 }], inserts: [] };
  api.renderCycleCard();
  const form = els.get('anaCycleCard').innerHTML;
  assert.ok(/max="12"[^>]*data-cyc-phase="accum" value="12"/.test(form));
  assert.ok(/data-cyc-phase="trans" value="0"/.test(form), 'Muuntamisen rivi ei saa kadota');
  api.vbtSettings.cycle = null;
});

test('46. Tallennetun sarjan ja päivän liikkeen vaihto: data säilyy, pilvisynkronointi, kumoaminen, CSV-uudelleentuonti & käyttöliittymä', async () => {
  const { api, els } = loadApp();
  const SQ = 'Jalkakyykky', DL = 'Maastaveto', BP = 'Penkkipunnerrus';
  const D = '2026-12-03';
  const mk = (ex, w, time, extra = {}) => ({ exercise: ex, weightKg: w, targetReps: 3, time, updatedAt: 1000, ...extra,
    reps: [0.52, 0.50, 0.48].map((v) => makeRep(+(v - (w - 120) * 0.007).toFixed(3), 42, { low: 0.4 })) });
  const reset = () => {
    api.workouts = api.sanitizeWorkouts([{ date: D, sets: [mk(SQ, 120, '18:01:00', { isAnchor: true }), mk(SQ, 130, '18:05:00'), mk(BP, 80, '18:20:00'), mk(SQ, 140, '18:30:00')] }]);
    api.invalidateVbtCaches();
  };
  const exs = () => [...api.workouts[0].sets].map((s) => s.exercise);

  // --- 46a. Yksi sarja ja koko päivä; muu data ei muutu ---
  reset();
  const before = JSON.parse(JSON.stringify(api.workouts[0].sets));
  assert.equal(api.changeSetExercise(D, 1, DL), 1);
  assert.deepEqual(exs(), [SQ, DL, BP, SQ]);
  reset();
  assert.equal(api.changeSetExercise(D, [0, 1, 3], DL), 3);
  assert.deepEqual(exs(), [DL, DL, BP, DL]);
  api.workouts[0].sets.forEach((s, i) => {
    assert.deepEqual([s.id, s.weightKg, s.time, JSON.stringify(s.reps)], [before[i].id, before[i].weightKg, before[i].time, JSON.stringify(before[i].reps)]);
  });
  assert.equal(api.workouts[0].sets[0].isAnchor, undefined);
  assert.equal(api.workouts[0].sets[2].updatedAt, before[2].updatedAt, 'Koskematon sarja ei saa merkitä itseään muuttuneeksi');

  // --- 46b. Pilvi: korjattu sarja voittaa vanhan ---
  const merged = api.mergeWorkoutDay(D, api.workouts[0].sets, {}, before, {});
  assert.deepEqual([...merged.sets].map((s) => s.exercise), [DL, DL, BP, DL]);
  assert.equal(merged.sets.length, 4);

  // --- 46c. Kumoaminen ---
  api.performUndo();
  assert.deepEqual(exs(), [SQ, SQ, BP, SQ]);

  // --- 46d. Virheelliset arvot eivät muuta mitään; touch-and-go poistuu, kun liike ei ole maastaveto ---
  assert.equal(api.changeSetExercise(D, 0, ''), 0);
  assert.equal(api.changeSetExercise(D, 0, 'Olematon liike'), 0);
  assert.equal(api.changeSetExercise(D, 99, DL), 0);
  assert.equal(api.changeSetExercise(D, 0, SQ), 0);
  api.changeSetExercise(D, 0, DL);
  api.setTouchAndGo(D, 0, true);
  api.changeSetExercise(D, 0, SQ);
  assert.equal(api.workouts[0].sets[0].touchAndGo, undefined);

  // --- 46e. Vanhan CSV:n uudelleentuonti ei palauta väärää liikettä ---
  reset();
  const csv = api.buildCSV();
  api.workouts = [];
  assert.equal(api.importWorkoutsFromCSV(csv).importedSets, 4);
  api.changeSetExercise(D, [0, 1, 3], DL);
  const again = api.importWorkoutsFromCSV(csv);
  assert.equal(again.importedSets, 0);
  assert.deepEqual(exs(), [DL, DL, BP, DL]);

  // --- 46f. Käyttöliittymä ---
  const html = api.buildSetAnalysisHTML(api.workouts[0].sets[0], { dateStr: D, workoutSetIdx: 0, allowSetDelete: true });
  assert.ok(html.includes('Vaihda liike') && html.includes('Vaihda päivän kaikki 3 sarjaa'));
  assert.ok(!html.includes('<option value="Maastaveto">'), 'Nykyistä liikettä ei tarjota');
  const single = api.buildSetAnalysisHTML(api.workouts[0].sets[2], { dateStr: D, workoutSetIdx: 2, allowSetDelete: true });
  assert.ok(!single.includes('data-change-ex-day'));
});

test('47. v3 poikkeavissa treeneissä: pääsarja viitesarjana, totuttelusarja & häiriötoistot maksimissa', async () => {
  const { api } = loadApp();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';
  api.vbtSettings.progressionModel = 'v3';
  const SQ = 'Jalkakyykky', T = 162;
  const v0 = (w) => {
    const t = api.LIFT_ANALYSIS.squat.lv, p = w / T * 100;
    let i = 0;
    while (i < t.length - 2 && p > t[i + 1][0]) i++;
    return t[i][1] + (p - t[i][0]) * (t[i + 1][1] - t[i][1]) / (t[i + 1][0] - t[i][0]);
  };
  const sq = (w, n, cost = 0.03) => ({ exercise: SQ, weightKg: w, targetReps: n,
    reps: Array.from({ length: n }, (_, i) => makeRep(+(v0(w) - cost * i).toFixed(3), 66, { low: 0.4 })) });
  const x4 = (w) => Array.from({ length: 4 }, () => sq(w, 5));
  const hist = ['2026-11-17', '2026-11-24', '2026-12-01'].map((date) => ({ date, sets: [sq(100, 3, 0.005), sq(120, 3, 0.01), ...x4(122.5)] }));
  const D = '2026-12-08';
  const plan = (sets, h = hist) => {
    api.workouts = JSON.parse(JSON.stringify([...h, { date: D, sets }]));
    api.invalidateVbtCaches();
    return api.computeDailyPlan(SQ, D);
  };

  // --- 47a. Suoraan pääsarjaan ilman viitesarjaa: sarja on sekä viite että 1. pääsarja ---
  const warm = [sq(60, 5, 0.005), sq(100, 3, 0.005)];
  const one = plan([...warm, sq(122.5, 5)]);
  assert.equal(one.model, 'v3');
  assert.deepEqual([one.doneSets, one.remainingSets], [1, 3], 'Viitteenä käytetty pääsarja pitää laskea tehdyksi');
  const four = plan([...warm, ...x4(122.5)]);
  assert.deepEqual([four.doneSets, four.remainingSets], [4, 0], 'Neljän pääsarjan jälkeen ei saa pyytää viidettä');
  assert.equal(four.v3.mainLoad, one.v3.mainLoad);
  // Viitesarja (3 toistoa) ja selvästi pääsarjaa kevyempi viitonen eivät ole pääsarjoja
  assert.equal(plan([...warm, sq(120, 3, 0.01)]).doneSets, 0);
  assert.ok(!plan([...warm, sq(110, 5, 0.01)]).doneSets);
  assert.equal(plan([...warm, sq(120, 5, 0.01)]).doneSets, 0);

  // Seuraava treeni: viitteenä ollut 1. pääsarja kuuluu vertailutreeniin
  const NEXT = '2026-12-15';
  const nextWeek = (sets) => {
    api.workouts = JSON.parse(JSON.stringify([...hist, { date: D, sets }, { date: NEXT, sets: [sq(100, 3, 0.005), sq(120, 3, 0.01)] }]));
    api.invalidateVbtCaches();
    return api.computeDailyPlan(SQ, NEXT).v3;
  };
  const uneven = nextWeek([...warm, sq(122.5, 6), sq(122.5, 6), sq(122.5, 5), sq(122.5, 5)]);
  assert.deepEqual([uneven.last.repsTxt, uneven.last.reps], ['6,6,5,5', 22]);
  const dropped = nextWeek([...warm, sq(125, 5, 0.075), sq(117.5, 5), sq(117.5, 5), sq(117.5, 5)]);
  assert.deepEqual([dropped.last.load, dropped.why, dropped.mainLoad], [125, 'hold', 125], 'Raskaan 1. pääsarjan jälkeen toistetaan sama kuorma');
  // Pääsarjaa kevyempi viitonen ei muuta vertailutreeniä
  const light = nextWeek([...warm, sq(120, 5, 0.01), ...x4(127.5)]);
  assert.deepEqual([light.last.load, light.last.sets], [127.5, 4]);

  // --- 47b. 1–2 toiston totuttelusarja pääsarjan painolla ei ole pääsarja, kesken jäänyt pääsarja on ---
  const ref = [sq(100, 3, 0.005), sq(120, 3, 0.01)];
  const w = plan(ref).v3.mainLoad;
  const top = sq(plan(ref).v3.topLoad, 1);
  assert.equal(plan([...ref, top, sq(w, 1)]).doneSets, 0, 'Totuttelusarja ei saa kuluttaa pääsarjaa');
  assert.equal(plan([...ref, top, sq(w, 2)]).doneSets, 0);
  assert.equal(plan([...ref, top, { ...sq(w, 2), targetReps: 5 }]).doneSets, 1, 'Kesken jäänyt pääsarja lasketaan');

  // --- 47c. Häiriötoisto (telineeseen laitto) ei nosta todistettua maksimia ---
  const ghost = JSON.parse(JSON.stringify(hist));
  ghost[2].sets[2].weightKg = 145;
  const clean = JSON.parse(JSON.stringify(ghost));
  ghost[2].sets[2].reps.push(makeRep(0.12, 10, { low: 0.4 }));
  const proven = (h) => { plan(ref, h); return api.v3AnchorBefore(SQ, D); };
  assert.equal(proven(ghost), proven(clean), 'Häiriötoisto nosti todistettua 1RM:ää');
  assert.equal(plan(ref, ghost).v3.maxLoad, plan(ref, clean).v3.maxLoad);
});

function v3Fixture() {
  const { api } = loadApp();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';
  api.vbtSettings.progressionModel = 'v3';
  const SQ = 'Jalkakyykky', T = 162;
  const v0 = (w) => {
    const t = api.LIFT_ANALYSIS.squat.lv, p = w / T * 100;
    let i = 0;
    while (i < t.length - 2 && p > t[i + 1][0]) i++;
    return t[i][1] + (p - t[i][0]) * (t[i + 1][1] - t[i][1]) / (t[i + 1][0] - t[i][0]);
  };
  const sq = (w, n, cost = 0.03, off = 0) => ({ exercise: SQ, weightKg: w, targetReps: n,
    reps: Array.from({ length: n }, (_, i) => makeRep(+(v0(w) + off - cost * i).toFixed(3), 66, { low: 0.4 })) });
  const plan = (history, date) => {
    api.workouts = JSON.parse(JSON.stringify(history));
    api.invalidateVbtCaches();
    return api.computeDailyPlan(SQ, date);
  };
  return { api, sq, plan };
}

test('48. v3 kevennyssarja ei kuulu seuraavan treenin vertailuun', async () => {
  const { sq, plan } = v3Fixture();
  const ref = [sq(100, 3, 0.005), sq(120, 3, 0.01)];
  const x4 = (w, n = 5) => Array.from({ length: 4 }, () => sq(w, n));
  const hist = ['2026-11-17', '2026-11-24', '2026-12-01'].map((date) => ({ date, sets: [...ref, ...x4(122.5)] }));
  const lastOf = (sets) => plan([...hist, { date: '2026-12-08', sets }, { date: '2026-12-15', sets: ref }], '2026-12-15').v3.last;
  const pick = (l) => [l.date, l.load, l.sets, l.repsTxt];

  // Kevennyssarja yli 90 % pääsarjan painosta
  assert.deepEqual(pick(lastOf([...ref, ...x4(122.5), sq(112.5, 8)])), ['2026-12-08', 122.5, 4, '5,5,5,5']);
  // Vain yksi pääsarja ja kevennys: kevennys ei saa muuttua treenin pääsarjaksi
  assert.deepEqual(pick(lastOf([...ref, sq(122.5, 5), sq(112.5, 8)])), ['2026-12-08', 122.5, 1, '5']);
  assert.deepEqual(pick(lastOf([sq(100, 3, 0.005), sq(122.5, 5), sq(112.5, 8)])), ['2026-12-08', 122.5, 1, '5']);
  // −5 % pudotukset ja samalla painolla tehdyt lisätoistot kuuluvat yhä vertailuun
  assert.equal(lastOf([...ref, sq(125, 5, 0.075), sq(117.5, 5), sq(117.5, 5), sq(117.5, 5)]).sets, 4);
  assert.equal(lastOf([...ref, sq(122.5, 5), sq(122.5, 5), sq(122.5, 5), sq(122.5, 8)]).repsTxt, '5,5,5,8');
  // Pitkien sarjojen treeni yhden raskaamman sarjan jälkeen ei ole kevennys
  assert.deepEqual(pick(lastOf([...ref, sq(125, 5), ...x4(115, 8)])).slice(1, 3), [115, 4]);
});

test('49. v3 menneen päivän luokitus ei muutu myöhempien treenien myötä', async () => {
  const { sq, plan } = v3Fixture();
  let bad = 0;
  for (let seed = 1; seed <= 4; seed++) {
    let r = seed * 2654435761 % 2147483647;
    const rnd = () => (r = r * 48271 % 2147483647) / 2147483647;
    const history = [], states = {};
    for (let i = 0; i < 40; i++) {
      const date = new Date(Date.UTC(2026, 8, 1 + i * 4)).toISOString().slice(0, 10);
      const off = (rnd() - 0.5) * 0.09;
      const w = 115 + 2.5 * Math.floor(rnd() * 7);
      const cost = 0.015 + rnd() * 0.035;
      const sets = [sq(100, 3, 0.005, off), sq(120, 3, 0.01, off), ...Array.from({ length: 4 }, () => sq(w, 5, cost, off))];
      const p = plan([...history, { date, sets }], date);
      const last = p.v3.last;
      if (last) {
        const prior = history.map((h) => h.date);
        const expected = [...prior].reverse().find((d) => states[d] !== 'bad') || prior[prior.length - 1];
        assert.equal(last.date, expected, `siemen ${seed}, ${date}: vertailutreeniksi ${last.date}, piti olla ${expected}`);
      }
      states[date] = p.dayState;
      if (p.dayState === 'bad') bad++;
      history.push({ date, sets });
    }
  }
  assert.ok(bad > 5, `testidatassa liian vähän huonoja päiviä (${bad})`);
});

test('50. Äänitila: taustamusiikki jatkuu v3-sarjassa, asetus on laitekohtainen & äänimerkki ei katoa keskeytyneeseen AudioContextiin', async () => {
  const flush = async () => { for (let k = 0; k < 10; k++) await Promise.resolve(); };
  const SQ = 'Jalkakyykky', KEY = 'gpath_vbt_settings_v1';

  // --- 50a. Vanha tallennettu 'loud' vaihtuu kerran, muut asetukset säilyvät; oma valinta sen jälkeen pysyy ---
  const first = loadApp({ initialStorage: { [KEY]: JSON.stringify({ goal: 'baseStrength', progressionModel: 'v3', audioMode: 'loud' }) } });
  assert.equal(first.api.getAudioMode(), 'ambient');
  assert.equal(first.api.vbtSettings.progressionModel, 'v3');
  assert.equal(JSON.parse(first.storage.get(KEY)).audioMode, 'ambient', 'Vaihto pitää tallentaa');
  assert.equal(first.api.settingsUpdatedAt, 0, 'Vaihto ei saa näyttää käyttäjän tekemältä asetusmuutokselta');
  const chosen = JSON.stringify({ ...JSON.parse(first.storage.get(KEY)), audioMode: 'loud' });
  const second = loadApp({ initialStorage: { ...Object.fromEntries(first.storage), [KEY]: chosen } });
  assert.equal(second.api.getAudioMode(), 'loud', 'Käyttäjän oma valinta ei saa kumoutua');

  // --- 50b. Toisen laitteen asetukset (esim. v3 päälle PC:llä) eivät saa muuttaa puhelimen äänitilaa ---
  const { api, audioSessionLog, sandbox, timers } = loadApp();
  api.applyRemoteSettingsObj({ vbtSettings: { goal: 'baseStrength', progressionModel: 'v3', audioMode: 'loud' } });
  assert.equal(api.vbtSettings.progressionModel, 'v3');
  assert.equal(api.getAudioMode(), 'ambient');

  // --- 50c. v3-sarja: jokainen toisto antaa merkin eikä äänisessio käy musiikin keskeyttävässä tilassa ---
  sandbox.document.getElementById('workoutDate').value = '2026-12-25';
  sandbox.document.getElementById('targetRepsInput').value = '5';
  api.vbtSettings.mode = 'guided';
  api.dataChar = { writeValue: async () => {} };
  api.activeSetMeta = { exercise: SQ, weightKg: 125, targetReps: 5 };
  api.setActive = true;
  audioSessionLog.length = 0;
  api.startAudioKeepWarm();
  assert.ok(api.isV3Active(SQ));
  for (let i = 0; i < 4; i++) {
    api.currentReps.push(makeRep(0.58 - 0.02 * i, 66));
    const before = api.audioDiag.played;
    api.handlePostLiveRep(0.58 - 0.02 * i);
    await flush();
    assert.equal(api.audioDiag.played, before + 1, `Toisto ${i + 1} ilman äänimerkkiä`);
  }
  assert.ok(audioSessionLog.length > 0 && audioSessionLog.every((t) => t === 'ambient'), `Äänisessio: ${[...new Set(audioSessionLog)]}`);

  // --- 50d. iOS keskeytti AudioContextin eikä resume() valmistu: merkki soitetaan WAV-varatiellä, ei myöhässä uudelleen ---
  let release = null, oscStarts = 0;
  api.audioCtx.state = 'interrupted';
  api.audioCtx.resume = () => new Promise((r) => { release = r; });
  const origOsc = api.audioCtx.createOscillator;
  api.audioCtx.createOscillator = () => { oscStarts++; return origOsc(); };
  const wav = api.audioDiag.wavPlayed, t0 = timers.length;
  api.soundRep();
  await flush();
  timers.slice(t0).filter((t) => !t.cleared && t.ms <= 500).forEach((t) => t.fn());
  await flush();
  assert.equal(api.audioDiag.wavPlayed, wav + 1, 'Merkki katosi, kun resume() jäi odottamaan');
  assert.ok(api.audioDiag.lastErr.includes('resume'), 'Diagnostiikan pitää kertoa syy');
  api.audioCtx.state = 'running';
  release();
  await flush();
  assert.equal(oscStarts, 0, 'Vanha merkki ei saa soida myöhässä');
});

// Maastavetotreenit 3.12., 14.12. ja 25.12.2026. t = toiston päättymisaika sarjan alusta (25.12. anturilokista)
function buildDecemberDeadlifts() {
  const DL = 'Maastaveto';
  const set = (weightKg, targetReps, reps) => ({ exercise: DL, weightKg, targetReps, reps: reps.map(([v, rom, pause = null, t = 0]) => makeRep(v, rom, { pv: v, pa: 0.1, low: 0.35, pause, t: t ? 1e12 + t : 0 })) });
  const partial = { meanVelocity: 0, propulsiveVelocity: 0, propulsiveAcceleration: 0, rangeOfMotionCm: 0, loweringVelocity: 0.378, power: 0, pauseMs: null, t: 0, partial: true };
  const d1203 = { date: '2026-12-03', sets: [
    set(100, 3, [[0.447, 92.7]]),
    set(120, 3, [[0.529, 43.7], [0.492, 38.1, 0], [0.274, 55.1, 100]]),
    set(130, 3, [[0.456, 42.2], [0.275, 52.3, 0], [0.504, 51.6, 1100]]),
    set(140, 3, [[0.310, 29.0], [0.438, 47.6, 900], [0.282, 27.5, 50]]),
    set(150, 3, [[0.272, 38.1], [0.271, 38.6, 925]])
  ] };
  const d1214 = { date: '2026-12-14', sets: [
    set(120, 3, [[0.225, 46.4], [0.433, 42.7], [0.468, 38.6]]),
    set(130, 3, [[0.479, 46.1], [0.373, 37.7], [0.336, 31.5]]),
    set(150, 3, [[0.271, 30.9], [0.274, 37.3], [0.256, 39.4]]),
    set(150, 2, [[0.301, 38.1], [0.285, 70.9]])
  ] };
  const s120 = set(120, 3, [[0.338, 68.8], [0.434, 40.7, 0]]);
  s120.reps.unshift(partial);
  const d1225 = { date: '2026-12-25', sets: [
    set(100, 3, [[0.645, 46.7], [0.579, 45.6, 1163], [0.432, 80.0, 0]]),
    s120,
    set(130, 3, [[0.469, 46.3], [0.292, 58.4, 0]]),
    set(130, 3, [[0.425, 41.4, null, 1000], [0.401, 35.1, 38, 5225], [0.402, 41.2, 1313, 9412]]),
    set(150, 3, [[0.286, 39.3, null, 1400], [0.275, 37.1, 50, 5650], [0.170, 43.3, 100, 9950]]),
    set(150, 2, [[0.278, 38.6, null, 1412], [0.222, 55.9, 0, 5712]]),
    set(125, 4, [[0.478, 41.3, null, 887], [0.288, 56.9, 0, 4412], [0.357, 33.0, 0, 8562], [0.250, 22.8, 0, 12675]]),
    set(125, 4, [[0.443, 44.3, null, 1025], [0.352, 71.3, 0, 4937], [0.398, 44.3, 1100, 8987], [0.256, 62.1, 0, 13125]])
  ] };
  return { d1203, d1214, d1225 };
}

test('51. Maastaveto: lattiatauko nostoaikaan laskettuna ei vääristä VL:ää ja RIR:iä eikä katkaise sarjaa', async () => {
  const DL = 'Maastaveto', D = '2026-12-25';
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  const { d1203, d1214, d1225 } = buildDecemberDeadlifts();
  const { api, els } = loadApp();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';
  api.vbtSettings.progressionModel = 'v3';
  api.workouts = [dl1029, dl1124, d1203, d1214, d1225];
  const an = (i, reps = d1225.sets[i].reps, opts = {}) => api.analyzeSet(reps, DL, d1225.sets[i].weightKg, { dateStr: D, ...opts });
  const excluded = (a) => a.perRep.filter((p) => p.suspect).map((p) => p.idx + 1);

  // --- 51a. 25.12. treeni: tauon sisältävät ja vajaan liikeradan toistot pois nopeusarvioista, toistomäärä säilyy ---
  assert.deepEqual([2, 3, 4, 5, 6, 7].map((i) => excluded(an(i))), [[2], [], [3], [2], [2, 4], [2, 4]]);
  assert.deepEqual([2, 3, 4, 5, 6, 7].map((i) => an(i).completedCount), [2, 3, 3, 2, 4, 4]);
  assert.ok(an(4).vlFinal < 10 && an(4).rirEnd >= 1 && an(4).rirEnd <= 2, `150 × 3: nostajan oma arvio RIR 1–2, sai ${an(4).rirEnd}`);
  assert.ok(an(6).rirEnd >= 3 && an(7).rirEnd >= 3, '125 × 4 ei ollut lähellä uupumusta');

  // --- 51b. Aidosti hidas toisto (sykli pitenee) pysyy arvioissa; samoin mitattu tauko ja touch-and-go ---
  const grind = JSON.parse(JSON.stringify(d1225.sets[4].reps));
  grind[2].t += 1300;
  assert.deepEqual(excluded(an(4, grind)), []);
  assert.equal(an(4, grind).rirEnd, 0);
  const measured = JSON.parse(JSON.stringify(d1225.sets[4].reps));
  measured[2].pauseMs = 900;
  assert.deepEqual(excluded(an(4, measured)), []);
  assert.deepEqual(excluded(an(4, undefined, { touchAndGo: true })), []);
  // Kyykyssä vastaava hidastuminen on aina aito
  const sq = [[0.50, 66, 50, 1000], [0.28, 66, 50, 4000]].map(([v, rom, pause, t]) => makeRep(v, rom, { pause, t: 1e12 + t }));
  assert.deepEqual(excluded(api.analyzeSet(sq, 'Jalkakyykky', 130, { dateStr: D })), []);

  // --- 51b2. Lasku + tauko verrataan sarjan omiin toistoihin. [noston kesto, lasku + tauko] ms; 3. toisto on aidosti hidas ---
  const timed = (rows) => { let t = 1e12; return rows.map(([lift, rest, rom], i) => { t += lift + rest; return makeRep(+(rom * 10 / lift).toFixed(3), rom, { pause: i ? 50 : null, t }); }); };
  const shortPause = timed([[1374, 0, 39.3], [1349, 1750, 37.1], [2547, 1750, 43.3]]);
  assert.deepEqual(excluded(an(4, shortPause)), [], 'Lyhyt lasku ja tauko koko sarjassa: hidas toisto on aito');
  assert.equal(an(4, shortPause).rirEnd, 0);
  const slowAndMoved = timed([[1374, 0, 39.3], [1349, 2900, 37.1], [3700, 1750, 43.3]]);
  assert.deepEqual(excluded(an(4, slowAndMoved)), [], 'Nosto oli hidas myös ilman siihen siirtynyttä taukoa');
  assert.equal(an(4, slowAndMoved).rirEnd, 0);

  // --- 51c. Automaattinen lopetus ei laukea mittausvirheestä, mutta laukeaa aidosta hidastumisesta ---
  els.get('workoutDate').value = D;
  api.vbtSettings.autoStopOnCutoff = true;
  api.vbtSettings.cutoffSound = false;
  const live = (weightKg, reps) => {
    api.dataChar = { writeValue: async () => {} };
    api.activeSetMeta = { exercise: DL, weightKg, targetReps: 5 };
    api.vbtResetAlerts();
    api.currentReps = [];
    return reps.map((r) => { api.currentReps.push(r); return api.vbtOnNewRep(); });
  };
  assert.deepEqual(live(130, d1225.sets[2].reps), [false, false], '130 kg:n sarja katkesi 2. toistoon');
  assert.ok(live(125, d1225.sets[6].reps).every((x) => !x) && live(125, d1225.sets[7].reps).every((x) => !x));
  assert.equal(live(150, grind)[2], true);

  // Sama Pinin tietueista (125 × 4, toistot 1–2, ajat lokista): toisto kirjautuu, sarja jatkuu ja huippunopeus tallentuu
  const pin = loadApp();
  const A = pin.api;
  pin.setNow(1766692800000);
  Object.assign(A.vbtSettings, { goal: 'baseStrength', mode: 'guided', progressionModel: 'v3', autoStopOnCutoff: true, cutoffSound: false });
  pin.els.get('exerciseSelect').value = DL;
  pin.els.get('weightInput').value = '125';
  pin.els.get('targetRepsInput').value = '4';
  pin.els.get('workoutDate').value = D;
  A.setActive = true;
  A.setStartedAt = 1766692800000 - 60000;
  A.activeSetMeta = { exercise: DL, weightKg: 125, targetReps: 4, touchAndGo: false };
  A.currentReps = [];
  let seq = 0, clock = 0;
  const rec = (kind, phase, windowId, startMs, endMs, meanVel = 0, romCm = 0, peakVel = null) => {
    pin.advanceMs(Math.max(0, endMs - clock));
    clock = Math.max(clock, endMs);
    A.handleV2ResultRecord({ sessionId: 1, recSeq: ++seq, windowId, kind, phase, validBit: kind === 2, meanVel, peakVel, romCm, propVel: meanVel, propAcc: 0.1,
      startUs: startMs * 1000, endUs: endMs * 1000, flags: 3, reasonCode: 2, subKind: phase, problemBits: 0, hasTerminalLoss: false });
  };
  rec(1, 1, 28, 1000, 1000);
  rec(2, 1, 28, 1000, 1864, 0.478, 41.3, 0.70);
  rec(2, 2, 29, 1864, 3415, 0.410, 63.6);
  rec(1, 1, 30, 3415, 3415);
  rec(2, 1, 30, 3415, 5391, 0.288, 56.9, 0.655);
  assert.deepEqual([A.currentReps.length, A.setActive], [2, true], 'Mittausvirhe ei saa katkaista sarjaa');
  assert.equal(A.currentReps[1].peakVelocity, 0.655);
  assert.equal(A.analyzeSet(A.currentReps, DL, 125, { dateStr: D }).perRep[1].flags[0], 'pause');

  // --- 51d. Käyttöliittymä ja CSV kertovat syyn; huippunopeus ja toistoväli säilyvät viennissä ja tuonnissa ---
  assert.ok(api.buildVerdict(an(4), DL).includes('tauko'), 'Syy pitää kertoa');
  d1225.sets[4].reps[2].peakVelocity = 0.512;
  api.workouts = [d1225];
  const csv = api.buildCSV();
  const [head, ...rows] = (Array.isArray(csv) ? csv : String(csv).split('\n')).map((l) => l.split(','));
  const row = rows.find((r) => r[3] === '5' && r[6] === '3');
  const cell = (name) => row[head.indexOf(name)];
  assert.deepEqual([cell('rep_flags'), cell('peak_velocity_m_s'), cell('rep_interval_ms')], ['pause', '0.512', '4300']);
  const back = loadApp().api;
  back.importWorkoutsFromCSV([head, ...rows].map((r) => r.join(',')).join('\n'));
  const rep = back.workouts[0].sets[4].reps[2];
  assert.deepEqual([rep.peakVelocity, rep.intervalMs], [0.512, 4300]);
});

test('52. v3: selvästi työpainoa raskaampi sarja on raskas osuus, painike ja numeroitu lista näyttävät saman', async () => {
  const DL = 'Maastaveto', D = '2026-12-25';
  const { dl1029, dl1124 } = buildDeadliftFixtures();
  const { d1203, d1214, d1225 } = buildDecemberDeadlifts();
  const { api } = loadApp();
  api.vbtSettings.goal = 'baseStrength';
  api.vbtSettings.mode = 'guided';
  api.vbtSettings.progressionModel = 'v3';
  const plan = (sets) => {
    api.workouts = JSON.parse(JSON.stringify([dl1029, dl1124, d1203, d1214, { date: D, sets }]));
    api.invalidateVbtCaches();
    return api.computeDailyPlan(DL, D);
  };
  const S = d1225.sets;
  const next = (p) => (p.v3.nextStep ? [p.v3.nextStep.role, p.v3.nextStep.load, p.v3.nextStep.reps] : null);

  // --- 52a. 25.12. treeni sarja kerrallaan: 150 × 3 ei kuluta työsarjoja eikä nosta niiden painoa ---
  const ref = plan(S.slice(0, 3));
  const main = ref.v3.mainLoad;
  assert.equal(next(ref)[0], 'top');
  const ref2 = plan(S.slice(0, 4));
  assert.deepEqual([ref2.doneSets, next(ref2)[0]], [0, 'top'], 'Toinen viitesarja ei ole työsarja');
  const heavy = plan(S.slice(0, 5));
  assert.deepEqual([heavy.v3.topDone, heavy.doneSets, heavy.adjust], [1, 0, null]);
  assert.deepEqual(next(heavy), ['main', main, 4], '150 × 3:n jälkeen työsarjat suunnitellulla painolla');
  assert.deepEqual(next(plan(S.slice(0, 6))), ['main', main, 4]);
  const two = plan(S);
  assert.equal(two.doneSets, 2);
  assert.equal(next(two)[0], 'main');

  // --- 52b. Seuraava työsarja ei ole koskaan suunniteltua raskaampi ---
  const mk = (w, vs) => ({ exercise: DL, weightKg: w, targetReps: vs.length, reps: vs.map((v) => makeRep(v, 41, { pause: 1100, low: 0.35 })) });
  const over = plan([...S.slice(0, 3), mk(main + 5, [0.44, 0.42, 0.40, 0.38])]);
  assert.equal(over.doneSets, 1);
  assert.equal(next(over)[1], main);
  // Raskaaksi mennyt työsarja keventää yhä loput
  const tired = plan([...S.slice(0, 3), mk(main, [0.40, 0.33, 0.25, 0.17])]);
  assert.ok(tired.adjust && next(tired)[1] < main);

  // --- 52b2. Raskas osuus ei kuluta työsarjaa, vaikka tavoitetoistot jäivät työsarjan arvoon ---
  const heavyWrongTarget = plan([...S.slice(0, 3), { ...mk(150, [0.29]), targetReps: 4 }]);
  assert.deepEqual([heavyWrongTarget.v3.topDone, heavyWrongTarget.doneSets], [1, 0]);
  // Kesken jäänyt työsarja on edelleen työsarja
  const unfinished = plan([...S.slice(0, 3), { ...mk(main, [0.44, 0.42, 0.40]), targetReps: 4 }]);
  assert.deepEqual([unfinished.v3.topDone, unfinished.doneSets], [0, 1]);

  // --- 52b3. Seuraava treeni vertaa työsarjaan, vaikka raskaita toistoja kertyi enemmän ---
  const N = '2027-01-01';
  const nextLast = (sets) => {
    api.workouts = JSON.parse(JSON.stringify([dl1029, dl1124, d1203, d1214, { date: D, sets }, { date: N, sets: [mk(130, [0.46, 0.44, 0.42])] }]));
    api.invalidateVbtCaches();
    const { load, repsTxt } = api.computeDailyPlan(DL, N).v3.last;
    return [load, repsTxt];
  };
  const heavy3 = () => mk(150, [0.29, 0.28, 0.27]);
  assert.deepEqual(nextLast([mk(130, [0.46, 0.44, 0.42]), heavy3(), heavy3(), mk(125, [0.47, 0.45, 0.43, 0.41])]), [125, '4']);
  const heavyT4 = () => ({ ...heavy3(), targetReps: 4 });
  assert.deepEqual(nextLast([mk(130, [0.46, 0.44, 0.42]), heavyT4(), heavyT4(), mk(125, [0.47, 0.45, 0.43, 0.41])]), [125, '4'], 'Sama, vaikka tavoite jäi arvoon 4');
  assert.deepEqual(nextLast([mk(130, [0.46, 0.44, 0.42]), heavy3(), heavy3()]), [150, '3,3'], 'Ilman työsarjoja vertailu säilyy ennallaan');

  // --- 52c. Numeroitu lista: järjestys, tehdyt, korostettu vaihe ja sama kuorma kuin painikkeessa ---
  const card = (p) => {
    const html = api.buildDailyPlanHTML(p, { withButtons: true, dateStr: D });
    assert.ok(!/undefined|NaN|null/.test(html));
    const steps = [...html.matchAll(/<li class="v3-step([^"]*)"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => [m[1].trim(), m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]);
    return { html, steps, btn: html.match(/<button[^>]*class="primary"[^>]*>([^<]*)</)[1] };
  };
  const kg = (n) => String(n).replace('.', ',');
  const c = card(heavy);
  assert.ok(c.html.indexOf('Seuraavaksi') < c.html.indexOf('data-plan-apply'));
  assert.equal(c.btn, `Työsarja 1/3: ${kg(main)} kg × 4`);
  assert.deepEqual(c.steps.map((s) => s[0]), ['done', 'done', 'next', '']);
  assert.deepEqual(c.steps.map((s) => s[1]), [
    '✓ 1 Viitesarja 130 kg × 2',
    '✓ 2 Raskas 150 kg × 3',
    `▶ 3 Työsarjat 0/3 3 × 4 @ ${kg(main)} kg`,
    `4 Kevennys 1 × 6 @ ${kg(heavy.v3.backLoad)} kg`
  ]);
  const ct = card(tired);
  const tl = kg(next(tired)[1]);
  assert.ok(ct.btn.includes(`2/3: ${tl} kg`) && ct.steps[2][1].includes(`1/3 jäljellä 2 × 4 @ ${tl} kg`), `${ct.btn} | ${ct.steps[2][1]}`);
  // Väliin jätetty raskas osuus ei jää näyttämään tekemättömältä eikä tehdyltä
  assert.deepEqual([ct.steps[1][0], ct.steps[1][1].includes('ohitettu')], ['', true]);
});

let failed = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} tests passed.`);
process.exit(failed ? 1 : 0);
