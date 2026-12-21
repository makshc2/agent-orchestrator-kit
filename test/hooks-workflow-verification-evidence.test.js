import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { closeSync, existsSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { scopeIds } from '../bin/hooks/adapters/shared.js';
import { bindSession } from '../bin/hooks/binding.js';
import { dispatch, builtinPolicies } from '../bin/hooks/index.js';
import { createStore } from '../bin/hooks/store.js';
import { runScopedChecks } from '../bin/hooks/workflow/checks.js';
import { runVerification } from '../bin/hooks/workflow/evidence.js';
import { browserReport } from './fixtures/factory-cycle.js';
import { checkOutput, PROOF_MARKER, tapAssertions } from '../bin/hooks/workflow/learning-proof.js';
import { changeStore } from '../bin/hooks/workflow/stores.js';

const execFileAsync = promisify(execFile);
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

function yaml({ command, options, checks = [] }) {
  const verification = JSON.stringify(options);
  const checkOptions = JSON.stringify({ commands: checks, debounceMs: 0, timeoutMs: 30000 });
  const shown = command === '' ? '""' : command;
  return `hooks:\n  enabled: true\n  mode: enforce\n  policies:\n    verification:\n      enabled: true\n      mode: observe\n      options: ${verification}\n    checks:\n      enabled: true\n      mode: enforce\n      options: ${checkOptions}\nverifier:\n  test_command: ${shown}\n`;
}

async function git(dir, args) {
  await execFileAsync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { env: GIT_ENV });
}

async function makeProject(body) {
  const dir = await mkdtemp(join(tmpdir(), 'aok-evidence-'));
  await git(dir, ['init', '--quiet']);
  await mkdir(join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, '.agents'), { recursive: true });
  await mkdir(join(dir, 'openspec', 'changes', 'demo-change'), { recursive: true });
  await writeFile(join(dir, 'src', 'a.js'), 'base\n');
  await writeFile(join(dir, 'package.json'), '{"name":"demo"}\n');
  await writeFile(join(dir, 'package-lock.json'), '{"lock":1}\n');
  await writeFile(join(dir, '.gitignore'), 'ignored.txt\n');
  await writeFile(join(dir, 'probe.cjs'), "require('node:fs').appendFileSync('runs.txt','1'); console.log('UNIQUE_OUTPUT_TOKEN');\n");
  await writeFile(join(dir, 'slow.cjs'), 'setTimeout(() => {}, 8000);\n');
  await writeFile(join(dir, 'mutate.cjs'), "require('node:fs').appendFileSync('src/a.js','x');\n");
  await writeFile(join(dir, 'openspec', 'changes', 'demo-change', 'tasks.md'), '- [ ] 1.1 Sample\n  Files: src/a.js\n');
  await writeFile(join(dir, '.agents', 'orchestrator.yaml'), body);
  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-m', 'base', '--quiet']);
  const ids = scopeIds(dir);
  await bindSession({ projectDir: dir, ids, change: 'demo-change', role: 'implementer', task: '1.1', session: 'sess-1' });
  return { dir, ids };
}

function verify(dir, ids, extra = {}) {
  return runVerification({
    projectDir: dir,
    ids,
    changeId: 'demo-change',
    sessionId: 'sess-1',
    agentId: null,
    taskId: '1.1',
    ...extra,
  });
}

async function headOf(dir) {
  return (await execFileAsync('git', ['-C', dir, 'rev-parse', 'HEAD'])).stdout.trim();
}

const options = {
  timeoutMs: 30000,
  ignoredInputs: ['ignored.txt'],
  generatedOutputs: ['runs.txt', 'formatting.txt'],
  environmentNames: ['AOK_EVIDENCE_SAMPLE'],
};

const hash = value => createHash('sha256').update(value).digest('hex');

test('split Node TAP retains only the case identity and declaration, independent of line or ordinal', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tap-assertions-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  async function run(path, prefix = '') {
    await writeFile(join(dir, path), [
      "const test = require('node:test');",
      "const assert = require('node:assert/strict');",
      prefix,
      "test('private β', () => {",
      "  assert.fail('sensitive stack and message');",
      '});',
      "test('different', () => assert.fail());",
    ].join('\n'));
    const child = spawnSync(process.execPath, ['--test', '--test-reporter=tap', path], { cwd: dir, env });
    assert.equal(child.status, 1, child.stderr.toString());
    const parser = tapAssertions(dir);
    for (const byte of child.stdout) parser.push(Buffer.of(byte));
    return parser.cases();
  }
  const path = 'red.test.cjs';
  const check = title => hash(JSON.stringify(['node-tap-assertion-v1', path, title]));
  const first = await run(path);
  assert.deepEqual(first, [
    { check: check('private β'), path, line: 4 },
    { check: check('different'), path, line: 7 },
  ]);
  const shifted = await run(path, "test('passed', () => {});\n\n");
  assert.deepEqual(shifted, first.map(item => ({ ...item, line: item.line + 2 })));
  assert.notEqual((await run('other.test.cjs'))[0].check, first[0].check);
  const nested = "test.describe('suite', () => { for (let i = 0; i < 3; i++) test.it('child ' + i, () => assert.fail()); });";
  assert.deepEqual(await run(path, nested), first, 'nested failures count in the total but do not hide eligible top-level cases');
});

