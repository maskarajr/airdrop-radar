import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFarmSteps,
  farmPlan,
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
