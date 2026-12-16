import { cliMessages } from "../scripts/factory-cli-messages.mjs";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { scopeIds } from '../bin/hooks/adapters/shared.js';
import { bindSession } from '../bin/hooks/binding.js';
import { readVerifierConfig, runVerification } from '../bin/hooks/workflow/evidence.js';
import { PROOF_MARKER } from '../bin/hooks/workflow/learning-proof.js';
import { fingerprint } from '../bin/hooks/workflow/fingerprint.js';
import { changeStore } from '../bin/hooks/workflow/stores.js';
import {
  buildReport,
  classifyRecord,
  deriveMetrics,
  parseQualityLine,
  readScopedEvidence,
  renderJson,
  renderMarkdown,
  ReportInputError,
} from '../bin/hooks/workflow/pr-report.js';

const KIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(KIT_ROOT, 'bin', 'agent-orchestrator.js');
const CHANGE = 'demo-change';
const REQ_A = 'report#Export works';
const REQ_B = 'report#Gaps are shown';

const SPEC = `## ADDED Requirements

### Requirement: Export works

The CLI SHALL export.

#### Scenario: ok
- **WHEN** run
- **THEN** exports

## MODIFIED Requirements

### Requirement: Gaps are shown

Gaps SHALL show.

#### Scenario: ok
- **WHEN** run
- **THEN** shows

## REMOVED Requirements

### Requirement: Old thing
`;

function git(dir, args) {
  execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { stdio: 'ignore' });
}

function makeProject({ command = 'node probe.cjs', handoff = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aok-pr-report-'));
  git(dir, ['init', '--quiet']);
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, '.agents'));
  const change = join(dir, 'openspec', 'changes', CHANGE);
  mkdirSync(join(change, 'specs', 'report'), { recursive: true });
  writeFileSync(join(dir, 'src', 'a.js'), 'base\n');
  writeFileSync(join(dir, 'probe.cjs'), "require('node:fs').writeFileSync('runs.txt','1');\n");
  writeFileSync(join(dir, '.agents', 'orchestrator.yaml'), `verifier:\n  test_command: ${command}\n`);
  writeFileSync(join(change, 'specs', 'report', 'spec.md'), SPEC);
  writeFileSync(join(change, 'tasks.md'), '## 1. Work\n\n- [x] 1.1 First\n- [ ] 1.2 Second\n  Files: src/a.js\n');
  if (handoff !== null) writeFileSync(join(change, 'handoff.md'), handoff);
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'base', '--quiet']);
  return { dir, ids: scopeIds(dir) };
}

async function verify(dir, ids, session, options = {}) {
  await bindSession({ projectDir: dir, ids, change: CHANGE, role: 'implementer', task: '1.2', session });
  const result = await runVerification({ projectDir: dir, ids, changeId: CHANGE, sessionId: session, ...options });
  assert.equal(result.ok, true, result.reason);
  return result;
}

async function current(dir) {
  const verifier = readVerifierConfig(dir);
  const fp = await fingerprint(dir, CHANGE, verifier.options);
  return { digest: fp.digest, baseDigest: verifier.baseDigest };
}

async function seed(dir, ids, key, record) {
  const store = changeStore(dir, ids, CHANGE);
  await store.transact('verification-evidence', key, () => record);
  return store;
}

function execution(cur, overrides = {}) {
  return {
    status: 'full',
    testsLine: 'tests: green (exit 0)',
    baseDigest: cur.baseDigest,
    actualDigest: cur.baseDigest,
    scope: { mode: 'full', files: ['src/a.js'] },
    exitCode: 0,
    reusable: true,
    unstable: false,
    inputDigest: cur.digest,
    postDigest: cur.digest,
    ...overrides,
  };
}

function treeState(dir) {
  const rows = [];
  const walk = (path) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const stats = statSync(full);
        rows.push(`${full}\t${stats.size}\t${stats.mtimeMs}`);
      }
    }
  };
  walk(dir);
  return rows.sort().join('\n');
}

