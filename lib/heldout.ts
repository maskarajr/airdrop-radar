// Held-out market cap and token-record models.
//
// Fits use only the snapshot. Bootstrap row draws use a separate fixed seed.
// A term joins the value model only when it lowers both held-out misses:
// leave-one-out, and a walk-forward split on the listing date.

import type { SnapshotProtocol } from './types.ts';
import { mulberry32 } from './random.ts';

export interface FitDeps {
  playbookOf: (category: string | null) => string;
  ageDays: (asOf: string, listedAt: string | null) => number | null;
  isComparable: (protocol: SnapshotProtocol) => boolean;
  isPreToken: (protocol: SnapshotProtocol) => boolean;
  /** Not a CEX, bridge, liquid staking, wrapper, or wrapped/versioned name. */
  isOddsEligible: (protocol: SnapshotProtocol) => boolean;
}

interface Obs {
  protocol: SnapshotProtocol;
  y: number;
  logTvl: number;
  growth: number;
  age: number;
  family: string;
  tvl: number;
  mcap: number;
  listed: string | null;
  slug: string;
}

export interface Spec {
  logTvl: boolean;
  family: boolean;
  growth: boolean;
  age: boolean;
}

interface Fit {
  beta: number[];
  families: string[];
  ref: string;
  centerLogTvl: number;
  centerAge: number;
  centerGrowth: number;
}

export interface Miss {
  median: number;
  mean: number;
  n: number;
}

export interface TermRow {
  term: 'log TVL' | 'family effects' | 'Huber loss';
  kept: boolean;
  loo_median: number | null;
  loo_mean: number | null;
  walk_median: number | null;
  walk_mean: number | null;
  against_loo_median: number;
  against_walk_median: number;
}

export interface ScatterPoint {
  slug: string;
  tvl: number;
  mcap: number;
}

export interface OddsTerm {
  kind: 'base' | 'hierarchy' | 'logistic';
  shipped?: boolean;
  term: string;
  brier: number;
  auc: number;
  fold_brier: number;
  fold_auc: number;
  /** True only when the term is in the model that ships. */
  kept: boolean;
}

/** The browser recomputes the estimated token-record share from these fitted numbers. */
export interface OddsModel {
  kind: 'logistic' | 'hierarchy';
  /** Intercept first, then one coefficient per standardised feature. */
  beta: number[];
  mean: number[];
  scale: number[];
  /** Feature names, in the order mean, scale and beta describe them. */
  features: string[];
  /** Smoothed share of eligible protocols in each category that record a token. */
  category_rate: Record<string, number>;
  category_counts: Record<string, Counts>;
  base_rate: number;
  /** Substitute age for an unknown listing date, already capped at ten years. */
  median_age_days: number;
  /** Growth is clamped to this range before it enters the model. */
  growth_floor: number;
  growth_cap: number;
  age_cap_days: number;
  growth_unit: number;
  folds: number;
  /** The same years > category estimator that was scored on the held-out rows. */
  hierarchy?: ReturnType<typeof fitHierarchy>;
}

export interface Evidence {
  comparable_count: number;
  walk_cutoff: string;
  walk_train: number;
  walk_test: number;
  baseline: Miss & { walk_median: number; walk_mean: number };
  /** Leave-one-out and walk-forward for the log-log TVL fit. */
  heldout: { loo_median: number; loo_mean: number; walk_median: number; walk_mean: number };
  /** Slope fixed at 1: market cap moves one-for-one with TVL. */
  flat: { median: number; mean: number };
  /** Share of left-out tokens whose log miss falls inside the training p25–p75 band. */
  band_coverage: number;
  terms: TermRow[];
  kept: string[];
  dropped: string[];
  spec: Spec;
  beta: number[];
  families: string[];
  reference_family: string;
  center_log_tvl: number;
  center_age: number;
  center_growth: number;
  /** log10(mcap) = intercept + slope * log10(tvl), at the reference family, flat growth, age 365. */
  line: { intercept: number; slope: number };
  /** Added to the line, in log10 mcap, from in-sample residual percentiles. */
  band: { low: number; high: number };
  residual_p25: number;
  residual_p75: number;
  residuals: number[];
  scatter: ScatterPoint[];
  kind: 'ols' | 'category-median';
  odds_terms: OddsTerm[];
  growth_walk: { cutoff: string; train: number; test: number; without: number; with: number } | null;
  odds_bootstrap: {
    refits: number;
    seed: number;
    terms: { feature: string; label: string; sign: number; share: number }[];
  } | null;
  odds_model: OddsModel;
  odds_base: number;
}

export interface OddsScore {
  model: 'hierarchy' | 'logistic';
  brier: number;
  base_brier: number;
  auc: number;
  fold_brier: number;
  base_fold_brier: number;
  fold_auc: number;
  train: number;
  test: number;
  base_rate: number;
  strength: number;
}

export interface OddsAssignment {
  p: number;
  tier: 'HIGH' | 'MED' | 'LOW';
  level: string;
}

const STRENGTH = 8;
export const MIDDLE_HALF = { low: 0.25, high: 0.75 } as const;

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 1;
  if (sorted.length === 1) return sorted[0]!;
  const rank = (sorted.length - 1) * p;
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! * (hi - rank) + sorted[hi]! * (rank - lo);
}

function mean(xs: number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return xs.length === 0 ? 1 : s / xs.length;
}

