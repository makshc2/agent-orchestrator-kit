import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RATES } from '../bin/openai-cost-estimate.js';
import {
  UNBOUNDED, isBudgetOnly, isUnbounded, maxRounds, retryCounts, retryPlan, retryPolicy, validatePolicy,
} from '../scripts/factory-retries.mjs';
import { callOrder, phasePlanFor, phaseRow } from '../scripts/factory-phase-models.mjs';
import { codexProjection } from '../scripts/factory-projection.mjs';
import { checkpointOf, project } from './fixtures/factory-cycle-project.js';

const budgetOnly = { budgetOnly: true, checks: [] };
const codex = { Architect: 'codex', Implementer: 'codex', Reviewer: 'codex' };
const byRole = (a, i, r) => ({ Architect: { attempts: a }, Implementer: { attempts: i }, Reviewer: { attempts: r } });

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'factory budget '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function codexPlan(repairs = 1) {
  const originals = { ...RATES };
  try {
    for (const model of Object.keys(RATES)) RATES[model] = { input: 2, cacheRead: 1, output: 8 };
    return phasePlanFor({ tier: 'Standard', executors: codex, repairs, tokens: 80000, cycle: 1 }, { source: 'bundled' });
  } finally {
    Object.assign(RATES, originals);
  }
}

test('a budget-only policy is a closed object and numeric policies stay as they are', t => {
  const cwd = tempDir(t);
  assert.deepEqual(retryPolicy(cwd, 3, 'demo', true), budgetOnly);
  assert.deepEqual(retryPolicy(cwd, undefined, 'demo', true), budgetOnly);
  assert.deepEqual(retryPolicy(cwd, 1, 'demo'), { maxRepairs: 1, completions: 2, checks: [] });
  assert.deepEqual(retryPolicy(cwd, undefined, 'demo'), { maxRepairs: 10, completions: 2, checks: [] });
  assert.deepEqual(retryPolicy(cwd, 0, 'demo'), { maxRepairs: 0, completions: 0, checks: [] });
  for (let initial = 0; initial <= 10; initial++) validatePolicy(budgetOnly, initial);
  validatePolicy({ budgetOnly: true, checks: [['node', 'check.cjs']] }, 2);
  for (const policy of [{ ...budgetOnly, maxRepairs: 10 }, { budgetOnly: false, checks: [] }, { budgetOnly: true },
    { ...budgetOnly, completions: 2 }, { budgetOnly: 'yes', checks: [] }]) {
    assert.throws(() => validatePolicy(policy, 1), /Invalid Factory retry policy/);
  }
  assert.throws(() => validatePolicy(budgetOnly, 11), /Invalid Factory retry policy/);
  validatePolicy({ maxRepairs: 1, completions: 2, checks: [] }, 1);
  validatePolicy({ maxRepairs: 10, completions: 2, checks: [] }, 1);
  validatePolicy({ maxRepairs: 0, completions: 0, checks: [] }, 0);
  assert.throws(() => validatePolicy({ maxRepairs: 10, completions: 2, checks: [] }, 0), /Invalid Factory retry policy/);
  assert.equal(isBudgetOnly({ automation: budgetOnly }), true);
  assert.equal(isBudgetOnly({ automation: { maxRepairs: 10, completions: 2, checks: [] } }), false);
  assert.equal(isBudgetOnly(undefined), false);
  assert.equal(isUnbounded(UNBOUNDED), true);
  assert.equal(isUnbounded(10), false);
  assert.ok(Number.isSafeInteger(UNBOUNDED + 1000));
});

test('a budget-only run has no upper count but keeps its consistency checks', () => {
  const unreviewed = Array.from({ length: 14 }, (_, i) => i + 1);
  const run = { automation: budgetOnly, repairs: 30, unreviewed, failedChecks: [2, 5] };
  assert.deepEqual(retryCounts(run, { repairs: 1 }), { repairs: 18, completions: 12, maxRepairs: UNBOUNDED, maxCompletions: UNBOUNDED });
  assert.equal(maxRounds(run, { repairs: 1 }), UNBOUNDED);
  assert.throws(() => retryCounts({ ...run, failedChecks: [20] }, { repairs: 1 }), /Invalid Factory retry policy/);
  assert.throws(() => retryCounts({ ...run, failedChecks: [5, 2] }, { repairs: 1 }), /Invalid Factory retry policy/);
  assert.throws(() => retryCounts({ ...run, repairs: 5 }, { repairs: 1 }), /Invalid Factory retry policy/);
  // The same counts are refused for a numeric policy.
  assert.throws(() => retryCounts({ ...run, automation: { maxRepairs: 10, completions: 2, checks: [] } }, { repairs: 1 }),
    /Invalid Factory retry policy/);
  assert.equal(maxRounds({ automation: { maxRepairs: 10, completions: 2, checks: [] }, repairs: 0 }, { repairs: 1 }), 12);
});

