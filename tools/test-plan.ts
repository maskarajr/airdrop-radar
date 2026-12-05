import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  buildFarmSteps,
  buildRadar,
  farmPlan,
  parseSnapshot,
  recomputedLabel,
  renderFarmStep,
  watchlistLabel,
  whenLabel,
  type RadarModel,
  type SnapshotProtocol,
} from '../lib/model.ts';
import { gain, noise } from '../lib/evidence.ts';

const require = createRequire(import.meta.url);
const R: RadarModel = require('../dashboard/model.js');
const snapshot = parseSnapshot(readFileSync(process.env.SNAPSHOT || `${process.env.TEMP}/tr8kit/token-radar-01-kit/input/snapshot.json`, 'utf8'));
const DAY = 86_400_000;
function protocols(): SnapshotProtocol[] {
  return snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
  }));
}
function modelProtocols() {
  return snapshot.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    family: 'other',
    tvl_usd: p.tvl_usd ?? 0,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    token: !(p.gecko_id === null && p.symbol === null),
    age_days: p.listed_at === null ? null : Math.max(0, Math.floor((Date.parse(`${snapshot.as_of}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`)) / DAY)),
  }));
}

function protocol(category: string, name: string): SnapshotProtocol {
  return {
    slug: 'plan-' + category.toLowerCase(),
    name,
    category,
    chains: ['Solana'],
    tvl_usd: 80_000_000,
    change_7d: 1.2,
    mcap_usd: null,
    listed_at: '2023-06-01',
    gecko_id: null,
    symbol: null,
  };
}

test('lending borrow at $10k is 15% of capital and matches the rendered step', () => {
  const row = protocol('Lending', 'Test Lend');
  const age = 400;
  const plan = farmPlan(row, age);
  assert.equal(plan.deposit_usd, 250);
  const steps = buildFarmSteps(row, age, 10_000);
  const follow = steps.find((s) => s.role === 'follow');
  assert.ok(follow);
  assert.equal(Math.max(10, Math.round(10_000 * 0.15)), 1500);
  assert.match(follow.act, /\$1,500/);
  const atModel = buildFarmSteps(row, age, plan.deposit_usd);
  const modelFollow = atModel.find((s) => s.role === 'follow');
  assert.ok(modelFollow);
  assert.equal(follow.cost, modelFollow.cost);
  for (const step of steps) {
    const line = renderFarmStep(step);
    assert.ok(line.includes(step.act));
    assert.ok(line.includes(`Cost: ${step.cost}`));
    assert.ok(line.includes(`Time: ${step.time}`));
  }
});

test('hold role and 30% exit sit on close or hold, never the log', () => {
  const age = 400;
  const lending = buildFarmSteps(protocol('Lending', 'Test Lend'), age, 10_000);
  const hold = lending.find((s) => s.role === 'hold');
  const close = lending.find((s) => s.role === 'close');
  const log = lending.find((s) => s.role === 'log');
  assert.ok(hold && close && log);
  assert.equal(hold.role, 'hold');
  assert.equal(whenLabel(hold.role, 30), 'Days 0–30');
  assert.match(close.act, /drops 30%/);
  assert.equal(hold.act.includes('drops 30%'), false);
  assert.equal(log.act.includes('drops 30%'), false);
  const dex = buildFarmSteps(protocol('Dexs', 'Test Dex'), age, 10_000);
  assert.equal(dex.some((s) => s.role === 'close'), false);
  assert.match(dex.find((s) => s.role === 'hold')!.act, /drops 30%/);
  assert.equal(dex.find((s) => s.role === 'log')!.act.includes('drops 30%'), false);
});

test('integrity labels follow the counts', () => {
  assert.equal(watchlistLabel(40, 40), 'Watchlist 40/40');
  assert.equal(watchlistLabel(12, 40), 'Watchlist 12/40');
  assert.equal(recomputedLabel(203, 203), '203/203 recomputed');
  assert.equal(recomputedLabel(7, 11), '7/11 recomputed');
});

test('IRLS on the first 40 odds rows satisfies the ridge KKT condition', () => {
  const rows = R.oddsRows(modelProtocols()).slice(0, 40);
  const terms = { age: true, tvl: false, growth: false, category: true };
  const model = R.fitOdds(rows, terms);
  const cats = Object.keys(model.cats);
  const grad = [0, 0, 0];
  const cg: Record<string, number> = {};
  for (const cat of cats) cg[cat] = 0;
  for (const row of rows) {
    const p = R.pOf(model, row);
    const x = [1, row.age_x, row.miss];
    for (let i = 0; i < 3; i += 1) grad[i] += x[i]! * (p - row.y);
    cg[row.category] = (cg[row.category] ?? 0) + (p - row.y);
  }
  const ridge = [1e-3, 1e-3, 1e-3];
  let worst = 0;
  for (let i = 0; i < 3; i += 1) {
    const b = i === 0 ? model.intercept : i === 1 ? model.age : model.missing;
    worst = Math.max(worst, Math.abs(grad[i]! + ridge[i]! * b));
  }
  for (const cat of cats) worst = Math.max(worst, Math.abs(cg[cat]! + 4 * model.cats[cat]));
  assert.ok(worst < 1e-9, `KKT residual ${worst}`);
});

test('the keep rule drops a noise column', () => {
  const rows = Array.from({ length: 90 }, (_, i) => ({
    slug: `n${String(i).padStart(3, '0')}`,
    category: i % 3 === 0 ? 'A' : i % 3 === 1 ? 'B' : 'C',
    age_days: i * 13,
    miss: 0,
    age_x: Math.log(1 + (i * 13) / 365),
    tvl_x: Math.log(5_000_000 + i * 500_000),
    growth_x: 0,
    y: (i * 37) % 7 < 3 ? 1 : 0,
    p: { slug: `n${i}`, name: `n${i}`, category: null, chains: [], tvl_usd: 5_000_000 + i * 500_000, change_7d: 0, mcap_usd: null, listed_at: `2021-0${(i % 9) + 1}-01`, gecko_id: null, symbol: null },
  }));
  const cur = { age: false, tvl: false, growth: false, category: false };
  const cols = noise(R, rows);
  const gains = cols.map((c) => gain(R, rows, cur, 'tvl', c, null).fold).sort((a, b) => a - b);
  const threshold = R.quantile(gains, 0.95);
  const one = gain(R, rows, cur, 'tvl', cols[0]!, null).fold;
  assert.ok(one <= threshold, `noise gain ${one} > threshold ${threshold}`);
});

test('model.js in Node reproduces every ranked row and the seal', () => {
  const { board, radar } = buildRadar(snapshot, R);
  const fit = R.fitValue(modelProtocols());
  const model = R.finalOdds(modelProtocols(), radar.odds.kept);
  let same = 0;
  const canon = [];
  for (const row of board) {
    const p = modelProtocols().find((x) => x.slug === row.slug)!;
    const got = R.impliedOf(fit, model, p, radar.median_change_7d);
    if (got.implied === row.implied_value_usd) same += 1;
    canon.push({ slug: row.slug, rank: row.rank, implied_value_usd: got.implied });
  }
  assert.equal(same, board.length);
  assert.equal(R.sealOf(canon), radar.seal);
});
