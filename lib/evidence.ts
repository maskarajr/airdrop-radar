// Odds evidence: the keep rule, the held-out tests and the honest metrics.
// It calls the shared fit in dashboard/model.js; it never re-implements the fit.

import type { ModelProtocol } from './model.ts';

interface Rows {
  slug: string;
  category: string;
  age_days: number | null;
  miss: number;
  age_x: number;
  tvl_x: number;
  growth_x: number;
  y: number;
  p: ModelProtocol;
}

const EX: Record<string, number> = {
  CEX: 1,
  Bridge: 1,
  'Canonical Bridge': 1,
  'Cross Chain Bridge': 1,
  'Liquid Staking': 1,
  'Liquid Restaking': 1,
  'Stablecoin Wrapper': 1,
};
const ORDER = ['age', 'tvl', 'growth', 'category'];
const LABEL: Record<string, string> = { age: 'age', tvl: 'log TVL', growth: '7-day growth', category: 'category' };

export function noise(R: any, rows: Rows[]): number[][] {
  const rand = R.mulberry32(R.SEED_ODDS);
  const out: number[][] = [];
  for (let c = 0; c < R.NOISE; c += 1) {
    const col: number[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      col.push(Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand()));
    }
    out.push(col);
  }
  return out;
}

function shuffle(R: any, rows: Rows[], seed: number): string[] {
  const a = rows.map((r) => r.category);
  const rand = R.mulberry32(seed);
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  }
  return a;
}

export function gain(R: any, rows: Rows[], cur: any, term: string, col: number[] | null, cats: string[] | null) {  const cand = { age: !!cur.age, tvl: !!cur.tvl, growth: !!cur.growth, category: !!cur.category, [term]: true };
  const ys = rows.map((r) => r.y);
  const base = R.brier(R.oof(rows, cur), ys);
  let r2 = rows;
  if (col || cats) {
    r2 = rows.map((r, i) => {
      const c = { ...r };
      if (term === 'age') c.age_x = col![i]!;
      else if (term === 'tvl') c.tvl_x = col![i]!;
      else if (term === 'growth') c.growth_x = col![i]!;
      else c.category = cats![i]!;
      return c;
    });
  }
  const be = R.ext(rows, cur);
  const ce = R.ext(r2, cand);
  return { fold: base - R.brier(R.oof(r2, cand), ys), extrap: R.brier(be.ps, be.ys) - R.brier(ce.ps, ce.ys) };
}

function wrapped(name: string): boolean {
  const low = name.toLowerCase();
  return /\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/.test(name) || low.indexOf('wrapped') >= 0 || /\bstaked\b/.test(low) || /\bbridged\b/.test(low);
}

function oldKeys(r: Rows): string[] {
  const y = r.age_days === null ? 'u' : r.age_days < 365 ? 'u1' : r.age_days < 730 ? 'y1' : r.age_days < 1095 ? 'y2' : 'y3';
  const c = r.p.change_7d;
  const g = c === null || c === undefined || !Number.isFinite(c) ? 'm' : c <= -10 ? 'd' : c < 10 ? 'f' : 'u';
  const t = r.p.tvl_usd < 1e8 ? 'a' : r.p.tvl_usd < 25e7 ? 'b' : r.p.tvl_usd < 1e9 ? 'c' : 'd';
  return ['g', 'y:' + y, 'y:' + y + g, 'y:' + y + g + t, 'c:' + r.category + y + g + t];
}
function oldIndex(rows: Rows[]): { m: Record<string, { k: number; n: number }>; base: number } {
  const m: Record<string, { k: number; n: number }> = {};
  let k = 0;
  for (const r of rows) {
    k += r.y;
    for (const key of oldKeys(r)) {
      if (!m[key]) m[key] = { k: 0, n: 0 };
      m[key]!.k += r.y;
      m[key]!.n += 1;
    }
  }
  return { m, base: k / rows.length };
}
function oldRate(cell: { k: number; n: number } | undefined, parent: number): number {
  return ((cell ? cell.k : 0) + 8 * parent) / ((cell ? cell.n : 0) + 8);
}
function pOld(train: Rows[], r: Rows): number {
  const x = oldIndex(train);
  const k = oldKeys(r);
  let p = oldRate(x.m[k[1]!], x.base);
  p = oldRate(x.m[k[2]!], p);
  p = oldRate(x.m[k[3]!], p);
  return oldRate(x.m[k[4]!], p);
}
function oofOld(rows: Rows[]): number[] {
  const ps = new Array(rows.length).fill(0);
  for (let f = 0; f < 10; f += 1) {
    const tr = rows.filter((_, i) => i % 10 !== f);
    rows.forEach((r, i) => { if (i % 10 === f) ps[i] = pOld(tr, r); });
  }
  return ps;
}

