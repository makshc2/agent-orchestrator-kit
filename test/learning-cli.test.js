import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as realFs from 'node:fs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { learningDecide, learningList, learningScan } from '../bin/agent-orchestrator.js';
import { buildDrafts } from '../bin/learning.js';

const CLI = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const UID = 4242;
const base = {
  source: 'add-a', ref: 'r1', kind: 'review', topic: 'hook-writes', role: 'Implementer',
  path: 'bin/hooks', rule: 'Avoid writes in hooks.', example: 'Report reads only.', reason: 'Hooks run often.', benefit: 'No side effects.',
};
const pair = [base, { ...base, source: 'add-b', ref: 'r2', kind: 'correction' }];

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'learning-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'openspec'), { recursive: true });
  const incidents = (list) => writeFileSync(join(root, 'openspec', 'learning.json'), JSON.stringify({ version: 1, incidents: list }));
  return { root, incidents };
}

function cli(root, args, nodeArgs = []) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [...nodeArgs, CLI, ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root, NO_COLOR: '1' },
  });
  return { status, stdout, stderr };
}

// Real files in a temp dir; lstat is faked so ancestors look root-owned and the project dir looks owned by UID.
function ledgerFixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'learning-ledger-cli-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'ledger');
  const dir = join(root, 'demo');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  const fs = {
    ...realFs,
    lstatSync(path, opts) {
      const info = realFs.lstatSync(path, opts);
      if (!info) return info;
      const fake = Object.create(info);
      if (path === dir) return Object.assign(fake, { uid: UID });
      if (root === path || root.startsWith(path === '/' ? '/' : path + '/')) return Object.assign(fake, { uid: 0, mode: info.mode & ~0o022 });
      return info;
    },
  };
  return { dir, ledger: { root, fs, uid: UID, platform: 'linux' } };
}

test('draft-only scan through the real CLI turns two incidents into one draft', (t) => {
  const { root, incidents } = project(t);
  incidents(pair);
  const [draft] = buildDrafts(pair);
  const text = cli(root, ['learning', 'scan']);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^Draft-only scan/);
  assert.equal(text.stdout.split(draft.digest).length - 1, 1);
  assert.match(text.stdout, /add-a\/r1 \(review\), add-b\/r2 \(correction\)/);
  const json = cli(root, ['learning', 'scan', '--json']);
  assert.equal(json.status, 0, json.stderr);
  const out = JSON.parse(json.stdout);
  assert.equal(out.mode, 'draft-only');
  assert.deepEqual(out.drafts.map((item) => item.draft), [draft]);

  incidents([base]);
  assert.match(cli(root, ['learning', 'scan']).stdout, /No learning drafts\./);
  writeFileSync(join(root, 'openspec', 'learning.json'), '{');
  const bad = cli(root, ['learning', 'scan']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Invalid learning input/);
});

