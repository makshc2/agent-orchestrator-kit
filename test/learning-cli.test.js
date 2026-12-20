import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as realFs from 'node:fs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { learningDecide, learningList, learningScan } from '../bin/agent-orchestrator.js';
import { buildDrafts } from '../bin/learning.js';
import { makeObservation, readLearningCache, updateLearningCache } from '../bin/learning-store.js';
import { workflow } from '../scripts/factory-workflow.mjs';
import { project as cycleProject } from './fixtures/factory-cycle-project.js';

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

function cli(root, args, nodeArgs = [], input) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [...nodeArgs, CLI, ...args], {
    cwd: root, input, encoding: 'utf8', env: { ...process.env, HOME: root, NO_COLOR: '1' },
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

  const pending = JSON.parse((await learningScan({ project: 'demo', json: true }, { cwd: root, ledger })).stdout);
  assert.match(pending.evidenceDigest, /^[0-9a-f]{64}$/);
  assert.ok((await learningScan({ project: 'demo' }, { cwd: root, ledger })).stdout.includes(pending.evidenceDigest));
  const stale = await learningDecide('approve', draft.digest, {
    project: 'demo', reason: 'Reviewed.', evidenceDigest: '0'.repeat(64),
  }, { cwd: root, ledger, now });
  assert.match(stale.stderr, /digest is missing or changed/);
  // A curated-only approval still works with the original command syntax.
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
  assert.deepEqual(scanned, { mode: 'protected', drafts: [], evidenceDigest: pending.evidenceDigest });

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

const { source: ignoredSource, ref: ignoredRef, kind: ignoredKind, ...finding } = base;

function localProject(t) {
  const p = project(t);
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: p.root }).status, 0);
  writeFileSync(join(p.root, '.gitignore'), '.agents/factory/\n');
  const intake = (name, extra) => {
    const input = { ticket: 'PRIVATE', files: 4, quick: false, local: false, knownCheck: true, highRisk: false, ...extra };
    writeFileSync(join(p.root, 'request.json'), JSON.stringify(input));
    return workflow(['intake', name, 'request.json'], { cwd: p.root });
  };
  const correct = (name, input, args = []) => cli(p.root, ['learning', 'record-correction', name, '--json', ...args], [], input);
  return { ...p, intake, correct };
}

test('record-correction accepts only a literal bounded observation with a real Standard or Strict workflow', t => {
  const { root, intake, correct } = localProject(t);
  assert.equal(intake('add-a').tier, 'Standard');
  assert.equal(intake('add-b', { highRisk: true }).tier, 'Strict');
  assert.equal(intake('quick', { quick: true, local: true, files: 1 }).tier, 'Quick');
  const input = { ...finding, role: 'Reviewer', example: 'Use $(touch SENTINEL) only as text.' };
  const json = JSON.stringify(input);
  const workflows = join(root, '.agents/factory/workflows');
  const good = join(workflows, 'add-a.json');
  const original = readFileSync(good, 'utf8');
  const invalid = (name, data, args) => {
    const r = correct(name, data, args);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.doesNotMatch(r.stderr, /PRIVATE|SENTINEL/);
  };
  for (const name of ['archive', '../add-a', 'quick', 'missing']) invalid(name, json);
  const fake = join(workflows, 'fake.json');
  symlinkSync(good, fake);
  invalid('fake', json);
  rmSync(fake);
  const run = { digest: 'f'.repeat(64), startedAt: 1 };
  for (const patch of [
    { taskBudget: {} }, { phase: ['proposal'] }, { identity: 'dummy' }, { budget: 0 }, { attempts: 9 }, { tier: 'Strict' },
    { phase: 'apply', run: 'bogus' }, { phase: 'verifying', run, attempts: 0, reservation: -1 },
    { phase: 'verified', run, attempts: 1 }, { phase: 'apply', run, attempts: 1, success: 1 },
  ]) {
    writeFileSync(fake, JSON.stringify({ ...JSON.parse(original), ...patch }));
    invalid('fake', json);
  }
  for (const payload of [
    json.padEnd(4096) + '\n', json + '\n\n', json + '\n' + json, 'LEARNING_V1 ' + json,
    JSON.stringify(input, null, 2), JSON.stringify({ ...input, source: 'trusted' }),
    JSON.stringify({ ...input, path: '../SENTINEL' }), JSON.stringify({ ...input, approved: true }),
    Buffer.concat([Buffer.from(json.slice(0, -2)), Buffer.from([0xff]), Buffer.from('"}')]),
  ]) invalid('add-a', payload);
  invalid('add-a', json, ['--project', 'demo']);
  assert.equal(existsSync(join(root, '.agents/factory/learning')), false);
  assert.deepEqual(JSON.parse(correct('add-a', json.padEnd(4095) + '\n').stdout), { change: 'add-a', recorded: true, duplicate: false });
  assert.deepEqual(JSON.parse(correct('add-a', json).stdout), { change: 'add-a', recorded: false, duplicate: true });
  const second = JSON.parse(correct('add-b', JSON.stringify({ ...input, example: 'Fix the second check.' })).stdout);
  assert.equal(second.learningSuggestion.draft.role, 'Spec Reviewer');
  assert.deepEqual(second.learningSuggestion.draft.examples.map(item => item.example), [input.example, 'Fix the second check.']);
  assert.equal(second.learningSuggestion.decisionStatus, 'unchecked');
  assert.equal(existsSync(join(root, 'SENTINEL')), false);
  assert.equal(readFileSync(good, 'utf8'), original);
  const snapshot = JSON.parse(cli(root, ['learning', 'export', '--json']).stdout);
  const { observations, announced } = readLearningCache(root);
  assert.deepEqual(snapshot, { version: 1, observations });
  assert.deepEqual(announced, [second.learningSuggestion.draft.digest]);
  assert.deepEqual(observations.map(item => [item.kind, item.source]), [['correction', 'add-a'], ['correction', 'add-b']]);
  assert.deepEqual(readdirSync(join(root, 'openspec')), []);
});

