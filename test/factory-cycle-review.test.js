import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, failureRows, checkpointOf } from './fixtures/factory-cycle-project.js';

test('a code review asked again reuses the passing local check of the same code', t => {
  const p = project(t, 'code-checks');
  assert.equal(p.approve().phase, 'human-pr');
  // The first verify is the local project check, the last one the full verification. The check is not run twice.
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'verify', 'Reviewer', 'Reviewer', 'verify']);
  assert.match(p.outside('review-previous-1'), /Check 1 exit 0/);
  assert.equal(checkpointOf(p).checkHistory.length, 1);
});

test('a budget-only reviewer that never answers with a verdict is asked once more per round, then once per continue', t => {
  const p = project(t, 'code-always');
  const first = p.approve(1);
  assert.equal(first.phase, 'blocked');
  assert.equal(first.diagnostic.reason, 'INVALID_JSON');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer']);
  // Each continue is one new paid review attempt that ends with the reply reason; nothing is ever left reserved.
  for (let asked = 3; asked <= 8; asked++) {
    const next = p.resume(1);
    assert.equal(next.phase, 'blocked');
    assert.equal(next.diagnostic.reason, 'INVALID_JSON');
    assert.equal(p.calls().filter(call => call === 'Reviewer').length, asked);
    assert.equal(checkpointOf(p).phase, 'Reviewer');
    assert.equal(checkpointOf(p).reserved, undefined);
  }
  assert.deepEqual(checkpointOf(p).reviewFailures, Array(8).fill(1));
  assert.deepEqual(failureRows(p).map(row => row.reason), Array(8).fill('INVALID_JSON'));
  assert.deepEqual(failureRows(p).map(row => row.retry), [true, ...Array(7).fill(false)]);
});

test('reusing the spec reviewer session for code review blocks verification and preserves the open task', t => {
  const p = project(t, 'reuse');
  assert.equal(p.approve(1).phase, 'blocked');
  p.run(['verify', 'demo', '--reviewed'], undefined, 1);
  assert.equal(p.resume(1).phase, 'blocked');
  assert.match(p.read('tasks.md'), /- \[ \] 1\.2/);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer']);
});

test('code that keeps changing during its reviews is reviewed once more, then stops with the reason and verification pending', t => {
  const p = project(t, 'drift');
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'blocked');
  assert.equal(stopped.diagnostic.reason, 'CODE_CHANGED');
  assert.match(p.read('tasks.md'), /- \[ \] 1\.2/);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer']);
  assert.deepEqual(failureRows(p).map(row => [row.reason, row.retry]), [['CODE_CHANGED', true], ['CODE_CHANGED', false]]);
});

test('a fix made by hand during a code review is reviewed again instead of stopping the run', t => {
  const p = project(t, 'drift-once');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer', 'verify']);
  assert.match(readFileSync(join(p.cwd, 'hello.cjs'), 'utf8'), /changed during review/);
});

test('Strict repairs a rejected plan, a code finding and a confirmed test failure with fresh reviews', t => {
  const p = project(t, 'repair', 'Strict');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'plan', 'spec-review',
    'implement', 'Reviewer', 'implement', 'Reviewer', 'verify', 'implement', 'Reviewer', 'verify']);
  assert.deepEqual(result.usage, { tokens: 120, costMicros: 100000 });
  assert.match(p.read('review.md'), /APPROVE[\s\S]*Previous findings[\s\S]*Specify the exported string/);
  assert.equal(result.byRole.Reviewer.attempts, 5);
  assert.equal(p.run(['resume', 'demo']).attempts, 2);
});

test('a positive balance that cannot cover the previous reviewer cost pauses before another fix', t => {
  const p = project(t, 'reserve');
  const result = p.approve(1);
  assert.equal(result.phase, 'budget');
  assert.ok(result.usd.remainingUsd > 0);
  assert.equal(result.ceilingPause.reason, 'forecast');
  assert.equal(checkpointOf(p).budgetResume, 'Implementer');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer']);
});

test('an unchanged rejected revision cannot trigger another paid review', t => {
  const p = project(t, 'unchanged');
  const result = p.approve(1);
  assert.equal(result.phase, 'blocked');
  assert.match(result.message, /No progress/);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'implement']);
  assert.equal(p.resume(1).phase, 'blocked');
});

test('an alternating plan stops before reviewing an earlier rejected draft even with unlimited spend', t => {
  const p = project(t, 'plan-loop', 'Standard', { ceilingUsd: 'unlimited' });
  const calls = ['plan', 'spec-review', 'plan', 'spec-review', 'plan'];
  assert.match(p.approve(1).operator.operatorAction, /restored a rejected draft/);
  assert.equal(checkpointOf(p).stopReason, 'stalled');
  assert.equal(p.resume(1).phase, 'planning-blocked');
  assert.deepEqual(p.calls(), calls);
  p.put('openspec/changes/demo/design.md', 'Export the string "hello".');
  assert.equal(p.resume().phase, 'human-pr');
  assert.deepEqual(p.calls(), [...calls, 'spec-review', 'implement', 'Reviewer', 'verify']);
});

test('three identical local failures stop comment-only repairs and a hand edit restarts the checks', t => {
  const p = project(t, 'check-loop', 'Standard', { ceilingUsd: 'unlimited' });
  const calls = ['plan', 'spec-review', ...Array(3).fill(['implement', 'verify']).flat()];
  assert.match(p.approve(1).operator.operatorAction, /same project check failed three times/);
  const stopped = checkpointOf(p);
  assert.equal(stopped.stopReason, 'stalled');
  assert.equal(p.resume(1).phase, 'blocked');
  assert.deepEqual(checkpointOf(p), stopped);
  assert.deepEqual(p.calls(), calls);
  p.put('hello.cjs', 'module.exports = "hello"; // fixed manually\n');
  assert.equal(p.resume().phase, 'human-pr');
  assert.deepEqual(p.calls(), [...calls, 'verify', 'Reviewer', 'verify']);
});

test('different local failures reset the streak and passing checks clear it before review', t => {
  const p = project(t, 'check-vary');
  assert.equal(p.approve().phase, 'human-pr');
  const saved = checkpointOf(p);
  assert.deepEqual(saved.checkHistory.map(check => check.results.at(-1).exitCode), [1, 1, 2, 2, 0]);
  assert.equal(saved.checkStall, undefined);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', ...Array(5).fill('implement'), 'Reviewer', 'verify']);
});
