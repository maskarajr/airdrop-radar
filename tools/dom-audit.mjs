// Dev-only audit for the r8 page: geometry, parity, accounting and the plan oracle.
// Usage: node tools/dom-audit.mjs <out> <snapshot.json>
// Never imported by main.ts. Uses the system Chrome over the local DevTools port.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { applyState, waitReady } from './states.mjs';

const outDir = resolve(process.argv[2] || 'out');
const snapPath = process.argv[3] || '';
if (!snapPath) throw new Error('snapshot path required');
const pageUrl = pathToFileURL(resolve(outDir, 'dashboard/index.html')).href;
const chromeBin = process.env.CHROME || 'google-chrome';
const port = Number(process.env.AUDIT_PORT || 9335);

const CLIP = `(() => {
  var sels = ['td', 'th', 'button', '.pill', '.mini', '.chip', '.tabs button', '.cmp td', '.panel', '.legend li', '.stat .n', '.stat .k', '.stat .s'];
  var bad = [];
  sels.forEach(function (sel) {
    document.querySelectorAll(sel).forEach(function (el) {
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
        var text = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 70);
        if (bad.length < 10) bad.push(sel + ' ' + el.scrollWidth + '>' + el.clientWidth + ' h ' + el.scrollHeight + '>' + el.clientHeight + ' ' + text);
      }
    });
  });
  return { n: bad.length, bad: bad };
})()`;

const OVERFLOW = `document.documentElement.scrollWidth > document.documentElement.clientWidth + 1`;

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
  var rects = [], node, id = 0;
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
      if (w > 1 && h > 1 && bad.length < 5) bad.push(rects[a].t + ' | ' + rects[b].t);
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

const PARITY = `(() => {
  var R = window.RadarModel, DATA = window.RADAR;
  if (!R) return { missing: true };
  var by = {};
  DATA.protocols.forEach(function (p) { by[p.slug] = p; });
  var fit = R.fitValue(DATA.protocols);
  var model = R.finalOdds(DATA.protocols, DATA.odds.kept);
  var ok = 0, canon = [];
  DATA.rows.forEach(function (row) {
    var got = R.impliedOf(fit, model, by[row.slug], DATA.median_change_7d);
    if (got.implied === row.implied_value_usd) ok += 1;
    canon.push({ slug: row.slug, rank: row.rank, implied_value_usd: got.implied });
  });
  var seal = R.sealOf(canon);
  var chip = document.querySelector('.seal-chip');
  var refit = document.querySelector('.refit-chip');
  var ledgerSum = 0;
  DATA.ledger.forEach(function (s) { ledgerSum += s.count; });
  var cards = {};
  ['value','range','brier','terms','farm','watch'].forEach(function (k) {
    var el = document.querySelector('.stat-' + k + ' .n');
    cards[k] = el ? el.textContent : '';
  });
  function times(n) { return n.toFixed(2) + '×'; }
  var farm = 0;
  DATA.rows.forEach(function (row) {
    var drop = row.implied_value_usd * 0.07 * DATA.default_deposit_usd / (row.tvl_usd + DATA.default_deposit_usd);
    var fee = DATA.default_deposit_usd * row.fee_rate;
    var charge = DATA.default_deposit_usd * 0.04 * row.hold_days / 365;
    var net = drop - row.gas_total_usd - fee - charge;
    var perHour = row.work_minutes > 0 ? net / (row.work_minutes / 60) : 0;
    if (net > 0 && perHour >= 25) farm += 1;
  });
  return {
    missing: false, ok: ok, total: DATA.rows.length, seal: seal, board: DATA.seal,
    sealChip: !!(chip && chip.textContent.indexOf(seal) >= 0 && chip.textContent.indexOf('= board') >= 0),
    refitChip: !!(refit && refit.textContent.indexOf(ok + ' of ' + DATA.rows.length) >= 0),
    ledgerSum: ledgerSum, protocols: DATA.counts.protocols,
    cards: cards,
    valueCard: cards.value === times(DATA.value.loo_median),
    rangeCard: cards.range === Math.round(DATA.value.coverage.loo25 * 100) + '% · ' + Math.round(DATA.value.coverage.loo10 * 100) + '%',
    brierCard: cards.brier === DATA.odds.brier.all.new.toFixed(3),
    termsCard: cards.terms === DATA.value.kept.length + '/' + DATA.value.tried + ' · ' + DATA.odds.kept.length + '/4',
    farmCard: cards.farm === String(farm),
    watchCard: cards.watch === DATA.counts.watchlist_on_board + '/' + DATA.counts.watchlist,
  };
})()`;

