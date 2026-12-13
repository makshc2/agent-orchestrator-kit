import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workflow } from '../scripts/factory-workflow.mjs';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'workflow-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const input = join(cwd, 'ticket.json');
  const checkpoint = join(cwd, '.agents/factory/workflows/demo.json');
  const deps = { cwd };
  const invoke = (action, ...args) => workflow([action, 'demo', ...args], deps);
  function intake(patch = {}) {
    writeFileSync(input, JSON.stringify({
      ticket: 'KIT-1', files: 3, quick: true, local: true, knownCheck: true, highRisk: false, ...patch,
    }));
    return invoke('intake', input);
  }
  return { cwd, checkpoint, intake, invoke, deps };
}

test('intake rejects invalid identity, paths, flags, counts and budget', t => {
  const { intake, cwd } = fixture(t);
  for (const patch of [{ ticket: ' ' }, { ticket: undefined }, { files: 0 }, { files: 1.5 },
    { quick: 'true' }, { knownCheck: null }, { highRisk: undefined }, { budget: 0 }, { budget: 2 ** 54 }]) {
    assert.throws(() => intake(patch), /Invalid/);
  }
  for (const name of ['../demo', 'archive', 'bad--name', 'a'.repeat(101)]) {
    assert.throws(() => workflow(['intake', name, 'x'], { cwd }), /Invalid name/);
  }
});

test('intake is private, idempotent and only escalates', t => {
  const { intake, checkpoint } = fixture(t);
  const first = intake({ budget: 3 });
  assert.equal(first.tier, 'Quick');
  assert.equal(first.next, '/opsx:quick demo');
  assert.deepEqual(intake(), first);
  assert.equal(statSync(checkpoint).mode & 0o077, 0);
  assert.throws(() => intake({ ticket: 'other' }), /identity/);
  assert.throws(() => intake({ budget: 4 }), /budget/);
  assert.equal(intake({ files: 4 }).next, '/opsx:propose demo');
  assert.equal(intake().tier, 'Standard');
  assert.equal(intake({ highRisk: true }).tier, 'Strict');
  assert.equal(intake().tier, 'Strict');
  assert.equal(JSON.parse(readFileSync(checkpoint)).identity, 'ticket:KIT-1');
});

test('each Quick prerequisite is mandatory and description stays out of output', t => {
  for (const key of ['quick', 'local', 'knownCheck']) {
    const { intake } = fixture(t);
    const result = intake({ [key]: false, ticket: undefined, description: 'PRIVATE' });
    assert.equal(result.tier, 'Standard');
    assert.equal(result.budget, 2);
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  }
});

const pass = [{ status: 'PASS', scope: 'full' }];

function conductor(t, patch = { quick: false }) {
  const f = fixture(t);
  f.intake(patch);
  const change = join(f.cwd, 'openspec/changes/demo');
  mkdirSync(change, { recursive: true });
  const tasks = text => writeFileSync(join(change, 'tasks.md'), text);
  tasks('- [ ] 1.1 implement');
  const record = { digest: 'approved', startedAt: 1, attempts: 0 };
  const options = { calls: 0, checks: pass, passed: true };
  function persist() {
    writeFileSync(join(f.cwd, '.agents/factory/demo.json'), JSON.stringify(record));
  }
  f.deps.report = () => options.checks;
  f.deps.execute = ([action, name]) => {
    assert.equal(name, 'demo');
    if (action === 'start') {
      if (options.block) throw Error('review blocked');
    } else {
      assert.equal(action, 'verify');
      options.calls++;
      if (options.interrupt === 'before') throw Error('interrupted before');
      record.attempts++;
      record.passed = options.passed;
    }
    persist();
    if (options.interrupt === 'after') throw Error('interrupted after');
    return record;
  };
  return { ...f, tasks, options, record, persist };
}

test('Quick delegates and needs completed active tasks and fresh full evidence', t => {
  const { invoke, tasks, options } = conductor(t, {});
  assert.throws(() => invoke('verify'), /Quick/);
  assert.equal(invoke('resume').phase, 'quick');
  tasks('- [x] 1.1 done\n- [ ]\t1.2 pending');
  assert.equal(invoke('resume').phase, 'quick');
  tasks('- [x] 1.1 done');
  assert.equal(invoke('resume').phase, 'human-pr');
  for (const checks of [[], [{ status: 'PASS', scope: 'narrowed' }], [...pass, { status: 'FAIL' }]]) {
    options.checks = checks;
    assert.equal(invoke('resume').phase, 'quick');
  }
  tasks('');
  options.checks = pass;
  assert.equal(invoke('resume').phase, 'quick');
  assert.equal(options.calls, 0);
});

