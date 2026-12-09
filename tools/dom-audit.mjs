// Dev-only. Clip audit plus a farm-step dollar oracle against a local main.ts output.
// Usage: node tools/dom-audit.mjs out /path/to/snapshot.json
// Never imported by main.ts. Uses the system Chrome over the local DevTools port.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { buildFarmSteps, isOddsEligible, isPreToken } from '../lib/model.ts';
import { applyState, boardAssert, farmAssert, filterAssert, openView, waitForView } from './states.mjs';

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

// Read the cost and time printed on each selectable plan, independently of the plan builder.
function planBudgets() {
  const d = window.RADAR;
  const rules = d.settings;
  const cents = amount => Math.round(amount * 100);
  let plans = 0, shortest = Infinity, longest = 0;
  for (const row of d.rows) {
    for (const deposit of rules.deposits_usd) {
      const steps = d.plans[row.slug][deposit];
      const where = `${row.slug} at $${deposit}`;
      if (steps.length < 6 || steps.length > 10 || steps.length !== row.farm_steps.length) return { error: `${where}: step count` };
      if (steps[0].role !== 'safety' || !/use a fresh wallet/i.test(steps[0].act) ||
          !steps.some(s => /never pay to claim/i.test(s.act))) return { error: `${where}: missing wallet or claim check` };
      let gas = 0, minutes = 0;
      for (const step of steps) {
        const line = `${step.day}: ${step.act} Cost: ${step.cost}. Time: ${step.time}.`;
        shortest = Math.min(shortest, line.length);
        longest = Math.max(longest, line.length);
        if (!/^Days? \d/.test(step.day) || !step.cost || !step.time || line.length < rules.min_step_chars || line.length > rules.max_step_chars) {
          return { error: `${where}: ${step.role} format` };
        }
        const tx = step.cost.match(/\$([\d.]+) gas/);
        if (tx) gas += cents(Number(tx[1]));
        if (['safety', 'verify', 'mid', 'weekly', 'exit', 'log'].includes(step.role) && step.cost !== '$0') return { error: `${where}: paid read` };
        if (step.role === 'hold') {
          const cost = step.cost.match(/^\$([\d,]+) held; \$([\d.]+) fees \+ \$([\d.]+) T-bill$/);
          if (!cost || Number(cost[1].replaceAll(',', '')) !== deposit || cents(Number(cost[2])) !== cents(deposit * row.fee_rate) ||
              cents(Number(cost[3])) !== cents(deposit * rules.capital_apr * row.hold_days / rules.days_per_year)) {
            return { error: `${where}: holding budget` };
          }
        } else if (step.role === 'weekly') {
          const repeat = step.time.match(/^(\d+) minutes? a week for (\d+) weeks$/);
          if (!repeat) return { error: `${where}: weekly time` };
          minutes += Number(repeat[1]) * Number(repeat[2]);
        } else if (!step.time.startsWith('included in ')) {
          minutes += Number.parseInt(step.time, 10);
        }
      }
      if (gas !== cents(row.gas_total_usd) || minutes !== row.work_minutes) return { error: `${where}: ${gas} cents, ${minutes} minutes` };
      plans++;
    }
  }
  return { detail: `${plans} plans, ${shortest}–${longest} characters; gas, fees, T-bill and active minutes` };
}

function growthBoundaries() {
  const cases = [
    [-999.001, '<-999%'], [-999, '-999.0%'], [-998.9, '-998.9%'],
    [998.9, '+998.9%'], [999, '+999.0%'], [999.001, '>999%'], [0, '0.0%'], [null, '—'],
  ];
  const sample = window.RADAR.rows.slice(0, cases.length);
  const original = sample.map(r => r.change_7d);
  try {
    sample.forEach((r, i) => { r.change_7d = cases[i][0]; });
    document.getElementById('reset').click();
    const rows = document.querySelectorAll('table.board tr.row');
    return cases.every(([value, label], i) => {
      const cell = rows[sample[i].rank - 1].cells[6];
      const title = value === null ? null : (value > 0 ? '+' : '') + value + '%';
      return cell.textContent === label && cell.getAttribute('title') === title;
    });
  } finally {
    sample.forEach((r, i) => { r.change_7d = original[i]; });
    document.getElementById('reset').click();
  }
}

function tvlBandFilter() {
  for (const [label, min, max] of [['Under $50M', 0, 50e6], ['$50–100M', 50e6, 100e6]]) {
    const select = document.getElementById('band');
    select.value = label;
    if (select.value !== label) return `missing ${label}`;
    select.dispatchEvent(new Event('change'));
    const ranks = Array.from(document.querySelectorAll('table.board tr.row'), tr => Number(tr.cells[1].firstChild.textContent));
    const expected = window.RADAR.rows.filter(r => r.tvl_usd >= min && r.tvl_usd < max).map(r => r.rank);
    if (ranks.join() !== expected.join()) return `${label}: expected ${expected.length} rows, got ${ranks.length}`;
  }
  return '';
}

