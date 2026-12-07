// Dev-only odds oracle. Reproduces the r6 ladder on the eligible half, then
// scores the r7 candidates on both held-out tests: even/odd slugs and a
// deterministic five-fold split keyed by a hash of the slug.
//
// Usage: node tools/odds-check.mjs /path/to/snapshot.json
// Never imported by main.ts.

import { readFileSync } from 'node:fs';

const path = process.argv[2];
if (path === undefined) {
  process.stderr.write('usage: node tools/odds-check.mjs <snapshot.json>\n');
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(path, 'utf8'));
const DAY = 86_400_000;
const asOf = Date.parse(`${snapshot.as_of}T00:00:00Z`);

const EXCLUDED = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Stablecoin Wrapper',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

function wrappedName(name) {
  if (VERSIONED.test(name)) return true;
  if (/wrapped/i.test(name)) return true;
  if (/\bstaked\b/i.test(name)) return true;
  if (/\bbridged\b/i.test(name)) return true;
  return false;
}

function eligible(p) {
  return !(p.category !== null && EXCLUDED.has(p.category)) && !wrappedName(p.name);
}

function ageDays(listed) {
  if (listed === null) return null;
  return Math.max(0, Math.floor((asOf - Date.parse(`${listed}T00:00:00Z`)) / DAY));
}

function yearBand(age) {
  if (age === null) return 'unknown';
  if (age < 365) return 'under-1y';
  if (age < 730) return '1y';
  if (age < 1095) return '2y';
  return '3y-plus';
}

function growthBand(change) {
  if (change === null || !Number.isFinite(change)) return 'missing';
  if (change <= -10) return 'down';
  if (change < 10) return 'flat';
  return 'up';
}

function tvlBand(tvl) {
  if (tvl < 1e8) return '50-100m';
  if (tvl < 2.5e8) return '100-250m';
  if (tvl < 1e9) return '250m-1b';
  return 'over-1b';
}

function fineTvl(tvl) {
  if (tvl < 1e7) return '5-10m';
  if (tvl < 2.5e7) return '10-25m';
  if (tvl < 5e7) return '25-50m';
  if (tvl < 1e8) return '50-100m';
  if (tvl < 2.5e8) return '100-250m';
  if (tvl < 1e9) return '250m-1b';
  return 'over-1b';
}

const rows = snapshot.protocols
  .filter((p) => p.tvl_usd > 0)
  .map((p) => ({
    slug: p.slug,
    y: p.gecko_id === null && p.symbol === null ? 0 : 1,
    age: ageDays(p.listed_at),
    change: p.change_7d,
    tvl: p.tvl_usd,
    cat: p.category ?? 'Uncategorized',
    el: eligible(p),
  }))
  .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

function brier(ps, ys) {
  let s = 0;
  for (let i = 0; i < ps.length; i += 1) s += (ps[i] - ys[i]) ** 2;
  return s / ps.length;
}

function auc(ps, ys) {
  let wins = 0;
  let pairs = 0;
  for (let i = 0; i < ps.length; i += 1) {
    if (ys[i] !== 1) continue;
    for (let j = 0; j < ps.length; j += 1) {
      if (ys[j] !== 0) continue;
      pairs += 1;
      if (ps[i] > ps[j]) wins += 1;
      else if (ps[i] === ps[j]) wins += 0.5;
    }
  }
  return pairs === 0 ? 0.5 : wins / pairs;
}

function solve(matrix, vector) {
  const n = vector.length;
  const m = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    const div = m[col][col];
    if (!Number.isFinite(div) || Math.abs(div) < 1e-12) return null;
    for (let c = col; c <= n; c += 1) m[col][c] /= div;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = m[r][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c += 1) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n]);
}

// Shrunk hierarchy: each cell moves toward its parent with strength 8.
function hierarchy(train, test, features) {
  const base = train.reduce((s, r) => s + r.y, 0) / train.length;
  const maps = features.map(() => new Map());
  for (const r of train) {
    features.forEach((keyOf, i) => {
      const key = keyOf(r);
      const cell = maps[i].get(key) ?? { k: 0, n: 0 };
      cell.k += r.y;
      cell.n += 1;
      maps[i].set(key, cell);
    });
  }
  return test.map((r) => {
    let p = base;
    features.forEach((keyOf, i) => {
      const cell = maps[i].get(keyOf(r));
      const k = cell === undefined ? 0 : cell.k;
      const n = cell === undefined ? 0 : cell.n;
      p = (k + 8 * p) / (n + 8);
    });
    return p;
  });
}

