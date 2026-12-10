// Dev-only. Clip audit plus a farm-step dollar oracle against a local main.ts output.
// Usage: node tools/dom-audit.mjs out
// Never imported by main.ts. Uses the system Chrome over the local DevTools port.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { applyState } from './states.mjs';

const snapPath = process.argv[3] || '';
if (!snapPath) throw new Error('snapshot path required');
const outDir = resolve(process.argv[2] || 'out');
const pageUrl = pathToFileURL(resolve(outDir, 'dashboard/index.html')).href;
const chromeBin = process.env.CHROME || 'google-chrome';
const port = 9335;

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

const CLIP = `(() => {
  var sels = ['td', 'th', 'button', '.pill', '.mini', '.chip', '.tabs button', '.cmp td', '.ladder li', '.panel', '.next-row button', '.legend li'];
  var bad = [];
  sels.forEach(function (sel) {
    document.querySelectorAll(sel).forEach(function (el) {
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
        var text = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
        if (bad.length < 12) bad.push(sel + ' ' + el.scrollWidth + '>' + el.clientWidth + ' h ' + el.scrollHeight + '>' + el.clientHeight + ' ' + text);
      }
    });
  });
  return { n: bad.length, bad: bad };
})()`;

const GEOM = `(() => {
  var row = document.querySelector('table.board tbody tr.row');
  var top = row ? row.getBoundingClientRect().top : 9999;
  var full = 0;
  document.querySelectorAll('table.board tbody tr.row').forEach(function (tr) {
    var r = tr.getBoundingClientRect();
    if (r.top >= -0.5 && r.bottom <= 1440.5 && r.height > 8) full += 1;
  });
  return { top: Math.round(top), full: full };
})()`;

const OVERLAP = `(() => {
  var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  var rects = [];
  var node;
  var id = 0;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    id += 1;
    var range = document.createRange();
    range.selectNodeContents(node);
    var list = range.getClientRects();
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.width < 1 || r.height < 1) continue;
      rects.push({ id: id, r: r, t: node.nodeValue.trim().slice(0, 24) });
    }
  }
  var bad = [];
  for (var a = 0; a < rects.length; a++) {
    for (var b = a + 1; b < rects.length; b++) {
      if (rects[a].id === rects[b].id) continue;
      var A = rects[a].r, B = rects[b].r;
      var w = Math.min(A.right, B.right) - Math.max(A.left, B.left);
      var h = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
      if (w > 1 && h > 1 && bad.length < 6) bad.push(rects[a].t + ' | ' + rects[b].t);
    }
  }
  return bad;
})()`;

const GAPS = `(() => {
  var bad = [];
  document.querySelectorAll('.panel').forEach(function (panel) {
    var last = panel.lastElementChild;
    if (!last) return;
    var gap = panel.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
    if (gap > 60) {
      var title = panel.querySelector('h2, h3');
      bad.push(Math.round(gap) + ' ' + (title ? title.textContent : panel.className).slice(0, 40));
    }
  });
  return bad;
})()`;

// Each multiplier shows three significant digits; its data element retains the model factor.
function reconcileRunningFigure() {
  const slug = decodeURIComponent(location.hash.slice(1));
  const row = window.RADAR.rows.find(r => r.slug === slug);
  const lines = [...document.querySelectorAll('.build-up tbody tr')];
  if (!row || lines.length !== 5 || document.querySelector('.detail h2')?.textContent !== row.name) return null;
  const dollars = line => Number(line.cells[2].textContent.replace(/[$,]/g, ''));
  let product = dollars(lines[0]);
  if (product !== row.tvl_usd || dollars(lines[2]) !== row.launch_value_usd) return null;
  const factors = [Math.exp(row.log_implied) / row.tvl_usd, row.carry, row.p_token];
  for (const [i, expected] of factors.entries()) {
    const line = lines[i + 1];
    const factor = line.cells[1].querySelector('data');
    if (!factor || Number(factor.value) !== expected || factor.textContent !== '×' + expected.toPrecision(3)) return null;
    product *= Number(factor.value);
    if (Math.round(product) !== dollars(line)) return null;
  }
  return Math.round(product) === row.implied_value_usd && dollars(lines[4]) === row.implied_value_usd ? slug : null;
}