function missOf(errs: number[]): Miss {
  const sorted = errs.slice().sort((a, b) => a - b);
  return { median: round4(percentile(sorted, 0.5)), mean: round4(mean(errs)), n: errs.length };
}

function factorMiss(pred: number, actual: number): number {
  if (!(pred > 0) || !(actual > 0) || !Number.isFinite(pred)) return 1e6;
  const ratio = pred / actual;
  return ratio >= 1 ? ratio : 1 / ratio;
}

function growthX(change: number | null): number {
  if (change === null || !Number.isFinite(change)) return 0;
  const c = Math.min(60, Math.max(-30, change));
  return c / 100;
}

function ageX(days: number | null): number {
  const d = days === null ? 365 : Math.max(0, days);
  return Math.log(1 + d);
}

/** Solve A x = b. Null when the matrix is singular. */
function solveLinear(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length;
  const a = matrix.map((row, i) => row.concat([vector[i]!]));
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    let best = Math.abs(a[col]![col]!);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(a[r]![col]!);
      if (v > best) {
        best = v;
        pivot = r;
      }
    }
    if (best < 1e-10) return null;
    if (pivot !== col) {
      const tmp = a[col]!;
      a[col] = a[pivot]!;
      a[pivot] = tmp;
    }
    const div = a[col]![col]!;
    for (let c = col; c <= n; c += 1) a[col]![c] = a[col]![c]! / div;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = a[r]![col]!;
      if (f === 0) continue;
      for (let c = col; c <= n; c += 1) a[r]![c] = a[r]![c]! - f * a[col]![c]!;
    }
  }
  return a.map((row) => row[n]!);
}

function normalEq(rows: number[][], y: number[]): { xtx: number[][]; xty: number[] } {
  const k = rows[0]!.length;
  const xtx: number[][] = [];
  for (let c = 0; c < k; c += 1) xtx.push(new Array<number>(k).fill(0));
  const xty = new Array<number>(k).fill(0);
  for (let i = 0; i < rows.length; i += 1) {
    const x = rows[i]!;
    const yi = y[i]!;
    for (let c = 0; c < k; c += 1) {
      xty[c] = xty[c]! + x[c]! * yi;
      for (let d = c; d < k; d += 1) xtx[c]![d] = xtx[c]![d]! + x[c]! * x[d]!;
    }
  }
  for (let c = 0; c < k; c += 1) {
    for (let d = 0; d < c; d += 1) xtx[c]![d] = xtx[d]![c]!;
  }
  return { xtx, xty };
}

function familyFrame(train: Obs[]): { families: string[]; ref: string } {
  const counts = new Map<string, number>();
  for (const o of train) counts.set(o.family, (counts.get(o.family) ?? 0) + 1);
  const families = [...counts.keys()].sort();
  let ref = families[0] ?? 'other';
  let best = -1;
  for (const f of families) {
    const n = counts.get(f) ?? 0;
    if (n > best || (n === best && f < ref)) {
      best = n;
      ref = f;
    }
  }
  return { families, ref };
}

function centersOf(train: Obs[]): { logTvl: number; age: number; growth: number } {
  let logTvl = 0;
  let age = 0;
  let growth = 0;
  for (const o of train) {
    logTvl += o.logTvl;
    age += o.age;
    growth += o.growth;
  }
  const n = train.length || 1;
  return { logTvl: logTvl / n, age: age / n, growth: growth / n };
}

function design(o: Obs, spec: Spec, families: string[], ref: string, center: { logTvl: number; age: number; growth: number }): number[] {
  const x = [1];
  if (spec.logTvl) x.push(o.logTvl - center.logTvl);
  if (spec.family) {
    for (const f of families) {
      if (f === ref) continue;
      x.push(o.family === f ? 1 : 0);
    }
  }
  if (spec.growth) x.push(o.growth - center.growth);
  if (spec.age) x.push(o.age - center.age);
  return x;
}

function fitWeighted(train: Obs[], spec: Spec, weights: number[] | null): Fit | null {
  if (train.length < 8) return null;
  const { families, ref } = familyFrame(train);
  const center = centersOf(train);
  const rows = train.map((o) => design(o, spec, families, ref, center));
  if (rows.length <= rows[0]!.length) return null;
  const y = train.map((o) => o.y);
  const wx = weights === null ? rows : rows.map((row, i) => row.map((v) => v * Math.sqrt(weights[i]!)));
  const wy = weights === null ? y : y.map((v, i) => v * Math.sqrt(weights[i]!));
  const { xtx, xty } = normalEq(wx, wy);
  const beta = solveLinear(xtx, xty);
  if (beta === null) return null;
  return { beta, families, ref, centerLogTvl: center.logTvl, centerAge: center.age, centerGrowth: center.growth };
}

function fitBeta(train: Obs[], spec: Spec): Fit | null {
  return fitWeighted(train, spec, null);
}

/** Huber IRLS on the same log-log design: 20 fixed iterations, delta 0.5 in log units. */
function fitHuber(train: Obs[], spec: Spec): Fit | null {
  const delta = 0.5;
  let fit = fitBeta(train, spec);
  if (fit === null) return null;
  for (let iteration = 0; iteration < 20; iteration += 1) {
    const weights = train.map((o) => {
      const residual = Math.abs(o.y - predictLn(o, fit!, spec));
      return residual <= delta ? 1 : delta / residual;
    });
    const next = fitWeighted(train, spec, weights);
    if (next === null) return null;
    fit = next;
  }
  return fit;
}