test('the retry plan of a budget-only run opens every retry row and keeps the first calls', () => {
  const plan = codexPlan();
  const active = retryPlan({ phasePlan: plan, automation: budgetOnly, repairs: 0 });
  for (const row of active.rows) {
    const retry = ['fix', 're-review', 'correction', 'spec-re-review'].includes(row.phase);
    assert.equal(row.occurrences, retry ? UNBOUNDED : plan.rows.find(r => r.phase === row.phase).occurrences, row.phase);
  }
  assert.equal(phaseRow(active, 'Implementer', 40).occurrence, 39);
  assert.equal(phaseRow(active, 'Reviewer', 40).occurrence, 39);
  assert.equal(phaseRow(active, 'Architect', 20).occurrence, 19);
  assert.equal(phaseRow(active, 'Reviewer', 20, undefined, true).occurrence, 19);
  assert.throws(() => phaseRow(plan, 'Implementer', 40), /Invalid Codex phase plan/);
  const numeric = retryPlan({ phasePlan: plan, automation: { maxRepairs: 10, completions: 2, checks: [] }, repairs: 0 });
  assert.equal(numeric.rows.find(row => row.phase === 'fix').occurrences, 12);
});

test('the call order of a budget-only run accepts more than 12 unreviewed rounds', () => {
  const unreviewed = Array.from({ length: 13 }, (_, i) => i + 1);
  const run = { specRounds: [1], unreviewed, repairs: 14, automation: budgetOnly, byRole: byRole(1, 15, 2) };
  const at = callOrder(run);
  assert.deepEqual(at(2), { role: 'Implementer', attempt: 1, round: 1 });
  assert.deepEqual(at(15), { role: 'Implementer', attempt: 14, round: 14 });
  assert.deepEqual(at(16), { role: 'Reviewer', attempt: 1, round: 14 });
  assert.throws(() => callOrder({ ...run, automation: { maxRepairs: 10, completions: 2, checks: [] } }), /Invalid Codex phase plan/);
});

test('earlier plan review retries require the matching failed review on each revision', () => {
  const run = { automation: budgetOnly, repairs: 0, byRole: byRole(3, 1, 7), specRetry: 3,
    specRounds: [1, 1, 2, 2, 3, 3], specFailures: [1, 3, 5].map(attempt => ({ attempt, reason: 'REVIEW_TASK_LINES' })) };
  const at = callOrder(run);
  assert.deepEqual(at(8), { role: 'Reviewer', attempt: 6, spec: true });
  assert.deepEqual(at(9), { role: 'Implementer', attempt: 1, round: 1 });
  assert.deepEqual(at(10), { role: 'Reviewer', attempt: 1, round: 1 });
  for (const change of [
    { specFailures: run.specFailures.slice(1) }, { specFailures: [{ attempt: 1 }, ...run.specFailures.slice(1)] },
    { specRounds: [1, 1, 1, 2, 3, 3] }, { specRounds: [1, 1, 2, 2] },
    { automation: { maxRepairs: 10, completions: 2, checks: [] } },
  ]) assert.throws(() => callOrder({ ...run, ...change }), /Invalid Codex phase plan/);
});

test('the projection of a budget-only Codex plan prices the forecast rounds', () => {
  const plan = codexPlan();
  const history = plan.rows.flatMap(row => Array(3).fill({ ...row, inputTokens: 60000, cacheReadTokens: 0, outputTokens: 10000, tokens: 70000 }));
  // Every call costs $0.20: four first calls, then two plan corrections with their reviews and one forecast fix with its review.
  const value = codexProjection(plan, { costMicros: 6000000 }, { automation: budgetOnly, history });
  assert.equal(value.baseMicros, 800000);
  assert.equal(value.retryMicros, 2000000);
  assert.equal(value.retryRisk, false);
  // More repairs than forecast leave nothing to price and never size anything from the unbounded count.
  const run = { automation: budgetOnly, repairs: 3, phase: 'Implementer', approvedDigest: 'approved', specRounds: [1, 2],
    planningRepairs: 4, phaseCalls: [], byRole: byRole(5, 3, 5) };
  const late = codexProjection(plan, { costMicros: 6000000 }, { run, history });
  assert.equal(late.baseMicros, 400000);
  assert.equal(late.retryMicros, 400000);
  const planning = codexProjection(plan, { costMicros: 6000000 }, {
    run: { ...run, repairs: 0, approvedDigest: undefined, phase: 'planning', byRole: byRole(5, 0, 2) }, history });
  assert.equal(planning.retryMicros, planning.baseMicros + 400000);
});

