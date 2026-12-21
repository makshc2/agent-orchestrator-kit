import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { factory, readPlan } from '../scripts/factory.mjs';
import { recordQuickCall, workflow } from '../scripts/factory-workflow.mjs';
import { phasePlanFor, phaseCharge, phaseRow } from '../scripts/factory-phase-models.mjs';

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

test('Only the private Strict prompt can carry a validated analysis decision', t => {
  const { intake, checkpoint, deps } = fixture(t);
  const decision = { answer: 'yes', offerDigest: 'a'.repeat(64) };
  const limits = { repairs: 1, costMicros: 100 };
  const base = { tokens: 200, timeMs: 500, repairs: 1, verify: 2 };
  const executors = { Architect: 'claude', Implementer: 'codex', Reviewer: 'claude' };
  const taskBudget = { profile: { Standard: base, Strict: base, executors }, global: base };
  deps.prompt = { limits, analysisDecision: decision };
  assert.throws(() => intake({ taskBudget, tier: 'Strict' }), /Invalid taskBudget/);
  for (const patch of [{ answer: 'no' }, { offerDigest: '' }, { stale: true }]) {
    deps.prompt.analysisDecision = { ...decision, ...patch };
    assert.throws(() => intake({ taskBudget, highRisk: true }), /Invalid taskBudget/);
  }
  assert.equal(existsSync(checkpoint), false);
  delete deps.prompt;
  intake({ taskBudget, highRisk: true, prompt: { limits, analysisDecision: decision } });
  assert.equal(JSON.parse(readFileSync(checkpoint)).prompt, undefined);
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

const evidence = { change: 'demo', key: 'a'.repeat(16), evidenceId: 'b'.repeat(64), scope: 'full', reused: true };
const pass = [{ status: 'PASS', ...evidence }];

function conductor(t, patch = { quick: false }) {
  const f = fixture(t);
  f.intake(patch);
  const change = join(f.cwd, 'openspec/changes/demo');
  mkdirSync(change, { recursive: true });
  const tasks = text => writeFileSync(join(change, 'tasks.md'), text);
  tasks('- [ ] 1.1 implement');
  mkdirSync(join(change, 'specs/demo'), { recursive: true });
  for (const file of ['design', 'proposal', 'apply-notes', 'specs/demo/spec']) writeFileSync(join(change, file + '.md'), file);
  writeFileSync(join(change, 'review.md'), 'Verdict: APPROVE');
  const record = { digest: readPlan(change).digest, startedAt: 1, attempts: 0, planDrift: false, evidence };
  const options = { calls: 0, checks: pass, passed: true };
  function persist() {
    writeFileSync(join(f.cwd, '.agents/factory/demo.json'), JSON.stringify(record));
  }
  f.deps.report = () => ({ change: 'demo', checks: options.checks });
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

test('Quick status checks current full evidence and task completion without rewriting the workflow', t => {
  const { cwd, intake, checkpoint } = fixture(t);
  const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
  const env = { ...process.env, HOME: join(cwd, 'home') };
  delete env.NODE_TEST_CONTEXT;
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8' });
  const status = (...args) => JSON.parse(run('factory', 'status', ...args, '--json'));
  execFileSync('git', ['init', '-q'], { cwd });
  intake();
  const dir = join(cwd, 'openspec/changes/demo');
  mkdirSync(dir, { recursive: true });
  const tasks = join(dir, 'tasks.md');
  writeFileSync(join(cwd, '.agents/orchestrator.yaml'), 'verifier:\n  test_command: node greeting.cjs\n');
  writeFileSync(join(cwd, '.gitignore'), '.agents/factory/\nhome/\n');
  writeFileSync(tasks, '- [ ] 1.1 Greet\n');
  const hooks = (action, ...args) => run('hooks', action, '--change', 'demo', '--session', 'quick-evidence', ...args);
  hooks('bind', '--role', 'implementer', '--task', '1.1');
  const file = join(cwd, 'greeting.cjs');
  writeFileSync(file, 'console.log("hello")');
  writeFileSync(tasks, '- [x] 1.1 Greet\n');
  assert.equal(JSON.parse(hooks('verify', '--json')).scope, 'full');
  assert.equal(JSON.parse(run('factory', 'resume', 'demo')).phase, 'human-pr');
  const before = readFileSync(checkpoint, 'utf8');
  assert.equal(status('demo').workflow.phase, 'human-pr');
  writeFileSync(file, 'process.exit(1)');
  for (const args of [['demo'], ['demo', '--live'], []]) {
    assert.equal(status(...args).workflow.phase, 'quick');
  }
  writeFileSync(file, 'console.log("hello")');
  assert.equal(status('demo').workflow.phase, 'human-pr');
  writeFileSync(tasks, '- [ ] 1.1 Greet\n');
  assert.equal(status('demo').workflow.phase, 'quick');
  rmSync(tasks);
  assert.equal(status('demo').workflow.phase, 'quick');
  mkdirSync(tasks);
  assert.equal(status('demo').workflow.phase, 'quick');
  assert.equal(readFileSync(checkpoint, 'utf8'), before);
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
  tasks('- [x] 1.1 implement');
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

test('resume refuses replaced evidence, incomplete records and plan changes without another attempt', t => {
  for (const interrupted of [false, true]) {
    for (const mode of ['replacement', 'legacy', 'plan', 'partial']) {
      const { invoke, tasks, options, record, persist } = conductor(t);
      invoke('start');
      if (interrupted) {
        options.interrupt = 'after';
        assert.throws(() => invoke('verify'), /interrupted/);
      } else assert.equal(invoke('verify').phase, 'verified');
      if (mode === 'replacement') options.checks = [{ ...pass[0], evidenceId: 'c'.repeat(64) }];
      if (mode === 'partial') options.checks = [{ ...pass[0], scope: 'narrowed' }];
      if (mode === 'legacy') delete record.evidence;
      if (mode === 'plan') tasks('- [ ] 1.1 changed');
      persist();
      const resumed = invoke('resume');
      assert.deepEqual([resumed.phase, resumed.attempts, options.calls], [interrupted ? 'inspect' : 'retry', 1, 1]);
    }
  }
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

test('only the exact reviewed run and persisted next absolute attempt can record a failed check', t => {
  for (const mismatch of ['none', 'plan', 'drift', 'run', 'start', 'attempt', 'result', 'reservation', 'invalid', 'interrupted']) {
    const { cwd, deps, record, checkpoint, invoke, options, persist } = conductor(t);
    execFileSync('git', ['init', '-q'], { cwd });
    writeFileSync(join(cwd, '.gitignore'), '.agents/factory/\n');
    const dir = join(cwd, 'openspec/changes/demo');
    Object.assign(record, { digest: readPlan(dir).digest, attempts: mismatch === 'invalid' ? null : 7, planDrift: false });
    invoke('start');
    const cache = join(cwd, '.agents/factory/learning/cache.json');
    options.passed = false;
    const execute = deps.execute;
    deps.execute = (args, onFailure) => {
      const result = { ...execute(args) };
      if (mismatch === 'invalid') {
        assert.equal(onFailure, undefined);
        return result;
      }
      assert.equal(JSON.parse(readFileSync(checkpoint)).reservation, 7);
      assert.equal(existsSync(cache), false);
      onFailure({ cases: [{ check: 'a'.repeat(64), path: 'red.test.js', line: 2 }], reportFingerprint: 'b'.repeat(64) });
      if (mismatch === 'interrupted') throw Error('lost reply');
      if (mismatch === 'plan') writeFileSync(join(dir, 'design.md'), 'edited');
      if (mismatch === 'drift') record.planDrift = result.planDrift = true;
      if (mismatch === 'run') record.digest = 'other';
      if (mismatch === 'start') record.startedAt++;
      if (mismatch === 'result') result.startedAt++;
      if (mismatch === 'attempt') record.attempts = result.attempts = 9;
      if (mismatch === 'reservation') {
        const state = JSON.parse(readFileSync(checkpoint));
        writeFileSync(checkpoint, JSON.stringify({ ...state, reservation: 6 }));
      }
      persist();
      return result;
    };
    if (mismatch === 'interrupted') {
      assert.throws(() => invoke('verify'), /lost reply/);
      assert.equal(invoke('resume').phase, 'inspect');
    } else {
      assert.equal(invoke('verify').phase, 'failed');
      assert.equal(JSON.parse(readFileSync(checkpoint)).reservation, undefined);
    }
    assert.equal(existsSync(cache), mismatch === 'none', mismatch);
  }
});

test('reserved Standard and Strict failures group by real test case, retain the first declaration and respect path boundaries', t => {
  const { cwd } = fixture(t);
  const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
  const env = { ...process.env, npm_config_offline: 'true', OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1' };
  delete env.NODE_TEST_CONTEXT;
  execFileSync('git', ['init', '-q'], { cwd });
  symlinkSync(fileURLToPath(new URL('../node_modules/', import.meta.url)), join(cwd, 'node_modules'), 'junction');
  const put = (file, text) => writeFileSync(join(cwd, file), text);
  const load = file => JSON.parse(readFileSync(join(cwd, file)));
  const cache = () => load('.agents/factory/learning/cache.json');
  const command = (args, status = 0) => {
    const child = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 60000 });
    assert.equal(child.status, status, [args.join(' '), child.error, child.stdout, child.stderr].join('\n'));
    assert.doesNotMatch(child.stdout + child.stderr, /PRIVATE|ERR_ASSERTION|assert\.equal/);
    return JSON.parse(child.stdout);
  };
  for (const dir of ['.agents', 'test', 'openspec']) mkdirSync(join(cwd, dir));
  put('.gitignore', '.agents/factory/\nnode_modules/\n');
  put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node --test --test-reporter=tap test/red.cjs\n');
  put('unrelated.js', '');
  put('openspec/knowledge.json', JSON.stringify({ version: 1, entries: ['test', 'test/red'].map((path, i) => ({
    id: i ? 'sibling' : 'parent', source: 'demo', kind: 'lesson', status: 'confirmed', roles: ['Implementer'],
    paths: [path], text: 'Read the test first.',
  })) }));
  for (const name of ['alpha', 'beta']) {
    const strict = name === 'beta';
    const dir = 'openspec/changes/' + name + '/';
    mkdirSync(join(cwd, dir, 'specs/demo'), { recursive: true });
    put('ticket.json', JSON.stringify({ ticket: name, files: 1, quick: false, local: true, knownCheck: true, highRisk: strict }));
    put(dir + 'proposal.md', '## Why\nCheck greeting.\n## What Changes\nGreet.\n## Non-goals\nFlags.\n## Acceptance criteria\nGreeting.');
    put(dir + 'design.md', 'Greeting.');
    put(dir + 'apply-notes.md', 'Test the greeting.');
    put(dir + 'tasks.md', '- [ ] 1.1 Greet\n  Files: unrelated.js\n  Do: Greet.\n  Done-when: Greeting is correct.\n');
    put(dir + 'review.md', 'Verdict: APPROVE\n## Previous findings\nnone\n');
    put(dir + 'specs/demo/spec.md', '## ADDED Requirements\n### Requirement: Greeting\nThe CLI SHALL greet.\n#### Scenario: Default\n- **WHEN** invoked\n- **THEN** hello appears\n');
    put('test/red.cjs', [
      "const test = require('node:test');",
      "const assert = require('node:assert/strict');",
      strict ? '\n\n' : '',
      "test('PRIVATE common', () => {",
      "  assert.equal('PRIVATE message', 'expected');",
      '});',
      "test('PRIVATE " + name + "', () => assert.fail());",
    ].join('\n'));
    const run = (action, ...args) => command(['factory', action, name, ...args]);
    assert.equal(run('intake', 'ticket.json').tier, strict ? 'Strict' : 'Standard');
    assert.equal(run('start').phase, 'apply');
    if (!strict) {
      const direct = factory(['verify', name], cwd, (...args) => spawnSync(process.execPath, [cli, ...args],
        { cwd, env, encoding: 'utf8', timeout: 60000 }));
      assert.deepEqual(direct.checks, [{ status: 'FAIL', scope: 'full' }]);
      assert.equal(run('resume').attempts, 0);
      assert.equal(existsSync(join(cwd, '.agents/factory/learning/cache.json')), false);
    }
    const failed = command(['factory', 'verify', name, ...(strict ? ['--reviewed'] : [])], 1);
    assert.equal(failed.phase, 'failed');
    const report = run('report', '--json');
    const items = cache().observations.filter(item => item.source === name);
    assert.equal(items.length, 2);
    assert.notEqual(items[0].check, items[1].check);
    assert.ok(items.every(item => item.kind === 'check' && item.path === 'test/red.cjs'
      && item.check === item.topic && item.rule.includes(item.check) && item.fingerprint === report.reportFingerprint));
    assert.doesNotMatch(JSON.stringify(cache()), /PRIVATE|ERR_ASSERTION|assert\.equal|unrelated/);
    const record = load('.agents/factory/' + name + '.json');
    assert.equal(record.attempts, strict ? 1 : 2);
    assert.deepEqual(record.checks, [{ status: 'FAIL', scope: 'full' }]);
    assert.doesNotMatch(JSON.stringify(record), /cases|reportFingerprint|red\.cjs|PRIVATE/);
    if (strict) {
      const { draft, comparison } = failed.learningSuggestion;
      assert.deepEqual(draft.scope, { role: 'Implementer', path: 'test/red.cjs' });
      assert.deepEqual(comparison.acknowledgements, ['parent']);
      assert.deepEqual(draft.references.map(item => item.source), ['alpha', 'beta']);
      assert.notEqual(draft.references[0].fingerprint, draft.references[1].fingerprint);
      assert.match(draft.examples[0].example, /declared at line 4\b/);
      assert.match(draft.examples[1].example, /declared at line 6\b/);
    } else assert.equal(failed.learningSuggestion, undefined);
    const before = cache();
    assert.equal(run('resume').learningSuggestion, undefined);
    assert.deepEqual(cache(), before);
  }
  const before = cache();
  put('test/red.cjs', "require('node:test')('PRIVATE common', () => {});\n");
  const green = command(['factory', 'verify', 'beta', '--reviewed']);
  assert.equal(green.phase, 'verified');
  assert.deepEqual(cache(), before);
});

test('relative intake and default start use the consumer context', t => {
  const { cwd, deps, intake } = fixture(t);
  intake({ quick: false });
  const result = workflow(['intake', 'demo', 'ticket.json'], deps);
  assert.equal(result.phase, 'proposal');
  assert.equal(result.next, '/opsx:propose demo');
  assert.throws(() => workflow(['start', 'demo'], { cwd }), /Failed gate/);
});

test('intake records triage and keeps description out of triage', t => {
  const { intake, checkpoint } = fixture(t);
  const result = intake({ ticket: undefined, description: 'PRIVATE migration plan', paths: ['bin/a.js'], files: 3 });
  assert.equal(result.tier, 'Standard');
  assert.equal(result.triage.recommended, 'Standard');
  assert.equal(result.triage.source, 'recommended');
  assert.equal(result.triage.revision, 1);
  assert.deepEqual(result.triage.signals.paths, ['bin/a.js']);
  const found = result.triage.reasons.map(r => r.code);
  assert.ok(found.includes('sensitive-path:bin/'));
  assert.ok(found.includes('risk-keyword:migration'));
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  const state = JSON.parse(readFileSync(checkpoint));
  assert.equal(state.identity, 'description:PRIVATE migration plan');
  assert.ok(!JSON.stringify(state.triage).includes('PRIVATE'));
  assert.ok(!JSON.stringify({ ...state, identity: undefined }).includes('PRIVATE'));
});

test('operator tier can only raise', t => {
  const { intake, checkpoint } = fixture(t);
  assert.throws(() => intake({ files: 4, tier: 'Quick' }), /Operator tier is below the triage recommendation/);
  assert.equal(existsSync(checkpoint), false);
  assert.throws(() => intake({ files: 4, tier: 'Bogus' }), /Invalid tier/);
  const raised = intake({ files: 4, tier: 'Strict' });
  assert.equal(raised.tier, 'Strict');
  assert.equal(raised.reason, 'operator-tier');
  assert.equal(raised.triage.source, 'operator');
});

test('triage preview never writes', t => {
  const { cwd, intake, invoke, checkpoint, deps } = fixture(t);
  const digest = () => createHash('sha256').update(readFileSync(checkpoint)).digest('hex');
  const request = (name, patch) => {
    const file = join(cwd, name);
    writeFileSync(file, JSON.stringify({
      ticket: 'KIT-1', files: 4, quick: true, local: true, knownCheck: true, highRisk: false, ...patch,
    }));
    return file;
  };
  assert.equal(intake({ budget: 3 }).tier, 'Quick');
  const before = digest();
  const preview = invoke('triage', request('preview.json', {}));
  assert.equal(preview.saved, false);
  assert.equal(preview.current, 'Quick');
  assert.equal(preview.effective, 'Standard');
  assert.equal(preview.wouldRaise, true);
  assert.equal(preview.recommended, 'Standard');
  assert.equal(digest(), before);
  const fresh = workflow(['triage', 'fresh', request('fresh.json', {})], deps);
  assert.equal(fresh.current, null);
  assert.equal(fresh.wouldRaise, false);
  assert.equal(existsSync(join(cwd, '.agents/factory/workflows/fresh.json')), false);
  assert.throws(() => invoke('triage', request('budget.json', { budget: 4 })), /budget/);
  assert.equal(digest(), before);
});

test('legacy state without triage gains none unless raised', t => {
  const { cwd, intake, checkpoint } = fixture(t);
  mkdirSync(join(cwd, '.agents/factory/workflows'), { recursive: true });
  const legacy = { identity: 'ticket:KIT-1', budget: 2, tier: 'Standard', reason: 'standard-scope', attempts: 0, phase: 'proposal' };
  writeFileSync(checkpoint, JSON.stringify(legacy, null, 2) + '\n');
  const result = intake({ files: 4 });
  assert.equal('triage' in result, false);
  assert.deepEqual(JSON.parse(readFileSync(checkpoint, 'utf8')), legacy);
  const raised = intake({ highRisk: true });
  assert.equal(raised.tier, 'Strict');
  assert.equal(raised.triage.revision, 1);
  assert.equal(raised.attempts, 0);
  assert.equal(raised.budget, 2);
});

test('repeat intake refreshes triage without changing tier', t => {
  const { intake } = fixture(t);
  const first = intake({ budget: 3, files: 3, paths: ['bin/a.js'] });
  assert.equal(first.tier, 'Standard');
  assert.equal(first.triage.signals.files, 3);
  assert.equal(first.triage.revision, 1);
  const grown = intake({ files: 5, paths: ['bin/a.js'] });
  assert.equal(grown.tier, 'Standard');
  assert.equal(grown.budget, 3);
  assert.equal(grown.attempts, 0);
  assert.equal(grown.triage.signals.files, 5);
  assert.equal(grown.triage.revision, 2);
  assert.equal(intake({ files: 5, paths: ['bin/a.js'] }).triage.revision, 2);
  const smaller = intake({ files: 3, paths: [] });
  assert.equal(smaller.tier, 'Standard');
  assert.equal(smaller.triage.recommended, 'Quick');
  assert.equal(smaller.triage.effective, 'Standard');
  assert.equal(smaller.triage.revision, 3);
  assert.equal(smaller.budget, 3);
});

test('retriage warns on task files beyond declared scope', t => {
  const { intake, invoke, tasks, checkpoint } = conductor(t, { quick: false });
  tasks('- [ ] 1.1 a');
  const calm = invoke('resume');
  assert.equal('retriage' in calm, false);
  tasks('- [ ] 1.1 a\n  Files: a.js, new file: b.js, `c.js`, openspec/changes/demo/tasks.md\n  Do: x');
  assert.equal('retriage' in invoke('resume'), false);
  const wide = '- [ ] 1.1 a\n  Files: a.js, b.js, c.js, d.js\n  Files: new file: e.js';
  tasks(wide);
  const warned = invoke('resume');
  assert.match(warned.retriage, /Task files exceed declared scope/);
  assert.equal(warned.phase, calm.phase);
  assert.equal(warned.next, calm.next);
  intake({ quick: false, files: 5 });
  assert.equal('retriage' in invoke('resume'), false);
  const legacy = { identity: 'ticket:KIT-1', budget: 2, tier: 'Standard', reason: 'standard-scope', attempts: 0, phase: 'proposal' };
  writeFileSync(checkpoint, JSON.stringify(legacy, null, 2) + '\n');
  assert.equal('retriage' in invoke('resume'), false);
});

test('triage preview effective tier is never below the current tier', t => {
  const { cwd, intake, invoke } = fixture(t);
  assert.equal(intake({ highRisk: true }).tier, 'Strict');
  const request = join(cwd, 'preview.json');
  writeFileSync(request, JSON.stringify({ ticket: 'KIT-1', files: 2, quick: true, local: true, knownCheck: true, highRisk: false }));
  const preview = invoke('triage', request);
  assert.equal(preview.recommended, 'Quick');
  assert.equal(preview.current, 'Strict');
  assert.equal(preview.effective, 'Strict');
  assert.equal(preview.wouldRaise, false);
});

test('malformed triage in state does not break finish', t => {
  const { intake, invoke, checkpoint } = fixture(t);
  intake({ quick: false });
  for (const bad of [{}, null, 'x', { signals: null }]) {
    const state = JSON.parse(readFileSync(checkpoint, 'utf8'));
    state.triage = bad;
    writeFileSync(checkpoint, JSON.stringify(state, null, 2) + '\n');
    const result = invoke('resume');
    assert.equal('retriage' in result, false);
  }
});

test('non-integer triage signals.files does not break finish', t => {
  const { intake, invoke, checkpoint } = fixture(t);
  intake({ quick: false });
  for (const files of ['3', 1.5, -1]) {
    const state = JSON.parse(readFileSync(checkpoint, 'utf8'));
    state.triage.signals.files = files;
    writeFileSync(checkpoint, JSON.stringify(state, null, 2) + '\n');
    assert.doesNotThrow(() => invoke('resume'));
  }
});

test('repeat intake with explicit same tier marks source operator', t => {
  const { intake } = fixture(t);
  const first = intake({ files: 4 });
  assert.equal(first.tier, 'Standard');
  assert.equal(first.triage.source, 'recommended');
  const again = intake({ files: 4, tier: 'Standard' });
  assert.equal(again.tier, 'Standard');
  assert.equal(again.triage.source, 'operator');
});

test('retriage ignores a non-safe-integer declared files', t => {
  const { invoke, tasks, checkpoint } = conductor(t, { quick: false });
  tasks('- [ ] 1.1 a\n  Files: a.js, b.js, c.js, d.js, e.js\n');
  for (const files of ['3', 1.5, null]) {
    const state = JSON.parse(readFileSync(checkpoint, 'utf8'));
    state.triage.signals.files = files;
    writeFileSync(checkpoint, JSON.stringify(state, null, 2) + '\n');
    assert.equal('retriage' in invoke('resume'), false, String(files));
  }
});

test('Quick binds the selected catalog row before dispatch and rejects a second reservation or changed charge', t => {
  const f = fixture(t);
  const plan = phasePlanFor({ tier: 'Quick', assessment: { signals: { files: 1 } }, repairs: 0,
    tokens: 25000, executors: { Quick: 'codex' } }, { source: 'bundled' });
  const limits = { repairs: 0, costMicros: 100000, initialCostMicros: 10000 };
  f.deps.prompt = { limits, phasePlan: plan };
  assert.throws(() => f.intake({ files: 2 }), /Invalid Codex phase plan/);
  assert.equal(existsSync(f.checkpoint), false);
  assert.equal(f.intake({ files: 1 }).phase, 'quick');
  const pending = { phase: 'pending', phaseDigest: plan.digest, phaseCalls: [] };
  assert.throws(() => recordQuickCall(f.checkpoint, { ...pending, phaseDigest: 'x' }));
  recordQuickCall(f.checkpoint, pending);
  assert.throws(() => recordQuickCall(f.checkpoint, pending));
  assert.match(f.invoke('resume').next, /without replay/);
  const charge = phaseCharge(phaseRow(plan, 'Quick', 1), { tokens: 10, inputTokens: 8, outputTokens: 2, costMicros: 100 });
  assert.equal(charge.costMicros, 2);
  const done = { ...pending, phase: 'quick', phaseCalls: [charge], usage: { tokens: 10, costMicros: 2 } };
  assert.throws(() => recordQuickCall(f.checkpoint, { ...done, usage: { tokens: 10, costMicros: 0 } }));
  recordQuickCall(f.checkpoint, done);
  assert.throws(() => recordQuickCall(f.checkpoint, done));
  assert.deepEqual(JSON.parse(readFileSync(f.checkpoint)).quickCall, done);
  const saved = JSON.parse(readFileSync(f.checkpoint));
  for (const damage of [
    state => { state.quickCall.phaseCalls[0].costMicros++; },
    state => { delete state.prompt.phasePlan; },
    state => { delete state.quickCall.phaseDigest; },
    state => {
      delete state.prompt.phasePlan;
      delete state.quickCall.phaseDigest;
      delete state.quickCall.phaseCalls;
    },
  ]) {
    const edited = structuredClone(saved);
    damage(edited);
    writeFileSync(f.checkpoint, JSON.stringify(edited));
    assert.throws(() => f.invoke('resume'));
    assert.deepEqual(JSON.parse(readFileSync(f.checkpoint)), edited);
  }
});

test('Quick resumes legacy flat limits but rejects nested limits without a schedule before reservation', t => {
  const f = fixture(t);
  const limits = { repairs: 0, costMicros: 100000, initialCostMicros: 10000 };
  f.deps.prompt = limits;
  f.intake({ files: 1 });
  const legacy = readFileSync(f.checkpoint, 'utf8');
  const stripped = { ...JSON.parse(legacy), prompt: { limits } };
  writeFileSync(f.checkpoint, JSON.stringify(stripped));
  assert.throws(() => f.invoke('resume'), /Invalid taskBudget/);
  assert.throws(() => recordQuickCall(f.checkpoint, { phase: 'pending' }), /Invalid taskBudget/);
  assert.deepEqual(JSON.parse(readFileSync(f.checkpoint)), stripped);

  writeFileSync(f.checkpoint, legacy);
  recordQuickCall(f.checkpoint, { phase: 'pending' });
  const pending = readFileSync(f.checkpoint, 'utf8');
  assert.match(f.invoke('resume').next, /without replay/);
  assert.equal(readFileSync(f.checkpoint, 'utf8'), pending);
});

test('task language survives repeated intake and escalation independently of ticket ID', t => {
  const { intake, checkpoint, cwd } = fixture(t);
  const first = intake({ description: 'Dodaj przycisk' });
  assert.equal(first.triage.language, 'pl');
  assert.equal(intake({ description: 'Add button' }).triage.revision, first.triage.revision);
  assert.equal(intake({ highRisk: true }).triage.language, 'pl');
  assert.throws(() => intake({ language: 'uk' }), /language/);
  const saved = JSON.parse(readFileSync(checkpoint));
  assert.equal(saved.triage.language, 'pl');
  assert.equal(saved.identity, 'ticket:KIT-1');
  writeFileSync(join(cwd, 'other.json'), JSON.stringify({ description: 'Зроби звіт', files: 1, quick: true,
    local: true, knownCheck: true, highRisk: false }));
  assert.equal(workflow(['intake', 'other', 'other.json'], { cwd }).triage.language, 'uk');
  assert.equal(intake().triage.language, 'pl');
});

// An automatic prompt task whose workflow state has used `attempts` verifications against a verify forecast of 2.
function verified(t, automation, attempts, reservation) {
  const f = fixture(t);
  const base = { tokens: 200, timeMs: 500, repairs: 1, verify: 2 };
  const executors = { Architect: 'claude', Implementer: 'claude', Reviewer: 'claude' };
  f.deps.prompt = { limits: { repairs: 1, costMicros: 10000000, initialCostMicros: 1000000 }, cycle: 1,
    binaryDigest: 'a'.repeat(64), automation };
  f.intake({ quick: false, taskBudget: { profile: { Standard: base, Strict: base, executors }, global: base } });
  delete f.deps.prompt;
  const change = join(f.cwd, 'openspec/changes/demo');
  mkdirSync(join(change, 'specs/demo'), { recursive: true });
  writeFileSync(join(change, 'tasks.md'), '- [ ] 1.1 implement');
  for (const file of ['design', 'proposal', 'apply-notes', 'specs/demo/spec']) writeFileSync(join(change, file + '.md'), file);
  writeFileSync(join(change, 'review.md'), 'Verdict: APPROVE');
  const run = { digest: readPlan(change).digest, startedAt: 1 };
  writeFileSync(join(f.cwd, '.agents/factory/demo.json'), JSON.stringify({ ...run, attempts, passed: false, planDrift: false, evidence }));
  const state = JSON.parse(readFileSync(f.checkpoint));
  assert.equal(state.budget, 2);
  writeFileSync(f.checkpoint, JSON.stringify({ ...state, run, attempts, phase: 'failed',
    ...(reservation !== undefined && { reservation }) }));
  return f;
}

test('a budget-only workflow state goes past its verify forecast and a numeric state is exhausted at the same attempts', t => {
  const budgetOnly = { budgetOnly: true, checks: [] };
  const numeric = { maxRepairs: 10, completions: 2, checks: [] };
  for (const attempts of [2, 3]) {
    const open = verified(t, budgetOnly, attempts);
    assert.equal(open.invoke('resume').phase, 'retry');
    open.deps.approval = { code: 'a'.repeat(64) };
    // Past the exhaustion check, verify asks for the current independent review instead of ending as exhausted.
    assert.throws(() => open.invoke('verify'), /Current independent review required/);
    delete open.deps.approval;
    assert.throws(() => open.invoke('start'), /Independent plan review required/);
    assert.equal(JSON.parse(readFileSync(open.checkpoint)).attempts, attempts);
  }
  const closed = verified(t, numeric, 2);
  assert.equal(closed.invoke('resume').phase, 'exhausted');
  closed.deps.approval = { code: 'a'.repeat(64) };
  assert.equal(closed.invoke('verify').phase, 'exhausted');
  // Attempts above the forecast stay invalid for a numeric policy.
  assert.throws(() => verified(t, numeric, 3).invoke('resume'), /Invalid taskBudget/);
  // An interrupted verification is still reconciled, never repeated blindly.
  assert.equal(verified(t, budgetOnly, 3, 3).invoke('resume').phase, 'inspect');
  assert.equal(verified(t, numeric, 2, 2).invoke('resume').phase, 'exhausted');
});
