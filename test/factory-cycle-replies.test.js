import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, failureRows, checkpointOf } from './fixtures/factory-cycle-project.js';

test('a spec review reply that cannot be recorded is asked for once more and its reason is kept', t => {
  for (const [scenario, reason, words] of [['spec-retry', 'REVIEW_TASK_LINES', /PRIVATE_REVIEW/], ['spec-prose', 'INVALID_JSON', /PRIVATE_PROSE/]]) {
    const p = project(t, scenario);
    const result = p.approve();
    assert.equal(result.phase, 'human-pr', scenario);
    assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review', 'implement', 'Reviewer', 'verify'], scenario);
    assert.match(p.outside('spec-previous-1'), /previous reply could not be accepted.*N\.N \| ✓ \| reason/s, scenario);
    assert.match(p.read('review.md'), /APPROVE/);
    assert.deepEqual(result.usage, { tokens: 60, costMicros: 50000 }, scenario);
    assert.equal(result.byRole.Reviewer.attempts, 3, scenario);
    // The reason and the reviewer's own words are on record, privately. Nothing a chat reads carries them.
    const [row, ...rest] = failureRows(p);
    assert.deepEqual(rest, [], scenario);
    assert.equal(row.reason, reason, scenario);
    assert.equal(row.role, 'Reviewer');
    assert.equal(row.phase, 'spec-review');
    assert.equal(row.retry, true);
    assert.deepEqual([row.tokens, row.costMicros], [12, 10000]);
    assert.match(row.excerpt, words, scenario);
    // Why a reply was refused is counted, not quoted: a number of lines and the first task that is wrong.
    assert.equal(row.note, scenario === 'spec-retry' ? '0 of 2 task lines; the reply ends before task 1.1' : undefined, scenario);
    assert.equal(statSync(join(p.cwd, '.agents/factory/failures/demo.jsonl')).mode & 0o077, 0);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/, scenario);
    const status = p.run(['status', 'demo', '--json']);
    assert.deepEqual(status.failures.map(({ reason, retry }) => ({ reason, retry })), [{ reason, retry: true }], scenario);
    assert.doesNotMatch(JSON.stringify(status), /PRIVATE_/, scenario);
  }
});

for (const stop of [false, true]) {
  test('each new automatic plan revision gets its own retry and ' + (stop ? 'two invalid replies still stop it' : 'the final review can pass'), t => {
    const p = project(t, stop ? 'spec-revisions-stop' : 'spec-revisions');
    const phase = stop ? 'planning-blocked' : 'human-pr';
    const exit = stop ? 1 : 0;
    assert.equal(p.approve(exit).phase, phase);
    const state = checkpointOf(p);
    assert.deepEqual(state.specRounds, [1, 1, 2, 2, 3, 3]);
    const failures = stop ? [1, 3, 5, 6] : [1, 3, 5];
    assert.deepEqual(state.specFailures.map(row => row.attempt), failures);
    assert.deepEqual(failureRows(p).map(row => row.retry), failures.map(n => n !== 6));
    const calls = p.calls();
    assert.equal(calls.filter(role => role === 'spec-review').length, 6);
    assert.equal(state.taskBudget.calls.length, stop ? 9 : 11);
    for (const index of [1, 3, 5]) assert.match(p.outside('spec-previous-' + index), /previous reply could not be accepted/);
    assert.equal(p.resume(exit).phase, phase);
    assert.deepEqual(p.calls(), calls);
  });
}

test('two unusable spec review replies stop the run with the reason instead of an uncertain call, and a changed bound file is refused', t => {
  const p = project(t, 'spec-retry-twice');
  const result = p.approve(1);
  assert.equal(result.phase, 'planning-blocked');
  assert.equal(result.diagnostic.reason, 'REVIEW_TASK_LINES');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|uncertain/);
  assert.deepEqual(failureRows(p).map(row => [row.reason, row.retry]), [['REVIEW_TASK_LINES', true], ['REVIEW_TASK_LINES', false]]);
  // Both calls are paid and on record; nothing stays reserved and nothing is replayed.
  const checkpoint = JSON.parse(readFileSync(join(p.cwd, '.agents/factory/agents/demo.json'), 'utf8'));
  assert.equal(checkpoint.phase, 'planning-blocked');
  assert.equal(checkpoint.reserved, undefined);
  assert.equal(checkpoint.byRole.Reviewer.attempts, 2);
  assert.deepEqual(result.usage, { tokens: 36, costMicros: 30000 });
  assert.equal(p.resume(1).phase, 'planning-blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
  // The installed release is refused when a file bound to the task changed, with the likely cause, and the refusal is logged.
  const map = join(p.cwd, '.agents/factory/prompts/demo/providers.json');
  writeFileSync(map, readFileSync(map, 'utf8') + '\n');
  const refused = p.resume(1);
  assert.equal(refused.phase, 'blocked');
  assert.equal(refused.reason, 'BINDING_CHANGED');
  assert.match(refused.next, /installed Factory release changed.*start a new one/s);
  assert.equal(refused.operator.operatorAction, refused.next);
  assert.equal(refused.message, refused.next);
  assert.deepEqual(failureRows(p).map(row => row.reason).slice(-1), ['BINDING_CHANGED']);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
});