const fiveRounds = ['plan', 'spec-review', ...Array(6).fill(['implement', 'Reviewer']).flat(), 'verify'];

for (const repairs of [1, 0]) {
  test('a budget-only task with the repairs forecast ' + repairs + ' repairs five rejected reviews and reaches human-pr', t => {
    const p = project(t, 'review-five', 'Standard', { repairs });
    const result = p.approve();
    assert.equal(result.phase, 'human-pr');
    assert.deepEqual(p.calls(), fiveRounds);
    const state = checkpointOf(p);
    assert.deepEqual(state.automation, { budgetOnly: true, checks: [] });
    assert.equal(state.repairs, 5);
    assert.equal(state.taskBudget.originalLimits.repairs, 1);
  });
}

test('provider request: a budget-only task keeps the counts out of every output but the provider request', t => {
  const p = project(t, 'review-five', 'Standard', { repairs: 1 });
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  const status = p.run(['status', 'demo', '--json']);
  const liveJson = p.run(['status', 'demo', '--live', '--json']);
  const liveText = p.text(['status', 'demo', '--live']);
  for (const output of [JSON.stringify(result), JSON.stringify(status), JSON.stringify(liveJson), liveText]) {
    assert.doesNotMatch(output, /4503599627/);
  }
  const { repairs, completions } = status.taskBudget;
  assert.deepEqual(repairs, { cap: null, forecast: 1, used: 5, remaining: null });
  assert.equal(completions, undefined);
  assert.equal(status.agents.limits.repairs, null);
  assert.match(liveText, /repairs: 5 used \|/);
  // The provider request is the one place that keeps the number: the unbounded count minus the repairs used.
  const lines = p.outside('remaining-repairs').trim().split('\n');
  assert.equal(lines.length, 14);
  const used = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5];
  assert.deepEqual(lines.map(Number), used.map(n => UNBOUNDED - n));
  assert.ok(lines.every(line => /^\d+$/.test(line) && Number.isSafeInteger(Number(line))));
  assert.ok(lines.map(Number).every((value, i, all) => !i || value <= all[i - 1]));
});

test('a budget-only plan is repaired more than six times while each repair changes it', t => {
  const p = project(t, 'review-eight');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  assert.deepEqual(p.calls(), [...Array(9).fill(['plan', 'spec-review']).flat(), 'implement', 'Reviewer', 'verify']);
  const state = checkpointOf(p);
  assert.equal(state.planningRepairs, 8);
  assert.equal(state.byRole.Architect.attempts, 9);
});

test('an Architect repair that leaves the plan unchanged stops as stalled until the plan is edited', t => {
  const p = project(t, 'plan-stall');
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'planning-blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'plan']);
  const state = checkpointOf(p);
  assert.equal(state.stopReason, 'stalled');
  assert.match(state.planStall, /^[0-9a-f]{64}$/);
  assert.match(stopped.operator.operatorAction, /Architect left the plan unchanged/);
  // Nothing was edited: no call, no check, the same stop.
  const still = p.resume(1);
  assert.equal(still.phase, 'planning-blocked');
  assert.deepEqual(still.usage, stopped.usage);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'plan']);
  assert.equal(checkpointOf(p).stopReason, 'stalled');
  p.put('openspec/changes/demo/design.md', 'Export the string "hello".');
  const result = p.resume();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'plan', 'spec-review', 'implement', 'Reviewer', 'verify']);
  assert.equal(checkpointOf(p).stopReason, undefined);
});

test('a budget-only code stall stays stopped until the code changes, then the next paid call is a review', t => {
  const p = project(t, 'unchanged');
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'blocked');
  assert.equal(checkpointOf(p).stopReason, 'stalled');
  assert.match(stopped.operator.operatorAction, /No progress: the last round repeated work that was already rejected.*prompt --continue demo reviews the new revision/);
  const calls = ['plan', 'spec-review', 'implement', 'Reviewer', 'implement'];
  assert.deepEqual(p.calls(), calls);
  const still = p.resume(1);
  assert.equal(still.phase, 'blocked');
  assert.deepEqual(still.usage, stopped.usage);
  assert.deepEqual(p.calls(), calls);
  assert.equal(checkpointOf(p).stopReason, 'stalled');
  p.put('hello.cjs', 'module.exports = "hello, by hand";\n');
  p.resume(1);
  assert.equal(p.calls()[calls.length], 'Reviewer');
});

