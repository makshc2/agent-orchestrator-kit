import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withMetricsLock } from '../bin/codex-progress.js';
import { estimateOpenAiCostUsd } from '../bin/openai-cost-estimate.js';
import { codexEstimate, spending } from '../scripts/factory-usd.mjs';
import { promisify } from 'node:util';
import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { attachLeftoverSources, recomputeMetricsAggregates } from '../bin/agent-orchestrator.js';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const model = 'gpt-5.4';
const source = 'synthetic-rollout';
const at = minute => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();
const roles = { 'change-a': 'Spec Reviewer', 'change-b': 'Implementer' };

test('A charged Codex batch stays priced across an interruption before synthesis', () => {
  const run = {
    phase: 'uncertain', reserved: 'Architect', analysis: { slots: [1, 2, 3] },
    codexPricing: { model: 'gpt-6.3-astra', source: 'session', roles: ['Architect'] },
    byRole: { Architect: { attempts: 1, costMicros: 60000 }, Implementer: { attempts: 0 }, Reviewer: { attempts: 0 } },
    taskBudget: { charges: [{ role: 'Architect', costMicros: 60000 }] },
  };
  const limits = { initialCostMicros: 100000, costMicros: 500000 };
  const usd = spending(limits, 60000, codexEstimate(run));
  assert.equal(usd.codexEstimatedUsd, 0.06);
  assert.equal(usd.spentUsd, 0.06);
  run.byRole.Architect.attempts++;
  assert.equal(codexEstimate(run).estimatedMicros, null);
});

// Freeze only the subprocess clock. Ten minutes between windows keeps the
// regular persists clear of the two-minute grace period for late events.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'factory-spend-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  const codex = join(home, '.codex');
  const env = { HOME: home, CODEX_HOME: codex, PATH: root + ':' + process.env.PATH, AOK_AMP_BIN: join(root, 'fake-amp'), DO_NOT_TRACK: '1', npm_config_offline: 'true' };
  const clock = join(root, 'clock.mjs');
  writeFileSync(clock, `
    const NativeDate = Date;
    globalThis.Date = class extends NativeDate {
      static now() { return Number(process.env.FIXTURE_NOW); }
      constructor(...args) { super(...(args.length ? args : [Number(process.env.FIXTURE_NOW)])); }
    };
  `);
  mkdirSync(join(codex, 'sessions'), { recursive: true });
  const file = join(codex, 'sessions', 'rollout-local.jsonl');
  function append(minute, type, payload) {
    appendFileSync(file, JSON.stringify({ timestamp: at(minute), type, payload }) + '\n');
  }
  append(0, 'session_meta', { session_id: source, cwd });
  append(0, 'turn_context', { model });

  function emit(minute, total, overrides = {}) {
    append(minute, 'event_msg', {
      type: 'token_count',
      info: { total_token_usage: { input_tokens: total - 20, output_tokens: 20, total_tokens: total, ...overrides } },
    });
  }

  const dir = change => join(cwd, 'openspec', 'changes', change);
  const ledger = change => join(dir(change), 'metrics.json');
  const read = change => JSON.parse(readFileSync(ledger(change), 'utf8'));
  const save = (change, data) => {
    mkdirSync(dir(change), { recursive: true });
    writeFileSync(ledger(change), JSON.stringify(data));
  };
  for (const change of Object.keys(roles)) mkdirSync(dir(change), { recursive: true });
  function command(end, args) {
    return [process.execPath, ['--import', pathToFileURL(clock).href, cli, ...args], {
      cwd, env: { ...env, FIXTURE_NOW: String(Date.parse(at(end))) }, timeout: 15000, encoding: 'utf8',
    }];
  }
  function run(end, ...args) {
    const result = spawnSync(...command(end, args));
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result;
  }
  const parallel = (end, ...args) => promisify(execFile)(...command(end, args));
  const handoff = (change, end, platform = 'codex') => [
    'handoff', change, '--platform', platform, '--runtime', 'local', '--model', model, '--closed-role', roles[change],
    '--done', 'Local attribution probe', '--blocked', 'none', '--next-role', 'Implementer',
    '--next-command', '/opsx:apply ' + change, '--started-at', at(end - 2),
  ];
  function persist(change, end, ...extra) {
    run(end, ...handoff(change, end), ...extra);
    const metrics = read(change);
    assert.equal(metrics.sessions.at(-1).endedAt, at(end));
    return metrics;
  }
  function collectLate(metrics) {
    attachLeftoverSources(metrics, metrics.sessions[0], at(4), { cwd, env, homedir: home });
    recomputeMetricsAggregates(metrics);
  }
  return { emit, persist, collectLate, run, parallel, handoff, dir, ledger, read, save, cwd, env, root };
}

