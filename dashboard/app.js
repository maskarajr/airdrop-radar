(function () {
  var DATA = window.RADAR;
  var app = document.getElementById('app');
  var rules = DATA.settings;
  var DEFAULT_DEP = DATA.default_deposit_usd;
  var DEFAULT_SHARE = rules.default_share;
  var hourlyBar = '$' + rules.farm_per_hour + '/h';
  var week = rules.growth_days + 'D';
  var range = rules.rank_range;
  var bandLabel = 'p' + range.quantiles.low * 100 + '–p' + range.quantiles.high * 100;
  var rankMethod = bandLabel + ' of ' + range.draws + ' residual-resample draws, odds held fixed; widened if needed to include the point rank';
  function depositLabel(n) { return '$' + n / 1000 + 'k'; }
  function shareLabel(n) { return Number((n * 100).toFixed(2)) + '%'; }
  function fresh() {
    return { q: '', category: '', chain: '', band: '', minIv: '', verdict: '', deposit: String(DEFAULT_DEP), share: DEFAULT_SHARE, open: {}, watch: false, sort: { key: 'rank', dir: 1 }, compare: [] };
  }
  var state = fresh();
  function resetView() { state = fresh(); render(); }
  var PILL = { FARM: 'v-farm', MARGINAL: 'v-mid', SKIP: 'v-no' };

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

  function pct(n) {
    var p = n * 100;
    if (p !== 0 && Math.abs(p) < 0.1) return p.toFixed(2) + '%';
    return p.toFixed(1) + '%';
  }

  function times(n) { return n == null ? '—' : n.toFixed(2) + '×'; }

  function h(tag, attrs, kids) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
      });
    }
    (kids || []).forEach(function (kid) {
      if (kid === null || kid === undefined || kid === false) return;
      node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    });
    return node;
  }

  var SVGNS = 'http' + String.fromCharCode(58, 47, 47) + 'www.w3.org/2000/svg';
  function se(name, attrs, kids) {
    var node = document.createElementNS(SVGNS, name);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (kid) { if (kid) node.append(kid); });
    return node;
  }

  function carryOf(change, median) {
    if (change === null || change === undefined || !isFinite(change)) return 1;
    var excess = (change - median) / 100;
    return 1 + Math.max(-rules.carry_cap, Math.min(rules.carry_cap, excess));
  }

  function oddsOf(row, age, change, tvl) {
    var m = DATA.evidence.odds_model;
    var category = row.category;
    var peer = Object.hasOwn(m.category_rate, category) ? m.category_rate[category] : m.base_rate;
    if (!row.odds_in_fit) return Math.round(peer * 1e6) / 1e6;
    if (m.kind === 'hierarchy') {
      var fit = m.hierarchy;
      var y = age === null ? 'unknown' : fit.bands.findLast(band => age >= band.min).label;
      var p = fit.rates[y + '|' + category] ?? fit.rates[y] ?? fit.base;
      return Math.round(p * 1e6) / 1e6;
    }
    var missing = change === null || change === undefined || !isFinite(change);
    var days = age === null || age === undefined ? m.median_age_days : Math.min(age, m.age_cap_days);
    var growth = missing ? 0 : Math.max(m.growth_floor, Math.min(m.growth_cap, change));
    // Ranked rows record no token: leaving this row out removes one peer and zero tokens.
    var cell = m.category_counts[category];
    var prior = DATA.odds.strength;
    var x = {
      ln_tvl: Math.log(tvl),
      age_years: days / rules.days_per_year,
      age_unknown: age === null || age === undefined ? 1 : 0,
      change_7d: growth / m.growth_unit,
      change_missing: missing ? 1 : 0,
      peer_rate: (cell.k + prior * m.base_rate) / (cell.n - 1 + prior),
    };
    var s = m.beta[0];
    for (var i = 0; i < m.features.length; i += 1) s += m.beta[i + 1] * ((x[m.features[i]] - m.mean[i]) / m.scale[i]);
    var p2 = 1 / (1 + Math.exp(-s));
    return Math.round(p2 * 1e6) / 1e6;
  }

  function valueAnchor(row, tvl) {
    var e = DATA.evidence;
    if (e.kind === 'category-median') return Math.exp(Math.log(tvl * e.baseline_multiples[row.category]));
    var log = e.beta[0], i = 1;
    if (e.spec.logTvl) log += e.beta[i++] * (Math.log(tvl) - e.center_log_tvl);
    if (e.spec.family) for (var family of e.families) {
      if (family === e.reference_family) continue;
      if (row.playbook === family) log += e.beta[i];
      i++;
    }
    return Math.exp(log);
  }

  function impliedValue(row, tvl = row.tvl_usd, change7d = row.change_7d, ageDays = row.age_days) {
    var n = Math.round(valueAnchor(row, tvl) * carryOf(change7d, DATA.median_change_7d) * oddsOf(row, ageDays, change7d, tvl));
    if (!isFinite(n) || n < 1) return 1;
    if (n > rules.max_value_usd) return rules.max_value_usd;
    return n;
  }

  function depositOf() { return Number(state.deposit); }

  function economicsAt(row, deposit, share) {
    var drop = row.implied_value_usd * share * deposit / (row.tvl_usd + deposit);
    var fee = deposit * row.fee_rate;
    var charge = deposit * rules.capital_apr * row.hold_days / rules.days_per_year;
    var net = drop - row.gas_total_usd - fee - charge;
    var perHour = row.work_minutes > 0 ? net / (row.work_minutes / 60) : 0;
    return {
      drop: Math.round(drop * 100) / 100,
      fee: Math.round(fee * 100) / 100,
      charge: Math.round(charge * 100) / 100,
      net: Math.round(net * 100) / 100,
      perHour: Math.round(perHour * 100) / 100,
    };
  }

  function economics(row, deposit) {
    return economicsAt(row, deposit, state.share);
  }

  function verdictOf(net, perHour) {
    if (net > 0 && perHour >= rules.farm_per_hour) return 'FARM';
    if (net > 0) return 'MARGINAL';
    return 'SKIP';
  }

  function pill(verdict) {
    return h('span', { class: 'pill ' + PILL[verdict], text: verdict });
  }

  function planLine(row, deposit) {
    return money(deposit) + ' · ' + row.hold_days + ' d · ' + row.farm_steps.length + ' steps';
  }

  function ageText(days) {
    if (days === null || days === undefined) return '—';
    if (days >= rules.days_per_year) return (days / rules.days_per_year).toFixed(1) + 'y';
    return days + 'd';
  }

  function go(hash) {
    var next = hash ? '#' + hash : '';
    if (location.hash === next || (!hash && (location.hash === '' || location.hash === '#'))) { render(); return; }
    location.hash = hash;
  }

  function currentHash() { return decodeURIComponent(location.hash.replace(/^#/, '')); }

  var bySlug = new Map(DATA.rows.map(function (row) { return [row.slug, row]; }));
  function setAsideCount() {
    return DATA.counts.pre_token - DATA.counts.board;
  }

  function header(open) {
    var aside = setAsideCount();
    var ranked = DATA.counts.board;
    var kids = [
      h('div', { class: 'brand' }, [
        h('p', { class: 'kicker', text: 'Token radar' }),
        h('h1', { text: ranked + ' of ' + DATA.counts.pre_token + ' protocols that record no token ranked. ' + DATA.view_verdicts.FARM + ' clear ' + hourlyBar + ' in the ' + depositLabel(DEFAULT_DEP) + ' / ' + shareLabel(DEFAULT_SHARE) + ' model.' }),
      ]),
      h('div', { class: 'asof' }, [
        h('div', { text: 'Snapshot ' + DATA.as_of }),
        h('span', { class: 'chip', text: 'Set aside ' + aside }),
      ]),
    ];
    if (open) kids.push(h('p', { class: 'thesis', text: DATA.thesis }));
    return h('header', { class: 'top' }, kids);
  }

  function tabs() {
    var hash = currentHash();
    var tab = hash === 'comps' || hash === 'evidence' ? hash : 'board';
    return h('nav', { class: 'tabs' }, [
      ['board', 'Records no token ' + DATA.counts.board],
      ['comps', 'Priced comps ' + DATA.comparables.length],
      ['evidence', 'Evidence'],
    ].map(function (item) {
      return h('button', {
        type: 'button', 'data-tab': item[0], 'aria-selected': tab === item[0] ? 'true' : 'false', text: item[1],
        onclick: function () { go(item[0] === 'board' ? '' : item[0]); },
      });
    }));
  }

  function liveTally(rows) {
    var t = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    rows.forEach(function (row) {
      var econ = economics(row, depositOf(row));
      t[verdictOf(econ.net, econ.perHour)] += 1;
    });
    return t;
  }

  function farmCaption() {
    var top = DATA.rows[0];
    var tally = DATA.view_verdicts;
    return h('p', { class: 'farmcap', text: '#' + top.rank + ' ' + top.name + ' · ' + money(top.implied_value_usd) + ' implied. Default ' + depositLabel(DEFAULT_DEP) + ' / ' + shareLabel(DEFAULT_SHARE) + ': ' + tally.FARM + ' FARM · ' + tally.MARGINAL + ' MARGINAL · ' + tally.SKIP + ' SKIP. Rank ranges: ' + rankMethod + '.' });
  }

  function formulaLine() {
    var e = DATA.evidence;
    var anchor = e.kind === 'category-median' ? 'TVL × the category, family or global median ratio' :
      'exp(' + e.beta[0].toFixed(3) + (e.spec.logTvl ? ' + ' + e.beta[1].toFixed(3) + ' × (ln TVL − ' + e.center_log_tvl.toFixed(3) + ')' : '') + (e.spec.family ? ' + family effect' : '') + ')';
    var m = DATA.median_change_7d.toFixed(2);
    return h('p', { class: 'formula', text: 'If it launches = ' + anchor + ' × weekly carry. Carry adds the change above ' + m + '%, capped at ±' + shareLabel(rules.carry_cap) + '. Implied = round(launch × P).' });
  }

  function ledger(compact) {
    var segs = DATA.ledger;
    var total = 0;
    segs.forEach(function (seg) { total += seg.count; });
    if (compact) return h('p', { class: 'oneline accounting', text: segs.map(seg => seg.count + ' ' + seg.label).join(' + ') + ' = ' + total + ' protocols' });
    var greys = ['#555555', '#707070', '#8a8a8a', '#3a3a3a', '#464646', '#626262'];
    var x = 0;
    var rects = segs.map(function (seg, i) {
      var w = (seg.count / total) * 1000;
      var fill = color(seg, i);
      var rect = se('rect', { x: x.toFixed(2), y: '0', width: w.toFixed(2), height: '14', fill: fill });
      x += w;
      return rect;
    });
    function color(seg, i) { return seg.group === 'ranked' ? 'var(--accent)' : greys[i % greys.length]; }
    return h('section', { class: 'ledger' }, [
      h('h2', { text: 'All ' + total + ' protocols' }),
      se('svg', { class: 'stack', viewBox: '0 0 1000 14', role: 'img', 'aria-label': 'Every protocol in the snapshot' }, rects),
      h('ul', { class: 'legend' }, segs.map(function (seg, i) {
        var fill = color(seg, i);
        return h('li', null, [h('span', { class: 'swatch', style: 'background:' + fill }), seg.label + ' ' + seg.count]);
      })),
    ]);
  }

  function fitCoverage() {
    return DATA.counts.watchlist_in_fit + ' of ' + DATA.counts.watchlist + ' watchlist protocols are inside the odds fit';
  }

  function termTable(compact) {
    var ev = DATA.evidence;
    var fold = ev.odds_model.folds + '-fold';
    var oddsRows = ev.odds_terms.filter(term => !compact || term.kind !== 'logistic' || term.shipped);
    var fit = h('table', null, [
      h('caption', { text: 'Value miss · ' + times(ev.flat.median) + ' flat · ' + Math.round(ev.band_coverage * 100) + '% inside band. Keep only if both median misses fall vs the last kept model (start: category median ' + times(ev.baseline.median) + ' / ' + times(ev.baseline.walk_median) + ').' }),
      h('thead', null, [h('tr', null, [h('th', { text: 'Value term' }), h('th', { text: 'Status' }), h('th', { class: 'num', text: 'LOO' }), h('th', { class: 'num', text: 'Walk' })])]),
      h('tbody', null, ev.terms.map(function (term) {
        return h('tr', null, [
          h('td', { text: term.term }),
          h('td', { text: termStatus(term) }),
          h('td', { class: 'num', text: times(term.loo_median) }),
          h('td', { class: 'num', text: times(term.walk_median) }),
        ]);
      })),
    ]);
    var ladder = h('table', { class: 'odds-tests' }, [
      h('caption', { text: 'Token record · ' + (DATA.odds.train + DATA.odds.test) + ' eligible · ' + fitCoverage() + '. Keep a term when it does not raise even/odd Brier and does not raise ' + fold + ' Brier.' }),
      h('thead', null, [h('tr', null, [h('th', { text: 'Odds model' }), h('th', { text: 'Status' }), h('th', { class: 'num', text: 'Even/odd Brier' }), h('th', { class: 'num', text: 'AUC' }), h('th', { class: 'num', text: fold + ' Brier' }), h('th', { class: 'num', text: 'AUC' })])]),
      h('tbody', null, oddsRows.map(function (term) {
        return h('tr', null, [
          h('td', { text: compact && term.kind === 'logistic' ? 'Ridge logistic' : term.term }),
          h('td', { text: termStatus(term) }),
          h('td', { class: 'num', text: term.brier.toFixed(3) }),
          h('td', { class: 'num', text: term.auc.toFixed(3) }),
          h('td', { class: 'num', text: term.fold_brier.toFixed(3) }),
          h('td', { class: 'num', text: term.fold_auc.toFixed(3) }),
        ]);
      })),
    ]);
    var boot = ev.odds_bootstrap;
    var signs = boot && h('section', { class: 'signs' }, [
      h('h3', { text: 'Odds coefficient sign held · ' + boot.refits + ' bootstrap refits' }),
      h('dl', null, boot.terms.map(function (term) {
        var sign = term.sign > 0 ? '+' : term.sign < 0 ? '−' : '0';
        var label = term.feature === 'age_unknown' ? 'Age missing: artifact' : term.label;
        return h('div', null, [h('dt', { text: label + ' (' + sign + ')' }), h('dd', { text: shareLabel(term.share) })]);
      })),
    ]);
    var walk = ev.growth_walk;
    var growth = walk && 'Growth selection is random-split only: ' + (walk.with > walk.without ? 'fails walk-forward' : 'passes walk-forward') +
      ' (' + walk.without.toFixed(4) + ' → ' + walk.with.toFixed(4) + ' Brier on ' + walk.test + ' listings after ' + walk.cutoff + ').';
    var notes = boot && h('div', { class: 'term-notes' }, [
      boot.terms.some(t => t.feature === 'change_7d' && t.sign < 0) && h('div', { text: 'Signs describe the snapshot, not a cause: growth (-) comes from post-token price moves, while the value carry uses +7d growth.' }),
      h('div', { text: [growth, boot.terms.some(t => t.feature === 'age_unknown' && t.sign > 0) && 'Undated pre-token rows get high odds: a missing-date artifact.'].filter(Boolean).join(' ') }),
    ]);
    return h('section', { class: 'terms' + (compact ? ' cover-evidence' : '') + (boot ? ' with-signs' : '') }, [fit, ladder, signs, notes]);
  }

  function termStatus(term) {
    if (term.loo_median === null || term.walk_median === null) return 'unscored';
    if (term.kind === 'base') return 'baseline';
    if (term.shipped) return 'shipped';
    return term.kept ? 'kept' : 'tested, not kept';
  }

  function auditCounts() {
    var rows = DATA.rows;
    var recomputed = 0;
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (impliedValue(row) === row.implied_value_usd) recomputed += 1;
    }
    var watch = 0;
    DATA.watchlist.forEach(function (slug) { if (bySlug.has(slug)) watch += 1; });
    return { watch: watch, recomputed: recomputed };
  }

  function integrity() {
    var rows = DATA.rows;
    var ranks = true;
    var order = true;
    var minSteps = Infinity, maxSteps = 0, shortest = Infinity, longest = 0;
    var counted = auditCounts();
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (row.rank !== i + 1) ranks = false;
      if (i > 0 && row.implied_value_usd > rows[i - 1].implied_value_usd) order = false;
      minSteps = Math.min(minSteps, row.farm_steps.length);
      maxSteps = Math.max(maxSteps, row.farm_steps.length);
      for (var s = 0; s < row.farm_steps.length; s += 1) {
        var n = row.farm_steps[s].trim().length;
        shortest = Math.min(shortest, n);
        longest = Math.max(longest, n);
      }
    }
    var total = 0;
    DATA.ledger.forEach(function (seg) { total += seg.count; });
    var checks = [
      [ranks, 'Ranks ' + rows[0].rank + '–' + rows.at(-1).rank],
      [order, 'Values never rise'],
      [counted.watch === DATA.watchlist.length, 'Watchlist ' + counted.watch + '/' + DATA.watchlist.length],
      [minSteps === rules.plan_steps && maxSteps === rules.plan_steps && shortest >= rules.min_step_chars && longest <= rules.max_step_chars,
        'Board steps ' + (minSteps === maxSteps ? minSteps : minSteps + '–' + maxSteps) + ' · ' + shortest + '–' + longest + ' characters'],
      [total === DATA.counts.protocols, 'Ledger ' + total + '/' + DATA.counts.protocols],
      [counted.recomputed === rows.length, counted.recomputed + '/' + rows.length + ' recomputed'],
    ];
    return h('div', { class: 'tickwrap' }, [
      fn('integrity()'),
      h('ul', { class: 'ticks' }, checks.map(function (c) { return h('li', { class: c[0] ? 'ok' : 'bad', text: c[1] }); })),
    ]);
  }

  function oddsBar(p) {
    return h('span', null, [
      h('span', { class: 'obar' }, [h('i', { style: 'width:' + Math.round(p * 100) + '%' })]),
      pct(p),
    ]);
  }

  function fn(name) {
    return h('code', { class: 'fn', text: name });
  }

  function tier(row) {
    if (row.watchlist) return h('span', { class: 'badge watch', text: 'Watchlist' });
    if (row.tvl_usd < DATA.floor_usd) return h('span', { class: 'badge early', text: 'Early' });
    return h('span', { class: 'badge off', text: 'Off-list' });
  }

  function stepList(row, deposit) {
    var econ = economics(row, deposit);
    var steps = DATA.plans[row.slug][deposit];
    var items = steps.map(function (s) {
      return h('li', { class: 'step' }, [
        h('p', { text: s.act }),
        h('div', { class: 'chips' }, [
          h('span', { class: 'mini', text: 'WHEN ' + s.day }),
          h('span', { class: 'mini', text: 'COST ' + s.cost }),
          h('span', { class: 'mini', text: 'TIME ' + s.time }),
        ]),
      ]);
    });
    return h('div', null, [
      h('ol', { class: 'steps' }, items),
      h('p', { class: 'total', text: 'Budget: ' + steps.length + ' steps · ' + row.hold_days + ' days holding ' + money(deposit) + ' · ' + row.work_minutes + ' active minutes · ' + money(row.gas_total_usd) + ' gas. Net ' + money(econ.net) + ' · ' + money(econ.perHour) + '/h.' }),
    ]);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var list = DATA.rows.filter(function (row) {
      if (state.watch && !row.watchlist) return false;
      if (state.category && row.category !== state.category) return false;
      if (state.chain && row.primary_chain !== state.chain) return false;
      if (state.band && rules.tvl_bands.findLast(function (b) { return row.tvl_usd >= b.min; }).label !== state.band) return false;
      if (state.minIv) {
        var floorIv = Number(state.minIv);
        if (isFinite(floorIv) && floorIv > 0 && row.implied_value_usd < floorIv * 1000000) return false;
      }
      if (state.verdict) {
        var econ = economics(row, depositOf(row));
        if (verdictOf(econ.net, econ.perHour) !== state.verdict) return false;
      }
      if (!q) return true;
      return (row.name + ' ' + row.category + ' ' + row.primary_chain).toLowerCase().indexOf(q) !== -1;
    });
    var key = state.sort.key;
    var dir = state.sort.dir;
    list.sort(function (a, b) {
      var ea = economics(a, depositOf(a));
      var eb = economics(b, depositOf(b));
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
      h('button', {
        type: 'button',
        class: 'th-sort',
        'aria-sort': on ? (state.sort.dir === 1 ? 'ascending' : 'descending') : 'none',
        text: label + arrow,
        onclick: function () {
          if (state.sort.key === key) state.sort.dir = -state.sort.dir;
          else { state.sort.key = key; state.sort.dir = key === 'rank' ? 1 : -1; }
          render();
        },
      }),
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
    var categories = Array.from(new Set(DATA.rows.map(row => row.category))).sort();
    var chains = Array.from(new Set(DATA.rows.map(row => row.primary_chain))).sort();
    var tally = liveTally(DATA.rows);
    var chips = [];
    if (state.q.trim()) chips.push(h('button', { type: 'button', class: 'chip', text: 'Search ' + state.q.trim() + ' ×', onclick: function () { state.q = ''; render(); } }));
    if (state.watch) chips.push(h('button', { type: 'button', class: 'chip', text: 'Watchlist ×', onclick: function () { state.watch = false; render(); } }));
    if (state.category) chips.push(h('button', { type: 'button', class: 'chip', text: state.category + ' ×', onclick: function () { state.category = ''; render(); } }));
    if (state.chain) chips.push(h('button', { type: 'button', class: 'chip', text: 'Chain ' + state.chain + ' ×', onclick: function () { state.chain = ''; render(); } }));
    if (state.band) chips.push(h('button', { type: 'button', class: 'chip', text: state.band + ' ×', onclick: function () { state.band = ''; render(); } }));
    if (state.minIv) chips.push(h('button', { type: 'button', class: 'chip', text: 'Implied ≥ $' + state.minIv + 'M ×', onclick: function () { state.minIv = ''; render(); } }));
    if (state.verdict) chips.push(h('button', { type: 'button', class: 'chip', text: state.verdict + ' ×', onclick: function () { state.verdict = ''; render(); } }));
    if (chips.length) chips.push(h('button', { type: 'button', class: 'chip', text: 'Clear filters', onclick: function () { state.q = ''; state.watch = false; state.category = ''; state.chain = ''; state.band = ''; state.minIv = ''; state.verdict = ''; render(); } }));
    return h('div', { class: 'controls' }, [
      h('button', { id: 'reset', text: 'Reset', onclick: resetView }),
      h('div', { class: 'seg' }, rules.deposits_usd.map(function (dep) {
        return h('button', { type: 'button', 'data-dep': dep, 'aria-pressed': depositOf() === dep, text: depositLabel(dep), onclick: function () { state.deposit = String(dep); render(); } });
      })),
      h('div', { class: 'seg' }, DATA.drop_shares.map(function (share) {
        return h('button', { type: 'button', 'data-share': share, 'aria-pressed': state.share === share, text: shareLabel(share), onclick: function () { state.share = share; render(); } });
      })),
      h('input', { id: 'q', type: 'search', placeholder: 'Search', value: state.q, oninput: function (ev) { state.q = ev.target.value; render(); } }),
      h('label', { class: 'toggle' }, [
        h('input', { id: 'watch', type: 'checkbox', checked: state.watch ? 'checked' : null, onchange: function (ev) { state.watch = ev.target.checked; render(); } }),
        ' Watchlist only',
      ]),
      h('select', { id: 'category', onchange: function (ev) { state.category = ev.target.value; render(); } }, [h('option', { value: '', text: 'All categories' })].concat(categories.map(function (c) {
        return h('option', { value: c, text: c, selected: c === state.category ? 'selected' : null });
      }))),
      h('select', { id: 'chain', onchange: function (ev) { state.chain = ev.target.value; render(); } }, [h('option', { value: '', text: 'All chains' })].concat(chains.map(function (c) {
        return h('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null });
      }))),
      h('select', { id: 'band', onchange: function (ev) { state.band = ev.target.value; render(); } }, [h('option', { value: '', text: 'All TVL bands' })].concat(rules.tvl_bands.map(function (b) {
        return h('option', { value: b.label, text: b.label, selected: b.label === state.band ? 'selected' : null });
      }))),
      h('input', { id: 'miniv', type: 'number', min: '0', step: '1', placeholder: 'Min implied $M', value: state.minIv, oninput: function (ev) { state.minIv = ev.target.value; render(); } }),
      h('div', { class: 'seg', id: 'verdict' }, [['', 'All ' + (tally.FARM + tally.MARGINAL + tally.SKIP)]].concat(['FARM', 'MARGINAL', 'SKIP'].map(function (v) {
        return [v, v + ' ' + tally[v]];
      })).map(function (item) {
        return h('button', {
          type: 'button',
          'data-verdict': item[0],
          'aria-pressed': state.verdict === item[0] ? 'true' : 'false',
          text: item[1],
          onclick: function () { state.verdict = item[0]; render(); },
        });
      })),
    ].concat(chips).concat([h('span', { class: 'shown', text: shown + ' of ' + DATA.rows.length + ' rows · ' + money(tvlSum) + ' TVL · ' + money(implSum) + ' implied' })]));
  }

  function compareTray() {
    if (state.compare.length === 0) return null;
    var cols = state.compare.map(slug => bySlug.get(slug));
    var fields = [
      ['TVL', function (row) { return money(row.tvl_usd); }],
      [week, function (row) { return row.change_7d === null ? '—' : (row.change_7d > 0 ? '+' : '') + row.change_7d.toFixed(1) + '%'; }],
      ['Age', function (row) { return ageText(row.age_days); }],
      ['Odds', function (row) { return pct(row.p_token); }],
      ['If it launches', function (row) { return money(row.launch_value_usd); }],
      ['Implied value', function (row) { return money(row.implied_value_usd); }],
      ['Verdict', function (row) {
        var econ = economics(row, depositOf(row));
        return verdictOf(econ.net, econ.perHour);
      }],
      ['Net', function (row) { return money(economics(row, depositOf(row)).net); }],
      ['Net/hour', function (row) { return money(economics(row, depositOf(row)).perHour); }],
      ['Plan', function (row) { return planLine(row, depositOf(row)); }],
    ];
    return h('section', { class: 'compare', id: 'compare' }, [
      h('h2', { text: 'Compare ' + cols.length }),
      h('table', { class: 'cmp' }, [
        h('thead', null, [h('tr', null, [h('th', { text: '' })].concat(cols.map(function (row) {
          return h('th', null, [h('button', { type: 'button', class: 'name-btn', text: row.name, onclick: function () { go(row.slug); } })]);
        })))]),
        h('tbody', null, fields.map(function (field) {
          return h('tr', null, [h('th', { text: field[0] })].concat(cols.map(function (row) {
            if (field[0] === 'Verdict') {
              return h('td', null, [pill(field[1](row))]);
            }
            return h('td', { class: 'num', text: field[1](row) });
          })));
        })),
      ]),
    ]);
  }

  function board() {
    var rows = filteredRows();
    var body = [];
    rows.forEach(function (row) {
      var dep = depositOf(row);
      var econ = economics(row, dep);
      var verdict = verdictOf(econ.net, econ.perHour);
      var change = row.change_7d === null ? '—' : (row.change_7d > 0 ? '+' : '') + row.change_7d.toFixed(1) + '%';
      var checked = state.compare.indexOf(row.slug) >= 0;
      body.push(h('tr', { class: 'row' + (checked ? ' picked' : '') }, [
        h('td', { class: 'pick' }, [
          h('input', {
            type: 'checkbox',
            'aria-label': 'Compare ' + row.name,
            checked: checked ? 'checked' : null,
            disabled: !checked && state.compare.length >= 3 ? 'disabled' : null,
            onchange: function () { toggleCompare(row.slug); },
          }),
        ]),
        h('td', { class: 'num' }, [h('div', { text: String(row.rank) }), h('div', { class: 'band', title: rankMethod, text: row.rank_lo + '–' + row.rank_hi })]),
        h('td', null, [
          h('button', { type: 'button', class: 'name-btn', text: row.name, onclick: function () { go(row.slug); } }),
          tier(row),
        ]),
        h('td', { class: 'chain', text: row.primary_chain }),
        h('td', { class: 'cat', text: row.category }),
        h('td', { class: 'num', text: money(row.tvl_usd) }),
        h('td', { class: 'num ' + (row.change_7d > 0 ? 'up' : row.change_7d < 0 ? 'down' : ''),
          title: row.change_7d === null ? null : (row.change_7d > 0 ? '+' : '') + row.change_7d + '%',
          text: row.change_7d > 999 ? '>999%' : row.change_7d < -999 ? '<-999%' : change }),
        h('td', { class: 'num', text: ageText(row.age_days) }),
        h('td', { class: 'num' }, [oddsBar(row.p_token)]),
        h('td', { class: 'num', text: money(row.launch_value_usd) }),
        h('td', { class: 'num implied' }, [
          h('div', { text: money(row.implied_value_usd) }),
          h('div', { class: 'band', text: money(row.low_value_usd) + '–' + money(row.high_value_usd) }),
        ]),
        h('td', { class: 'verdict' }, [pill(verdict), h('div', { class: 'band', text: money(econ.net) })]),
        h('td', { class: 'num' + (verdict === 'FARM' ? ' up' : verdict === 'SKIP' ? ' down' : ''), text: money(econ.perHour) }),
        h('td', { class: 'plan' }, [
          h('div', { text: planLine(row, dep) }),
          h('button', { type: 'button', class: 'expand', text: state.open[row.slug] ? 'Hide steps' : 'Steps', onclick: function () { if (state.open[row.slug]) delete state.open[row.slug]; else state.open[row.slug] = true; render(); } }),
        ]),
      ]));
      if (state.open[row.slug]) {
        body.push(h('tr', { class: 'expanded' }, [h('td', { colspan: '14' }, [stepList(row, dep)])]));
      }
    });
    var emptyWhy = 'No row matches these filters. Clear a chip or widen the search.';
    var echo = depositLabel(depositOf()) + ' at ' + shareLabel(state.share) + ' drop share';
    var focused = state.sort.key === 'hour' && state.compare.length;
    return h('div', { id: 'main' }, [
      focused ? null : h('p', { class: 'sep', text: 'Sandbox: deposit and drop share rerun verdicts, net and net/hour. Implied value and rank do not move. ' + echo }),
      controls(rows),
      compareTray(),
      rows.length === 0 ? h('p', { class: 'empty', text: emptyWhy }) : h('table', { class: 'board' }, [
        h('thead', null, [h('tr', null, [
          h('th', { class: 'pick', text: '' }),
          sortHead('Rank', 'rank', true),
          h('th', { text: 'Protocol' }),
          h('th', { text: 'Chain' }),
          h('th', { text: 'Category' }),
          sortHead('TVL', 'tvl', true),
          sortHead(week, 'change', true),
          sortHead('Age', 'age', true),
          sortHead('Odds', 'odds', true),
          sortHead('If it launches', 'launch', true),
          sortHead('Implied value', 'implied', true),
          sortHead('Verdict', 'net', true),
          sortHead('Net/hour', 'hour', true),
          h('th', { text: 'Plan' }),
        ])]),
        h('tbody', null, body),
      ]),
    ]);
  }

  function peers(row) {
    var list = DATA.comparables.map(function (c) {
      return { c: c, d: Math.abs(Math.log(c.tvl_usd) - Math.log(row.tvl_usd)), same: c.category === row.category ? 0 : 1 };
    }).sort(function (a, b) { return a.same - b.same || a.d - b.d || (a.c.slug < b.c.slug ? -1 : 1); }).slice(0, 4);
    var ratios = list.map(function (item) { return item.c.mcap_tvl; }).sort(function (a, b) { return a - b; });
    var median = ratios.length === 0 ? 0 : ratios.length % 2 ? ratios[(ratios.length - 1) / 2] : (ratios[ratios.length / 2 - 1] + ratios[ratios.length / 2]) / 2;
    return h('table', null, [
      h('thead', null, [h('tr', null, [h('th', { text: 'Peer' }), h('th', { class: 'num', text: 'Market cap' }), h('th', { class: 'num', text: 'TVL' }), h('th', { class: 'num', text: 'Mcap/TVL' })])]),
      h('tbody', null, list.map(function (item) {
        return h('tr', null, [h('td', { text: item.c.name }), h('td', { class: 'num', text: money(item.c.mcap_usd) }), h('td', { class: 'num', text: money(item.c.tvl_usd) }), h('td', { class: 'num', text: times(item.c.mcap_tvl) })]);
      })),
      h('tfoot', null, [h('tr', null, [h('th', { text: 'Peer median' }), h('td', null), h('td', null), h('td', { class: 'num', text: times(median) })])]),
    ]);
  }

  function detail(row) {
    var dep = depositOf(row);
    var econ = economics(row, dep);
    var verdict = verdictOf(econ.net, econ.perHour);
    var e = DATA.evidence;
    var anchor = valueAnchor(row, row.tvl_usd);
    var gridRows = DATA.drop_shares.map(function (share) {
      var cells = rules.deposits_usd.map(function (size) {
        var cell = economicsAt(row, size, share);
        var v = verdictOf(cell.net, cell.perHour);
        var on = dep === size && state.share === share;
        return h('td', { class: on ? 'on' : '' }, [money(cell.net), ' ', pill(v)]);
      });
      return h('tr', null, [h('th', { text: pct(share) })].concat(cells));
    });
    var change = row.change_7d === null ? 'no weekly print' : (row.change_7d > 0 ? '+' : '') + row.change_7d.toFixed(1) + '% over ' + rules.growth_days + ' days';
    var vsBill = money(econ.net) + ' net after gas, fees and ' + money(econ.charge) + ' in T-bill interest; ' + money(econ.perHour) + '/h against a ' + hourlyBar + ' farming threshold.';
    var frac = DATA.exit_tvl_fraction;
    var tvlDown = impliedValue(row, row.tvl_usd * frac);
    var flat7 = impliedValue(row, row.tvl_usd, 0);
    var aged = impliedValue(row, row.tvl_usd, row.change_7d, row.age_days === null ? null : row.age_days + rules.age_shift_days);
    var multiple = rules.tvl_scenario_multiple;
    var recorded = impliedValue(row);
    return h('article', { id: 'main' }, [
      h('button', { type: 'button', class: 'back', text: 'Back to the board', onclick: function () { go(''); } }),
      h('div', { class: 'detail' }, [
        h('h2', { text: row.name }),
        h('p', { class: 'iv' }, [fn('impliedValue()'), ' ', money(row.implied_value_usd)]),
        h('p', { class: 'rk', text: '#' + row.rank + ' of ' + DATA.rows.length + ' · rank ' + row.rank_lo + '–' + row.rank_hi + ': ' + rankMethod }),
        h('p', { class: 'verdict-line' }, [pill(verdict), ' ', vsBill]),
        h('p', { class: 'facts' }, [
          row.category + ' · ',
          h('span', { text: 'TVL ' + money(row.tvl_usd) }),
          ' · ' + change,
          ' · listed ' + (row.listed_at || 'without a date'),
           ' · age ' + ageText(row.age_days) + ' · records no token · selected deposit ' + money(dep),
        ]),
      ]),
      h('div', { class: 'detail-stack' }, [
        h('div', { class: 'detail-left' }, [
          h('section', { class: 'panel chart-card' }, [
            h('h3', { text: 'TVL vs market cap' }),
            scatter(row),
          ]),
          h('section', { class: 'panel' }, [
          h('h3', null, [fn('impliedValue()'), ' / ', fn('oddsOf()')]),
           h('p', { class: 'muted', text: 'P = ' + pct(row.p_token) + ', the estimated share of similar protocols that already record a token. ' + (row.odds_in_fit ? DATA.odds.model + ' fit.' : row.odds_level + (Object.hasOwn(e.odds_model.category_rate, row.category) ? '.' : ' (eligible base rate; no category peers in the fit).')) }),
          h('dl', null, [
            h('dt', { text: 'Value anchor' }), h('dd', { text: money(anchor) + ' · ' + (e.kept.join(' + ') || 'category median') + ' · LOO ' + times(e.heldout.loo_median) }),
             h('dt', { text: 'Weekly carry, clamp ±' + shareLabel(rules.carry_cap) }), h('dd', { text: '× ' + row.carry.toFixed(3) }),
            h('dt', { text: 'If it launches' }), h('dd', { text: money(row.launch_value_usd) }),
            h('dt', { text: 'Implied' }), h('dd', { text: money(row.implied_value_usd) }),
          ]),
           h('ol', { class: 'ladder' }, e.odds_terms.map(function (term) {
             return h('li', { text: term.term + ' · ' + termStatus(term) + ' · even/odd Brier ' + term.brier.toFixed(3) + ' AUC ' + term.auc.toFixed(3) + ' · ' + e.odds_model.folds + '-fold Brier ' + term.fold_brier.toFixed(3) + ' AUC ' + term.fold_auc.toFixed(3) });
          })),
        ]),
        h('section', { class: 'panel' }, [
          h('h3', { text: 'What moves the value' }),
          h('table', null, [
            h('thead', null, [h('tr', null, [h('th', { text: 'Case' }), h('th', { class: 'num', text: 'Implied' })])]),
            h('tbody', null, [
              h('tr', { class: 'as-recorded' }, [h('td', { text: 'As recorded' }), h('td', { class: 'num', text: money(recorded) })]),
              h('tr', null, [h('td', { text: 'TVL −' + Math.round((1 - frac) * 100) + '%' }), h('td', { class: 'num', text: money(tvlDown) })]),
              h('tr', null, [h('td', { text: 'TVL ×' + multiple }), h('td', { class: 'num', text: money(impliedValue(row, row.tvl_usd * multiple)) })]),
              h('tr', null, [h('td', { text: 'TVL ÷' + multiple }), h('td', { class: 'num', text: money(impliedValue(row, row.tvl_usd / multiple)) })]),
              h('tr', null, [h('td', { text: 'Flat weekly TVL' }), h('td', { class: 'num', text: money(flat7) })]),
              h('tr', null, [h('td', { text: row.age_days === null ? 'Listing age unknown' : 'Listing age +' + rules.age_shift_days + ' days' }), h('td', { class: 'num', text: money(aged) })]),
            ]),
          ]),
        ]),
        h('section', { class: 'panel' }, [
          h('h3', { text: 'Nearest priced peers' }),
          peers(row),
        ]),
        ]),
        h('section', { class: 'panel plan-panel' }, [
          h('h3', null, ['Plan ', fn('farmPlan()')]),
          stepList(row, dep),
        ]),
      ]),
      h('div', { class: 'detail-grid below' }, [
        h('section', { class: 'panel' }, [
          h('h3', { text: 'Verdict at this deposit and drop share' }),
          h('p', { class: 'muted' }, [money(dep) + ' · ' + pct(state.share) + ' · ', pill(verdict)]),
          h('table', { class: 'grid3' }, [
            h('thead', null, [h('tr', null, [h('th', { text: 'Drop share' })].concat(rules.deposits_usd.map(function (size) { return h('th', { text: depositLabel(size) }); })))]),
            h('tbody', null, gridRows),
          ]),
        ]),
        h('section', { class: 'panel span2' }, [
          h('h3', { text: 'Net at the selected size' }),
          h('dl', null, [
            h('dt', { text: 'Modelled drop' }), h('dd', { text: money(econ.drop) }),
            h('dt', { text: 'Gas' }), h('dd', { text: money(row.gas_total_usd) }),
            h('dt', { text: 'Fees' }), h('dd', { text: money(econ.fee) }),
            h('dt', { text: 'T-bill, ' + shareLabel(rules.capital_apr) }), h('dd', { text: money(econ.charge) }),
            h('dt', { text: 'Net' }), h('dd', { text: money(econ.net) }),
            h('dt', { text: 'Net/hour' }), h('dd', { text: money(econ.perHour) }),
            h('dt', { text: 'Verdict' }), h('dd', null, [pill(verdict)]),
          ]),
        ]),
      ]),
    ]);
  }

  function logLabel(p) {
    var v = Math.pow(10, p);
    if (v >= 1e9) return '$' + Math.round(v / 1e9) + 'B';
    if (v >= 1e6) return '$' + Math.round(v / 1e6) + 'M';
    if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'k';
    return '$' + Math.round(v);
  }

  function scatter(mark) {
    var ev = DATA.evidence;
    var W = 820;
    var H = mark ? 188 : 400;
    var L = 52;
    var R = 16;
    var T = 12;
    var B = 28;
    var pts = ev.scatter.map(function (p) { return { x: Math.log10(p.tvl), y: Math.log10(p.mcap) }; });
    var x0 = pts[0].x;
    var x1 = x0;
    var y0 = pts[0].y;
    var y1 = y0;
    function lineY(x) { return ev.line.intercept + ev.line.slope * x; }
    pts.forEach(function (p) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y, lineY(p.x) + ev.band.low);
      y1 = Math.max(y1, p.y, lineY(p.x) + ev.band.high);
    });
    if (mark) {
      var mx0 = Math.log10(mark.tvl_usd);
      var my0 = Math.log10(Math.max(1, mark.launch_value_usd));
      x0 = Math.min(x0, mx0); x1 = Math.max(x1, mx0);
      y0 = Math.min(y0, my0); y1 = Math.max(y1, my0);
    }
    x0 -= 0.12; x1 += 0.12;
    var pad = (y1 - y0) * 0.08;
    y0 -= pad; y1 += pad;
    function X(x) { return (L + ((x - x0) / (x1 - x0)) * (W - L - R)).toFixed(1); }
    function Y(y) { return (T + ((y1 - y) / (y1 - y0)) * (H - T - B)).toFixed(1); }
    var kids = [];
    for (var tick = Math.ceil(x0); tick <= Math.floor(x1); tick += 1) {
      kids.push(se('line', { class: 'grid', x1: X(tick), y1: String(T), x2: X(tick), y2: String(H - B) }));
      kids.push(se('text', { x: X(tick), y: String(H - 8), 'text-anchor': 'middle', text: logLabel(tick) }));
    }
    for (var ytick = Math.ceil(y0); ytick <= Math.floor(y1); ytick += 1) {
      kids.push(se('line', { class: 'grid', x1: String(L), y1: Y(ytick), x2: String(W - R), y2: Y(ytick) }));
      kids.push(se('text', { x: String(L - 6), y: String(Number(Y(ytick)) + 3), 'text-anchor': 'end', text: logLabel(ytick) }));
    }
    function hi(x) { return X(x) + ',' + Y(lineY(x) + ev.band.high); }
    function lo(x) { return X(x) + ',' + Y(lineY(x) + ev.band.low); }
    kids.push(se('polygon', { class: 'band', points: [hi(x0), hi(x1), lo(x1), lo(x0)].join(' ') }));
    pts.forEach(function (p) { kids.push(se('circle', { class: 'dot', cx: X(p.x), cy: Y(p.y), r: '2.4' })); });
    kids.push(se('line', { class: 'fit', x1: X(x0), y1: Y(lineY(x0)), x2: X(x1), y2: Y(lineY(x1)) }));
    if (mark) {
      var mx = Math.log10(mark.tvl_usd);
      var my = Math.log10(Math.max(1, mark.launch_value_usd));
      kids.push(se('circle', { class: 'mark', cx: X(mx), cy: Y(my), r: '5' }));
    }
    return se('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Log market cap against log TVL, fitted line and residual band' }, kids);
  }

  function comps() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.comparables.filter(function (c) {
      if (!q) return true;
      return (c.name + ' ' + c.category + ' ' + (c.symbol || '')).toLowerCase().indexOf(q) !== -1;
    });
    var body = rows.map(function (c) {
      return h('tr', { class: 'row' }, [
        h('td', { text: c.name }),
        h('td', { text: c.category }),
        h('td', { class: 'num', text: money(c.mcap_usd) }),
        h('td', { class: 'num', text: money(c.tvl_usd) }),
        h('td', { class: 'num', text: times(c.mcap_tvl) }),
      ]);
    });
    return h('div', { id: 'main' }, [
      h('p', { class: 'muted', text: 'Tokens that already trade. Used as comparables, not ranked.' }),
      h('input', { id: 'q', type: 'search', placeholder: 'Search traded tokens', value: state.q, oninput: function (ev) { state.q = ev.target.value; render(); } }),
      rows.length === 0
        ? h('p', { class: 'empty', text: 'No traded token matches this search. Clear the box to list comparables.' })
        : h('table', { class: 'board comps' }, [
          h('thead', null, [h('tr', null, [h('th', { text: 'Protocol' }), h('th', { text: 'Category' }), h('th', { class: 'num', text: 'Market cap' }), h('th', { class: 'num', text: 'TVL' }), h('th', { class: 'num', text: 'Mcap/TVL' })])]),
          h('tbody', null, body),
        ]),
    ]);
  }

  function evidence() {
    return h('div', { id: 'main' }, [
      formulaLine(),
      h('p', { class: 'muted', text: DATA.method.odds }),
      ledger(),
      termTable(),
      integrity(),
      h('section', { class: 'chart-card' }, [
        h('h2', { text: 'Market cap against TVL' }),
        h('p', { class: 'muted', text: DATA.evidence.comparable_count + ' traded tokens. Slope ' + DATA.evidence.line.slope.toFixed(2) + '. Shading: ' + bandLabel + ' of fitted log-cap residuals.' }),
        scatter(),
      ]),
    ]);
  }

  function render() {
    var active = document.activeElement;
    var keepId = active && active.id ? active.id : '';
    var keepPos = (active && typeof active.selectionStart === 'number') ? active.selectionStart : null;
    var hash = currentHash();
    var row = bySlug.get(hash);
    var focused = false;
    var page;
    if (row) page = detail(row);
    else if (hash === 'evidence') page = evidence();
    else if (hash === 'comps') page = comps();
    else {
      focused = state.sort.key === 'hour' && state.compare.length;
      var tight = !!(state.q.trim() || state.category || state.chain || state.band || state.minIv || state.verdict || state.watch || state.compare.length || Object.keys(state.open).length || state.sort.key !== 'rank');
      var ev = DATA.evidence;
      if (focused) {
        var line = times(ev.heldout.loo_median) + ' vs ' + times(ev.flat.median) + ' flat · Brier ' + DATA.odds.brier.toFixed(3) + ' vs ' + DATA.odds.base_brier.toFixed(3);
        page = h('div', null, [h('p', { class: 'evidence-line', text: line + ' · ' + DATA.separation_text }), integrity(), board()]);
      } else {
        var head = [termTable(true), h('p', { class: 'sep', text: DATA.separation_text }), integrity()];
        page = tight
          ? h('div', null, head.concat([board()]))
          : h('div', null, head.concat([ledger(true), farmCaption(), board()]));
      }
    }
    var y = window.scrollY;
    app.replaceChildren(h('div', { class: 'wrap' }, [header(!focused), tabs(), page]));
    window.scrollTo(0, y);
    if (keepId) {
      var el = document.getElementById(keepId);
      if (el && typeof el.focus === 'function') {
        el.focus();
        if (keepPos !== null && el.setSelectionRange) el.setSelectionRange(keepPos, keepPos);
      }
    }
  }

  window.addEventListener('hashchange', render);
  render();
})();
