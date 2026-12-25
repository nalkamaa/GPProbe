#!/usr/bin/env node
// Standalone, zero-dependency headless Chrome + CDP E2E browser test for Gpath Pin VBT client.
// Run: node tools/e2e_browser.mjs
// Optional env:
//   E2E_SCREENSHOT_DIR=<dir>  Directory to store PNG screenshots (outside repo)
//   CHROME_PATH=<path>        Explicit path to Chrome/Edge binary

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR
  ? path.resolve(process.env.E2E_SCREENSHOT_DIR)
  : path.join(os.tmpdir(), `gpath-e2e-screenshots-${Date.now()}`);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : null,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`No Chrome/Edge binary found. Checked:\n${candidates.join('\n')}`);
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
        let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
        const abs = path.resolve(rootDir, rel);
        if (!abs.startsWith(rootDir)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(abs).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        });
        fs.createReadStream(abs).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchChrome(chromePath, userDataDir) {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--window-size=430,932',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--autoplay-policy=no-user-gesture-required',
    'about:blank'
  ];
  const proc = spawn(chromePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const wsBrowserUrl = await new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools URL. stderr:\n${stderrBuf}`));
    }, 15000);
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s\r\n]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely (${code}). stderr:\n${stderrBuf}`));
    });
  });

  const u = new URL(wsBrowserUrl);
  const targetsRes = await fetch(`http://${u.host}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  if (!pageTarget || !pageTarget.webSocketDebuggerUrl) {
    throw new Error(`No page target found in /json/list: ${JSON.stringify(targets)}`);
  }
  return { proc, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error(`CDP WebSocket error: ${e.message || e}`)), { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`CDP ${p.method}: ${msg.error.message} (${msg.error.code})`));
          else p.resolve(msg.result);
        }
      } else if (msg.method) {
        const arr = this.listeners.get(msg.method) || [];
        for (const fn of arr) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = true) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime exception';
      throw new Error(`Page eval failed: ${desc}`);
    }
    return res.result ? res.result.value : undefined;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeoutMs = 8000, intervalMs = 25, desc = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${desc}${lastErr ? `: ${lastErr.message}` : ''}`);
}