function assertLedger(metrics, change, sessions, total) {
  assert.equal(metrics.sessions.length, sessions.length);
  for (const [index, [counter, tokens]] of sessions.entries()) {
    const session = metrics.sessions[index];
    assert.equal(session.role, roles[change]);
    assert.equal(session.platform, 'codex');
    assert.equal(session.spendSource, tokens === null ? 'unreported' : 'adapter');
    assert.deepEqual(session.sourceTotals, counter === null ? {} : { [source]: counter });
    assert.equal(session.totalTokens, tokens);
    if (tokens === 40) {
      assert.deepEqual([session.inputTokens, session.outputTokens], [40, 0]);
    }
    assert.deepEqual(session.byModel.map(row => [row.model, row.totalTokens]), tokens === null ? [] : [[model, tokens]]);
  }
  assert.equal(metrics.spend.totalTokens, total);
  assert.deepEqual(metrics.spendByModel.map(row => [row.model, row.totalTokens]), [[model, total]]);
}

// A shared rollout is one source even when both changes observe its growth.
const first = [100, 100];
const growth = [140, 40];
const repeat = [null, null];
const A = 'change-a';
const B = 'change-b';
const scenarios = [
  { title: 'one ledger', readers: [[A], [A], [A]] },
  { title: 'A then B then B', readers: [[A], [B], [B]] },
  { title: 'overlapping A and B, unknown owner', readers: [[A], [A, B], [A, B]] },
];

for (const { title, readers } of scenarios) {
  test('Codex spend attribution: ' + title, t => {
    const { emit, persist } = fixture(t);
    const ledgers = new Map();
    const sum = () => [...ledgers.values()].reduce((n, ledger) => n + ledger.spend.totalTokens, 0);
    const counters = [100, 140, 140];
    let reference = 0;
    for (const [i, counter] of counters.entries()) {
      const before = sum();
      const minute = 1 + 10 * i;
      emit(minute, counter);
      for (const change of readers[i]) ledgers.set(change, persist(change, minute + 1));
      const a = readers[1].includes(A) ? [first, growth, repeat].slice(0, i + 1) : [first];
      assertLedger(ledgers.get(A), A, a, a.length === 1 ? 100 : 140);
      if (readers[i].includes(B)) {
        const overlap = readers[i].includes(A);
        assertLedger(ledgers.get(B), B, [overlap ? repeat : growth, repeat].slice(0, i), overlap ? null : 40);
      }
      const increment = counter - reference;
      assert.equal(increment, [100, 40, 0][i]);
      assert.equal(sum() - before, increment);
      reference += increment;
    }
    assert.equal(reference, 140);
    assert.equal(sum(), reference);
  });
}

test('Codex spend attribution: late growth extends the closed session only once', t => {
  const { emit, persist, collectLate } = fixture(t);
  emit(1, 100);
  const metrics = persist(A, 2);
  assertLedger(metrics, A, [first], 100);
  emit(3, 140);
  for (const expected of [40, 0]) {
    const before = metrics.spend.totalTokens;
    collectLate(metrics);
    assertLedger(metrics, A, [[140, 140]], 140);
    assert.equal(metrics.spend.totalTokens - before, expected);
    assert.deepEqual([metrics.spend.inputTokens, metrics.spend.outputTokens], [120, 20]);
  }
});

test('Codex subtracts independent counters and estimates only available components', t => {
  const { emit, persist } = fixture(t);
  emit(1, 100, { cached_input_tokens: 10 });
  persist(A, 2);
  emit(11, 140, { cached_input_tokens: 40 });
  const session = persist(B, 12).sessions[0];
  for (const row of [session, session.byModel[0]]) {
    assert.deepEqual([row.inputTokens, row.outputTokens, row.cacheReadTokens], [40, 0, 30]);
    assert.equal(row.costUsd, null);
    assert.equal(row.costUsdEstimated, estimateOpenAiCostUsd(row));
  }
  emit(21, 5000, { output_tokens: 10, input_tokens: 4990 });
  const later = persist(B, 22).sessions.at(-1);
  assert.deepEqual([later.inputTokens, later.outputTokens, later.cacheReadTokens], [4870, null, null]);
  assert.equal(later.costUsdEstimated, estimateOpenAiCostUsd(later));
});