function assertion(title = 'one', ordinal = 1, path = 'test/red.cjs') {
  return ['# Subtest: ' + title, 'not ok ' + ordinal + ' - ' + title, '  ---',
    "  location: '" + path + ":3:1'", "  failureType: 'testCodeFailure'", "  code: 'ERR_ASSERTION'", '  ...'].join('\n');
}

test('TAP ignores directives, ambiguous cases, partial diagnostics and missing, escaping or linked files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tap-files-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'project');
  const testDir = join(root, 'test');
  const red = join(testDir, 'red.cjs');
  await mkdir(testDir, { recursive: true });
  await writeFile(red, 'test');
  await writeFile(join(dir, 'outside.cjs'), 'test');
  await symlink(red, join(testDir, 'linked.cjs'));
  await symlink(testDir, join(root, 'linked-dir'));
  const parse = text => {
    const tap = tapAssertions(root);
    tap.push(Buffer.from(text));
    return tap.cases();
  };
  const complete = (body, total = 1) => 'TAP version 13\n' + body + '\n1..' + total + '\n# fail 1\n';
  const valid = complete(assertion());
  assert.equal(parse(valid.replaceAll('\n', '\r\n')).length, 1);
  for (const malformed of [
    valid.replace('version 13', 'version 12'), valid.replace('not ok 1 - one', 'not ok 1 - two'),
    valid.replace('not ok 1 - one', 'not ok 1 - one # TODO later'),
    complete(assertion('one # SKIP')), valid.replace('# Subtest:', '    # Subtest:'),
    valid.replace('  ---', ''), valid.replace('  ...', ''), valid.replace('1..1', '1..2'),
    valid.replace('# fail 1', '# fail 0'), valid.slice(0, -1), valid.split('1..')[0],
    valid.replace('# fail 1', '# fail 2'), valid.replace('1..1', '# Subtest: truncated\n1..1'),
    valid.replace('# fail 1', '# tests 1\n# fail 2'), valid.replace('# fail 1', '# tests 2\n# tests 2\n# fail 1'),
    complete(assertion() + '\n' + assertion('two', 2).replace('  ...', 'incomplete'), 2),
    valid.replace('ERR_ASSERTION', 'ERR_TEST_FAILURE'), valid.replace('testCodeFailure', 'subtestsFailed'),
    valid.replace('  ...', "  location: 'test/red.cjs:2:1'\n  ..."),
    valid.replace(':3:1', ':0:1'), valid.replace(':3:1', ':1:0'),
    complete(assertion() + '\n# Subtest: one\nok 2 - one', 2),
    ...['test/missing.cjs', 'test', '../outside.cjs', join(dir, 'outside.cjs'), 'test/../test/red.cjs',
      'test/linked.cjs', 'linked-dir/red.cjs'].map(file => complete(assertion('one', 1, file))),
  ]) assert.deepEqual(parse(malformed), []);
  const long = 'a'.repeat(181);
  await writeFile(join(root, long), 'test');
  assert.deepEqual(parse(complete(assertion('one', 1, long))), []);
  await link(red, join(root, 'hard.cjs'));
  assert.deepEqual(parse(valid), []);
});

test('TAP bounds retained cases only after validating the entire stream, including late duplicates', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tap-bounds-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'test'));
  await writeFile(join(root, 'test/red.cjs'), 'test');
  function count({ line = '', total = 1, red = 1, failed = red }) {
    const tap = tapAssertions(root);
    const push = text => tap.push(Buffer.from(text + '\n'));
    push('TAP version 13');
    for (let i = 1; i <= red; i++) push(assertion('red' + i, i));
    for (let i = red + 1; i <= total; i++) push('# Subtest: green' + i + '\nok ' + i + ' - green' + i);
    push(line);
    push('1..' + total);
    push('# fail ' + failed);
    return tap.cases().length;
  }
  assert.equal(count({ line: 'β'.repeat(4096), total: 8192, red: 16 }), 16);
  assert.equal(count({ line: 'β'.repeat(4096) + 'a' }), 0);
  assert.equal(count({ total: 8193 }), 0);
  assert.equal(count({ total: 17, red: 17 }), 16);
  assert.equal(count({ total: 17, red: 17, failed: 16 }), 0);
  assert.equal(count({ total: 17, red: 17, line: 'Bail out!' }), 0);
  const tap = tapAssertions(root);
  tap.push(Buffer.from('TAP version 13\n' + Array.from({ length: 17 }, (_, i) => assertion('red' + i, i + 1)).join('\n')
    + '\n# Subtest: red0\nok 18 - red0\n1..18\n# fail 17\n'));
  assert.equal(tap.cases().length, 16);
  assert.equal(tap.locations().length, 17);
});

