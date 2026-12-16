import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { changedFiles, currentHead, gitPaths, kitCommand, selectTests } from '../bin/affected-tests.js';
import { factory, intermediate, runKit } from '../scripts/factory.mjs';
import { workflow } from '../scripts/factory-workflow.mjs';
import { scopeIds } from '../bin/hooks/adapters/shared.js';
import { bindSession } from '../bin/hooks/binding.js';
import { runVerification } from '../bin/hooks/workflow/evidence.js';
import { readOutcomes } from '../bin/hooks/workflow/outcomes.js';
import { buildReport, readScopedEvidence } from '../bin/hooks/workflow/pr-report.js';
import { changeStore } from '../bin/hooks/workflow/stores.js';
import { withLease } from '../bin/hooks/workflow/jobs.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const [a, b, c, d, e] = [...'abcde'].map(id => 'test/' + id + '.test.js');
const plan = 'openspec/changes/demo/';
const tasks = '- [ ] 1.1 first\n  Files: ' + a + '\n- [ ] 1.2 second\n  Files: ' + b + '\n';
const config = '.agents/orchestrator.yaml';
const yaml = command => 'verifier:\n  test_command: ' + command + '\n';

function fixture(t, command = kitCommand, useGit = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'affected-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const put = (file, text = '') => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  const read = file => readFileSync(join(cwd, file), 'utf8');
  if (useGit) git('init', '-q');
  mkdirSync(join(cwd, 'scripts'));
  put('.gitignore', '.agents/factory/\n.agents/.hook-state/\nran\n');
  put(config, yaml(command));
  for (const file of [a,b,c]) put(file, "require('fs').appendFileSync('ran', '" + file[5] + "')\n");
  for (const name of ['proposal','design','apply-notes','specs/a/spec']) put(plan + name + '.md', name);
  put(plan + 'review.md', 'Verdict: APPROVE\n');
  put(plan + 'tasks.md', tasks);
  put('ticket.json', JSON.stringify({ ticket: 'KIT-1', files: 4, quick: false, local: true, knownCheck: true, highRisk: false }));
  const snapshot = () => {
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  };
  if (useGit) snapshot();
  const map = { modules: [[a,b],[c]], edges: new Map(), outside: [] };
  const run = (...args) => args[0] === 'gate-check' ? { status: 0 } : runKit(cwd, ...args);
  const step = stage => intermediate([stage, 'demo'], cwd, run, map);
  const execute = args => factory(args, cwd, run);
  const flow = (action, ...args) => workflow([action, 'demo', ...args], { cwd, execute });
  const context = { projectDir: cwd, ids: scopeIds(cwd), changeId: 'demo' };
  return { cwd, git, put, read, snapshot, map, step, execute, flow, context };
}

test('real inventory covers triage, both consumers, CLI entry points and external tests', () => {
  const local = 'test/factory-triage.test.js';
  assert.deepEqual(selectTests(root, [local], 'affected'), [local]);
  const selected = selectTests(root, ['scripts/factory-triage.mjs'], 'affected');
  for (const id of ['factory-triage','factory-workflow','factory-prompt','factory-consumer-cli','factory-live-cli','learning-cli','affected-tests']) {
    assert.ok(selected.includes('test/' + id + '.test.js'), id);
  }
  assert.ok(selectTests(root, [local], 'module').includes('test/factory-providers.test.js'));
});

test('status changes reach learning tests through makeObservation', () => {
  for (const stage of ['affected', 'module']) {
    const selected = selectTests(root, ['scripts/factory-status.mjs'], stage);
    for (const file of ['test/learning-store.test.js', 'test/learning.test.js']) {
      assert.ok(selected.includes(file), stage + ' should include ' + file);
    }
  }
});

test('static CLI dependencies cover commands, imports and hooks outside Factory', () => {
  for (const name of ['live', 'status', 'task-budget', 'usd']) {
    for (const stage of ['affected', 'module']) {
      const tests = selectTests(root, ['scripts/factory-' + name + '.mjs'], stage);
      for (const id of ['review-md-gate', 'factory', 'affected-tests', 'smoke', 'hooks-workflow-owned-sync']) {
        assert.ok(tests.includes('test/' + id + '.test.js'), name + ' → ' + id);
      }
    }
  }
});