const DETAIL = `(() => {
  var text = document.body.innerText;
  return {
    chain: text.indexOf('How the figure is made') >= 0 && text.indexOf('Value if it launches') >= 0,
    range: text.indexOf('80 residual-resample draws, no refit, odds held fixed') >= 0,
    peers: text.indexOf('Nearest priced peers') >= 0 && text.indexOf('vs model') >= 0,
    grid: text.indexOf('Verdict at this deposit and drop share') >= 0,
    steps: document.querySelectorAll('.steps .step').length >= 4,
  };
})()`;

const FILTER = `(() => {
  var sorted = document.querySelector('th.sorted .th-sort');
  var farm = document.querySelector('[data-verdict="FARM"]');
  var box = document.querySelector('.compare');
  var table = box && box.querySelector('table');
  return {
    farm: !!(farm && farm.getAttribute('aria-pressed') === 'true'),
    sorted: !!(sorted && sorted.textContent.indexOf('Net/hour') === 0 && /[↑↓]/.test(sorted.textContent)),
    rows: document.querySelectorAll('table.board tbody tr.row').length,
    expanded: document.querySelectorAll('table.board tbody tr.expanded').length,
    compare: document.querySelectorAll('table.board tbody tr.row td.pick input:checked').length,
    cmpW: box ? Math.round(box.getBoundingClientRect().width) : 0,
    slack: box && table ? Math.round(box.getBoundingClientRect().width - table.getBoundingClientRect().width) : 999,
  };
})()`;

const EVIDENCE = `(() => {
  var text = document.body.innerText;
  return {
    reliability: text.indexOf('reliability') >= 0,
    record: text.indexOf('record behind the odds') >= 0,
    ece: text.indexOf('ECE') >= 0,
    caveats: text.indexOf('Caveats') >= 0,
    terms: text.indexOf('value terms') >= 0 && text.indexOf('odds terms') >= 0,
  };
})()`;

