// Shared screenshot and DOM-audit page states. Dev-only. Never imported by main.ts.

export async function waitForView(evalJs, hash) {
  await evalJs(`(async () => {
    const ready = () => document.getElementById('app')?.dataset.ready === ${JSON.stringify(hash)};
    if (!ready()) await new Promise((done, reject) => {
      const observer = new MutationObserver(() => {
        if (ready()) { observer.disconnect(); clearTimeout(timeout); done(); }
      });
      const timeout = setTimeout(() => { observer.disconnect(); reject(Error('View did not render: ' + location.href)); }, 5000);
      observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-ready'] });
    });
    await document.fonts.ready;
    return true;
  })()`);
}

export async function openView(evalJs, hash) {
  await evalJs(`location.hash = ${JSON.stringify(hash)}`);
  await waitForView(evalJs, hash);
}

export async function applyState(name, evalJs) {
  const route = { detail: 'metalx-swap', comps: 'comps', evidence: 'evidence' }[name] ?? '';
  await openView(evalJs, route);
  if (route) return;
  await evalJs(`document.getElementById('reset').click()`);
  if (name === 'board') return;
  await evalJs(`document.querySelector('[data-verdict="FARM"]').click()`);
  if (name === 'farm') return;
  await evalJs(`(() => {
    const chain = document.getElementById('chain');
    chain.value = 'Ethereum';
    chain.dispatchEvent(new Event('change'));
    [...document.querySelectorAll('.th-sort')].find(b => b.textContent.startsWith('Net/hour')).click();
    for (let i = 0; i < 3; i++) document.querySelectorAll('tr.row td.pick input')[i].click();
    document.querySelector('tr.row .expand').click();
  })()`);
}

function stepCheck(d, text) {
  const lengths = d.rows.flatMap((row) => row.farm_steps.map((step) => step.trim().length));
  const counts = d.rows.map(r => r.farm_steps.length), min = Math.min(...counts), max = Math.max(...counts);
  const count = min === max ? min : min + '–' + max;
  return min >= 3 && max <= 12 && Math.min(...lengths) >= 20 && Math.max(...lengths) <= 600 &&
    text.includes('Board steps ' + count + ' · ' + Math.min(...lengths) + '–' + Math.max(...lengths) + ' characters');
}