test('a budget-only plan review keeps its stop after a second unusable reply for the same plan', t => {
  const p = project(t, 'spec-retry-twice');
  assert.equal(p.approve(1).phase, 'planning-blocked');
  assert.deepEqual(checkpointOf(p).automation, { budgetOnly: true, checks: [] });
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
  assert.equal(p.resume(1).phase, 'planning-blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
});

const verifyRound = ['implement', 'Reviewer', 'verify'];

test('verify-vary: a budget-only task repairs four failed verifications with different failures and reaches human-pr', t => {
  const p = project(t, 'verify-vary', 'Standard', { repairs: 1, verify: 2 });
  const result = p.approve();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  assert.deepEqual(p.calls(), ['plan', 'spec-review', ...Array(5).fill(verifyRound).flat()]);
  const status = p.run(['status', 'demo', '--json']);
  assert.equal(status.workflow.attempts, 5);
  assert.deepEqual(status.taskBudget.verify, { cap: null, forecast: 2, used: 5, remaining: null });
  const live = p.run(['status', 'demo', '--live', '--json']);
  assert.deepEqual(live.live.taskBudget.verify, { cap: null, forecast: 2, used: 5, remaining: null });
  assert.match(p.text(['status', 'demo', '--live']), /verify: 5 used \|/);
  assert.equal(checkpointOf(p).verifyStall.repeats, 1);
});

test('verify-same: three failed verifications with the same failure stop as stalled until the code is edited', t => {
  const p = project(t, 'verify-same', 'Standard', { repairs: 1, verify: 2 });
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'blocked');
  const calls = ['plan', 'spec-review', ...Array(3).fill(verifyRound).flat()];
  // Two repair rounds after the first failed verification, then no further paid call.
  assert.deepEqual(p.calls(), calls);
  const state = checkpointOf(p);
  assert.equal(state.stopReason, 'stalled');
  assert.equal(state.verifyStall.repeats, 3);
  assert.equal(p.run(['status', '--json']).name, 'demo');
  assert.equal(p.run(['status', '--live', '--json']).workflow.attempts, 3);
  assert.equal(state.approval, undefined);
  assert.match(state.previous, /Full verification failed/);
  assert.match(stopped.operator.operatorAction, /No progress.*Full verification failed the same way three times/);
  const still = p.resume(1);
  assert.equal(still.phase, 'blocked');
  assert.deepEqual(p.calls(), calls);
  assert.equal(checkpointOf(p).stopReason, 'stalled');
  assert.equal(checkpointOf(p).reviewFailures, undefined);
  p.put('hello.cjs', 'module.exports = "hello";\n// fixed by hand\n');
  p.resume(1);
  assert.equal(p.calls()[calls.length], 'Reviewer');
  // The hand edit withdraws the approval of round 3, so its review is charged without counting as a round.
  assert.deepEqual(checkpointOf(p).reviewFailures, [3]);
});

for (const scenario of ['check-loop', 'verify-until-edited']) {
  test('Strict analysis resumes ' + scenario + ' only after a hand edit, without repeating synthesis', t => {
    const p = project(t, scenario, 'Strict', { inDepth: true });
    assert.equal(p.approve(1).phase, 'blocked');
    const before = checkpointOf(p);
    assert.equal(before.stopReason, 'stalled');
    assert.equal(before.taskBudget.charges[1].outcome, 'ok');
    const calls = p.calls();
    assert.deepEqual(calls.slice(0, 5), ['analysis', 'analysis', 'analysis', 'synthesis', 'spec-review']);
    assert.equal(p.resume(1).phase, 'blocked');
    assert.deepEqual(checkpointOf(p), before);
    assert.deepEqual(p.calls(), calls);
    p.put('hello.cjs', 'module.exports = "hello"; // fixed by hand\n');
    const plan = p.read('design.md');
    p.put('openspec/changes/demo/design.md', plan + '\nUnreviewed edit\n');
    const blocked = p.resume(1);
    assert.equal(blocked.phase, 'blocked');
    assert.equal(blocked.reason, 'PLAN_CHANGED');
    assert.match(blocked.message, /approved plan/);
    assert.equal(blocked.operator.operatorAction, blocked.message);
    assert.equal(blocked.next, blocked.message);
    assert.deepEqual(checkpointOf(p), before);
    assert.deepEqual(p.calls(), calls);
    p.put('openspec/changes/demo/design.md', plan);
    assert.equal(p.resume().phase, 'human-pr');
    assert.equal(p.resume().phase, 'human-pr');
    assert.deepEqual(p.calls().slice(calls.length), [...(scenario === 'check-loop' ? ['verify'] : []), 'Reviewer', 'verify']);
    const after = checkpointOf(p);
    assert.equal(after.stopReason, undefined);
    assert.equal(after.taskBudget.calls.length, before.taskBudget.calls.length + 1);
  });
}