test('only the bound private pipe receives a proof and the verifier inherits neither marker nor pipe', async t => {
  const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
  const { dir, ids } = await makeProject(yaml({ command: 'node probe.cjs', options }));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const marker = hash('sess-1');
  const tap = 'TAP version 13\n' + assertion('PRIVATE_NAME', 1, 'probe.cjs') + '\n1..1\n# fail 1\n';
  await writeFile(join(dir, 'probe.cjs'), [
    "const fs = require('node:fs');",
    "if (process.env." + PROOF_MARKER + ") process.exit(2);",
    'try { const fd = fs.fstatSync(3); if (fd.isSocket() || fd.isFIFO()) process.exit(3); } catch {}',
    'process.stderr.write(' + JSON.stringify(tap) + ');',
    'process.stdout.write(' + JSON.stringify(tap) + ');',
    'process.exitCode = 1;',
  ].join('\n'));
  function run(value, fd = 'pipe', session = 'sess-1', nodeArgs = []) {
    const env = { ...process.env };
    if (value) env[PROOF_MARKER] = value;
    else delete env[PROOF_MARKER];
    return spawnSync(process.execPath, [...nodeArgs, cli, 'hooks', 'verify', '--session', session, '--change', 'demo-change'],
      { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe', fd], encoding: 'utf8', timeout: 30000 });
  }
  for (const value of [null, hash('foreign')]) {
    const ordinary = run(value);
    assert.equal(ordinary.status, 0, ordinary.stderr);
    assert.equal(ordinary.output[3], '');
  }
  assert.equal(run(hash('foreign'), 'pipe', 'foreign').output[3], '');
  const target = join(dir, 'runs.txt');
  const fd = openSync(target, 'w');
  try { assert.equal(run(marker, fd).status, 0); } finally { closeSync(fd); }
  assert.equal(await readFile(target, 'utf8'), '');
  const privateRun = run(marker);
  assert.equal(privateRun.status, 0, privateRun.stderr);
  const proof = JSON.parse(privateRun.output[3]);
  const check = hash(JSON.stringify(['node-tap-assertion-v1', 'probe.cjs', 'PRIVATE_NAME']));
  assert.deepEqual(proof.cases, [{ check, path: 'probe.cjs', line: 3 }]);
  assert.deepEqual([proof.spawned, proof.closed, proof.error, proof.exitCode, proof.status, proof.sessionDigest],
    [true, true, false, 1, 'failed', marker]);
  const record = await changeStore(dir, ids, 'demo-change').read('verification-evidence', proof.key);
  assert.equal(record.inputDigest, proof.inputDigest);
  assert.equal(record.postDigest, proof.postDigest);
  assert.doesNotMatch(privateRun.output[3], /PRIVATE_NAME|node probe|sess-1/);
  const ordinary = JSON.stringify([record, privateRun.stdout, privateRun.stderr]);
  for (const secret of ['PRIVATE_NAME', 'cases', check, marker]) assert.ok(!ordinary.includes(secret));

  // Use the real spawn error event while keeping the CLI and Git executable.
  await writeFile(join(dir, 'missing-shell.cjs'), [
    "const cp = require('node:child_process');",
    'const spawn = cp.spawn;',
    "cp.spawn = (command, options) => spawn(command, { ...options, shell: './missing-shell' });",
    "require('node:module').syncBuiltinESMExports();",
  ].join('\n'));
  const synthetic = run(marker, 'pipe', 'sess-1', ['--require', './missing-shell.cjs']);
  assert.equal(synthetic.status, 0, synthetic.stderr);
  const failed = JSON.parse(synthetic.output[3]);
  assert.deepEqual([failed.status, failed.exitCode, failed.error, failed.spawned, failed.closed, failed.cases],
    ['failed', 1, true, false, false, []]);
  await writeFile(join(dir, 'probe.cjs'), 'process.stderr.write(' + JSON.stringify(tap) + ');');
  const green = JSON.parse(run(marker).output[3]);
  assert.deepEqual([green.status, green.exitCode, green.cases], ['full', 0, []]);
  assert.equal(run(marker).output[3], '', 'reuse has no fresh proof');
  const config = join(dir, '.agents/orchestrator.yaml');
  await writeFile(join(dir, 'probe.cjs'), 'process.stdout.write(' + JSON.stringify(tap)
    + ', () => process.kill(process.pid, "SIGTERM"));');
  const shell = JSON.parse(run(marker).output[3]);
  assert.ok(shell.exitCode === 143 || shell.signal === 'SIGTERM');
  assert.deepEqual(shell.cases, []);
  await writeFile(config, yaml({ command: 'exec node -e "process.kill(process.pid, \'SIGTERM\')"', options }));
  const signalled = JSON.parse(run(marker).output[3]);
  assert.deepEqual([signalled.exitCode, signalled.signal, signalled.timedOut], [null, 'SIGTERM', false]);
  await writeFile(config, yaml({ command: 'node slow.cjs', options: { ...options, timeoutMs: 200 } }));
  const timed = JSON.parse(run(marker).output[3]);
  assert.deepEqual([timed.status, timed.timedOut], ['timeout', true]);
});

test('evidence tracks real inputs, reuses stable runs, and skips progress-only edits', async () => {
  process.env.AOK_EVIDENCE_SAMPLE = 'one';
  const command = 'node probe.cjs';
  const { dir, ids } = await makeProject(yaml({ command, options }));
  try {
    const head = await headOf(dir);
    await writeFile(join(dir, 'src', 'b.js'), 'isolated\n');
    assert.equal(existsSync(join(dir, 'runs.txt')), false);
    const store = createStore({
      projectDir: dir,
      scope: { level: 'session', ...ids, changeId: 'demo-change', sessionId: 'sess-1', agentId: null, eventId: 'edit' },
      pruneIntervalMs: 10 ** 9,
    });
    await dispatch({
      schemaVersion: 1,
      kind: 'tool.after',
      eventId: 'edit-1',
      occurredAt: '2026-11-16T10:00:00.000Z',
      scope: { ...ids, changeId: 'demo-change', sessionId: 'sess-1', agentId: null },
      contextEpoch: null,
      source: { client: 'cursor', clientVersion: '3.22.12', runtime: 'test', nativeEvent: {} },
      data: { role: 'implementer', taskId: '1.1', files: ['src/b.js'], tool: { name: 'Edit', operation: 'write' }, outcome: { status: 'success' }, stopReason: null },
    }, {
      policies: builtinPolicies,
      store,
      config: { projectDir: dir, hooks: { enabled: true, mode: 'enforce', policies: { verification: { enabled: true, mode: 'enforce', options } } } },
    });
    assert.equal(existsSync(join(dir, 'runs.txt')), false);

    const first = await verify(dir, ids);
    assert.equal(first.reused, false);
    assert.equal(first.record.status, 'full');
    assert.equal(await readFile(join(dir, 'runs.txt'), 'utf8'), '1');
    assert.ok(first.reportLines.some((line) => line.includes('UNIQUE_OUTPUT_TOKEN')));
    const evidence = changeStore(dir, ids, 'demo-change');
    const latest = await evidence.read('verification-evidence', 'latest');
    const key = createHash('sha256').update(JSON.stringify({
      base: command,
      actual: command,
      scope: { mode: 'full', files: ['src/a.js'] },
    })).digest('hex').slice(0, 16);
    assert.deepEqual(await evidence.read('verification-evidence', key), latest);
    assert.equal(latest.status, 'full');
    assert.equal(JSON.stringify(latest).includes('UNIQUE_OUTPUT_TOKEN'), false);
    assert.equal(JSON.stringify(latest).includes(command), false);
    const audit = await evidence.log('audit');
    assert.equal(JSON.stringify(audit).includes(command), false);
    assert.equal(JSON.stringify(audit).includes('UNIQUE_OUTPUT_TOKEN'), false);

    const again = await verify(dir, ids);
    assert.equal(again.reused, true);
    assert.equal(await readFile(join(dir, 'runs.txt'), 'utf8'), '1');

    await writeFile(join(dir, 'src', 'a.js'), 'unstaged\n');
    assert.equal((await verify(dir, ids)).reused, false);
    await git(dir, ['add', 'src/a.js']);
    assert.equal((await verify(dir, ids)).reused, false);
    await writeFile(join(dir, 'src', 'c.js'), 'new\n');
    assert.equal((await verify(dir, ids)).reused, false);
    await writeFile(join(dir, 'package.json'), '{"name":"demo","changed":true}\n');
    assert.equal((await verify(dir, ids)).reused, false);
    await writeFile(join(dir, 'package-lock.json'), '{"lock":2}\n');
    assert.equal((await verify(dir, ids)).reused, false);
    await writeFile(join(dir, 'ignored.txt'), 'secret\n');
    assert.equal((await verify(dir, ids)).reused, false);
    await writeFile(join(dir, 'ignored.txt'), 'secret-2\n');
    assert.equal((await verify(dir, ids)).reused, false);
    process.env.AOK_EVIDENCE_SAMPLE = 'two';
    assert.equal((await verify(dir, ids)).reused, false);
    assert.equal((await verify(dir, ids)).reused, true);

    await writeFile(join(dir, 'openspec', 'changes', 'demo-change', 'tasks.md'), '- [x] 1.1 Sample\n  Files: src/a.js\n');
    await writeFile(join(dir, 'openspec', 'changes', 'demo-change', 'handoff.md'), 'progress\n');
    assert.equal((await verify(dir, ids)).reused, true);
    await writeFile(join(dir, 'openspec', 'changes', 'demo-change', 'tasks.md'), '- [x] 1.1 Sample edited\n  Files: src/a.js\n');
    assert.equal((await verify(dir, ids)).reused, false);
    assert.equal(await headOf(dir), head);
  } finally {
    delete process.env.AOK_EVIDENCE_SAMPLE;
    await rm(dir, { recursive: true, force: true });
  }
});

test('timeout, empty command and binding mismatch do not move HEAD or store command text', async () => {
  const slow = await makeProject(yaml({
    command: 'node slow.cjs',
    options: { ...options, timeoutMs: 200, environmentNames: [] },
  }));
  try {
    const head = await headOf(slow.dir);
    const timed = await verify(slow.dir, slow.ids);
    assert.equal(timed.record.status, 'timeout');
    assert.equal(timed.record.reusable, false);
    assert.equal(JSON.stringify(timed.record).includes('node slow.cjs'), false);
    assert.equal(await headOf(slow.dir), head);
  } finally {
    await rm(slow.dir, { recursive: true, force: true });
  }

  const empty = await makeProject(yaml({ command: '', options: { ...options, environmentNames: [] } }));
  try {
    const emptyHead = await headOf(empty.dir);
    const skipped = await verify(empty.dir, empty.ids);
    assert.equal(skipped.record.status, 'skipped-no-command');
    assert.equal(skipped.record.testsLine, 'tests: skipped (no test_command)');
    assert.equal(existsSync(join(empty.dir, 'runs.txt')), false);
    assert.equal(await headOf(empty.dir), emptyHead);
    const mismatch = await verify(empty.dir, empty.ids, { taskId: '9.9' });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.reason, 'binding-mismatch');
    assert.equal((await changeStore(empty.dir, empty.ids, 'demo-change').read('verification-evidence', 'latest')).status, 'skipped-no-command');
  } finally {
    await rm(empty.dir, { recursive: true, force: true });
  }
});

test('verification waits for a formatter lease and a concurrent write is not reusable', async () => {
  const checks = [{
    id: 'slow',
    executable: 'node',
    args: ['-e', "require('node:fs').writeFileSync('formatting.txt','1'); setTimeout(() => {}, 400)"],
    globs: ['src/*.js'],
    writablePaths: [],
  }];
  const plain = { ...options, environmentNames: [] };
  const { dir, ids } = await makeProject(yaml({ command: 'node probe.cjs', options: plain, checks }));
  try {
    const formatting = runScopedChecks({
      projectDir: dir,
      ids,
      binding: { changeId: 'demo-change', sessionId: 'sess-1', agentId: null, taskId: '1.1', files: ['src/a.js'] },
      paths: ['src/a.js'],
      commandId: 'slow',
    });
    const started = Date.now();
    while (!existsSync(join(dir, 'formatting.txt'))) {
      if (Date.now() - started > 2000) break;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    assert.equal(existsSync(join(dir, 'formatting.txt')), true);
    const verifying = verify(dir, ids);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(existsSync(join(dir, 'runs.txt')), false);
    await formatting;
    await verifying;
    assert.equal(await readFile(join(dir, 'runs.txt'), 'utf8'), '1');

    await writeFile(join(dir, '.agents', 'orchestrator.yaml'), yaml({ command: 'node mutate.cjs', options: plain, checks }));
    const raced = await verify(dir, ids);
    assert.equal(raced.record.unstable, true);
    assert.equal(raced.record.reusable, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a test runner cache under node_modules is not a concurrent write, but other writes and source edits are named', async t => {
  const plain = { ...options, environmentNames: [] };
  const { dir, ids } = await makeProject(yaml({ command: 'node cache.cjs', options: plain }));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, '.gitignore'), 'node_modules/\nignored.txt\n');
  const script = (name, body) => writeFile(join(dir, name), "const fs = require('node:fs');\n" + body);
  await mkdir(join(dir, 'node_modules', 'demo'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'demo', 'index.js'), 'one');
  // Vitest keeps its results next to the dependencies and rewrites them on every run.
  await script('cache.cjs', "fs.mkdirSync('node_modules/.vite/vitest/abc', { recursive: true });"
    + "fs.writeFileSync('node_modules/.vite/vitest/abc/results.json', String(Date.now()));"
    + "fs.mkdirSync('node_modules/.cache/x', { recursive: true }); fs.writeFileSync('node_modules/.cache/x/y', String(Date.now()));");
  await script('other.cjs', "fs.writeFileSync('node_modules/demo/extra.txt', String(Date.now()));");
  await script('source.cjs', "fs.appendFileSync('src/a.js', 'x');");
  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-m', 'scripts', '--quiet']);
  const first = await verify(dir, ids);
  assert.equal(first.record.status, 'full', first.reason);
  assert.equal(first.record.unstable, false);
  assert.equal(first.drift, undefined);
  assert.equal((await verify(dir, ids)).reused, true);
  for (const [command, named] of [['node other.cjs', 'node_modules/demo/extra.txt'], ['node source.cjs', 'src/a.js']]) {
    await writeFile(join(dir, '.agents', 'orchestrator.yaml'), yaml({ command, options: plain }));
    const raced = await verify(dir, ids);
    assert.equal(raced.record.unstable, true, command);
    assert.equal(raced.record.reusable, false);
    assert.ok(raced.drift.includes(named), command + ' ' + JSON.stringify(raced.drift));
    assert.ok(raced.drift.length <= 20);
    assert.ok(!('drift' in raced.record));
  }
});

test('PR evidence pilot: real verification, Quick reuse, dirty edits and failure', async () => {
  const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
  const { dir, ids } = await makeProject(yaml({ command: 'node probe.cjs', options }));
  async function report(expected) {
    const { stdout } = await execFileAsync(process.execPath,
      [cli, 'hooks', 'report', '--change', 'demo-change', '--json'], { cwd: dir });
    const snapshot = JSON.parse(stdout);
    assert.deepEqual(snapshot.checks.map(check => check.status), [expected]);
    return snapshot;
  }
  try {
    const source = join(dir, 'src', 'a.js');
    const runs = join(dir, 'runs.txt');
    await writeFile(join(dir, 'probe.cjs'), [
      "require('node:fs').appendFileSync('runs.txt', '1');",
      "require('node:assert/strict').equal(require('./src/a.js'), 'Email required');",
    ].join('\n'));
    await report('UNAVAILABLE');
    assert.equal(existsSync(runs), false);

    await writeFile(source, "module.exports = 'Email required';\n");
    await verify(dir, ids);
    await report('PASS');
    await writeFile(join(dir, 'openspec/changes/demo-change/handoff.md'),
      '## Done\n- quality: quick review=not-required build=SKIPPED lint=SKIPPED tests=PASS scope=full\n');
    assert.equal((await report('PASS')).session.mode, 'quick');
    assert.equal((await verify(dir, ids)).reused, true);
    assert.equal(await readFile(runs, 'utf8'), '1');

    await writeFile(source, "module.exports = 'Wrong message';\n");
    await report('STALE');
    assert.equal(await readFile(runs, 'utf8'), '1');
    await verify(dir, ids);
    await report('FAIL');
    assert.equal(await readFile(runs, 'utf8'), '11');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('shared verification identity across sessions requires one intact primary success', async t => {
  const outside = await mkdtemp(join(tmpdir(), 'verify-counter-'));
  const counter = join(outside, 'calls');
  const command = 'node probe.cjs';
  const {dir, ids} = await makeProject(yaml({ command, options }));
  t.after(async () => {
    for (const path of [dir, outside]) await rm(path, { recursive: true, force: true });
  });
  await writeFile(join(dir, 'probe.cjs'), "require('fs').appendFileSync(" + JSON.stringify(counter) + ", '1')");
  const change = 'demo-change';
  const tasks = join(dir, 'openspec/changes', change, 'tasks.md');
  await writeFile(tasks, '- [ ] 1.1 First\n  Files: src/a.js, src/b.js\n- [ ] 1.2 Second\n  Files: src/b.js, src/a.js\n- [ ] 1.3 Third\n  Files: src/b.js\n');
  const bind = (session, task) => bindSession({ projectDir: dir, ids, change, role: 'implementer', session, task });
  await bind('sess-1', '1.1');
  await bind('sess-2', '1.2');
  const pair = await Promise.all([verify(dir, ids), verify(dir, ids, {sessionId:'sess-2', taskId:'1.2'})]);
  const first = pair.find(r => !r.reused);
  assert.match(first.record.evidenceId, /^[a-f0-9]{64}$/);
  assert.equal(pair.filter(r => r.reused).length, 1);
  assert.equal(pair[0].record.evidenceId, pair[1].record.evidenceId);
  assert.equal(await readFile(counter, 'utf8'), '1');
  const store = changeStore(dir, ids, change);
  let last = first;
  for (const patch of [{postDigest:'bad'}, {exitCode:1}, {signal:'SIGTERM'}, {reusable:false},
    {evidenceId:null}, {scope:{mode:'narrowed',files:[]}}, {key:'other'}]) {
    await store.transact('verification-evidence', last.key, old => ({...old, ...patch}));
    const next = await verify(dir, ids);
    assert.equal(next.reused, false);
    assert.notEqual(next.record.evidenceId, last.record.evidenceId);
    last = next;
  }
  // A backup alone cannot authorize a hit, even when it contains the exact proof.
  await store.transact('verification-evidence', last.key, old => old);
  const root = await store.root();
  const primary = (await readdir(root, { recursive: true })).find(path => path.endsWith('/' + last.key + '.json'));
  await rm(join(root, primary));
  assert.equal(JSON.parse(await readFile(join(root, primary + '.last-good'), 'utf8')).evidenceId, last.record.evidenceId);
  assert.equal((await verify(dir, ids)).reused, false);
  const other = 'other-change';
  await mkdir(join(dir, 'openspec/changes', other));
  await writeFile(join(dir, 'openspec/changes', other, 'tasks.md'), await readFile(tasks));
  await bindSession({projectDir:dir, ids, change:other, role:'implementer', task:'1.1', session:'other'});
  await verify(dir,ids);
  assert.equal((await verify(dir,ids,{changeId:other,sessionId:'other'})).reused,false);
  const otherIds = { ...ids, worktreeId: 'different-tree' };
  await bindSession({projectDir:dir, ids:otherIds, change, role:'implementer', task:'1.1', session:'sess-1'});
  assert.equal((await verify(dir, otherIds)).reused,false);
  const narrowed = {narrowCommand:command, reason:'local'};
  assert.equal((await verify(dir, ids, narrowed)).reused, false);
  assert.equal((await verify(dir, ids, narrowed)).reused, true);
  assert.equal((await verify(dir, ids, {...narrowed, reason:'module'})).reused, false);
  assert.equal((await verify(dir, ids, {...narrowed, narrowCommand:command+' b'})).reused, false);
  assert.equal((await verify(dir, ids)).reused, true);
  assert.equal((await store.read('verification-evidence', 'latest')).key, last.key);
  await bind('sess-2','1.3');
  assert.equal((await verify(dir, ids, {sessionId:'sess-2', taskId:'1.3'})).reused, false);
  const {withLease} = await import('../bin/hooks/workflow/jobs.js');
  let pending;
  await withLease({projectDir:dir,ids}, async () => {
    pending = verify(dir, ids);
    await new Promise(resolve => setTimeout(resolve, 60));
    await bind('sess-1','1.3');
  });
  assert.equal((await pending).ok,false);
});

test('verification snapshots detect installed packages, executables, environment and Git state', async t => {
  const { dir, ids } = await makeProject(yaml({ command: 'probe-tool', options }));
  const bin = await mkdtemp(join(tmpdir(), 'hook-path-'));
  const original = process.env.PATH;
  t.after(async () => {
    process.env.PATH = original;
    delete process.env.AOK_UNKNOWN_INPUT;
    for (const path of [dir, bin]) await rm(path, { recursive: true, force: true });
  });
  process.env.PATH = bin + ':' + original;
  const tool = join(bin,'probe-tool');
  await writeFile(tool, '#!/bin/sh\nnode probe.cjs\n', { mode: 0o755 });
  await writeFile(join(dir,'.gitignore'), 'node_modules/\nignored.txt\n');
  const pkg = join(dir, 'node_modules', 'demo');
  await mkdir(pkg, {recursive:true});
  const file = join(pkg, 'index.js');
  await writeFile(file, 'one');
  const run = async reused => {
    const result = await verify(dir, ids);
    assert.equal(result.record?.status, 'full', result.reason);
    assert.equal(result.reused, reused);
  };
  await run(false);
  await run(true);
  await writeFile(file, 'two');
  await run(false);
  await writeFile(tool, '#!/bin/sh\nnode probe.cjs\n# revision\n');
  await run(false);
  process.env.AOK_UNKNOWN_INPUT = '';
  await run(false);
  process.env.AOK_UNKNOWN_INPUT = 'value';
  await run(false);
  delete process.env.AOK_UNKNOWN_INPUT;
  await run(false);
  await git(dir, ['commit', '--allow-empty', '-qm', 'head']);
  await run(false);
  const task = 'openspec/changes/demo-change/tasks.md';
  await writeFile(join(dir,task), '- [x] 1.1 Sample\n  Files: src/a.js\n');
  await git(dir,['add',task]);
  await run(true);
  await symlink('missing', join(pkg,'broken'));
  assert.equal((await verify(dir,ids)).ok,false);
  await rm(join(pkg,'broken'));
  await rm(join(dir,'.git'), {recursive:true});
  await bindSession({projectDir:dir, ids, change:'demo-change',role:'implementer',task:'1.1',session:'sess-1'});
  assert.equal((await verify(dir,ids)).ok,false);
});

test('Playwright requires final assertions in eligible files under the single configured root', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'browser-report-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await execFileAsync('git', ['init', '-q'], { cwd });
  await mkdir(join(cwd, 'tests'));
  for (const file of ['cart.spec.ts', 'tests/cart.spec.ts', 'tests/helper.ts', 'tests/ignored.spec.ts', 'tests/API_KEY.spec.ts']) {
    await writeFile(join(cwd, file), '');
  }
  await writeFile(join(cwd, '.gitignore'), 'ignored.spec.ts\n');
  await symlink(join(cwd, 'tests'), join(cwd, 'alias'));
  await symlink(join(cwd, 'tests/cart.spec.ts'), join(cwd, 'tests/link.spec.ts'));
  function parse(report, ran = {}, command = 'node run --reporter=json') {
    const parser = checkOutput(cwd, command);
    parser.push(Buffer.from(typeof report === 'string' ? report : JSON.stringify(report)));
    return parser.finish({ exitCode: 1, ...ran });
  }
  const valid = browserReport();
  assert.deepEqual(parse(valid).browserProof, { kind: 'playwright-assertion', path: 'tests/cart.spec.ts', line: 42, retry: 0, unexpected: 1 });
  await writeFile(join(cwd, 'tests/timeout.spec.ts'), '');
  assert.equal(parse(browserReport('timeout.spec.ts')).browserProof.path, 'tests/timeout.spec.ts');
  for (const file of ['helper.ts', 'ignored.spec.ts', 'link.spec.ts', 'API_KEY.spec.ts', '../tests/cart.spec.ts', join(cwd, 'cart.spec.ts')]) {
    assert.equal(parse(browserReport(file)).browserProof, undefined, file);
  }
  for (const change of [
    r => { r.config.rootDir = 'alias'; }, r => { r.stats.expected++; }, r => { r.errors.push({}); },
    (r, test) => { test.expectedStatus = 'failed'; }, (r, test) => { test.results[0].retry++; },
    (r, test) => { test.results.push({ retry: 1, status: 'passed' }); },
    (r, test) => { test.results[0].status = 'timedOut'; }, (r, test) => { test.results[0].errors = []; },
    (r, test, error) => { error.message = 'browserType.launch: failed'; },
    (r, test, error) => { error.message = 'expect(x)\n browserType.launch: failed'; },
    (r, test, error) => { error.location.file = join(cwd, 'cart.spec.ts'); },
    r => { r.deep = JSON.parse('['.repeat(32) + ']'.repeat(32)); },
  ]) {
    const report = browserReport();
    const test = report.suites[0].suites[0].specs[0].tests[0];
    change(report, test, test.results[0].errors[0]);
    assert.equal(parse(report).browserProof, undefined, String(change));
  }
  for (const ran of [{ exitCode: 0 }, { exitCode: 128 }, { timedOut: true }, { signal: 'SIGTERM' }, { error: true }]) {
    assert.equal(parse(valid, ran).browserProof, undefined);
  }
  assert.equal(parse(valid, {}, 'node run').browserProof, undefined);
  assert.equal(parse(JSON.stringify(valid) + '{}').browserProof, undefined);
  assert.equal(parse(JSON.stringify(valid) + 'é'.repeat(524288)).browserProof, undefined);
});

test('TAP exceptions need a unique top-level test and its own test frame, with no process exit', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'tap-exception-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await execFileAsync('git', ['init', '-q'], { cwd });
  for (const file of ['a.test.js', 'other.test.js', 'secret.test.js']) await writeFile(join(cwd, file), '');
  const input = ['TAP version 13', assertion('PRIVATE', 1, 'a.test.js').replace("  code: 'ERR_ASSERTION'", [
    "  type: 'test'", "  code: 'ERR_TEST_FAILURE'", '  stack: |-', '    TestContext.<anonymous> (a.test.js:4:2)',
  ].join('\n')), '1..1', '# tests 1', '# fail 1', ''].join('\n');
  const parse = (text, ran) => {
    const parser = checkOutput(cwd, 'node --test');
    parser.push(Buffer.from(text));
    const result = parser.finish({ exitCode: 1, ...ran });
    assert.deepEqual(result.cases, []);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|TestContext/);
    return result.exceptionProof;
  };
  assert.deepEqual(parse(input), { kind: 'node-test-exception', path: 'a.test.js', line: 3 });
  for (const text of [input.replace('TestContext', 'process'), input.replace('testCodeFailure', 'subtestsFailed'),
    input.replace('a.test.js:4', 'other.test.js:4'), input.replaceAll('a.test.js', 'secret.test.js'),
    input.replace('  stack:', '  exitCode: 1\n  stack:'), input.replace('stack:', 'error:'),
    input.replace('1..1\n# tests 1', '# Subtest: PRIVATE\nok 2 - PRIVATE\n1..2\n# tests 2'),
    input.replace('  type:', '  type: file\n  type:'), input.slice(0, -1), input + 'Bail out!\n']) {
    assert.equal(parse(text), undefined);
  }
  for (const ran of [{ timedOut: true }, { error: true }, { signal: 'SIGTERM' }, { exitCode: 128 }]) {
    assert.equal(parse(input, ran), undefined);
  }
});

test('TAP diagnostics allow an npm preamble and filter each location independently', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'npm-tap-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await execFileAsync('git', ['init', '-q'], { cwd });
  for (const file of ['a.test.js', 'red.cjs', 'secret.test.js']) await writeFile(join(cwd, file), '');
  const parser = checkOutput(cwd, 'npm run test');
  const paths = ['red.cjs', 'secret.test.js', ...Array(7).fill('a.test.js')];
  parser.push(Buffer.from(['> npm run test', '> node --test --test-reporter=tap', '', 'TAP version 13',
    ...paths.map((file, i) => assertion('SECRET_TITLE' + i, i + 1, file)), '1..9', '# fail 9', ''].join('\n')));
  const { cases, diagnostic } = parser.finish({ exitCode: 1 });
  assert.equal(cases.length, 9);
  assert.equal(diagnostic.omitted, 4);
  assert.deepEqual(diagnostic.locations, Array(5).fill({ path: 'a.test.js', line: 3 }));
  assert.doesNotMatch(JSON.stringify(diagnostic), /SECRET_TITLE|secret|red.cjs/);

  const long = 'a'.repeat(171) + '.test.js';
  await writeFile(join(cwd, long), '');
  const bounded = checkOutput(cwd, 'npm run test');
  bounded.push(Buffer.from(['TAP version 13', ...Array.from({ length: 5 }, (_, i) => assertion('é' + i, i + 1, long)),
    '1..5', '# fail 5', ''].join('\n')));
  const { diagnostic: block } = bounded.finish({ exitCode: 1 });
  assert.equal(block.omitted, 1);
  assert.equal(block.locations.length, 4);
  assert.ok(Buffer.byteLength(JSON.stringify(block)) <= 1024);
});