function coverOdds(d) {
  const ev = d.evidence, terms = ev.odds_terms;
  const rows = document.querySelectorAll('.cover-evidence .odds-tests tbody tr');
  const walk = ev.growth_walk;
  if (walk) {
    const status = ev.odds_model.features.includes('change_7d') ? 'kept' : 'not kept';
    const suffix = walk.within_noise ? ' (within noise)' : '';
    const growth = `Growth ${status}: walk-forward Brier ${walk.without.toFixed(4)}→${walk.with.toFixed(4)} on ${walk.test} later listings${suffix}.`;
    if (!document.querySelector('.cover-evidence .term-notes')?.textContent.includes(growth)) return false;
  }
  return rows.length === terms.length && terms.every((term, i) => {
    const cells = rows[i].cells, prev = terms[i - 1];
    const kept = i > 0 && term.brier <= prev.brier && term.fold_brier <= prev.fold_brier;
    let status = kept ? 'kept' : 'tested, not kept';
    if (term.shipped) status = kept ? 'kept, shipped' : 'shipped fallback';
    if (i === 0) status = 'baseline';
    return term.kept === kept && cells[0].textContent === term.term && cells[1].textContent === status &&
      ['brier', 'auc', 'fold_brier', 'fold_auc'].every((key, j) => cells[j + 2].textContent === term[key].toFixed(3));
  });
}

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
    if (seg.group === 'aside') aside += seg.count;
  });
  var all = document.querySelector('[data-verdict=""]');
  var rows = document.querySelectorAll('table.board tbody tr.row').length;
  var sorted = document.querySelector('th.sorted .th-sort');
  var chip = document.querySelector('.asof .chip');
  var cells = document.querySelector('table.board tbody tr.row').cells;
  var first = d.rows[0];
  var caption = document.querySelector('.farmcap').innerText;
  var tally = d.view_verdicts;
  var pills = Array.from(document.querySelectorAll('table.board .verdict .pill'), p => p.textContent);
  var defaultView = cells[1].firstElementChild.textContent === String(first.rank) && cells[2].querySelector('button').textContent === first.name &&
    caption.startsWith('#' + first.rank + ' ' + first.name + ' · ' + cells[10].firstElementChild.textContent + ' implied.') &&
    caption.includes('Default $' + d.default_deposit_usd / 1000 + 'k / ' + Number((d.settings.default_share * 100).toFixed(2)) + '%') &&
    Object.keys(tally).every(v => pills.filter(p => p === v).length === tally[v] && document.querySelector('[data-verdict="' + v + '"]').textContent === v + ' ' + tally[v] && caption.includes(tally[v] + ' ' + v));
  var tableMatches = (${coverOdds.toString()})(d);
  var boot = ev.odds_bootstrap;
  var signs = Array.from(document.querySelectorAll('.signs dd'));
  var signsMatch = !boot ? signs.length === 0 : boot.refits === 100 && signs.length === ev.odds_model.beta.length &&
    boot.terms.every((term, i) => term.sign === Math.sign(ev.odds_model.beta[i]) && signs[i].textContent === Number((term.share * 100).toFixed(2)) + '%');
  return {
    dep: document.querySelector('[data-dep="10000"]') && document.querySelector('[data-dep="10000"]').getAttribute('aria-pressed') === 'true',
    share: document.querySelector('[data-share="0.07"]') && document.querySelector('[data-share="0.07"]').getAttribute('aria-pressed') === 'true',
    all: all && all.getAttribute('aria-pressed') === 'true',
    rank: !!(sorted && sorted.textContent.indexOf('Rank') === 0),
    chip: !!(chip && chip.textContent === 'Set aside ' + aside),
    rows: rows,
    rowMatch: rows === d.rows.length && rows >= 100 && defaultView,
    heldout: text.indexOf(times(ev.heldout.loo_median)) >= 0 && text.indexOf(times(ev.flat.median) + ' flat') >= 0,
    brier: tableMatches && signsMatch && text.indexOf(d.odds.brier.toFixed(3)) >= 0 && text.indexOf(d.odds.base_brier.toFixed(3)) >= 0,
    ranks: text.indexOf('Ranks 1–' + d.rows.length) >= 0,
    order: text.indexOf('Values never rise') >= 0,
    watch: text.indexOf('Watchlist ' + watch + '/' + d.watchlist.length) >= 0,
    steps: (${stepCheck.toString()})(d, text),
    ledger: text.includes('Ledger ' + d.counts.protocols + '/' + d.counts.protocols) &&
      document.querySelector('.accounting').innerText === d.ledger.map(seg => seg.count + ' ' + seg.label).join(' + ') + ' = ' + d.counts.protocols + ' protocols',
    recomputed: !document.querySelector('.ticks .bad') && text.indexOf(d.rows.length + '/' + d.rows.length + ' recomputed') >= 0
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
    chain: chain ? chain.value === 'Ethereum' : true,
    arrow: !!(sorted && sorted.textContent.indexOf('Net/hour') === 0 && /[↑↓]/.test(sorted.textContent)),
    rows: document.querySelectorAll('table.board tbody tr.row').length,
    expanded: document.querySelectorAll('table.board tbody tr.expanded').length,
    cmpW: Math.round(boxW),
    slack: Math.round(boxW - tableW),
    heldout: !!document.querySelector('.evidence-line') && !!document.querySelector('.ticks') && text.indexOf(times(ev.heldout.loo_median)) >= 0 && text.indexOf(times(ev.flat.median) + ' flat') >= 0,
    brier: text.indexOf(d.odds.brier.toFixed(3)) >= 0 && text.indexOf(d.odds.base_brier.toFixed(3)) >= 0,
    ranks: text.indexOf('Ranks 1–' + d.rows.length) >= 0,
    order: text.indexOf('Values never rise') >= 0,
    watch: text.indexOf('Watchlist ' + watch + '/' + d.watchlist.length) >= 0,
    steps: (${stepCheck.toString()})(d, text),
    ledger: text.indexOf('Ledger ' + d.counts.protocols + '/' + d.counts.protocols) >= 0,
    recomputed: text.indexOf(d.rows.length + '/' + d.rows.length + ' recomputed') >= 0,
    tight: text.indexOf('All ' + d.counts.protocols + ' protocols') < 0
  };
})()`;

export const farmAssert = `(() => {
  const d = window.RADAR, e = d.evidence;
  const cards = [...document.querySelectorAll('.stat-strip dd')].map(x => x.textContent);
  const expected = [e.heldout.loo_median.toFixed(2) + '× vs ' + e.flat.median.toFixed(2) + '× flat',
    d.odds.brier.toFixed(3) + ' vs ' + d.odds.base_brier.toFixed(3), String(d.counts.pre_token - d.rows.length),
    String(d.view_verdicts.FARM), d.counts.watchlist_on_board + '/' + d.watchlist.length];
  const pills = [...document.querySelectorAll('table.board .verdict .pill')];
  return cards.length === expected.length && cards.every((v, i) => v === expected[i]) &&
    (${coverOdds.toString()})(d) &&
    pills.length === d.view_verdicts.FARM && pills.every(p => p.textContent === 'FARM') &&
    document.querySelector('[data-verdict="FARM"]').getAttribute('aria-pressed') === 'true';
})()`;