test('legacy archived maximum beats local 90 and survives a falling counter', t => {
  const { save, ledger, emit, persist } = fixture(t);
  const archived = 'archive/2026-11-30-change-a';
  save(archived, { change: A, sessions: [{ platform: 'codex', sourceTotals: { [source]: 100 } }] });
  const before = readFileSync(ledger(archived));
  save(B, { sessions: [{ byModel: [{ platform: 'codex' }], sourceTotals: { [source]: 90 } }] });
  emit(1, 90);
  assert.equal(persist(B, 2).sessions.at(-1).totalTokens, null);
  emit(11, 140);
  const s = persist(B, 12).sessions.at(-1);
  assert.deepEqual([s.totalTokens, s.inputTokens, s.outputTokens, s.costUsdEstimated], [40, null, null, null]);
  assert.deepEqual(readFileSync(ledger(archived)), before);
});

test('legacy collisions, unrelated ids and corrupt files cannot suppress Codex', t => {
  const { save, ledger, emit, run, handoff, read } = fixture(t);
  save(A, { change: A, sessions: [
    { platform: 'codex', sourceTotals: { other: 100 } },
    { platform: 'codex', byModel: [{ platform: 'amp' }, { platform: 'codex' }], sourceTotals: { [source]: 200 } },
    { platform: 'codex', byModel: [{}], sourceTotals: { [source]: 200 } },
  ] });
  save(B, { sessions: [{ platform: 'cursor', sourceIds: [source], sourceTotals: { [source]: 200 } }] });
  save('broken', {});
  writeFileSync(ledger('broken'), '{');
  emit(1, 140);
  const { stderr } = run(2, ...handoff(B, 2));
  assert.match(stderr, /ambiguous legacy platform/);
  assert.match(stderr, /skipped unreadable.*broken/);
  assert.equal(read(B).sessions.at(-1).totalTokens, 140);
  assert.equal(readFileSync(ledger('broken'), 'utf8'), '{');
});

test('concurrent CLI share a single increment with diagnostics for both readers', async t => {
  const { emit, persist, parallel, handoff, read, run, ledger } = fixture(t);
  emit(1, 100);
  persist(A, 2);
  emit(11, 140);
  const results = await Promise.all([A, B].map(name => parallel(12, ...handoff(name, 12))));
  assert.equal(results.filter(r => /shared Codex increment 40/.test(r.stderr)).length, 1);
  assert.equal(read(A).spend.totalTokens + read(B).spend.totalTokens, 140);
  assert.equal([A, B].flatMap(name => read(name).codexOverlaps ?? []).length, 1);
  for (const name of [A, B]) {
    const before = readFileSync(ledger(name));
    const result = run(12, 'metrics', name, '--json');
    assert.match(result.stderr, /shared Codex increment 40.*owner change and role unknown/);
    assert.deepEqual(JSON.parse(result.stdout), read(name));
    assert.deepEqual(readFileSync(ledger(name)), before);
  }
});

test('new timestamp with unchanged total is silent, backfill counts growth once', t => {
  const { emit, persist, run, handoff, read } = fixture(t);
  emit(1, 100);
  persist(A, 2);
  emit(11, 100);
  assert.doesNotMatch(run(12, ...handoff(B, 12)).stderr, /shared Codex/);
  assert.equal(read(B).sessions[0].totalTokens, null);
  emit(13, 140);
  for (let i = 0; i < 2; i++) {
    run(14, 'metrics', B, '--collect', '--json');
    assertLedger(read(B), B, [growth], 40);
  }
});

test('Spec Reviewer flag mismatch is diagnostic only and requires complete model totals', t => {
  const { emit, persist, run, save, read } = fixture(t);
  emit(1, 100);
  const data = persist(A, 2, '--total-tokens', '7');
  const result = run(2, 'metrics', A, '--json');
  assert.match(result.stderr, /Spec Reviewer.*flag.*session=7 byModel=100/);
  const json = JSON.parse(result.stdout);
  assert.deepEqual([json.spend.totalTokens, json.spendByModel[0].totalTokens], [7, 100]);
  assert.deepEqual(read(A), data);
  data.sessions[0].byModel.push({ model: 'other', totalTokens: null });
  save(A, data);
  assert.doesNotMatch(run(2, 'metrics', A, '--json').stderr, /session=7/);
});