function predictLn(o: Obs, fit: Fit, spec: Spec): number {
  const x = design(o, spec, fit.families, fit.ref, {
    logTvl: fit.centerLogTvl,
    age: fit.centerAge,
    growth: fit.centerGrowth,
  });
  let s = 0;
  for (let i = 0; i < x.length; i += 1) s += x[i]! * fit.beta[i]!;
  return s;
}

function summarizeRatios(sorted: number[]): { multiple: number; p25: number; p75: number } {
  const lo = Math.max(0, Math.floor((sorted.length - 1) * 0.05));
  const hi = Math.min(sorted.length - 1, Math.ceil((sorted.length - 1) * 0.95));
  const clipped = sorted.slice(lo, hi + 1);
  return { multiple: percentile(clipped, 0.5), p25: percentile(clipped, 0.25), p75: percentile(clipped, 0.75) };
}

interface RatioIndex {
  byCat: Map<string, number[]>;
  byFam: Map<string, number[]>;
  global: number;
}

function ratioIndex(train: Obs[]): RatioIndex {
  const byCat = new Map<string, number[]>();
  const byFam = new Map<string, number[]>();
  const all: number[] = [];
  for (const o of train) {
    const ratio = o.mcap / o.tvl;
    all.push(ratio);
    const c = o.protocol.category ?? 'Uncategorized';
    const cat = byCat.get(c);
    if (cat) cat.push(ratio);
    else byCat.set(c, [ratio]);
    const fam = byFam.get(o.family);
    if (fam) fam.push(ratio);
    else byFam.set(o.family, [ratio]);
  }
  const sorted = all.slice().sort((a, b) => a - b);
  return { byCat, byFam, global: summarizeRatios(sorted).multiple };
}

function baselinePred(index: RatioIndex, o: Obs): number {
  const cat = (index.byCat.get(o.protocol.category ?? 'Uncategorized') ?? []).slice().sort((a, b) => a - b);
  const fam = (index.byFam.get(o.family) ?? []).slice().sort((a, b) => a - b);
  let multiple = index.global;
  if (cat.length >= 5) multiple = summarizeRatios(cat).multiple;
  else if (fam.length >= 5) multiple = summarizeRatios(fam).multiple;
  return o.tvl * multiple;
}

function emptySpec(): Spec {
  return { logTvl: false, family: false, growth: false, age: false };
}

function isBaseline(spec: Spec): boolean {
  return !spec.logTvl && !spec.family && !spec.growth && !spec.age;
}

function errorsOn(train: Obs[], test: Obs[], spec: Spec): number[] | null {
  if (test.length === 0) return null;
  if (isBaseline(spec)) {
    const index = ratioIndex(train);
    return test.map((o) => factorMiss(baselinePred(index, o), o.mcap));
  }
  const fit = fitBeta(train, spec);
  if (fit === null) return null;
  return test.map((o) => factorMiss(Math.exp(predictLn(o, fit, spec)), o.mcap));
}

function errorsHuber(train: Obs[], test: Obs[], spec: Spec): number[] | null {
  if (test.length === 0) return null;
  const fit = fitHuber(train, spec);
  if (fit === null) return null;
  return test.map((o) => factorMiss(Math.exp(predictLn(o, fit, spec)), o.mcap));
}

function looErrors(obs: Obs[], spec: Spec): number[] | null {
  const out: number[] = [];
  for (let i = 0; i < obs.length; i += 1) {
    const train = obs.slice(0, i).concat(obs.slice(i + 1));
    const err = errorsOn(train, [obs[i]!], spec);
    if (err === null) return null;
    out.push(err[0]!);
  }
  return out;
}

function looHuber(obs: Obs[], spec: Spec): number[] | null {
  const out: number[] = [];
  for (let i = 0; i < obs.length; i += 1) {
    const train = obs.slice(0, i).concat(obs.slice(i + 1));
    const err = errorsHuber(train, [obs[i]!], spec);
    if (err === null) return null;
    out.push(err[0]!);
  }
  return out;
}

function walkSplit<T extends { listed: string | null; slug: string }>(obs: T[]): { train: T[]; test: T[]; cutoff: string } {
  const dated = obs
    .filter((o) => o.listed !== null)
    .slice()
    .sort((a, b) => (a.listed! < b.listed! ? -1 : a.listed! > b.listed! ? 1 : a.slug < b.slug ? -1 : 1));
  if (!dated.length) return { train: obs, test: [], cutoff: '' };
  const fracs = [0.7, 0.6, 0.5];
  for (const frac of fracs) {
    const idx = Math.max(0, Math.floor(dated.length * frac) - 1);
    const cutoff = dated[idx]?.listed ?? dated[dated.length - 1]!.listed!;
    const test = obs.filter((o) => o.listed !== null && o.listed > cutoff);
    const train = obs.filter((o) => o.listed === null || o.listed <= cutoff);
    if (test.length >= 20 && train.length >= 40) return { train, test, cutoff };
  }
  const cutoff = dated[Math.floor(dated.length / 2)]!.listed!;
  return {
    cutoff,
    test: obs.filter((o) => o.listed !== null && o.listed > cutoff),
    train: obs.filter((o) => o.listed === null || o.listed <= cutoff),
  };
}