const fy = (r) => yearBand(r.age);
const fg = (r) => growthBand(r.change);
const ft = (r) => tvlBand(r.tvl);
const ff = (r) => fineTvl(r.tvl);
const fc = (r) => r.cat;

// Cumulative keys: each step sees the values of every earlier feature too.
function chainOf(features) {
  return features.map((_, i) => {
    const set = features.slice(0, i + 1);
    return (r) => set.map((f) => f(r)).join('|');
  });
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

function featureVector(r, ctx, leaveOut, terms) {
  const c = ctx.categories.get(r.cat) ?? { k: 0, n: 0 };
  const enc = (c.k - (leaveOut ? r.y : 0) + 5 * ctx.base) / (c.n - (leaveOut ? 1 : 0) + 5);
  const age = r.age === null ? ctx.medianAge : Math.min(r.age, 3650);
  const change = r.change === null || !Number.isFinite(r.change) ? 0 : Math.max(-30, Math.min(60, r.change));
  const all = [
    Math.log(r.tvl),
    age / 365,
    r.age === null ? 1 : 0,
    change / 30,
    r.change === null || !Number.isFinite(r.change) ? 1 : 0,
    enc,
  ];
  const keep = [
    terms.tvl,
    terms.age,
    terms.age,
    terms.growth,
    terms.growth,
    terms.category,
  ];
  return all.filter((_, i) => keep[i]);
}

function fitLogistic(train, terms) {
  const base = train.reduce((s, r) => s + r.y, 0) / train.length;
  const known = train.map((r) => r.age).filter((a) => a !== null);
  const ctx = { base, medianAge: Math.min(3650, median(known)), categories: new Map() };
  for (const r of train) {
    const c = ctx.categories.get(r.cat) ?? { k: 0, n: 0 };
    c.k += r.y;
    c.n += 1;
    ctx.categories.set(r.cat, c);
  }
  const x = train.map((r) => featureVector(r, ctx, true, terms));
  const dim = x[0].length;
  const mu = [];
  const sd = [];
  for (let j = 0; j < dim; j += 1) {
    mu.push(x.reduce((s, row) => s + row[j], 0) / x.length);
    const varSum = x.reduce((s, row) => s + (row[j] - mu[j]) ** 2, 0) / x.length;
    sd.push(Math.sqrt(varSum) || 1);
  }
  const z = (row) => [1, ...row.map((v, j) => (v - mu[j]) / sd[j])];
  const zRows = x.map(z);
  let w = new Array(dim + 1).fill(0);
  for (let it = 0; it < 30; it += 1) {
    const p = zRows.map((row) => 1 / (1 + Math.exp(-row.reduce((s, v, j) => s + v * w[j], 0))));
    const hessian = Array.from({ length: dim + 1 }, () => new Array(dim + 1).fill(0));
    const grad = new Array(dim + 1).fill(0);
    zRows.forEach((row, i) => {
      const s = p[i] * (1 - p[i]);
      for (let a = 0; a <= dim; a += 1) {
        grad[a] += (p[i] - train[i].y) * row[a];
        for (let b = 0; b <= dim; b += 1) hessian[a][b] += s * row[a] * row[b];
      }
    });
    for (let a = 1; a <= dim; a += 1) {
      hessian[a][a] += 1;
      grad[a] += w[a];
    }
    const step = solve(hessian, grad);
    if (step === null) break;
    w = w.map((v, j) => v - step[j]);
  }
  return {
    terms,
    ctx,
    mu,
    sd,
    w,
    predict(r) {
      const row = z(featureVector(r, ctx, false, terms));
      return 1 / (1 + Math.exp(-row.reduce((s, v, j) => s + v * w[j], 0)));
    },
  };
}

function logistic(train, test, terms) {
  const fit = fitLogistic(train, terms);
  return test.map((r) => fit.predict(r));
}

function evenOdd(set) {
  return { train: set.filter((_, i) => i % 2 === 0), test: set.filter((_, i) => i % 2 === 1) };
}

function hash32(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function oof(set, predictFn) {
  const folds = 5;
  const ps = new Array(set.length).fill(0.5);
  for (let fold = 0; fold < folds; fold += 1) {
    const train = set.filter((r) => hash32(r.slug) % folds !== fold);
    const test = set.filter((r) => hash32(r.slug) % folds === fold);
    const out = predictFn(train, test);
    let at = 0;
    for (let i = 0; i < set.length; i += 1) {
      if (hash32(set[i].slug) % folds === fold) ps[i] = out[at++];
    }
  }
  return ps;
}

function score(name, set, predictFn, oofFn) {
  const split = evenOdd(set);
  const ys = split.test.map((r) => r.y);
  const held = predictFn(split.train, split.test);
  const cross = oofFn ? oofFn(set) : [];
  const crossYs = set.map((r) => r.y);
  return {
    name,
    evenBrier: brier(held, ys),
    evenAuc: auc(held, ys),
    foldBrier: cross.length ? brier(cross, crossYs) : 0,
    foldAuc: cross.length ? auc(cross, crossYs) : 0,
  };
}

function show(set, title) {
  const baseTrain = evenOdd(set).train;
  const base = baseTrain.reduce((s, r) => s + r.y, 0) / baseTrain.length;
  const models = [];
  models.push(score('base rate', set, (train, test) => test.map(() => base), (all) => oof(all, (train, test) => test.map(() => train.reduce((s, r) => s + r.y, 0) / train.length))));
  const ladder = [
    ['years', [fy]],
    ['years>growth', [fy, fg]],
    ['years>growth>tvlBand(r6)', [fy, fg, ft]],
    ['SHIPPED years>growth>tvl>category', [fy, fg, ft, fc]],
    ['years>category', [fy, fc]],
    ['years>fineTvl', [fy, ff]],
    ['years>fineTvl>category', [fy, ff, fc]],
  ];
  for (const [name, features] of ladder) {
    const keys = chainOf(features);
    models.push(score(name, set, (train, test) => hierarchy(train, test, keys), (all) => oof(all, (train, test) => hierarchy(train, test, keys))));
  }
  const variants = [
    ['logistic all four', { tvl: true, age: true, growth: true, category: true }],
    ['logistic tvl+age+cat', { tvl: true, age: true, growth: false, category: true }],
    ['logistic tvl+age+7d', { tvl: true, age: true, growth: true, category: false }],
    ['logistic tvl+cat', { tvl: true, age: false, growth: false, category: true }],
    ['logistic age+growth+cat', { tvl: false, age: true, growth: true, category: true }],
    ['logistic tvl only', { tvl: true, age: false, growth: false, category: false }],
    ['logistic age only', { tvl: false, age: true, growth: false, category: false }],
    ['logistic growth only', { tvl: false, age: false, growth: true, category: false }],
    ['logistic category only', { tvl: false, age: false, growth: false, category: true }],
    ['logistic age+cat', { tvl: false, age: true, growth: false, category: true }],
    ['logistic tvl+age', { tvl: true, age: true, growth: false, category: false }],
  ];
  for (const [name, terms] of variants) {
    models.push(score(name, set, (train, test) => logistic(train, test, terms), (all) => oof(all, (train, test) => logistic(train, test, terms))));
  }
  process.stdout.write(`\n== ${title}: ${set.length} rows, token share ${(set.reduce((s, r) => s + r.y, 0) / set.length).toFixed(3)}\n`);
  process.stdout.write('model                                even Brier  AUC   5-fold Brier  AUC\n');
  for (const m of models) {
    process.stdout.write(
      `${m.name.padEnd(35)} ${m.evenBrier.toFixed(3)}      ${m.evenAuc.toFixed(3)}  ${m.foldBrier.toFixed(3)}        ${m.foldAuc.toFixed(3)}\n`,
    );
  }
}

const eligibleRows = rows.filter((r) => r.el);
const watchlist = new Set(snapshot.watchlist);
const bySlug = new Map(rows.map((r) => [r.slug, r]));
const missing = [...watchlist].filter((slug) => !bySlug.has(slug));
const ineligible = [...watchlist].filter((slug) => bySlug.has(slug) && !bySlug.get(slug).el);
process.stdout.write(`watchlist ${watchlist.size}: missing ${missing.length}, ineligible ${ineligible.length}${ineligible.length ? ` (${ineligible.join(', ')})` : ''}\n`);
process.stdout.write(`TVL < $100M share of all rows: ${(rows.filter((r) => r.tvl < 1e8).length / rows.length).toFixed(3)}\n`);

show(rows, 'ALL protocols (r6 oracle)');
show(eligibleRows, 'ELIGIBLE only');

process.stdout.write('\nToken share by age band (eligible only):\n');
for (const band of ['under-1y', '1y', '2y', '3y-plus', 'unknown']) {
  const part = eligibleRows.filter((r) => yearBand(r.age) === band);
  const share = part.reduce((s, r) => s + r.y, 0) / (part.length || 1);
  process.stdout.write(`${band.padEnd(9)} ${String(part.length).padStart(4)} rows, token share ${share.toFixed(3)}\n`);
}