test('cycles, shared dependencies, modules and incomplete inventory', t => {
  const { cwd, map, put } = fixture(t, kitCommand, false);
  for (const file of [d,e,'shared','middle']) put(file);
  map.modules = [[a,b],[c,d],[e]];
  map.edges.set('shared', [a,'middle']);
  map.edges.set('middle', ['shared',c]);
  const select = (paths, stage = 'affected') => selectTests(cwd, paths, stage, map);
  assert.deepEqual(select(['shared',c]), [a,c]);
  assert.deepEqual(select(['shared'], 'module'), [a,b,c,d]);
  assert.equal(select([a,c,e], 'module'), null);
  assert.equal(select([a,'unknown']), null);
  assert.equal(select([]), null);
  map.edges.set('middle', ['middle']);
  assert.equal(select([a,'middle']), null);
  put('test/new.test.js');
  assert.equal(select([a]), null);
});

test('Git combines pre-start, staged, unstaged and new paths and rejects unreliable input', t => {
  const { cwd, git, put, snapshot, execute } = fixture(t);
  put(a, 'a');
  git('add', a);
  const { head } = execute(['start','demo']);
  put(b, 'b');
  put('new');
  put(plan + 'tasks.md', tasks.replace('[ ]','[x]'));
  const changes = () => changedFiles(cwd, head, [plan + 'tasks.md']);
  assert.deepEqual(changes(), ['new',a,b]);
  assert.equal(changedFiles(cwd, null), null);
  assert.equal(changedFiles(join(cwd,'missing'), head), null);
  snapshot();
  assert.equal(changes(), null);
  git('mv', a, 'moved');
  assert.equal(changedFiles(cwd, currentHead(cwd)), null);
  symlinkSync('moved', join(cwd,a));
  assert.equal(changedFiles(cwd, currentHead(cwd)), null);
  assert.throws(() => gitPaths(Buffer.from('partial')));
  assert.throws(() => gitPaths(Buffer.from([255,0])));
});

test('transient bypasses cache and preserves primary evidence, latest and outcomes', async t => {
  const { cwd, context, put, read } = fixture(t, 'echo x >> ran');
  await bindSession({ ...context, change: 'demo', role: 'implementer', task: '1.1', session: 's' });
  const run = options => runVerification({ ...context, sessionId: 's', ...options });
  assert.equal((await run()).record.status, 'full');
  assert.equal((await run()).reused, true);
  const saved = async () => ({
    records: await readScopedEvidence(context),
    latest: await changeStore(cwd, context.ids, 'demo').read('verification-evidence','latest'),
    outcomes: await readOutcomes(context),
  });
  const before = await saved();
  assert.ok(before.outcomes.length);
  const transient = { transient: true, proof: { send: () => assert.fail() } };
  assert.equal((await run(transient)).reused, false);
  assert.equal(read('ran'), 'x\nx\n');
  for (const [narrowCommand, status] of [['echo ok','narrowed'],['exit 1','failed']]) {
    assert.equal((await run({ ...transient, narrowCommand, reason: 'affected' })).record.status, status);
  }
  put(config);
  assert.equal((await run(transient)).record.status, 'skipped-no-command');
  assert.deepEqual(await saved(), before);
});

function allowChildTests(t) {
  const previous = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => { if (previous !== undefined) process.env.NODE_TEST_CONTEXT = previous; });
}

test('affected includes unknown changes made while waiting for the verification lease', async t => {
  allowChildTests(t);
  const { context, step, execute, put, read } = fixture(t);
  execute(['start', 'demo']);
  put(a, read(a) + '\n');
  let result;
  await withLease(context, async () => {
    result = step('affected');
    // Allow the caller to bind and queue behind the current lease holder.
    await new Promise(resolve => setTimeout(resolve, 100));
    put('unknown', 'new');
  });
  assert.deepEqual(await result, { stage: 'affected', scope: 'full', passed: true });
  assert.equal([...read('ran')].sort().join(''), 'abc');
});

