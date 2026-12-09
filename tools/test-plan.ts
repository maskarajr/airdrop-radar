import assert from 'node:assert/strict';
import test from 'node:test';
import RadarModel from '../dashboard/0-model.js';
import { buildHeldout, chooseOdds, tvlBand, yearBand } from '../lib/heldout.ts';
import {
  ageDays,
  buildFarmSteps,
  farmPlan,
  isComparable,
  isOddsEligible,
  isPreToken,
  playbookOf,
  positionNet,
  recomputedLabel,
  renderFarmStep,
  watchlistLabel,
  whenLabel,
  type SnapshotProtocol,
} from '../lib/model.ts';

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

test('dated steps follow the position and the TVL exit has its own read-only step', () => {
  const age = 400;
  const lending = buildFarmSteps(protocol('Lending', 'Test Lend'), age, 10_000);
  const hold = lending.find((s) => s.role === 'hold');
  const exit = lending.find((s) => s.role === 'exit');
  const close = lending.find((s) => s.role === 'close');
  assert.equal(lending.length, 8);
  assert.equal(lending[0]!.role, 'safety');
  assert.match(lending[0]!.act, /use a fresh wallet/i);
  assert.equal(lending[0]!.cost, '$0');
  assert.equal(lending.at(-1)!.role, 'log');
  assert.match(lending.at(-1)!.act, /never pay to claim/i);
  assert.equal(lending.at(-1)!.cost, '$0');
  assert.ok(hold && exit && close);
  assert.equal(whenLabel(hold.role, 30, hold.day), 'Days 0–30');
  assert.match(exit.act, /drops 30%/);
  assert.equal(close.act.includes('drops 30%'), false);
  assert.equal(exit.cost, '$0');
  for (const step of lending) {
    assert.match(step.day, /^Days? /);
    const line = renderFarmStep(step);
    assert.ok(line.startsWith(step.day + ':'));
    assert.ok(line.includes(`Cost: ${step.cost}`));
    assert.ok(line.includes(`Time: ${step.time}`));
  }

  const dex = buildFarmSteps(protocol('Dexs', 'Test Dex'), age, 10_000);
  assert.equal(dex.length, 7);
  assert.ok(dex.find((s) => s.role === 'close'));
  assert.match(dex.find((s) => s.role === 'exit')!.act, /drops 30%/);
  assert.equal(dex.find((s) => s.role === 'weekly')!.cost, '$0');
});

test('integrity labels follow the counts', () => {
  assert.equal(watchlistLabel(40, 40), 'Watchlist 40/40');
  assert.equal(watchlistLabel(12, 40), 'Watchlist 12/40');
  assert.equal(recomputedLabel(203, 203), '203/203 recomputed');
  assert.equal(recomputedLabel(7, 11), '7/11 recomputed');
});

test('Indexes use basket issuance and redemption; Dexs use pool liquidity', () => {
  const index = protocol('Indexes', 'Test Index');
  const steps = buildFarmSteps(index, 400, 1_000);
  assert.equal(farmPlan(index, 400).playbook, 'yield');
  assert.match(steps.find(s => s.role === 'open')!.act, /Issue up to \$1,000 in units/);
  const mid = steps.find(s => s.role === 'mid');
  assert.ok(mid);
  assert.deepEqual([mid.day, mid.cost, mid.time], ['Day 15', '$0', '4 minutes']);
  assert.match(mid.act, /component amounts per unit/);
  assert.match(steps.find(s => s.role === 'close')!.act, /component assets/);
  assert.equal(farmPlan(protocol('Dexs', 'Test Exchange'), 400).playbook, 'dex');
});

test('improves accepts Brier ties but rejects an increase on either split', () => {
  const previous = { brier: 0.20, fold_brier: 0.22 };
  assert.ok(RadarModel.improves(previous, previous));
  assert.ok(RadarModel.improves({ brier: 0.19, fold_brier: 0.22 }, previous));
  assert.ok(RadarModel.improves({ brier: 0.20, fold_brier: 0.21 }, previous));
  assert.equal(RadarModel.improves({ brier: 0.19, fold_brier: 0.23 }, previous), false);
  assert.equal(RadarModel.improves({ brier: 0.21, fold_brier: 0.20 }, previous), false);
});

function ageCohorts(groups: readonly [number, number][]) {
  // Each pair puts the same observation on both sides of the even/odd split.
  return Array.from({ length: 80 }, (_, i) => {
    const [age, y] = groups[Math.floor(i / 2) % groups.length]!;
    return { slug: 'test-' + String(i).padStart(2, '0'), year: yearBand(age), age, y,
      category: 'Lending', change: 0, tvl: 1_000_000, listed: null };
  });
}

test('chooseOdds ships logistic age when age separates records within a single year band', () => {
  const choice = chooseOdds(ageCohorts([[30, 0], [310, 1]]));
  assert.deepEqual(choice.mask, { age: true, category: true, tvl: true, growth: true });
  const [, hierarchy, age, , growth] = choice.terms;
  assert.ok(age && hierarchy && growth);
  assert.ok(age.brier < hierarchy.brier && age.fold_brier < hierarchy.fold_brier);
  assert.deepEqual(choice.terms.map(term => term.kept), [false, true, true, true, true]);
  assert.deepEqual(choice.terms.filter(term => term.shipped), [growth]);
  assert.equal(choice.score.brier, growth.brier);
});

