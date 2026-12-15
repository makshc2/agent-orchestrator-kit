import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const legacy = 'metrics: Codex historical tokens and derived estimates may be unreliable (legacy source format)';
const shared = count => `metrics: Claude historical tokens and derived estimates may be unreliable (${count} shared row${count === 1 ? '' : 's'} across changes)`;
const adapter = (platform, fields) => ({ spendSource: 'adapter', platform, ...fields });
const ids = (...sourceIds) => adapter('claude', { sourceIds });

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'historical-spend-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const files = new Map();
  function write(folder, data) {
    const dir = join(cwd, 'openspec/changes', folder);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'metrics.json');
    const bytes = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));
    writeFileSync(path, bytes);
    files.set(path, bytes);
  }
  function ledger(change, sessions, extra = {}, folder = change) {
    const data = { version: 2, change, sessions, ...extra };
    write(folder, data);
    return data;
  }
  function metrics(name, warnings, ...flags) {
    const result = spawnSync(process.execPath, [cli, 'metrics', name, ...flags], {
      cwd, encoding: 'utf8', env: { HOME: cwd, NO_COLOR: '1' },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    // Exact lines catch repeated notices and leaks of paths, change names or identifiers.
    assert.deepEqual(result.stderr.split('\n').filter(Boolean).sort(), [...warnings].sort(), [name, ...flags].join(' '));
    for (const [path, bytes] of files) assert.deepEqual(readFileSync(path), bytes, path);
    return result.stdout;
  }
  return { write, ledger, metrics };
}

test('all metrics formats preserve stdout, ledgers and existing warnings alongside both notices', t => {
  const { ledger, write, metrics } = project(t);
  const createdAt = '2026-12-15T00:00:00Z';
  const empty = {
    inputTokens: null, outputTokens: null, totalTokens: null, costUsd: null, costUsdEstimated: null,
    costUsdTotal: null, cacheReadTokens: null, cacheCreationTokens: null,
  };
  const none = { ...empty, ampCredits: null, source: 'none' };
  const codex = adapter('codex', {
    role: 'Implementer', totalTokens: 12, costUsdEstimated: 0.25,
    byModel: [{ platform: 'codex', totalTokens: 11 }],
    sourceIds: ['thread-key'], sourceTotals: { 'thread-key': 10, 'legacy-key': 2 },
    sourceSessions: { 'thread-key': 'private-session' },
  });
  const claude = adapter('claude', {
    role: 'Architect', totalTokens: 18, costUsdEstimated: 0.5,
    sourceIds: ['private-id'], sourceTotals: { 'private-total': 0 }, byModel: [],
  });
  // Stored aggregates deliberately differ from the summary computed in memory.
  const raw = ledger('private-target', [codex, claude], {
    createdAt, updatedAt: createdAt, archivedAt: null, pending: null,
    totals: { sessions: 2, durationMs: null, leadTimeMs: null, cloudSessions: 0 },
    spend: { ...empty, totalTokens: 77, costUsdEstimated: 1.25, costUsdTotal: 1.25 },
    spendByPlatform: { cursor: none, claude: none, amp: none, codex: none },
    phases: {}, spendByModel: [],
  });
  ledger('private-peer', [adapter('claude', {
    sourceIds: ['private-total'], sourceTotals: { 'private-id': 9 },
  })], {
    codexOverlaps: [{ first: 'private-target', second: 'private-peer', delta: 42 }],
  }, 'archive/2026-12-01-private-peer');
  write('broken', '{');
  const warnings = [
    legacy, shared(2),
    'metrics: Implementer (adapter) session=12 byModel=11',
    'metrics: shared Codex increment 42 (private-target, private-peer), owner change and role unknown',
    'metrics: skipped unreadable metrics.json in broken',
  ];

  const text = metrics(raw.change, warnings);
  const json = JSON.parse(metrics(raw.change, warnings, '--json'));
  const summary = JSON.parse(metrics(raw.change, warnings, '--summary-json'));

  assert.equal(text, `
metrics  private-target
file:      openspec/changes/private-target/metrics.json
sessions:  2
work time: —
lead time: —
tokens:    77 (in: —, out: —)
cost:      ~$1.25 est.
unreported: 0

by platform:
platform   tokens    cost      credits   source
cursor     —         —         —         none
claude     —         —         —         none
amp        —         —         —         none
codex      —         —         —         none

by model:
model                platform   tokens    cost      credits
—                     —          —         —         —

recent sessions:
- —          —         Implementer (adapter) — 12 tok, ~$0.25 est.
- —          —         Architect (adapter) — 18 tok, ~$0.50 est.
`);
  assert.deepEqual(json, raw);
  const spend = { ...empty, totalTokens: 30, costUsdEstimated: 0.75, costUsdTotal: 0.75 };
  assert.deepEqual(summary, {
    version: 2, change: raw.change, createdAt, archivedAt: null, totals: raw.totals, spend,
    phases: { other: {
      ...spend, sessions: 2, durationMs: null, startedAt: null, endedAt: null, leadTimeMs: null,
      agents: ['Implementer', 'Architect'], models: [],
    } },
    spendByPlatform: {
      cursor: none, amp: none,
      codex: { ...none, source: 'codex-rollout', totalTokens: 12, costUsdEstimated: 0.25, costUsdTotal: 0.25 },
      claude: { ...none, source: 'claude-jsonl', totalTokens: 18, costUsdEstimated: 0.5, costUsdTotal: 0.5 },
    },
    spendByModel: [],
  });
});

test('four changes share five Claude keys, while Codex depends on the selected source format at any date', t => {
  const { ledger, metrics } = project(t);
  const keys = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
  const totals = { alpha: 0, beta: 1, gamma: 2, delta: 3, epsilon: Number.MAX_SAFE_INTEGER };
  const old = { createdAt: '2025-01-01T00:00:00Z' };
  const recent = { createdAt: '2026-12-15T00:00:00Z' };
  const stream = adapter('codex', { sourceIds: ['thread'], sourceSessions: { thread: 'session' } });
  ledger('active', [
    ids(...keys, 'alpha'), ids('beta'),
    adapter(undefined, { byModel: [{ platform: 'codex' }, { platform: 'codex' }], sourceIds: ['old-id', 'another-id'] }),
  ], old);
  ledger('archived', [
    adapter(undefined, { byModel: [{ platform: 'claude' }, { platform: 'claude' }], sourceTotals: totals }),
    adapter('codex', { byModel: [], sourceTotals: { toString: 0 }, sourceSessions: {} }),
  ], recent, 'archive/2026-12-15-archived');
  ledger('older', [
    adapter('claude', { sourceTotals: totals, sourceIds: ['beta'], sourceSessions: {} }), stream,
  ], old, 'archive/2025-01-02-older');
  ledger('newer', [ids(...keys), stream], recent);
  ledger('separate', [ids('own', 'own', 'old-id', 'Alpha'), ids('own'), stream], {
    codexProgress: [{ id: 'legacy-progress', totalTokens: 99 }],
  });
  // Counting this copy as a peer would match 'own'. Merging it into the target would match 'alpha'.
  ledger('separate', [ids('own', 'alpha'), adapter('codex', { sourceIds: ['copy'] })],
    {}, 'archive/2026-12-01-separate');

  metrics('active', [legacy, shared(5)]);
  metrics('archived', [legacy, shared(5)]);
  metrics('older', [shared(5)]);
  metrics('newer', [shared(5)]);
  metrics('separate', []);
});

test('invalid sessions and source fields cannot supply evidence on either side of a match', t => {
  const { ledger, metrics } = project(t);
  const invalid = [
    null, [], 'not-a-session',
    ...['claude', 'codex'].flatMap(platform => {
      const row = { platform };
      const other = { platform: platform === 'claude' ? 'codex' : 'claude' };
      const bad = fields => adapter(platform, { sourceIds: ['match'], ...fields });
      return [
        bad({ spendSource: 'flag' }), bad({ spendSource: undefined }),
        bad({ sources: [{ id: 'match', platform }] }), bad({ sources: null }), bad({ sources: [] }),
        bad({ byModel: [other] }), bad({ byModel: [row, other] }), bad({ byModel: [row, {}] }),
        bad({ byModel: [row, null] }), bad({ byModel: [row, 'invalid'] }), bad({ byModel: [row, { platform: 'unknown' }] }),
        bad({ byModel: row }), bad({ byModel: null }), bad({ byModel: [{ model: 'claude-opus-5' }] }),
        bad({ sourceSessions: [] }), bad({ sourceSessions: null }), bad({ sourceSessions: 'broken' }),
        bad({ sourceIds: [null, '', 42, false, {}, ['match']] }), bad({ sourceIds: { match: 1 } }),
        bad({ sourceIds: 'match' }), bad({ sourceIds: null, sourceTotals: [1] }),
        bad({ sourceIds: [], sourceTotals: {
          '': 0, negative: -1, fraction: 0.5, unsafe: Number.MAX_SAFE_INTEGER + 1,
          string: '1', missing: null, boolean: true,
        } }),
      ];
    }),
    ...['cursor', 'amp', 'unknown', undefined, null, ['codex']].map(platform =>
      adapter(platform, { model: 'gpt-6', sourceIds: ['match'] })),
    adapter('claude', { sourceIds: ['match'], sourceSessions: { unrelated: 'thread' } }),
    adapter('claude', { sourceIds: ['match'], sourceSessions: { match: null } }),
    adapter('codex', {
      sourceIds: ['empty', 'number', 'missing', 'array'],
      sourceSessions: { empty: '', number: 42, missing: null, array: [] },
    }),
  ];
  const valid = [
    ids('match', '42', 'false', 'null', '[object Object]', '0', 'negative', 'fraction', 'unsafe', 'string', 'missing', 'boolean'),
  ];
  ledger('invalid', invalid);
  ledger('valid', valid);
  const candidates = [ids('match'), adapter('codex', { sourceIds: ['old'] })];
  ledger('v1', candidates, { version: 1 });
  ledger('wrong-type', candidates, { version: '2' });
  ledger('empty', candidates, { change: '' });
  ledger('nonstring', candidates, { change: 42 });

  metrics('invalid', []);
  metrics('valid', []);
  metrics('v1', []);
});

test('the selected path and the raw change must agree even when another ledger has the requested name', t => {
  const { ledger, metrics } = project(t);
  const sessions = [adapter('codex', { sourceIds: ['private-key'] }), ids('one')];
  ledger('requested', sessions, { change: 'different' });
  ledger('requested', sessions, {}, 'archive/2026-11-30-requested');
  ledger('neighbor', [ids(null, 'one', 42)]);

  metrics('requested', []);
  metrics('neighbor', [shared(1)]);
});
