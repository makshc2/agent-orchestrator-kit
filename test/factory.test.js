import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { factory, runKit } from '../scripts/factory.mjs';

const evidence = { change: 'demo', key: 'a'.repeat(16), evidenceId: 'b'.repeat(64), scope: 'full', reused: true };
const full = { status: 'PASS', ...evidence, log: 'PRIVATE' };
function success(step) {
  return { status: 0, stdout: JSON.stringify(step === 'verify' ? evidence : { change: 'demo', checks: [full] }) };
}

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
    return success(step);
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
  let receipt = evidence;
  let change = 'demo';
  const verify = (checks, code, ...args) => {
    const order = [];
    const result = factory(['verify', 'demo', ...args], cwd, (command, step, ...flags) => {
      if (command === 'hooks') order.push(step);
      if (step === 'verify') assert.ok(flags.includes('--json'));
      return { status: step === 'verify' ? code : 0, stdout: JSON.stringify(step === 'verify' ? receipt : { change, checks, token: 'PRIVATE' }) };
    });
    assert.deepEqual(order, ['bind', 'verify', 'report']);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
    return result;
  };
  const first = verify([full], 0, '--interventions', '0');
  assert.deepEqual([first.passed, first.interventions, first.retries], [true, 0, 0]);
  const second = verify([full], 0);
  assert.deepEqual([second.passed, second.interventions, second.attempts, second.retries], [true, null, 2, 1]);
  assert.deepEqual(second.evidence, evidence);
  assert.equal(verify([full], 1).passed, false);
  for (const checks of [undefined, [], [full, full], [{ ...full, key: 'c'.repeat(16) }],
    [{ ...full, evidenceId: 'd'.repeat(64) }], [{ ...full, scope: 'narrowed' }],
    ...['FAIL', 'SKIPPED', 'STALE', 'TIMEOUT', 'UNAVAILABLE'].map(status => [full, { status }])]) {
    assert.equal(verify(checks, 0).passed, false);
  }
  for (receipt of [null, {}, { ...evidence, scope: 'narrowed' }, { ...evidence, change: 'other' }]) {
    assert.equal(verify([full], 0).passed, false);
  }
  receipt = evidence;
  change = 'other';
  assert.equal(verify([full], 0).passed, false);
});

test('only a completed test and one current matching full FAIL can reach the reserving workflow', t => {
  const { cwd, start, put } = fixture(t);
  start();
  const sha = text => createHash('sha256').update(text).digest('hex');
  const command = 'node PRIVATE.cjs';
  const config = join(cwd, '.agents/orchestrator.yaml');
  writeFileSync(config, 'verifier:\n  test_command: ' + command + '\n');
  writeFileSync(join(cwd, 'red.cjs'), 'test\n');
  const cases = [{ check: sha('case'), path: 'red.cjs', line: 1 }];
  const key = 'a'.repeat(16);
  const inputDigest = sha('current');
  const baseDigest = sha(command);
  const failure = { key, status: 'FAIL', scope: 'full', outcome: 'failed', accepted: false };
  const report = { change: 'demo', inputDigest, checks: [failure], reportFingerprint: sha('report') };
  const foreign = sha('foreign');
  function run({ proof, hook, snapshot, raw, drift } = {}) {
    let received;
    const result = factory(['verify', 'demo'], cwd, (_, step, ...args) => {
      if (step === 'verify') {
        const sessionDigest = sha(args[args.indexOf('--session') + 1]);
        const payload = {
          change: 'demo', key, sessionDigest, mode: 'full', baseDigest, actualDigest: baseDigest,
          inputDigest, postDigest: inputDigest, status: 'failed', spawned: true, closed: true, error: false,
          exitCode: 1, signal: null, timedOut: false, reused: false, unstable: false, cases, ...proof,
        };
        if (drift) put('review', 'Verdict: REQUEST CHANGES');
        return { status: 0, output: [null, '', '', raw ?? JSON.stringify(payload)], ...hook };
      }
      return { status: 0, stdout: JSON.stringify({ ...report, ...snapshot }) };
    }, evidence => { received = evidence; });
    assert.equal(result.passed, false);
    const saved = readFileSync(join(cwd, '.agents/factory/demo.json'), 'utf8');
    assert.deepEqual(JSON.parse(saved), result);
    for (const privateField of ['PRIVATE', 'sessionDigest', 'red.cjs', cases[0].check, report.reportFingerprint]) {
      assert.ok(!saved.includes(privateField));
    }
    return received;
  }
  assert.deepEqual(run(), { cases, reportFingerprint: report.reportFingerprint });
  for (const proof of [
    { change: 'other' }, { sessionDigest: foreign }, { key: 'b'.repeat(16) }, { mode: 'narrowed' },
    { baseDigest: foreign }, { actualDigest: foreign }, { inputDigest: foreign }, { postDigest: foreign },
    { status: 'timeout' }, { spawned: false }, { closed: false }, { error: true },
    { exitCode: 0 }, { exitCode: null }, { exitCode: 143 }, { signal: 'SIGTERM' }, { timedOut: true }, { reused: true },
    { unstable: true }, { spawned: false, closed: false, error: true, exitCode: 1 },
    { cases: [] }, { cases: Array(17).fill(cases[0]) }, { cases: [{ ...cases[0], line: 0 }] },
    { cases: [{ ...cases[0], path: 'missing.cjs' }] }, { cases: [{ ...cases[0], title: 'PRIVATE' }] },
  ]) assert.equal(run({ proof }), undefined, JSON.stringify(proof));
  for (const check of [
    { status: 'STALE' }, { status: 'SKIPPED' }, { status: 'UNAVAILABLE' }, { status: 'TIMEOUT' },
    { scope: 'narrowed' }, { outcome: 'accepted-preexisting-failure' }, { accepted: true }, { accepted: undefined },
  ]) assert.equal(run({ snapshot: { checks: [{ ...failure, ...check }] } }), undefined);
  for (const snapshot of [
    { change: 'other' }, { checks: [] }, { checks: [failure, failure] },
    { inputDigest: foreign }, { reportFingerprint: undefined },
  ]) assert.equal(run({ snapshot }), undefined);
  for (const hook of [{ status: 1 }, { error: 'spawn' }, { signal: 'SIGKILL' }, { output: [] }]) {
    assert.equal(run({ hook }), undefined);
  }
  for (const raw of ['', '{', 'a'.repeat(8193)]) assert.equal(run({ raw }), undefined);
  writeFileSync(config, 'verifier:\n  test_command: different\n');
  assert.equal(run(), undefined);
  writeFileSync(config, 'verifier:\n  test_command: ' + command + '\n');
  assert.equal(run({ drift: true }), undefined);
});

function verifyPassing(cwd, onStep = () => {}) {
  return factory(['verify', 'demo'], cwd, (_, step) => {
    onStep(step);
    return success(step);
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
