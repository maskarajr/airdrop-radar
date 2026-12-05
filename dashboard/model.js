// Token radar model: one classic script for Node and the page.
// Owns the value fit, the odds fit, the keep rules, the held-out tests and the implied value.
(function (g) {
  var SO = 20261205, SV = 20361204, SB = 20261705, SR = 20261905, N = 60, R = 1e-3, RC = 4, CC = 0.25;
  var LB = { family: 'family', age: 'age', tvl: 'log TVL', growth: '7-day growth', category: 'category' }, OR = ['age', 'tvl', 'growth', 'category'];
  var EX = { CEX: 1, Bridge: 1, 'Canonical Bridge': 1, 'Cross Chain Bridge': 1, 'Liquid Staking': 1, 'Liquid Restaking': 1, 'Stablecoin Wrapper': 1 };

  function rng(s) { var a = s >>> 0; return function () { a = (a + 0x6d2b79f5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function q(a, p) { if (!a.length) return 0; if (a.length === 1) return a[0]; var i = (a.length - 1) * p, l = Math.floor(i), h = Math.ceil(i); return l === h ? a[l] : a[l] * (h - i) + a[h] * (i - l); }
  function ms(p, a) { if (!(p > 0) || !(a > 0) || !isFinite(p)) return 1e6; return p >= a ? p / a : a / p; }
  function cl(x, a, b) { return x < a ? a : x > b ? b : x; }
  function gf(c) { return c === null || c === undefined || !isFinite(c) ? 0 : cl(c, -30, 60) / 100; }
  function co(c, m) { return c === null || c === undefined || !isFinite(c) ? 1 : 1 + cl((c - m) / 100, -CC, CC); }
  function af(d) { return d === null || d === undefined ? 0 : Math.log(1 + Math.max(0, d) / 365); }
  function srt(a, b) { return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0; }
  function sN(a, b) { return a - b; }
  function seal(rows) { var s = JSON.stringify(rows.map(function (r) { return [r.slug, r.rank, r.implied_value_usd]; })), h = 2166136261; for (var i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); }
  function comps(ps) { return ps.filter(function (p) { return p.token && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0; }).slice().sort(srt); }
  function fitV(ps) {
    var c = comps(ps), n = c.length, sx = 0, sy = 0, i, d;
    for (i = 0; i < n; i++) { sx += Math.log(c[i].tvl_usd); sy += Math.log(c[i].mcap_usd); }
    var xb = sx / n, yb = sy / n, xx = 0, xy = 0;
    for (i = 0; i < n; i++) { d = Math.log(c[i].tvl_usd) - xb; xx += d * d; xy += d * (Math.log(c[i].mcap_usd) - yb); }
    return { a: yb, b: xy / xx, xbar: xb, n: n };
  }
  function pl(f, t) { return f.a + f.b * (Math.log(t) - f.xbar); }
  function vSplit(ps) {
    var d = ps.filter(function (p) { return p.listed_at !== null; }).sort(function (a, b) { return a.listed_at < b.listed_at ? -1 : a.listed_at > b.listed_at ? 1 : srt(a, b); });
    var at = Math.max(0, Math.floor(.7 * d.length) - 1), cut = d[at].listed_at;
    return { cut: cut, train: ps.filter(function (p) { return p.listed_at === null || p.listed_at <= cut; }), test: ps.filter(function (p) { return p.listed_at !== null && p.listed_at > cut; }) };
  }
  function solve(A, b) {
    var n = b.length, M = [], i, j, c, r, v, f;
    for (i = 0; i < n; i++) M.push(A[i].slice().concat([b[i]]));
    for (c = 0; c < n; c++) {
      var pv = c, bs = Math.abs(M[c][c]);
      for (r = c + 1; r < n; r++) { v = Math.abs(M[r][c]); if (v > bs) { bs = v; pv = r; } }
      if (bs < 1e-12) return null;
      if (pv !== c) { var tt = M[c]; M[c] = M[pv]; M[pv] = tt; }
      var dv = M[c][c];
      for (j = c; j <= n; j++) M[c][j] /= dv;
      for (r = 0; r < n; r++) { if (r === c) continue; f = M[r][c]; if (!f) continue; for (j = c; j <= n; j++) M[r][j] -= f * M[c][j]; }
    }
    return M.map(function (x) { return x[n]; });
  }
  function ols(rows, ex) {
    var k = 2 + (ex && ex.length ? ex[0].length : 0), A = [], b = [], i, j;
    for (i = 0; i < k; i++) { A.push([]); b.push(0); for (j = 0; j < k; j++) A[i].push(0); }
    for (var r = 0; r < rows.length; r++) {
      var x = [1, Math.log(rows[r].tvl_usd)];
      if (ex) for (j = 0; j < ex[r].length; j++) x.push(ex[r][j]);
      var y = Math.log(rows[r].mcap_usd);
      for (i = 0; i < k; i++) { b[i] += x[i] * y; for (j = i; j < k; j++) A[i][j] += x[i] * x[j]; }
    }
    for (i = 0; i < k; i++) for (j = 0; j < i; j++) A[i][j] = A[j][i];
    return solve(A, b);
  }
  function opl(b, p, ex) { var z = b[0] + b[1] * Math.log(p.tvl_usd); if (ex) for (var i = 0; i < ex.length; i++) z += b[2 + i] * ex[i]; return z; }
  function looV(ps) {
    var c = comps(ps), e = [], rs = [];
    for (var i = 0; i < c.length; i++) { var f = fitV(c.slice(0, i).concat(c.slice(i + 1))), ln = pl(f, c[i].tvl_usd); e.push(ms(Math.exp(ln), c[i].mcap_usd)); rs.push(Math.log(c[i].mcap_usd) - ln); }
    return { e: e, r: rs };
  }
  function mat(rows, seed) {
    var r0 = rng(seed), out = [], c, i;
    for (c = 0; c < N; c++) { var col = []; for (i = 0; i < rows.length; i++) col.push(Math.sqrt(-2 * Math.log(Math.max(r0(), 1e-12))) * Math.cos(2 * Math.PI * r0())); out.push(col); }
    return out;
  }
  function vTerm(ps, term) {
    var c = comps(ps), sp = vSplit(c), at = {}, i, j;
    c.forEach(function (p, k) { at[p.slug] = k; });
    var fam = Array.from(new Set(c.map(function (p) { return p.family || 'other'; }))).sort(), ref = fam[0], best = -1;
    fam.forEach(function (f) { var n = c.filter(function (p) { return (p.family || 'other') === f; }).length; if (n > best) { best = n; ref = f; } });
    var dm = fam.filter(function (f) { return f !== ref; });
    function ex(p, k, lab, num) {
      if (num) return [lab[k]];
      if (term === 'family') { var f = lab ? lab[k] : (p.family || 'other'); return dm.map(function (x) { return f === x ? 1 : 0; }); }
      return [lab ? lab[k] : term === 'growth' ? gf(p.change_7d) : af(p.age_days)];
    }
    function meds(lab, num) {
      var er = [];
      for (i = 0; i < c.length; i++) {
        var tr = [], tx = [], b;
        for (j = 0; j < c.length; j++) { if (j === i) continue; tr.push(c[j]); tx.push(ex(c[j], j, lab, num)); }
        b = ols(tr, tx); var use = b !== null;
        if (b === null) b = ols(tr, null);
        er.push(b === null ? 1e6 : ms(Math.exp(opl(b, c[i], use ? ex(c[i], i, lab, num) : [])), c[i].mcap_usd));
      }
      var lo = q(er.sort(sN), .5), tx2 = sp.train.map(function (p) { return ex(p, at[p.slug], lab, num); }), te2 = sp.test.map(function (p) { return ex(p, at[p.slug], lab, num); });
      var b2 = ols(sp.train, tx2), use2 = b2 !== null;
      if (b2 === null) b2 = ols(sp.train, null);
      var wk = b2 === null ? 1e6 : q(sp.test.map(function (p, k) { return ms(Math.exp(opl(b2, p, use2 ? te2[k] : [])), p.mcap_usd); }).sort(sN), .5);
      return { loo: lo, walk: wk };
    }
    var bl = q(looV(ps).e.sort(sN), .5), bf = fitV(sp.train), bw = q(sp.test.map(function (p) { return ms(Math.exp(pl(bf, p.tvl_usd)), p.mcap_usd); }).sort(sN), .5);
    var ca = meds(null, false), nl = [], nw = [], cols = mat(c, SV);
    for (i = 0; i < N; i++) {
      var gt = meds(cols[i], true); nl.push(bl - gt.loo); nw.push(bw - gt.walk);
    }
    nl.sort(sN); nw.sort(sN);
    var tl = q(nl, .95), tw = q(nw, .95), gl = bl - ca.loo, gw = bw - ca.walk;
    return { term: LB[term], kept: gl > tl && gw > tw, gain_loo: gl, gain_walk: gw, threshold_loo: tl, threshold_walk: tw };
  }
  function vEv(ps) {
    var c = comps(ps), f = fitV(ps), lo = looV(ps), sp = vSplit(c), sf = fitV(sp.train), i, j;
    var wk = sp.test.map(function (p) { return ms(Math.exp(pl(sf, p.tvl_usd)), p.mcap_usd); }), fl = [];
    for (i = 0; i < c.length; i++) { var s = 0, n = 0; for (j = 0; j < c.length; j++) { if (j === i) continue; s += Math.log(c[j].mcap_usd) - Math.log(c[j].tvl_usd); n++; } fl.push(ms(Math.exp(Math.log(c[i].tvl_usd) + s / n), c[i].mcap_usd)); }
    var rs = lo.r.slice().sort(sN), bd = { p10: q(rs, .1), p25: q(rs, .25), p75: q(rs, .75), p90: q(rs, .9) }, n25 = 0, n10 = 0;
    for (i = 0; i < c.length; i++) {
      var tr = c.slice(0, i).concat(c.slice(i + 1)), tf = fitV(tr), trr = tr.map(function (p) { return Math.log(p.mcap_usd) - pl(tf, p.tvl_usd); }).sort(sN), rr = Math.log(c[i].mcap_usd) - pl(tf, c[i].tvl_usd);
      if (rr >= q(trr, .25) && rr <= q(trr, .75)) n25++;
      if (rr >= q(trr, .1) && rr <= q(trr, .9)) n10++;
    }
    var trr2 = sp.train.map(function (p) { return Math.log(p.mcap_usd) - pl(sf, p.tvl_usd); }).sort(sN), w25 = 0, w10 = 0;
    sp.test.forEach(function (p) { var rr = Math.log(p.mcap_usd) - pl(sf, p.tvl_usd); if (rr >= q(trr2, .25) && rr <= q(trr2, .75)) w25++; if (rr >= q(trr2, .1) && rr <= q(trr2, .9)) w10++; });
    var tm = ['family', 'growth', 'age'].map(function (t) { return vTerm(ps, t); });
    return {
      fit: f, loo_median: q(lo.e.slice().sort(sN), .5), walk_median: q(wk.slice().sort(sN), .5), flat_median: q(fl.slice().sort(sN), .5),
      cut: sp.cut, train_n: sp.train.length, test_n: sp.test.length, terms: tm, kept: ['log TVL'].concat(tm.filter(function (t) { return t.kept; }).map(function (t) { return t.term; })), tried: 4,
      band: bd, residuals: rs, coverage: { loo25: n25 / c.length, loo10: n10 / c.length, walk25: w25 / sp.test.length, walk10: w10 / sp.test.length },
    };
  }

  function oRows(ps) { return ps.filter(function (p) { return p.tvl_usd > 0; }).slice().sort(srt).map(function (p) { return { slug: p.slug, category: p.category || 'Uncategorized', age_days: p.age_days, miss: p.age_days === null ? 1 : 0, age_x: af(p.age_days), tvl_x: Math.log(p.tvl_usd), growth_x: gf(p.change_7d), y: p.token ? 1 : 0, p: p }; }); }
  function x0(r, t) { var x = [1]; if (t.age) x.push(r.age_x, r.miss); if (t.tvl) x.push(r.tvl_x); if (t.growth) x.push(r.growth_x); return x; }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  function fitO(rows, t) {
    var cat = !!t.category, cats = cat ? Array.from(new Set(rows.map(function (r) { return r.category; }))).sort() : [], ci = {};
    cats.forEach(function (c, i) { ci[c] = i; });
    var k = x0(rows[0], t).length, b0 = new Array(k).fill(0), bc = new Array(cats.length).fill(0), ys = 0, i, j, r;
    rows.forEach(function (x) { ys += x.y; });
    b0[0] = Math.log((ys + .5) / (rows.length - ys + .5));
    var H = [], B = cats.map(function () { return new Array(k).fill(0); });
    for (i = 0; i < k; i++) H.push(new Array(k).fill(0));
    for (var it = 0; it < 50; it++) {
      var g = new Array(k).fill(0), D = new Array(cats.length).fill(0), gd = new Array(cats.length).fill(0);
      for (i = 0; i < k; i++) for (j = 0; j < k; j++) H[i][j] = 0;
      for (var z0 = 0; z0 < cats.length; z0++) for (j = 0; j < k; j++) B[z0][j] = 0;
      for (r = 0; r < rows.length; r++) {
        var row = rows[r], x = x0(row, t), z = 0, c = cat ? ci[row.category] : -1;
        for (i = 0; i < k; i++) z += x[i] * b0[i];
        if (c >= 0) z += bc[c];
        var p = 1 / (1 + Math.exp(-z)), w = p * (1 - p), e = row.y - p;
        for (i = 0; i < k; i++) { g[i] += x[i] * e; if (c >= 0) B[c][i] += w * x[i]; for (j = i; j < k; j++) H[i][j] += w * x[i] * x[j]; }
        if (c >= 0) { gd[c] += e; D[c] += w; }
      }
      var S = [];
      for (i = 0; i < k; i++) { S.push([]); for (j = 0; j < k; j++) S[i].push(j < i ? H[j][i] : H[i][j]); S[i][i] += R; g[i] -= R * b0[i]; }
      for (var c2 = 0; c2 < cats.length; c2++) { gd[c2] -= RC * bc[c2]; D[c2] += RC; for (i = 0; i < k; i++) { g[i] -= B[c2][i] * gd[c2] / D[c2]; for (j = 0; j < k; j++) S[i][j] -= B[c2][i] * B[c2][j] / D[c2]; } }
      var st = solve(S, g);
      if (st === null) break;
      var big = 0;
      for (i = 0; i < k; i++) { b0[i] += st[i]; big = Math.max(big, Math.abs(st[i])); }
      for (var c3 = 0; c3 < cats.length; c3++) { var sc = (gd[c3] - dot(B[c3], st)) / D[c3]; bc[c3] += sc; big = Math.max(big, Math.abs(sc)); }
      if (big < 1e-9) break;
    }
    var m = { terms: { age: !!t.age, tvl: !!t.tvl, growth: !!t.growth, category: cat }, intercept: b0[0], age: t.age ? b0[1] : 0, missing: t.age ? b0[2] : 0, tvl: t.tvl ? b0[k - (t.growth ? 2 : 1)] : 0, growth: t.growth ? b0[k - 1] : 0, cats: {} };
    if (cat) cats.forEach(function (name, i) { m.cats[name] = bc[i]; });
    return m;
  }
  function logit(m, r) { var z = m.intercept; if (m.terms.age) { if (r.miss) z += m.missing; else z += m.age * r.age_x; } if (m.terms.tvl) z += m.tvl * r.tvl_x; if (m.terms.growth) z += m.growth * r.growth_x; if (m.terms.category) z += m.cats[r.category] || 0; return z; }
  function po(m, r) { return 1 / (1 + Math.exp(-logit(m, r))); }
  function brier(ps, ys) { var s = 0; for (var i = 0; i < ps.length; i++) { var d = ps[i] - ys[i]; s += d * d; } return ps.length ? s / ps.length : 0; }
  function auc(ps, ys) { var a = [], b = [], i, j; for (i = 0; i < ps.length; i++) (ys[i] ? a : b).push(ps[i]); if (!a.length || !b.length) return .5; var w = 0; for (i = 0; i < a.length; i++) for (j = 0; j < b.length; j++) { if (a[i] > b[j]) w++; else if (a[i] === b[j]) w += .5; } return w / (a.length * b.length); }
  function oof(rows, t) { var ps = new Array(rows.length).fill(0); for (var f = 0; f < 10; f++) { var tr = rows.filter(function (_, i) { return i % 10 !== f; }), m = fitO(tr, t); rows.forEach(function (r, i) { if (i % 10 === f) ps[i] = po(m, r); }); } return ps; }
  function oSplit(rows) {
    var d = rows.filter(function (r) { return r.age_days !== null; }).sort(function (a, b) { return a.p.listed_at < b.p.listed_at ? -1 : a.p.listed_at > b.p.listed_at ? 1 : srt(a, b); });
    var at = Math.max(0, Math.floor(.7 * d.length) - 1), cut = d[at].p.listed_at;
    return { cut: cut, train: rows.filter(function (r) { return r.age_days === null || r.p.listed_at <= cut; }), test: rows.filter(function (r) { return r.age_days !== null && r.p.listed_at > cut; }) };
  }
  function ext(rows, t) { var s = oSplit(rows), m = fitO(s.train, t); return { s: s, ps: s.test.map(function (r) { return po(m, r); }), ys: s.test.map(function (r) { return r.y; }) }; }
  function finalO(ps, kept) { var t = { age: false, tvl: false, growth: false, category: false }; (kept || []).forEach(function (k) { t[k] = true; }); return fitO(oRows(ps), t); }
  function implied(f, m, p, med) {
    if (!(p.tvl_usd > 0)) return { launch: 1, carry: 1, p: 0, implied: 1 };
    var c = co(p.change_7d, med), l = Math.exp(pl(f, p.tvl_usd)) * c;
    var r = { category: p.category || 'Uncategorized', age_days: p.age_days, age_x: af(p.age_days), miss: p.age_days === null ? 1 : 0, tvl_x: Math.log(p.tvl_usd), growth_x: gf(p.change_7d) };
    var v = Math.round(l * po(m, r));
    return { launch: l, carry: c, p: po(m, r), implied: !isFinite(v) || v < 1 ? 1 : v > 1e14 ? 1e14 : v };
  }

  g.RadarModel = { SEED_RANK: SR, SEED_ODDS: SO, SEED_BOOT: SB, CARRY_CAP: CC, NOISE: N, mulberry32: rng, quantile: q, sealOf: seal, fitValue: fitV, predLn: pl, ageFeat: af, buildValueEvidence: vEv, finalOdds: finalO, impliedOf: implied, logitOf: logit, oddsRows: oRows, fitOdds: fitO, pOf: po, oof: oof, ext: ext, oSplit: oSplit, brier: brier, auc: auc };
  if (typeof module !== 'undefined' && module.exports) module.exports = g.RadarModel;
})(typeof globalThis !== 'undefined' ? globalThis : this);
