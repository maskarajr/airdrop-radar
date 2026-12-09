// Shared screenshot and DOM-audit page states. Dev-only. Never imported by main.ts.

export async function applyState(name, evalJs, delay) {
  if (name === 'detail') {
    await evalJs(`location.hash = 'metalx-swap'`);
    await delay(220);
    return;
  }
  if (name === 'comps') {
    await evalJs(`location.hash = 'comps'`);
    await delay(160);
    return;
  }
  if (name === 'evidence') {
    await evalJs(`location.hash = 'evidence'`);
    await delay(160);
    return;
  }
  await evalJs(`if (location.hash) location.hash = ''`);
  await delay(120);
  await evalJs(`var reset = document.getElementById('reset'); if (reset) reset.click();`);
  await delay(80);
  if (name === 'board') return;
  await evalJs(`
    var farm = document.querySelector('[data-verdict="FARM"]');
    if (farm && farm.getAttribute('aria-pressed') !== 'true') farm.click();
  `);
  await delay(60);
  await evalJs(`
    var chain = document.getElementById('chain');
    if (chain && chain.options.length > 1) {
      chain.selectedIndex = 1;
      chain.dispatchEvent(new Event('change'));
    }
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
    await delay(50);
  }
  await evalJs(`document.querySelector('table.board tbody tr.row .expand').click()`);
  await delay(100);
}

const houseStrip = `document.querySelector('.evidence-line').textContent.startsWith('Leave-one-out: ' + times(ev.heldout.loo_median) + ' vs ' + times(ev.house.median) + ' house (' + ev.house.multiple + '×TVL) · ') && !text.includes(times(ev.flat.median) + ' flat')`;

export const boardAssert = `(() => {
  var d = window.RADAR;
  var have = {};
  d.rows.forEach(function (r) { have[r.slug] = true; });
  var watch = 0;
  d.watchlist.forEach(function (s) { if (have[s]) watch += 1; });
  var text = document.body.innerText;
  function times(n) { return n.toFixed(2) + '×'; }
  var ev = d.evidence;
  var aside = 0;
  d.ledger.forEach(function (seg) {
    if (seg.label !== 'Ranked' && seg.label !== 'Records a token') aside += seg.count;
  });
  var farm = document.querySelector('[data-verdict="FARM"]');
  var farmN = farm ? Number((farm.textContent.match(/\\d+/) || [])[0]) : 0;
  var rows = Array.from(document.querySelectorAll('table.board tbody tr.row'));
  var first = rows[0];
  var lead = document.querySelector('.farm-lead');
  var sorted = document.querySelector('th.sorted .th-sort');
  var chip = document.querySelector('.asof .chip');
  return {
    dep: document.querySelector('[data-dep="10000"]') && document.querySelector('[data-dep="10000"]').getAttribute('aria-pressed') === 'true',
    share: document.querySelector('[data-share="0.07"]') && document.querySelector('[data-share="0.07"]').getAttribute('aria-pressed') === 'true',
    farm: farm && farm.getAttribute('aria-pressed') === 'true',
    rank: !!(sorted && sorted.textContent.indexOf('Rank') === 0),
    chip: !!(chip && chip.textContent === 'Set aside ' + aside),
    rows: rows.length,
    rowMatch: rows.length === farmN && rows.length >= 16 && rows.every(row => row.querySelector('.verdict .pill').textContent === 'FARM'),
    firstFarm: !!(first && lead && sorted.getAttribute('aria-sort') === 'ascending'
      && lead.textContent.includes('FARM #1: ' + first.querySelector('.name-btn').textContent + ' (overall #' + first.cells[1].firstChild.textContent + ')')
      && first.getBoundingClientRect().top >= 0 && first.getBoundingClientRect().bottom <= innerHeight),
    heldout: ${houseStrip},
    brier: text.indexOf('Brier ' + d.odds.brier.toFixed(3) + ' vs ' + d.odds.base_brier.toFixed(3)) >= 0,
    ranks: text.indexOf('Ranks 1–' + d.rows.length) >= 0,
    order: text.indexOf('Values never rise') >= 0,
    watch: text.indexOf('Watchlist ' + watch + '/' + d.watchlist.length) >= 0,
    steps: text.indexOf('Steps 4–8, 20–600 characters') >= 0,
    ledger: text.indexOf('Ledger ' + d.counts.protocols + '/' + d.counts.protocols) >= 0,
    recomputed: text.indexOf(d.rows.length + '/' + d.rows.length + ' recomputed') >= 0
  };
})()`;

export const filterAssert = `(() => {
  var d = window.RADAR;
  var have = {};
  d.rows.forEach(function (r) { have[r.slug] = true; });
  var watch = 0;
  d.watchlist.forEach(function (s) { if (have[s]) watch += 1; });
  var text = document.body.innerText;
  function times(n) { return n.toFixed(2) + '×'; }
  var ev = d.evidence;
  var farm = document.querySelector('[data-verdict="FARM"]');
  var sorted = document.querySelector('th.sorted .th-sort');
  var chain = document.getElementById('chain');
  var box = document.querySelector('.compare');
  var table = box && box.querySelector('table');
  var boxW = box ? box.getBoundingClientRect().width : 0;
  var tableW = table ? table.getBoundingClientRect().width : 0;
  return {
    farm: !!(farm && farm.getAttribute('aria-pressed') === 'true'),
    chain: chain ? chain.selectedIndex === 1 : true,
    arrow: !!(sorted && sorted.textContent.indexOf('Net/hour') === 0 && /[↑↓]/.test(sorted.textContent)),
    rows: document.querySelectorAll('table.board tbody tr.row').length,
    expanded: document.querySelectorAll('table.board tbody tr.expanded').length,
    cmpW: Math.round(boxW),
    slack: Math.round(boxW - tableW),
    heldout: ${houseStrip},
    brier: text.indexOf('Brier ' + d.odds.brier.toFixed(3) + ' vs ' + d.odds.base_brier.toFixed(3)) >= 0,
    ranks: text.indexOf('Ranks 1–' + d.rows.length) >= 0,
    order: text.indexOf('Values never rise') >= 0,
    watch: text.indexOf('Watchlist ' + watch + '/' + d.watchlist.length) >= 0,
    steps: text.indexOf('Steps 4–8, 20–600 characters') >= 0,
    ledger: text.indexOf('Ledger ' + d.counts.protocols + '/' + d.counts.protocols) >= 0,
    recomputed: text.indexOf(d.rows.length + '/' + d.rows.length + ' recomputed') >= 0,
    tight: text.indexOf('All ' + d.counts.protocols + ' protocols') < 0
  };
})()`;