test('invalid verification options cannot produce a passing check without a record', async t => {
  const { execute, step, put } = fixture(t, 'exit 0');
  execute(['start', 'demo']);
  put(config, yaml('exit 0') + 'hooks:\n  policies:\n    verification:\n      options: {"timeoutMs":0}\n');
  assert.deepEqual(await step('module'), { stage: 'module', scope: 'full', passed: false });
});

test('a new HEAD invalidates a narrowed result even when file contents stay the same', async t => {
  allowChildTests(t);
  const { cwd, execute, step, put } = fixture(t);
  const { head } = execute(['start', 'demo']);
  put(a, `require('node:child_process').execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    'commit', '--allow-empty', '-qm', 'different HEAD'
  ]);`);
  assert.deepEqual(await step('affected'), { stage: 'affected', scope: 'narrowed', passed: false });
  assert.notEqual(currentHead(cwd), head);
});

test('two bound sessions and Factory share one full run while fallback checks always run', async t => {
  allowChildTests(t);
  const { cwd, context, step, flow, put, read } = fixture(t);
  put('unknown');
  flow('intake', 'ticket.json');
  flow('start');
  const verify = session => {
    const binding = ['--change', 'demo', '--session', session];
    const bound = runKit(cwd, 'hooks', 'bind', ...binding, '--role', 'implementer', '--task', '1.1');
    assert.equal(bound.status, 0);
    const result = runKit(cwd, 'hooks', 'verify', ...binding, '--json');
    assert.equal(result.status, 0);
    return JSON.parse(result.stdout);
  };
  const first = verify('alpha');
  assert.equal(first.reused, false);
  const reused = { ...first, reused: true };
  assert.deepEqual(verify('beta'), reused);
  assert.equal(flow('verify').phase, 'verified');
  const state = () => JSON.parse(read('.agents/factory/demo.json'));
  assert.deepEqual([state().attempts, state().evidence], [1, reused]);
  assert.equal([...read('ran')].sort().join(''), 'abc');
  const saved = async () => ({
    records: await readScopedEvidence(context),
    latest: await changeStore(cwd, context.ids, 'demo').read('verification-evidence', 'latest'),
    outcomes: await readOutcomes(context),
    factory: state(),
  });
  const before = await saved();
  for (const stage of ['affected', 'module', 'affected', 'module']) {
    put('ran');
    assert.deepEqual(await step(stage), { stage, scope: 'full', passed: true });
    assert.equal([...read('ran')].sort().join(''), 'abc');
    assert.deepEqual(await saved(), before);
  }
});

test('a narrowed success still requires the full command for final verification', async t => {
  allowChildTests(t);
  const { context, flow, read } = fixture(t);
  flow('intake', 'ticket.json');
  flow('start');
  await bindSession({ ...context, change: 'demo', role: 'implementer', task: '1.1', session: 'alpha' });
  const narrowed = await runVerification({
    ...context, sessionId: 'alpha', narrowCommand: kitCommand.replace('test/*.test.js', a), reason: 'one file',
  });
  assert.equal(narrowed.record.status, 'narrowed');
  assert.equal(read('ran'), 'a');
  assert.equal(flow('verify').phase, 'verified');
  assert.equal([...read('ran')].sort().join(''), 'aabc');
  const final = JSON.parse(read('.agents/factory/demo.json'));
  assert.deepEqual([final.attempts, final.evidence.scope, final.evidence.reused], [1, 'full', false]);
});

test('transient checks reject both directions of selection drift and an active task change', async t => {
  allowChildTests(t);
  for (const mode of ['full', 'narrowed', 'task']) {
    const { map, step, execute, put, read } = fixture(t);
    execute(['start', 'demo']);
    put(a, read(a) + '\n');
    if (mode === 'task') {
      put(a, "require('fs').writeFileSync('" + plan + "tasks.md', " + JSON.stringify(tasks.replace('[ ]', '[x]')) + ")");
    } else {
      let calls = 0;
      Object.defineProperty(map, 'outside', { get() {
        const fallback = (++calls === 1) === (mode === 'full');
        return fallback ? [d] : [];
      } });
    }
    const result = await step('affected');
    assert.equal(result.scope, mode === 'full' ? 'full' : 'narrowed');
    assert.equal(result.passed, false);
  }
});