export function buildOddsEvidence(R: any, protocols: ModelProtocol[], watchlist: string[]) {  const rows: Rows[] = R.oddsRows(protocols);
  const n = rows.length;
  const cols = noise(R, rows);
  const cur: any = { age: false, tvl: false, growth: false, category: false };
  const terms: any[] = [];
  for (const term of ORDER) {
    const g = gain(R, rows, cur, term, null, null);
    const nf: number[] = [];
    const ne: number[] = [];
    for (let i = 0; i < R.NOISE; i += 1) {
      const ng = term === 'category' ? gain(R, rows, cur, term, null, shuffle(R, rows, R.SEED_ODDS + 1 + i)) : gain(R, rows, cur, term, cols[i]!, null);
      nf.push(ng.fold);
      ne.push(ng.extrap);
    }
    nf.sort((a, b) => a - b);
    ne.sort((a, b) => a - b);
    const tf = R.quantile(nf, 0.95);
    const te = R.quantile(ne, 0.95);
    const kept = g.fold > tf && g.extrap > te;
    const cand = { age: !!cur.age, tvl: !!cur.tvl, growth: !!cur.growth, category: !!cur.category, [term]: true };
    const m = R.fitOdds(rows, cand);
    terms.push({ term: LABEL[term], key: term, kept, gain_fold: g.fold, gain_extrap: g.extrap, threshold_fold: tf, threshold_extrap: te, coef: term === 'age' ? m.age : term === 'tvl' ? m.tvl : term === 'growth' ? m.growth : null });
    if (kept) cur[term] = true;
  }
  const model = R.fitOdds(rows, cur);
  const ys = rows.map((r) => r.y);
  const np = R.oof(rows, cur);
  const op = oofOld(rows);
  const wm = new Set(watchlist || []);
  const board = (p: ModelProtocol) => p.token || wm.has(p.slug) ? true : !EX[p.category || ''] && !wrapped(p.name);
  const rankable = (p: ModelProtocol) => !EX[p.category || ''] && !wrapped(p.name);
  function setBrier(ps: number[], keep: (p: ModelProtocol) => boolean): number {
    const a: number[] = [];
    const b: number[] = [];
    rows.forEach((r, i) => { if (keep(r.p)) { a.push(ps[i]!); b.push(r.y); } });
    return R.brier(a, b);
  }
  const en = R.ext(rows, cur);
  const split = R.oSplit(rows);
  const eoPs = split.test.map((r: Rows) => pOld(split.train, r));
  const eoYs = split.test.map((r: Rows) => r.y);
  const bt = en.s.train.reduce((s: number, r: Rows) => s + r.y, 0) / en.s.train.length;
  const bte = en.s.test.reduce((s: number, r: Rows) => s + r.y, 0) / en.s.test.length;
  const mp = en.ps.reduce((s: number, p: number) => s + p, 0) / en.ps.length;
  let ece = 0;
  const bins: any[] = [];
  for (let bi = 0; bi < 5; bi += 1) {
    const lo = bi / 5;
    const hi = (bi + 1) / 5;
    let sp = 0;
    let sy = 0;
    let sn = 0;
    for (let k = 0; k < en.ps.length; k += 1) {
      const p = en.ps[k]!;
      if (p >= lo && (p < hi || (bi === 4 && p <= 1))) { sp += p; sy += en.ys[k]!; sn += 1; }
    }
    const mpr = sn ? sp / sn : 0;
    const mr = sn ? sy / sn : 0;
    bins.push({ lo, hi, n: sn, mean_p: mpr, rate: mr });
    if (sn) ece += (sn / en.ps.length) * Math.abs(mpr - mr);
  }
  const boot = R.mulberry32(R.SEED_BOOT);
  let sa = 0;
  let sc = 0;
  let cc = 0;
  for (let b2 = 0; b2 < 100; b2 += 1) {
    const dr: Rows[] = [];
    for (let z = 0; z < n; z += 1) dr.push(rows[Math.floor(boot() * n)]!);
    const bm = R.fitOdds(dr, cur);
    if (cur.age && bm.age * model.age >= 0) sa += 1;
    if (cur.category) {
      for (const name of Object.keys(model.cats)) {
        if (bm.cats[name] === undefined) continue;
        cc += 1;
        if (bm.cats[name] * model.cats[name] >= 0) sc += 1;
      }
    }
  }
  const bands = [['under-1y', 0, 365], ['1-2y', 365, 730], ['2-3y', 730, 1095], ['3y+', 1095, 1e9], ['unknown', -1, -1]];
  const record = bands.map((b) => {
    let peers = 0;
    let tok = 0;
    rows.forEach((r) => {
      const ok = b[0] === 'unknown' ? r.age_days === null : r.age_days !== null && r.age_days >= b[1]! && r.age_days < b[2]!;
      if (ok) { peers += 1; tok += r.y; }
    });
    return { band: b[0], peers, share: peers ? tok / peers : 0 };
  });
  const growthTerm = terms.find((t) => t.key === 'growth');
  const baseRate = ys.reduce((s: number, v: number) => s + v, 0) / n;
  return {
    rows: n,
    terms,
    kept: terms.filter((t) => t.kept).map((t) => t.key),
    model,
    base_rate: baseRate,
    base_brier: R.brier(ys.map(() => baseRate), ys),
    brier: {
      all: { old: R.brier(op, ys), new: R.brier(np, ys) },
      board: { old: setBrier(op, board), new: setBrier(np, board) },
      rankable: { old: setBrier(op, rankable), new: setBrier(np, rankable) },
    },
    extrap: {
      cut: en.s.cut,
      train_n: en.s.train.length,
      test_n: en.s.test.length,
      base_train: bt,
      base_test: bte,
      mean_p: mp,
      ece,
      brier_new: R.brier(en.ps, en.ys),
      brier_old: R.brier(eoPs, eoYs),
      auc_new: R.auc(en.ps, en.ys),
      auc_old: R.auc(eoPs, eoYs),
      reliability: bins,
    },
    sign: { age: cur.age ? sa / 100 : null, category: cur.category && cc ? sc / cc : null },
    record,
    growth_coef: growthTerm ? growthTerm.coef : null,
  };
}