test('reviewed start is mandatory and Strict requires independent review for every launch', t => {
  const { invoke, options } = conductor(t, { highRisk: true });
  options.block = true;
  assert.throws(() => invoke('start'), /blocked/);
  assert.throws(() => invoke('verify', '--reviewed'), /start/);
  options.block = false;
  assert.equal(invoke('start').phase, 'apply');
  assert.throws(() => invoke('verify'), /independent/);
  options.passed = false;
  assert.equal(invoke('verify', '--reviewed').phase, 'failed');
  assert.throws(() => invoke('verify'), /independent/);
  assert.equal(options.calls, 1);
  assert.equal(invoke('verify', '--reviewed').failed, true);
  assert.equal(invoke('verify', '--reviewed').phase, 'exhausted');
  assert.equal(options.calls, 2);
});

test('success is reused only on the same factory attempt with fresh evidence and completed tasks', t => {
  const { invoke, tasks, options, record, persist } = conductor(t);
  invoke('start');
  assert.equal(invoke('verify').phase, 'verified');
  assert.equal(invoke('verify').phase, 'verified');
  tasks('- [x] 1.1 done');
  assert.equal(invoke('resume').phase, 'human-pr');
  options.checks = [{ status: 'STALE', scope: 'full' }];
  assert.equal(invoke('resume').phase, 'inspect');
  tasks('- [ ] 1.1 implement');
  options.checks = pass;
  assert.equal(invoke('verify').attempts, 2);
  record.startedAt++;
  persist();
  assert.equal(invoke('resume').phase, 'inspect');
  assert.equal(invoke('start').phase, 'exhausted');
  assert.equal(options.calls, 2);
});

test('promotion clears success but preserves spent attempts', t => {
  const { intake, invoke, options } = conductor(t);
  invoke('start');
  invoke('verify');
  const promoted = intake({ highRisk: true });
  assert.equal(promoted.phase, 'proposal');
  assert.equal(promoted.attempts, 1);
  assert.equal(invoke('start').phase, 'apply');
  assert.throws(() => invoke('verify'), /independent/);
  assert.equal(invoke('verify', '--reviewed').attempts, 2);
  assert.equal(options.calls, 2);
});

test('interruption before persistence charges the budget without automatic replay', t => {
  const { invoke, options } = conductor(t);
  invoke('start');
  options.interrupt = 'before';
  assert.throws(() => invoke('verify'), /interrupted/);
  assert.equal(invoke('resume').phase, 'inspect');
  assert.equal(invoke('resume').attempts, 1);
  assert.equal(options.calls, 1);
  options.interrupt = null;
  assert.equal(invoke('verify').attempts, 2);
});

test('interruption after persistence recovers only the exact next successful fresh attempt', t => {
  for (const mode of ['fresh', 'stale', 'different', 'failed', 'later']) {
    const { invoke, options, record, persist } = conductor(t);
    invoke('start');
    options.interrupt = 'after';
    assert.throws(() => invoke('verify'), /interrupted/);
    if (mode === 'stale') options.checks = [];
    if (mode === 'different') record.digest = 'another';
    if (mode === 'failed') record.passed = false;
    if (mode === 'later') record.attempts++;
    persist();
    assert.equal(invoke('resume').phase, mode === 'fresh' ? 'verified' : 'inspect');
    assert.equal(options.calls, 1);
  }
});

test('last reservation cannot be retried but can still be reconciled', t => {
  const { invoke, options, record, persist } = conductor(t, { quick: false, budget: 1 });
  invoke('start');
  options.interrupt = 'before';
  assert.throws(() => invoke('verify'), /interrupted/);
  assert.equal(invoke('resume').phase, 'exhausted');
  assert.equal(invoke('verify').phase, 'exhausted');
  record.attempts = 1;
  record.passed = true;
  persist();
  assert.equal(invoke('resume').phase, 'verified');
  assert.equal(options.calls, 1);
});

test('relative intake and default start use the consumer context', t => {
  const { cwd, deps, intake } = fixture(t);
  intake({ quick: false });
  const result = workflow(['intake', 'demo', 'ticket.json'], deps);
  assert.equal(result.phase, 'proposal');
  assert.equal(result.next, '/opsx:propose demo');
  assert.throws(() => workflow(['start', 'demo'], { cwd }), /Failed gate/);
});