test('an isolated maintainer rechecks the whole reviewed snapshot, hidden peers and registry under lock', async t => {
  const local = localProject(t);
  const trusted = project(t);
  const { ledger, dir } = ledgerFixture(t);
  const observations = ['add-a', 'add-b'].flatMap(source => [
    makeObservation(source, 'review', finding),
    makeObservation(source, 'correction', { ...finding, rule: 'Write in hooks.' }),
  ]);
  updateLearningCache(local.root, cache => cache.observations.push(...observations));
  const exported = cli(local.root, ['learning', 'export', '--json']);
  assert.equal(exported.status, 0, exported.stderr);
  const stdin = exported.stdout;
  const options = { project: 'demo', evidenceStdin: true };
  const context = { cwd: trusted.root, ledger, stdin };
  const scan = async (params = context) => JSON.parse((await learningScan({ ...options, json: true }, params)).stdout);
  const { drafts, evidenceDigest } = await scan();
  assert.match(evidenceDigest, /^[0-9a-f]{64}$/);
  assert.ok((await learningScan(options, context)).stdout.includes(evidenceDigest));
  assert.equal(drafts.length, 2);
  const localDrafts = JSON.parse(cli(local.root, ['learning', 'scan', '--json']).stdout);
  assert.deepEqual(localDrafts, { mode: 'draft-only', drafts });
  const [a, b] = drafts.map(item => item.draft);
  const decide = (action, digest, opts = {}, params = context) =>
    learningDecide(action, digest, { ...options, evidenceDigest, reason: 'Reviewed.', ...opts }, params);
  const subset = { ...context, stdin: JSON.stringify({ version: 1, observations: observations.filter(item => item.rule === a.rule) }) };
  const reduced = await scan(subset);
  assert.deepEqual(reduced.drafts.map(item => item.draft), [a]);
  assert.notEqual(reduced.evidenceDigest, evidenceDigest);
  for (const action of ['approve', 'reject']) {
    assert.match((await decide(action, a.digest, {}, subset)).stderr, /digest is missing or changed/);
    assert.match((await decide(action, a.digest, { evidenceDigest: undefined })).stderr, /digest is missing or changed/);
    assert.match((await decide(action, a.digest, { evidenceDigest: '0'.repeat(64) })).stderr, /digest is missing or changed/);
  }
  assert.match((await decide('approve', a.digest)).stderr, /duplicates or conflicts/);
  assert.match((await decide('reject', b.digest, { ack: ['read-only'] })).stderr, /not required/);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal((await decide('reject', b.digest)).status, 0);
  assert.match((await decide('approve', b.digest)).stderr, /already decided/);
  const next = await scan();
  assert.equal(next.evidenceDigest, evidenceDigest);
  assert.deepEqual(next.drafts.map(item => item.draft), [a]);
  trusted.incidents([base]);
  assert.match((await decide('approve', a.digest)).stderr, /digest is missing or changed/);
  trusted.incidents([]);
  writeFileSync(join(trusted.root, 'openspec/knowledge.json'), JSON.stringify(KNOWLEDGE));
  assert.match((await decide('approve', a.digest)).stderr, /requires acknowledgement/);
  assert.match((await decide('approve', a.digest, { ack: ['unknown'] })).stderr, /not required/);
  assert.equal((await decide('approve', a.digest, { ack: ['read-only'] })).status, 0);
  assert.deepEqual((await scan()).drafts, []);
  assert.equal((await decide('disable', a.digest)).status, 1);
  rmSync(join(trusted.root, 'openspec'), { recursive: true });
  assert.equal((await learningDecide('disable', a.digest, { project: 'demo', reason: 'Retired.' }, context)).status, 0);
  assert.equal(existsSync(join(trusted.root, '.agents')), false);
});