test('list, decide and protected scan refuse without --project, with a bad slug or without a ledger', (t) => {
  const { root, incidents } = project(t);
  incidents(pair);
  const [draft] = buildDrafts(pair);
  const cases = [
    [['learning', 'list'], /requires --project/],
    [['learning', 'decide', 'approve', draft.digest, '--reason', 'Ok.'], /requires --project/],
    [['learning', 'list', '--project', '../x'], /lowercase slug/],
    [['learning', 'list', '--project', 'Demo'], /lowercase slug/],
    [['learning', 'scan', '--project', '../x'], /lowercase slug/],
    [['learning', 'list', '--project', 'demo'], /Learning ledger unavailable/],
    [['learning', 'scan', '--project', 'demo'], /Learning ledger unavailable/],
    [['learning', 'decide', 'approve', draft.digest, '--project', 'demo', '--reason', 'Ok.'], /refused/],
  ];
  for (const [args, message] of cases) {
    const result = cli(root, args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
  assert.deepEqual(readdirSync(join(root, 'openspec')), ['learning.json']);
});

test('authorized handlers list, decide and compare through an injected ledger fixture', async (t) => {
  const { root, incidents } = project(t);
  const { dir, ledger } = ledgerFixture(t);
  incidents(pair);
  const [draft] = buildDrafts(pair);
  const now = () => new Date(Date.UTC(2026, 0, 1));

  const empty = await learningList({ project: 'demo' }, { ledger });
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /History:\n {2}none\nActive advice:\n {2}none/);

  const approved = await learningDecide('approve', draft.digest, { project: 'demo', reason: 'Looks right.', ack: [] }, { cwd: root, ledger, now });
  assert.deepEqual(approved, { status: 0, stdout: `Recorded approve of ${draft.digest} as event 1 for demo.`, stderr: '' });
  assert.deepEqual(readdirSync(dir), ['000001.json']);

  const replay = await learningDecide('approve', draft.digest, { project: 'demo', reason: 'Again.' }, { cwd: root, ledger, now });
  assert.equal(replay.status, 1);
  assert.match(replay.stderr, /already decided/);

  const listed = await learningList({ project: 'demo', json: true }, { ledger });
  const data = JSON.parse(listed.stdout);
  assert.deepEqual(data.active, [draft]);
  assert.equal(data.history.length, 1);
  assert.equal(data.history[0].rationale, 'Looks right.');

  const scanned = JSON.parse((await learningScan({ project: 'demo', json: true }, { cwd: root, ledger })).stdout);
  assert.deepEqual(scanned, { mode: 'protected', drafts: [] });

  const disabled = await learningDecide('disable', draft.digest, { project: 'demo', reason: 'Retired.' }, { cwd: root, ledger, now });
  assert.equal(disabled.status, 0, disabled.stderr);
  const after = await learningList({ project: 'demo' }, { ledger });
  assert.match(after.stdout, /1 approve .* Looks right\.\n {2}2 disable .* Retired\.\nActive advice:\n {2}none/);
});

const TASKS = '## 1. Work\n\n- [ ] 1.1 Edit hooks\n  Files: bin/hooks/report.js\n  Do: Edit.\n  Done-when: Tests pass.\n';
const HANDOFF = '# Handoff\n\n## Closed role\nArchitect\n\n## Next command\n/opsx:apply later-change\n\n## Next role\nImplementer\n\n## Done\nPlanned.\n\n## Attach\n- tasks.md\n';
const KNOWLEDGE = {
  version: 1,
  entries: [{ id: 'read-only', source: 'add-a', kind: 'lesson', status: 'confirmed', roles: ['Implementer'], paths: ['bin/hooks'], text: 'Avoid writes.' }],
};
const quickCommands = [
  ['handoff', 'later-change', '--restore', '--no-metrics'],
  ['gate-check'],
  ['gate-check', '--tasks', 'later-change'],
  ['knowledge', '--role', 'Implementer', '--path', 'bin/hooks/report.js'],
];

function quickProject(t) {
  const { root } = project(t);
  const change = join(root, 'openspec', 'changes', 'later-change');
  mkdirSync(change, { recursive: true });
  writeFileSync(join(change, 'tasks.md'), TASKS);
  writeFileSync(join(change, 'handoff.md'), HANDOFF);
  writeFileSync(join(root, 'openspec', 'knowledge.json'), JSON.stringify(KNOWLEDGE));
  return root;
}

test('Quick commands give identical output and exit with malformed learning input', (t) => {
  const root = quickProject(t);
  const baseline = quickCommands.map((args) => cli(root, args));
  assert.equal(baseline[0].status, 0, baseline[0].stderr);
  assert.match(baseline[3].stdout, /Avoid writes/);
  for (const raw of ['{', '{"version":2}', JSON.stringify({ version: 1, incidents: [{ ...base, role: 'Nobody' }] })]) {
    writeFileSync(join(root, 'openspec', 'learning.json'), raw);
    assert.deepEqual(quickCommands.map((args) => cli(root, args)), baseline, raw);
  }
});

test('learning modules are never imported statically or by other commands', (t) => {
  const source = readFileSync(CLI, 'utf8');
  assert.doesNotMatch(source, /^\s*import\s[^(]*['"]\.\/learning(-ledger)?\.js['"]/m);
  assert.match(source, /await import\('\.\/learning\.js'\)/);

  if (typeof createRequire(import.meta.url)('node:module').registerHooks !== 'function') {
    t.skip('module.registerHooks is unavailable on this Node version');
    return;
  }
  const root = quickProject(t);
  writeFileSync(join(root, 'openspec', 'learning.json'), '{');
  const log = join(root, 'loaded.txt');
  const hook = join(root, 'trace.mjs');
  writeFileSync(hook, `import { registerHooks } from 'node:module';
import { appendFileSync } from 'node:fs';
registerHooks({ load(url, context, next) { appendFileSync(${JSON.stringify(log)}, url + '\\n'); return next(url, context); } });
`);
  const learning = [pathToFileURL(join(CLI, '..', 'learning.js')).href, pathToFileURL(join(CLI, '..', 'learning-ledger.js')).href];
  const loaded = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n') : []);
  for (const args of quickCommands) {
    rmSync(log, { force: true });
    cli(root, args, ['--import', pathToFileURL(hook).href]);
    assert.ok(loaded().some((url) => url.endsWith('/bin/agent-orchestrator.js')), `trace missing for ${args.join(' ')}`);
    for (const url of learning) assert.ok(!loaded().includes(url), `${args.join(' ')} loaded ${url}`);
  }
  rmSync(log, { force: true });
  cli(root, ['learning', 'list', '--project', 'demo'], ['--import', pathToFileURL(hook).href]);
  assert.ok(loaded().includes(learning[1]));
});
