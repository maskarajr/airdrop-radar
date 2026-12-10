// Dev-only. Captures the three dossier screenshots from a local main.ts output.
// Usage: CHROME=<chrome or edge binary> node tools/screenshot.mjs out
// Never imported by main.ts. Uses the system Chrome over the local DevTools port.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const outDir = resolve(process.argv[2] || 'out');
const pageUrl = pathToFileURL(resolve(outDir, 'dashboard/index.html')).href;
const shotDir = resolve('screenshots');
const chromeBin = process.env.CHROME || 'google-chrome';
const port = 9334;

const chrome = spawn(chromeBin, [
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  '--hide-scrollbars',
  '--force-device-scale-factor=1',
  `--remote-debugging-port=${port}`,
  '--window-size=1440,1440',
  'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  let version;
  for (let i = 0; i < 40; i++) {
    try {
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
      break;
    } catch {
      await delay(100);
    }
  }
  if (!version) throw new Error('Chrome DevTools port did not open');
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('Chrome opened no page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolveOpen, reject) => {
    ws.addEventListener('open', resolveOpen);
    ws.addEventListener('error', reject);
  });

  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const data = JSON.parse(ev.data);
    if (data.id && pending.has(data.id)) {
      const { resolve: done, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(JSON.stringify(data.error)));
      else done(data.result);
    }
  });
  function send(method, params = {}) {
    const id = ++seq;
    return new Promise((done, reject) => {
      pending.set(id, { resolve: done, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1440,
    deviceScaleFactor: 1,
    mobile: false,
  });

  async function open(url) {
    await send('Page.navigate', { url });
    await delay(400);
  }
  async function evalJs(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'page script failed');
    return result.result?.value;
  }
  async function settle() {
    // Wait two frames after the hash or click so the page has rendered before the capture.
    await evalJs('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    await delay(150);
  }
  async function shot(name) {
    let quality = 95;
    let bytes = Buffer.alloc(0);
    for (; quality >= 60; quality -= 2) {
      const image = await send('Page.captureScreenshot', { format: 'jpeg', quality, fromSurface: true });
      bytes = Buffer.from(image.data, 'base64');
      if (bytes.length <= 360_000) break;
    }
    const file = resolve(shotDir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    process.stdout.write(`screenshot: ${file} ${bytes.length} bytes q=${quality}
`);
    if (bytes.length > 380_000) throw new Error(`${name} is ${bytes.length} bytes`);
  }
  async function expect(label, expression) {
    const got = await evalJs(expression);
    const bad = Object.keys(got).filter((k) => !got[k]);
    if (bad.length) throw new Error(`${label} failed: ${bad.join(', ')} ${JSON.stringify(got)}`);
  }

  await open(pageUrl);
  const boot = await evalJs('!!(window.RADAR && window.RADAR.rows && window.RADAR.all)');
  if (!boot) throw new Error('page has no radar data');

  // 1. Cover: default view, every filter off, sorted by rank, so the board starts at #1.
  await evalJs(`location.hash = ''`);
  await settle();
  await expect('board', `(() => {
    var d = window.RADAR, t = document.body.innerText, first = document.querySelector('table.board tbody tr td b');
    return {
      first: !!first && first.textContent === '1',
      all: document.querySelector('[data-verdict=""]').getAttribute('aria-pressed') === 'true',
      rows: document.querySelectorAll('table.board tbody tr.row').length === d.rows.length,
      recomputed: t.indexOf(d.rows.length + '/' + d.rows.length + ' values recomputed') >= 0,
      ledger: t.indexOf('ledger ' + d.counts.protocols + '/' + d.counts.protocols) >= 0,
      watch: t.indexOf('watchlist ' + d.watchlist.length + '/' + d.watchlist.length) >= 0,
      noFail: !document.querySelector('.check.no'),
      miss: t.indexOf(d.evidence.heldout.loo_median.toFixed(2) + '×') >= 0
    };
  })()`);
  await shot('1-board.jpg');

  // 2. Detail: the highest-ranked watchlist protocol.
  const slug = await evalJs('window.RADAR.rows.find((r) => r.watchlist).slug');
  await evalJs(`location.hash = '${slug}'`);
  await settle();
  await expect('detail', `(() => {
    var t = document.body.textContent;
    return {
      made: t.indexOf('How the figure is made') >= 0,
      recomputed: !!document.querySelector('.ivbox .check.ok'),
      peers: t.indexOf('Nearest priced peers') >= 0,
      scatter: !!document.querySelector('svg.chart .mark'),
      plan: document.querySelectorAll('.plan tbody tr').length >= 5
    };
  })()`);
  await shot('2-detail.jpg');

  // 3. Filtered: FARM, category Lending, sorted by net/hour, high to low.
  await evalJs(`location.hash = ''`);
  await settle();
  await evalJs(`document.querySelector('[data-verdict="FARM"]').click()`);
  await evalJs(`var c = document.getElementById('category'); c.value = 'Lending'; c.dispatchEvent(new Event('change'));`);
  await evalJs(`Array.from(document.querySelectorAll('.sort')).find((b) => b.textContent.indexOf('Net/hour') === 0).click()`);
  await settle();
  await expect('filtered', `(() => {
    var t = document.body.textContent, on = document.querySelector('.sort.on');
    var rows = document.querySelectorAll('table.board tbody tr.row').length;
    return {
      chips: document.querySelectorAll('.chip').length >= 3,
      count: t.indexOf(rows + ' of ' + window.RADAR.rows.length + ' rows') >= 0,
      arrow: !!on && on.textContent === 'Net/hour ▼',
      rows: rows >= 4,
      marginals: t.indexOf('Closest marginals') >= 0
    };
  })()`);
  await shot('3-filtered.jpg');
} finally {
  if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  chrome.kill('SIGKILL');
}