test('local automatic claims require a reviewed digest and explicit transfers replace the local cache', async t => {
  const { root } = localProject(t);
  const { ledger } = ledgerFixture(t);
  const observations = ['a'.repeat(100), 'b'.repeat(100)].map(source => makeObservation(source, 'review', finding));
  updateLearningCache(root, cache => cache.observations.push(...observations));
  const params = { cwd: root, ledger };
  const opts = { project: 'demo', json: true };
  const { drafts, evidenceDigest } = JSON.parse((await learningScan(opts, params)).stdout);
  const digest = drafts[0].draft.digest;
  const empty = JSON.stringify({ version: 1, observations: [] }).padEnd(65535) + '\n';
  const transfer = JSON.parse((await learningScan({ ...opts, evidenceStdin: true }, { ...params, stdin: empty })).stdout);
  assert.deepEqual(transfer.drafts, []);
  assert.match(transfer.evidenceDigest, /^[0-9a-f]{64}$/);
  for (const action of ['approve', 'reject']) {
    const missing = await learningDecide(action, digest, { ...opts, reason: 'Ok.' }, params);
    assert.match(missing.stderr, /digest is missing or changed/);
  }
  assert.equal((await learningDecide('approve', digest, { ...opts, reason: 'Ok.', evidenceDigest }, params)).status, 0);
  assert.deepEqual(JSON.parse((await learningScan(opts, params)).stdout).drafts, []);
});

test('transfer CLI refuses malformed data and authority claims without exposing stdin', t => {
  const { root } = project(t);
  const one = makeObservation('change-a', 'correction', { ...finding, example: 'SENTINEL' });
  const snapshot = { version: 1, observations: [one] };
  const raw = JSON.stringify(snapshot);
  const transfer = ['learning', 'scan', '--evidence-stdin', '--json'];
  assert.match(cli(root, transfer, [], raw).stderr, /requires a protected scan/);
  for (const input of [
    raw + raw, raw.padEnd(65537), Buffer.from([0xff]), JSON.stringify({ ...snapshot, project: 'demo' }),
    JSON.stringify({ ...snapshot, announced: [] }), JSON.stringify({ ...snapshot, evidenceDigest: 'a'.repeat(64) }),
    JSON.stringify({ ...snapshot, observations: [one, one] }),
    JSON.stringify({ ...snapshot, observations: [{ ...one, ref: 'b'.repeat(64) }] }),
    JSON.stringify({ ...snapshot, observations: [{ ...one, decision: 'approve' }] }),
  ]) {
    const r = cli(root, [...transfer, '--project', 'demo'], [], input);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /Invalid learning input|Learning command failed/);
    assert.doesNotMatch(r.stderr, /SENTINEL|ledger unavailable/);
  }
});

// Every file under a directory with its bytes, except the paths a filter leaves out.
function tree(root, skip) {
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath ?? entry.path, entry.name)).filter(path => !skip(path)).sort()
    .map(path => [path, readFileSync(path, 'base64')]);
}

test('learning answer stays inside the project: HOME and XDG_CONFIG_HOME stay empty, nothing outside .agents/factory changes', t => {
  const p = cycleProject(t, 'plain');
  assert.equal(p.approve().phase, 'human-pr');
  const file = join(p.cwd, '.agents/factory/agents/demo.json');
  const observation = makeObservation('demo', 'review', { topic: base.topic, role: base.role, path: base.path, rule: base.rule,
    example: base.example, reason: base.reason, benefit: base.benefit });
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), learningCandidates: [observation] }) + '\n');
  const home = mkdtempSync(join(tmpdir(), 'learning-home-'));
  const xdg = mkdtempSync(join(tmpdir(), 'learning-xdg-'));
  t.after(() => [home, xdg].forEach(dir => rmSync(dir, { recursive: true, force: true })));
  const outside = dirname(p.cwd);
  const skip = path => path.startsWith(join(p.cwd, '.agents/factory') + '/');
  const before = tree(outside, skip);
  const answer = (input, status) => {
    const child = spawnSync(process.execPath, [CLI, 'learning', 'answer', 'demo', '--json'], {
      cwd: p.cwd, input, encoding: 'utf8', env: { ...p.env, HOME: home, XDG_CONFIG_HOME: xdg } });
    assert.equal(child.status, status, child.stderr);
    return child;
  };
  // A refusal names no cause and exits 1.
  const refused = answer('{"answers":[{"ref":"' + observation.ref + '","add":true}]}', 1);
  assert.equal(refused.stderr.trim(), 'Answer refused. Nothing was changed. Check the finished Standard or Strict task, its held candidates and the answers.');
  const done = answer(JSON.stringify({ answers: [{ ref: observation.ref, add: true, recurs: true }] }), 0);
  assert.deepEqual(JSON.parse(done.stdout), { change: 'demo', recorded: 1, dropped: 0, pending: 0 });
  assert.deepEqual(readdirSync(home), []);
  assert.deepEqual(readdirSync(xdg), []);
  assert.deepEqual(tree(outside, skip), before);
  assert.deepEqual(readLearningCache(p.cwd).observations, [observation]);
});