const reviewRound = ['plan', 'spec-review', 'implement', 'Reviewer'];
// Each pause stops before a paid call, keeps the findings for that call and makes no call on a continue.
for (const [scenario, reason, resume, calls] of [
  ['reserve', 'forecast', 'Implementer', reviewRound],
  ['pause-overrun', 'ceiling', 'Implementer', reviewRound],
  ['plan-pause', 'ceiling', 'planning', ['plan', 'spec-review']],
]) {
  test(`${scenario}: a budget-only task pauses with ${reason} before its next round and a continue makes no call`, t => {
    const p = project(t, scenario);
    const paused = p.approve(1);
    assert.equal(paused.phase, 'budget');
    assert.equal(paused.ceilingPause.reason, reason);
    assert.deepEqual(p.calls(), calls);
    const state = checkpointOf(p);
    assert.equal(state.budgetResume, resume);
    if (resume === 'planning') assert.match(state.pendingFeedback, /Specify the exported string/);
    else assert.equal(state.previous, 'Return the greeting instead of the audience.');
    if (scenario === 'pause-overrun') {
      // The reply that overran the ceiling is used like any other: its findings are on record.
      assert.deepEqual([state.reviewHistory.at(-1).kind, state.reviewHistory.at(-1).verdict], ['review', 'REQUEST CHANGES']);
      assert.ok(paused.usd.spentUsd > paused.usd.ceilingUsd);
    }
    // A restored chat reads the same report and the same decision from the status.
    const status = p.run(['status', 'demo', '--json']);
    assert.deepEqual(status.agents.ceilingPause, paused.ceilingPause);
    assert.equal(status.operator.required, true);
    assert.match(status.operator.operatorAction, /^Paused: .* --raise-ceiling USD continues the same step/);
    assert.equal(paused.operator.operatorAction, status.operator.operatorAction);
    assert.match(paused.message, /--raise-ceiling USD/);
    const again = p.resume(1);
    assert.equal(again.phase, 'budget');
    assert.deepEqual(again.ceilingPause, paused.ceilingPause);
    assert.deepEqual(p.calls(), calls);
    assert.deepEqual(checkpointOf(p), state);
  });
}

test('verify-pause: a failed full verification that the balance cannot repair pauses before the repair', t => {
  const p = project(t, 'verify-pause');
  const paused = p.approve(1);
  assert.equal(paused.phase, 'budget');
  assert.equal(paused.ceilingPause.reason, 'forecast');
  assert.deepEqual(p.calls(), [...reviewRound, 'verify']);
  const state = checkpointOf(p);
  assert.equal(state.budgetResume, 'Implementer');
  assert.match(state.previous, /Full verification failed/);
  assert.equal(p.resume(1).phase, 'budget');
  assert.deepEqual(p.calls(), [...reviewRound, 'verify']);
  // After a raise by the suggested amount the task repairs the failure, is approved and verified again.
  assert.equal(p.raise(paused.ceilingPause.suggestedUsd).phase, 'human-pr');
  assert.deepEqual(p.calls(), [...reviewRound, 'verify', 'implement', 'Reviewer', 'verify']);
});

test('approve-overrun: a final approval that overran the ceiling is accepted and verified without a pause', t => {
  const p = project(t, 'approve-overrun');
  const done = p.approve();
  assert.equal(done.phase, 'human-pr');
  assert.equal(done.ceilingPause, undefined);
  assert.deepEqual(p.calls(), [...reviewRound, 'verify']);
  assert.ok(done.usd.spentUsd > 12 && done.usd.spentUsd < 13);
  assert.equal(done.usd.ceilingUsd, 10);
  assert.equal(done.usd.remainingUsd, 0);
  const status = p.run(['status', 'demo', '--json']);
  // The only action left is the ordinary human PR review, never a budget decision.
  for (const operator of [done.operator, status.operator]) {
    assert.equal(operator.phase, 'human-pr');
    assert.match(operator.operatorAction, /^Human PR review/);
    assert.doesNotMatch(operator.operatorAction, /raise-ceiling|unmeasured-cost|ceiling/);
  }
  assert.equal(status.taskBudget.usd.spentUsd, done.usd.spentUsd);
  assert.equal(status.taskBudget.usd.remainingUsd, 0);
  assert.equal(checkpointOf(p).budgetResume, undefined);
});