let ws;
let failed = 0;
function report(name, ok, detail) {
  process.stdout.write(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}\n`);
  if (!ok) failed += 1;
}

const chrome = spawn(chromeBin, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=1',
  `--remote-debugging-port=${port}`, '--window-size=1440,1440', 'about:blank',
], { stdio: 'ignore' });

try {
  let version;
  for (let i = 0; i < 50; i++) {
    try { version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()); break; } catch { await delay(100); }
  }
  if (!version) throw new Error('Chrome DevTools port did not open');
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('Chrome opened no page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, reject) => { ws.addEventListener('open', done); ws.addEventListener('error', reject); });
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
    return new Promise((done, reject) => { pending.set(id, { resolve: done, reject }); ws.send(JSON.stringify({ id, method, params })); });
  }
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1440, deviceScaleFactor: 1, mobile: false });
  async function evalJs(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'page script failed');
    return result.result?.value;
  }

  await send('Page.navigate', { url: pageUrl });
  await delay(400);
  const boot = await evalJs('!!(window.RADAR && window.RADAR.rows)');
  report('boot-data', boot === true, String(boot));
  const ready = await waitReady(evalJs, delay);
  report('radar-ready', ready === true, String(ready));

  const parity = await evalJs(PARITY).catch((err) => ({ missing: true, error: String(err) }));
  const cards = parity && parity.cards ? parity.cards : {};
  report('radar-model', !!parity && parity.missing === false, parity && parity.error ? parity.error : '');
  report('refit-parity', !!parity && typeof parity.ok === 'number' && parity.ok === parity.total && parity.total > 0, parity ? `${parity.ok}/${parity.total}` : 'missing');
  report('seal', !!parity && parity.seal === parity.board && parity.sealChip === true, parity ? `${parity.seal} vs ${parity.board}` : 'missing');
  report('refit-chip', !!parity && parity.refitChip === true, parity ? `${parity.ok} of ${parity.total}` : 'missing');
  report('accounting', !!parity && typeof parity.ledgerSum === 'number' && parity.ledgerSum === parity.protocols, parity ? `${parity.ledgerSum}/${parity.protocols}` : 'missing');
  report('stat-value', !!parity && parity.valueCard === true, cards.value || '');
  report('stat-range', !!parity && parity.rangeCard === true, cards.range || '');
  report('stat-brier', !!parity && parity.brierCard === true, cards.brier || '');
  report('stat-terms', !!parity && parity.termsCard === true, cards.terms || '');
  report('stat-farm', !!parity && parity.farmCard === true, cards.farm || '');
  report('stat-watch', !!parity && parity.watchCard === true, cards.watch || '');

  await applyState('board', evalJs, delay);
  const geom = await evalJs(GEOM);
  report('first-row', geom.top <= 820, String(geom.top));
  report('full-rows', geom.full >= 13, String(geom.full));
  for (const name of ['board', 'detail', 'filtered', 'evidence']) {
    await applyState(name, evalJs, delay);
    const clip = await evalJs(CLIP);
    report('clip-' + name, clip.n === 0, clip.bad.join(' | '));
    const overlap = await evalJs(OVERLAP);
    report('overlap-' + name, overlap.length === 0, overlap.join(' || '));
    report('overflow-' + name, !(await evalJs(OVERFLOW)), '');
    if (name === 'detail') {
      const gaps = await evalJs(GAPS);
      report('panel-gap', gaps.length === 0, gaps.join(' | '));
      const d = await evalJs(DETAIL);
      report('detail-figure', d.chain && d.range, JSON.stringify(d));
      report('detail-peers', d.peers && d.grid, JSON.stringify(d));
      report('detail-steps', d.steps, String(d.steps));
    }
    if (name === 'filtered') {
      const f = await evalJs(FILTER);
      report('filter-farm', f.farm && f.sorted, JSON.stringify(f));
      report('filter-compare', f.compare === 3 && f.expanded === 1, JSON.stringify(f));
      report('filter-rows', f.rows >= 6, String(f.rows));
      report('filter-width', f.cmpW > 0 && f.cmpW <= 760 && f.slack <= 40, JSON.stringify(f));
    }
    if (name === 'evidence') {
      const e = await evalJs(EVIDENCE);
      report('evidence-tables', e.reliability && e.record && e.ece && e.caveats && e.terms, JSON.stringify(e));
    }
  }

  // Plan dollars: build the steps from lib and compare the expanded board row.
  {
    const { buildFarmSteps } = await import('../lib/model.ts');
    const snapshot = JSON.parse(readFileSync(snapPath, 'utf8'));
    const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
    await applyState('board', evalJs, delay);
    await evalJs(`var all = document.querySelector('[data-verdict=""]'); if (all && all.getAttribute('aria-pressed') !== 'true') all.click();`);
    await delay(60);
    let dollarOk = true;
    let dollarDetail = '';
    for (const capital of [1000, 10000]) {
      await evalJs(`document.querySelector('[data-dep="${capital}"]').click()`);
      await delay(50);
      const sample = await evalJs(`window.RADAR.rows.slice(0, 6).map(function (r) { return { slug: r.slug, age: r.age_days, name: r.name }; })`);
      for (const row of sample) {
        const protocol = bySlug.get(row.slug);
        if (!protocol) { dollarOk = false; dollarDetail = `missing ${row.slug}`; break; }
        const built = buildFarmSteps(protocol, row.age, capital);
        const rendered = await evalJs(`(() => {
          var want = ${JSON.stringify(row.name)};
          function findRow() { var tr = null; document.querySelectorAll('table.board tbody tr.row').forEach(function (el) { var b = el.querySelector('.name-btn'); if (b && b.textContent === want) tr = el; }); return tr; }
          var tr = findRow();
          if (!tr) return null;
          var next = tr.nextElementSibling;
          if (!next || !next.classList.contains('expanded')) { tr.querySelector('.expand').click(); tr = findRow(); next = tr && tr.nextElementSibling; }
          if (!next) return null;
          var bits = []; next.querySelectorAll('.step').forEach(function (s) { bits.push(s.innerText); });
          tr.querySelector('.expand').click();
          return bits.join('\\n');
        })()`);
        if (!rendered) { dollarOk = false; dollarDetail = `no row ${row.slug}`; break; }
        for (const step of built) {
          if (!rendered.includes(step.act) || !rendered.includes(step.cost) || !rendered.includes(step.time)) {
            dollarOk = false; dollarDetail = `${row.slug} @${capital} missing ${step.role}`; break;
          }
        }
        if (!dollarOk) break;
      }
      if (!dollarOk) break;
    }
    report('plan-dollars', dollarOk, dollarDetail || '6 rows x 2 deposits');
  }
} catch (err) {
  report('audit', false, err instanceof Error ? err.message : String(err));
} finally {
  if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  chrome.kill('SIGKILL');
}
process.exit(failed === 0 ? 0 : 1);