function lineFrom(fit: Fit | null, spec: Spec, globalMultiple: number): { intercept: number; slope: number } {
  if (fit === null || isBaseline(spec)) {
    return { intercept: Math.log10(globalMultiple), slope: 1 };
  }
  const ln10 = Math.log(10);
  // Two TVL points, reference family, growth 0, age of 365 days.
  const probe = (tvl: number): number => {
    const fake: Obs = {
      protocol: { slug: '', name: '', category: null, chains: [], tvl_usd: tvl, change_7d: 0, mcap_usd: null, listed_at: null, gecko_id: null, symbol: null },
      y: 0,
      logTvl: Math.log(tvl),
      growth: 0,
      age: Math.log(1 + 365),
      family: fit.ref,
      tvl,
      mcap: 1,
      listed: null,
      slug: '',
    };
    return predictLn(fake, fit, spec) / ln10;
  };
  const x1 = 7;
  const x2 = 10;
  const y1 = probe(10 ** x1);
  const y2 = probe(10 ** x2);
  const slope = (y2 - y1) / (x2 - x1);
  return { intercept: y1 - slope * x1, slope };
}

export interface Heldout {
  evidence: Evidence;
  /** Natural log of fitted mcap, or null when the kept model is the category median. */
  logMcap: (protocol: SnapshotProtocol) => number | null;
  odds: OddsScore;
  oddsFor: (protocol: SnapshotProtocol) => OddsAssignment;
}

const YEAR_BANDS = [
  { min: 0, label: 'under-1y' }, { min: 365, label: '1y' },
  { min: 730, label: '2y' }, { min: 1095, label: '3y-plus' },
];

export function yearBand(age: number | null): string {
  return age === null ? 'unknown' : YEAR_BANDS.findLast(band => age >= band.min)!.label;
}

export function growthBand(change: number | null): string {
  if (change === null || !Number.isFinite(change)) return 'missing';
  if (change <= -10) return 'down';
  if (change < 10) return 'flat';
  return 'up';
}

export function tvlBand(tvl: number): string {
  if (tvl < 100_000_000) return '50-100m';
  if (tvl < 250_000_000) return '100-250m';
  if (tvl < 1_000_000_000) return '250m-1b';
  return 'over-1b';
}

function flatLoo(obs: Obs[]): { median: number; mean: number } {
  const errs: number[] = [];
  for (let i = 0; i < obs.length; i += 1) {
    let s = 0;
    const n = obs.length - 1;
    for (let j = 0; j < obs.length; j += 1) {
      if (j === i) continue;
      s += obs[j]!.y - obs[j]!.logTvl;
    }
    errs.push(factorMiss(Math.exp(obs[i]!.logTvl + s / n), obs[i]!.mcap));
  }
  const miss = missOf(errs);
  return { median: miss.median, mean: miss.mean };
}

function bandCoverage(obs: Obs[], spec: Spec): number {
  let hit = 0;
  for (let i = 0; i < obs.length; i += 1) {
    const train = obs.slice(0, i).concat(obs.slice(i + 1));
    const fit = fitBeta(train, spec);
    if (fit === null) continue;
    const resid: number[] = [];
    for (const o of train) resid.push(o.y - predictLn(o, fit, spec));
    resid.sort((a, b) => a - b);
    const lo = percentile(resid, MIDDLE_HALF.low);
    const hi = percentile(resid, MIDDLE_HALF.high);
    const err = obs[i]!.y - predictLn(obs[i]!, fit, spec);
    if (err >= lo && err <= hi) hit += 1;
  }
  return round4(hit / obs.length);
}

interface Counts {
  k: number;
  n: number;
}

function bump(map: Map<string, Counts>, key: string, y: number): void {
  const cur = map.get(key);
  if (cur) {
    cur.n += 1;
    cur.k += y;
  } else map.set(key, { k: y, n: 1 });
}

function rate(cell: Counts | undefined, parent: number): number {
  const k = cell?.k ?? 0;
  const n = cell?.n ?? 0;
  return (k + STRENGTH * parent) / (n + STRENGTH);
}

