import test from 'node:test';
import assert from 'node:assert/strict';
import { UNLIMITED_COST_MICROS, ceilingReport, dueNotices, isUnlimited, pauseFor, roundPrice, usdCeiling } from '../scripts/factory-ceiling.mjs';
import { dollars, spending, usdMicros } from '../scripts/factory-usd.mjs';
import { UNBOUNDED } from '../scripts/factory-retries.mjs';

const usd = amount => Math.round(amount * 1e6);
const capped = ceiling => ({ costMicros: usd(ceiling) });
const unlimited = { costMicros: UNLIMITED_COST_MICROS };
// A budget-only run with the given charges ([role, USD or null]) and spend.
function run(phase, charges = [], extra = {}) {
  const list = charges.map(([role, cost]) => ({ role, costMicros: cost === null ? null : usd(cost) }));
  const known = list.every(c => c.costMicros !== null);
  return {
    phase, automation: { budgetOnly: true, checks: [] }, approvedDigest: 'a'.repeat(64),
    taskBudget: { charges: list },
    usage: { costMicros: known ? list.reduce((sum, c) => sum + c.costMicros, 0) : null },
    ...extra,
  };
}

test('the unlimited ceiling is the unbounded count under its own name', () => {
  assert.equal(UNLIMITED_COST_MICROS, UNBOUNDED);
  assert.equal(isUnlimited(unlimited), true);
  assert.equal(isUnlimited(capped(10)), false);
  assert.equal(isUnlimited(undefined), false);
});

test('each step prices its own round from the last charge of each role or the larger Codex row forecast', () => {
  const charges = [['Architect', 1], ['Reviewer', 0.5], ['Implementer', 3], ['Reviewer', 1.01]];
  const r = run('Implementer', charges);
  assert.equal(roundPrice(r, 'Implementer'), usd(4.01));
  assert.equal(roundPrice(r, 'review'), usd(4.01), 'an approved plan: the review phase starts the implementation');
  assert.equal(roundPrice(r, 'Reviewer'), usd(1.01));
  assert.equal(roundPrice(r, 'planning'), usd(2.01));
  assert.equal(roundPrice({ ...r, approvedDigest: undefined }, 'review'), usd(1.01), 'the plan review');
  assert.equal(roundPrice(r, 'Architect'), 0, 'the first Architect call has no price');
  for (const step of ['verify', 'human-pr', 'blocked', undefined]) assert.equal(roundPrice(r, step), 0);
  const rows = [['fix', 5], ['re-review', 0.2], ['correction', 4], ['spec-re-review', 2]]
    .map(([phase, cost]) => ({ phase, forecastMicros: usd(cost) }));
  const codex = { ...r, phasePlan: { rows } };
  assert.equal(roundPrice(codex, 'Implementer'), usd(5 + 1.01));
  assert.equal(roundPrice(codex, 'Reviewer'), usd(1.01));
  assert.equal(roundPrice(codex, 'planning'), usd(4 + 2));
  assert.equal(roundPrice({ ...codex, approvedDigest: undefined }, 'review'), usd(2));
  assert.equal(roundPrice(run('Implementer', [['Reviewer', null]]), 'Reviewer'), 0, 'an unknown charge gives no basis');
});

test('the first implementation is priced from the plan review charge before any Implementer charge', () => {
  const charges = [['Architect', 6], ['Reviewer', 2]];
  assert.equal(roundPrice(run('review', charges), 'review'), usd(2));
  assert.equal(pauseFor(run('review', charges), capped(9)), 'forecast');
  assert.equal(pauseFor(run('review', charges), capped(10)), null);
  assert.equal(pauseFor(run('review', charges), capped(10.01)), null);
});

test('pauseFor gives every reason and null for a run that is not budget-only', () => {
  const charges = [['Architect', 1], ['Reviewer', 1], ['Implementer', 3], ['Reviewer', 1]];
  assert.equal(pauseFor(run('Implementer', charges), capped(20)), null);
  assert.equal(pauseFor(run('Implementer', charges), capped(9)), 'forecast');
  assert.equal(pauseFor(run('Implementer', charges), capped(6)), 'ceiling');
  assert.equal(pauseFor(run('Implementer', charges), capped(5)), 'ceiling', 'an overrun');
  assert.equal(pauseFor(run('Implementer', [...charges, ['Reviewer', null]]), capped(20)), 'unknown-cost');
  // Only the step decides the price: the budget phase reads the step it paused before.
  assert.equal(pauseFor(run('budget', charges, { budgetResume: 'Reviewer' }), capped(7)), null);
  assert.equal(pauseFor(run('budget', charges, { budgetResume: 'Implementer' }), capped(7)), 'forecast');
  assert.equal(pauseFor(run('budget', charges, { budgetResume: 'planning' }), capped(8)), null);
  assert.equal(pauseFor(run('budget', charges, { budgetResume: 'planning' }), capped(7.5)), 'forecast');
  assert.equal(pauseFor(run('Architect', [], {}), capped(10)), null);
  const numeric = { ...run('Implementer', charges, { automation: { maxRepairs: 2, completions: 2, checks: [] } }) };
  assert.equal(pauseFor(numeric, capped(5)), null);
  assert.equal(ceilingReport(numeric, capped(5)), null);
  assert.equal(pauseFor({ ...run('Implementer', charges), automation: undefined }, capped(5)), null);
});

test('the worked example: ceiling 10, spent 8.04 and a round of 4.01 suggest 17, a raise of 7', () => {
  const r = run('budget', [['Architect', 2], ['Reviewer', 1.03], ['Implementer', 3], ['Reviewer', 1.01], ['Reviewer', 1]],
    { budgetResume: 'Implementer' });
  r.taskBudget.charges[4].role = 'Architect';
  assert.equal(r.usage.costMicros, usd(8.04));
  assert.deepEqual(ceilingReport(r, capped(10)), {
    reason: 'forecast', spentUsd: 8.04, ceilingUsd: 10, remainingUsd: 1.96,
    roundUsd: 4.01, needUsd: 8.02, suggestedUsd: 17, raiseUsd: 7,
  });
});