test('an unlimited ceiling never pauses on the forecast or the balance and keeps its sentinel out of every output', t => {
  const p = project(t, 'verify-pause', 'Standard', { ceilingUsd: 'unlimited' });
  const done = p.approve();
  assert.equal(done.phase, 'human-pr');
  // A capped task pauses after the first failed verification (see verify-pause); this one repairs it.
  assert.deepEqual(p.calls(), [...reviewRound, 'verify', 'implement', 'Reviewer', 'verify']);
  assert.deepEqual([done.usd.ceilingUsd, done.usd.remainingUsd], ['unlimited', null]);
  assert.ok(done.usd.spentUsd > 16);
  const status = p.run(['status', 'demo', '--json']);
  const liveJson = p.run(['status', 'demo', '--live', '--json']);
  const liveText = p.text(['status', 'demo', '--live']);
  for (const output of [JSON.stringify(done), JSON.stringify(status), JSON.stringify(liveJson), liveText]) {
    assert.doesNotMatch(output, /4503599627/);
  }
  assert.deepEqual([status.taskBudget.usd.ceilingUsd, status.taskBudget.usd.remainingUsd], ['unlimited', null]);
  assert.equal(status.agents.limits.costMicros, null);
});

test('an unlimited ceiling still stops resubmitted rejected code as stalled without a paid call', t => {
  const p = project(t, 'unchanged', 'Standard', { ceilingUsd: 'unlimited' });
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'blocked');
  assert.equal(checkpointOf(p).stopReason, 'stalled');
  assert.deepEqual(p.calls(), [...reviewRound, 'implement']);
  assert.equal(stopped.ceilingPause, undefined);
});

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const agentsFile = p => readFileSync(join(p.cwd, '.agents/factory/agents/demo.json'), 'utf8');

test('a raise by the suggested amount continues a paused task in the same command without repeating a paid call', t => {
  const p = project(t, 'reserve');
  const paused = p.approve(1);
  assert.equal(paused.ceilingPause.suggestedUsd, 25);
  const done = p.raise(paused.ceilingPause.suggestedUsd);
  assert.equal(done.phase, 'human-pr');
  assert.deepEqual(p.calls(), [...reviewRound, 'implement', 'Reviewer', 'verify']);
  const state = checkpointOf(p);
  assert.deepEqual(state.taskBudget.ceilingRaises, [{ after: 4, costMicros: 25000000 }]);
  assert.equal(state.taskBudget.effectiveLimits.costMicros, 25000000);
  // The approved limits and the binding stay as confirmed.
  assert.equal(state.taskBudget.originalLimits.costMicros, 10000000);
  assert.equal(done.usd.ceilingUsd, 25);
});

test('a raise too small pauses again with new numbers and no call, and the next raise continues', t => {
  const p = project(t, 'reserve');
  p.approve(1);
  const again = p.raise(11, 1);
  assert.equal(again.phase, 'budget');
  assert.deepEqual([again.ceilingPause.reason, again.ceilingPause.ceilingUsd, again.ceilingPause.suggestedUsd], ['forecast', 11, 25]);
  assert.deepEqual(p.calls(), reviewRound);
  assert.equal(p.raise(25).phase, 'human-pr');
  // The raise that changed nothing before a call was replaced: one raise follows each call.
  assert.deepEqual(checkpointOf(p).taskBudget.ceilingRaises, [{ after: 4, costMicros: 25000000 }]);
});

test('a raise continues a paused plan repair with the plan review findings', t => {
  const p = project(t, 'plan-pause');
  const paused = p.approve(1);
  assert.equal(paused.ceilingPause.suggestedUsd, 30);
  assert.equal(p.raise(30).phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'plan', 'spec-review', 'implement', 'Reviewer', 'verify']);
  assert.match(p.outside('plan-previous-1'), /Specify the exported string/);
});

