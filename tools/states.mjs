// Shared screenshot and DOM-audit page states. Dev-only. Never imported by main.ts.

export async function waitReady(evalJs, delay) {
  for (let i = 0; i < 80; i++) {
    const ok = await evalJs('!!window.RADAR_READY');
    if (ok) return true;
    await delay(25);
  }
  return false;
}

export async function applyState(name, evalJs, delay) {
  await waitReady(evalJs, delay);
  await evalJs(`if (location.hash) location.hash = ''`);
  await delay(60);
  await evalJs(`var reset = document.getElementById('reset'); if (reset) reset.click();`);
  await delay(60);
  if (name === 'board') return;
  if (name === 'detail') {
    await evalJs(`location.hash = 'metalx-swap'`);
    await delay(120);
    return;
  }
  if (name === 'evidence') {
    await evalJs(`location.hash = 'evidence'`);
    await delay(80);
    return;
  }
  await evalJs(`
    var farm = document.querySelector('[data-verdict="FARM"]');
    if (farm && farm.getAttribute('aria-pressed') !== 'true') farm.click();
  `);
  await delay(60);
  await evalJs(`
    var buttons = document.querySelectorAll('.th-sort');
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].textContent.indexOf('Net/hour') === 0) { buttons[i].click(); break; }
    }
  `);
  await delay(60);
  for (let i = 0; i < 3; i++) {
    await evalJs(`document.querySelectorAll('table.board tbody tr.row td.pick input')[${i}].click()`);
    await delay(40);
  }
  await evalJs(`document.querySelector('table.board tbody tr.row .expand').click()`);
  await delay(80);
}

export const boardAssert = `(() => {
  var d = window.RADAR;
  var refit = window.RADAR_REFIT || { ok: 0, total: d.rows.length, seal: '', match: false };
  var v = d.value, o = d.odds;
  var text = document.body.innerText;
  function times(n) { return n.toFixed(2) + '×'; }
  var rows = document.querySelectorAll('table.board tbody tr.row');
  var first = rows[0] ? Math.round(rows[0].getBoundingClientRect().top) : 9999;
  var sorted = document.querySelector('th.sorted .th-sort');
  var refitChip = document.querySelector('.refit-chip');
  var sealChip = document.querySelector('.seal-chip');
  var cards = {};
  ['value','range','brier','terms','farm','watch'].forEach(function (k) {
    var el = document.querySelector('.stat-' + k + ' .n');
    cards[k] = el ? el.textContent : '';
  });
  var ledgerSum = 0;
  d.ledger.forEach(function (s) { ledgerSum += s.count; });
  var steps = d.rows.map(function (r) { return r.farm_steps.length; });
  return {
    dep: !!(document.querySelector('[data-dep="10000"]') && document.querySelector('[data-dep="10000"]').getAttribute('aria-pressed') === 'true'),
    share: !!(document.querySelector('[data-share="0.07"]') && document.querySelector('[data-share="0.07"]').getAttribute('aria-pressed') === 'true'),
    all: !!(document.querySelector('[data-verdict=""]') && document.querySelector('[data-verdict=""]').getAttribute('aria-pressed') === 'true'),
    rank: !!(sorted && sorted.textContent.indexOf('Rank') === 0),
    rows: rows.length,
    rowMatch: rows.length === d.rows.length,
    firstTop: first,
    refit: !!(refitChip && refitChip.textContent.indexOf(refit.ok + ' of ' + refit.total) >= 0 && refit.ok === d.rows.length),
    seal: !!(sealChip && sealChip.textContent.indexOf(d.seal) >= 0 && sealChip.textContent.indexOf('= board') >= 0 && refit.match),
    valueCard: cards.value === times(v.loo_median) && cards.value.indexOf(times(v.flat_median)) < 0,
    rangeCard: cards.range === Math.round(v.coverage.loo25 * 100) + '% · ' + Math.round(v.coverage.loo10 * 100) + '%',
    brierCard: cards.brier === o.brier.all.new.toFixed(3),
    termsCard: cards.terms === v.kept.length + '/' + v.tried + ' · ' + o.kept.length + '/4',
    farmCard: /^\\d+$/.test(cards.farm),
    watchCard: cards.watch === d.counts.watchlist_on_board + '/' + d.counts.watchlist,
    account: ledgerSum === d.counts.protocols && text.indexOf('All ' + d.counts.protocols + ' protocols') >= 0,
    never: text.indexOf('Never ranked, however large:') >= 0,
    ranks: text.indexOf('Ranks 1–' + d.rows.length) >= 0,
    order: text.indexOf('Values never rise') >= 0,
    watch: text.indexOf('Watchlist ' + d.counts.watchlist_on_board + '/' + d.counts.watchlist) >= 0,
    steps: text.indexOf('Steps ' + Math.min.apply(null, steps) + '–' + Math.max.apply(null, steps)) >= 0,
    ledger: text.indexOf('Ledger ' + d.counts.protocols + '/' + d.counts.protocols) >= 0,
    recomputed: text.indexOf(refit.ok + '/' + d.rows.length + ' recomputed') >= 0,
    formula: text.indexOf('assumption, clamp ±25%, tested') >= 0,
    minRows: rows.length >= 13,
    noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
  };
})()`;

export const filterAssert = `(() => {
  var d = window.RADAR;
  var refit = window.RADAR_REFIT || { ok: 0 };
  var sorted = document.querySelector('th.sorted .th-sort');
  var farm = document.querySelector('[data-verdict="FARM"]');
  var box = document.querySelector('.compare');
  var table = box && box.querySelector('table');
  var boxW = box ? box.getBoundingClientRect().width : 0;
  var tableW = table ? table.getBoundingClientRect().width : 0;
  var checked = document.querySelectorAll('table.board tbody tr.row td.pick input:checked').length;
  var rows = document.querySelectorAll('table.board tbody tr.row').length;
  return {
    farm: !!(farm && farm.getAttribute('aria-pressed') === 'true'),
    sorted: !!(sorted && sorted.textContent.indexOf('Net/hour') === 0 && /[↑↓]/.test(sorted.textContent)),
    rows: rows,
    expanded: document.querySelectorAll('table.board tbody tr.expanded').length,
    compare: checked,
    cmpW: Math.round(boxW),
    slack: Math.round(boxW - tableW),
    refit: refit.ok === d.rows.length,
    noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
  };
})()`;

export const detailAssert = `(() => {
  var text = document.body.innerText;
  var panels = document.querySelectorAll('.panel');
  var gaps = 0;
  panels.forEach(function (p) { if (p.getBoundingClientRect().height > 0) gaps += 1; });
  var steps = document.querySelectorAll('.steps .step').length;
  return {
    name: text.indexOf('MetalX') >= 0,
    chain: text.indexOf('How the figure is made') >= 0 && text.indexOf('Value if it launches') >= 0,
    range: text.indexOf('80 residual-resample draws, no refit, odds held fixed') >= 0,
    peers: text.indexOf('Nearest priced peers') >= 0 && text.indexOf('vs model') >= 0,
    grid: text.indexOf('Verdict at this deposit and drop share') >= 0,
    steps: steps >= 4,
    panels: gaps,
    noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
  };
})()`;

export const evidenceAssert = `(() => {
  var text = document.body.innerText;
  return {
    reliability: text.indexOf('reliability') >= 0,
    record: text.indexOf('record behind the odds') >= 0,
    ece: text.indexOf('ECE') >= 0,
    caveats: text.indexOf('Caveats') >= 0,
    terms: text.indexOf('value terms') >= 0 && text.indexOf('odds terms') >= 0,
    noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
  };
})()`;