function buildInjectedMockScript() {
  return `(() => {
    const SERVICE_UUID = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
    const CHAR_UUID = 'beb5483e-36e1-4688-b7f5-ea07361b2688';

    const confirms = [];
    const alerts = [];
    const pageErrors = [];
    const consoleErrors = [];
    const writtenBytes = [];
    const charListeners = new Map();
    const devListeners = new Map();

    window.confirm = (msg) => { confirms.push(String(msg)); return true; };
    window.alert = (msg) => { alerts.push(String(msg)); };
    window.addEventListener('error', (e) => { pageErrors.push(e.message || String(e.error || e)); });
    window.addEventListener('unhandledrejection', (e) => { pageErrors.push(String(e.reason)); });

    let autoReply83 = true;
    let reply83DelayMs = 40;
    let paired = false;

    function fireDevice(type, evt = {}) {
      const list = (devListeners.get(type) || []).slice();
      for (const fn of list) fn({ target: mockDevice, ...evt });
    }

    function emitBytes(bytes) {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      const list = (charListeners.get('characteristicvaluechanged') || []).slice();
      for (const fn of list) {
        fn({ target: { value: dv } });
      }
    }

    function emitFloatPacket(type, floatVal) {
      const buf = new ArrayBuffer(5);
      const dv = new DataView(buf);
      dv.setUint8(0, type);
      dv.setFloat32(1, floatVal, true);
      emitBytes(new Uint8Array(buf));
    }

    const mockChar = {
      uuid: CHAR_UUID,
      async startNotifications() {},
      addEventListener(type, fn) {
        if (!charListeners.has(type)) charListeners.set(type, []);
        if (!charListeners.get(type).includes(fn)) charListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = charListeners.get(type);
        if (arr) charListeners.set(type, arr.filter((f) => f !== fn));
      },
      async writeValue(arr) {
        const u8 = arr instanceof Uint8Array ? arr : new Uint8Array(arr.buffer || arr);
        const b = u8[0];
        writtenBytes.push(b);
        if (b === 0x06) {
          setTimeout(() => emitBytes([0x86]), 5);
        } else if (b === 0x01) {
          setTimeout(() => emitFloatPacket(0x81, 84.5), 5);
        } else if (b === 0x03 && autoReply83) {
          setTimeout(() => emitBytes([0x83]), reply83DelayMs);
        } else if (b === 0x04) {
          setTimeout(() => emitBytes([0x84]), 5);
        } else if (b === 0x05) {
          setTimeout(() => emitBytes([0x85]), 5);
        }
      },
      async writeValueWithResponse(arr) {
        return this.writeValue(arr);
      }
    };

    const mockService = {
      uuid: SERVICE_UUID,
      async getCharacteristic(uuid) {
        if (String(uuid).toLowerCase() !== CHAR_UUID) throw new Error('Unknown characteristic: ' + uuid);
        return mockChar;
      }
    };

    const mockServer = {
      connected: false,
      async connect() {
        this.connected = true;
        return this;
      },
      disconnect() {
        if (this.connected) {
          this.connected = false;
          fireDevice('gattserverdisconnected');
        }
      },
      async getPrimaryService(uuid) {
        if (String(uuid).toLowerCase() !== SERVICE_UUID) throw new Error('Unknown service: ' + uuid);
        return mockService;
      }
    };

    const mockDevice = {
      id: 'gpath-mock-1',
      name: 'GPATH_Sensor',
      gatt: mockServer,
      addEventListener(type, fn) {
        if (!devListeners.has(type)) devListeners.set(type, []);
        if (!devListeners.get(type).includes(fn)) devListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = devListeners.get(type);
        if (arr) devListeners.set(type, arr.filter((f) => f !== fn));
      }
    };

    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: {
        async requestDevice() {
          paired = true;
          return mockDevice;
        },
        async getDevices() {
          return paired ? [mockDevice] : [];
        }
      }
    });

    function buildTracePackets(segments, opts = {}) {
      const quietStart = opts.quietStart ?? 30;
      const quietEnd = opts.quietEnd ?? 30;
      const defaultBetween = opts.samplesBetween ?? 50;
      const samples = [];
      const pushQuiet = (n) => {
        for (let i = 0; i < n; i++) samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, 0]);
      };
      const pushConc = (n, peakMmS) => {
        const durSec = n * 0.0125;
        for (let i = 0; i < n; i++) {
          const ph = ((i + 0.5) / n) * Math.PI;
          const v = Math.round(Math.sin(ph) * peakMmS);
          const a = Math.round(Math.cos(ph) * peakMmS * Math.PI / durSec);
          samples.push([12500, 0, 0, 0, 0, 0, 2048, a, v]);
        }
      };
      const pushEcc = (n, peakMmS) => {
        for (let i = 0; i < n; i++) {
          const ph = ((i + 0.5) / n) * Math.PI;
          const v = -Math.round(Math.sin(ph) * peakMmS);
          samples.push([12500, 0, 0, 0, 0, 0, 2048, 0, v]);
        }
      };

      pushQuiet(quietStart);
      segments.forEach((seg, idx) => {
        if (idx > 0) pushQuiet(seg.quietBefore ?? defaultBetween);
        const concN = seg.concSamples ?? 64;
        // ROM_cm = 0.79577 * concN * (peakMmS / 1000) -> peakMmS = romCm / (0.00079577 * concN)
        // MV_m_s  = 0.63662 * (peakMmS / 1000)
        let peakMmS = seg.peakMmS;
        if (!peakMmS && seg.mv) {
          peakMmS = Math.round((seg.mv / 0.63661977) * 1000);
        }
        pushConc(concN, peakMmS || 785);
        if ((seg.eccSamples ?? 40) > 0) {
          pushEcc(seg.eccSamples ?? 40, seg.eccPeakMmS ?? 450);
        }
      });
      pushQuiet(quietEnd);
      if (samples.length < 180) pushQuiet(180 - samples.length);

      const pkts = [];
      const b1 = new ArrayBuffer(15);
      const b1dv = new DataView(b1);
      b1dv.setUint8(0, 0xb1);
      b1dv.setUint32(1, 0, true);
      b1dv.setUint32(5, Math.round((samples.length / 80) * 1000), true);
      b1dv.setUint16(9, opts.headerReps ?? segments.length, true);
      b1dv.setUint32(11, samples.length, true);
      pkts.push(new Uint8Array(b1));

      const perPkt = 23;
      const totalPkts = Math.ceil(samples.length / perPkt);
      for (let p = 0; p < totalPktCount(samples.length, perPkt); p++) {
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
        pkts.push(new Uint8Array(buf));
      }
      const b3 = new Uint8Array([0xb3]);
      pkts.push(b3);
      return pkts;
    }
    function totalPktCount(len, perPkt) { return Math.ceil(len / perPkt); }

    window.__mockPin = {
      setAutoReply83(v, delayMs = 40) { autoReply83 = !!v; reply83DelayMs = delayMs; },
      emit81(pct = 84.5) { emitFloatPacket(0x81, pct); },
      emit83() { emitBytes([0x83]); },
      emitPhase(phase) { emitBytes([0x01, phase]); },
      emitMetric(type, val) { emitFloatPacket(type, val); },
      async emitRep({ mv, mpv, propAcc = 1.4, romCm = 41.0, ecc = 0.40, drop02 = false, drop06 = false, stepDelayMs = 20 }) {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        emitBytes([0x01, 0x01]);
        await sleep(stepDelayMs);
        if (mpv !== null && mpv !== undefined) emitFloatPacket(0x03, mpv * 1000);
        if (romCm !== null && romCm !== undefined) emitFloatPacket(0x05, romCm * 10);
        if (propAcc !== null && propAcc !== undefined) emitFloatPacket(0x04, propAcc * 1000);
        if (!drop02 && mv !== null && mv !== undefined) emitFloatPacket(0x02, mv * 1000);
        await sleep(stepDelayMs);
        if (!drop06 && ecc !== null && ecc !== undefined) {
          emitFloatPacket(0x06, ecc * 1000);
          await sleep(10);
        }
        emitBytes([0x01, 0x03]);
        await sleep(15);
      },
      emitTrace(segments, opts = {}) {
        const pkts = buildTracePackets(segments, opts);
        for (const p of pkts) emitBytes(p);
      },
      getWrittenBytes() { return writtenBytes.slice(); },
      clearWrittenBytes() { writtenBytes.length = 0; },
      getDevice() { return mockDevice; },
      getLogs() { return { confirms: confirms.slice(), alerts: alerts.slice(), pageErrors: pageErrors.slice(), consoleErrors: consoleErrors.slice() }; },
      clearLogs() { confirms.length = 0; alerts.length = 0; }
    };
  })();`;
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tmpProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpath-e2e-'));
  const chromePath = findChromeBinary();
  const { server, baseUrl } = await startStaticServer(REPO_ROOT);

  let chromeProc = null;
  let cdp = null;
  const runtimeErrors = [];
  const consoleErrors = [];
  const screenshots = [];

  try {
    const launched = await launchChrome(chromePath, tmpProfileDir);
    chromeProc = launched.proc;
    cdp = new CDPClient(launched.pageWsUrl);

    cdp.on('Runtime.exceptionThrown', (params) => {
      const desc = params?.exceptionDetails?.exception?.description || params?.exceptionDetails?.text || JSON.stringify(params);
      runtimeErrors.push(desc);
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const txt = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(txt);
      }
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 932,
      deviceScaleFactor: 2,
      mobile: true
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: buildInjectedMockScript()
    });

    const loaded = new Promise((resolve) => {
      cdp.on('Page.loadEventFired', resolve);
    });
    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html` });
    await loaded;
    await cdp.eval(`(() => { localStorage.clear(); location.reload(); })()`, false);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mainSetActionBtn') && window.__mockPin)`), { desc: 'clean app load' });

    const captureScreenshot = async (filename, description) => {
      await sleep(120);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(SCREENSHOT_DIR, filename);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      screenshots.push({ path: outPath, description });
      console.log(`SCREENSHOT ${outPath} | ${description}`);
    };

    const clickEl = async (selector) => {
      const ok = await cdp.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        el.click();
        return true;
      })()`);
      assert.equal(ok, true, `Element not found for click: ${selector}`);
    };

    const setInputValue = async (selector, val) => {
      const ok = await cdp.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.value = ${JSON.stringify(String(val))};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      assert.equal(ok, true, `Input not found: ${selector}`);
    };

    const getState = () => cdp.eval(`(() => {
      const mainBtn = document.getElementById('mainSetActionBtn');
      const tabLift = document.getElementById('tabLift');
      const statusText = document.getElementById('statusText');
      const toast = document.getElementById('pinNoticeToast');
      const toastText = document.getElementById('pinNoticeToastText');
      const liveWarn = document.getElementById('liveTraceWarn');
      return {
        tabState: tabLift ? tabLift.getAttribute('data-state') : null,
        mainBtnText: mainBtn ? mainBtn.textContent.trim() : '',
        mainBtnBg: mainBtn ? getComputedStyle(mainBtn).backgroundColor : '',
        statusText: statusText ? statusText.textContent.trim() : '',
        toastVisible: toast ? !toast.classList.contains('hidden') : false,
        toastText: toastText ? toastText.textContent.trim() : '',
        liveTraceWarnHidden: liveWarn ? liveWarn.classList.contains('hidden') : true,
        liveTraceWarnText: liveWarn ? liveWarn.textContent.trim() : '',
        written: window.__mockPin.getWrittenBytes()
      };
    })()`);

    // Helper: compute concSamples & peakMmS for a desired (romCm, mv)
    // analyzeTrace trims each half-sine segment at th = 0.1 * vPeak (~arcsin(0.1) .. pi - arcsin(0.1)),
    // where trimmed mean velocity is ~0.6766 * vPeak and trimmed displacement is ~0.990 * integral.
    const traceSeg = (mv, romCm = 40.5) => {
      const concSamples = Math.max(16, Math.round((romCm / 100) / (mv * 0.0125) * 1.07));
      const peakMmS = Math.round((mv / 0.6766) * 1000);
      return { concSamples, peakMmS, eccSamples: 36, eccPeakMmS: 420 };
    };

    const waitForSetActive = (desc) => waitFor(async () => {
      const st = await getState();
      return st.tabState === 'active' && st.mainBtnText === '⏹ LOPETA SARJA';
    }, { desc });

    // 1. Connect GPATH_Sensor & verify green start button
    await setInputValue('#exerciseSelect', 'Maastaveto');
    await setInputValue('#weightInput', '100');
    await setInputValue('#targetRepsInput', '3');
    await clickEl('#connectBtn');
    await waitFor(async () => {
      const st = await getState();
      return st.mainBtnText === '▶ ALOITA SARJA #1';
    }, { desc: 'connected and calibrated (#1 ready)' });

    const s1Ready = await getState();
    assert.equal(s1Ready.mainBtnText, '▶ ALOITA SARJA #1');
    assert.equal(s1Ready.mainBtnBg, 'rgb(34, 197, 94)', 'Start button must be green rgb(34, 197, 94)');
    await captureScreenshot('ready-green-start.png', 'Green Aloita sarja #1 ready state');
    console.log('PASS Step 1: Connect GPATH_Sensor & green start button');

    // 2. Set #1 (100 kg x 3): instant 0s start (no 0x04), drift Reps 1 & 2, valid Rep 3, no 0x04 on stop, 80 Hz trace
    await cdp.eval(`window.__mockPin.clearWrittenBytes()`);
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #1 instant active');
    const s1StartWritten = await cdp.eval(`window.__mockPin.getWrittenBytes()`);
    assert.equal(s1StartWritten.includes(0x04), false, 'Set #1 instant start must NOT send 0x04');
    assert.equal(s1StartWritten.includes(0x03), false, 'Set #1 instant start must NOT send 0x03');

    await cdp.eval(`(async () => {
      await window.__mockPin.emitRep({ mv: 0.668, mpv: 0.680, propAcc: 2.1, romCm: 205.0, ecc: 0.45 });
      await window.__mockPin.emitRep({ mv: 0.318, mpv: 0.330, propAcc: 0.9, romCm: 61.9, ecc: 0.35 });
      await window.__mockPin.emitRep({ mv: 0.635, mpv: 0.650, propAcc: 1.9, romCm: 38.1, ecc: 0.42 });
    })()`);
    await sleep(40);
    if ((await getState()).tabState === 'active') {
      await clickEl('#mainSetActionBtn');
    }
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #1 rest state' });
    const s1StopWritten = await cdp.eval(`window.__mockPin.getWrittenBytes()`);
    assert.equal(s1StopWritten.includes(0x04), false, 'stopSetOnPin must NEVER send 0x04');

    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.668, 42.0))},
      ${JSON.stringify(traceSeg(0.318, 41.0))},
      ${JSON.stringify(traceSeg(0.635, 38.1))}
    ])`);
    await sleep(60);

    // Verify Rep 1 & Rep 2 flagged IMU-ajautuma and Rep 3 valid in Rest Analysis sheet
    await clickEl('#restAnalyzeBtn');
    await waitFor(() => cdp.eval(`!document.getElementById('setAnalysisSheet').classList.contains('hidden')`), { desc: 'Set #1 analysis sheet' });
    const set1Sheet = await cdp.eval(`document.getElementById('setAnalysisSheetBody').innerText`);
    assert.ok(set1Sheet.includes('Toisto #1: anturin IMU-ajautuma'), `Set #1 Rep 1 must be flagged IMU-ajautuma:\n${set1Sheet}`);
    assert.ok(set1Sheet.includes('Toisto #2: anturin IMU-ajautuma'), `Set #1 Rep 2 must be flagged IMU-ajautuma:\n${set1Sheet}`);
    assert.ok(!set1Sheet.includes('Toisto #3: anturin IMU-ajautuma'), 'Set #1 Rep 3 must NOT be flagged IMU-ajautuma');
    assert.ok(set1Sheet.includes('0.64 m/s') && set1Sheet.includes('38 cm') && set1Sheet.includes('paras'), 'Set #1 Rep 3 must remain valid');
    await clickEl('#closeSetAnalysisSheetBtn');
    console.log('PASS Step 2: Set #1 instant start, no 0x04 on stop, 2 drift reps + 1 valid');

    // 3. Set #2 (115 kg x 3): auto-rezero [0x04, 0x03] -> 0x83, drift rep + 2 normal + 80 Hz trace
    await setInputValue('#weightInput', '115');
    await cdp.eval(`window.__mockPin.clearWrittenBytes()`);
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #2 active after auto-rezero');
    const s2Written = await cdp.eval(`window.__mockPin.getWrittenBytes()`);
    assert.ok(
      s2Written.indexOf(0x04) !== -1 && s2Written.indexOf(0x03) > s2Written.indexOf(0x04),
      `Set #2 must auto-rezero [0x04, 0x03], got ${JSON.stringify(s2Written)}`
    );
    await cdp.eval(`(async () => {
      await window.__mockPin.emitRep({ mv: 0.740, mpv: 0.750, propAcc: 2.2, romCm: 92.0, ecc: 0.44 });
      await window.__mockPin.emitRep({ mv: 0.560, mpv: 0.575, propAcc: 1.5, romCm: 41.0, ecc: 0.40 });
      await window.__mockPin.emitRep({ mv: 0.520, mpv: 0.535, propAcc: 1.3, romCm: 40.5, ecc: 0.38 });
    })()`);
    await sleep(40);
    if ((await getState()).tabState === 'active') await clickEl('#mainSetActionBtn');
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #2 rest' });
    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.740, 42.0))},
      ${JSON.stringify(traceSeg(0.560, 41.0))},
      ${JSON.stringify(traceSeg(0.520, 40.5))}
    ])`);
    await sleep(50);
    console.log('PASS Step 3: Set #2 auto-rezero [0x04, 0x03] -> 0x83 + drift + 2 normal');

    // 4. Set #3 (120 kg x 3): idle plate loading -> dropped-inactive, manual #rezeroBtn, NO double re-zero
    await setInputValue('#weightInput', '120');
    await cdp.eval(`(() => {
      window.__mockPin.emitPhase(0x01);
      window.__mockPin.emitMetric(0x03, 510);
      window.__mockPin.emitMetric(0x05, 400);
      window.__mockPin.emitMetric(0x04, 1200);
      window.__mockPin.emitMetric(0x02, 500);
    })()`);
    await sleep(40);
    await cdp.eval(`window.__mockPin.clearWrittenBytes()`);
    await clickEl('#rezeroBtn');
    await waitFor(async () => cdp.eval(`(() => {
      const rz = document.getElementById('rezeroStatusText')?.textContent || '';
      const btn = document.getElementById('mainSetActionBtn')?.textContent.trim() || '';
      return rz.includes('Anturi nollattu') && btn.startsWith('▶ ALOITA SARJA');
    })()`), { desc: 'Set #3 manual rezero completion' });
    const s3RezeroWritten = await cdp.eval(`window.__mockPin.getWrittenBytes()`);
    assert.ok(
      s3RezeroWritten.indexOf(0x04) !== -1 && s3RezeroWritten.indexOf(0x03) > s3RezeroWritten.indexOf(0x04),
      `Manual #rezeroBtn must send [0x04, 0x03], got ${JSON.stringify(s3RezeroWritten)}`
    );

    await cdp.eval(`window.__mockPin.clearWrittenBytes()`);
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #3 instant active (no double rezero)');
    const s3StartWritten = await cdp.eval(`window.__mockPin.getWrittenBytes()`);
    assert.equal(s3StartWritten.includes(0x04), false, 'Set #3 after manual rezero must NOT double re-zero (no 0x04)');
    assert.equal(s3StartWritten.includes(0x03), false, 'Set #3 after manual rezero must NOT double re-zero (no 0x03)');

    await cdp.eval(`(async () => {
      await window.__mockPin.emitRep({ mv: 0.520, mpv: 0.535, propAcc: 1.4, romCm: 41.0, ecc: 0.38 });
      await window.__mockPin.emitRep({ mv: 0.490, mpv: 0.505, propAcc: 1.3, romCm: 40.5, ecc: 0.37 });
      await window.__mockPin.emitRep({ mv: 0.460, mpv: 0.475, propAcc: 1.2, romCm: 40.0, ecc: 0.36 });
    })()`);
    await sleep(40);
    if ((await getState()).tabState === 'active') await clickEl('#mainSetActionBtn');
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #3 rest' });
    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.520, 41.0))},
      ${JSON.stringify(traceSeg(0.490, 40.5))},
      ${JSON.stringify(traceSeg(0.460, 40.0))}
    ])`);
    await sleep(50);
    console.log('PASS Step 4: Set #3 idle dropped-inactive, #rezeroBtn, NO double re-zero');

    // 5. Set #4 (130 kg x 3): auto-rezero, Rep 2 drops 0x02 and triggers fallback02 on 0x06 (with loweringVelocity), 80 Hz trace refines Rep 2
    await setInputValue('#weightInput', '130');
    await cdp.eval(`window.__mockPin.clearWrittenBytes()`);
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #4 active');
    const s4Written = await cdp.eval(`window.__mockPin.getWrittenBytes()`);
    assert.ok(s4Written.includes(0x04) && s4Written.includes(0x03), 'Set #4 must auto-rezero');

    await cdp.eval(`(async () => {
      await window.__mockPin.emitRep({ mv: 0.480, mpv: 0.495, propAcc: 1.3, romCm: 41.0, ecc: 0.38 });
      await window.__mockPin.emitRep({ mv: 0.455, mpv: 0.465, propAcc: 1.15, romCm: 40.5, ecc: 0.36, drop02: true });
      await window.__mockPin.emitRep({ mv: 0.420, mpv: 0.435, propAcc: 1.05, romCm: 40.0, ecc: 0.35 });
    })()`);
    await sleep(40);
    if ((await getState()).tabState === 'active') await clickEl('#mainSetActionBtn');
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #4 rest' });

    const s4BeforeTrace = await cdp.eval(`(() => {
      const w = JSON.parse(localStorage.getItem('gpath_workouts_v1') || '[]')[0];
      const s = w.sets[3];
      return { len: s.reps.length, rep2: s.reps[1] };
    })()`);
    assert.equal(s4BeforeTrace.len, 3, 'Set #4 must have 3 reps via 0x06 fallback');
    assert.equal(s4BeforeTrace.rep2.fallback02, true, 'Set #4 Rep 2 must have fallback02: true before trace');
    assert.ok(Math.abs(s4BeforeTrace.rep2.loweringVelocity - 0.36) < 0.01, 'Set #4 Rep 2 must keep loweringVelocity');

    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.480, 41.0))},
      ${JSON.stringify(traceSeg(0.452, 41.2))},
      ${JSON.stringify(traceSeg(0.420, 40.0))}
    ])`);
    await sleep(50);
    const s4AfterTrace = await cdp.eval(`(() => {
      const w = JSON.parse(localStorage.getItem('gpath_workouts_v1') || '[]')[0];
      return w.sets[3].reps[1];
    })()`);
    assert.equal(s4AfterTrace.refinedFromTrace, true, 'Set #4 Rep 2 must be refinedFromTrace');
    assert.equal(s4AfterTrace.fallback02, undefined, 'Set #4 Rep 2 fallback02 must be cleared after trace refinement');
    console.log('PASS Step 5: Set #4 fallback02 on 0x06 + 80 Hz refinement');

    // 6. Set #5 (145 kg x 3): auto-rezero, Rep 2 missed live (only Reps 1 & 3 live), stop set, 4-segment trace (3 real ~40 cm + 1 ~16 cm bounce)
    await setInputValue('#weightInput', '145');
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #5 active');
    await cdp.eval(`(async () => {
      await window.__mockPin.emitRep({ mv: 0.390, mpv: 0.405, propAcc: 1.0, romCm: 40.0, ecc: 0.34 });
      await new Promise((r) => setTimeout(r, 40));
      await window.__mockPin.emitRep({ mv: 0.340, mpv: 0.355, propAcc: 0.85, romCm: 39.5, ecc: 0.32 });
    })()`);
    await sleep(30);
    await clickEl('#mainSetActionBtn'); // stop set (only 2 reps live)
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #5 rest' });

    const bounceSeg = { concSamples: 28, peakMmS: 720, eccSamples: 16, eccPeakMmS: 300 }; // ~16 cm bounce
    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.390, 40.0))},
      ${JSON.stringify(traceSeg(0.365, 40.2))},
      ${JSON.stringify(traceSeg(0.340, 39.5))},
      ${JSON.stringify(bounceSeg)}
    ])`);
    await sleep(60);
    const s5State = await getState();
    assert.equal(s5State.liveTraceWarnHidden, true, 'Set #5 lastTraceFailed warning must stay hidden after bounce-filtered recovery');
    const s5Set = await cdp.eval(`(() => {
      const w = JSON.parse(localStorage.getItem('gpath_workouts_v1') || '[]')[0];
      return w.sets[4];
    })()`);
    assert.equal(s5Set.reps.length, 3, 'Set #5 must recover to exactly 3 reps (4th bounce rejected)');
    assert.equal(s5Set.reps[1].recoveredFromTrace, true, 'Set #5 Rep #2 must have recoveredFromTrace: true');
    console.log('PASS Step 6: Set #5 Rep 2 recovered, 16 cm bounce rejected, warning hidden');

    // 7. Set #6 (150 kg x 3): auto-rezero, Rep 3 missed live, recovered from 3-segment 80 Hz trace
    await setInputValue('#weightInput', '150');
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #6 active');
    await cdp.eval(`(async () => {
      await window.__mockPin.emitRep({ mv: 0.350, mpv: 0.365, propAcc: 0.9, romCm: 39.5, ecc: 0.32 });
      await window.__mockPin.emitRep({ mv: 0.320, mpv: 0.335, propAcc: 0.8, romCm: 39.0, ecc: 0.30 });
    })()`);
    await sleep(30);
    await clickEl('#mainSetActionBtn');
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #6 rest' });
    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.350, 39.5))},
      ${JSON.stringify(traceSeg(0.320, 39.0))},
      ${JSON.stringify(traceSeg(0.295, 38.8))}
    ])`);
    await sleep(50);
    const s6Set = await cdp.eval(`(() => JSON.parse(localStorage.getItem('gpath_workouts_v1') || '[]')[0].sets[5])()`);
    assert.equal(s6Set.reps.length, 3, 'Set #6 must recover Rep 3 to 3 reps');
    assert.equal(s6Set.reps[2].recoveredFromTrace, true, 'Set #6 Rep #3 must be recoveredFromTrace');
    console.log('PASS Step 7: Set #6 Rep 3 recovered from 80 Hz trace');

    // 8. Set #7 (140 kg x 3): auto-rezero, Rep 3 drops 0x02 & 0x06, committed by stopSetOnPin() fallback, refined by 80 Hz trace
    await setInputValue('#weightInput', '140');
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #7 active');
    await cdp.eval(`(async () => {
      await window.__mockPin.emitRep({ mv: 0.410, mpv: 0.425, propAcc: 1.1, romCm: 40.5, ecc: 0.36 });
      await window.__mockPin.emitRep({ mv: 0.380, mpv: 0.395, propAcc: 1.0, romCm: 40.0, ecc: 0.34 });
      await window.__mockPin.emitRep({ mv: 0.355, mpv: 0.365, propAcc: 0.92, romCm: 39.8, drop02: true, drop06: true });
    })()`);
    await sleep(20);
    await clickEl('#mainSetActionBtn'); // stopSetOnPin() commits Rep 3 fallback
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #7 rest' });
    const s7Before = await cdp.eval(`(() => JSON.parse(localStorage.getItem('gpath_workouts_v1') || '[]')[0].sets[6])()`);
    assert.equal(s7Before.reps.length, 3, 'Set #7 stopSetOnPin fallback must commit Rep 3');
    assert.equal(s7Before.reps[2].fallback02, true, 'Set #7 Rep 3 must be fallback02 before trace');
    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.410, 40.5))},
      ${JSON.stringify(traceSeg(0.380, 40.0))},
      ${JSON.stringify(traceSeg(0.352, 40.1))}
    ])`);
    await sleep(50);
    const s7After = await cdp.eval(`(() => JSON.parse(localStorage.getItem('gpath_workouts_v1') || '[]')[0].sets[6])()`);
    assert.equal(s7After.reps[2].refinedFromTrace, true, 'Set #7 Rep 3 must be refinedFromTrace');
    console.log('PASS Step 8: Set #7 Rep 3 stopSetOnPin fallback + 80 Hz refinement');

    // 9. Set #8 (130 kg x 3): auto-rezero, Rep 1 missed live, recovered at index 0 from 3-segment 80 Hz trace
    await setInputValue('#weightInput', '130');
    await clickEl('#mainSetActionBtn');
    await waitForSetActive('Set #8 active');
    await cdp.eval(`(async () => {
      await new Promise((r) => setTimeout(r, 40));
      await window.__mockPin.emitRep({ mv: 0.450, mpv: 0.465, propAcc: 1.2, romCm: 40.5, ecc: 0.36 });
      await window.__mockPin.emitRep({ mv: 0.420, mpv: 0.435, propAcc: 1.1, romCm: 40.0, ecc: 0.35 });
    })()`);
    await sleep(30);
    await clickEl('#mainSetActionBtn');
    await waitFor(async () => (await getState()).tabState === 'rest', { desc: 'Set #8 rest' });
    await cdp.eval(`window.__mockPin.emitTrace([
      ${JSON.stringify(traceSeg(0.485, 41.0))},
      ${JSON.stringify(traceSeg(0.450, 40.5))},
      ${JSON.stringify(traceSeg(0.420, 40.0))}
    ])`);
    await sleep(50);
    const s8Set = await cdp.eval(`(() => JSON.parse(localStorage.getItem('gpath_workouts_v1') || '[]')[0].sets[7])()`);
    assert.equal(s8Set.reps.length, 3, 'Set #8 must recover Rep 1 to 3 reps');
    assert.equal(s8Set.reps[0].recoveredFromTrace, true, 'Set #8 Rep #1 must be recovered at index 0');
    assert.ok(s8Set.reps[0].meanVelocity > 0.46, 'Set #8 Rep #1 recovered velocity should be ~0.485');
    console.log('PASS Step 9: Set #8 Rep 1 recovered at index 0 from 80 Hz trace');

    // 10. Finish workout -> [0x04, 0x05] + disconnect, status & toast text, Analyysi > Sessio 8 sets / 24 reps
    await cdp.eval(`window.__mockPin.clearWrittenBytes()`);
    await clickEl('#finishWorkoutBtn');
    await waitFor(() => cdp.eval(`!document.getElementById('tabAnalysis').classList.contains('hidden')`), { desc: 'Analyysi tab open after finishWorkout' });
    const afterFinish = await cdp.eval(`(() => {
      const st = document.getElementById('statusText')?.textContent.trim() || '';
      const toastEl = document.getElementById('pinNoticeToast');
      const toastTxt = document.getElementById('pinNoticeToastText')?.textContent.trim() || '';
      const sessHtml = document.getElementById('anaSessionCard')?.innerHTML || '';
      const sessTxt = document.getElementById('anaSessionCard')?.innerText || '';
      const rows = document.querySelectorAll('#anaSessionCard .ana-set-row').length;
      return {
        written: window.__mockPin.getWrittenBytes(),
        connected: window.__mockPin.getDevice().gatt.connected,
        statusText: st,
        toastVisible: toastEl ? !toastEl.classList.contains('hidden') : false,
        toastText: toastTxt,
        rows,
        sessHtml,
        sessTxt
      };
    })()`);
    assert.ok(
      afterFinish.written.includes(0x04) && afterFinish.written.includes(0x05) &&
      afterFinish.written.indexOf(0x05) > afterFinish.written.indexOf(0x04),
      `finishWorkout must send [0x04, 0x05], got ${JSON.stringify(afterFinish.written)}`
    );
    assert.equal(afterFinish.connected, false, 'GATT must be disconnected after finishWorkout');
    assert.equal(afterFinish.statusText, 'Yhteys Gpath Pin -anturiin on katkaistu');
    assert.equal(afterFinish.toastText, 'Yhteys Gpath Pin -anturiin on katkaistu');
    assert.equal(afterFinish.statusText.toLowerCase().includes('liikuntarajoitteinen'), false);
    assert.equal(afterFinish.toastText.toLowerCase().includes('liikuntarajoitteinen'), false);
    assert.equal(afterFinish.rows, 8, 'Analyysi > Sessio table must show 8 sets');
    assert.ok(afterFinish.sessHtml.includes('>24<') || afterFinish.sessTxt.includes('24'), 'Analyysi > Sessio must show 24 total reps');
    await captureScreenshot('analysis-after-finish.png', 'Analyysi Sessio 8 sets and disconnect notice');
    console.log('PASS Step 10: finishWorkout disconnect, notice text, Analyysi > Sessio 8 sets / 24 reps');

    // 11. Analyysi > Sarjat: Set #1 (IMU-ajautuma on Reps #1 & #2) and Set #5 (3 reps + 📡 80 Hz on Rep #2)
    await clickEl('button[data-ana-sub="sarjat"]');
    await waitFor(() => cdp.eval(`!document.getElementById('anaSetDetailCard').classList.contains('hidden')`), { desc: 'Analyysi > Sarjat visible' });
    await setInputValue('#anaSetSelect', '0');
    await sleep(40);
    const sarja1Txt = await cdp.eval(`document.getElementById('anaSetDetailCard').innerText`);
    assert.ok(sarja1Txt.includes('Toisto #1: anturin IMU-ajautuma'), `Set #1 in Sarjat must flag Rep 1 IMU-ajautuma:\n${sarja1Txt}`);
    assert.ok(sarja1Txt.includes('Toisto #2: anturin IMU-ajautuma'), `Set #1 in Sarjat must flag Rep 2 IMU-ajautuma:\n${sarja1Txt}`);
    assert.ok(!sarja1Txt.includes('Toisto #3: anturin IMU-ajautuma'), 'Set #1 Rep 3 in Sarjat must remain valid');

    await setInputValue('#anaSetSelect', '4');
    await sleep(40);
    const sarja5Info = await cdp.eval(`(() => {
      const card = document.getElementById('anaSetDetailCard');
      return { text: card.innerText, html: card.innerHTML };
    })()`);
    assert.ok(sarja5Info.text.includes('📡 80 Hz'), `Set #5 must display 📡 80 Hz badge on Rep #2:\n${sarja5Info.text}`);
    assert.ok(sarja5Info.text.includes('#1') && sarja5Info.text.includes('#2') && sarja5Info.text.includes('#3'), 'Set #5 must show 3 reps');
    await cdp.eval(`(() => {
      const card = document.getElementById('anaSetDetailCard');
      const badge = Array.from(card.querySelectorAll('span')).find((el) => el.textContent.includes('80 Hz'));
      if (badge) badge.scrollIntoView({ block: 'center' });
    })()`);
    await captureScreenshot('set5-recovered-80hz.png', 'Set #5 with 3 reps and 80 Hz badge');
    console.log('PASS Step 11: Analyysi > Sarjat Set #1 drift & Set #5 recovered 80 Hz');

    // 12. Analyysi > ⚙: BLE-diagnostiikka + #anaRawExport (showSaveFilePicker, <a download>, iOS Bluefy)
    await clickEl('button[data-ana-sub="asetukset"]');
    await waitFor(() => cdp.eval(`!document.getElementById('anaSettingsCard').classList.contains('hidden')`), { desc: 'Analyysi > Asetukset visible' });
    await cdp.eval(`(() => { const d = document.getElementById('bleDiagDetails'); if (d) d.open = true; })()`);
    const diagTxt = await cdp.eval(`document.getElementById('bleDiagList').innerText`);
    for (const kind of ['dropped-inactive', 'fallback-02-missing', 'trace-b1', 'auto-rezero', 'trace-recovered', 'rezero']) {
      assert.ok(diagTxt.includes(kind), `BLE-diagnostiikka must contain [${kind}], got:\n${diagTxt}`);
    }

    // 12a. Desktop showSaveFilePicker mock
    const pickerRes = await cdp.eval(`(async () => {
      let savedName = '';
      let savedBytes = 0;
      window.showSaveFilePicker = async (opts) => {
        savedName = opts.suggestedName;
        return {
          async createWritable() {
            return {
              async write(blob) { savedBytes = blob.size || (await blob.text()).length; },
              async close() {}
            };
          }
        };
      };
      document.getElementById('anaRawExport').click();
      await new Promise((r) => setTimeout(r, 80));
      return { savedName, savedBytes, msg: document.getElementById('anaRawExportMsg').textContent.trim() };
    })()`);
    assert.ok(pickerRes.savedName.startsWith('gpath_raw_') && pickerRes.savedBytes > 100);
    assert.equal(pickerRes.msg, 'Tallennettu!');

    // 12b. Desktop <a download> fallback
    const anchorRes = await cdp.eval(`(async () => {
      delete window.showSaveFilePicker;
      let revoked = 0;
      let dlName = '';
      const origRevoke = URL.revokeObjectURL;
      URL.revokeObjectURL = (u) => { revoked++; return origRevoke.call(URL, u); };
      const origAnchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function() { dlName = this.download; };
      try {
        document.getElementById('anaRawExport').click();
        const deadline = Date.now() + 2000;
        while (revoked === 0 && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        return { revoked, dlName, msg: document.getElementById('anaRawExportMsg').textContent.trim() };
      } finally {
        URL.revokeObjectURL = origRevoke;
        HTMLAnchorElement.prototype.click = origAnchorClick;
      }
    })()`);
    assert.ok(anchorRes.revoked >= 1, 'Fallback <a download> must call URL.revokeObjectURL');
    assert.ok(anchorRes.dlName.startsWith('gpath_raw_'));
    assert.equal(anchorRes.msg, 'Tallennettu!');

    // 12c. Mocked iOS Bluefy
    const iosRawRes = await cdp.eval(`(async () => {
      const shared = [];
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Bluefy/1.0'
      });
      navigator.canShare = ({ files }) => Array.isArray(files) && files.length > 0;
      navigator.share = async ({ files }) => { shared.push(...files.map((f) => ({ name: f.name, size: f.size }))); };
      document.getElementById('anaRawExport').click();
      await new Promise((r) => setTimeout(r, 80));
      return { shared, msg: document.getElementById('anaRawExportMsg').textContent.trim() };
    })()`);
    assert.equal(iosRawRes.shared.length, 1);
    assert.ok(/^gpath_raw_.*\.csv$/.test(iosRawRes.shared[0].name), `Expected gpath_raw_*.csv, got ${iosRawRes.shared[0].name}`);
    assert.equal(iosRawRes.msg, 'Jaettu!');
    console.log('PASS Step 12: BLE-diagnostiikka & #anaRawExport (3 export modes)');

    // 13. Kalenteri -> #exportCsvBtn via mocked iOS navigator.share({ files }) -> 44-column CSV with 8 sets / 24 reps
    await clickEl('#navHistoryBtn');
    await waitFor(() => cdp.eval(`!document.getElementById('tabHistory').classList.contains('hidden')`), { desc: 'Kalenteri tab visible' });
    const csvRes = await cdp.eval(`(async () => {
      let csvText = '';
      let fileName = '';
      navigator.canShare = ({ files }) => Array.isArray(files) && files.length > 0;
      navigator.share = async ({ files }) => {
        fileName = files[0].name;
        csvText = await files[0].text();
      };
      document.getElementById('exportCsvBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      return { fileName, csvText };
    })()`);
    assert.ok(/^gpath_.*\.csv$/.test(csvRes.fileName), `Unexpected CSV filename: ${csvRes.fileName}`);
    const csvLines = csvRes.csvText.trim().split('\n');
    assert.equal(csvLines.length, 25, `CSV must have 1 header + 24 rep rows, got ${csvLines.length}`);
    const headers = csvLines[0].split(',');
    assert.equal(headers.length, 46, `CSV must have 46 columns, got ${headers.length}`);
    const setNums = new Set(csvLines.slice(1).map((line) => line.split(',')[3]));
    assert.equal(setNums.size, 8, `CSV must contain all 8 sets, got ${setNums.size}`);
    console.log('PASS Step 13: Kalenteri CSV export (46 columns, 8 sets / 24 reps)');

    // 14. Real-browser E2E Audio verification (v2-r7):
    //     (a) All 6 cue WAVs decode via real AudioContext.decodeAudioData() with strong PCM (>0.15, >50 ms)
    //     (b) 'loud' mode #anaTestAudioBtn + full V2 2-set flow (background 0x60 -> 0 ms Set #1 -> 3 reps + fast ecc warn + target -> 0 ms Set #2 -> rep)
    //     (c) 'ambient' mode real-time AnalyserNode PCM energy (>0.10) & advancing audioCtx.currentTime
    //     (d) #soundBtn mute / unmute gating
    await clickEl('#navAnalysisBtn');
    await waitFor(() => cdp.eval(`!document.getElementById('tabAnalysis').classList.contains('hidden')`), { desc: 'Analyysi tab visible for Step 14' });
    await clickEl('button[data-ana-sub="asetukset"]');
    await waitFor(() => cdp.eval(`!!document.getElementById('anaTestAudioBtn')`), { desc: '#anaTestAudioBtn rendered' });

    const audioE2e = await cdp.eval(`(async () => {
      const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
      // Reset audio counters cleanly for Step 14 measurement
      audioDiag.played = 0; audioDiag.wavPlayed = 0; audioDiag.webPlayed = 0; audioDiag.err = 0; audioDiag.lastErr = '';

      // 14a. Decode every cue WAV via real AudioContext.decodeAudioData()
      const decCtx = new AudioContext();
      const wavChecks = {};
      for (const key of ['ready', 'rep', 'target', 'warn', 'cutoff', 'rest']) {
        const uri = CUE_WAV_URIS[key];
        const b64 = uri.slice('data:audio/wav;base64,'.length);
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const abuf = await decCtx.decodeAudioData(bytes.buffer.slice(0));
        const ch = abuf.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
        wavChecks[key] = { duration: Number(abuf.duration.toFixed(3)), peak: Number(peak.toFixed(3)) };
      }
      await decCtx.close();

      // 14b. 'loud' mode #anaTestAudioBtn + full V2 2-set workout flow
      const modeSel = document.getElementById('anaAudioMode');
      modeSel.value = 'loud';
      modeSel.dispatchEvent(new Event('change'));
      document.getElementById('anaTestAudioBtn').click();
      await waitMs(80);
      const afterTestBtn = { wavPlayed: audioDiag.wavPlayed, err: audioDiag.err };

      // Install V2 mock GATT device for real 2-set V2 audio + BLE verification
      const bootId = new Uint8Array([0x51, 0x62, 0x73, 0x84, 0x95, 0xA6, 0xB7, 0xC8]);
      const v2Writes = [];
      const makeV2Char = (initBytes, onWrite) => {
        const ls = [];
        return {
          addEventListener(t, fn) { if (t === 'characteristicvaluechanged') ls.push(fn); },
          removeEventListener(t, fn) { const i = ls.indexOf(fn); if (i >= 0) ls.splice(i, 1); },
          async startNotifications() {},
          async readValue() { const b = initBytes ? new Uint8Array(initBytes) : new Uint8Array(0); return new DataView(b.buffer); },
          async writeValueWithResponse(v) { if (onWrite) await onWrite(new Uint8Array(v)); },
          emit(bytes) {
            const dv = bytes instanceof DataView ? bytes : new DataView(new Uint8Array(bytes).buffer);
            ls.slice().forEach((fn) => fn({ target: { value: dv } }));
          }
        };
      };
      const mkE1 = (st) => { const b = new Uint8Array(20); b[0] = 0xE1; b[1] = 2; b[4] = st; b[17] = 2; return b; };
      const mkE4 = (st, sid = 0) => { const b = new Uint8Array(20); const d = new DataView(b.buffer); b[0] = 0xE4; b[1] = 1; b[2] = st; d.setUint32(4, sid, true); return b; };
      const mkEB = (st, sid, req, seq = 0) => { const b = new Uint8Array(20); const d = new DataView(b.buffer); b[0] = 0xEB; b[1] = 2; b[2] = st; d.setUint32(4, sid, true); d.setUint32(8, req, true); d.setUint32(12, seq, true); return b; };
      const mkRec = ({ sessId = 1, recSeq = 1, phase = 1, mvMmS = 720, romMm = 480, subKind = 1 }) => {
        const r = new Uint8Array(128);
        const d = new DataView(r.buffer);
        r[0] = 0x47; r[1] = 0x50; r[2] = 0x56; r[3] = 0x32; r[4] = 2; r[5] = 2;
        d.setUint16(6, 3, true);
        r.set(bootId, 8);
        d.setUint32(0x10, sessId, true);
        d.setUint32(0x14, recSeq, true);
        d.setUint32(0x20, recSeq, true);
        d.setUint32(0x24, recSeq, true);
        d.setUint32(0x30, 1000000 * recSeq, true);
        d.setUint32(0x38, 1000000 * recSeq + 550000, true);
        d.setFloat32(0x40, mvMmS, true);
        d.setFloat32(0x44, mvMmS + 180, true);
        d.setFloat32(0x48, romMm, true);
        d.setFloat32(0x4C, mvMmS + 30, true);
        d.setFloat32(0x68, 2500, true);
        r[0x5C] = phase; r[0x5E] = subKind;
        d.setUint32(124, v2Crc32(r, 124), true);
        const f = new Uint8Array(8 + 128);
        const fd = new DataView(f.buffer);
        f[0] = 0xD2; f[1] = 2; fd.setUint32(2, recSeq, true); fd.setUint16(6, 0, true); f.set(r, 8);
        return f;
      };
      let cmdC, sessC, setC, resC, xferC;
      cmdC = makeV2Char(null, async (bytes) => {
        v2Writes.push(Array.from(bytes));
        const op = bytes[0];
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (op === 0x06) queueMicrotask(() => cmdC.emit([0x86]));
        else if (op === 0x69) queueMicrotask(() => cmdC.emit([0xE5, 1, bytes[1], bytes[1] === 3 ? 2 : 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        else if (op === 0x64) queueMicrotask(() => xferC.emit(mkEB(0, 0, 0, 0)));
        else if (op === 0x60) {
          const req = dv.getUint32(1, true);
          setTimeout(() => { xferC.emit(mkEB(1, 1, req, 0)); sessC.emit(mkE1(1)); }, 20);
          setTimeout(() => { setC.emit(mkE4(1, 0)); }, 50);
          setTimeout(() => { xferC.emit(mkEB(2, 1, req, 0)); sessC.emit(mkE1(3)); }, 80);
        } else if (op === 0x61) {
          const req = dv.getUint32(1, true);
          queueMicrotask(() => { xferC.emit(mkEB(8, 1, req, 0)); setC.emit(mkE4(0, 0)); sessC.emit(mkE1(0)); });
        }
      });
      sessC = makeV2Char(mkE1(0));
      setC = makeV2Char(mkE4(0, 0));
      resC = makeV2Char(null);
      xferC = makeV2Char(mkEB(0, 0, 0, 0));
      const caps = new Uint8Array([0xEA, 2, 2, 8, ...bootId, 0xFF, 3, 0, 0, 2, 1, 2, 2]);
      const calib = new Uint8Array([0xE2, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 3, 0, 0]);
      const pwr = new Uint8Array([0xEC, 1, 0x11, 88, 0xF1, 0x0E, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      const cmap = new Map([
        [V2_CHR_CMD_UUID, cmdC], [V2_CHR_CAPS_UUID, makeV2Char(caps)],
        [V2_CHR_SESSION_UUID, sessC], [V2_CHR_CALIB_UUID, makeV2Char(calib)],
        [V2_CHR_SET_UUID, setC], [V2_CHR_POWER_UUID, makeV2Char(pwr)],
        [V2_CHR_RESULT_UUID, resC], [V2_CHR_TRANSFER_UUID, xferC]
      ]);
      const v2Dev = {
        name: 'GPATH_Sensor',
        addEventListener() {}, removeEventListener() {},
        gatt: {
          connected: false,
          async connect() {
            this.connected = true;
            return {
              async getPrimaryService(u) {
                if (u !== V2_SERVICE_UUID) { const e = new Error('NotFound'); e.name = 'NotFoundError'; throw e; }
                return { async getCharacteristic(c) { if (!cmap.has(c)) throw new Error('NotFound'); return cmap.get(c); } };
              }
            };
          },
          disconnect() { this.connected = false; }
        }
      };
      Object.defineProperty(navigator, 'bluetooth', {
        configurable: true,
        value: { async requestDevice() { return v2Dev; } }
      });
      bleDevice = null;

      document.getElementById('navLiftBtn').click();
      await connectPin();
      if (v2WarmupPromise) await v2WarmupPromise;
      const warmAfterConnect = v2IsSessionWarm();

      // Instrument speechSynthesis before Step 14b/14e to verify iOS-safe speech queue behavior
      const ttsEvents = [];
      let ttsCancelCount = 0;
      const origSpeak = window.speechSynthesis && window.speechSynthesis.speak ? window.speechSynthesis.speak.bind(window.speechSynthesis) : null;
      const origCancel = window.speechSynthesis && window.speechSynthesis.cancel ? window.speechSynthesis.cancel.bind(window.speechSynthesis) : null;
      if (window.speechSynthesis) {
        if (origCancel) try { origCancel(); } catch {}
        window.speechSynthesis.cancel = () => { ttsCancelCount++; if (origCancel) try { origCancel(); } catch {} };
        window.speechSynthesis.speak = (u) => {
          ttsEvents.push({ text: u.text, lang: u.lang, volume: u.volume, at: performance.now(), cancelsBefore: ttsCancelCount });
          // Simulate fast completion without stalling headless Chrome's OS TTS sink
          setTimeout(() => {
            try { if (typeof u.onstart === 'function') u.onstart({}); } catch {}
            try { if (typeof u.onend === 'function') u.onend({}); } catch {}
          }, 5);
        };
      }

      // Set #1 (targetReps = 3): 0 ms start -> rep 1 -> fast ecc (1.30 m/s, NO warn when loweringWarnSound=false!) -> rep 2 -> rep 3 (target reached + auto-stop)
      document.getElementById('targetRepsInput').value = '3';
      const wavBeforeSet1 = audioDiag.wavPlayed;
      document.getElementById('mainSetActionBtn').click();
      await waitMs(40);
      setC.emit(mkE4(3, 1));
      resC.emit(mkRec({ sessId: 1, recSeq: 1, phase: 1, mvMmS: 750 }));
      await waitMs(40);
      const wavBeforeFastEccOff = audioDiag.wavPlayed;
      resC.emit(mkRec({ sessId: 1, recSeq: 2, phase: 2, mvMmS: 1300, subKind: 0 })); // fast eccentric with loweringWarnSound=false -> NO warn buzzer!
      await waitMs(40);
      const wavAfterFastEccOff = audioDiag.wavPlayed;
      resC.emit(mkRec({ sessId: 1, recSeq: 3, phase: 1, mvMmS: 720 }));
      await waitMs(40);
      resC.emit(mkRec({ sessId: 1, recSeq: 4, phase: 1, mvMmS: 690 })); // rep 3 -> target reached
      await waitMs(80);
      const set1Stopped = !setActive;
      const set1WavDelta = audioDiag.wavPlayed - wavBeforeSet1; // expect exact 4 (1 ready + 2 rep + 1 target, ZERO warn!)
      const sent6c = v2Writes.filter((w) => w[0] === 0x6C).length;
      const sent61BeforeDisc = v2Writes.filter((w) => w[0] === 0x61).length;

      // Set #2: enable #anaLoweringWarnSound + #anaVoiceVelocity, click #anaTestSpeechBtn, then 0 ms warm start -> rep 1 -> fast ecc (1.30 m/s -> DOES play warn!)
      document.getElementById('navAnalysisBtn').click();
      await waitMs(30);
      document.querySelector('button[data-ana-sub="asetukset"]').click();
      await waitMs(30);
      const lwChk = document.getElementById('anaLoweringWarnSound');
      lwChk.checked = true;
      lwChk.dispatchEvent(new Event('change'));
      const vvChk = document.getElementById('anaVoiceVelocity');
      vvChk.checked = true;
      vvChk.dispatchEvent(new Event('change'));
      document.getElementById('anaTestSpeechBtn').click();
      await waitMs(40);
      document.getElementById('navLiftBtn').click();
      await waitMs(30);

      const startsBeforeSet2 = v2Writes.filter((w) => w[0] === 0x60).length;
      document.getElementById('mainSetActionBtn').click();
      await waitMs(40);
      const rep2At = performance.now();
      resC.emit(mkRec({ sessId: 1, recSeq: 5, phase: 1, mvMmS: 740 }));
      await waitMs(40);
      const wavBeforeFastEccOn = audioDiag.wavPlayed;
      resC.emit(mkRec({ sessId: 1, recSeq: 6, phase: 2, mvMmS: 1300, subKind: 0 })); // fast eccentric with loweringWarnSound=true -> DOES play warn!
      await waitMs(380); // wait past 340 ms speech delay so rep velocity utterance fires cleanly
      const wavAfterFastEccOn = audioDiag.wavPlayed;
      const set2Reps = currentReps.length;
      const startsAfterSet2 = v2Writes.filter((w) => w[0] === 0x60).length;
      const summaryLoud = v2DiagSummary();
      const loudSnap = {
        wavPlayed: audioDiag.wavPlayed, played: audioDiag.played, err: audioDiag.err,
        ack65Count: v2Writes.filter((w) => w[0] === 0x65).length,
        wavBeforeFastEccOff, wavAfterFastEccOff, set1WavDelta,
        wavBeforeFastEccOn, wavAfterFastEccOn
      };
      const ttsSnap = {
        events: ttsEvents,
        cancelCount: ttsCancelCount,
        rep2At,
        spoken: speechDiag.spoken,
        unlocked: speechDiag.unlocked,
        err: speechDiag.err
      };
      // Restore defaults & orig speechSynthesis
      vbtSettings.loweringWarnSound = false;
      vbtSettings.voiceVelocity = false;
      saveVbtSettings();
      if (window.speechSynthesis && origSpeak) window.speechSynthesis.speak = origSpeak;
      if (window.speechSynthesis && origCancel) window.speechSynthesis.cancel = origCancel;
      await disconnectPin();

      // 14c. 'ambient' mode real-time Web Audio AnalyserNode PCM energy verification
      vbtSettings.audioMode = 'ambient';
      if (audioCtx) { try { await audioCtx.close(); } catch {} audioCtx = null; audioUnlocked = false; }
      ensureAudio();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      const origDest = audioCtx.destination;
      const origConnect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function(dest, ...rest) {
        if (dest === origDest && this !== analyser) {
          try { origConnect.call(this, analyser); } catch {}
        }
        return origConnect.call(this, dest, ...rest);
      };
      origConnect.call(analyser, origDest);
      const samplePeak = async (ms) => {
        const buf = new Float32Array(analyser.fftSize);
        let peak = 0;
        const t0 = performance.now();
        while (performance.now() - t0 < ms) {
          analyser.getFloatTimeDomainData(buf);
          for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > peak) peak = v; }
          await waitMs(15);
        }
        return Number(peak.toFixed(4));
      };
      const tBefore = audioCtx.currentTime;
      soundReady();
      const peakReady = await samplePeak(260);
      soundRep();
      const peakRep = await samplePeak(260);
      soundTargetReached();
      const peakTarget = await samplePeak(320);
      const tAfter = audioCtx.currentTime;
      AudioNode.prototype.connect = origConnect;
      const ambientSnap = { webPlayed: audioDiag.webPlayed, err: audioDiag.err, peakReady, peakRep, peakTarget, tBefore, tAfter };

      // 14d. #soundBtn mute / unmute verification
      const sb = document.getElementById('soundBtn');
      sb.click(); // mute
      const mutedText = sb.textContent.trim();
      const playedBeforeMuteCue = audioDiag.played;
      soundRep();
      await waitMs(50);
      const playedWhileMuted = audioDiag.played;
      sb.click(); // unmute (also plays confirmation soundRep)
      await waitMs(60);
      const unmutedText = sb.textContent.trim();
      const playedAfterUnmute = audioDiag.played;

      return {
        wavChecks, afterTestBtn, warmAfterConnect, set1Stopped, sent6c, sent61BeforeDisc,
        startsBeforeSet2, startsAfterSet2, set2Reps, summaryLoud, loudSnap, ttsSnap, ambientSnap,
        mutedText, playedBeforeMuteCue, playedWhileMuted, unmutedText, playedAfterUnmute
      };
    })()`);

    for (const key of ['ready', 'rep', 'target', 'warn', 'cutoff', 'rest']) {
      assert.ok(audioE2e.wavChecks[key].duration > 0.05, `WAV ${key} duration must be > 0.05s, got ${audioE2e.wavChecks[key].duration}`);
      assert.ok(audioE2e.wavChecks[key].peak > 0.15, `WAV ${key} peak must be > 0.15, got ${audioE2e.wavChecks[key].peak}`);
    }
    assert.ok(audioE2e.afterTestBtn.wavPlayed >= 1 && audioE2e.afterTestBtn.err === 0, '#anaTestAudioBtn must play WAV cue cleanly');
    assert.equal(audioE2e.warmAfterConnect, true, 'V2 background warm-up must make session warm');
    assert.equal(audioE2e.set1Stopped, true, 'Set #1 must auto-stop on target rep #3');
    assert.equal(audioE2e.loudSnap.wavAfterFastEccOff, audioE2e.loudSnap.wavBeforeFastEccOff, 'With loweringWarnSound=false, fast lowering (1.30 m/s) must NOT play warn buzzer');
    assert.equal(audioE2e.loudSnap.set1WavDelta, 4, `Set #1 with loweringWarnSound=false must play exactly 4 cues (ready+rep1+rep2+target), got ${audioE2e.loudSnap.set1WavDelta}`);
    assert.equal(audioE2e.loudSnap.wavAfterFastEccOn, audioE2e.loudSnap.wavBeforeFastEccOn + 1, 'With loweringWarnSound=true, fast lowering (1.30 m/s) MUST play soundLoweringWarn');
    assert.equal(audioE2e.sent6c, 0, 'Must NOT send 0x6C between sets');
    assert.equal(audioE2e.sent61BeforeDisc, 0, 'Must NOT send 0x61 between sets');
    assert.equal(audioE2e.startsAfterSet2, audioE2e.startsBeforeSet2, 'Set #2 must start in 0 ms without resending 0x60');
    assert.equal(audioE2e.set2Reps, 1, 'Set #2 must immediately receive live reps');
    assert.ok(audioE2e.loudSnap.wavPlayed >= 7, `Expected >=7 loud WAV cues across test+2 sets, got ${audioE2e.loudSnap.wavPlayed}`);
    assert.equal(audioE2e.loudSnap.err, 0, 'Zero audio errors expected in loud mode');
    assert.equal(audioE2e.loudSnap.ack65Count, 6, 'All 6 V2 0xD2 records must be ACKed with 0x65');
    assert.ok(audioE2e.summaryLoud.includes('ver=v2-r11'), `SUMMARY must include ver=v2-r11, got ${audioE2e.summaryLoud}`);
    assert.ok(audioE2e.summaryLoud.includes('audio=loud:'), `SUMMARY must include audio=loud:, got ${audioE2e.summaryLoud}`);
    assert.ok(audioE2e.summaryLoud.includes('tts='), `SUMMARY must include tts=, got ${audioE2e.summaryLoud}`);
    // Speech synthesis assertions
    assert.equal(audioE2e.ttsSnap.unlocked, true, 'Speech synthesis must unlock on user gesture');
    assert.equal(audioE2e.ttsSnap.cancelCount, 0, 'Idle speechSynthesis must NOT call cancel() right before speak()');
    const testUtter = audioE2e.ttsSnap.events.find((e) => e.text.includes('kahdeksan'));
    assert.ok(testUtter && testUtter.lang === 'fi-FI', '#anaTestSpeechBtn must queue fi-FI test utterance');
    const repUtter = audioE2e.ttsSnap.events.find((e) => e.text === 'nolla seitsemän neljä');
    assert.ok(repUtter && repUtter.lang === 'fi-FI', 'Rep velocity readout must queue fi-FI utterance ("nolla seitsemän neljä")');
    assert.ok((repUtter.at - audioE2e.ttsSnap.rep2At) >= 300, `Rep speech must be delayed past WAV chime (>=300ms), got ${(repUtter.at - audioE2e.ttsSnap.rep2At).toFixed(0)}ms`);
    assert.ok(audioE2e.ambientSnap.peakReady > 0.10, `Ambient soundReady PCM peak must be >0.10, got ${audioE2e.ambientSnap.peakReady}`);
    assert.ok(audioE2e.ambientSnap.peakRep > 0.10, `Ambient soundRep PCM peak must be >0.10, got ${audioE2e.ambientSnap.peakRep}`);
    assert.ok(audioE2e.ambientSnap.peakTarget > 0.10, `Ambient soundTargetReached PCM peak must be >0.10, got ${audioE2e.ambientSnap.peakTarget}`);
    assert.ok(audioE2e.ambientSnap.tAfter > audioE2e.ambientSnap.tBefore && audioE2e.ambientSnap.tAfter > 0, 'AudioContext.currentTime must advance');
    assert.ok(audioE2e.ambientSnap.webPlayed >= 3 && audioE2e.ambientSnap.err === 0, 'Ambient Web Audio cues must play with 0 errors');
    assert.equal(audioE2e.mutedText, '🔇');
    assert.equal(audioE2e.playedWhileMuted, audioE2e.playedBeforeMuteCue, 'Muted #soundBtn must suppress cues');
    assert.equal(audioE2e.unmutedText, '🔊');
    assert.ok(audioE2e.playedAfterUnmute > audioE2e.playedWhileMuted, 'Unmuting #soundBtn must play confirmation cue');
    console.log(`PASS Step 14: Real-browser Audio & TTS E2E (6 WAVs ok, loweringWarn off/on ok, TTS fi-FI delayed ${Math.round(repUtter.at - audioE2e.ttsSnap.rep2At)}ms/0 cancels, ambient peaks=${audioE2e.ambientSnap.peakReady}/${audioE2e.ambientSnap.peakRep}/${audioE2e.ambientSnap.peakTarget}, mute/unmute ok)`);

    // 15. Set Deletion & Undo Toast E2E (Treeni + Dismiss [✕] + Undo [Kumoa] + Analyysi > Sarjat + localStorage persistence)
    const delE2e = await cdp.eval(`(async () => {
      const d = document.getElementById('workoutDate').value || todayISO();
      const mkSet = (tm) => ({
        time: tm, exercise: 'Penkkipunnerrus', weightKg: 100, targetReps: 3,
        reps: [
          { meanVelocity: 0.85, propulsiveVelocity: 0.88, propulsiveAcceleration: 2.5, rangeOfMotionCm: 46, loweringVelocity: 0.45, power: 850, t: Date.now() },
          { meanVelocity: 0.80, propulsiveVelocity: 0.82, propulsiveAcceleration: 2.2, rangeOfMotionCm: 45, loweringVelocity: 0.44, power: 800, t: Date.now() },
          { meanVelocity: 0.76, propulsiveVelocity: 0.78, propulsiveAcceleration: 2.0, rangeOfMotionCm: 45, loweringVelocity: 0.42, power: 760, t: Date.now() }
        ]
      });
      workouts = [{ date: d, sets: [mkSet('08:53:20'), mkSet('08:53:58'), mkSet('08:54:28')] }];
      currentReps = []; currentSetSaved = false; lastSavedSetRef = null; workoutDoneState = false;
      saveJSON(KEY_WORKOUTS, workouts);
      showTab('lift');
      renderLiveSet(); renderCalendar(); renderHistoryList();

      const storedCount = () => {
        const arr = JSON.parse(localStorage.getItem(KEY_WORKOUTS) || '[]');
        const w = arr.find((x) => x.date === d);
        return w ? w.sets.length : 0;
      };

      // Delete Set #2 (index 1) from Treeni -> count drops 3 -> 2 in DOM & localStorage, toast shows (2 jäljellä) + [Kumoa] + [✕]
      document.querySelector('#todaySetsList [data-del-set-idx="1"]').click();
      const afterDel2 = {
        domRows: document.querySelectorAll('#todaySetsList .today-set-compact').length,
        stored: storedCount(),
        toastVisible: !document.getElementById('undoToast').classList.contains('hidden'),
        toastText: document.getElementById('undoToastText').textContent.trim(),
        hasUndoBtn: !!document.getElementById('undoToastBtn'),
        hasCloseBtn: !!document.getElementById('undoToastCloseBtn'),
        firstRowText: document.querySelector('#todaySetsList .today-set-compact')?.innerText || ''
      };

      // Click [✕] dismiss -> toast hides, count stays 2!
      document.getElementById('undoToastCloseBtn').click();
      const afterDismiss = {
        toastVisible: !document.getElementById('undoToast').classList.contains('hidden'),
        domRows: document.querySelectorAll('#todaySetsList .today-set-compact').length,
        stored: storedCount()
      };

      // Delete another set (2 -> 1), then click [Kumoa] -> count restores to 2!
      document.querySelector('#todaySetsList [data-del-set-idx="0"]').click();
      const afterDel1 = { domRows: document.querySelectorAll('#todaySetsList .today-set-compact').length, stored: storedCount() };
      document.getElementById('undoToastBtn').click();
      const afterUndo = {
        toastVisible: !document.getElementById('undoToast').classList.contains('hidden'),
        domRows: document.querySelectorAll('#todaySetsList .today-set-compact').length,
        stored: storedCount()
      };

      // Open Analyysi > Sarjat -> verify dropdown shows '/ 2' & timestamp, delete -> drops 2 -> 1!
      showTab('analysis', 'sarjat');
      const optBefore = document.querySelector('#anaSetSelect option')?.textContent || '';
      document.querySelector('#anaSetDetailCard [data-del-this-set]').click();
      const optAfter = document.querySelector('#anaSetSelect option')?.textContent || '';
      const afterAnaDel = {
        anaOptions: document.querySelectorAll('#anaSetSelect option').length,
        stored: storedCount(),
        optBefore, optAfter
      };
      return { afterDel2, afterDismiss, afterDel1, afterUndo, afterAnaDel };
    })()`);

    assert.equal(delE2e.afterDel2.domRows, 2, 'Treeni delete must immediately drop DOM set count 3 -> 2');
    assert.equal(delE2e.afterDel2.stored, 2, 'Treeni delete must persist count=2 to localStorage');
    assert.equal(delE2e.afterDel2.toastVisible, true);
    assert.ok(delE2e.afterDel2.toastText.includes('(2 jäljellä)'), `Undo toast must show remaining count, got: ${delE2e.afterDel2.toastText}`);
    assert.equal(delE2e.afterDel2.hasUndoBtn, true);
    assert.equal(delE2e.afterDel2.hasCloseBtn, true);
    assert.ok(delE2e.afterDel2.firstRowText.includes('#1/2') && delE2e.afterDel2.firstRowText.includes('08:53'), `Treeni row must show #1/2 and time, got: ${delE2e.afterDel2.firstRowText}`);
    assert.equal(delE2e.afterDismiss.toastVisible, false, '[✕] must dismiss undo toast');
    assert.equal(delE2e.afterDismiss.domRows, 2, '[✕] dismiss must keep set deleted (count=2)');
    assert.equal(delE2e.afterDismiss.stored, 2);
    assert.equal(delE2e.afterDel1.domRows, 1);
    assert.equal(delE2e.afterDel1.stored, 1);
    assert.equal(delE2e.afterUndo.toastVisible, false);
    assert.equal(delE2e.afterUndo.domRows, 2, '[Kumoa] must restore deleted set (count=2)');
    assert.equal(delE2e.afterUndo.stored, 2);
    assert.ok(delE2e.afterAnaDel.optBefore.includes('/ 2') && delE2e.afterAnaDel.optBefore.includes('08:53'), `Analyysi > Sarjat must show / 2 & time, got: ${delE2e.afterAnaDel.optBefore}`);
    assert.equal(delE2e.afterAnaDel.anaOptions, 1, 'Analyysi > Sarjat delete must drop count 2 -> 1');
    assert.equal(delE2e.afterAnaDel.stored, 1, 'Analyysi > Sarjat delete must persist to localStorage');
    assert.ok(delE2e.afterAnaDel.optAfter.includes('/ 1'), `Remaining option must update to / 1, got: ${delE2e.afterAnaDel.optAfter}`);
    console.log('PASS Step 15: Set Deletion & Undo Toast E2E (Treeni 3->2, [✕] dismiss, [Kumoa] restore, Analyysi > Sarjat 2->1 & localStorage verified)');

    const logs = await cdp.eval(`window.__mockPin.getLogs()`);
    assert.deepEqual(runtimeErrors, [], `Unexpected page runtime errors: ${runtimeErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console.error calls: ${consoleErrors.join('; ')}`);
    assert.deepEqual(logs.pageErrors, [], `Unexpected in-page errors: ${logs.pageErrors.join('; ')}`);

    console.log('\nALL 15 BROWSER E2E STEPS PASSED (0 runtime/console errors).');
    for (const s of screenshots) {
      console.log(`Screenshot: ${s.path} | ${s.description}`);
    }
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) {
      try { chromeProc.kill(); } catch {}
    }
    if (server) {
      await new Promise((r) => server.close(r));
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.rmSync(tmpProfileDir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
