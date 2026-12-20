import test from 'node:test';
import assert from 'node:assert/strict';
import { project } from './fixtures/factory-cycle-project.js';

test('a partial implementation uses a completion before the first code review', t => {
  const p = project(t, 'partial');
  const r = p.approve();
  assert.equal(r.phase, 'human-pr');
  assert.equal(r.byRole.Reviewer.attempts, 2);
  assert.deepEqual(r.usage, { tokens: 60, costMicros: 50000 });
  assert.equal(p.resume().phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'implement', 'Reviewer', 'verify']);
});

test('partial work cannot exhaust repairs in a loop or reach a reviewer', t => {
  const p = project(t, 'unfinished');
  const r = p.approve(1);
  assert.equal(r.phase, 'blocked');
  assert.match(r.operator.operatorAction, /No progress/);
  assert.equal(p.resume(1).phase, 'blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'implement']);
});

test('a repair that resubmits rejected code stops as stalled, keeps private findings and claims no monetary overrun', t => {
  const p = project(t, 'partial-rejected');
  const result = p.approve(1);
  assert.equal(result.phase, 'blocked');
  assert.ok(result.usd.remainingUsd > 0);
  assert.doesNotMatch(JSON.stringify(result), /instead of the audience/);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.equal(state.stopReason, 'stalled');
  assert.equal(p.resume(1).phase, 'blocked');
  // The fourth implementation writes the code the first review rejected: no review is paid for it.
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'implement', 'Reviewer', 'implement', 'Reviewer', 'implement']);
  const reviews = state.reviewHistory.filter(r => r.kind === 'review');
  assert.equal(reviews.length, 2);
  assert.ok(reviews.every(r => r.summary === 'Return the greeting instead of the audience.'));
});

test('Standard grants another repair beyond its forecast while the revision changes and the pair fits', t => {
  const p = project(t, 'adaptive');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer',
    'implement', 'Reviewer', 'implement', 'Reviewer', 'verify']);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.equal(state.taskBudget.originalLimits.repairs, 1);
  assert.equal(state.repairs, 2);
  assert.equal(state.reviewHistory.length, 4);
  assert.equal(p.resume().phase, 'human-pr');
});

test('project checks run outside the provider before review and return failures to the implementer', t => {
  const p = project(t, 'checks');
  assert.equal(p.approve().phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'verify', 'implement', 'verify', 'Reviewer', 'verify']);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.deepEqual(state.failedChecks, [1]);
  assert.equal(state.checkHistory.length, 2);
  const budget = p.run(['status', 'demo', '--json']).taskBudget;
  // A budget-only task has no completion limit, so no completions meter is shown.
  assert.equal(budget.completions, undefined);
  assert.equal(budget.repairs.used, 1);
});
