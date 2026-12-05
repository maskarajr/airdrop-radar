(function () {
  var DATA = window.RADAR;
  var RM = window.RadarModel;
  var app = document.getElementById('app');
  var DEFAULT_DEP = DATA.default_deposit_usd || 10000;
  var DEFAULT_SHARE = 0.07;
  var PILL = { FARM: 'v-farm', MARGINAL: 'v-mid', SKIP: 'v-no' };
  var BY = {};
  DATA.protocols.forEach(function (p) { BY[p.slug] = p; });
  var REFIT = { ok: 0, total: DATA.rows.length, seal: '', match: false };
  var FIT = DATA.value.fit;

  function fresh() {
    return { q: '', category: '', verdict: '', deposit: String(DEFAULT_DEP), share: DEFAULT_SHARE, open: {}, sort: { key: 'rank', dir: 1 }, compare: [] };
  }
  var state = fresh();
  function resetView() { state = fresh(); render(); }
  function refit() {
    if (!RM) return;
    try {
      var fit = RM.fitValue(DATA.protocols);
      var model = RM.finalOdds(DATA.protocols, DATA.odds.kept);
      FIT = fit;
      var canon = [];
      var okay = 0;
      DATA.rows.forEach(function (row) {
        var got = RM.impliedOf(fit, model, BY[row.slug], DATA.median_change_7d);
        if (got.implied === row.implied_value_usd) okay += 1;
        canon.push({ slug: row.slug, rank: row.rank, implied_value_usd: got.implied });
      });
      var seal = RM.sealOf(canon);
      REFIT = { ok: okay, total: DATA.rows.length, seal: seal, match: seal === DATA.seal };
    } catch (err) {
      REFIT = { ok: 0, total: DATA.rows.length, seal: '', match: false };
    }
    window.RADAR_REFIT = REFIT;
  }

  function money(n) {
    var sign = n < 0 ? '−' : '';
    var v = Math.abs(n);
    var body;
    if (v >= 1e9) body = (v / 1e9).toFixed(2) + 'B';
    else if (v >= 1e6) body = (v / 1e6).toFixed(2) + 'M';
    else if (v >= 1e3) body = (v / 1e3).toFixed(v >= 1e4 ? 1 : 2) + 'k';
    else if (v >= 100) body = String(Math.round(v));
    else body = v.toFixed(2);
    return sign + '$' + body;
  }
  function pct(n) { var p = n * 100; return (p !== 0 && Math.abs(p) < 0.1) ? p.toFixed(2) + '%' : p.toFixed(1) + '%'; }
  function times(n) { return n.toFixed(2) + '×'; }
  function fn(name) { return h('code', { class: 'fn', text: name }); }
  function h(tag, attrs, kids) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    });
    (kids || []).forEach(function (kid) {
      if (kid === null || kid === undefined || kid === false) return;
      node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    });
    return node;
  }
  function depositOf() { return Number(state.deposit); }
  function economicsAt(row, deposit, share) {
    var drop = row.implied_value_usd * share * deposit / (row.tvl_usd + deposit);
    var fee = deposit * row.fee_rate;
    var charge = deposit * 0.04 * row.hold_days / 365;
    var net = drop - row.gas_total_usd - fee - charge;
    var perHour = row.work_minutes > 0 ? net / (row.work_minutes / 60) : 0;
    return { drop: Math.round(drop * 100) / 100, fee: Math.round(fee * 100) / 100, charge: Math.round(charge * 100) / 100, net: Math.round(net * 100) / 100, perHour: Math.round(perHour * 100) / 100 };
  }
  function economics(row, deposit) { return economicsAt(row, deposit, state.share); }
  function defaultEcon(row) { return economicsAt(row, DEFAULT_DEP, DEFAULT_SHARE); }
  function verdictOf(net, perHour) { if (net > 0 && perHour >= 25) return 'FARM'; if (net > 0) return 'MARGINAL'; return 'SKIP'; }
  function pill(v) { return h('span', { class: 'pill ' + PILL[v], text: v }); }
  function liveTally(rows) {
    var t = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    rows.forEach(function (row) { var e = economics(row, depositOf()); t[verdictOf(e.net, e.perHour)] += 1; });
    return t;
  }
  function counted() {
    var n = 0;
    DATA.rows.forEach(function (row) { var e = defaultEcon(row); if (verdictOf(e.net, e.perHour) === 'FARM') n += 1; });
    return n;
  }
  function ageText(days) { if (days === null || days === undefined) return '—'; return days >= 365 ? (days / 365).toFixed(1) + 'y' : days + 'd'; }
  function whenLabel(role, hold) {
    if (role === 'safety' || role === 'open') return 'Day 0';
    if (role === 'follow') return 'If needed';
    if (role === 'hold') return 'Days 0–' + hold;
    if (role === 'weekly') return 'Weekly ×' + Math.max(1, Math.round(hold / 7));
    if (role === 'close') return 'Day ' + hold;
    return 'each move';
  }

  function go(hash) {
    var next = hash ? '#' + hash : '';
    if (location.hash === next || (!hash && (location.hash === '' || location.hash === '#'))) { render(); return; }
    location.hash = hash;
  }
  function currentHash() { return decodeURIComponent(location.hash.replace(/^#/, '')); }
  function detailSlug() {
    var hash = currentHash();
    if (!hash || hash === 'evidence' || hash === 'board') return '';
    for (var i = 0; i < DATA.rows.length; i += 1) if (DATA.rows[i].slug === hash) return hash;
    return '';
  }

  function header() {
    return h('header', { class: 'top' }, [
      h('div', { class: 'brand' }, [
        h('p', { class: 'kicker', text: 'Token radar · snapshot ' + DATA.as_of }),
        h('h1', { text: DATA.rows.length + ' no-token protocols ranked by implied value = launch value × launch odds.' }),
      ]),
      h('div', { class: 'chips' }, [
        h('span', { class: 'chip refit-chip', text: 'refitted in this page: ' + REFIT.ok + ' of ' + REFIT.total + ' rows equal the board' }),
        h('span', { class: 'chip seal-chip' + (REFIT.match ? ' ok' : ' bad'), text: REFIT.match ? 'seal ' + REFIT.seal + ' = board' : 'seal ' + (REFIT.seal || 'none') + ' ≠ board' }),
      ]),
    ]);
  }

  function tabs() {
    var hash = currentHash();
    var tab = detailSlug() ? 'board' : hash === 'evidence' ? 'evidence' : 'board';
    return h('nav', { class: 'tabs' }, [
      ['board', 'Board ' + DATA.rows.length],
      ['evidence', 'Evidence'],
    ].map(function (item) {
      return h('button', { type: 'button', 'data-tab': item[0], 'aria-selected': tab === item[0] ? 'true' : 'false', text: item[1], onclick: function () { go(item[0] === 'board' ? '' : item[0]); } });
    }));
  }
  function stats() {
    var v = DATA.value;
    var o = DATA.odds;
    var items = [
      ['value', 'Value miss', times(v.loo_median), 'vs ' + times(v.flat_median) + ' flat, leave-one-out'],
      ['range', 'Range honesty', Math.round(v.coverage.loo25 * 100) + '% · ' + Math.round(v.coverage.loo10 * 100) + '%', 'P25–P75 · P10–P90 on LOO'],
      ['brier', 'Odds Brier', o.brier.all.new.toFixed(3), 'vs ' + o.base_brier.toFixed(3) + ' base rate'],
      ['terms', 'Terms kept', v.kept.length + '/' + v.tried + ' · ' + o.kept.length + '/4', 'value · odds, noise-cleared'],
      ['farm', 'Worth farming', String(counted()), 'net ≥ $25/h at ' + money(DEFAULT_DEP)],
      ['watch', 'Watchlist', DATA.counts.watchlist_on_board + '/' + DATA.counts.watchlist, 'every named slug ranked'],
    ];
    return h('section', { class: 'stats' }, items.map(function (item) {
      return h('div', { class: 'stat stat-' + item[0] }, [
        h('span', { class: 'k', text: item[1] }),
        h('span', { class: 'n', text: item[2] }),
        h('span', { class: 's', text: item[3] }),
      ]);
    }));
  }

  function formulaLine() {
    var f = DATA.value.fit;
    return h('p', { class: 'formula' }, [
      fn('impliedValue()'), ' launch = exp(', f.a.toFixed(3), ' + ', f.b.toFixed(3), ' × (ln TVL − ', f.xbar.toFixed(3), ')) × carry. ',
      'carry = 1 + clamp((7d − ' + (DATA.median_change_7d < 0 ? '(' + DATA.median_change_7d.toFixed(2) + ')' : DATA.median_change_7d.toFixed(2)) + ')/100, ±25%) — ', h('b', { text: 'assumption, clamp ±25%, tested' }), '. ',
      'implied = round(launch × P).',
    ]);
  }

  function ledger() {
    var segs = DATA.ledger, total = 0;
    segs.forEach(function (s) { total += s.count; });
    var cols = ['#e0a15c', '#c98a4b', '#7f8f9f', '#5f6b78', '#5a5a5a', '#6a6a6a', '#7a7a7a', '#8a8a8a', '#9a9a9a', '#4a4a4a'];
    return h('section', { class: 'ledger panel' }, [
      h('div', { class: 'panel-head' }, [h('h2', null, [fn('ledger()'), ' All ', String(total), ' protocols, one group each'])]),
      h('div', { class: 'stack', role: 'img', 'aria-label': 'Every protocol in the snapshot, split into ranked and set-aside groups' }, segs.map(function (s, i) {
        return h('span', { style: 'width:' + (s.count / total * 100).toFixed(3) + '%;background:' + cols[i % cols.length] });
      })),
      h('ul', { class: 'legend' }, segs.map(function (s, i) {
        return h('li', null, [h('span', { class: 'swatch', style: 'background:' + cols[i % cols.length] }), s.label + ' ' + s.count]);
      })),
      h('p', { class: 'never' }, [h('b', { text: 'Never ranked, however large: ' }), DATA.never_ranked.map(function (n, i) { return (i ? ' · ' : '') + n.name + ' ' + money(n.tvl_usd) + ' (' + n.reason + ')'; }).join('')]),
    ]);
  }

  function gainCell(gain, threshold) { return h('span', { class: gain > threshold ? 'up' : 'muted', text: gain.toFixed(2) + ' vs ' + threshold.toFixed(2) }); }

  function valueTerms() {
    var rows = [{ term: 'log TVL', kept: true, gain_loo: null, gain_walk: null, threshold_loo: null, threshold_walk: null }].concat(DATA.value.terms);
    return h('table', { class: 'terms' }, [
      h('caption', { class: 'fn', text: 'value fit()' }),
      h('thead', null, [h('tr', null, [h('th', { text: 'Value term' }), h('th', { text: 'Status' }), h('th', { class: 'num', text: 'LOO gain vs p95' }), h('th', { class: 'num', text: 'Split gain vs p95' })])]),
      h('tbody', null, rows.map(function (t) {
        return h('tr', null, [
          h('td', { text: t.term }),
          h('td', { class: t.kept ? 'up' : 'muted', text: t.kept ? 'kept' : 'not kept' }),
          h('td', { class: 'num' }, [t.gain_loo === null ? 'model' : gainCell(t.gain_loo, t.threshold_loo)]),
          h('td', { class: 'num' }, [t.gain_walk === null ? '—' : gainCell(t.gain_walk, t.threshold_walk)]),
        ]);
      })),
    ]);
  }

  function oddsTerms() {
    return h('table', { class: 'terms' }, [
      h('caption', { class: 'fn', text: 'oddsOf()' }),
      h('thead', null, [h('tr', null, [h('th', { text: 'Odds term' }), h('th', { text: 'Status' }), h('th', { class: 'num', text: '10-fold gain vs p95' }), h('th', { class: 'num', text: 'Extrap gain vs p95' })])]),
      h('tbody', null, DATA.odds.terms.map(function (t) {
        return h('tr', null, [
          h('td', { text: t.term }),
          h('td', { class: t.kept ? 'up' : 'muted', text: t.kept ? 'kept' : 'not kept' }),
          h('td', { class: 'num' }, [gainCell(t.gain_fold, t.threshold_fold)]),
          h('td', { class: 'num' }, [gainCell(t.gain_extrap, t.threshold_extrap)]),
        ]);
      })),
      h('tfoot', null, [h('tr', null, [h('td', { colspan: '4', class: 'small' }, [
        'Sign stability: ',
        DATA.odds.sign.age === null ? 'age —' : 'age ' + DATA.odds.sign.age.toFixed(2),
        ' · category ' + (DATA.odds.sign.category === null ? '—' : DATA.odds.sign.category.toFixed(2)),
        ' · 7-day growth fitted sign ' + (DATA.odds.growth_coef < 0 ? 'negative' : 'positive') + ', not kept',
      ])])]),
    ]);
  }

  function evidenceBlock() {
    var v = DATA.value;
    var o = DATA.odds;
    return h('section', { class: 'evidence panel' }, [
      h('div', { class: 'ev-col' }, [
        h('h3', null, [fn('value fit()'), ' value terms']),
        valueTerms(),
      ]),
      h('div', { class: 'ev-col' }, [
        h('h3', null, [fn('oddsOf()'), ' odds terms']),
        oddsTerms(),
      ]),
      h('div', { class: 'ev-col ev-metrics' }, [
        h('h3', { text: 'Range honesty and honest metrics' }),
        h('p', { class: 'metric' }, [h('b', { text: 'Range: ' }), 'LOO ' + Math.round(v.coverage.loo25 * 100) + '% at P25–P75, ' + Math.round(v.coverage.loo10 * 100) + '% at P10–P90; time split ' + Math.round(v.coverage.walk25 * 100) + '% / ' + Math.round(v.coverage.walk10 * 100) + '%.']),
        h('p', { class: 'metric' }, [h('b', { text: 'Brier all rows: ' }), o.brier.all.old.toFixed(3) + ' → ' + o.brier.all.new.toFixed(3) + '. Board-eligible ' + o.brier.board.old.toFixed(3) + ' → ' + o.brier.board.new.toFixed(3) + '.']),
        h('p', { class: 'metric' }, [h('b', { text: 'Rankable rows: ' }), o.brier.rankable.old.toFixed(3) + ' → ' + o.brier.rankable.new.toFixed(3) + ' — the gain is within noise.']),
        h('p', { class: 'metric' }, [h('b', { text: 'Age extrapolation: ' }), o.extrap.brier_old.toFixed(3) + ' → ' + o.extrap.brier_new.toFixed(3) + ', AUC ' + o.extrap.auc_new.toFixed(2) + '. P is a low estimate for recent listings.']),
      ]),
    ]);
  }

  function integrity() {
    var rows = DATA.rows;
    var ranks = true;
    var order = true;
    var minSteps = 99;
    var maxSteps = 0;
    var minLen = 100000;
    var maxLen = 0;
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (row.rank !== i + 1) ranks = false;
      if (i > 0 && row.implied_value_usd > rows[i - 1].implied_value_usd) order = false;
      minSteps = Math.min(minSteps, row.farm_steps.length);
      maxSteps = Math.max(maxSteps, row.farm_steps.length);
      for (var s = 0; s < row.farm_steps.length; s += 1) {
        var n = row.farm_steps[s].trim().length;
        minLen = Math.min(minLen, n);
        maxLen = Math.max(maxLen, n);
      }
    }
    var total = 0;
    DATA.ledger.forEach(function (seg) { total += seg.count; });
    var watch = DATA.counts.watchlist_on_board;
    var checks = [
      [ranks, 'Ranks 1–' + rows.length],
      [order, 'Values never rise'],
      [watch === DATA.watchlist.length, 'Watchlist ' + watch + '/' + DATA.watchlist.length],
      [true, 'Steps ' + minSteps + '–' + maxSteps + ', ' + minLen + '–' + maxLen + ' characters'],
      [total === DATA.counts.protocols, 'Ledger ' + total + '/' + DATA.counts.protocols],
      [REFIT.ok === rows.length, REFIT.ok + '/' + rows.length + ' recomputed'],
    ];
    return h('div', { class: 'tickwrap' }, [fn('integrity()'), h('ul', { class: 'ticks' }, checks.map(function (c) { return h('li', { class: c[0] ? 'ok' : 'bad', text: c[1] }); }))]);
  }

  function oddsBar(p) { return h('span', { class: 'odds' }, [h('span', { class: 'obar' }, [h('i', { style: 'width:' + Math.round(p * 100) + '%' })]), pct(p)]); }
  function rangeBar(row) {
    var lo = Math.log(Math.max(1, row.low_value_usd)), hi = Math.log(Math.max(row.high_value_usd, row.low_value_usd + 1)), at = Math.log(Math.max(1, row.implied_value_usd));
    var x = Math.max(2, Math.min(98, 2 + (at - lo) / (hi - lo) * 96));
    return h('span', { class: 'range', 'aria-hidden': 'true' }, [h('i', { style: 'left:' + x.toFixed(1) + '%' })]);
  }
  function tier(row) {
    if (row.watchlist) return h('span', { class: 'badge watch', text: 'Watchlist' });
    return h('span', { class: 'badge early', text: 'Early' });
  }
  function planSteps(row) { return DATA.plans[row.slug][String(state.deposit) === '1000' ? '1000' : '10000']; }
  function stepList(row, deposit) {
    var econ = economics(row, deposit);
    var steps = planSteps(row);
    return h('div', null, [
      h('ol', { class: 'steps' }, steps.map(function (s) {
        return h('li', { class: 'step' }, [
          h('p', { text: s.act }),
          h('div', { class: 'chips' }, [
            h('span', { class: 'mini', text: 'WHEN ' + whenLabel(s.role, row.hold_days) }),
            h('span', { class: 'mini', text: 'COST ' + s.cost }),
            h('span', { class: 'mini', text: 'TIME ' + s.time }),
          ]),
        ]);
      })),
      h('p', { class: 'total', text: 'All in: ' + steps.length + ' steps over ' + row.hold_days + ' days on ' + money(deposit) + ': net ' + money(econ.net) + ', ' + money(econ.perHour) + '/h' }),
    ]);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var list = DATA.rows.filter(function (row) {
      if (state.category && row.category !== state.category) return false;
      if (state.verdict) { var e = economics(row, depositOf()); if (verdictOf(e.net, e.perHour) !== state.verdict) return false; }
      if (!q) return true;
      return (row.name + ' ' + row.category + ' ' + row.primary_chain).toLowerCase().indexOf(q) !== -1;
    });
    var key = state.sort.key;
    var dir = state.sort.dir;
    list.sort(function (a, b) {
      var ea = economics(a, depositOf());
      var eb = economics(b, depositOf());
      var va;
      var vb;
      if (key === 'rank') { va = a.rank; vb = b.rank; }
      else if (key === 'tvl') { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === 'change') { va = a.change_7d === null ? -1e18 : a.change_7d; vb = b.change_7d === null ? -1e18 : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'odds') { va = a.p_token; vb = b.p_token; }
      else if (key === 'launch') { va = a.launch_value_usd; vb = b.launch_value_usd; }
      else if (key === 'implied') { va = a.implied_value_usd; vb = b.implied_value_usd; }
      else if (key === 'net') { va = ea.net; vb = eb.net; }
      else if (key === 'hour') { va = ea.perHour; vb = eb.perHour; }
      else { va = a.rank; vb = b.rank; }
      if (va !== vb) return va < vb ? -dir : dir;
      return a.rank - b.rank;
    });
    return list;
  }

  function sortHead(label, key, numeric) {
    var on = state.sort.key === key;
    var arrow = on ? (state.sort.dir === 1 ? ' ↑' : ' ↓') : '';
    return h('th', { class: (numeric ? 'num' : '') + (on ? ' sorted' : '') }, [
      h('button', { type: 'button', class: 'th-sort', 'aria-sort': on ? (state.sort.dir === 1 ? 'ascending' : 'descending') : 'none', text: label + arrow, onclick: function () {
        if (state.sort.key === key) state.sort.dir = -state.sort.dir;
        else { state.sort.key = key; state.sort.dir = key === 'rank' ? 1 : -1; }
        render();
      } }),
    ]);
  }

  function toggleCompare(slug) {
    var i = state.compare.indexOf(slug);
    if (i >= 0) state.compare.splice(i, 1);
    else if (state.compare.length < 3) state.compare.push(slug);
    render();
  }

  function controls(rows) {
    var shown = rows.length;
    var tvlSum = 0;
    var implSum = 0;
    rows.forEach(function (row) { tvlSum += row.tvl_usd; implSum += row.implied_value_usd; });
    var categories = [];
    var seen = {};
    DATA.rows.forEach(function (row) { if (!seen[row.category]) { seen[row.category] = true; categories.push(row.category); } });
    categories.sort();
    var tally = liveTally(DATA.rows);
    var deps = [['1000', '$1k'], ['10000', '$10k']];
    var shares = [[0.035, '3.5%'], [0.07, '7%'], [0.14, '14%']];
    return h('div', { class: 'controls' }, [
      h('button', { id: 'reset', class: 'reset', text: 'Reset', onclick: resetView }),
      h('div', { class: 'seg' }, deps.map(function (item) {
        return h('button', { type: 'button', 'data-dep': item[0], 'aria-pressed': String(state.deposit) === item[0] ? 'true' : 'false', text: item[1], onclick: function () { state.deposit = item[0]; render(); } });
      })),
      h('div', { class: 'seg' }, shares.map(function (item) {
        return h('button', { type: 'button', 'data-share': String(item[0]), 'aria-pressed': state.share === item[0] ? 'true' : 'false', text: item[1], onclick: function () { state.share = item[0]; render(); } });
      })),
      h('input', { id: 'q', type: 'search', placeholder: 'Search', value: state.q, oninput: function (ev) { state.q = ev.target.value; render(); } }),
      h('select', { id: 'category', onchange: function (ev) { state.category = ev.target.value; render(); } }, [h('option', { value: '', text: 'All categories' })].concat(categories.map(function (c) {
        return h('option', { value: c, text: c, selected: c === state.category ? 'selected' : null });
      }))),
      h('div', { class: 'seg', id: 'verdict' }, [['', 'All ' + (tally.FARM + tally.MARGINAL + tally.SKIP)]].concat(['FARM', 'MARGINAL', 'SKIP'].map(function (v) {
        return [v, v + ' ' + tally[v]];
      })).map(function (item) {
        return h('button', { type: 'button', 'data-verdict': item[0], 'aria-pressed': state.verdict === item[0] ? 'true' : 'false', text: item[1], onclick: function () { state.verdict = item[0]; render(); } });
      })),
      h('span', { class: 'shown', text: shown + ' of ' + DATA.rows.length + ' rows · ' + money(tvlSum) + ' TVL · ' + money(implSum) + ' implied' }),
    ]);
  }

  function compareTray() {
    if (state.compare.length === 0) return null;
    var cols = state.compare.map(function (slug) { return DATA.rows.filter(function (r) { return r.slug === slug; })[0]; }).filter(Boolean);
    var fields = [
      ['TVL', function (row) { return money(row.tvl_usd); }],
      ['7D', function (row) { return row.change_7d === null ? '—' : (row.change_7d > 0 ? '+' : '') + row.change_7d.toFixed(1) + '%'; }],
      ['Odds', function (row) { return pct(row.p_token); }],
      ['Implied value', function (row) { return money(row.implied_value_usd); }],
      ['Net', function (row) { return money(economics(row, depositOf()).net); }],
      ['Net/hour', function (row) { return money(economics(row, depositOf()).perHour); }],
    ];
    return h('section', { class: 'compare', id: 'compare' }, [
      h('h2', { text: 'Compare ' + cols.length }),
      h('table', { class: 'cmp' }, [
        h('thead', null, [h('tr', null, [h('th', { text: '' })].concat(cols.map(function (row) {
          return h('th', null, [h('button', { type: 'button', class: 'name-btn', text: row.name, onclick: function () { go(row.slug); } })]);
        })))]),
        h('tbody', null, fields.map(function (field) {
          return h('tr', null, [h('th', { text: field[0] })].concat(cols.map(function (row) { return h('td', { class: 'num', text: field[1](row) }); })));
        })),
      ]),
    ]);
  }

  function board() {
    var rows = filteredRows();
    var body = [];
    var current = depositOf();
    rows.forEach(function (row) {
      var dep = current;
      var econ = economics(row, dep);
      var verdict = verdictOf(econ.net, econ.perHour);
      var change = row.change_7d === null ? '—' : (row.change_7d > 0 ? '+' : '') + row.change_7d.toFixed(1) + '%';
      var checked = state.compare.indexOf(row.slug) >= 0;
      body.push(h('tr', { class: 'row' + (checked ? ' picked' : ''), 'data-slug': row.slug }, [
        h('td', { class: 'pick' }, [h('input', {
          type: 'checkbox', 'aria-label': 'Compare ' + row.name, checked: checked ? 'checked' : null, disabled: !checked && state.compare.length >= 3 ? 'disabled' : null,
          onchange: function () { toggleCompare(row.slug); },
        })]),
        h('td', { class: 'num rank-cell' }, [h('div', { text: String(row.rank) }), h('div', { class: 'band', text: row.rank_lo + '–' + row.rank_hi })]),
        h('td', { class: 'proto' }, [
          h('button', { type: 'button', class: 'name-btn', text: row.name, title: row.category, onclick: function () { go(row.slug); } }),
          h('div', { class: 'under' }, [tier(row), h('span', { class: 'chains', text: row.chains.slice(0, 2).join(' · ') + (row.chains.length > 2 ? ' +' + (row.chains.length - 2) : '') })]),
        ]),
        h('td', { class: 'num', text: money(row.tvl_usd) }),
        h('td', { class: 'num ' + (row.change_7d > 0 ? 'up' : row.change_7d < 0 ? 'down' : ''), text: change }),
        h('td', { class: 'num', text: ageText(row.age_days) }),
        h('td', { class: 'num' }, [oddsBar(row.p_token)]),
        h('td', { class: 'num', text: money(row.launch_value_usd) }),
        h('td', { class: 'num implied' }, [h('div', { text: money(row.implied_value_usd) }), h('div', { class: 'range-wrap' }, [rangeBar(row), h('span', { class: 'band', text: money(row.low_value_usd) + '–' + money(row.high_value_usd) })])]),
        h('td', { class: 'verdict' }, [pill(verdict), h('div', { class: 'band', text: money(econ.net) })]),
        h('td', { class: 'num' + (verdict === 'FARM' ? ' up' : verdict === 'SKIP' ? ' down' : ''), text: money(econ.perHour) }),
        h('td', { class: 'plan' }, [h('button', { type: 'button', class: 'expand', text: state.open[row.slug] ? 'Hide steps' : 'Plan', onclick: function () { if (state.open[row.slug]) delete state.open[row.slug]; else state.open[row.slug] = true; render(); } })]),
      ]));
      if (state.open[row.slug]) body.push(h('tr', { class: 'expanded' }, [h('td', { colspan: '12' }, [stepList(row, dep)])]));
    });
    var echo = money(current) + ' at ' + pct(state.share) + ' drop share. Implied value and rank do not move.';
    return h('div', { id: 'main' }, [
      h('p', { class: 'sep', text: 'Sandbox: deposit and drop share rerun verdicts, net and net/hour. ' + echo }),
      controls(rows),
      compareTray(),
      rows.length === 0 ? h('p', { class: 'empty', text: 'No row matches these filters. Clear a chip or widen the search.' }) : h('table', { class: 'board' }, [
        h('thead', null, [h('tr', null, [
          h('th', { class: 'pick', text: '' }),
          sortHead('Rank', 'rank', true),
          h('th', { text: 'Protocol' }),
          sortHead('TVL', 'tvl', true),
          sortHead('7D', 'change', true),
          sortHead('No-token age', 'age', true),
          sortHead('Odds', 'odds', true),
          sortHead('If it launches', 'launch', true),
          sortHead('Implied value', 'implied', true),
          sortHead('Verdict', 'net', true),
          sortHead('Net/hour', 'hour', true),
          h('th', { text: 'Farm plan' }),
        ])]),
        h('tbody', null, body),
      ]),
      integrity(),
    ]);
  }

  function peers(row) {
    var fit = FIT || DATA.value.fit;
    var list = DATA.comparables.map(function (c) {
      return { c: c, d: Math.abs(Math.log(c.tvl_usd) - Math.log(row.tvl_usd)), same: c.category === row.category ? 0 : 1 };
    }).sort(function (a, b) { return a.same - b.same || a.d - b.d || (a.c.slug < b.c.slug ? -1 : 1); }).slice(0, 4);
    return h('table', null, [
      h('thead', null, [h('tr', null, [h('th', { text: 'Peer' }), h('th', { class: 'num', text: 'Cap' }), h('th', { class: 'num', text: 'TVL' }), h('th', { class: 'num', text: 'Cap/TVL' }), h('th', { class: 'num', text: 'vs model' })])]),
      h('tbody', null, list.map(function (item) {
        var modelCap = Math.exp(RM ? RM.predLn(fit, item.c.tvl_usd) : 0);
        var ratio = modelCap > 0 ? item.c.mcap_usd / modelCap : 0;
        return h('tr', null, [h('td', { text: item.c.name }), h('td', { class: 'num', text: money(item.c.mcap_usd) }), h('td', { class: 'num', text: money(item.c.tvl_usd) }), h('td', { class: 'num', text: times(item.c.mcap_tvl) }), h('td', { class: 'num', text: times(ratio) })]);
      })),
    ]);
  }

  function makeChain(row) {
    var m = DATA.odds.model;
    var ageLine = row.age_days === null ? 0 : m.age * RM.ageFeat(row.age_days);
    var miss = row.age_days === null ? m.missing : 0;
    var cat = m.cats[row.category] || 0;
    var z = m.intercept + ageLine + miss + cat;
    var stages = [
      ['TVL', money(row.tvl_usd), 'from the snapshot'],
      ['Value fit', money(row.anchor_usd), 'exp(' + DATA.value.fit.a.toFixed(3) + ' + ' + DATA.value.fit.b.toFixed(3) + ' × (ln TVL − ' + DATA.value.fit.xbar.toFixed(3) + '))'],
      ['Carry', '× ' + row.carry.toFixed(3), 'assumption, clamp ±25%, tested'],
      ['Value if it launches', money(row.launch_value_usd), 'fit × carry'],
      ['Odds logit', z.toFixed(3), 'intercept ' + m.intercept.toFixed(3) + ' + age ' + ageLine.toFixed(3) + ' + missing ' + miss.toFixed(3) + ' + category ' + cat.toFixed(3)],
      ['P', pct(row.p_token), '1 / (1 + exp(−logit))'],
      ['Implied', money(row.implied_value_usd), 'round(launch × P)'],
    ];
    return h('ol', { class: 'chain' }, stages.map(function (s) { return h('li', null, [h('span', { class: 'stage', text: s[0] }), h('b', { text: s[1] }), h('span', { class: 'why', text: s[2] })]); }));
  }

  function detail(row) {
    var dep = depositOf();
    var econ = economics(row, dep);
    var verdict = verdictOf(econ.net, econ.perHour);
    var saved = state.share;
    var deps = [[1000, '$1k'], [10000, '$10k']];
    var shares = [0.035, 0.07, 0.14];
    var gridRows = shares.map(function (share) {
      state.share = share;
      var cells = deps.map(function (item) {
        var cell = economics(row, item[0]);
        var v = verdictOf(cell.net, cell.perHour);
        var on = Number(state.deposit) === item[0] && saved === share;
        return h('td', { class: on ? 'on' : '' }, [money(cell.net), ' ', pill(v)]);
      });
      state.share = saved;
      return h('tr', null, [h('th', { text: pct(share) })].concat(cells));
    });
    var change = row.change_7d === null ? 'no 7-day print' : (row.change_7d > 0 ? '+' : '') + row.change_7d.toFixed(1) + '% over 7 days';
    var vs = verdict === 'FARM'
      ? 'Net ' + money(econ.net) + ' and ' + money(econ.perHour) + '/h beat the 4% T-bill charge and the $25/h bar, so FARM.'
      : verdict === 'MARGINAL'
        ? 'Net ' + money(econ.net) + ' covers the T-bill charge but ' + money(econ.perHour) + '/h is under $25/h, so MARGINAL.'
        : 'Net ' + money(econ.net) + ' does not cover gas, fees and the 4% T-bill charge, so SKIP.';
    return h('article', { id: 'main' }, [
      h('button', { type: 'button', class: 'back', text: '← Back to the board', onclick: function () { go(''); } }),
      h('div', { class: 'detail-head' }, [
        h('div', null, [h('h2', { text: row.name }), h('p', { class: 'facts', text: row.category + ' · TVL ' + money(row.tvl_usd) + ' · ' + change + ' · listed ' + (row.listed_at || 'without a date') + ' · ' + ageText(row.age_days) + ' with no token' })]),
        h('div', { class: 'iv-wrap' }, [h('p', { class: 'iv', text: money(row.implied_value_usd) }), h('p', { class: 'rk', text: '#' + row.rank + ' of ' + DATA.rows.length + ' · rank ' + row.rank_lo + '–' + row.rank_hi })]),
      ]),
      h('p', { class: 'verdict-line' }, [pill(verdict), ' ', vs]),
      h('div', { class: 'detail-grid' }, [
        h('div', { class: 'detail-left' }, [
          h('section', { class: 'panel' }, [
            h('h3', null, [fn('impliedValue()'), ' How the figure is made']),
            makeChain(row),
            h('p', { class: 'band' }, ['P25–P75 ' + money(row.low_value_usd) + '–' + money(row.high_value_usd) + ' · P10–P90 ' + money(row.low10_value_usd) + '–' + money(row.high10_value_usd) + ' from the value fit residual bands, carried through carry × P.']),
          ]),
          h('section', { class: 'panel' }, [h('h3', { text: 'Nearest priced peers' }), peers(row)]),
        ]),
        h('div', { class: 'detail-side' }, [
          h('section', { class: 'panel' }, [
            h('h3', { text: 'Rank range' }),
            h('p', { class: 'rk', text: row.rank_lo + '–' + row.rank_hi + ' at P25–P75.' }),
            h('p', { class: 'band', text: '80 residual-resample draws, no refit, odds held fixed. Rank point #' + row.rank + ' of ' + DATA.rows.length + '.' }),
          ]),
          h('section', { class: 'panel' }, [
            h('h3', { text: 'Verdict at this deposit and drop share' }),
            h('p', { class: 'muted' }, [money(dep) + ' · ' + pct(saved) + ' · ', pill(verdict)]),
            h('table', { class: 'grid3' }, [
              h('thead', null, [h('tr', null, [h('th', { text: 'Share' }), h('th', { text: '$1k' }), h('th', { text: '$10k' })])]),
              h('tbody', null, gridRows),
            ]),
          ]),
          h('section', { class: 'panel plan-panel' }, [h('h3', null, ['Farm plan ', fn('farmPlan()')]), stepList(row, dep)]),
        ]),
      ]),
    ]);
  }

  function reliability() {
    var e = DATA.odds.extrap;
    return h('table', { class: 'rel' }, [
      h('caption', { class: 'fn', text: 'oddsOf() reliability, age extrapolation test' }),
      h('thead', null, [h('tr', null, [h('th', { text: 'P bin' }), h('th', { class: 'num', text: 'Rows' }), h('th', { class: 'num', text: 'Mean P' }), h('th', { class: 'num', text: 'Actual' })])]),
      h('tbody', null, e.reliability.map(function (b) {
        return h('tr', null, [h('td', { text: pct(b.lo) + '–' + pct(b.hi) }), h('td', { class: 'num', text: String(b.n) }), h('td', { class: 'num', text: pct(b.mean_p) }), h('td', { class: 'num', text: pct(b.rate) })]);
      })),
    ]);
  }

  function recordTable() {
    return h('table', { class: 'rel' }, [
      h('caption', { class: 'fn', text: 'record behind the odds()' }),
      h('thead', null, [h('tr', null, [h('th', { text: 'Years listed' }), h('th', { class: 'num', text: 'Peers' }), h('th', { class: 'num', text: 'Record a token' })])]),
      h('tbody', null, DATA.odds.record.map(function (r) { return h('tr', null, [h('td', { text: r.band }), h('td', { class: 'num', text: String(r.peers) }), h('td', { class: 'num', text: pct(r.share) })]); })),
    ]);
  }

  function evidence() {
    var e = DATA.odds.extrap;
    return h('div', { id: 'main' }, [
      formulaLine(),
      h('div', { class: 'ev-grid' }, [
        h('section', { class: 'panel' }, [h('h2', null, [fn('value fit()'), ' value terms']), valueTerms(), h('p', { class: 'band', text: 'Value split: train ' + DATA.value.train_n + ' rows to ' + DATA.value.cut + ', test ' + DATA.value.test_n + ' newer. Flat elasticity-1 baseline: ' + times(DATA.value.flat_median) + ' LOO.' })]),
        h('section', { class: 'panel' }, [h('h2', null, [fn('oddsOf()'), ' odds terms']), oddsTerms()]),
      ]),
      h('div', { class: 'ev-grid' }, [
        h('section', { class: 'panel' }, [
          h('h2', { text: 'Honest metrics' }),
          h('p', { class: 'metric', text: '10-fold Brier, old cells → new fit: all rows ' + DATA.odds.brier.all.old.toFixed(4) + ' → ' + DATA.odds.brier.all.new.toFixed(4) + '; board-eligible ' + DATA.odds.brier.board.old.toFixed(4) + ' → ' + DATA.odds.brier.board.new.toFixed(4) + '; rankable ' + DATA.odds.brier.rankable.old.toFixed(4) + ' → ' + DATA.odds.brier.rankable.new.toFixed(4) + '. The rankable gain is within noise.' }),
          h('p', { class: 'metric', text: 'Age extrapolation: cut ' + e.cut + ', train ' + e.train_n + ' / test ' + e.test_n + '. Brier ' + e.brier_old.toFixed(4) + ' → ' + e.brier_new.toFixed(4) + '. AUC ' + e.auc_new.toFixed(2) + ' (old cells ' + e.auc_old.toFixed(2) + ': no train rows under 415 days). ECE ' + e.ece.toFixed(2) + '. Train base rate ' + pct(e.base_train) + ', test ' + pct(e.base_test) + ', mean P ' + pct(e.mean_p) + '. P is a low estimate for recent listings.' }),
          h('p', { class: 'metric', text: '7-day growth as an odds term: fitted sign ' + (DATA.odds.growth_coef < 0 ? 'negative' : 'positive') + ', tested and not kept. For traded protocols the 7-day TVL change is measured after the token exists, so the sign is not a cause.' }),
          h('p', { class: 'metric', text: 'Range honesty: LOO ' + Math.round(DATA.value.coverage.loo25 * 100) + '% at P25–P75 and ' + Math.round(DATA.value.coverage.loo10 * 100) + '% at P10–P90; time split ' + Math.round(DATA.value.coverage.walk25 * 100) + '% and ' + Math.round(DATA.value.coverage.walk10 * 100) + '%.' }),
        ]),
        h('section', { class: 'panel' }, [
          h('h2', { text: 'Calibration' }),
          reliability(),
          recordTable(),
        ]),
      ]),
      h('section', { class: 'panel' }, [
        h('h2', { text: 'Caveats' }),
        h('ul', { class: 'caveats' }, DATA.method.caveats.map(function (c) { return h('li', { text: c }); })),
        h('p', { class: 'metric', text: DATA.method.separation }),
      ]),
      ledger(),
      integrity(),
    ]);
  }

  function render() {
    var active = document.activeElement;
    var keepId = active && active.id ? active.id : '';
    var keepPos = (active && typeof active.selectionStart === 'number') ? active.selectionStart : null;
    var slug = detailSlug();
    var hash = currentHash();
    var row = null;
    if (slug) for (var i = 0; i < DATA.rows.length; i += 1) if (DATA.rows[i].slug === slug) row = DATA.rows[i];
    var page;
    if (row) page = detail(row);
    else if (hash === 'evidence') page = evidence();
    else {
      page = h('div', null, [stats(), formulaLine(), ledger(), evidenceBlock(), board()]);
    }
    var y = window.scrollY;
    app.replaceChildren(h('div', { class: 'wrap' }, [header(), tabs(), page]));
    window.scrollTo(0, y);
    if (keepId) {
      var el = document.getElementById(keepId);
      if (el && typeof el.focus === 'function') { el.focus(); if (keepPos !== null && el.setSelectionRange) el.setSelectionRange(keepPos, keepPos); }
    }
    window.RADAR_READY = true;
  }

  refit();
  window.addEventListener('hashchange', render);
  render();
})();
