import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const model = 'gpt-5.4';
const at = minute => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();
const A = 'change-a';
const B = 'change-b';
const roles = { [A]: 'Spec Reviewer', [B]: 'Implementer' };
const ARCHIVED = 'archive/2026-11-30-' + A;
// A progress point written before thread accounting: the id is the session_id and there is no sessionId.
const LEGACY_POINT = { id: 'S', at: at(1), inputTokens: 80, outputTokens: 20, totalTokens: 100, delta: 100 };

// Synthetic project, HOME and CODEX_HOME in a temp dir. The shim only fixes the
// clock and the enumeration order of the sessions folder in the child CLI.
// A persist at minute N reads the window (N - 4, N], so events ten minutes
// apart never share a window and stay clear of the two-minute grace period.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'codex-thread-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  const codex = join(home, '.codex');
  const sessions = join(codex, 'sessions');
  const env = {
    HOME: home, CODEX_HOME: codex, SESSIONS: sessions, PATH: root + ':' + process.env.PATH,
    AOK_AMP_BIN: join(root, 'fake-amp'), DO_NOT_TRACK: '1', npm_config_offline: 'true',
  };
  const clock = join(root, 'clock.mjs');
  writeFileSync(clock, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const read = fs.readdirSync;
    fs.readdirSync = (path, ...args) => {
      const entries = read(path, ...args);
      return path === process.env.SESSIONS ? entries.sort((a, b) => a.name.localeCompare(b.name)) : entries;
    };
    syncBuiltinESMExports();
    const NativeDate = Date;
    globalThis.Date = class extends NativeDate {
      static now() { return Number(process.env.FIXTURE_NOW); }
      constructor(...args) { super(...(args.length ? args : [Number(process.env.FIXTURE_NOW)])); }
    };
  `);
  mkdirSync(sessions, { recursive: true });

  // One rollout per thread. The top-level timestamp of the first session_meta
  // row is the creation time of the thread. `id: null` writes the old layout
  // without payload.id, `forkedFrom` appends the second metadata row of a fork.
  // The returned function appends a token_count event, total = input + output.
  // `cached` is optional, as cached_input_tokens is in a real rollout.
  function thread(id, { session = 'S', created = 0, file = id ?? session, forkedFrom } = {}) {
    const path = join(sessions, 'rollout-' + file + '.jsonl');
    const append = (minute, type, payload) => appendFileSync(path, JSON.stringify({ timestamp: at(minute), type, payload }) + '\n');
    append(created, 'session_meta', {
      session_id: session, ...(id === null ? {} : { id }), cwd, ...(forkedFrom ? { forked_from_id: forkedFrom } : {}),
    });
    if (forkedFrom) append(created, 'session_meta', { session_id: session, id: forkedFrom, cwd });
    append(created, 'turn_context', { model });
    return (minute, input, output, cached) => append(minute, 'event_msg', {
      type: 'token_count',
      info: { total_token_usage: {
        input_tokens: input, output_tokens: output, total_tokens: input + output,
        ...(cached === undefined ? {} : { cached_input_tokens: cached }),
      } },
    });
  }

  const dir = change => join(cwd, 'openspec', 'changes', change);
  const ledger = change => join(dir(change), 'metrics.json');
  const read = change => JSON.parse(readFileSync(ledger(change), 'utf8'));
  const save = (change, data) => {
    mkdirSync(dir(change), { recursive: true });
    writeFileSync(ledger(change), JSON.stringify(data));
  };
  for (const change of [A, B]) mkdirSync(dir(change), { recursive: true });

  function run(end, ...args) {
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(clock).href, cli, ...args], {
      cwd, env: { ...env, FIXTURE_NOW: String(Date.parse(at(end))) }, timeout: 15000, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result;
  }
  const handoff = (change, end, platform = 'codex') => [
    'handoff', change, '--platform', platform, '--runtime', 'local', '--model', model, '--closed-role', roles[change],
    '--done', 'Thread accounting probe', '--blocked', 'none', '--next-role', 'Implementer',
    '--next-command', '/opsx:apply ' + change, '--started-at', at(end - 2),
  ];
  // The real `handoff <change> --platform codex` with the clock at minute `end`.
  function persist(change, end, ...extra) {
    const { stderr } = run(end, ...handoff(change, end), ...extra);
    const metrics = read(change);
    const session = metrics.sessions.at(-1);
    assert.equal(session.endedAt, at(end));
    return { metrics, session, stderr };
  }
  // The ledger of an archived change, written directly in the shape that
  // predates thread accounting. Returns its bytes.
  function archiveLegacy({ id = 'S', point = true, change = A } = {}) {
    const archived = 'archive/2026-11-30-' + change;
    save(archived, {
      version: 2, change, sessions: [{ platform: 'codex', sourceIds: [id], sourceTotals: { [id]: 100 } }],
      ...(point ? { codexProgress: [LEGACY_POINT] } : {}),
    });
    return readFileSync(ledger(archived));
  }
  return { thread, persist, run, handoff, read, save, ledger, archiveLegacy, cwd, env };
}

// Total, spend source, the model row and the absolute counters of one session.
function assertSession(session, total, sourceTotals, components) {
  assert.equal(session.totalTokens, total);
  assert.equal(session.spendSource, total === null ? 'unreported' : 'adapter');
  assert.deepEqual(session.byModel.map(row => [row.model, row.totalTokens]), total === null ? [] : [[model, total]]);
  assert.deepEqual(session.sourceTotals, sourceTotals);
  if (components) assert.deepEqual([session.inputTokens, session.outputTokens], components);
}

const assertUnreported = session => assertSession(session, null, {});

// The thread point of a ledger: the one that carries a sessionId.
function threadPoint(metrics, id) {
  const points = (metrics.codexProgress ?? []).filter(point => point.id === id && typeof point.sessionId === 'string');
  assert.equal(points.length, 1, 'codexProgress must hold exactly one thread point for ' + id + ', found ' + points.length);
  return points[0];
}

// What the next collection of that thread starts from.
function base(metrics, id) {
  const { totalTokens, delta, sessionId, ...rest } = threadPoint(metrics, id);
  return { sessionId, totalTokens, delta, ...('legacyBase' in rest ? { legacyBase: rest.legacyBase } : {}) };
}

test('child-only growth in a second window is credited', t => {
  const { thread, persist } = fixture(t);
  const parent = thread('S');
  const child = thread('C');
  parent(1, 80, 20);
  child(1, 30, 10);
  const first = persist(A, 2);
  assertSession(first.session, 140, { S: 100, C: 40 }, [110, 30]);
  assert.deepEqual([...first.session.sourceIds].sort(), ['C', 'S']);
  assert.deepEqual(first.session.sourceSessions, { S: 'S', C: 'S' });

  child(11, 55, 15);
  const second = persist(A, 12);
  assertSession(second.session, 30, { C: 70 }, [25, 5]);
  assert.deepEqual(second.session.sourceSessions, { C: 'S' });
  assert.equal(second.metrics.spend.totalTokens, 170);

  // No new event: the window of this persist still contains the child event at minute 11.
  const third = persist(A, 13);
  assertUnreported(third.session);
  assert.equal(third.metrics.spend.totalTokens, 170);
  assert.deepEqual(third.metrics.spendByModel.map(row => [row.model, row.totalTokens]), [[model, 170]]);
});

test('parent and child both grow', t => {
  const { thread, persist } = fixture(t);
  const parent = thread('S');
  const child = thread('C');
  parent(1, 80, 20);
  child(1, 30, 10);
  assertSession(persist(A, 2).session, 140, { S: 100, C: 40 });

  parent(11, 96, 24);
  child(11, 55, 15);
  const second = persist(A, 12);
  // 16/4 of the parent plus 25/5 of the child, never a difference between the two threads.
  assertSession(second.session, 50, { S: 120, C: 70 }, [41, 9]);

  const third = persist(A, 13);
  assertUnreported(third.session);
  assert.equal(third.metrics.spend.totalTokens, 190);
});

test('legacy base with the parent as the largest thread', t => {
  const { thread, persist, read, ledger, archiveLegacy } = fixture(t);
  const before = archiveLegacy();
  const parent = thread('S');
  const old = thread('C1');
  const fresh = thread('C2', { created: 5 });
  parent(1, 80, 20);
  parent(11, 120, 20);
  old(11, 40, 10);
  fresh(11, 20, 5);

  // S owned the legacy 100 and adds 40, C1 existed before the legacy snapshot and
  // stays under it, C2 was created after the snapshot and is credited in full.
  const first = persist(B, 12);
  assertSession(first.session, 65, { S: 140, C2: 25 });
  assert.deepEqual(first.session.sourceSessions, { S: 'S', C2: 'S' });
  assert.deepEqual(base(first.metrics, 'S'), { sessionId: 'S', totalTokens: 140, delta: 40, legacyBase: 100 });
  assert.deepEqual(base(first.metrics, 'C1'), { sessionId: 'S', totalTokens: 50, delta: 0, legacyBase: 100 });
  assert.deepEqual(base(first.metrics, 'C2'), { sessionId: 'S', totalTokens: 25, delta: 25 });
  assert.match(first.stderr, /Codex thread S starts from legacy session base 100, counter 140, credited 40/);
  assert.match(first.stderr, /Codex thread C1 starts from legacy session base 100, counter 50, credited 0/);
  assert.doesNotMatch(first.stderr, /Codex thread C2 starts from legacy/);
  assert.deepEqual(readFileSync(ledger(ARCHIVED)), before);
  assert.equal(read(B).version, 2);

  parent(21, 128, 22);
  old(21, 48, 12);
  const second = persist(B, 22);
  // After the transition both threads have their own base, so the components are known again.
  assertSession(second.session, 20, { S: 150, C1: 60 }, [16, 4]);
  assert.deepEqual(base(second.metrics, 'S'), { sessionId: 'S', totalTokens: 150, delta: 10, legacyBase: 100 });

  const third = persist(B, 23);
  assertUnreported(third.session);
  assert.equal(third.metrics.spend.totalTokens, 85);
  assert.deepEqual(readFileSync(ledger(ARCHIVED)), before);
});

// Disclosed under-count: the legacy 100 belonged to the child, so the parent
// rollout already held tokens that were never credited. Its growth before the
// first thread-keyed collection (here everything up to 45) stays uncredited,
// because a thread that does not exceed the legacy base cannot be told apart
// from the owner of that base. Only the growth after that collection counts.
test('legacy base with a child as the largest thread', t => {
  const { thread, persist, archiveLegacy } = fixture(t);
  archiveLegacy();
  const parent = thread('S');
  const child = thread('C');
  child(1, 80, 20);
  parent(11, 35, 10);
  child(11, 80, 20);

  const first = persist(B, 12);
  assertUnreported(first.session);
  assert.deepEqual(base(first.metrics, 'S'), { sessionId: 'S', totalTokens: 45, delta: 0, legacyBase: 100 });
  assert.deepEqual(base(first.metrics, 'C'), { sessionId: 'S', totalTokens: 100, delta: 0, legacyBase: 100 });
  assert.equal(first.metrics.spend.totalTokens, null);

  parent(21, 46, 14);
  child(21, 104, 26);
  const second = persist(B, 22);
  // 15 of the parent and 30 of the child, the legacy 100 is not counted again.
  assertSession(second.session, 45, { S: 60, C: 130 });
  assert.equal(second.metrics.spend.totalTokens, 45);
});

test('legacy base without a timestamp keeps the conservative rule', t => {
  const { thread, persist, archiveLegacy } = fixture(t);
  archiveLegacy({ point: false });
  const parent = thread('S');
  const child = thread('C', { created: 5 });
  parent(11, 120, 20);
  child(11, 20, 5);

  // Without the time of the legacy snapshot the new child cannot be proven new.
  const { session, metrics } = persist(B, 12);
  assertSession(session, 40, { S: 140 });
  assert.deepEqual(base(metrics, 'S'), { sessionId: 'S', totalTokens: 140, delta: 40, legacyBase: 100 });
  assert.deepEqual(base(metrics, 'C'), { sessionId: 'S', totalTokens: 25, delta: 0, legacyBase: 100 });
});

test('zero-credit base survives metrics --collect', t => {
  const { thread, persist, run, read, archiveLegacy } = fixture(t);
  archiveLegacy();
  // The backfill of an empty ledger returns at once, so the ledger first gets
  // one session from a handoff whose window holds no Codex event.
  assertUnreported(persist(B, 2).session);

  const parent = thread('S');
  parent(3, 35, 10);
  run(4, 'metrics', B, '--collect', '--json');
  const collected = read(B);
  assert.deepEqual(base(collected, 'S'), { sessionId: 'S', totalTokens: 45, delta: 0, legacyBase: 100 });
  assert.equal(collected.sessions.length, 1);
  assertUnreported(collected.sessions[0]);
  assert.equal(collected.spend.totalTokens, null);

  parent(11, 46, 14);
  const next = persist(B, 12);
  assertSession(next.session, 15, { S: 60 });
  assert.equal(next.metrics.spend.totalTokens, 15);
});

test('cross-change transition with threads', t => {
  const { thread, persist, read } = fixture(t);
  const parent = thread('S');
  const child = thread('C');
  parent(1, 80, 20);
  child(1, 30, 10);
  assertSession(persist(A, 2).session, 140, { S: 100, C: 40 });

  // B sees both threads in its window: the parent repeats 100 with a new timestamp.
  parent(11, 80, 20);
  child(11, 55, 15);
  const first = persist(B, 12);
  assertSession(first.session, 30, { C: 70 }, [25, 5]);
  assert.deepEqual(first.session.sourceSessions, { C: 'S' });
  assert.doesNotMatch(first.stderr, /shared Codex increment/);

  const second = persist(B, 13);
  assertUnreported(second.session);
  assert.equal(read(A).spend.totalTokens + second.metrics.spend.totalTokens, 170);
});

test('overlapping windows record the shared thread event', t => {
  const { thread, persist, read } = fixture(t);
  const parent = thread('S');
  const child = thread('C');
  parent(1, 80, 20);
  child(1, 30, 10);
  assertSession(persist(A, 2).session, 140, { S: 100, C: 40 });
  child(11, 55, 15);
  assertSession(persist(A, 12).session, 30, { C: 70 });

  // Written after the persist of A: only B sees the parent at 120, both saw the child at 70.
  parent(12, 96, 24);
  const { session, metrics, stderr } = persist(B, 13);
  assertSession(session, 20, { S: 120 }, [16, 4]);
  assert.deepEqual(metrics.codexOverlaps, [
    { id: 'C', sessionId: 'S', at: at(11), totalTokens: 70, delta: 30, first: A, second: B },
  ]);
  assert.match(stderr, /shared Codex increment 30 /);
  assert.equal(read(A).spend.totalTokens + metrics.spend.totalTokens, 190);
});

test('zero-credit transition point is not a shared increment', t => {
  const { thread, persist, read, archiveLegacy } = fixture(t);
  archiveLegacy({ change: 'change-old' });
  thread('S')(1, 35, 10);

  // A stores the base of the thread without any credit.
  const first = persist(A, 2);
  assertUnreported(first.session);
  assert.deepEqual(base(first.metrics, 'S'), { sessionId: 'S', totalTokens: 45, delta: 0, legacyBase: 100 });

  // B reads the same event: nothing was credited, so nothing is shared.
  const second = persist(B, 2);
  assertUnreported(second.session);
  assert.equal(second.metrics.codexOverlaps, undefined);
  assert.doesNotMatch(second.stderr, /shared Codex increment/);
  assert.equal(read(A).codexOverlaps, undefined);
});

test('forked child is keyed by its first session_meta row', t => {
  const { thread, persist } = fixture(t);
  thread('S')(1, 80, 20);
  // The second metadata row of a forked child repeats the id of its parent.
  thread('C', { forkedFrom: 'S' })(1, 30, 10);
  const { session } = persist(A, 2);
  assertSession(session, 140, { S: 100, C: 40 }, [110, 30]);
  assert.deepEqual(session.sourceSessions, { S: 'S', C: 'S' });
});

test('duplicate thread id and a rollout without payload.id', t => {
  const duplicate = fixture(t);
  duplicate.thread('C', { file: 'C-1' })(1, 30, 10);
  duplicate.thread('C', { file: 'C-2' })(1, 55, 15);
  const twice = duplicate.persist(A, 2);
  assertSession(twice.session, 70, { C: 70 }, [55, 15]);
  assert.deepEqual(twice.session.sourceIds, ['C']);
  assert.match(twice.stderr, /codex: duplicate thread id C, kept the largest counter/);

  // The old layout has only session_id: the key, the base and the progress point keep the old form.
  const old = fixture(t);
  old.archiveLegacy({ id: 'L1', point: false });
  old.thread(null, { session: 'L1' })(11, 120, 20);
  const { session, metrics } = old.persist(B, 12);
  assertSession(session, 40, { L1: 140 });
  assert.equal(Object.hasOwn(session.sourceSessions ?? {}, 'L1'), false);
  assert.deepEqual(metrics.codexProgress.map(point => [point.id, point.totalTokens, point.delta, 'sessionId' in point]), [
    ['L1', 140, 40, false],
  ]);
});

test('legacy key attached by a collect keeps the session base', t => {
  const { thread, persist, run, read, save } = fixture(t);
  // One session from the real handoff with no event in its window, then turned
  // into a pre-upgrade session: a legacy key S on 100 and no codexProgress.
  const ledger = persist(B, 2).metrics;
  assert.equal(ledger.codexProgress, undefined);
  Object.assign(ledger.sessions[0], { platform: 'codex', sourceIds: ['S'], sourceTotals: { S: 100 } });
  save(B, ledger);

  const parent = thread('S');
  parent(3, 110, 30);
  run(4, 'metrics', B, '--collect', '--json');
  const collected = read(B);
  assert.equal(collected.sessions.length, 1);
  assertSession(collected.sessions[0], 40, { S: 140 });
  assert.deepEqual(collected.sessions[0].sourceSessions, { S: 'S' });
  assert.deepEqual(base(collected, 'S'), { sessionId: 'S', totalTokens: 140, delta: 40, legacyBase: 100 });

  // The key S is a thread key now. The legacy 100 came from this child and must not be credited again.
  thread('C')(11, 100, 30);
  const second = persist(B, 12);
  assertSession(second.session, 30, { C: 130 });
  assert.deepEqual(base(second.metrics, 'C'), { sessionId: 'S', totalTokens: 130, delta: 30, legacyBase: 100 });

  parent(21, 118, 32);
  const third = persist(B, 22);
  assertSession(third.session, 10, { S: 150 });
  assert.deepEqual(base(third.metrics, 'S'), { sessionId: 'S', totalTokens: 150, delta: 10, legacyBase: 100 });
  assert.equal(third.metrics.spend.totalTokens, 80);
});

test('legacy and thread points share one ledger', t => {
  const { thread, persist, save } = fixture(t);
  save(B, {
    version: 2, change: B, sessions: [{ platform: 'codex', sourceIds: ['S'], sourceTotals: { S: 100 } }],
    codexProgress: [LEGACY_POINT],
  });
  const parent = thread('S');
  parent(1, 80, 20);
  parent(11, 120, 20);

  const { session, metrics } = persist(B, 12);
  assert.equal(metrics.codexProgress.length, 2);
  // The legacy point has the same id string as the root thread and stays as it was written.
  assert.deepEqual(metrics.codexProgress.filter(point => !('sessionId' in point)), [LEGACY_POINT]);
  const { id, sessionId, totalTokens, delta, legacyBase } = threadPoint(metrics, 'S');
  assert.deepEqual({ id, sessionId, totalTokens, delta, legacyBase }, {
    id: 'S', sessionId: 'S', totalTokens: 140, delta: 40, legacyBase: 100,
  });
  assertSession(session, 40, { S: 140 });
});

test('drop across the legacy boundary adds nothing', t => {
  const { thread, persist, archiveLegacy } = fixture(t);
  archiveLegacy();
  const parent = thread('S');
  parent(1, 80, 20);
  parent(11, 72, 18);

  // The last counter is 90, the rollout still holds the event on 100: the base is the peak.
  const first = persist(B, 12);
  assertUnreported(first.session);
  assert.deepEqual(base(first.metrics, 'S'), { sessionId: 'S', totalTokens: 100, delta: 0, legacyBase: 100 });

  parent(21, 120, 20);
  const second = persist(B, 22);
  assertSession(second.session, 40, { S: 140 });
  assert.equal(second.metrics.spend.totalTokens, 40);
});

test('root thread is never treated as new', t => {
  const { thread, persist, archiveLegacy } = fixture(t);
  archiveLegacy();
  // The first metadata row is later than the legacy snapshot of minute 1.
  thread('S', { created: 5 })(11, 120, 20);
  const { session, metrics } = persist(B, 12);
  assertSession(session, 40, { S: 140 });
  assert.equal(metrics.spend.totalTokens, 40);
  assert.deepEqual(base(metrics, 'S'), { sessionId: 'S', totalTokens: 140, delta: 40, legacyBase: 100 });
});

test('mixed Amp priority defers every Codex thread', t => {
  const { cwd, env, thread, run, read, persist, handoff } = fixture(t);
  env.AMP_THREAD_ID = 'T-synthetic';
  const amp = {
    id: env.AMP_THREAD_ID, env: { initial: { trees: [{ uri: pathToFileURL(cwd).href }] } },
    messages: [{ messageId: 'm1', usage: { model: 'amp-model', inputTokens: 4, outputTokens: 1, timestamp: at(1) } }],
  };
  writeFileSync(env.AOK_AMP_BIN, `#!/bin/sh
if [ "$2" = export ]; then
  echo '${JSON.stringify(amp)}'
else
  echo 'Cost: $3.50
Total tokens: 50
Input tokens: 40
Output tokens: 10
## Models
| amp-model | 1 | 40 | 10 | $3.50 |'
fi
`, { mode: 0o755 });
  thread('S')(1, 80, 20);
  thread('C')(1, 30, 10);
  for (const args of [[...handoff(A, 2, 'amp'), '--collect'], ['metrics', A, '--collect', '--json']]) {
    assert.match(run(2, ...args).stderr, /deferred Codex/);
    const metrics = read(A);
    const session = metrics.sessions[0];
    assert.equal(metrics.codexProgress, undefined);
    for (const id of ['S', 'C']) {
      assert.equal(session.sourceIds.includes(id), false);
      assert.equal(Object.hasOwn(session.sourceTotals, id), false);
      assert.equal(Object.hasOwn(session.sourceSessions ?? {}, id), false);
    }
    assert.equal(session.totalTokens, 50);
    assert.deepEqual(session.byModel.map(row => [row.platform, row.totalTokens]), [['amp', 50]]);
  }
  delete env.AMP_THREAD_ID;
  const first = persist(B, 2);
  assertSession(first.session, 140, { S: 100, C: 40 });
  assert.deepEqual(first.session.sourceSessions, { S: 'S', C: 'S' });
  assertUnreported(persist(B, 3).session);
});

// The requirement «Rollout Codex без ідентифікатора потоку»: the base of a key
// without payload.id is the largest one among legacy and thread records.
test('rollout without payload.id starts from the thread base of its key', t => {
  const { thread, persist, read } = fixture(t);
  thread('S')(1, 80, 20);
  const first = persist(A, 2);
  assertSession(first.session, 100, { S: 100 });
  assert.deepEqual(base(first.metrics, 'S'), { sessionId: 'S', totalTokens: 100, delta: 100 });

  // The same key in the old layout: only the thread point of A knows its 100.
  thread(null, { session: 'S', file: 'S-old-layout' })(11, 120, 20);
  const { session, metrics } = persist(B, 12);
  assertSession(session, 40, { S: 140 }, [40, 0]);
  assert.equal(Object.hasOwn(session.sourceSessions ?? {}, 'S'), false);
  assert.deepEqual(metrics.codexProgress.map(point => [point.id, point.totalTokens, point.delta, 'sessionId' in point]), [
    ['S', 140, 40, false],
  ]);
  assert.equal(read(A).spend.totalTokens + metrics.spend.totalTokens, 140);
});

test('leftover on a flag-frozen session records sourceSessions', t => {
  const { thread, persist } = fixture(t);
  // Spend flags freeze the session totals, so the late source takes the frozen branch of the leftover path.
  const frozen = persist(A, 2, '--total-tokens', '7');
  assert.equal(frozen.session.spendSource, 'flag');
  assert.equal(frozen.session.sourceSessions, undefined);

  // Inside the two-minute grace period of the closed session, outside the window of the next persist.
  thread('S')(3, 80, 20);
  thread('C')(3, 30, 10);
  const { metrics, session } = persist(A, 12);
  const [closed] = metrics.sessions;
  assert.deepEqual([closed.spendSource, closed.totalTokens], ['flag', 7]);
  assert.deepEqual([...closed.sourceIds].sort(), ['C', 'S']);
  assert.deepEqual(closed.sourceTotals, { S: 100, C: 40 });
  assert.deepEqual(closed.byModel.map(row => [row.model, row.totalTokens]), [[model, 140]]);
  assert.deepEqual(closed.sourceSessions, { S: 'S', C: 'S' });
  assertUnreported(session);
});

test('equal timed and untimed legacy bases keep the snapshot time', t => {
  const { thread, persist, save, archiveLegacy } = fixture(t);
  // The ledger of B is visited first and holds the untimed 100, the archive holds the timed point on 100.
  save(B, { version: 2, change: B, sessions: [{ platform: 'codex', sourceIds: ['S'], sourceTotals: { S: 100 } }] });
  archiveLegacy();
  thread('C', { created: 5 })(11, 20, 5);

  // The time of the snapshot stays known, so the child created after it is credited in full.
  const { session, metrics, stderr } = persist(B, 12);
  assertSession(session, 25, { C: 25 }, [20, 5]);
  assert.deepEqual(base(metrics, 'C'), { sessionId: 'S', totalTokens: 25, delta: 25 });
  assert.doesNotMatch(stderr, /starts from legacy session base/);
});

// Scenario «Внесок переходу зі старої бази»: the owner of the legacy components is unknown.
test('transition credit has no components and the next growth has them', t => {
  const { thread, persist, archiveLegacy } = fixture(t);
  archiveLegacy();
  const parent = thread('S');
  parent(1, 80, 20, 10);
  parent(11, 120, 20, 40);

  const first = persist(B, 12);
  assertSession(first.session, 40, { S: 140 }, [null, null]);
  assert.equal(first.session.cacheReadTokens, null);
  assert.deepEqual(first.session.byModel.map(row => [row.inputTokens, row.outputTokens, row.cacheReadTokens]), [[null, null, null]]);
  const point = threadPoint(first.metrics, 'S');
  assert.deepEqual([point.inputTokens, point.outputTokens, point.cacheReadTokens], [120, 20, 40]);

  parent(21, 128, 22, 44);
  const second = persist(B, 22);
  assertSession(second.session, 10, { S: 150 }, [8, 2]);
  assert.equal(second.session.cacheReadTokens, 4);
});

test('the later of two equal peaks is the base of a dropped thread', t => {
  const { thread, persist, archiveLegacy } = fixture(t);
  archiveLegacy();
  const parent = thread('S');
  parent(1, 80, 20);
  parent(2, 70, 30);
  parent(11, 72, 18);

  const first = persist(B, 12);
  assertUnreported(first.session);
  const point = threadPoint(first.metrics, 'S');
  assert.deepEqual([point.totalTokens, point.inputTokens, point.outputTokens, point.delta], [100, 70, 30, 0]);

  // Components are subtracted from the later peak: 120 - 70 and an output below 30.
  parent(21, 120, 20);
  assertSession(persist(B, 22).session, 40, { S: 140 }, [50, null]);
});