let ws;
let failed = 0;
function report(name, ok, detail) {
  process.stdout.write(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}\n`);
  if (!ok) failed += 1;
}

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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1440, deviceScaleFactor: 1, mobile: false });
  async function evalJs(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'page script failed');
    return result.result?.value;
  }
  async function open(url) {
    await send('Page.navigate', { url });
    await delay(400);
  }

  await open(pageUrl);
  const boot = await evalJs('!!(window.RADAR && window.RADAR.rows)');
  if (!boot) throw new Error('page has no radar data');

  for (const name of ['board', 'detail', 'filtered', 'comps', 'evidence']) {
    await applyState(name, evalJs, delay);
    const clip = await evalJs(CLIP);
    report('clip-' + name, clip.n === 0, clip.bad.join(' | '));
    const overlap = await evalJs(OVERLAP);
    report('overlap-' + name, overlap.length === 0, overlap.join(' || '));
    if (name === 'board') {
      const geom = await evalJs(GEOM);
      report('first-row', geom.top <= 700, String(geom.top));
      report('rows-16', geom.full >= 16, String(geom.full));
    }
    if (name === 'detail') {
      const gaps = await evalJs(GAPS);
      report('panel-gap', gaps.length === 0, gaps.join(' | '));
      const bounds = await evalJs(`['.build-up', '.peer-prices', '.farm-plan', '.sensitivity', '.break-evens', '.stop-adding', 'svg.chart', '.scenarios'].map(sel => {
        const el = document.querySelector(sel);
        if (!el) return { sel, visible: false };
        const rect = (el.matches('table, svg') ? el.closest('.panel') : el).getBoundingClientRect();
        const bottom = rect.bottom + scrollY;
        return { sel, bottom, visible: rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && bottom <= innerHeight };
      })`);
      report('shot-2-bounds', bounds.every(b => b.visible), bounds.map(b => `${b.sel} ${b.bottom?.toFixed(1) ?? 'missing'}`).join(' · '));
      const peers = await evalJs(`(() => {
        const e = window.RADAR.evidence;
        const misses = e.scatter.map(p => Math.max(p.heldout_cap_usd / p.mcap, p.mcap / p.heldout_cap_usd)).sort((a, b) => a - b);
        const mid = (misses.length - 1) / 2;
        const median = (misses[Math.floor(mid)] + misses[Math.ceil(mid)]) / 2;
        return { n: misses.length, median, match: misses.length === window.RADAR.comparables.length && misses.every(Number.isFinite) && Number(median.toFixed(4)) === e.heldout.loo_median };
      })()`);
      report('peer-loo', peers.match, `${peers.n} priced comps, median ${peers.median.toFixed(4)}×`);
      if (process.argv.includes('--detail-text')) process.stdout.write((await evalJs(`document.querySelector('.detail-stack').innerText`)) + '\n');
    }
    if (name === 'filtered') {
      const expanded = await evalJs(`document.querySelectorAll('table.board tbody tr.expanded').length`);
      report('expanded-count', expanded === 1, String(expanded));
    }
  }

  {
    const { buildFarmSteps } = await import('../lib/model.ts');
    const snapshot = JSON.parse(readFileSync(snapPath, 'utf8'));
    const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
    await applyState('board', evalJs, delay);
    const ready = await evalJs(`!!document.getElementById('reset') && !!document.querySelector('[data-verdict=""]')`);
    if (!ready) {
      report('dollars', false, 'no reset');
    } else {
    await evalJs(`document.getElementById('reset').click()`);
    await delay(80);
    await evalJs(`var all = document.querySelector('[data-verdict=""]'); if (all && all.getAttribute('aria-pressed') !== 'true') all.click();`);
    await delay(80);
    const sample = await evalJs(`window.RADAR.rows.slice(0, 20).map(function (r) { return { slug: r.slug, age: r.age_days, name: r.name }; })`);
    let dollarOk = true;
    let dollarDetail = `${sample.length} rows`;
    for (const capital of [1000, 10000]) {
      await evalJs(`document.querySelector('[data-dep="${capital}"]').click()`);
      await delay(50);
      for (const row of sample) {
        const protocol = bySlug.get(row.slug);
        if (!protocol) { dollarOk = false; dollarDetail = `missing ${row.slug}`; break; }
        const built = buildFarmSteps(protocol, row.age, capital);
        const rendered = await evalJs(`(() => {
          var want = ${JSON.stringify(row.name)};
          function findRow() {
            var tr = null;
            document.querySelectorAll('table.board tbody tr.row').forEach(function (el) {
              var btn = el.querySelector('.name-btn');
              if (btn && btn.textContent === want) tr = el;
            });
            return tr;
          }
          var tr = findRow();
          if (!tr) return null;
          var next = tr.nextElementSibling;
          if (!next || !next.classList.contains('expanded')) {
            tr.querySelector('.expand').click();
            tr = findRow();
            next = tr && tr.nextElementSibling;
          }
          if (!next) return null;
          var bits = [];
          next.querySelectorAll('.step').forEach(function (step) { bits.push(step.innerText); });
          tr.querySelector('.expand').click();
          return bits.join('\\n');
        })()`);
        if (!rendered) { dollarOk = false; dollarDetail = `no row ${row.slug}`; break; }
        for (const step of built) {
          if (!rendered.includes(step.act) || !rendered.includes(step.cost) || !rendered.includes(step.time)) {
            dollarOk = false;
            dollarDetail = `${row.slug} @${capital} missing ${step.role}`;
            break;
          }
        }
        if (!dollarOk) break;
      }
      if (!dollarOk) break;
    }
    report('dollars', dollarOk, dollarDetail);
    }
    await evalJs(`location.hash = 'metalx-swap'`);
    await delay(200);
    const recorded = await evalJs(`(() => {
      var DATA = window.RADAR;
      var row = DATA.rows.filter(function (r) { return r.slug === 'metalx-swap'; })[0];
      var CELLS = {};
      DATA.evidence.odds_cells.forEach(function (cell) { CELLS[cell.key] = cell; });
      function yearBand(age) { if (age === null || age === undefined) return 'unknown'; if (age < 365) return 'under-1y'; if (age < 730) return '1y'; if (age < 1095) return '2y'; return '3y-plus'; }
      function growthBand(change) { if (change === null || change === undefined || !isFinite(change)) return 'missing'; if (change <= -10) return 'down'; if (change < 10) return 'flat'; return 'up'; }
      function tvlBand(tvl) { if (tvl < 100000000) return '50-100m'; if (tvl < 250000000) return '100-250m'; if (tvl < 1000000000) return '250m-1b'; return 'over-1b'; }
      function carryOf(change, median) { if (change === null || change === undefined || !isFinite(change)) return 1; var excess = (change - median) / 100; if (excess > 0.25) excess = 0.25; if (excess < -0.25) excess = -0.25; return 1 + excess; }
      function cellRate(key, parent) { var cell = CELLS[key]; var k = cell ? cell.k : 0; var n = cell ? cell.n : 0; return (k + 8 * parent) / (n + 8); }
      function oddsOf(age, change, tvl, category) { var y = yearBand(age); var g = growthBand(change); var t = tvlBand(tvl); var base = DATA.evidence.odds_base; var p = cellRate('c:' + category + '|' + y + '|' + g + '|' + t, cellRate('ygt:' + y + '|' + g + '|' + t, cellRate('yg:' + y + '|' + g, cellRate('y:' + y, base)))); return Math.round(p * 1e6) / 1e6; }
      function impliedValue(tvl, change7d, ageDays, category) { var e = DATA.evidence; var log = e.beta[0] + e.beta[1] * (Math.log(tvl) - e.center_log_tvl); var n = Math.round(Math.exp(log) * carryOf(change7d, DATA.median_change_7d) * oddsOf(ageDays, change7d, tvl, category)); if (!isFinite(n) || n < 1) return 1; if (n > 1e14) return 1e14; return n; }
      function money(n) { var sign = n < 0 ? '−' : ''; var v = Math.abs(n); var body; if (v >= 1e9) body = (v / 1e9).toFixed(2) + 'B'; else if (v >= 1e6) body = (v / 1e6).toFixed(2) + 'M'; else if (v >= 1e3) body = (v / 1e3).toFixed(v >= 1e4 ? 1 : 2) + 'k'; else if (v >= 100) body = String(Math.round(v)); else body = v.toFixed(2); return sign + '$' + body; }
      var again = impliedValue(row.tvl_usd, row.change_7d, row.age_days, row.category);
      var cell = document.querySelector('tr.as-recorded td.num').textContent;
      var shown = money(row.implied_value_usd);
      return { cell: cell, shown: shown, again: money(again), match: cell === shown && again === row.implied_value_usd };
    })()`);
    report('as-recorded', !!(recorded && recorded.match), recorded ? `${recorded.cell} vs ${recorded.shown} vs ${recorded.again}` : 'missing');
  }

  const slugs = await evalJs('window.RADAR.rows.map(r => r.slug)');
  const mismatches = [];
  for (const slug of slugs) {
    await send('Page.navigate', { url: pageUrl + '#' + encodeURIComponent(slug) });
    const result = await send('Runtime.evaluate', {
      expression: `new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done((${reconcileRunningFigure})()))))`,
      awaitPromise: true, returnByValue: true,
    });
    if (result.result?.value !== slug) mismatches.push(slug);
  }
  report('running-products', mismatches.length === 0, `${slugs.length - mismatches.length}/${slugs.length} rows` + (mismatches.length ? ': ' + mismatches.join(', ') : ''));
} finally {
  if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  chrome.kill('SIGKILL');
}
process.exit(failed === 0 ? 0 : 1);
