import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { factory, runKit } from '../scripts/factory.mjs';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'kit-factory-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'openspec/changes/demo');
  mkdirSync(join(dir, 'specs/a'), { recursive: true });
  const put = (file, text) => writeFileSync(join(dir, file + '.md'), text);
  for (const file of ['design', 'proposal', 'apply-notes', 'specs/a/spec']) put(file, file);
  put('tasks', '- [ ] 1.1 first\n- [ ] 1.2 second');
  put('review', 'Verdict: APPROVE\n');
  const start = () => factory(['start', 'demo'], cwd, () => ({ status: 0 }));
  return { cwd, put, start };
}

test('start refuses unsafe names, failed gates and missing or negative reviews', t => {
  const { cwd, start, put } = fixture(t);
  for (const name of ['../demo', 'a/b', '-a', 'archive', 'A']) {
    assert.throws(() => factory(['start', name], cwd), /Invalid change/);
  }
  for (const gate of ['--review', '--review-md']) {
    assert.throws(() => factory(['start', 'demo'], cwd, (_, flag) => ({ status: Number(flag === gate) })), /Failed gate/);
  }
  put('review', 'Verdict: REQUEST CHANGES');
  assert.throws(start, /APPROVE required/);
  rmSync(join(cwd, 'openspec/changes/demo/review.md'));
  assert.throws(start);
  assert.equal(existsSync(join(cwd, '.agents/factory/demo.json')), false);
});

test('start preserves matching state across task ticks', t => {
  const { start, put } = fixture(t);
  const initial = start();
  assert.equal(initial.attempts, 0);
  put('tasks', '- [x] 1.1 first\n- [ ] 1.2 second');
  assert.deepEqual(start(), initial);
});

test('bind first tab task', t => {
  const { cwd, start, put } = fixture(t);
  put('tasks', '- [ ] 1.1\tfirst\n- [ ] 1.2 second');
  start();
  const bindings = [];
  factory(['verify', 'demo'], cwd, (command, step, ...args) => {
    if (command === 'hooks' && step === 'bind') bindings.push(args.slice(-2));
    return { status: 0, stdout: JSON.stringify({ checks: [{ status: 'PASS', scope: 'full' }] }) };
  });
  assert.deepEqual(bindings, [['--task', '1.1']]);
});

test('tab tick stability', t => {
  const { start, put } = fixture(t);
  const tasks = '- [ ] 1.1\tfirst\n- [ ] 1.2 second';
  put('tasks', tasks);
  const initial = start();
  for (const tick of ['x', 'X']) {
    put('tasks', tasks.replace('[ ]', `[${tick}]`));
    assert.deepEqual(start(), initial);
  }
});

test('tab wording drift', t => {
  const { cwd, start, put } = fixture(t);
  put('tasks', '- [ ] 1.1\tfirst');
  start();
  for (const edit of ['- [ ] 1.1\tchanged', '- [ ] 1.1 first']) {
    put('tasks', edit);
    assert.throws(() => factory(['verify', 'demo'], cwd, command => {
      assert.equal(command, 'gate-check');
      return { status: 0 };
    }), /Matching reviewed start required/);
  }
});

test('verify rejects missing start, changed plans and invalid counts before hooks', t => {
  const { cwd, start, put } = fixture(t);
  const verify = (...args) => factory(['verify', 'demo', ...args], cwd, command => {
    assert.equal(command, 'gate-check');
    return { status: 0 };
  });
  assert.throws(verify, /Matching reviewed start/);
  start();
  for (const n of ['-1', '1.5', '9007199254740992']) {
    assert.throws(() => verify('--interventions', n), /Expected/);
  }
  put('tasks', '- [ ] 1.1 changed');
  assert.throws(verify, /Matching reviewed start/);
  start();
  put('specs/a/spec', 'new requirement');
  assert.throws(verify, /Matching reviewed start/);
});

test('only current full evidence passes and attempts include cached calls', t => {
  const { cwd, start } = fixture(t);
  start();
  const full = { status: 'PASS', scope: 'full', log: 'PRIVATE' };
  const verify = (checks, code, ...args) => {
    const order = [];
    const result = factory(['verify', 'demo', ...args], cwd, (command, step) => {
      if (command === 'hooks') order.push(step);
      return { status: step === 'verify' ? code : 0, stdout: JSON.stringify({ checks, token: 'PRIVATE' }) };
    });
    assert.deepEqual(order, ['bind', 'verify', 'report']);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
    return result;
  };
  const first = verify([full], 0, '--interventions', '0');
  assert.deepEqual([first.passed, first.interventions, first.retries], [true, 0, 0]);
  const second = verify([full], 0);
  assert.deepEqual([second.passed, second.interventions, second.attempts, second.retries], [true, null, 2, 1]);
  assert.equal(verify([full], 1).passed, false);
  for (const checks of [undefined, [], [{ ...full, scope: 'narrowed' }],
    ...['FAIL', 'SKIPPED', 'STALE', 'TIMEOUT'].map(status => [full, { status }])]) {
    assert.equal(verify(checks, 0).passed, false);
  }
});

function verifyPassing(cwd, onStep = () => {}) {
  return factory(['verify', 'demo'], cwd, (_, step) => {
    onStep(step);
    return { status: 0, stdout: JSON.stringify({ checks: [{ status: 'PASS', scope: 'full' }] }) };
  });
}

test('formatted approval follows the schema for start and verify', t => {
  const { cwd, put, start } = fixture(t);
  for (const verdict of ['**Verdict:** APPROVE', '## Verdict: APPROVE', 'Verdict: aPpRoVe with notes']) {
    put('review', verdict);
    start();
    assert.equal(verifyPassing(cwd).passed, true);
  }
  for (const verdict of ['Verdict: REQUEST CHANGES', 'Verdict: APPROVE\n**Verdict:** APPROVE', 'no verdict']) {
    put('review', verdict);
    assert.throws(start, /APPROVE required/);
  }
});

test('bind drift overrides full PASS and retains the attempt for retry', t => {
  const { cwd, put, start } = fixture(t);
  const initial = start();
  const result = verifyPassing(cwd, step => {
    if (step === 'bind') put('tasks', '- [ ] 1.1 changed');
  });
  assert.equal(result.passed, false);
  assert.equal(result.planDrift, true);
  assert.equal(result.digest, initial.digest);
  assert.equal(result.startedAt, initial.startedAt);
  assert.equal(result.attempts, 1);
  assert.deepEqual(result.checks, [{ status: 'PASS', scope: 'full' }]);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, '.agents/factory/demo.json'), 'utf8')), result);
  put('tasks', '- [ ] 1.1 first\n- [ ] 1.2 second');
  const retry = verifyPassing(cwd, step => {
    if (step === 'report') put('tasks', '- [x] 1.1 first\n- [ ] 1.2 second');
  });
  assert.deepEqual([retry.passed, retry.planDrift, retry.retries], [true, false, 1]);
});

test('missing spec after report fails safely and counts the attempt', t => {
  const { cwd, start } = fixture(t);
  start();
  const result = verifyPassing(cwd, step => {
    if (step === 'report') rmSync(join(cwd, 'openspec/changes/demo/specs/a/spec.md'));
  });
  assert.deepEqual([result.passed, result.planDrift, result.attempts], [false, true, 1]);
  assert.ok(!JSON.stringify(result).includes(cwd));
});

test('nested kit command uses the package entrypoint in the supplied directory', t => {
  const { cwd } = fixture(t);
  const result = runKit(cwd, 'gate-check', '--review-md', 'demo');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Previous findings/);
});