let ws;

async function exportedView() {
  // Intercept only the download navigation; read the actual Blob made by the export button.
  const original = HTMLAnchorElement.prototype.click;
  let contents;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download === 'board.csv') contents = fetch(this.href).then(r => r.text());
  };
  try {
    document.getElementById('export-csv').click();
    const ranks = Array.from(document.querySelectorAll('table.board tbody tr.row'), r => Number(r.cells[1].firstElementChild.textContent));
    return { csv: await contents, ranks };
  } finally {
    HTMLAnchorElement.prototype.click = original;
  }
}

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
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  }
  async function open(url) {
    await send('Page.navigate', { url });
    await waitForView(evalJs, '');
  }

  await open(pageUrl);
  const boot = await evalJs('!!(window.RADAR && window.RADAR.rows)');
  if (!boot) throw new Error('page has no radar data');

  const csvLines = readFileSync(resolve(outDir, 'board.csv'), 'utf8').trimEnd().split('\n');
  for (const name of ['board', 'farm', 'detail', 'filtered', 'comps', 'evidence']) {
    await applyState(name, evalJs);
    const clip = await evalJs(CLIP);
    report('clip-' + name, clip.n === 0, clip.bad.join(' | '));
    const overlap = await evalJs(OVERLAP);
    report('overlap-' + name, overlap.length === 0, overlap.join(' || '));
    if (name === 'board' || name === 'filtered') {
      const view = await evalJs(`(${exportedView})()`);
      const expected = [csvLines[0], ...view.ranks.map(rank => csvLines[rank]), ''].join('\n');
      report('csv-' + name, !!view.csv && view.csv === expected, `${view.ranks.length} rows in screen order, including economics`);
    }
    if (name === 'farm') report('farm-cover', await evalJs(farmAssert), 'five stats and only FARM rows');
    if (name === 'board') {
      const cover = await evalJs(boardAssert);
      report('default-view', Object.values(cover).every(Boolean), 'rank, caption, verdict tally and integrity');
      const extremes = await evalJs(`(() => {
        const rows = document.querySelectorAll('table.board tbody tr.row');
        return window.RADAR.rows.filter(r => Math.abs(r.change_7d) > 999).every(r => {
          const cell = rows[r.rank - 1].cells[6];
          return cell.textContent === (r.change_7d > 0 ? '>999%' : '<-999%') && parseFloat(cell.title) === r.change_7d;
        });
      })()`);
      report('extreme-growth', extremes, 'capped board label, full snapshot value in tooltip');
      report('growth-boundaries', await evalJs(`(${growthBoundaries})()`), 'labels and tooltips below, at and beyond ±999%');
      const budgets = await evalJs(`(${planBudgets})()`);
      report('plan-budgets', !budgets.error, budgets.error || budgets.detail);
      const geom = await evalJs(GEOM);
      report('first-row', geom.top <= 700, String(geom.top));
      report('rows-20', geom.full >= 20, String(geom.full));
      const bandError = await evalJs(`(${tvlBandFilter})()`);
      report('tvl-band-filter', !bandError, bandError || 'under $50M and $50–100M match the board ranks');
    }
    if (name === 'detail') {
      const gaps = await evalJs(GAPS);
      report('panel-gap', gaps.length === 0, gaps.join(' | '));
      const economics = await evalJs(`(() => {
        const row = window.RADAR.rows.find(r => r.slug === location.hash.slice(1));
        const matrix = document.querySelector('.grid3');
        const netPanel = Array.from(document.querySelectorAll('.panel')).find(p => p.querySelector('h3')?.textContent === 'Net at the selected size');
        const on = matrix?.querySelector('[aria-pressed="true"]');
        return row && on && matrix.querySelectorAll('tbody button').length === window.RADAR.settings.deposits_usd.length * window.RADAR.drop_shares.length &&
          netPanel && netPanel.getBoundingClientRect().bottom <= 1440 && netPanel.querySelector('dd:last-child').textContent === on.querySelector('.pill').textContent;
      })()`);
      report('detail-economics', !!economics, 'selectable deposit × share grid and visible net breakdown');
    }
    if (name === 'filtered') {
      const compact = await evalJs(filterAssert);
      report('filtered-strip', compact.heldout && compact.brier && compact.recomputed, 'one-line evidence and integrity chips');
      const expanded = await evalJs(`document.querySelectorAll('table.board tbody tr.expanded').length`);
      report('expanded-count', expanded === 1, String(expanded));
    }
  }

  {
    const snapshot = JSON.parse(readFileSync(snapPath, 'utf8'));
    const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
    await applyState('board', evalJs);
    const ready = await evalJs(`!!document.getElementById('reset') && !!document.querySelector('[data-verdict=""]')`);
    if (!ready) {
      report('dollars', false, 'no reset');
    } else {
    const sample = await evalJs(`window.RADAR.rows.slice(0, 20).map(function (r) { return { slug: r.slug, age: r.age_days, name: r.name }; })`);
    let dollarOk = true;
    let dollarDetail = `${sample.length} rows`;
    for (const capital of [1000, 10000]) {
      await evalJs(`document.querySelector('[data-dep="${capital}"]').click()`);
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
    await openView(evalJs, 'metalx-swap');
    const metal = bySlug.get('metalx-swap');
    const peers = snapshot.protocols.filter(p => p.slug !== metal.slug && p.category === metal.category && isOddsEligible(p));
    const recorded = await evalJs(`(() => {
      var DATA = window.RADAR;
      var row = DATA.rows.filter(function (r) { return r.slug === 'metalx-swap'; })[0];
      var m = DATA.evidence.odds_model;
      function oddsOf(age, change, tvl, category) {
        var missing = change === null || change === undefined || !isFinite(change);
        var days = age === null || age === undefined ? m.median_age_days : Math.min(age, 3650);
        var growth = missing ? 0 : Math.max(m.growth_floor, Math.min(m.growth_cap, change));
        var prior = DATA.odds.strength;
        var peer = (${peers.filter(p => !isPreToken(p)).length} + prior * m.base_rate) / (${peers.length} + prior);
        var x = { ln_tvl: Math.log(tvl), age_years: days / 365, age_unknown: age === null || age === undefined ? 1 : 0, change_7d: growth / 30, change_missing: missing ? 1 : 0, peer_rate: peer };
        var s = m.beta[0];
        for (var i = 0; i < m.features.length; i += 1) s += m.beta[i + 1] * ((x[m.features[i]] - m.mean[i]) / m.scale[i]);
        return Math.round((1 / (1 + Math.exp(-s))) * 1e6) / 1e6;
      }
      function carryOf(change, median) { if (change === null || change === undefined || !isFinite(change)) return 1; var excess = (change - median) / 100; if (excess > 0.25) excess = 0.25; if (excess < -0.25) excess = -0.25; return 1 + excess; }
      function impliedValue(tvl, change7d, ageDays, category) { var e = DATA.evidence; var log = e.beta[0] + e.beta[1] * (Math.log(tvl) - e.center_log_tvl); var n = Math.round(Math.exp(log) * carryOf(change7d, DATA.median_change_7d) * oddsOf(ageDays, change7d, tvl, category)); if (!isFinite(n) || n < 1) return 1; if (n > 1e14) return 1e14; return n; }
      function money(n) { var sign = n < 0 ? '−' : ''; var v = Math.abs(n); var body; if (v >= 1e9) body = (v / 1e9).toFixed(2) + 'B'; else if (v >= 1e6) body = (v / 1e6).toFixed(2) + 'M'; else if (v >= 1e3) body = (v / 1e3).toFixed(v >= 1e4 ? 1 : 2) + 'k'; else if (v >= 100) body = String(Math.round(v)); else body = v.toFixed(2); return sign + '$' + body; }
      var again = impliedValue(row.tvl_usd, row.change_7d, row.age_days, row.category);
      var cell = document.querySelector('tr.as-recorded td.num').textContent;
      var shown = money(row.implied_value_usd);
      return { cell: cell, shown: shown, again: money(again), match: cell === shown && again === row.implied_value_usd };
    })()`);
    report('as-recorded', !!(recorded && recorded.match), recorded ? `${recorded.cell} vs ${recorded.shown} vs ${recorded.again}` : 'missing');
    const outside = await evalJs(`window.RADAR.rows.filter(r => !r.odds_in_fit).map(r => r.slug)`);
    let fallbackOk = true;
    for (const slug of outside) {
      await openView(evalJs, slug);
      const ok = await evalJs(`(() => {
        const r = window.RADAR.rows.find(r => r.slug === location.hash.slice(1));
        const m = window.RADAR.evidence.odds_model;
        const rate = m.category_rate[r.category] ?? m.base_rate;
        return r.p_token === Math.round(rate * 1e6) / 1e6 && document.body.innerText.includes('outside the odds fit: category rate') &&
          document.querySelector('.iv').innerText.endsWith(document.querySelector('.as-recorded .num').innerText);
      })()`);
      if (!ok) fallbackOk = false;
    }
    report('outside-odds-fit', fallbackOk, outside.join(', '));
  }
} finally {
  if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  chrome.kill('SIGKILL');
}
process.exit(failed === 0 ? 0 : 1);