function cli(dir, args) {
  return spawnSync(process.execPath, [CLI, 'hooks', 'report', ...args], { cwd: dir, encoding: 'utf8', timeout: 60000 });
}

// --- 1.2 ----------------------------------------------------------------------------------

test('scoped evidence listing is read-only, worktree-isolated and flags corrupt primaries', async () => {
  const { dir, ids } = makeProject();
  try {
    const before = treeState(dir);
    assert.deepEqual(await readScopedEvidence({ projectDir: dir, ids, changeId: CHANGE }), []);
    assert.equal(treeState(dir), before, 'absent state: nothing created');
    assert.equal(existsSync(join(dir, '.git', 'aok-hooks')), false);

    const cur = await current(dir);
    const store = await seed(dir, ids, 'key-full', execution(cur));
    await store.transact('verification-evidence', 'latest', () => execution(cur));
    await seed(dir, { ...ids, worktreeId: 'wt-other' }, 'key-elsewhere', execution(cur));
    // corrupt primary with a good backup next to it: reported, never promoted
    await store.transact('verification-evidence', 'key-corrupt', () => execution(cur));
    await store.transact('verification-evidence', 'key-corrupt', () => execution(cur, { status: 'failed' }));
    const root = execFileSync('git', ['-C', dir, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim();
    const files = execFileSync('find', [join(root, 'aok-hooks'), '-name', 'key-corrupt.json'], { encoding: 'utf8' }).trim().split('\n');
    assert.equal(files.length, 1);
    writeFileSync(files[0], '{not json');

    const populated = treeState(dir);
    const listed = await readScopedEvidence({ projectDir: dir, ids, changeId: CHANGE });
    assert.deepEqual(listed.map((entry) => entry.key), ['key-corrupt', 'key-full'], 'latest copy and other worktree are excluded');
    assert.equal(listed.find((entry) => entry.key === 'key-corrupt').corrupt, true);
    assert.equal(readFileSync(files[0], 'utf8'), '{not json', 'backup not promoted');
    assert.equal(treeState(dir), populated, 'populated state: filesystem unchanged');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a latest copy next to the primary record does not add a check', async () => {
  const { dir, ids } = makeProject({ command: 'node --version' });
  try {
    const first = await verify(dir, ids, 'first');
    const second = await verify(dir, ids, 'second');
    assert.equal(second.reused, true);
    assert.equal(second.record.evidenceId, first.record.evidenceId);
    const before = treeState(dir);
    const report = await buildReport({ projectDir: dir, ids, changeId: CHANGE });
    assert.deepEqual(report.checks.map(({ key, evidenceId }) => ({ key, evidenceId })), [
      { key: first.key, evidenceId: first.record.evidenceId },
    ]);
    assert.match(first.record.evidenceId, /^[a-f0-9]{64}$/);
    assert.equal(report.metrics.checksByStatus.PASS, 1);
    assert.equal(treeState(dir), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- 1.3 ----------------------------------------------------------------------------------

test('classification rejects incomplete successes and keeps the original outcome and scope', () => {
  const cur = { digest: 'D', baseDigest: 'B', unstable: false };
  const rec = (value) => ({ key: 'k', ok: true, value: { baseDigest: 'B', inputDigest: 'D', postDigest: 'D', unstable: false, scope: { mode: 'full' }, ...value } });
  assert.deepEqual(
    [classifyRecord(rec({ status: 'full' }), cur).status, classifyRecord(rec({ status: 'full' }), cur).scope],
    ['UNAVAILABLE', 'full'],
  );
  const narrowed = classifyRecord(rec({ status: 'narrowed', scope: { mode: 'narrowed' } }), cur);
  assert.deepEqual([narrowed.status, narrowed.scope, narrowed.reason], ['UNAVAILABLE', 'narrowed', 'invalid-success']);
  assert.equal(classifyRecord(rec({ status: 'failed' }), cur).status, 'FAIL');
  const accepted = classifyRecord(rec({ status: 'accepted-preexisting-failure' }), cur);
  assert.deepEqual([accepted.status, accepted.accepted, accepted.outcome], ['FAIL', true, 'accepted-preexisting-failure']);
  assert.equal(classifyRecord(rec({ status: 'timeout' }), cur).status, 'TIMEOUT');
  assert.equal(classifyRecord({ key: 'k', ok: true, value: { status: 'skipped-no-command', inputDigest: null } }, cur).status, 'SKIPPED');
  assert.equal(classifyRecord({ key: 'k', ok: false, corrupt: true }, cur).status, 'UNAVAILABLE');
  assert.equal(classifyRecord(rec({ status: 'full', inputDigest: 'OLD', postDigest: 'OLD' }), cur).status, 'STALE');

  // not-run after a concurrent edit: STALE only, original outcome kept
  const concurrent = classifyRecord(rec({ status: 'not-run', unstable: true, inputDigest: 'D', postDigest: 'E' }), cur);
  assert.deepEqual([concurrent.status, concurrent.outcome], ['STALE', 'not-run']);
  // not-run without any sign of drift: UNAVAILABLE only
  const quiet = classifyRecord(rec({ status: 'not-run' }), cur);
  assert.deepEqual([quiet.status, quiet.outcome, quiet.reason], ['UNAVAILABLE', 'not-run', 'not-run']);
  // a success without fingerprints never passes
  assert.equal(classifyRecord(rec({ status: 'full', postDigest: null }), cur).status, 'UNAVAILABLE');
});

test('dirty edits at the same HEAD and command drift make passes STALE; narrowed never counts as full', async () => {
  const { dir, ids } = makeProject({ command: 'node --version' });
  try {
    const full = await verify(dir, ids, 'full');
    const narrow = await verify(dir, ids, 'narrow', { narrowCommand: 'node -v', reason: 'busy' });
    let report = await buildReport({ projectDir: dir, ids, changeId: CHANGE });
    assert.deepEqual(report.checks.map((c) => `${c.key}:${c.status}:${c.scope}`),
      [`${full.key}:PASS:full`, `${narrow.key}:PASS:narrowed`].sort());

    await seed(dir, ids, full.key, { ...full.record, reusable: false });
    report = await buildReport({ projectDir: dir, ids, changeId: CHANGE });
    assert.equal(report.checks.find((c) => c.key === full.key).status, 'UNAVAILABLE');
    assert.equal(report.checks.find((c) => c.key === narrow.key).status, 'PASS');
    const replacement = await verify(dir, ids, 'replacement');
    assert.equal(replacement.key, full.key);
    assert.notEqual(replacement.record.evidenceId, full.record.evidenceId);

    writeFileSync(join(dir, 'src', 'a.js'), 'dirty\n');
    report = await buildReport({ projectDir: dir, ids, changeId: CHANGE });
    assert.deepEqual(report.checks.map((c) => c.status), ['STALE', 'STALE']);
    assert.deepEqual(report.checks.map((c) => c.outcome).sort(), ['full', 'narrowed']);

    writeFileSync(join(dir, 'src', 'a.js'), 'base\n');
    writeFileSync(join(dir, '.agents', 'orchestrator.yaml'), 'verifier:\n  test_command: node other.cjs\n');
    report = await buildReport({ projectDir: dir, ids, changeId: CHANGE });
    assert.deepEqual(report.checks.map((c) => `${c.status}:${c.reason}`), ['STALE:command-changed', 'STALE:command-changed']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a configured command without evidence is UNAVAILABLE', async () => {
  const { dir, ids } = makeProject();
  try {
    const report = await buildReport({ projectDir: dir, ids, changeId: CHANGE });
    assert.deepEqual(report.checks.map((c) => `${c.key}:${c.status}:${c.reason}`), ['configured:UNAVAILABLE:no-evidence']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- 2.1 ----------------------------------------------------------------------------------

test('traceability: linked and unlinked requirements, unknown review, every invalid input class rejected', async () => {
  const { dir, ids } = makeProject({ command: 'node --version' });
  try {
    const { key } = await verify(dir, ids, 'full');
    const plain = await buildReport({ projectDir: dir, ids, changeId: CHANGE });
    assert.deepEqual(plain.requirements.map((r) => r.id), [REQ_A, REQ_B], 'REMOVED requirements are not indexed');
    assert.deepEqual(plain.tasks, ['1.1', '1.2']);
    assert.equal(plain.review.status, 'unknown');
    assert.equal(plain.metrics.openFindingsBySeverity, null);

    const good = { version: 1, change: CHANGE, links: [{ requirement: REQ_A, task: '1.1', check: key }], findings: [] };
    const linked = await buildReport({ projectDir: dir, ids, changeId: CHANGE, input: good });
    assert.deepEqual(linked.requirements.map((r) => r.links.length), [1, 0]);
    assert.ok(linked.gaps.some((gap) => gap.id === REQ_B && gap.reason === 'unlinked'));

    const finding = { id: 'F1', severity: 'high', state: 'open', summary: 'x' };
    const bad = [
      { ...good, version: 2 },
      { ...good, change: 'other' },
      { ...good, extra: true },
      { ...good, links: {} },
      { ...good, links: [{ requirement: 'report#Nope', task: '1.1', check: key }] },
      { ...good, links: [{ requirement: REQ_A, task: '9.9', check: key }] },
      { ...good, links: [{ requirement: REQ_A, task: '1.1', check: 'missing' }] },
      { ...good, links: [{ requirement: REQ_A, task: '', check: key }] },
      { ...good, findings: [finding, { ...finding }] },
      { ...good, findings: [{ ...finding, severity: 'blocker' }] },
      { ...good, findings: [{ ...finding, state: 'wip' }] },
      { ...good, findings: [{ ...finding, summary: '' }] },
      { ...good, findings: [{ ...finding, note: 'x' }] },
      null,
    ];
    for (const input of bad) {
      await assert.rejects(buildReport({ projectDir: dir, ids, changeId: CHANGE, input }), ReportInputError, JSON.stringify(input));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- 2.2 ----------------------------------------------------------------------------------

test('metrics: two passes on one of two requirements give 1/2; zero requirements give a null ratio', () => {
  const checks = [{ key: 'a', status: 'PASS' }, { key: 'b', status: 'PASS' }, { key: 'c', status: 'STALE' }];
  const links = [
    { requirement: 'r#1', task: '1.1', check: 'a' },
    { requirement: 'r#1', task: '1.2', check: 'b' },
    { requirement: 'r#2', task: '1.1', check: 'c' },
  ];
  const findings = [
    { id: 'F1', severity: 'high', state: 'open', summary: 's' },
    { id: 'F2', severity: 'high', state: 'resolved', summary: 's' },
  ];
  const metrics = deriveMetrics({ checks, requirements: ['r#1', 'r#2'], links, findings });
  assert.deepEqual(metrics.coverage, { linked: 1, total: 2, ratio: 0.5 });
  assert.equal(metrics.checksByStatus.PASS, 2);
  assert.equal(metrics.checksByStatus.STALE, 1);
  assert.deepEqual(metrics.openFindingsBySeverity, { critical: 0, high: 1, medium: 0, low: 0 });
  assert.equal(deriveMetrics({ checks, requirements: [], links: [], findings: null }).coverage.ratio, null);
});

for (const mixed of [true, false]) {
  test(`report rendering preserves default bytes and summarizes ${mixed ? 'mixed' : 'empty'} checks on request`, () => {
    const statuses = ['PASS', 'FAIL', 'TIMEOUT', 'SKIPPED', 'STALE', 'UNAVAILABLE'];
    const checks = mixed ? statuses.map((status, i) => ({
      key: `check-${i}`, status, scope: 'full', outcome: status === 'STALE' ? 'full' : null, reason: 'fixture',
    })) : [];
    const report = {
      change: 'demo', reportFingerprint: 'abc', checks, requirements: [], review: { status: 'unknown' },
      metrics: deriveMetrics({ checks, requirements: [], links: [], findings: null }),
      session: { mode: 'quick', review: 'ok', build: 'PASS', lint: 'PASS', tests: 'PASS', scope: 'full' },
      gaps: [],
    };
    const json = JSON.stringify(report, null, 2) + '\n';
    const details = mixed ? `| Check | Status | Scope | Outcome | Reason |
| --- | --- | --- | --- | --- |
| check-0 | PASS | full | none | fixture |
| check-1 | FAIL | full | none | fixture |
| check-2 | TIMEOUT | full | none | fixture |
| check-3 | SKIPPED | full | none | fixture |
| check-4 | STALE | full | full | fixture |
| check-5 | UNAVAILABLE | full | none | fixture |` : '_No verification checks are configured or recorded._';
    const counts = mixed
      ? 'PASS=1 FAIL=1 TIMEOUT=1 STALE=1 SKIPPED=1 UNAVAILABLE=1'
      : 'PASS=0 FAIL=0 TIMEOUT=0 STALE=0 SKIPPED=0 UNAVAILABLE=0';
    const markdown = `# PR evidence: demo

Report fingerprint: \`abc\`

## Current checks

${details}

## Requirements

Linked current passes: 0/0


## Review

Review data: unknown (no --input supplied)

## Check counts

${counts}

## Latest session summary (historical, not current evidence)

Mode: quick · review=ok build=PASS lint=PASS tests=PASS scope=full

## Gaps

none
`;
    const summary = mixed ? 'Checks: 1 passed, 2 failed, 3 unavailable' : 'Checks: 0 passed, 0 failed, 0 unavailable';
    assert.equal(renderMarkdown(report), markdown);
    assert.equal(renderMarkdown(report, { summarizeChecks: true }), markdown.replace(details, `${summary}\n\n${details}`));
    const pl = renderMarkdown(report, { summarizeChecks: true, messages: cliMessages.pl });
    assert.match(pl, /## Bieżące kontrole/);
    assert.ok(pl.includes(mixed ? "Kontrole: udane 1, nieudane 2, niedostępne 3" : "Kontrole: udane 0, nieudane 0, niedostępne 0"));
    assert.equal(renderMarkdown(report), markdown);
    assert.equal(renderJson(report), json);
  });
}

test('quality line: quick/full markers parsed, legacy or invalid markers stay unknown', () => {
  const quick = parseQualityLine('## Done\n- tests: 3/3\n- quality: quick review=APPROVE build=PASS lint=PASS tests=PASS scope=narrowed\n\n## Blocked\nnone\n');
  assert.deepEqual([quick.mode, quick.scope, quick.counts], ['quick', 'narrowed', { PASS: 3 }]);
  assert.equal(parseQualityLine('## Done\n`quality: full review=not-required build=PASS lint=FAIL tests=STALE scope=full`\n').mode, 'full');
  assert.equal(parseQualityLine('## Done\n- tests: 3/3\n').mode, 'unknown');
  assert.equal(parseQualityLine('## Done\nquality: quick review=APPROVE build=GREEN lint=PASS tests=PASS scope=full\n').mode, 'unknown');
  assert.equal(parseQualityLine('## Blocked\nquality: quick review=APPROVE build=PASS lint=PASS tests=PASS scope=full\n').mode, 'unknown');
});

test('manual quick results add no current passes; finding edits change only identity and review data', async () => {
  const handoff = '# Handoff\n\n## Done\n- quality: quick review=APPROVE build=PASS lint=PASS tests=PASS scope=narrowed\n\n## Blocked\nnone\n';
  const { dir, ids } = makeProject({ handoff, command: 'node --version' });
  try {
    const { key } = await verify(dir, ids, 'full');
    const quickOnly = await buildReport({ projectDir: dir, ids: { ...ids, worktreeId: 'wt-none' }, changeId: CHANGE });
    assert.equal(quickOnly.session.mode, 'quick');
    assert.equal(quickOnly.metrics.checksByStatus.PASS, 0, 'the session summary never becomes a current pass');
    assert.equal(quickOnly.metrics.coverage.linked, 0);

    const input = (summary) => ({
      version: 1,
      change: CHANGE,
      links: [{ requirement: REQ_A, task: '1.1', check: key }],
      findings: [{ id: 'F1', severity: 'low', state: 'open', summary }],
    });
    const one = await buildReport({ projectDir: dir, ids, changeId: CHANGE, input: input('first') });
    const two = await buildReport({ projectDir: dir, ids, changeId: CHANGE, input: input('second') });
    assert.notEqual(one.reportFingerprint, two.reportFingerprint);
    assert.notDeepEqual(one.review, two.review);
    for (const field of ['checks', 'requirements', 'tasks', 'links', 'metrics', 'session', 'gaps', 'inputDigest']) {
      assert.deepEqual(one[field], two[field], field);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- 2.3 ----------------------------------------------------------------------------------

test('hooks report CLI: both formats, deterministic, redacted, no writes or test runs; invalid targets fail', async () => {
  const { dir, ids } = makeProject();
  try {
    const cur = await current(dir);
    await seed(dir, ids, 'key-fail', execution(cur, {
      status: 'failed',
      exitCode: 1,
      testsLine: 'tests: red SECRET_LOG_LINE',
      scope: { mode: 'narrowed', reason: 'SECRET_REASON', files: [join(dir, 'src', 'a.js')] },
      environment: [{ name: 'SECRET_ENV_NAME', digest: 'x' }],
    }));
    const inputPath = join(tmpdir(), `aok-pr-input-${process.pid}.json`);
    writeFileSync(inputPath, JSON.stringify({
      version: 1,
      change: CHANGE,
      links: [{ requirement: REQ_A, task: '1.1', check: 'key-fail' }],
      findings: [{ id: 'F1', severity: 'medium', state: 'open', summary: 'Use *safe* <b>text</b>' }],
    }));
    const before = treeState(dir);
    const md1 = cli(dir, ['--change', CHANGE, '--input', inputPath]);
    const md2 = cli(dir, ['--change', CHANGE, '--input', inputPath]);
    const json = cli(dir, ['--change', CHANGE, '--input', inputPath, '--json']);
    rmSync(inputPath, { force: true });
    for (const res of [md1, md2, json]) assert.equal(res.status, 0, res.stderr);
    assert.equal(md1.stdout, md2.stdout, 'deterministic repeat');
    assert.equal(treeState(dir), before, 'no writes');
    assert.equal(existsSync(join(dir, 'runs.txt')), false, 'the verifier command never runs');

    const report = JSON.parse(json.stdout);
    assert.equal(report.version, 1);
    assert.equal(report.checks[0].status, 'FAIL');
    assert.match(md1.stdout, new RegExp(report.reportFingerprint));
    assert.match(md1.stdout, /\| key_fail|key-fail \| FAIL/);
    assert.match(md1.stdout, /Use \\\*safe\\\* \\<b\\>text\\<\/b\\>/, 'markdown escaped');
    for (const out of [md1.stdout, json.stdout]) {
      for (const secret of ['SECRET_LOG_LINE', 'SECRET_REASON', 'SECRET_ENV_NAME', 'node probe.cjs', dir]) {
        assert.ok(!out.includes(secret), `leaked ${secret}`);
      }
    }

    for (const name of ['../escape', 'missing-change', 'archive']) {
      const res = cli(dir, ['--change', name]);
      assert.equal(res.status, 1, name);
      assert.equal(res.stdout, '');
      assert.match(res.stderr, /hooks report:/);
    }
    const badInput = join(tmpdir(), `aok-pr-bad-${process.pid}.json`);
    writeFileSync(badInput, JSON.stringify({ version: 2, change: CHANGE }));
    const rejected = cli(dir, ['--change', CHANGE, '--input', badInput]);
    rmSync(badInput, { force: true });
    assert.equal(rejected.status, 1);
    assert.equal(rejected.stdout, '', 'no partial report');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('private failure proof preserves the bytes and fingerprint of both public reports', async t => {
  const { dir, ids } = makeProject({ command: 'node --test --test-reporter=tap probe.cjs' });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'probe.cjs'), "require('node:test')('PRIVATE TITLE', () => require('node:assert').fail('PRIVATE LOG'));\n");
  async function snapshot(privatePipe) {
    const session = privatePipe ? 'private-session' : 'ordinary-session';
    await bindSession({ projectDir: dir, ids, change: CHANGE, role: 'implementer', task: '1.2', session });
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env[PROOF_MARKER];
    if (privatePipe) env[PROOF_MARKER] = createHash('sha256').update(session).digest('hex');
    const verification = spawnSync(process.execPath, [CLI, 'hooks', 'verify', '--change', CHANGE, '--session', session], {
      cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe'], timeout: 30000,
    });
    assert.equal(verification.status, 0, verification.stderr);
    if (privatePipe) assert.equal(JSON.parse(verification.output[3]).cases.length, 1);
    else assert.equal(verification.output[3], '');
    const report = (...args) => execFileSync(process.execPath, [CLI, ...args], { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
    const hooks = ['hooks', 'report', '--change', CHANGE];
    const factory = ['factory', 'report', CHANGE];
    const json = report(...hooks, '--json');
    const parsed = JSON.parse(json);
    assert.equal(parsed.checks[0].status, 'FAIL');
    assert.equal(report(...factory, '--json'), json);
    const markdown = report(...hooks);
    const summary = report(...factory);
    for (const output of [markdown, summary, json]) {
      assert.ok(output.includes(parsed.reportFingerprint));
      assert.doesNotMatch(output, /PRIVATE|sessionDigest|cases|probe\.cjs/);
    }
    return { json, markdown, summary };
  }
  assert.deepEqual(await snapshot(false), await snapshot(true));
});

test('the report module stays out of gates, completion, jobs and the network', () => {
  const source = readFileSync(join(KIT_ROOT, 'bin', 'hooks', 'workflow', 'pr-report.js'), 'utf8');
  for (const forbidden of ['completion.js', 'jobs.js', 'worker.js', 'node:child_process', 'node:http', 'node:https', 'node:net', 'writeFile', 'transact(']) {
    assert.ok(!source.includes(forbidden), `pr-report.js must not use ${forbidden}`);
  }
  assert.equal(typeof renderMarkdown, 'function');
});

test('replacement of a narrow-only PATH executable invalidates its report and cache', async t => {
  const { dir, ids } = makeProject({ command: 'node -v' });
  const bin = mkdtempSync(join(tmpdir(), 'report-tools-'));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    for (const root of [dir, bin]) rmSync(root, { recursive: true, force: true });
  });
  process.env.PATH = bin + ':' + path;
  const tool = join(bin, 'private-tool');
  writeFileSync(tool, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const narrow = { narrowCommand: 'exec private-tool', reason: 'busy' };
  const run = await verify(dir, ids, 'narrow', narrow);
  assert.equal(JSON.stringify(run.record).includes('private-tool'), false);
  const status = async () => (await buildReport({ projectDir: dir, ids, changeId: CHANGE })).checks[0].status;
  assert.equal(await status(), 'PASS');
  writeFileSync(tool, '#!/bin/sh\n# replacement\nexit 0\n');
  assert.equal(await status(), 'STALE');
  assert.equal((await verify(dir, ids, 'next', narrow)).reused, false);
  writeFileSync(join(dir, '.agents/orchestrator.yaml'), 'verifier:\n  test_command: PATH=' + bin + ' private-tool\n');
  assert.equal((await fingerprint(dir, CHANGE)).unstable, true);
});

test('a project-relative narrowed tool stays current until its content changes', async t => {
  const { dir, ids } = makeProject({ command: 'node -v' });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tool = join(dir, 'src', 'local-tool');
  writeFileSync(tool, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const narrow = { narrowCommand: './src/local-tool', reason: 'busy' };
  const status = async () => (await buildReport({ projectDir: dir, ids, changeId: CHANGE })).checks[0].status;
  await verify(dir, ids, 'first', narrow);
  assert.equal(await status(), 'PASS');
  assert.equal((await verify(dir, ids, 'second', narrow)).reused, true);
  writeFileSync(tool, '#!/bin/sh\nexit 1\n');
  assert.equal(await status(), 'STALE');
});