test('a code review reply that is no verdict is asked for once more and its reason is kept', t => {
  for (const [scenario, reason, words] of [['code-prose', 'INVALID_JSON', /PRIVATE_PROSE/], ['code-verdict', 'INVALID_VERDICT', undefined]]) {
    const p = project(t, scenario);
    const result = p.approve();
    assert.equal(result.phase, 'human-pr', scenario);
    assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer', 'verify'], scenario);
    assert.match(p.outside('review-previous-1'), /previous review reply could not be accepted.*a summary and a verdict/s, scenario);
    assert.deepEqual(result.usage, { tokens: 60, costMicros: 50000 }, scenario);
    // One spec review, one failed code review and the review that counts.
    assert.equal(result.byRole.Reviewer.attempts, 3, scenario);
    assert.deepEqual(checkpointOf(p).reviewFailures, [1], scenario);
    assert.equal(checkpointOf(p).reserved, undefined, scenario);
    assert.match(p.read('tasks.md'), /- \[x\] 1\.1[\s\S]*- \[x\] 1\.2/, scenario);
    const [row, ...rest] = failureRows(p);
    assert.deepEqual(rest, [], scenario);
    assert.equal(row.role, 'Reviewer', scenario);
    assert.equal(row.phase, 'review', scenario);
    assert.equal(row.retry, true, scenario);
    assert.equal(row.attempt, 1, scenario);
    assert.deepEqual([row.tokens, row.costMicros], [12, 10000], scenario);
    if (reason) assert.equal(row.reason, reason, scenario);
    if (words) assert.match(row.excerpt, words, scenario);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|uncertain/, scenario);
    const status = p.run(['status', 'demo', '--json']);
    assert.deepEqual(status.failures.map(item => item.retry), [true], scenario);
    assert.doesNotMatch(JSON.stringify(status), /PRIVATE_/, scenario);
  }
});

test('two unusable code review replies stop the run at the review and the same command asks again', t => {
  const p = project(t, 'code-twice');
  const result = p.approve(1);
  assert.equal(result.phase, 'blocked');
  assert.equal(result.diagnostic.reason, 'INVALID_JSON');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|uncertain/);
  assert.deepEqual(failureRows(p).map(row => [row.reason, row.retry]), [['INVALID_JSON', true], ['INVALID_JSON', false]]);
  // Both calls are paid and on record. Nothing stays reserved and the review is not marked as done.
  const stopped = checkpointOf(p);
  assert.equal(stopped.phase, 'Reviewer');
  assert.equal(stopped.reserved, undefined);
  assert.deepEqual(stopped.reviewFailures, [1, 1]);
  assert.equal(stopped.byRole.Reviewer.attempts, 3);
  assert.deepEqual(result.usage, { tokens: 60, costMicros: 50000 });
  const status = p.run(['status', 'demo', '--json']);
  assert.equal(status.operator.phase, 'agents:Reviewer');
  assert.equal(status.operator.running, false);
  assert.match(status.operator.operatorAction, /factory prompt --continue demo/);
  assert.deepEqual(status.failures.map(row => row.reason), ['INVALID_JSON', 'INVALID_JSON']);
  // The operator asks again with the same command: the third answer is a verdict and the cycle goes on.
  const done = p.resume();
  assert.equal(done.phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer', 'Reviewer', 'verify']);
  assert.deepEqual(done.usage, { tokens: 72, costMicros: 60000 });
  assert.deepEqual(checkpointOf(p).reviewFailures, [1, 1]);
});
