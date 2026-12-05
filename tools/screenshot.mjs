// Dev-only. Captures the three dossier screenshots from a local main.ts output.
// Usage: node tools/screenshot.mjs out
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
  async function shot(name) {
    let quality = 95;
    let bytes = Buffer.alloc(0);
    for (; quality >= 72; quality -= 3) {
      const image = await send('Page.captureScreenshot', { format: 'jpeg', quality, fromSurface: true });
      bytes = Buffer.from(image.data, 'base64');
      if (bytes.length <= 340_000) break;
    }
    const file = resolve(shotDir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    process.stdout.write(`screenshot: ${file} ${bytes.length} bytes q=${quality}\n`);
    if (bytes.length > 400_000) throw new Error(`${name} is ${bytes.length} bytes`);
  }

  await open(pageUrl);
  const boot = await evalJs('({rows: !!(window.RADAR && window.RADAR.rows), text: document.body.innerText.slice(0, 80)})');
  if (!boot || !boot.rows) throw new Error(`page has no radar data: ${JSON.stringify(boot)}`);

  await evalJs(`document.querySelector('.back') && document.querySelector('.back').click()`);
  await delay(150);
  const boardOk = await evalJs(`(() => {
    var d = window.RADAR;
    var have = {};
    d.rows.forEach(function (r) { have[r.slug] = true; });
    var watch = 0;
    d.watchlist.forEach(function (s) { if (have[s]) watch += 1; });
    var text = document.body.innerText;
    return {
      tenk: document.querySelector('[data-dep="10000"]') && document.querySelector('[data-dep="10000"]').getAttribute('aria-pressed') === 'true',
      rank: document.querySelector('th.sorted .th-sort') && document.querySelector('th.sorted .th-sort').textContent.indexOf('Rank') === 0,
      evidence: text.indexOf('Watchlist ' + watch + '/' + d.watchlist.length) >= 0 && text.indexOf(d.rows.length + '/' + d.rows.length + ' recomputed') >= 0 && text.indexOf('Ledger ' + d.counts.protocols + '/' + d.counts.protocols) >= 0,
      rows: document.querySelectorAll('table.board tbody tr.row').length
    };
  })()`);
  if (!boardOk || !boardOk.tenk || !boardOk.rank || !boardOk.evidence || boardOk.rows < 6) {
    throw new Error('board default view failed: ' + JSON.stringify(boardOk));
  }
  await shot('1-board.jpg');

  await evalJs(`location.hash = 'metalx-swap'`);
  await delay(250);
  const detail = await evalJs(`({
    name: document.body.innerText.includes("MetalX"),
    farm: document.body.innerText.includes("FARM"),
    plan: document.body.innerText.includes("$10,000") || document.body.innerText.includes("$10.0k"),
    scatter: !!document.querySelector('svg.chart .mark'),
    axes: document.body.innerText.includes("TVL vs market cap")
  })`);
  if (!detail || !detail.name || !detail.farm || !detail.plan || !detail.scatter || !detail.axes) {
    throw new Error('detail view failed: ' + JSON.stringify(detail));
  }
  await shot('2-detail.jpg');

  await evalJs(`document.querySelector('.back') && document.querySelector('.back').click()`);
  await delay(120);
  await evalJs(`document.querySelector('[data-verdict="FARM"]').click()`);
  await delay(80);
  await evalJs(`
    var buttons = document.querySelectorAll('.th-sort');
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].textContent.indexOf('Net/hour') === 0) { buttons[i].click(); break; }
    }
  `);
  await delay(80);
  await evalJs(`document.querySelector('table.board tbody tr.row td.pick input').click()`);
  await delay(80);
  await evalJs(`document.querySelectorAll('table.board tbody tr.row td.pick input')[1].click()`);
  await delay(80);
  await evalJs(`document.querySelectorAll('table.board tbody tr.row td.pick input')[2].click()`);
  await delay(80);
  await evalJs(`document.querySelectorAll('table.board tbody tr.row .expand')[0].click()`);
  await delay(80);
  await evalJs(`document.querySelectorAll('table.board tbody tr.row .expand')[1].click()`);
  await delay(150);
  const filtered = await evalJs(`({
    chip: document.body.innerText.indexOf('FARM') >= 0 && document.body.innerText.indexOf('×') >= 0,
    count: document.body.innerText.indexOf('of 203') >= 0,
    arrow: !!(document.querySelector('th.sorted .th-sort') && /Net\\/hour/.test(document.querySelector('th.sorted .th-sort').textContent) && /[↑↓]/.test(document.querySelector('th.sorted .th-sort').textContent)),
    compare: !!(document.getElementById('compare') && document.querySelectorAll('.cmp thead th').length >= 3),
    steps: document.body.innerText.indexOf('All in:') >= 0 && document.querySelectorAll('table.board tbody tr.expanded').length === 2,
    tight: document.body.innerText.indexOf('All 758 protocols') < 0
  })`);
  if (!filtered || !filtered.chip || !filtered.count || !filtered.arrow || !filtered.compare || !filtered.steps || !filtered.tight) {
    throw new Error('filtered view failed: ' + JSON.stringify(filtered));
  }
  await shot('3-filtered.jpg');
} finally {
  if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  chrome.kill('SIGKILL');
}