test('a raise to unlimited continues and every refusal leaves the checkpoint byte for byte as it was', t => {
  const p = project(t, 'reserve');
  p.approve(1);
  const refused = (amount, code) => {
    const before = agentsFile(p);
    const calls = p.calls();
    const output = p.raise(amount, 1);
    assert.equal(output.refusal, code);
    assert.match(output.message, new RegExp('^\\(' + code + '\\) Nothing was changed\\.'));
    assert.equal(agentsFile(p), before, code);
    assert.deepEqual(p.calls(), calls);
    return output;
  };
  assert.equal(refused(10, 'NOT_ABOVE_CEILING').phase, 'budget');
  refused(9.5, 'NOT_ABOVE_CEILING');
  p.run(['pause', 'demo']);
  refused(25, 'HELD');
  assert.equal(p.run(['status', 'demo', '--json']).hold, 'pause');
  p.run(['resume', 'demo']);
  assert.equal(p.raise('unlimited').phase, 'human-pr');
  assert.equal(checkpointOf(p).taskBudget.effectiveLimits.costMicros, 2 ** 52);
  refused(30, 'ALREADY_UNLIMITED');
  const over = project(t, 'pause-overrun');
  over.approve(1);
  const before = agentsFile(over);
  assert.equal(over.raise(12, 1).refusal, 'NOT_ABOVE_SPENT');
  assert.equal(agentsFile(over), before);
  const finished = project(t, 'plain');
  finished.approve();
  const done = agentsFile(finished);
  assert.equal(finished.raise(20, 1).refusal, 'NOT_PAUSED');
  assert.equal(agentsFile(finished), done);
});

test('a raise never lifts a changed binding: the existing stop refuses it without a call', t => {
  const p = project(t, 'reserve');
  p.approve(1);
  const before = agentsFile(p);
  p.put('.agents/factory-checks.json', '[["node","check.cjs"]]');
  const output = p.raise(25, 1);
  assert.equal(output.phase, 'blocked');
  assert.equal(output.refusal, undefined);
  assert.deepEqual(p.calls(), reviewRound);
  assert.equal(agentsFile(p), before);
});

const notices = p => p.stderr().split('\n').filter(line => /Spend reached \$/.test(line)).map(line => Number(line.match(/\$(\d+)/)[1]));

