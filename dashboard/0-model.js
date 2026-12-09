// One model for the offline builder and the static file:// dashboard.
const RadarModel = (() => {
  const daysPerYear = 365;
  const settings = { growth_floor: -30, growth_cap: 60, growth_unit: 30, age_cap_days: 10 * daysPerYear, category_prior: 5, folds: 5 };

  function solveLinear(matrix, vector) {
    const n = vector.length;
    const rows = matrix.map((row, i) => [...row, vector[i]]);
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let i = col + 1; i < n; i++) {
        if (Math.abs(rows[i][col]) > Math.abs(rows[pivot][col])) pivot = i;
      }
      if (Math.abs(rows[pivot][col]) < 1e-10) return null;
      [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
      const divisor = rows[col][col];
      for (let j = col; j <= n; j++) rows[col][j] /= divisor;
      for (let i = 0; i < n; i++) {
        if (i === col) continue;
        const factor = rows[i][col];
        if (factor !== 0) for (let j = col; j <= n; j++) rows[i][j] -= factor * rows[col][j];
      }
    }
    return rows.map(row => row[n]);
  }

  function oddsBase(rows) {
    return rows.length ? rows.reduce((sum, r) => sum + r.y, 0) / rows.length : 0.5;
  }

  function categoryCounts(rows) {
    const counts = Object.create(null);
    for (const row of rows) {
      const cell = counts[row.category] ??= { k: 0, n: 0 };
      cell.k += row.y;
      cell.n++;
    }
    return counts;
  }

  function oddsFeatures(row, fit, leaveOut) {
    const cell = fit.category_counts[row.category];
    const tokens = (cell?.k ?? 0) - (leaveOut ? row.y : 0);
    const peers = (cell?.n ?? 0) - (leaveOut ? 1 : 0);
    const missing = !Number.isFinite(row.change);
    const values = {
      ln_tvl: Math.log(row.tvl),
      age_years: Math.min(row.age ?? fit.median_age_days, fit.age_cap_days) / daysPerYear,
      age_unknown: Number(row.age === null),
      change_7d: missing ? 0 : Math.max(fit.growth_floor, Math.min(fit.growth_cap, row.change)) / fit.growth_unit,
      change_missing: Number(missing),
      peer_rate: (tokens + fit.category_prior * fit.base_rate) / (peers + fit.category_prior),
    };
    return fit.features.map(name => values[name]);
  }

  function fitOdds(rows, mask) {
    const ages = rows.map(r => r.age).filter(age => age !== null).sort((a, b) => a - b);
    const features = [];
    if (mask.tvl) features.push('ln_tvl');
    if (mask.age) features.push('age_years', 'age_unknown');
    if (mask.growth) features.push('change_7d', 'change_missing');
    if (mask.category) features.push('peer_rate');
    const fit = {
      ...settings, mask, features, base_rate: oddsBase(rows), category_counts: categoryCounts(rows),
      median_age_days: Math.min(settings.age_cap_days, ages[Math.floor((ages.length - 1) / 2)] ?? 730),
      mean: [], scale: [], beta: Array(features.length + 1).fill(0),
    };
    const raw = rows.map(r => oddsFeatures(r, fit, true));
    for (let j = 0; j < features.length; j++) {
      const mean = raw.reduce((s, x) => s + x[j], 0) / (rows.length || 1);
      fit.mean.push(mean);
      fit.scale.push(Math.sqrt(raw.reduce((s, x) => s + (x[j] - mean) ** 2, 0) / (rows.length || 1)) || 1);
    }
    const design = raw.map(x => [1, ...x.map((v, j) => (v - fit.mean[j]) / fit.scale[j])]);
    // Newton steps with a unit ridge penalty on each slope; intercept is unpenalized.
    for (let step = 0; step < 30; step++) {
      const gradient = fit.beta.map(() => 0);
      const hessian = fit.beta.map(() => gradient.slice());
      design.forEach((x, i) => {
        const p = 1 / (1 + Math.exp(-x.reduce((s, v, j) => s + v * fit.beta[j], 0)));
        for (let a = 0; a < x.length; a++) {
          gradient[a] += (p - rows[i].y) * x[a];
          for (let b = 0; b < x.length; b++) hessian[a][b] += p * (1 - p) * x[a] * x[b];
        }
      });
      for (let j = 1; j < gradient.length; j++) {
        hessian[j][j] += 1;
        gradient[j] += fit.beta[j];
      }
      const move = solveLinear(hessian, gradient);
      if (!move) break;
      fit.beta = fit.beta.map((v, j) => v - move[j]);
    }
    return fit;
  }

  function oddsProbability(fit, row, leaveOut) {
    const x = oddsFeatures(row, fit, leaveOut);
    const logit = x.reduce((s, v, j) => s + fit.beta[j + 1] * ((v - fit.mean[j]) / fit.scale[j]), fit.beta[0]);
    return 1 / (1 + Math.exp(-logit));
  }

  function logisticPredictor(train, test, mask) {
    const fit = fitOdds(train, mask);
    return test.map(row => oddsProbability(fit, row, false));
  }

  function improves(line, previous) {
    return line.brier <= previous.brier && line.fold_brier <= previous.fold_brier;
  }

  function keepsValue(loo, walk, previousLoo, previousWalk) {
    return loo != null && walk != null && loo < previousLoo && walk < previousWalk;
  }

  // Score each candidate on the same splits. Stop the nested ladder at the first rejection.
  function chooseOdds(rows, score, hierarchyPredictor) {
    const base = score(rows, (train, test) => {
      const rate = oddsBase(train);
      return test.map(() => rate);
    });
    let best = score(rows, hierarchyPredictor), bestMask = null;
    const terms = [
      { kind: 'base', term: 'base rate', ...base, kept: false },
      { kind: 'hierarchy', term: 'years > category', ...best, kept: improves(best, base) },
    ];
    for (const [term, tvl, growth] of [['listing age + peer record', false, false], ['+ ln TVL', true, false], ['+ 7-day growth', true, true]]) {
      const mask = { tvl, growth, age: true, category: true };
      const line = score(rows, (train, test) => logisticPredictor(train, test, mask));
      const kept = improves(line, best);
      terms.push({ kind: 'logistic', term, ...line, kept });
      if (!kept) break;
      best = line;
      bestMask = mask;
    }
    // Without an accepted logistic rung, the hierarchy is the serving fallback.
    const shipped = terms.findLast(term => term.kept) ?? terms[1];
    shipped.shipped = true;
    return { score: best, mask: bestMask, terms };
  }

  return { daysPerYear, settings, solveLinear, oddsBase, categoryCounts, fitOdds, oddsProbability, logisticPredictor, chooseOdds, improves, keepsValue };
})();

if (typeof module !== 'undefined') module.exports = RadarModel;
