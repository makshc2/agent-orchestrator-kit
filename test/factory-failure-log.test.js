import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logFailure, readFailures } from '../scripts/factory-failure-log.mjs';
import { unacceptedSpecReview } from '../scripts/factory-task-budget.mjs';

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'failure-log-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = join(cwd, '.agents/factory/failures/demo.jsonl');
  const rows = () => readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return { cwd, file, rows };
}

test('a failure is kept privately with its reason, counters and a bounded excerpt', t => {
  const { cwd, file, rows } = project(t);
  logFailure(cwd, 'demo', { role: 'Reviewer', phase: 'spec-review', attempt: 1, reason: 'REVIEW_TASK_LINES', retry: true,
    exitCode: 0, tokens: 12, costMicros: 10000, excerpt: ' Looks\u0000 fine\n\noverall.\u202e ' + 'x'.repeat(4000) });
  logFailure(cwd, 'demo', { role: 'Architect', phase: 'analysis', slot: 3, reason: 'PERMISSION_DENIED', deniedTools: ['Glob', 'bad tool', 'Read'] });
  const [first, second] = rows();
  assert.match(first.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...first, at: undefined, excerpt: undefined }, { role: 'Reviewer', phase: 'spec-review', attempt: 1,
    reason: 'REVIEW_TASK_LINES', retry: true, exitCode: 0, tokens: 12, costMicros: 10000, at: undefined, excerpt: undefined });
  assert.ok(first.excerpt.startsWith('Looks fine overall.'));
  assert.ok(first.excerpt.length <= 1500);
  assert.doesNotMatch(first.excerpt, /[\u0000\u202e\n]/);
  assert.deepEqual([second.role, second.slot, second.deniedTools], ['Architect', 3, ['Glob', 'Read']]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(join(cwd, '.agents/factory/failures')).mode & 0o777, 0o700);
});

test('unknown or hostile fields are dropped and a log error never changes the outcome', t => {
  const { cwd, file, rows } = project(t);
  logFailure(cwd, 'demo', { role: 'Root', reason: 'not a code', tokens: -1, costMicros: 1.5, attempt: 'x', slot: NaN, extra: 'PRIVATE', exitCode: 'x' });
  assert.deepEqual({ ...rows()[0], at: undefined }, { reason: 'UNKNOWN', at: undefined });
  assert.doesNotMatch(readFileSync(file, 'utf8'), /PRIVATE/);
  for (const name of ['../escape', 'Upper', '', 'a/b', 'a b']) logFailure(cwd, name, { reason: 'ANY_REASON' });
  assert.ok(!existsSync(join(cwd, '.agents/factory/failures/escape.jsonl')));
  assert.equal(rows().length, 1);
  for (const entry of [undefined, null, 'text', 42]) assert.doesNotThrow(() => logFailure(cwd, 'demo', entry));
  assert.doesNotThrow(() => logFailure(join(cwd, 'missing/deeper/not-a-dir\u0000'), 'demo', { reason: 'ANY_REASON' }));
});

test('a linked store is never followed and the file stops growing at its cap', t => {
  const { cwd, file } = project(t);
  const elsewhere = mkdtempSync(join(tmpdir(), 'failure-target-'));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.agents/factory'), { recursive: true });
  symlinkSync(elsewhere, join(cwd, '.agents/factory/failures'));
  logFailure(cwd, 'demo', { reason: 'ANY_REASON' });
  assert.ok(!existsSync(join(elsewhere, 'demo.jsonl')));
  assert.deepEqual(readFailures(cwd, 'demo'), []);
  rmSync(join(cwd, '.agents/factory/failures'));
  logFailure(cwd, 'demo', { reason: 'ANY_REASON' });
  appendFileSync(file, 'x'.repeat(260 * 1024));
  logFailure(cwd, 'demo', { reason: 'LATE_REASON' });
  assert.ok(!readFileSync(file, 'utf8').includes('LATE_REASON'));
});

test('status rows leave the excerpt out, skip damaged lines and show only the latest', t => {
  const { cwd, file } = project(t);
  for (let i = 1; i <= 8; i++) logFailure(cwd, 'demo', { role: 'Reviewer', attempt: i, reason: 'REASON_' + i, excerpt: 'PRIVATE ' + i });
  appendFileSync(file, 'not json\n{"at":1,"reason":"BAD"}\n{"at":"x","reason":"lower"}\n');
  const rows = readFailures(cwd, 'demo');
  assert.deepEqual(rows.map(row => row.reason), ['REASON_4', 'REASON_5', 'REASON_6', 'REASON_7', 'REASON_8']);
  assert.ok(rows.every(row => !('excerpt' in row)));
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/);
  assert.deepEqual(readFailures(cwd, 'demo', 2).map(row => row.reason), ['REASON_7', 'REASON_8']);
  assert.deepEqual(readFailures(cwd, 'other'), []);
  assert.deepEqual(readFailures(cwd, '../demo'), []);
});

test('only a charged spec review that was never accepted may be asked for once more', () => {
  const stuck = () => ({
    phase: 'uncertain', reserved: 'Reviewer', specRounds: [2],
    byRole: { Architect: { attempts: 2 }, Implementer: { attempts: 0 }, Reviewer: { attempts: 1 } },
    taskBudget: { charges: [{ role: 'Architect' }, { role: 'Architect' }, { role: 'Reviewer' }] },
    usage: { tokens: 1000, costMicros: 326000 },
  });
  assert.equal(unacceptedSpecReview(stuck()), true);
  const without = key => { const run = stuck(); delete run[key]; return run; };
  const mutations = [
    run => ({ ...run, phase: 'budget' }), run => ({ ...run, reserved: 'Implementer' }), without('reserved'),
    run => ({ ...run, specRetry: 2 }), run => ({ ...run, phasePlan: [] }), run => ({ ...run, specRounds: [] }),
    run => ({ ...run, specRounds: [1] }), run => ({ ...run, specRounds: undefined }),
    run => ({ ...run, byRole: { ...run.byRole, Implementer: { attempts: 1 } } }),
    // The call has no recorded charge: it may have been paid, so it is never asked again.
    run => ({ ...run, taskBudget: { charges: run.taskBudget.charges.slice(1) } }),
    run => ({ ...run, taskBudget: undefined }),
    run => ({ ...run, usage: { tokens: null, costMicros: 1 } }), run => ({ ...run, usage: { tokens: 1, costMicros: null } }),
  ];
  for (const mutate of mutations) {
    const run = typeof mutate === 'function' ? mutate(stuck()) : mutate;
    assert.equal(unacceptedSpecReview(run), false, JSON.stringify(run));
  }
  assert.equal(unacceptedSpecReview(undefined), false);
  assert.equal(unacceptedSpecReview(null), false);
});

test('a concurrent-change row names the changed project paths, bounded and cleaned', t => {
  const { cwd, rows } = project(t);
  const many = Array.from({ length: 30 }, (_, n) => 'src/file-' + n + '.ts');
  logFailure(cwd, 'demo', { phase: 'verify', reason: 'CONCURRENT_CHANGE', paths: ['node_modules/.x/\u0000y.json', ...many, 7, '', 'a'.repeat(400)] });
  logFailure(cwd, 'demo', { phase: 'verify', reason: 'CONCURRENT_CHANGE', paths: 'not a list' });
  const [first, second] = rows();
  assert.equal(first.paths.length, 20);
  assert.equal(first.paths[0], 'node_modules/.x/ y.json');
  assert.ok(first.paths.every(path => path.length <= 200));
  assert.equal(second.paths, undefined);
  assert.deepEqual(readFailures(cwd, 'demo')[0].paths, first.paths);
});