test('intermediate checks never authorize completion or refresh final evidence', async t => {
  allowChildTests(t);
  const { cwd, context, step, flow, put, read } = fixture(t);
  const state = () => JSON.parse(read('.agents/factory/demo.json'));
  const checks = async () => (await buildReport(context)).checks.map(row => [row.scope,row.status]);
  const edit = () => put(a, read(a) + '\n');
  const check = async (stage, scope, expected) => {
    put('ran');
    assert.deepEqual(await step(stage), { stage, scope, passed: true });
    assert.equal([...read('ran')].sort().join(''), expected);
  };
  edit();
  assert.equal(flow('intake','ticket.json').tier, 'Standard');
  flow('start');
  await check('affected','narrowed','a');
  assert.deepEqual(await readScopedEvidence(context), []);
  edit();
  put(plan + 'tasks.md', tasks.replace('[ ]','[x]'));
  await check('module','narrowed','ab');
  assert.deepEqual(await readScopedEvidence(context), []);
  assert.equal(state().attempts, 0);
  assert.equal(flow('verify').phase, 'verified');
  assert.deepEqual(await checks(), [['full','PASS']]);
  const first = state();
  assert.deepEqual([first.attempts,first.retries], [1,0]);
  put('unknown', 'new');
  await check('affected','full','abc');
  assert.deepEqual(state(), first);
  assert.deepEqual(await checks(), [['full','STALE']]);
  assert.equal(flow('resume').phase, 'retry');
  assert.equal(flow('verify').phase, 'verified');
  assert.deepEqual(await checks(), [['full','PASS']]);
  assert.deepEqual([state().attempts,state().retries], [2,1]);
});

test('help documents separate final verification', () => {
  const help = execFileSync(process.execPath, ['scripts/factory.mjs','--help'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  for (const cmd of ['affected','module']) assert.ok(help.includes('node scripts/factory.mjs ' + cmd + ' <name>'));
  assert.match(help, /node bin\/agent-orchestrator.js factory verify <name>/);
  assert.match(help, /full PASS and all checks passing/);
});

test('both stages require matching start, approval, gates and an open task', async t => {
  const { cwd, step, execute, put } = fixture(t, '', false);
  for (const stage of ['affected', 'module']) {
    await assert.rejects(step(stage), /Matching reviewed start/);
    await assert.rejects(intermediate([stage, 'demo'], cwd, () => ({ status: 1 })), /Failed gate/);
  }
  execute(['start','demo']);
  assert.equal((await step('affected')).passed, false);
  put(plan + 'tasks.md', tasks + 'changed');
  for (const stage of ['affected', 'module']) await assert.rejects(step(stage), /Matching reviewed start/);
  put(plan + 'tasks.md', tasks.replaceAll('[ ]','[x]'));
  await assert.rejects(step('module'), /No pending task/);
  put(plan + 'review.md', 'Verdict: BLOCK');
  await assert.rejects(step('affected'), /APPROVE/);
});

test('custom command runs full, rejects failure and drift, and supports legacy start', async t => {
  const { step, execute, put, read } = fixture(t, 'echo ok >> ran');
  const initial = execute(['start','demo']);
  delete initial.head;
  put('.agents/factory/demo.json', JSON.stringify(initial));
  assert.deepEqual(await step('module'), { stage: 'module', scope: 'full', passed: true });
  assert.equal(execute(['verify','demo']).passed, true);
  put(config, yaml('exit 1'));
  assert.equal((await step('affected')).passed, false);
  put(config, yaml('echo drift >> ' + plan + 'proposal.md'));
  assert.equal((await step('module')).passed, false);
  assert.match(read(plan + 'proposal.md'), /drift/);
});