test('chooseOdds stops at the first rejection and serves the age-band hierarchy', () => {
  const choice = chooseOdds(ageCohorts([[150, 0], [380, 1], [760, 1], [1200, 0]]));
  assert.equal(choice.mask, null);
  assert.equal(choice.terms.length, 3);
  const [, hierarchy, rejected] = choice.terms;
  assert.ok(hierarchy?.kept && hierarchy.shipped && rejected);
  assert.equal(rejected.kept, false);
  assert.ok(rejected.brier > hierarchy.brier && rejected.fold_brier > hierarchy.fold_brier);
  assert.equal(choice.score.fold_brier, hierarchy.fold_brier);
});

test('served logistic odds leave out only the fitted slug, including its own token label', () => {
  const asOf = '2025-01-01';
  const protocols = ageCohorts([[30, 0], [310, 1]]).map(r => ({
    ...protocol('Lending', 'Test Lend'), slug: r.slug, listed_at: r.y ? '2024-02-26' : '2024-12-02',
    symbol: r.y ? 'LEND' : null, mcap_usd: r.y ? 10_000_000 : null,
  }));
  const held = buildHeldout(protocols, asOf, { playbookOf, ageDays, isComparable, isPreToken, isOddsEligible });
  const fit = held.evidence.odds_model;
  assert.equal(fit.kind, 'logistic');
  assert.ok(fit.features.includes('peer_rate'));
  for (const y of [0, 1]) {
    const member = protocols.find(p => Number(!isPreToken(p)) === y)!;
    const row = { y, category: 'Lending', age: ageDays(asOf, member.listed_at), change: member.change_7d, tvl: member.tvl_usd };
    // Independent count: remove the actual record before scoring, without using the leaveOut switch.
    const peers = protocols.filter(p => p.slug !== member.slug);
    const others = { ...fit, category_counts: { Lending: { k: peers.filter(p => !isPreToken(p)).length, n: peers.length } } };
    const score = (model: typeof fit) => Number(RadarModel.oddsProbability(model, row, false).toFixed(6));
    assert.notEqual(score(others), score(fit));
    assert.equal(held.oddsFor(member).p, score(others));
    assert.equal(held.oddsFor({ ...member, slug: 'unseen' }).p, score(fit));
  }
});

test('isOddsEligible admits positive-TVL peers of either label and applies the name and category exclusions', () => {
  const row = protocol('Lending', 'Test Lend');
  assert.ok(isOddsEligible(row));
  assert.ok(isOddsEligible({ ...row, category: null, symbol: 'LEND' }));
  for (const tvl_usd of [0, -1]) assert.equal(isOddsEligible({ ...row, tvl_usd }), false);
  for (const category of ['CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Stablecoin Wrapper']) {
    assert.equal(isOddsEligible({ ...row, category }), false, category);
  }
  for (const name of ['Wrapped ETH', 'Staked ETH', 'Bridged BTC', 'Test Lend v2', 'Test Lend 1.0']) {
    assert.equal(isOddsEligible({ ...row, name }), false, name);
  }
});

test('the hold budget charges fees once and a 4% annual T-bill for the selected days and deposit', () => {
  const row = protocol('Lending', 'Test Lend');
  const plan = farmPlan(row, 400);
  assert.equal(plan.hold_days, 30);
  assert.equal(plan.fee_usd, 0.13); // $250 model deposit, 5 basis points
  assert.equal(plan.capital_charge_usd, 0.82);
  assert.equal(plan.gas_total_usd, 0.08); // supply, borrow, repay, withdraw
  for (const [deposit, held, fee, charge] of [
    [1_000, '$1,000 held; $0.50 fees + $3.29 T-bill', 0.50, 3.29],
    [10_000, '$10,000 held; $5.00 fees + $32.88 T-bill', 5, 32.88],
  ] as const) {
    const steps = buildFarmSteps(row, 400, deposit);
    assert.deepEqual(steps.filter(s => s.role === 'hold').map(s => [s.cost, s.time]), [[held, '30 days']]);
    const budget = positionNet(0, row.tvl_usd, deposit, 0.07, plan.gas_total_usd, plan.fee_rate, plan.hold_days, plan.work_minutes);
    assert.equal(budget.fee_usd, fee);
    assert.equal(budget.capital_charge_usd, charge);
    assert.equal(budget.net_usd, -Number((fee + charge + 0.08).toFixed(2)));
  }
  const undated = buildFarmSteps(row, null, 1_000).find(s => s.role === 'hold');
  assert.ok(undated);
  assert.equal(undated.time, '21 days');
  assert.equal(undated.cost, '$1,000 held; $0.50 fees + $2.30 T-bill');
});

test('TVL bands distinguish sub-$50M protocols and change at the stated boundaries', () => {
  assert.equal(tvlBand(5_000_000), 'under-50m');
  assert.equal(tvlBand(49_999_999), 'under-50m');
  assert.equal(tvlBand(50_000_000), '50-100m');
  assert.equal(tvlBand(99_999_999), '50-100m');
  assert.equal(tvlBand(100_000_000), '100-250m');
});