test('a small need still suggests at least one dollar above the ceiling', () => {
  const r = run('Reviewer', [['Architect', 9.9], ['Reviewer', 0.1]]);
  assert.deepEqual(ceilingReport(r, capped(10)), {
    reason: 'ceiling', spentUsd: 10, ceilingUsd: 10, remainingUsd: 0,
    roundUsd: 0.1, needUsd: 0.2, suggestedUsd: 11, raiseUsd: 1,
  });
  const over = run('Reviewer', [['Architect', 2], ['Reviewer', 9]]);
  assert.equal(ceilingReport(over, capped(10)).remainingUsd, 0, 'an overrun leaves no balance');
  assert.equal(ceilingReport(over, capped(10)).suggestedUsd, 29);
});

test('with no price basis the report doubles the ceiling', () => {
  const r = run('Architect', [['Architect', 10]]);
  assert.deepEqual(ceilingReport(r, capped(10)), {
    reason: 'ceiling', spentUsd: 10, ceilingUsd: 10, remainingUsd: 0,
    roundUsd: null, needUsd: null, suggestedUsd: 20, raiseUsd: 10,
  });
});

test('an unknown cost suggests no amount, also under an unlimited ceiling', () => {
  const r = run('Implementer', [['Architect', 1], ['Reviewer', null]]);
  assert.deepEqual(ceilingReport(r, capped(10)), {
    reason: 'unknown-cost', spentUsd: null, ceilingUsd: 10, remainingUsd: null,
    roundUsd: null, needUsd: null, suggestedUsd: null, raiseUsd: null,
  });
  assert.equal(ceilingReport(r, unlimited).ceilingUsd, 'unlimited');
  assert.equal(ceilingReport(r, unlimited).reason, 'unknown-cost');
});

test('an unlimited ceiling never pauses on the balance or the forecast', () => {
  const r = run('Implementer', [['Architect', 400], ['Reviewer', 300], ['Implementer', 300]]);
  assert.equal(pauseFor(r, unlimited), null);
  assert.equal(ceilingReport(r, unlimited), null);
  const report = JSON.stringify(ceilingReport(run('Implementer', [['Reviewer', null]]), unlimited));
  assert.doesNotMatch(report, /4503599627/);
});

test('one helper turns a ceiling into USD, the word unlimited and a null remaining balance', () => {
  assert.deepEqual(usdCeiling(10000000), { ceilingUsd: 10, remainingUsd: null });
  assert.deepEqual(usdCeiling(10000000, 8040000), { ceilingUsd: 10, remainingUsd: 1.96 });
  assert.deepEqual(usdCeiling(10000000, 12000000), { ceilingUsd: 10, remainingUsd: 0 });
  assert.deepEqual(usdCeiling(UNLIMITED_COST_MICROS, 8040000), { ceilingUsd: 'unlimited', remainingUsd: null });
  assert.equal(usdMicros('unlimited'), UNLIMITED_COST_MICROS);
  for (const bad of ['Unlimited', 'unlimited ', 'none', 'infinity']) assert.throws(() => usdMicros(bad));
  assert.equal(dollars(UNLIMITED_COST_MICROS), 'unlimited');
  assert.equal(dollars(10000000), '$10.00');
  const usd = spending({ repairs: 1, costMicros: UNLIMITED_COST_MICROS, initialCostMicros: 1000000 }, 30000000);
  assert.deepEqual([usd.ceilingUsd, usd.remainingUsd, usd.spentUsd, usd.allocatedUsd], ['unlimited', null, 30, 31]);
  assert.doesNotMatch(JSON.stringify(usd), /4503599627/);
});

test('due notices are the reached thresholds not announced yet, ascending', () => {
  assert.deepEqual(dueNotices(usd(24.99)), []);
  assert.deepEqual(dueNotices(usd(25)), [25]);
  assert.deepEqual(dueNotices(usd(120), []), [25, 50, 100]);
  assert.deepEqual(dueNotices(usd(120), [25, 50]), [100]);
  assert.deepEqual(dueNotices(usd(60), [25]), [50]);
  assert.deepEqual(dueNotices(usd(400), [25, 50, 100]), []);
  assert.deepEqual(dueNotices(null), []);
});

test('a large overrun without a round price suggests a ceiling above the spend', () => {
  for (const spent of [20, 35, 35.01]) {
    const r = run('review', [['Architect', spent]], { approvedDigest: undefined });
    const report = ceilingReport(r, capped(10));
    assert.ok(report.suggestedUsd > spent);
    assert.equal(report.raiseUsd, report.suggestedUsd - 10);
    assert.equal(pauseFor(r, capped(report.suggestedUsd)), null);
  }
});

test('the round price includes estimates for the latest calls by charge index without changing evidence', () => {
  const r = run('Implementer', [['Reviewer', null], ['Implementer', 0.01], ['Reviewer', null]]);
  r.taskBudget.operatorCosts = [{ index: 0, costMicros: usd(0.02) }, { index: 2, costMicros: usd(9) }];
  r.usage.costMicros = usd(9.03);
  assert.equal(roundPrice(r, 'Implementer'), usd(9.01));
  assert.equal(pauseFor(r, capped(10)), 'forecast');
  assert.equal(r.taskBudget.charges[2].costMicros, null);
  r.taskBudget.charges.push({ role: 'Reviewer', costMicros: 0 });
  assert.equal(roundPrice(r, 'Reviewer'), 0);
});
