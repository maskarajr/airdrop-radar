// Dev-only. Captures the three dossier screenshots from a local main.ts output.
// Usage: node tools/screenshot.mjs out
// Never imported by main.ts. Uses the system Chrome over the local DevTools port.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { applyState, boardAssert, detailAssert, evidenceAssert, filterAssert, waitReady } from './states.mjs';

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
  for (let i = 0; i < 60; i++) {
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1440, deviceScaleFactor: 1, mobile: false });

  async function open(url) {
    await send('Page.navigate', { url });
    await delay(300);
  }
  async function evalJs(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'page script failed');
    return result.result?.value;
  }
  async function shot(name) {
    let quality = 95;
    let bytes = Buffer.alloc(0);
    for (; quality >= 72; quality -= 1) {
      const image = await send('Page.captureScreenshot', { format: 'jpeg', quality, fromSurface: true });
      bytes = Buffer.from(image.data, 'base64');
      if (bytes.length <= 340_000) break;
    }
    const file = resolve(shotDir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    process.stdout.write(`screenshot: ${file} ${bytes.length} bytes q=${quality}\n`);
    if (bytes.length > 340_000 || bytes.length < 300_000) throw new Error(`${name} is ${bytes.length} bytes`);
  }

  await open(pageUrl);
  const boot = await evalJs('({rows: !!(window.RADAR && window.RADAR.rows), text: document.body.innerText.slice(0, 80)})');
  if (!boot || !boot.rows) throw new Error(`page has no radar data: ${JSON.stringify(boot)}`);
  if (!(await waitReady(evalJs, delay))) throw new Error('page never set RADAR_READY');

  await applyState('board', evalJs, delay);
  const boardOk = await evalJs(boardAssert);
  const boardPass = boardOk && Object.keys(boardOk).every((k) => boardOk[k] === true || typeof boardOk[k] === 'number');
  if (!boardPass || !boardOk.minRows || !boardOk.refit || !boardOk.seal || !boardOk.account || !boardOk.firstTop || boardOk.firstTop > 820) {
    throw new Error('board default view failed: ' + JSON.stringify(boardOk));
  }
  await shot('1-board.jpg');

  await applyState('detail', evalJs, delay);
  const detail = await evalJs(detailAssert);
  if (!detail || !detail.name || !detail.chain || !detail.range || !detail.peers || !detail.grid || !detail.steps || !detail.noOverflow) {
    throw new Error('detail view failed: ' + JSON.stringify(detail));
  }
  await shot('2-detail.jpg');

  await applyState('filtered', evalJs, delay);
  const filtered = await evalJs(filterAssert);
  if (!filtered || !filtered.farm || !filtered.sorted || filtered.rows < 6 || filtered.expanded !== 1 || filtered.compare !== 3 || filtered.cmpW <= 0 || filtered.cmpW > 760 || filtered.slack > 40 || !filtered.noOverflow) {
    throw new Error('filtered view failed: ' + JSON.stringify(filtered));
  }
  await shot('3-filtered.jpg');

  await applyState('evidence', evalJs, delay);
  const ev = await evalJs(evidenceAssert);
  if (!ev || !ev.reliability || !ev.record || !ev.ece || !ev.caveats || !ev.terms) throw new Error('evidence view failed: ' + JSON.stringify(ev));
} finally {
  if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  chrome.kill('SIGKILL');
}