test('busy writer prevents persist and archive before writes, retry completes both', async t => {
  const { root, cwd, dir, emit, persist, parallel, handoff, read, ledger, run } = fixture(t);
  const lock = join(cwd, '.agents/.hook-state/metrics.lock');
  assert.throws(() => withMetricsLock(cwd, () => { throw Error('probe'); }), /probe/);
  assert.equal(existsSync(lock), false);
  writeFileSync(join(root, 'npx'), `#!/bin/sh
test -d .agents/.hook-state/metrics.lock || exit 22
echo '{"schemaName":"spec-driven","changeRoot":"${dir(A)}","planningHome":{"changesDir":"${dir('')}"},"artifactPaths":{"tasks":{"existingOutputPaths":["${dir(A)}/tasks.md"]}}}'
`, { mode: 0o755 });
  writeFileSync(join(dir(A), 'review.md'), '**Verdict:** APPROVE\n');
  writeFileSync(join(dir(A), 'proposal.md'), '# Proposal\n\n## Why\n\nSynthetic project.\n');
  writeFileSync(join(dir(A), 'tasks.md'), '- [x] 1.1 Probe\n  Files: proposal.md\n  Do: Probe\n  Done-when: Probe passes\n');
  emit(1, 100);
  persist(A, 2);
  const before = readFileSync(ledger(A));
  const archive = ['archive', A, '--sync', '--platform', 'codex'];
  const write = handoff(B, 12);
  mkdirSync(lock);
  const results = await Promise.allSettled([parallel(12, ...archive), parallel(12, ...write)]);
  for (const result of results) {
    assert.equal(result.status, 'rejected');
    assert.equal(result.reason.code, 1);
    assert.match(result.reason.stderr, /lock busy.*Retry/);
  }
  assert.deepEqual(readFileSync(ledger(A)), before);
  assert.equal(existsSync(ledger(B)), false);
  assert.equal(existsSync(join(dir(B), 'handoff.md')), false);
  rmSync(lock, { recursive: true });
  run(12, ...write);
  assert.equal(read(B).sessions.length, 1);
  emit(11, 140);
  run(12, ...archive);
  const archived = read('archive/2026-12-01-' + A);
  assert.equal(archived.archivedAt, at(12));
  assert.equal(archived.pending, null);
  assert.equal(archived.sessions.at(-1).role, 'Archiver');
  assert.equal(archived.spend.totalTokens, 140);
  assert.equal(existsSync(lock), false);
});

test('mixed Amp usage defers Codex through backfill and two standalone persists', t => {
  const { cwd, env, emit, run, read, persist, handoff } = fixture(t);
  env.AMP_THREAD_ID = 'T-synthetic';
  const thread = {
    id: env.AMP_THREAD_ID, env: { initial: { trees: [{ uri: pathToFileURL(cwd).href }] } },
    messages: [{ messageId: 'm1', usage: { model: 'amp-model', inputTokens: 4, outputTokens: 1, timestamp: at(1) } }],
  };
  writeFileSync(env.AOK_AMP_BIN, `#!/bin/sh
if [ "$2" = export ]; then
  echo '${JSON.stringify(thread)}'
else
  echo 'Cost: $3.50
Total tokens: 50
Input tokens: 40
Output tokens: 10
## Models
| amp-model | 1 | 40 | 10 | $3.50 |'
fi
`, { mode: 0o755 });
  emit(1, 100);
  for (const args of [[...handoff(A, 2, 'amp'), '--collect'], ['metrics', A, '--collect', '--json']]) {
    assert.match(run(2, ...args).stderr, /deferred Codex/);
    const metrics = read(A);
    const session = metrics.sessions[0];
    assert.equal(metrics.codexProgress, undefined);
    assert.equal(session.sourceIds.includes(source), false);
    assert.equal(session.sourceTotals[source], undefined);
    assert.equal(session.totalTokens, 50);
    assert.deepEqual(session.byModel.map(row => [row.platform, row.totalTokens]), [['amp', 50]]);
  }
  delete env.AMP_THREAD_ID;
  assertLedger(persist(B, 2), B, [first], 100);
  assertLedger(persist(B, 3), B, [first, repeat], 100);
});

test('persist sees progress from its own late collection before saving', t => {
  const { emit, persist } = fixture(t);
  emit(1, 100);
  persist(A, 2);
  emit(3, 140);
  assertLedger(persist(A, 4), A, [[140, 140], repeat], 140);
});

test('backfill persists overlap even without new spend and deduplicates retries', t => {
  const { emit, persist, run, read } = fixture(t);
  persist(B, 2);
  emit(11, 100);
  persist(A, 12);
  for (let i = 0; i < 2; i++) {
    assert.match(run(12, 'metrics', B, '--collect', '--json').stderr, /shared Codex increment 100/);
    assert.equal(read(B).codexOverlaps.length, 1);
    assert.equal(read(B).spend.totalTokens, null);
  }
});
