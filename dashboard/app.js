(function () {
  var D = window.RADAR;
  var EV = D.evidence;
  var app = document.getElementById('app');
  var CELLS = {};
  EV.odds_cells.forEach(function (cell) { CELLS[cell.key] = cell; });
  var DEP0 = D.default_deposit_usd || 10000;
  var SHARE0 = 0.07;
  var BAR = 25;
  function fresh() {
    return { q: '', category: '', chain: '', verdict: '', deposit: String(DEP0), share: SHARE0, watch: false, sort: { key: 'rank', dir: 1 }, lq: '', ls: '' };
  }
  var state = fresh();

  function money(n) {
    var s = n < 0 ? '−' : '';
    var v = Math.abs(n);
    var b;
    if (v >= 1e9) b = (v / 1e9).toFixed(v >= 1e10 ? 1 : 2) + 'B';
    else if (v >= 1e6) b = (v / 1e6).toFixed(1) + 'M';
    else if (v >= 1e4) b = (v / 1e3).toFixed(1) + 'k';
    else if (v >= 1e3) b = Math.round(v).toLocaleString('en-US');
    else if (v >= 100) b = String(Math.round(v));
    else b = v.toFixed(2);
    return s + '$' + b;
  }
  function pct(n) { var p = n * 100; return (p !== 0 && Math.abs(p) < 0.1 ? p.toFixed(2) : p.toFixed(1)) + '%'; }
  function times(n) { return n.toFixed(2) + '×'; }
  function signed(n, d) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(d); }
  function ageText(days) {
    if (days === null || days === undefined) return '—';
    return days >= 365 ? (days / 365).toFixed(1) + ' y' : days + ' d';
  }
  function change7(c) { return c === null || c === undefined ? '—' : signed(c, 1) + '%'; }

  function h(tag, attrs, kids) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, String(v));
    });
    (kids || []).forEach(function (kid) {
      if (kid === null || kid === undefined || kid === false) return;
      node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    });
    return node;
  }
  var SVGNS = 'http' + String.fromCharCode(58, 47, 47) + 'www.w3.org/2000/svg';
  function svgNode(name, attrs, kids) {
    var node = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (kid) { if (kid) node.append(kid); });
    return node;
  }
  function codeName(name) { return h('code', { class: 'fn', text: name }); }
  function tag(text, kind) { return h('span', { class: 'tag ' + kind, text: text }); }
  var VK = { FARM: 'ok', MARGINAL: 'mid', SKIP: 'no' };
  function pill(v) { return tag(v, VK[v]); }
  function panel(title, kids, cls) {
    return h('section', { class: 'panel' + (cls ? ' ' + cls : '') }, [title ? h('h3', { text: title }) : null].concat(kids));
  }
  function th(text, cls) { return h('th', { class: cls || null, text: text }); }
  function td(text, cls) { return h('td', { class: cls || null, text: text }); }
  function table(cls, heads, rows) {
    return h('table', { class: cls }, [
      h('thead', null, [h('tr', null, heads.map(function (x) { return typeof x === 'string' ? th(x) : x; }))]),
      h('tbody', null, rows),
    ]);
  }

  // The model, recomputed in the page from the fitted coefficients in data.js.
  function yearBand(age) {
    if (age === null || age === undefined) return 'unknown';
    if (age < 365) return 'under-1y';
    if (age < 730) return '1y';
    if (age < 1095) return '2y';
    return '3y-plus';
  }
  function growthBand(c) {
    if (c === null || c === undefined || !isFinite(c)) return 'missing';
    if (c <= -10) return 'down';
    if (c < 10) return 'flat';
    return 'up';
  }
  function tvlBand(tvl) {
    if (tvl < 100000000) return '50-100m';
    if (tvl < 250000000) return '100-250m';
    if (tvl < 1000000000) return '250m-1b';
    return 'over-1b';
  }
  function carryOf(c, median) {
    if (c === null || c === undefined || !isFinite(c)) return 1;
    var x = (c - median) / 100;
    return 1 + Math.max(-0.25, Math.min(0.25, x));
  }
  function cellRate(key, parent) {
    var cell = CELLS[key];
    return ((cell ? cell.k : 0) + 8 * parent) / ((cell ? cell.n : 0) + 8);
  }
  function oddsOf(age, c, tvl, category) {
    var y = yearBand(age);
    var g = growthBand(c);
    var t = tvlBand(tvl);
    var p = cellRate('c:' + category + '|' + y + '|' + g + '|' + t, cellRate('ygt:' + y + '|' + g + '|' + t, cellRate('yg:' + y + '|' + g, cellRate('y:' + y, EV.odds_base))));
    return Math.round(p * 1e6) / 1e6;
  }
  function sizeValue(tvl) { return Math.exp(EV.beta[0] + EV.beta[1] * (Math.log(tvl) - EV.center_log_tvl)); }
  function impliedValue(tvl, c, age, category) {
    var n = Math.round(sizeValue(tvl) * carryOf(c, D.median_change_7d) * oddsOf(age, c, tvl, category));
    if (!isFinite(n) || n < 1) return 1;
    return Math.min(n, 1e14);
  }

  // Farm maths: modelled drop net of gas, fees and a 4% T-bill on the capital.
  function economicsAt(row, dep, share) {
    var drop = row.implied_value_usd * share * dep / (row.tvl_usd + dep);
    var fee = dep * row.fee_rate;
    var bill = dep * 0.04 * row.hold_days / 365;
    var net = drop - row.gas_total_usd - fee - bill;
    var hour = row.work_minutes > 0 ? net / (row.work_minutes / 60) : 0;
    return { drop: drop, fee: fee, bill: bill, net: net, hour: hour, v: verdictOf(net, hour) };
  }
  function verdictOf(net, perHour) {
    if (net > 0 && perHour >= BAR) return 'FARM';
    return net > 0 ? 'MARGINAL' : 'SKIP';
  }
  function selectedEconomics(row) { return economicsAt(row, Number(state.deposit), state.share); }

  function audit() {
    var rows = D.rows;
    var a = { recomputed: 0, ranks: true, order: true, steps: true, watch: 0, have: {} };
    rows.forEach(function (row, i) {
      a.have[row.slug] = true;
      if (impliedValue(row.tvl_usd, row.change_7d, row.age_days, row.category) === row.implied_value_usd) a.recomputed += 1;
      if (row.rank !== i + 1) a.ranks = false;
      if (i && row.implied_value_usd > rows[i - 1].implied_value_usd) a.order = false;
      var n = row.farm_steps.length;
      if (n < 4 || n > 8 || row.farm_steps.some(function (s) { return s.trim().length < 20 || s.trim().length > 600; })) a.steps = false;
    });
    D.watchlist.forEach(function (s) { if (a.have[s]) a.watch += 1; });
    a.ledger = D.all.length;
    return a;
  }
  var AUDIT = audit();
  function defaultTally() {
    var t = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    D.rows.forEach(function (row) { t[economicsAt(row, DEP0, SHARE0).v] += 1; });
    return t;
  }
  var TALLY0 = defaultTally();

  function navigate(hash) {
    if ((location.hash.replace(/^#/, '') || '') === hash) { render(); return; }
    location.hash = hash;
  }
  function route() { return decodeURIComponent(location.hash.replace(/^#/, '')); }
  function rowBySlug(slug) {
    for (var i = 0; i < D.rows.length; i += 1) if (D.rows[i].slug === slug) return D.rows[i];
    return null;
  }

  // ---------- cover ----------
  function header() {
    var c = D.counts;
    return h('header', { class: 'top' }, [
      h('div', null, [
        h('h1', { text: 'Token radar' }),
        h('p', { class: 'lede' }, ['Ranks ', h('b', { text: c.board + ' pre-token protocols' }), ' by ', h('b', { text: 'implied value' }), ': what a token would be worth if it launches, times the odds that it does.']),
      ]),
      h('div', { class: 'asof' }, [
        h('div', null, ['Snapshot ', h('b', { text: D.as_of })]),
        h('div', { text: c.protocols + ' protocols · ' + c.board + ' ranked · ' + c.traded + ' traded comparables' }),
      ]),
    ]);
  }

  function formula() {
    var o = D.odds;
    return h('section', { class: 'formula' }, [
      h('p', null, [
        h('b', { text: 'Implied value' }), ' = ', h('b', { text: 'value if a token launches' }),
        ' (TVL × fitted size multiple × 7-day carry) × ', h('b', { text: 'token odds' }),
        ' (from peers with the same years without a token, 7-day trend, TVL band and category).',
      ]),
      h('p', { class: 'sub' }, ['Every coefficient is fitted on this snapshot: size slope β = ' + EV.beta[1].toFixed(3) + ' on ' + EV.comparable_count + ' traded tokens; odds from ' + o.train + ' protocols, scored on ' + o.test + ' held out. Recomputed below by ', codeName('impliedValue()'), '.']),
    ]);
  }

  function tiles() {
    var o = D.odds;
    var items = [
      ['Out-of-sample miss', times(EV.heldout.loo_median), 'Median miss on held-out traded tokens. A flat multiple misses by ' + times(EV.flat.median) + '.'],
      ['Range honesty', Math.round(EV.band_coverage * 100) + '%', 'Held-out tokens inside their p25–p75 range. 50% means the range is honest.'],
      ['Token-odds Brier', o.brier.toFixed(3), 'Error on the held-out half; the base rate alone scores ' + o.base_brier.toFixed(3) + '. AUC ' + o.auc.toFixed(2) + '.'],
      valueTermsTile(),
      ['Worth farming at $10k', String(TALLY0.FARM), 'Net ≥ $' + BAR + '/hour at a 7% drop share. ' + TALLY0.MARGINAL + ' marginal, ' + TALLY0.SKIP + ' skip.'],
      ['Watchlist', AUDIT.watch + '/' + D.watchlist.length, 'Every named watchlist protocol is on the board, ranked by the same formula.'],
    ];
    return h('section', { class: 'tiles' }, items.map(function (t) {
      return h('div', { class: 'tile' }, [h('span', { class: 'lbl', text: t[0] }), h('span', { class: 'big', text: t[1] }), h('span', { class: 'say', text: t[2] })]);
    }));
  }

  var SEG = [
    ['Ranked · watchlist', 'c1'], ['Ranked · below the watchlist', 'c2'], ['Records a token · priced comparable', 'c3'],
    ['Records a token · no price', 'c4'], ['Set aside · CEX', 'c5'], ['Set aside · bridge', 'c6'], ['Set aside · liquid staking', 'c7'], ['Set aside · wrapped or versioned', 'c8'],
  ];
  var ASIDE = { CEX: 4, Bridge: 5, 'Liquid staking': 6, Wrapper: 7, 'Wrapped or versioned': 7 };
  function ledgerSegment(p) {
    if (p[4] === 'Ranked') { var r = rowBySlug(p[0]); return r && r.watchlist ? 0 : 1; }
    if (p[4] === 'Records a token') return p[5] > 0 ? 2 : 3;
    return ASIDE[p[4]] === undefined ? 7 : ASIDE[p[4]];
  }
  function setAsideReason(p) { return p[4] === 'Wrapper' ? 'Wrapped or versioned' : p[4]; }
  function accounting() {
    var counts = SEG.map(function () { return 0; });
    D.all.forEach(function (p) { counts[ledgerSegment(p)] += 1; });
    var total = D.all.length;
    // D.all is sorted by TVL, largest first, so the first twelve set-asides are the largest.
    var aside = D.all.filter(function (p) { return ledgerSegment(p) >= 4; });
    var top = aside.slice(0, 12);
    var half = Math.ceil(top.length / 2);
    function cells(p, n) { return p ? [td(String(n), 'num dim'), td(p[1], 'name'), td(money(p[2]), 'num'), td(setAsideReason(p), 'dim')] : []; }
    var rows = top.slice(0, half).map(function (p, i) { return h('tr', null, cells(p, i + 1).concat(cells(top[i + half], i + half + 1))); });
    return h('section', { class: 'panel acct' }, [
      h('div', null, [
        h('h3', null, ['Every protocol accounted for ', h('span', { class: 'cnt', text: total + ' in the snapshot' })]),
        h('div', { class: 'stack', role: 'img', 'aria-label': 'All ' + total + ' protocols by status' }, counts.map(function (n, i) {
          return h('i', { class: SEG[i][1], style: 'flex:' + n, title: SEG[i][0] + ' ' + n });
        })),
        h('ul', { class: 'legend' }, counts.map(function (n, i) {
          return h('li', null, [h('i', { class: SEG[i][1] }), SEG[i][0] + ' ', h('b', { text: String(n) })]);
        })),
      ]),
      h('div', null, [
        h('h3', { text: 'Never ranked: the ' + top.length + ' largest set-asides' }),
        table('mini never', ['#', 'Protocol', th('TVL', 'num'), 'Reason', '#', 'Protocol', th('TVL', 'num'), 'Reason'], rows),
        h('p', { class: 'say', text: 'These ' + aside.length + ' record no token in DefiLlama, but they are exchange custody, bridges and wrapped or staked receipts of assets that already trade, so a radar that ranks them is ranking things that will not launch.' }),
      ]),
    ]);
  }

  function integrity() {
    var a = AUDIT;
    var n = D.rows.length;
    var checks = [
      [a.recomputed === n, [a.recomputed + '/' + n + ' values recomputed in this page by ', codeName('impliedValue()')]],
      [a.ranks, ['ranks 1–' + n + ' in order']],
      [a.order, ['values never rise']],
      [a.watch === D.watchlist.length, ['watchlist ' + a.watch + '/' + D.watchlist.length]],
      [a.ledger === D.counts.protocols, ['ledger ' + a.ledger + '/' + D.counts.protocols]],
      [a.steps, ['4–8 steps per plan, each costed and timed']],
    ];
    return h('section', { class: 'checks', 'aria-label': 'Integrity checks run in this page' }, checks.map(function (c) {
      return h('span', { class: 'check ' + (c[0] ? 'ok' : 'no') }, [c[0] ? '✓ ' : '✗ '].concat(c[1]));
    }));
  }

  // Value-model terms in the order tried; miss is the held-out median miss (null: applied after the fit, not scored).
  function valueTermRows() {
    return [
      { term: 'Category median multiple', short: 'category', miss: EV.baseline.median, kept: false },
      { term: 'Flat multiple (cap moves 1:1 with TVL)', short: 'flat', miss: EV.flat.median, kept: false },
      { term: 'Fitted TVL slope, β ' + EV.beta[1].toFixed(2), short: 'Fitted TVL slope', miss: EV.heldout.loo_median, kept: EV.kept.indexOf('log TVL') >= 0 },
      { term: '7-day carry, clamped ±25%', short: '7-day carry', miss: null, kept: true },
    ];
  }
  function valueTermsTile() {
    var rows = valueTermRows();
    var kept = rows.filter(function (r) { return r.kept; }).map(function (r) { return r.short; });
    // Dropped terms read closest miss first.
    var dropped = rows.filter(function (r) { return !r.kept; }).sort(function (a, b) { return a.miss - b.miss; }).map(function (r) { return r.short; }).join(' and ');
    var line = kept.join(' and ') + '.' + (dropped ? ' ' + dropped.charAt(0).toUpperCase() + dropped.slice(1) + ' multiples miss more.' : '');
    return ['Value terms kept', kept.length + ' of ' + rows.length, line];
  }

  function valueTerms() {
    return panel('Value model · terms tried in order', [
      table('mini', ['Term', th('Held-out miss', 'num'), 'Status'], valueTermRows().map(function (r) {
        return h('tr', null, [td(r.term), td(r.miss === null ? 'applied after the fit' : times(r.miss), 'num'), h('td', null, [r.kept ? tag('kept', 'ok') : tag('not kept', 'no')])]);
      })),
      h('p', { class: 'say', text: 'The fitted slope cuts the median held-out miss from ' + times(EV.flat.median) + ' to ' + times(EV.heldout.loo_median) + ', and still wins on a walk-forward split (' + times(EV.heldout.walk_median) + ' vs ' + times(EV.baseline.walk_median) + '). The flat and category multiples miss by more, so they are dropped; the carry is a bounded one-week trend, not a fitted term.' }),
    ]);
  }

  function oddsTerms() {
    var t = EV.odds_terms;
    var last = t[t.length - 1];
    var worst = t.slice(1).reduce(function (m, x) { return x.brier > m.brier ? x : m; }, t[1]);
    return panel('Token odds · terms tried in order', [
      table('mini', ['Term', th('Brier', 'num'), th('AUC', 'num'), th('vs prior', 'num'), 'Status'], t.map(function (term, i) {
        var d = i ? term.brier - t[i - 1].brier : 0;
        var badge = !i ? tag('baseline', 'neutral') : d < 0 ? tag('kept', 'ok') : tag('in model · shrunk', 'mid');
        return h('tr', null, [
          td((i ? '+ ' : '') + term.term), td(term.brier.toFixed(3), 'num'), td(term.auc.toFixed(3), 'num'),
          td(i ? signed(d, 3) : '—', 'num ' + (d < 0 ? 'up' : d > 0 ? 'down' : '')), h('td', null, [badge]),
        ]);
      })),
      h('p', { class: 'say', text: 'Years without a token cuts the Brier score from ' + t[0].brier.toFixed(3) + ' (base rate) to ' + t[1].brier.toFixed(3) + '. The 7-day and TVL cells stay in the model, shrunk toward the years cell, and cost a little on the held-out half (up to ' + worst.brier.toFixed(3) + '). Category gives some back (' + last.brier.toFixed(3) + '). The final odds still beat the base rate by ' + (D.odds.base_brier - D.odds.brier).toFixed(3) + '.' }),
    ]);
  }

  function tabs(active) {
    return h('nav', { class: 'tabs', role: 'tablist' }, [
      ['', 'Board · ' + D.counts.board + ' ranked'],
      ['ledger', 'Ledger · all ' + D.counts.protocols],
      ['comps', 'Token already trades · ' + D.comparables.length + ' comparables, not ranked'],
      ['model', 'Model & validation'],
    ].map(function (t) {
      return h('button', { type: 'button', role: 'tab', 'aria-selected': String(active === t[0]), text: t[1], onclick: function () { navigate(t[0]); } });
    }));
  }

  // ---------- board ----------
  function matches(row, skip) {
    if (state.watch && !row.watchlist) return false;
    if (state.category && row.category !== state.category) return false;
    if (state.chain && row.chains.indexOf(state.chain) < 0) return false;
    if (skip !== 'verdict' && state.verdict && selectedEconomics(row).v !== state.verdict) return false;
    var q = state.q.trim().toLowerCase();
    return !q || (row.name + ' ' + row.category + ' ' + row.chains.join(' ')).toLowerCase().indexOf(q) >= 0;
  }
  var KEYS = {
    rank: function (r) { return r.rank; }, tvl: function (r) { return r.tvl_usd; },
    change: function (r) { return r.change_7d === null ? -1e18 : r.change_7d; }, age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    odds: function (r) { return r.p_token; }, launch: function (r) { return r.launch_value_usd; }, implied: function (r) { return r.implied_value_usd; },
    net: function (r) { return selectedEconomics(r).net; }, hour: function (r) { return selectedEconomics(r).hour; },
  };
  function rowsShown() {
    var key = KEYS[state.sort.key];
    var dir = state.sort.dir;
    return D.rows.filter(function (r) { return matches(r); }).sort(function (a, b) {
      var x = key(a);
      var y = key(b);
      return x !== y ? (x < y ? -dir : dir) : a.rank - b.rank;
    });
  }
  function sortBtn(label, key) {
    var on = state.sort.key === key;
    return h('button', {
      type: 'button', class: 'sort' + (on ? ' on' : ''), 'aria-sort': on ? (state.sort.dir === 1 ? 'ascending' : 'descending') : null,
      text: label + (on ? (state.sort.dir === 1 ? ' ▲' : ' ▼') : ''),
      onclick: function () {
        if (on) state.sort.dir = -state.sort.dir;
        else state.sort = { key: key, dir: key === 'rank' ? 1 : -1 };
        render();
      },
    });
  }
  function sortTh(label, key, cls) { return h('th', { class: (cls || 'num') + (state.sort.key === key ? ' sorted' : '') }, [sortBtn(label, key)]); }

  function segmentButtons(items, cur, set, attr) {
    return h('div', { class: 'seg' }, items.map(function (it) {
      var a = { type: 'button', 'aria-pressed': String(cur === it[0]), text: it[1], onclick: function () { set(it[0]); render(); } };
      a[attr] = String(it[0]);
      return h('button', a);
    }));
  }
  function select(id, label, list, cur, set) {
    return h('label', { class: 'field' }, [h('span', { text: label }), h('select', { id: id, onchange: function (ev) { set(ev.target.value); render(); } }, [h('option', { value: '', text: 'All' })].concat(list.map(function (v) {
      return h('option', { value: v, text: v, selected: v === cur ? 'selected' : null });
    })))]);
  }
  function valuesByCount(f) {
    var n = {};
    D.rows.forEach(function (r) { [].concat(f(r)).forEach(function (v) { n[v] = (n[v] || 0) + 1; }); });
    return Object.keys(n).sort(function (a, b) { return n[b] - n[a] || (a < b ? -1 : 1); });
  }
  var CATS = valuesByCount(function (r) { return r.category; });
  var CHAINS = valuesByCount(function (r) { return r.chains; });

  function controls(rows) {
    var t = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    var pool = D.rows.filter(function (r) { return matches(r, 'verdict'); });
    pool.forEach(function (r) { t[selectedEconomics(r).v] += 1; });
    var chips = [];
    function chip(text, clear) { chips.push(h('button', { type: 'button', class: 'chip', text: text + ' ×', 'aria-label': 'Remove filter ' + text, onclick: function () { clear(); render(); } })); }
    if (state.verdict) chip('Verdict: ' + state.verdict, function () { state.verdict = ''; });
    if (state.category) chip('Category: ' + state.category, function () { state.category = ''; });
    if (state.chain) chip('Chain: ' + state.chain, function () { state.chain = ''; });
    if (state.watch) chip('Watchlist only', function () { state.watch = false; });
    if (state.q.trim()) chip('Search: ' + state.q.trim(), function () { state.q = ''; });
    if (state.sort.key !== 'rank') chip('Sorted by ' + SORTNAME[state.sort.key] + (state.sort.dir === 1 ? ' ▲' : ' ▼'), function () { state.sort = { key: 'rank', dir: 1 }; });
    var tvl = 0;
    var imp = 0;
    rows.forEach(function (r) { tvl += r.tvl_usd; imp += r.implied_value_usd; });
    return h('section', { class: 'controls' }, [
      h('div', { class: 'crow' }, [
        segmentButtons([['', 'All ' + pool.length], ['FARM', 'FARM ' + t.FARM], ['MARGINAL', 'MARGINAL ' + t.MARGINAL], ['SKIP', 'SKIP ' + t.SKIP]], state.verdict, function (v) { state.verdict = v; }, 'data-verdict'),
        select('category', 'Category', CATS, state.category, function (v) { state.category = v; }),
        select('chain', 'Chain', CHAINS, state.chain, function (v) { state.chain = v; }),
        h('label', { class: 'field check-f' }, [h('input', { id: 'watch', type: 'checkbox', checked: state.watch ? 'checked' : null, onchange: function (ev) { state.watch = ev.target.checked; render(); } }), 'Watchlist only']),
        h('input', { id: 'q', type: 'search', placeholder: 'Search name, category, chain', 'aria-label': 'Search', value: state.q, oninput: function (ev) { state.q = ev.target.value; render(); } }),
      ]),
      h('div', { class: 'crow' }, [
        h('span', { class: 'sandbox', text: 'Sandbox: deposit and drop share rerun every verdict, net and net/hour; ranks and implied values do not move.' }),
        h('span', { class: 'field' }, [h('span', { text: 'Deposit' }), segmentButtons([['1000', '$1k'], ['10000', '$10k']], state.deposit, function (v) { state.deposit = v; }, 'data-dep')]),
        h('span', { class: 'field' }, [h('span', { text: 'Drop share' }), segmentButtons([[0.035, '3.5%'], [0.07, '7%'], [0.14, '14%']], state.share, function (v) { state.share = v; }, 'data-share')]),
      ].concat(chips, [
        chips.length ? h('button', { type: 'button', id: 'reset', class: 'link', text: 'Clear all', onclick: function () { state = fresh(); render(); } }) : null,
        h('span', { class: 'shown' }, [h('b', { text: rows.length + ' of ' + D.rows.length + ' rows' }), ' · ' + money(tvl) + ' TVL · ' + money(imp) + ' implied']),
      ])),
    ]);
  }
  var SORTNAME = { rank: 'rank', tvl: 'TVL', change: '7d', age: 'no-token age', odds: 'odds', launch: 'value if it launches', implied: 'implied value', net: 'net', hour: 'net/hour' };

  var LO = Math.log(Math.min.apply(null, D.rows.map(function (r) { return Math.max(1, r.low_value_usd); })));
  var HI = Math.log(Math.max.apply(null, D.rows.map(function (r) { return r.high_value_usd; })));
  function rangePosition(v) { return ((Math.log(Math.max(1, v)) - LO) / (HI - LO) * 100).toFixed(1) + '%'; }
  function rangeBar(r) {
    return h('div', { class: 'rbar', title: 'p25–p75 ' + money(r.low_value_usd) + '–' + money(r.high_value_usd) }, [
      h('span', { style: 'left:' + rangePosition(r.low_value_usd) + ';right:calc(100% - ' + rangePosition(r.high_value_usd) + ')' }),
      h('i', { style: 'left:' + rangePosition(r.implied_value_usd) }),
    ]);
  }
  function oddsBar(p) {
    return h('div', { class: 'odds' }, [h('span', { class: 'obar' }, [h('i', { style: 'width:' + Math.round(p * 100) + '%' })]), pct(p)]);
  }
  function tierTag(row) {
    if (row.watchlist) return tag('Watchlist', 'accent');
    return row.tvl_usd < D.floor_usd ? tag('Early', 'neutral') : null;
  }

  function board() {
    var rows = rowsShown();
    var body = rows.map(function (r) {
      var e = selectedEconomics(r);
      return h('tr', { class: 'row', tabindex: '0', onclick: function () { navigate(r.slug); }, onkeydown: function (ev) { if (ev.key === 'Enter') navigate(r.slug); } }, [
        h('td', { class: 'num rk' }, [h('b', { text: String(r.rank) }), h('small', { text: r.rank_lo + '–' + r.rank_hi })]),
        h('td', { class: 'proto' }, [h('div', null, [h('a', { href: '#' + r.slug, class: 'name', text: r.name }), ' ', tierTag(r)]), h('small', { text: r.category + ' · ' + r.primary_chain })]),
        td(money(r.tvl_usd), 'num'),
        td(change7(r.change_7d), 'num ' + (r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : '')),
        td(ageText(r.age_days), 'num'),
        h('td', { class: 'num' }, [oddsBar(r.p_token)]),
        td(money(r.launch_value_usd), 'num'),
        h('td', { class: 'num imp' }, [h('b', { text: money(r.implied_value_usd) }), rangeBar(r)]),
        h('td', { class: 'farm' }, [h('div', null, [pill(e.v), ' ', h('b', { class: e.net > 0 ? 'up' : 'down', text: money(e.net) }), h('span', { class: 'ph', text: ' · ' + money(e.hour) + '/h' })]), h('small', { class: 'math', text: 'drop ' + money(e.drop) + ' − gas+fees ' + money(r.gas_total_usd + e.fee) + ' − T-bill ' + money(e.bill) }), h('small', { text: r.hold_days + ' d · ' + planSteps(r).length + ' steps' })]),
      ]);
    });
    return h('div', { id: 'main' }, [
      controls(rows),
      rows.length ? table('board', [
        sortTh('#', 'rank'), th('Protocol'), sortTh('TVL', 'tvl'), sortTh('7d', 'change'), sortTh('No-token age', 'age'), sortTh('Odds', 'odds'),
        sortTh('If it launches', 'launch'), sortTh('Implied value', 'implied'),
        h('th', { class: 'farm' + (state.sort.key === 'net' || state.sort.key === 'hour' ? ' sorted' : '') }, ['Farm: ', sortBtn('Net', 'net'), ' / ', sortBtn('Net/hour', 'hour')]),
      ], body) : h('p', { class: 'empty', text: 'No row matches these filters. Remove a chip or press Clear all.' }),
      state.verdict === 'FARM' || state.sort.key === 'hour' ? marginals() : null,
    ]);
  }

  function marginals() {
    var near = D.rows.filter(function (r) { return matches(r, 'verdict') && selectedEconomics(r).v === 'MARGINAL'; })
      .sort(function (a, b) { return selectedEconomics(b).hour - selectedEconomics(a).hour; }).slice(0, 5);
    if (!near.length) return null;
    return panel('Closest marginals · just miss the FARM bar', [
      table('mini', ['Protocol', th('Net', 'num'), th('Net/hour', 'num'), 'Hurdle it fails'], near.map(function (r) {
        var e = selectedEconomics(r);
        return h('tr', { class: 'row', onclick: function () { navigate(r.slug); } }, [td(r.name), td(money(e.net), 'num up'), td(money(e.hour), 'num down'),
          td('Pays, but ' + money(e.hour) + '/h is under the $' + BAR + '/h bar: it needs ' + money((BAR - e.hour) * r.work_minutes / 60) + ' more net for ' + r.work_minutes + ' min of work.')]);
      })),
    ], 'marg');
  }
  function planSteps(row) { return D.plans[row.slug][state.deposit === '1000' ? '1000' : '10000']; }

  // ---------- detail ----------
  var YB = { 'under-1y': 'under 1 year', '1y': '1–2 years', '2y': '2–3 years', '3y-plus': '3+ years', unknown: 'unknown age' };
  var GB = { down: 'falling (≤ −10% 7d)', flat: 'flat 7d', up: 'rising (≥ +10% 7d)', missing: 'no 7-day print' };
  var TB = { '50-100m': '$50–100M', '100-250m': '$100–250M', '250m-1b': '$250M–1B', 'over-1b': 'over $1B' };

  function valueBuildUp(r) {
    var size = sizeValue(r.tvl_usd);
    var carry = carryOf(r.change_7d, D.median_change_7d);
    var launch = size * carry;
    var p = oddsOf(r.age_days, r.change_7d, r.tvl_usd, r.category);
    var steps = [
      ['TVL', '', money(r.tvl_usd), 'DefiLlama snapshot ' + D.as_of],
      ['× size multiple', '× ' + (size / r.tvl_usd).toFixed(4), money(size), 'Cap/TVL from the slope fitted on ' + EV.comparable_count + ' traded tokens (β ' + EV.beta[1].toFixed(3) + '); held-out miss ' + times(EV.heldout.loo_median)],
      ['× 7-day carry', '× ' + carry.toFixed(3), money(launch), '7d ' + change7(r.change_7d) + ' vs snapshot median ' + signed(D.median_change_7d, 1) + '%, clamped to ±25%'],
      ['= value if it launches', '', money(r.launch_value_usd), 'What the token would be worth on day one'],
      ['× token odds', '× ' + pct(p), money(launch * p), 'Peers: ' + YB[yearBand(r.age_days)] + ' without a token, ' + GB[growthBand(r.change_7d)] + ', TVL ' + TB[tvlBand(r.tvl_usd)] + ', ' + r.category + '; matched on ' + r.odds_level],
    ];
    var body = steps.map(function (s, i) {
      return h('tr', null, [td(String(i + 1), 'num dim'), td(s[0]), td(s[1], 'num'), td(s[2], 'num'), td(s[3], 'dim')]);
    });
    body.push(h('tr', { class: 'total' }, [td('6', 'num dim'), td('= implied value'), td(''), td(money(r.implied_value_usd), 'num'), td('Range ' + money(r.low_value_usd) + '–' + money(r.high_value_usd) + ' (p25–p75 of the fit residual)', 'dim')]));
    return panel('How the figure is made', [
      table('mini made', [th('Step', 'num'), 'Factor', th('Multiplier', 'num'), th('Running value', 'num'), 'Evidence'], body),
      h('p', { class: 'say', text: 'Tried and not used: a flat multiple (held-out miss ' + times(EV.flat.median) + ') and the category median multiple (' + times(EV.baseline.median) + '). The odds term ladder is on the Model & validation tab.' }),
    ], 'span7');
  }

  // Percent change: two decimals when it would round to 0.0%, and '<0.01%' below that, so no signed zero prints.
  function changeText(p) { return p !== 0 && Math.abs(p) < 0.01 ? '<0.01%' : signed(p, p !== 0 && Math.abs(p) < 0.05 ? 2 : 1) + '%'; }
  function valueSensitivity(r) {
    var base = impliedValue(r.tvl_usd, r.change_7d, r.age_days, r.category);
    var frac = D.exit_tvl_fraction;
    var cases = [
      ['As recorded', base],
      ['TVL −' + Math.round((1 - frac) * 100) + '%', impliedValue(r.tvl_usd * frac, r.change_7d, r.age_days, r.category)],
      ['TVL ×2', impliedValue(r.tvl_usd * 2, r.change_7d, r.age_days, r.category)],
      ['7-day change at 0%', impliedValue(r.tvl_usd, 0, r.age_days, r.category)],
      ['One year older (older peers record a token more often)', r.age_days === null ? null : impliedValue(r.tvl_usd, r.change_7d, r.age_days + 365, r.category)],
    ];
    return panel('What moves the value', [
      table('mini', ['Case', th('Implied value', 'num'), th('Change', 'num')], cases.map(function (c, i) {
        if (c[1] === null) return h('tr', null, [td(c[0]), td('—', 'num'), td('no listing date', 'num dim')]);
        var d = c[1] - base;
        return h('tr', { class: i ? null : 'total' }, [td(c[0]), td(money(c[1]), 'num'),
          td(i ? changeText(d / base * 100) + ' (' + (d < 0 ? '−' : '+') + money(Math.abs(d)) + ')' : '—', 'num ' + (d > 0 ? 'up' : d < 0 ? 'down' : ''))]);
      })),
      h('p', { class: 'say', text: 'Each line reruns impliedValue() in this page with one input changed and the rest as recorded.' }),
    ]);
  }

  function peers(r) {
    var L = EV.line;
    var list = D.comparables.map(function (c) {
      return { c: c, d: Math.abs(Math.log(c.tvl_usd / r.tvl_usd)), same: c.category === r.category ? 0 : 1 };
    }).sort(function (a, b) { return a.same - b.same || a.d - b.d || (a.c.slug < b.c.slug ? -1 : 1); }).slice(0, 5);
    return panel('Nearest priced peers', [
      table('mini', ['Peer', th('TVL', 'num'), th('Market cap', 'num'), th('Cap/TVL', 'num'), th('Curve value', 'num'), th('Miss', 'num')], list.map(function (x) {
        var c = x.c;
        var fit = Math.pow(10, L.intercept + L.slope * Math.log10(c.tvl_usd));
        var miss = Math.max(fit / c.mcap_usd, c.mcap_usd / fit);
        return h('tr', null, [h('td', null, [c.name, h('small', { text: c.category })]), td(money(c.tvl_usd), 'num'), td(money(c.mcap_usd), 'num'), td(times(c.mcap_tvl), 'num'), td(money(fit), 'num'), td(times(miss), 'num')]);
      })),
      h('p', { class: 'say', text: 'Same category first, then nearest TVL. Curve value is the fitted size curve at the peer’s TVL (in-sample); miss is the factor between it and the traded cap.' }),
    ], 'span5');
  }

  function farmVerdict(r) {
    var dep = Number(state.deposit);
    var e = economicsAt(r, dep, state.share);
    var why = e.v === 'FARM'
      ? 'Pays: net ' + money(e.net) + ' and ' + money(e.hour) + '/h clear the $' + BAR + '/h bar.'
      : e.v === 'MARGINAL'
        ? 'Pays a little: net ' + money(e.net) + ', but ' + money(e.hour) + '/h is under the $' + BAR + '/h bar.'
        : 'Does not pay: the modelled drop of ' + money(e.drop) + ' does not cover gas, fees and the T-bill charge. Net ' + money(e.net) + '.';
    var shares = [0.035, 0.07, 0.14];
    var deps = [1000, 10000];
    return panel('Farm verdict', [
      h('p', { class: 'verdict' }, [pill(e.v), ' ', why]),
      h('dl', { class: 'calc' }, [
        ['At risk', '$' + dep.toLocaleString('en-US') + ' for ' + r.hold_days + ' days'], ['Modelled drop', money(e.drop) + ' = implied × ' + pct(state.share) + ' × deposit ÷ (TVL + deposit)'],
        ['Gas', '− ' + money(r.gas_total_usd)], ['Fees', '− ' + money(e.fee)], ['T-bill 4% over the hold', '− ' + money(e.bill)],
        ['Net', money(e.net)], ['Net per hands-on hour', money(e.hour) + ' over ' + r.work_minutes + ' min'],
      ].reduce(function (a, x) { return a.concat([h('dt', { text: x[0] }), h('dd', { text: x[1] })]); }, [])),
      table('mini grid', [th('Drop share'), th('$1k deposit', 'num'), th('$10k deposit', 'num')], shares.map(function (s) {
        return h('tr', null, [th(pct(s))].concat(deps.map(function (d) {
          var c = economicsAt(r, d, s);
          var on = d === dep && s === state.share;
          return h('td', { class: 'num ' + (c.net > 0 ? 'pos' : 'neg') + (on ? ' on' : '') }, [money(c.net) + ' ', pill(c.v)]);
        })));
      })),
    ], 'span5');
  }

  function txCount(cost) {
    if (!/gas|on-chain/.test(cost)) return '0';
    return /if you send/.test(cost) ? '0–1' : '1';
  }
  function whenLabel(role, hold) {
    if (role === 'safety' || role === 'open') return 'Day 0';
    if (role === 'follow') return 'Day 0–1';
    if (role === 'hold') return 'Days 0–' + hold;
    if (role === 'weekly') return 'Weekly ×' + Math.max(1, Math.round(hold / 7));
    if (role === 'close') return 'Day ' + hold;
    return 'Each move';
  }
  function farmPlanTable(r) {
    var steps = planSteps(r);
    var dep = Number(state.deposit);
    var e = economicsAt(r, dep, state.share);
    var body = steps.map(function (s, i) {
      return h('tr', null, [td(String(i + 1), 'num dim'), td(whenLabel(s.role, r.hold_days)), td(s.act, 'act'), td(s.cost), td(s.time), td(txCount(s.cost), 'num')]);
    });
    body.push(h('tr', { class: 'total' }, [td(''), td('Total'), td(steps.length + ' steps over ' + r.hold_days + ' days on ' + money(dep) + '. Net ' + money(e.net) + '.'), td(money(r.gas_total_usd) + ' gas + ' + money(e.fee) + ' fees'), td(r.work_minutes + ' min hands-on'), td('', 'num')]));
    return panel('Farm plan', [table('mini plan', [th('Step', 'num'), 'When', 'What to do', 'Cost', 'Hands-on time', th('Tx', 'num')], body)], 'span12');
  }

  function detail(r) {
    var check = impliedValue(r.tvl_usd, r.change_7d, r.age_days, r.category);
    var chains = r.chains.slice(0, 4).join(', ') + (r.chains.length > 4 ? ' +' + (r.chains.length - 4) + ' more' : '');
    return h('article', { id: 'main', class: 'detail' }, [
      h('section', { class: 'panel dhead span12' }, [
        h('div', null, [
          h('a', { href: '#', class: 'back', text: '← Board', onclick: function (ev) { ev.preventDefault(); navigate(''); } }),
          h('h2', null, [r.name + ' ', tierTag(r), ' ', pill(selectedEconomics(r).v)]),
          h('p', { class: 'rk' }, [h('b', { text: '#' + r.rank + ' of ' + D.rows.length }), ' · rank range ' + r.rank_lo + '–' + r.rank_hi + ' across resampled fits']),
          h('p', { class: 'dim', text: r.category + ' · ' + chains + ' · ' + ageText(r.age_days) + ' listed with no token' + (r.listed_at ? ' (since ' + r.listed_at + ')' : '') }),
        ]),
        h('div', { class: 'ivbox' }, [
          h('span', { class: 'lbl', text: 'Implied value' }),
          h('span', { class: 'big', text: money(r.implied_value_usd) }),
          h('span', { class: 'dim', text: 'range ' + money(r.low_value_usd) + '–' + money(r.high_value_usd) + ' (p25–p75)' }),
          h('span', { class: 'check ' + (check === r.implied_value_usd ? 'ok' : 'no'), text: (check === r.implied_value_usd ? '✓ recomputed in this page: ' : '✗ page gets ') + '$' + check.toLocaleString('en-US') }),
        ]),
      ]),
      h('div', { class: 'col span8' }, [valueBuildUp(r),
        panel('Size curve · traded tokens, this protocol marked', [scatter(r), h('p', { class: 'say', text: 'Dots: ' + EV.comparable_count + ' tokens that trade. Line: fitted cap against TVL. Shaded: p25–p75 band. Ring: ' + r.name + ' at its value if it launches.' })]), farmPlanTable(r)]),
      h('div', { class: 'col span4' }, [farmVerdict(r), peers(r), valueSensitivity(r)]),
    ]);
  }

  function logLabel(p) {
    var v = Math.pow(10, p);
    return v >= 1e9 ? '$' + Math.round(v / 1e9) + 'B' : v >= 1e6 ? '$' + Math.round(v / 1e6) + 'M' : v >= 1e3 ? '$' + Math.round(v / 1e3) + 'k' : '$' + Math.round(v);
  }
  function scatter(mark) {
    var W = 820, H = mark ? 200 : 420, L = 64, R = 16, T = 12, B = 44;
    var ln = EV.line;
    var pts = EV.scatter.map(function (p) { return { x: Math.log10(p.tvl), y: Math.log10(p.mcap) }; });
    if (mark) pts.push({ x: Math.log10(mark.tvl_usd), y: Math.log10(Math.max(1, mark.launch_value_usd)), m: true });
    function scatterY(x) { return ln.intercept + ln.slope * x; }
    var xs = pts.map(function (p) { return p.x; });
    var ys = pts.map(function (p) { return p.y; });
    var x0 = Math.min.apply(null, xs) - 0.12, x1 = Math.max.apply(null, xs) + 0.12;
    var y0 = Math.min(Math.min.apply(null, ys), scatterY(x0) + EV.band.low), y1 = Math.max(Math.max.apply(null, ys), scatterY(x1) + EV.band.high);
    var pad = (y1 - y0) * 0.06;
    y0 -= pad; y1 += pad;
    function xScale(x) { return (L + (x - x0) / (x1 - x0) * (W - L - R)).toFixed(1); }
    function yScale(y) { return (T + (y1 - y) / (y1 - y0) * (H - T - B)).toFixed(1); }
    var k = [];
    for (var a = Math.ceil(x0); a <= x1; a += 1) {
      k.push(svgNode('line', { class: 'grid', x1: xScale(a), y1: T, x2: xScale(a), y2: H - B }), svgNode('text', { x: xScale(a), y: H - B + 16, 'text-anchor': 'middle', text: logLabel(a) }));
    }
    for (var b = Math.ceil(y0); b <= y1; b += 1) {
      k.push(svgNode('line', { class: 'grid', x1: L, y1: yScale(b), x2: W - R, y2: yScale(b) }), svgNode('text', { x: L - 6, y: Number(yScale(b)) + 4, 'text-anchor': 'end', text: logLabel(b) }));
    }
    k.push(svgNode('text', { class: 'ax', x: (L + W - R) / 2, y: H - 6, 'text-anchor': 'middle', text: 'TVL (log scale)' }));
    k.push(svgNode('text', { class: 'ax', x: 14, y: (T + H - B) / 2, transform: 'rotate(-90 14 ' + (T + H - B) / 2 + ')', 'text-anchor': 'middle', text: 'Market cap (log)' }));
    k.push(svgNode('polygon', { class: 'band', points: [[x0, EV.band.high], [x1, EV.band.high], [x1, EV.band.low], [x0, EV.band.low]].map(function (q) { return xScale(q[0]) + ',' + yScale(scatterY(q[0]) + q[1]); }).join(' ') }));
    pts.forEach(function (p) { if (!p.m) k.push(svgNode('circle', { class: 'dot', cx: xScale(p.x), cy: yScale(p.y), r: 3 })); });
    k.push(svgNode('line', { class: 'fit', x1: xScale(x0), y1: yScale(scatterY(x0)), x2: xScale(x1), y2: yScale(scatterY(x1)) }));
    pts.forEach(function (p) {
      if (p.m) k.push(svgNode('circle', { class: 'mark', cx: xScale(p.x), cy: yScale(p.y), r: 7 }), svgNode('text', { class: 'mlbl', x: Number(xScale(p.x)) + 11, y: Number(yScale(p.y)) + 4, text: mark.name }));
    });
    return svgNode('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Market cap against TVL for traded tokens, log scales, with the fitted line and p25–p75 band' }, k);
  }

  // ---------- other tabs ----------
  var WHY = {
    CEX: 'Centralised exchange: custody balances, not a protocol waiting on a token',
    Bridge: 'Bridge: TVL is assets in transit or wrapped',
    'Liquid staking': 'Liquid staking or restaking: TVL is staked principal',
    Wrapper: 'Stablecoin wrapper of another asset',
    'Wrapped or versioned': 'Wrapped, staked or versioned copy of another protocol',
    Other: 'Not a pre-token protocol',
  };
  function ledgerReason(p) {
    if (p[4] === 'Ranked') { var r = rowBySlug(p[0]); return 'Records no token; ranked #' + r.rank + ' at ' + money(r.implied_value_usd); }
    if (p[4] === 'Records a token') return p[5] > 0 ? 'Token trades at ' + money(p[5]) + ' market cap; used as a priced comparable' : 'Records a token id or symbol but no market cap; not ranked, not a comparable';
    return WHY[p[4]] || WHY.Other;
  }
  function ledgerTab() {
    var q = state.lq.trim().toLowerCase();
    var list = D.all.filter(function (p) {
      var s = SEG[ledgerSegment(p)][0];
      if (state.ls && s.indexOf(state.ls) !== 0) return false;
      return !q || (p[1] + ' ' + p[3]).toLowerCase().indexOf(q) >= 0;
    });
    var kinds = ['Ranked', 'Records a token', 'Set aside'];
    return h('div', { id: 'main' }, [
      accounting(),
      h('section', { class: 'controls' }, [h('div', { class: 'crow' }, [
        segmentButtons([['', 'All ' + D.all.length]].concat(kinds.map(function (k) { return [k, k + ' ' + D.all.filter(function (p) { return SEG[ledgerSegment(p)][0].indexOf(k) === 0; }).length]; })), state.ls, function (v) { state.ls = v; }, 'data-ledger'),
        h('input', { id: 'lq', type: 'search', placeholder: 'Search name or category', 'aria-label': 'Search the ledger', value: state.lq, oninput: function (ev) { state.lq = ev.target.value; render(); } }),
        h('span', { class: 'shown' }, [h('b', { text: list.length + ' of ' + D.all.length }), ' protocols, largest TVL first']),
      ])]),
      table('board ledger', ['Protocol', 'Category', th('TVL', 'num'), 'Status', 'Why'], list.map(function (p) {
        var s = ledgerSegment(p);
        return h('tr', { class: s < 2 ? 'row' : null, onclick: s < 2 ? function () { navigate(p[0]); } : null }, [
          td(p[1], 'name'), td(p[3] || '—', 'dim'), td(money(p[2]), 'num'),
          h('td', null, [tag(s === 2 ? 'Priced comparable' : SEG[s][0].split(' · ')[0], s < 2 ? 'accent' : s < 4 ? 'neutral' : 'no')]), td(ledgerReason(p), 'dim'),
        ]);
      })),
    ]);
  }

  function compsTab() {
    var L = EV.line;
    var list = D.comparables.slice().sort(function (a, b) { return b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1); });
    return h('div', { id: 'main' }, [
      h('p', { class: 'note', text: 'These ' + list.length + ' protocols already have a traded token. They are kept apart from the board: never ranked, only used to fit the size curve. Curve value is the fitted cap at that TVL.' }),
      table('board', ['Protocol', 'Category', th('TVL', 'num'), th('Market cap', 'num'), th('Cap/TVL', 'num'), th('Curve value', 'num'), th('7d', 'num')], list.map(function (c) {
        return h('tr', null, [td(c.name + (c.symbol ? ' · ' + c.symbol : ''), 'name'), td(c.category, 'dim'), td(money(c.tvl_usd), 'num'), td(money(c.mcap_usd), 'num'), td(times(c.mcap_tvl), 'num'),
          td(money(Math.pow(10, L.intercept + L.slope * Math.log10(c.tvl_usd))), 'num'), td(change7(c.change_7d), 'num')]);
      })),
    ]);
  }

  function modelTab() {
    var m = D.method;
    return h('div', { id: 'main', class: 'detail' }, [
      panel('Formula', [h('p', { class: 'mono', text: m.formula }), h('p', { class: 'say', text: m.thesis })], 'span12'),
      h('div', { class: 'span6' }, [valueTerms()]), h('div', { class: 'span6' }, [oddsTerms()]),
      panel('Size curve · ' + EV.comparable_count + ' traded tokens', [scatter(null), h('p', { class: 'say', text: 'Slope ' + EV.line.slope.toFixed(3) + ' on log scales. The band is the 25th to 75th residual; ' + Math.round(EV.band_coverage * 100) + '% of held-out tokens fall inside it.' })], 'span8'),
      panel('Caveats', [h('ul', { class: 'say' }, m.caveats.concat(['“Records no token” in DefiLlama is not the same as “has no token”.', m.separation, m.farm]).map(function (c) { return h('li', { text: c }); }))], 'span4'),
    ]);
  }

  // ---------- render ----------
  function render() {
    var active = document.activeElement;
    var keep = active && active.id ? active.id : '';
    var pos = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    var hash = route();
    var row = rowBySlug(hash);
    var tab = row ? '' : ({ ledger: 1, comps: 1, model: 1 }[hash] ? hash : '');
    var kids = [header()];
    if (row) kids.push(tabs(''), detail(row));
    else if (tab === 'ledger') kids.push(tabs(tab), ledgerTab());
    else if (tab === 'comps') kids.push(tabs(tab), compsTab());
    else if (tab === 'model') kids.push(tabs(tab), modelTab());
    else {
      var plain = !state.verdict && !state.category && !state.chain && !state.watch && !state.q.trim() && state.sort.key === 'rank';
      if (plain) kids.push(formula(), tiles(), accounting(), integrity(), h('div', { class: 'two' }, [valueTerms(), oddsTerms()]));
      else kids.push(tiles(), integrity());
      kids.push(tabs(''), board());
    }
    var y = window.scrollY;
    app.replaceChildren(h('div', { class: 'wrap' }, kids));
    window.scrollTo(0, row ? 0 : y);
    if (keep) {
      var el = document.getElementById(keep);
      if (el) { el.focus(); if (pos !== null && el.setSelectionRange) el.setSelectionRange(pos, pos); }
    }
  }
  window.addEventListener('hashchange', render);
  render();
})();