function round6p(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function tierOf(p: number): 'HIGH' | 'MED' | 'LOW' {
  if (p >= 0.5) return 'HIGH';
  if (p >= 0.25) return 'MED';
  return 'LOW';
}

function brier(ps: number[], ys: number[]): number {
  let s = 0;
  for (let i = 0; i < ps.length; i += 1) {
    const d = ps[i]! - ys[i]!;
    s += d * d;
  }
  return s / ps.length;
}

function auc(pairs: { p: number; y: number }[]): number {
  const pos = pairs.filter((d) => d.y === 1);
  const neg = pairs.filter((d) => d.y === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const a of pos) {
    for (const b of neg) {
      if (a.p > b.p) wins += 1;
      else if (a.p === b.p) wins += 0.5;
    }
  }
  return wins / (pos.length * neg.length);
}

interface OddsRow {
  slug: string;
  listed: string | null;
  category: string;
  age: number | null;
  change: number | null;
  tvl: number;
  y: number;
  year: string;
}

interface OddsScoreLine {
  brier: number;
  auc: number;
  fold_brier: number;
  fold_auc: number;
}

interface OddsMask {
  tvl: boolean;
  age: boolean;
  growth: boolean;
  category: boolean;
}

interface OddsFit {
  base: number;
  medianAge: number;
  categories: Map<string, Counts>;
  mask: OddsMask;
  mean: number[];
  scale: number[];
  beta: number[];
  features: string[];
}

function oddsBase(rows: readonly OddsRow[]): number {
  return rows.length === 0 ? 0.5 : rows.reduce((s, r) => s + r.y, 0) / rows.length;
}

function categoryCells(rows: readonly OddsRow[]): Map<string, Counts> {
  const cells = new Map<string, Counts>();
  for (const r of rows) bump(cells, r.category, r.y);
  return cells;
}

function medianAge(rows: readonly OddsRow[]): number {
  const known = rows.map((r) => r.age).filter((a): a is number => a !== null).sort((a, b) => a - b);
  if (known.length === 0) return 730;
  const mid = Math.floor((known.length - 1) / 2);
  return Math.min(AGE_CAP_DAYS, known[mid]!);
}

const ODDS_RIDGE = 1;
const ODDS_STEPS = 30;
const ODDS_CATEGORY_PRIOR = 5;
const ODDS_FOLDS = 5;
export const DAYS_PER_YEAR = 365;
const AGE_CAP_DAYS = 10 * DAYS_PER_YEAR;
const ODDS_GROWTH_UNIT = 30;

function featureNames(mask: OddsMask): string[] {
  const names: string[] = [];
  if (mask.tvl) names.push('ln_tvl');
  if (mask.age) names.push('age_years', 'age_unknown');
  if (mask.growth) names.push('change_7d', 'change_missing');
  if (mask.category) names.push('peer_rate');
  return names;
}

function oddsFeatures(row: OddsRow, fit: OddsFit, leaveOut: boolean): number[] {
  const names = fit.features;
  const out: number[] = [];
  const cell = fit.categories.get(row.category);
  const k = (cell?.k ?? 0) - (leaveOut ? row.y : 0);
  const n = (cell?.n ?? 0) - (leaveOut ? 1 : 0);
  const peer = (k + ODDS_CATEGORY_PRIOR * fit.base) / (n + ODDS_CATEGORY_PRIOR);
  const age = row.age === null ? fit.medianAge : Math.min(row.age, AGE_CAP_DAYS);
  const change = row.change === null || !Number.isFinite(row.change) ? 0 : Math.max(-30, Math.min(60, row.change));
  for (const name of names) {
    if (name === 'ln_tvl') out.push(Math.log(row.tvl));
    else if (name === 'age_years') out.push(age / DAYS_PER_YEAR);
    else if (name === 'age_unknown') out.push(row.age === null ? 1 : 0);
    else if (name === 'change_7d') out.push(change / ODDS_GROWTH_UNIT);
    else if (name === 'change_missing') out.push(row.change === null || !Number.isFinite(row.change) ? 1 : 0);
    else out.push(peer);
  }
  return out;
}

function fitOdds(rows: readonly OddsRow[], mask: OddsMask): OddsFit {
  const base = oddsBase(rows);
  const fit: OddsFit = {
    base,
    medianAge: medianAge(rows),
    categories: categoryCells(rows),
    mask,
    mean: [],
    scale: [],
    beta: [],
    features: featureNames(mask),
  };
  const x = rows.map((r) => oddsFeatures(r, fit, true));
  const dim = x[0]?.length ?? 0;
  for (let j = 0; j < dim; j += 1) {
    const mu = x.reduce((s, row) => s + row[j]!, 0) / x.length;
    const variance = x.reduce((s, row) => s + (row[j]! - mu) ** 2, 0) / x.length;
    fit.mean.push(mu);
    fit.scale.push(Math.sqrt(variance) || 1);
  }
  const z = (row: number[]): number[] => [1, ...row.map((v, j) => (v - fit.mean[j]!) / fit.scale[j]!)];
  const zRows = x.map(z);
  let w = new Array<number>(dim + 1).fill(0);
  for (let step = 0; step < ODDS_STEPS; step += 1) {
    const p = zRows.map((row) => 1 / (1 + Math.exp(-row.reduce((s, v, j) => s + v * w[j]!, 0))));
    const hessian: number[][] = Array.from({ length: dim + 1 }, () => new Array<number>(dim + 1).fill(0));
    const gradient = new Array<number>(dim + 1).fill(0);
    zRows.forEach((row, i) => {
      const s = p[i]! * (1 - p[i]!);
      for (let a = 0; a <= dim; a += 1) {
        gradient[a] = gradient[a]! + (p[i]! - rows[i]!.y) * row[a]!;
        for (let b = 0; b <= dim; b += 1) hessian[a]![b] = hessian[a]![b]! + s * row[a]! * row[b]!;
      }
    });
    for (let a = 1; a <= dim; a += 1) {
      hessian[a]![a] = hessian[a]![a]! + ODDS_RIDGE;
      gradient[a] = gradient[a]! + w[a]!;
    }
    const move = solveLinear(hessian, gradient);
    if (move === null) break;
    w = w.map((v, j) => v - move[j]!);
  }
  fit.beta = w;
  return fit;
}

function oddsProbability(fit: OddsFit, row: OddsRow, leaveOut: boolean): number {
  const x = oddsFeatures(row, fit, leaveOut);
  let s = fit.beta[0]!;
  for (let j = 0; j < x.length; j += 1) s += fit.beta[j + 1]! * ((x[j]! - fit.mean[j]!) / fit.scale[j]!);
  return 1 / (1 + Math.exp(-s));
}

/** Resample eligible protocols with replacement; keep the shipped mask and ridge fixed.
 * fitOdds rebuilds category rates, imputation, standardisation and coefficients on each sample. */
function signStability(rows: readonly OddsRow[], shipped: OddsFit): Evidence['odds_bootstrap'] {
  const refits = 100;
  const seed = 9;
  const next = mulberry32(seed);
  const signs = shipped.beta.map(Math.sign);
  const matches = signs.map(() => 0);
  for (let draw = 0; draw < refits; draw += 1) {
    const sample = rows.map(() => rows[Math.floor(next() * rows.length)]!);
    const fit = fitOdds(sample, shipped.mask);
    fit.beta.forEach((beta, j) => {
      if (Math.sign(beta) === signs[j]) matches[j]! += 1;
    });
  }
  const labels: Record<string, string> = {
    intercept: 'Intercept', ln_tvl: 'ln TVL', age_years: 'Age', age_unknown: 'Age missing',
    change_7d: 'Growth', change_missing: 'Growth missing', peer_rate: 'Peer rate',
  };
  const terms = ['intercept', ...shipped.features].map((feature, j) => ({
    feature, label: labels[feature]!, sign: signs[j]!, share: matches[j]! / refits,
  }));
  return { refits, seed, terms };
}

function logisticPredictor(train: readonly OddsRow[], test: readonly OddsRow[], mask: OddsMask): number[] {
  const fit = fitOdds(train, mask);
  return test.map((r) => oddsProbability(fit, r, false));
}

// Listing-date diagnostic, separate from the two random splits used for selection.
function growthWalk(rows: OddsRow[]): Evidence['growth_walk'] {
  const { train, test, cutoff } = walkSplit(rows);
  if (!test.length) return null;
  const ys = test.map(r => r.y);
  const score = (growth: boolean) => round4(brier(logisticPredictor(train, test, { age: true, tvl: true, category: true, growth }), ys));
  return { cutoff, train: train.length, test: test.length, without: score(false), with: score(true) };
}

function fitHierarchy(train: readonly OddsRow[]) {
  const base = oddsBase(train);
  const years = new Map<string, Counts>();
  const pair = new Map<string, Counts>();
  for (const r of train) {
    bump(years, r.year, r.y);
    bump(pair, `${r.year}|${r.category}`, r.y);
  }
  const rates: Record<string, number> = Object.create(null);
  for (const [year, cell] of years) rates[year] = rate(cell, base);
  for (const [key, cell] of pair) rates[key] = rate(cell, rates[key.slice(0, key.indexOf('|'))]!);
  return { base, bands: YEAR_BANDS, rates };
}

function hierarchyRate(fit: ReturnType<typeof fitHierarchy>, row: OddsRow): number {
  return fit.rates[`${row.year}|${row.category}`] ?? fit.rates[row.year] ?? fit.base;
}

function hierarchyPredictor(train: readonly OddsRow[], test: readonly OddsRow[]): number[] {
  const fit = fitHierarchy(train);
  return test.map((row) => hierarchyRate(fit, row));
}

function hashSlug(slug: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < slug.length; i += 1) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function sortedSlug(rows: readonly OddsRow[]): OddsRow[] {
  return rows.slice().sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

function crossPredict(rows: readonly OddsRow[], predict: (train: OddsRow[], test: OddsRow[]) => number[]): number[] {
  const out = new Array<number>(rows.length).fill(0.5);
  for (let fold = 0; fold < ODDS_FOLDS; fold += 1) {
    const train: OddsRow[] = [];
    const testIndex: number[] = [];
    rows.forEach((r, i) => {
      if (hashSlug(r.slug) % ODDS_FOLDS === fold) testIndex.push(i);
      else train.push(r);
    });
    const test = testIndex.map((i) => rows[i]!);
    const ps = predict(train, test);
    testIndex.forEach((i, j) => {
      out[i] = ps[j]!;
    });
  }
  return out;
}

function scoreOddsLine(rows: readonly OddsRow[], predict: (train: OddsRow[], test: OddsRow[]) => number[]): OddsScoreLine {
  const ordered = sortedSlug(rows);
  const train = ordered.filter((_, i) => i % 2 === 0);
  const test = ordered.filter((_, i) => i % 2 === 1);
  const held = predict(train, test);
  const heldYs = test.map((r) => r.y);
  const cross = crossPredict(ordered, predict);
  const crossYs = ordered.map((r) => r.y);
  return {
    brier: round4(brier(held, heldYs)),
    auc: round4(auc(test.map((r, i) => ({ p: held[i]!, y: r.y })))),
    fold_brier: round4(brier(cross, crossYs)),
    fold_auc: round4(auc(ordered.map((r, i) => ({ p: cross[i]!, y: r.y })))),
  };
}

function improves(better: OddsScoreLine, against: OddsScoreLine): boolean {
  return better.brier <= against.brier && better.fold_brier <= against.fold_brier;
}

interface OddsChoice {
  score: OddsScoreLine;
  mask: OddsMask | null;
  terms: OddsTerm[];
}

function chooseOdds(rows: readonly OddsRow[]): OddsChoice {
  const basePredict = (train: OddsRow[], test: OddsRow[]): number[] => {
    const p = oddsBase(train);
    return test.map(() => p);
  };
  const base = scoreOddsLine(rows, basePredict);
  const hierarchy = scoreOddsLine(rows, hierarchyPredictor);
  const masks: { term: string; mask: OddsMask }[] = [
    { term: 'listing age + peer record', mask: { tvl: false, age: true, growth: false, category: true } },
    { term: '+ ln TVL', mask: { tvl: true, age: true, growth: false, category: true } },
    { term: '+ 7-day growth', mask: { tvl: true, age: true, growth: true, category: true } },
  ];
  const lines: OddsTerm[] = [
    { kind: 'base', term: 'base rate', ...base, kept: false },
    { kind: 'hierarchy', term: 'years > category', ...hierarchy, kept: false },
  ];
  let best = hierarchy;
  let bestMask: OddsMask | null = null;
  for (const candidate of masks) {
    const line = scoreOddsLine(rows, (train, test) => logisticPredictor(train, test, candidate.mask));
    const accepted = improves(line, best);
    lines.push({ kind: 'logistic', term: candidate.term, ...line, kept: accepted });
    if (!accepted) break;
    best = line;
    bestMask = candidate.mask;
  }
  if (bestMask === null) lines[1]!.kept = true;
  lines.findLast((line) => line.kept)!.shipped = true;
  return { score: best, mask: bestMask, terms: lines };
}

function emptyOddsModel(): OddsModel {
  return {
    kind: 'logistic',
    beta: [],
    mean: [],
    scale: [],
    features: [],
    category_rate: {},
    category_counts: {},
    base_rate: 0.5,
    median_age_days: 730,
    growth_floor: -30,
    growth_cap: 60,
    age_cap_days: AGE_CAP_DAYS,
    growth_unit: ODDS_GROWTH_UNIT,
    folds: ODDS_FOLDS,
  };
}

export function buildHeldout(protocols: SnapshotProtocol[], asOf: string, deps: FitDeps): Heldout {
  const obs: Obs[] = [];
  for (const protocol of protocols) {
    if (!deps.isComparable(protocol)) continue;
    const tvl = protocol.tvl_usd ?? 0;
    const mcap = protocol.mcap_usd ?? 0;
    obs.push({
      protocol,
      y: Math.log(mcap),
      logTvl: Math.log(tvl),
      growth: growthX(protocol.change_7d),
      age: ageX(deps.ageDays(asOf, protocol.listed_at)),
      family: deps.playbookOf(protocol.category),
      tvl,
      mcap,
      listed: protocol.listed_at,
      slug: protocol.slug,
    });
  }
  obs.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const split = walkSplit(obs);
  const baseLoo = missOf(looErrors(obs, emptySpec())!);
  const baseWalkErr = errorsOn(split.train, split.test, emptySpec())!;
  const baseWalk = missOf(baseWalkErr);

  const spec: Spec = { logTvl: true, family: false, growth: false, age: false };
  const finalLoo = missOf(looErrors(obs, spec)!);
  const finalWalk = missOf(errorsOn(split.train, split.test, spec)!);
  const terms: TermRow[] = [
    {
      term: 'log TVL',
      kept: true,
      loo_median: finalLoo.median,
      loo_mean: finalLoo.mean,
      walk_median: finalWalk.median,
      walk_mean: finalWalk.mean,
      against_loo_median: baseLoo.median,
      against_walk_median: baseWalk.median,
    },
  ];
  const candidate = (term: TermRow['term'], looErrs: number[] | null, walkErrs: number[] | null): void => {
    if (looErrs === null || walkErrs === null) return;
    const loo = missOf(looErrs);
    const walk = missOf(walkErrs);
    terms.push({
      term,
      kept: false, // These are diagnostics; fullFit uses the log-TVL spec.
      loo_median: loo.median,
      loo_mean: loo.mean,
      walk_median: walk.median,
      walk_mean: walk.mean,
      against_loo_median: finalLoo.median,
      against_walk_median: finalWalk.median,
    });
  };
  candidate('family effects', looErrors(obs, { ...spec, family: true }), errorsOn(split.train, split.test, { ...spec, family: true }));
  candidate('Huber loss', looHuber(obs, spec), errorsHuber(split.train, split.test, spec));
  const fullFit = isBaseline(spec) ? null : fitBeta(obs, spec);
  const globalMultiple = ratioIndex(obs).global;
  const line = lineFrom(fullFit, spec, globalMultiple);

  const residuals: number[] = [];
  if (fullFit !== null) {
    for (const o of obs) residuals.push(o.y - predictLn(o, fullFit, spec));
  } else {
    const index = ratioIndex(obs);
    for (const o of obs) residuals.push(Math.log(o.mcap) - Math.log(baselinePred(index, o)));
  }
  residuals.sort((a, b) => a - b);
  const residualP25 = percentile(residuals, MIDDLE_HALF.low);
  const residualP75 = percentile(residuals, MIDDLE_HALF.high);
  const flat = flatLoo(obs);
  const coverage = bandCoverage(obs, spec);

  const evidence: Evidence = {
    comparable_count: obs.length,
    walk_cutoff: split.cutoff,
    walk_train: split.train.length,
    walk_test: split.test.length,
    baseline: {
      median: baseLoo.median,
      mean: baseLoo.mean,
      n: baseLoo.n,
      walk_median: baseWalk.median,
      walk_mean: baseWalk.mean,
    },
    heldout: {
      loo_median: finalLoo.median,
      loo_mean: finalLoo.mean,
      walk_median: finalWalk.median,
      walk_mean: finalWalk.mean,
    },
    terms,
    kept: terms.filter((t) => t.kept).map((t) => t.term),
    dropped: terms.filter((t) => !t.kept).map((t) => t.term),
    spec,
    beta: fullFit?.beta ?? [],
    families: fullFit?.families ?? [],
    reference_family: fullFit?.ref ?? '',
    center_log_tvl: fullFit?.centerLogTvl ?? 0,
    center_age: fullFit?.centerAge ?? 0,
    center_growth: fullFit?.centerGrowth ?? 0,
    line: { intercept: line.intercept, slope: line.slope },
    band: { low: residualP25 / Math.log(10), high: residualP75 / Math.log(10) },
    residual_p25: residualP25,
    residual_p75: residualP75,
    residuals,
    scatter: obs.map((o) => ({ slug: o.slug, tvl: o.tvl, mcap: o.mcap })),
    kind: fullFit === null ? 'category-median' : 'ols',
    flat: { median: flat.median, mean: flat.mean },
    band_coverage: coverage,
    odds_terms: [],
    growth_walk: null,
    odds_bootstrap: null,
    odds_model: emptyOddsModel(),
    odds_base: 0,
  };

  const logMcap = (protocol: SnapshotProtocol): number | null => {
    if (fullFit === null) return null;
    const tvl = protocol.tvl_usd ?? 0;
    if (!(tvl > 0)) return null;
    const o: Obs = {
      protocol,
      y: 0,
      logTvl: Math.log(tvl),
      growth: growthX(protocol.change_7d),
      age: ageX(deps.ageDays(asOf, protocol.listed_at)),
      family: deps.playbookOf(protocol.category),
      tvl,
      mcap: 1,
      listed: protocol.listed_at,
      slug: protocol.slug,
    };
    return predictLn(o, fullFit, spec);
  };

  const oddsRows: OddsRow[] = [];
  const toOddsRow = (protocol: SnapshotProtocol): OddsRow => {
    const tvl = protocol.tvl_usd ?? 0;
    const age = deps.ageDays(asOf, protocol.listed_at);
    return {
      slug: protocol.slug,
      listed: protocol.listed_at,
      category: protocol.category ?? 'Uncategorized',
      age,
      change: protocol.change_7d,
      tvl,
      y: deps.isPreToken(protocol) ? 0 : 1,
      year: yearBand(age),
    };
  };
  for (const protocol of protocols) {
    const tvl = protocol.tvl_usd ?? 0;
    if (!(tvl > 0)) continue;
    if (!deps.isOddsEligible(protocol)) continue;
    oddsRows.push(toOddsRow(protocol));
  }
  const orderedOdds = sortedSlug(oddsRows);
  const trainingSlugs = new Set(orderedOdds.map(row => row.slug));
  const choice = chooseOdds(orderedOdds);
  evidence.odds_terms = choice.terms;
  evidence.growth_walk = growthWalk(orderedOdds);
  const fullBase = oddsBase(orderedOdds);
  const rates: Record<string, number> = Object.create(null);
  for (const [category, cell] of categoryCells(orderedOdds)) {
    rates[category] = (cell.k + ODDS_CATEGORY_PRIOR * fullBase) / (cell.n + ODDS_CATEGORY_PRIOR);
  }
  let oddsFor: (protocol: SnapshotProtocol) => OddsAssignment;
  if (choice.mask !== null) {
    const mask = choice.mask;
    const fit = fitOdds(orderedOdds, mask);
    evidence.odds_bootstrap = signStability(orderedOdds, fit);
    evidence.odds_model = {
      ...emptyOddsModel(),
      kind: 'logistic',
      beta: fit.beta,
      mean: fit.mean,
      scale: fit.scale,
      features: fit.features,
      category_rate: rates,
      category_counts: Object.fromEntries(fit.categories),
      base_rate: fit.base,
      median_age_days: fit.medianAge,
    };
    const level = `logistic: ${fit.features.join(', ')}`;
    oddsFor = (protocol: SnapshotProtocol): OddsAssignment => {
      const row = toOddsRow(protocol);
      const p = round6p(oddsProbability(fit, row, trainingSlugs.has(row.slug)));
      return { p, tier: tierOf(p), level };
    };
  } else {
    const hierarchy = fitHierarchy(orderedOdds);
    evidence.odds_model = {
      ...emptyOddsModel(),
      kind: 'hierarchy',
      category_rate: rates,
      base_rate: fullBase,
      hierarchy,
    };
    oddsFor = (protocol: SnapshotProtocol): OddsAssignment => {
      const p = round6p(hierarchyRate(hierarchy, toOddsRow(protocol)));
      return { p, tier: tierOf(p), level: 'years > category' };
    };
  }

  evidence.odds_base = fullBase;
  const test = Math.floor(orderedOdds.length / 2);
  const score: OddsScore = {
    model: evidence.odds_model.kind, ...choice.score,
    base_brier: choice.terms[0]!.brier, base_fold_brier: choice.terms[0]!.fold_brier,
    train: orderedOdds.length - test, test, base_rate: round4(fullBase),
    strength: choice.mask === null ? STRENGTH : ODDS_CATEGORY_PRIOR,
  };
  return {
    evidence, logMcap, odds: score,
    oddsFor(protocol) {
      if (deps.isOddsEligible(protocol)) return oddsFor(protocol);
      const p = round6p(rates[protocol.category ?? 'Uncategorized'] ?? fullBase);
      return { p, tier: tierOf(p), level: 'outside the odds fit: category rate' };
    },
  };
}