test('spend notices: an unlimited task announces $25, $50 and $100 once each, in order, and never stops for them', t => {
  const p = project(t, 'spend-notices', 'Standard', { ceilingUsd: 'unlimited' });
  const done = p.approve(0, ['--progress']);
  assert.equal(done.phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', ...Array(4).fill(['implement', 'Reviewer']).flat(), 'verify']);
  assert.deepEqual(notices(p), [25, 50, 100]);
  assert.deepEqual(done.usd.notices, [25, 50, 100]);
  assert.deepEqual(checkpointOf(p).spendNotices, [25, 50, 100]);
  assert.deepEqual(p.run(['status', 'demo', '--json']).taskBudget.usd.notices, [25, 50, 100]);
  p.resume(0, ['--progress']);
  assert.deepEqual(notices(p), [], 'no notice is repeated on a later continue');
});

test('spend notices: a capped task has none, and a task raised to unlimited after $60 announces only $100', t => {
  const capped = project(t, 'spend-notices', 'Standard', { ceilingUsd: 200 });
  const done = capped.approve(0, ['--progress']);
  assert.equal(done.phase, 'human-pr');
  assert.deepEqual(notices(capped), []);
  assert.equal(done.usd.notices, undefined);
  assert.equal(capped.run(['status', 'demo', '--json']).taskBudget.usd.notices, undefined);
  const p = project(t, 'spend-notices', 'Standard', { ceilingUsd: 65 });
  const paused = p.approve(1, ['--progress']);
  assert.equal(paused.phase, 'budget');
  assert.ok(paused.usd.spentUsd > 60);
  assert.deepEqual(notices(p), []);
  const raised = p.raise('unlimited', 0, ['--progress']);
  assert.equal(raised.phase, 'human-pr');
  assert.deepEqual(notices(p), [100]);
  assert.deepEqual(raised.usd.notices, [25, 50, 100]);
});

// The unchanged checkpoint and no new call: what every refused estimate must leave behind.
function refusedEstimate(p, amount, code) {
  const before = agentsFile(p);
  const calls = p.calls();
  const output = p.estimate(amount, 1);
  assert.equal(output.refusal, code);
  assert.match(output.message, new RegExp('^\\(' + code + '\\) Nothing was changed\\.'));
  assert.equal(agentsFile(p), before, code);
  assert.deepEqual(p.calls(), calls);
  return output;
}

for (const ceilingUsd of [10, 'unlimited']) {
  test(`no-cost: a review with no cost pauses with unknown-cost (ceiling ${ceilingUsd}) and the operator's estimate continues it`, t => {
    const p = project(t, 'no-cost', 'Standard', { ceilingUsd });
    const paused = p.approve(1);
    assert.equal(paused.phase, 'budget');
    assert.equal(paused.ceilingPause.reason, 'unknown-cost');
    assert.equal(paused.usd.spentUsd, null);
    assert.deepEqual(p.calls(), reviewRound);
    const status = p.run(['status', 'demo', '--json']);
    assert.deepEqual(status.agents.ceilingPause, paused.ceilingPause);
    assert.equal(status.operator.required, true);
    assert.match(status.operator.operatorAction, /^Paused: the last call reported no cost.* --unmeasured-cost USD records your estimate/);
    assert.match(paused.message, /--unmeasured-cost USD/);
    // A continue without the estimate makes no call, and a raise needs a known spend first.
    const state = agentsFile(p);
    assert.equal(p.resume(1).phase, 'budget');
    assert.equal(agentsFile(p), state);
    if (ceilingUsd === 10) {
      assert.equal(p.raise(25, 1).refusal, 'UNKNOWN_SPEND');
      assert.equal(agentsFile(p), state);
    }
    assert.deepEqual(p.calls(), reviewRound);
    const done = p.estimate('0.80');
    assert.equal(done.phase, 'human-pr');
    assert.deepEqual(p.calls(), [...reviewRound, 'implement', 'Reviewer', 'verify']);
    // Five calls at a cent and the estimate of the review that reported no cost.
    assert.equal(done.usd.spentUsd, 0.85);
    assert.equal(done.usd.includesOperatorEstimate, true);
    const saved = checkpointOf(p);
    assert.deepEqual(saved.taskBudget.operatorCosts, [{ index: 3, costMicros: 800000 }]);
    assert.equal(saved.taskBudget.charges[3].costMicros, null);
    assert.equal(saved.taskBudget.calls[3].costMicros, null);
    assert.equal(saved.byRole.Reviewer.costMicros, 820000);
    const after = p.run(['status', 'demo', '--json']).taskBudget.usd;
    assert.deepEqual([after.spentUsd, after.includesOperatorEstimate], [0.85, true]);
    // The cost of every call is known now: a second estimate refuses and changes nothing.
    refusedEstimate(p, '0.50', 'NOT_UNKNOWN_COST');
  });
}

test('no-cost-approve: a final approval with no cost is accepted, the spend shows as unknown and nothing pauses', t => {
  const p = project(t, 'no-cost-approve');
  const done = p.approve();
  assert.equal(done.phase, 'human-pr');
  assert.deepEqual(p.calls(), [...reviewRound, 'verify']);
  assert.equal(done.usd.spentUsd, null);
  assert.equal(done.ceilingPause, undefined);
  assert.match(done.message, /^Call cost unknown\. /);
  const status = p.run(['status', 'demo', '--json']);
  assert.equal(status.taskBudget.usd.spentUsd, null);
  assert.equal(status.agents.ceilingPause, undefined);
  // The only action left is the ordinary human PR review, never a budget decision.
  for (const operator of [done.operator, status.operator]) {
    assert.equal(operator.phase, 'human-pr');
    assert.match(operator.operatorAction, /^Human PR review/);
    assert.doesNotMatch(operator.operatorAction, /raise-ceiling|unmeasured-cost/);
  }
  refusedEstimate(p, '0.80', 'NOT_UNKNOWN_COST');
});

test('an estimate needs --continue, refuses other continuation options and amounts that are not a cost', t => {
  const p = project(t, 'no-cost');
  p.approve(1);
  const before = agentsFile(p);
  for (const args of [['--unmeasured-cost', '1'], ['--continue', 'demo', '--unmeasured-cost', '1', '--raise-ceiling', '20'],
    ['--continue', 'demo', '--unmeasured-cost', '1', '--adaptive'], ['--continue', 'demo', '--unmeasured-cost', 'unlimited'],
    ['--continue', 'demo', '--unmeasured-cost', '0'], ['--continue', 'demo', '--unmeasured-cost', '0.001']]) {
    const child = spawnSync(process.execPath, [cli, 'factory', 'prompt', '--json', ...args], { cwd: p.cwd, env: p.env, encoding: 'utf8', timeout: 90000 });
    assert.equal(child.status, 1, args.join(' '));
    assert.equal(child.stdout, '', args.join(' '));
  }
  assert.equal(agentsFile(p), before);
  assert.deepEqual(p.calls(), reviewRound);
});
