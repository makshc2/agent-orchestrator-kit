import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
// Mutation checks can point the stand at a temporary copy of the CLI.
const cli = process.env.CLAUDE_ATTRIBUTION_CLI || join(repo, 'bin/agent-orchestrator.js');
const utc = clock => '2026-12-14T' + clock + 'Z';

// Row i weighs w(i) = 1110 * 2^(i-1) + i, so the total of any subset of up to six rows says which rows were counted.
const w = i => 1110 * 2 ** (i - 1) + i;
const usage = i => ({
  input_tokens: 10 * 2 ** (i - 1),
  output_tokens: i,
  cache_creation_input_tokens: 100 * 2 ** (i - 1),
  cache_read_input_tokens: 1000 * 2 ** (i - 1),
});
// Collector components of a set of rows: input includes both cache parts, total = input + output + cache.
function expectParts(weights) {
  const sum = f => weights.reduce((acc, i) => acc + f(i), 0);
  return {
    input: sum(i => 1110 * 2 ** (i - 1)),
    output: sum(i => i),
    cacheRead: sum(i => 1000 * 2 ** (i - 1)),
    cacheWrite: sum(i => 100 * 2 ** (i - 1)),
    total: sum(w),
  };
}
const parts = s => ({
  input: s.inputTokens, output: s.outputTokens, cacheRead: s.cacheReadTokens,
  cacheWrite: s.cacheCreationTokens, total: s.totalTokens,
});

function temp(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'claude-attribution-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A temp project, a temp HOME with a synthetic transcript folder, a fixed clock and an offline `npx` shim.
function stand(t) {
  const root = temp(t);
  const project = join(root, 'project');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const projectDir = join(home, '.claude/projects', project.replace(/[/.]/g, '-'));
  mkdirSync(project, { recursive: true });
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(bin);
  const clock = join(root, 'clock.mjs');
  writeFileSync(clock, `
    const Native = Date;
    globalThis.Date = class extends Native {
      static now() { return Native.parse(process.env.NOW); }
      constructor(...args) { super(...(args.length ? args : [Date.now()])); }
    };
  `);
  const npx = join(bin, 'npx');
  writeFileSync(npx, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('status')) {
  const name = args[args.indexOf('--change') + 1];
  const cwd = process.cwd();
  console.log(JSON.stringify({
    schemaName: 'spec-driven',
    changeRoot: cwd + '/openspec/changes/' + name,
    planningHome: { changesDir: cwd + '/openspec/changes' },
    artifactPaths: {},
  }));
}
process.exit(0);
`);
  chmodSync(npx, 0o755);

  const childEnv = now => ({
    HOME: home, PATH: bin + ':' + dirname(process.execPath) + ':/usr/bin:/bin', NOW: utc(now), DO_NOT_TRACK: '1',
  });
  const stand = {
    project, home, projectDir, stderr: '',
    change(name) {
      const dir = join(project, 'openspec/changes', name);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'tasks.md'), '## 1. Probe\n\n- [x] 1.1 probe\n');
        writeFileSync(join(dir, 'review.md'), '# Review\n\n**Verdict:** APPROVE\n');
      }
      return dir;
    },
    // Appends one transcript line of weight w(weight) with message id `id` to `file`.
    row(weight, time, id, { file = 's1.jsonl', cwd = project, requestId, extra = {}, noId = false } = {}) {
      const target = join(projectDir, file);
      mkdirSync(dirname(target), { recursive: true });
      const message = { role: 'assistant', model: 'claude-sonnet-5-5', usage: usage(weight) };
      if (!noId) message.id = id;
      appendFileSync(target, JSON.stringify({
        type: 'assistant', cwd, timestamp: utc(time), ...(requestId ? { requestId } : {}), ...extra, message,
      }) + '\n');
    },
    // Keeps the stderr of the last command in `stand.stderr`; a non-zero exit throws with that stderr.
    run(args, now) {
      const result = spawnSync(process.execPath, ['--import', pathToFileURL(clock).href, cli, ...args], {
        cwd: project, timeout: 20000, env: childEnv(now), encoding: 'utf8',
      });
      stand.stderr = result.stderr ?? '';
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error('exit ' + result.status + ': ' + stand.stderr);
      return result.stdout;
    },
    handoffArgs(name, startedAt) {
      return [
        'handoff', name, '--platform', 'claude', '--model', 'claude-sonnet-5-5', '--runtime', 'local',
        '--closed-role', 'Implementer', '--done', 'probe', '--blocked', 'none', '--next-role', 'Archiver',
        '--next-command', '/opsx:archive ' + name, ...(startedAt ? ['--started-at', utc(startedAt)] : []),
      ];
    },
    // The same command as handoff, started without waiting; resolves with { status, stdout, stderr }.
    spawnHandoff(name, now, startedAt) {
      stand.change(name);
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['--import', pathToFileURL(clock).href, cli, ...stand.handoffArgs(name, startedAt)], {
          cwd: project, env: childEnv(now),
        });
        let stdout = ''; let stderr = '';
        child.stdout.on('data', d => { stdout += d; });
        child.stderr.on('data', d => { stderr += d; });
        child.on('error', reject);
        child.on('close', status => resolve({ status, stdout, stderr }));
      });
    },
    handoff(name, now, startedAt) {
      stand.change(name);
      stand.run(stand.handoffArgs(name, startedAt), now);
      return stand.ledger(name);
    },
    archive(name, now) {
      stand.change(name);
      stand.run(['archive', name, '--sync', '--platform', 'claude', '--model', 'claude-sonnet-5-5'], now);
      return stand.ledger(name);
    },
    collect(name, now) {
      const out = stand.run(['metrics', name, '--collect'], now);
      return { out, ledger: stand.ledger(name) };
    },
    ledger(name) {
      const open = join(project, 'openspec/changes', name, 'metrics.json');
      const path = existsSync(open) ? open : join(project, 'openspec/changes/archive/2026-12-14-' + name, 'metrics.json');
      return JSON.parse(readFileSync(path, 'utf8'));
    },
  };
  return stand;
}

const ids = (...numbers) => numbers.map(n => 'm' + n);

// Asserts one session: ids, the five components and the id -> total map of the weights taken.
function session(s, role, taken, weights) {
  assert.equal(s.role, role);
  assert.deepEqual(s.sourceIds, taken.map(n => 'm' + n));
  assert.deepEqual(parts(s), expectParts(weights));
}

function emptySession(s) {
  assert.deepEqual(s.sourceIds, []);
  assert.equal(s.totalTokens, null);
  assert.equal(s.spendSource, 'unreported');
}

test('control 1: one change counts rows from 120 s before the start to the handoff time, bounds included, foreign cwd excluded', t => {
  const s = stand(t);
  s.row(1, '09:57:59.999', 'm1');
  s.row(2, '09:58:00.000', 'm2');
  s.row(3, '10:05:00.000', 'm3');
  s.row(4, '10:10:00.000', 'm4');
  s.row(5, '10:10:00.001', 'm5');
  s.row(6, '10:05:00.000', 'm6', { cwd: '/elsewhere/project' });
  const ledger = s.handoff('a', '10:10:00.000', '10:00:00.000');
  assert.equal(ledger.sessions.length, 1);
  const [first] = ledger.sessions;
  session(first, 'Implementer', [2, 3, 4], [2, 3, 4]);
  assert.equal(first.totalTokens, 15549);
  assert.deepEqual(parts(first), { input: 15540, output: 9, cacheRead: 14000, cacheWrite: 1400, total: 15549 });
  assert.deepEqual(first.sourceTotals, { m2: w(2), m3: w(3), m4: w(4) });
  assert.equal(first.spendSource, 'adapter');
});

test('control 2: two changes with windows apart count every row once and the totals add up to all rows', t => {
  const s = stand(t);
  s.row(1, '10:05:00.000', 'm1');
  s.row(2, '10:09:00.000', 'm2');
  s.row(3, '10:25:00.000', 'm3');
  s.row(4, '10:29:00.000', 'm4');
  const a = s.handoff('a', '10:10:00.000', '10:00:00.000').sessions[0];
  const b = s.handoff('b', '10:30:00.000', '10:20:00.000').sessions[0];
  session(a, 'Implementer', [1, 2], [1, 2]);
  session(b, 'Implementer', [3, 4], [3, 4]);
  assert.equal(a.totalTokens, 3333);
  assert.equal(b.totalTokens, 13327);
  assert.equal(a.totalTokens + b.totalTokens, 16660);
  assert.equal(16660, [1, 2, 3, 4].reduce((acc, i) => acc + w(i), 0));
  assert.deepEqual(a.sourceIds.filter(id => b.sourceIds.includes(id)), []);
});

// "Row x ledger" table: for every message id, the names of the ledgers that list it, in the order given.
function membership(ledgers) {
  const table = {};
  for (const [name, ledger] of Object.entries(ledgers)) {
    for (const s of ledger.sessions) {
      for (const id of s.sourceIds) (table[id] ||= []).includes(name) || table[id].push(name);
    }
  }
  return table;
}
const ledgerTotal = ledger => ledger.sessions.reduce((acc, s) => acc + (s.totalTokens ?? 0), 0);

test('control 3a: a row within the 120 s grace of the next change is counted once, by the first change', t => {
  const s = stand(t);
  s.row(1, '10:09:45.000', 'm1');
  const a = s.handoff('a', '10:10:00.000', '10:00:00.000');
  const b = s.handoff('b', '10:20:00.000', '10:11:00.000');
  session(a.sessions[0], 'Implementer', [1], [1]);
  assert.deepEqual(membership({ a, b }), { m1: ['a'] });
  emptySession(b.sessions[0]);
  assert.match(s.stderr, /claude: 1 row\(s\) already counted by another change, skipped/);
  // ledgers sum to w1, the weight of the transcript
  assert.equal(ledgerTotal(a) + ledgerTotal(b), 1111);
  assert.equal(w(1), 1111);
});

test('control 3b: a row after endedAt goes to the closed session, the next session starts at endedAt without grace, a row before endedAt belongs to nobody', t => {
  const s = stand(t);
  const first = s.handoff('a', '10:10:00.000', '10:00:00.000');
  assert.deepEqual(first.sessions.map(x => x.sourceIds), [[]]);
  s.row(2, '10:09:59.999', 'm2');
  s.row(3, '10:11:00.000', 'm3');
  const ledger = s.handoff('a', '10:30:00.000');
  assert.equal(ledger.sessions.length, 2);
  const [one, two] = ledger.sessions;
  assert.equal(one.startedAt, utc('10:00:00.000'));
  assert.equal(one.endedAt, utc('10:10:00.000'));
  session(one, 'Implementer', [3], [3]);
  assert.equal(one.totalTokens, 4443);
  assert.equal(two.startedAt, utc('10:10:00.000'));
  assert.equal(two.endedAt, utc('10:30:00.000'));
  emptySession(two);
  // m2 sits in the transcript but in no ledger
  assert.deepEqual(membership({ a: ledger }), { m3: ['a'] });
  const transcript = readFileSync(join(s.projectDir, 's1.jsonl'), 'utf8');
  assert.ok(transcript.includes('"id":"m2"'));
  assert.equal(ledgerTotal(ledger), 4443);
});

test('control 4: a row counted by the archive of b is not counted again by the open window of a', t => {
  const s = stand(t);
  const closed = s.handoff('b', '10:10:00.000', '10:00:00.000');
  emptySession(closed.sessions[0]);
  s.row(1, '10:15:00.000', 'm1');
  s.row(2, '10:29:00.000', 'm2');
  const b = s.archive('b', '10:30:00.000');
  // change a has no closed session; its window starts at 10:00:00 minus 120 s and ends at its handoff
  const a = s.handoff('a', '10:40:00.000', '10:00:00.000');
  assert.deepEqual(b.sessions.map(x => x.role), ['Implementer', 'Archiver']);
  emptySession(b.sessions[0]);
  // the archive window of b is [10:30:00 - 120 s, 10:30:00]: m2 is in it, m1 (10:15) is not
  session(b.sessions[1], 'Archiver', [2], [2]);
  assert.equal(b.sessions[1].totalTokens, 2222);
  // m2 is owned by the archive of b, so a keeps only m1
  session(a.sessions[0], 'Implementer', [1], [1]);
  assert.deepEqual(parts(a.sessions[0]), { input: 1110, output: 1, cacheRead: 1000, cacheWrite: 100, total: 1111 });
  assert.equal(a.sessions[0].totalTokens, 1111);
  assert.deepEqual(membership({ a, b }), { m1: ['a'], m2: ['b'] });
  assert.equal(ledgerTotal(a) + ledgerTotal(b), 3333);
  assert.equal(w(1) + w(2), 3333);
});

test('control 5: one id in several files and subagents counts once with the largest total, a row without message.id is skipped, equal requestId and isSidechain still count', t => {
  const s = stand(t);
  const written = [];
  const put = (weight, time, id, options) => {
    s.row(weight, time, id, options);
    if (id && !options?.noId) written.push(weight);
  };
  put(1, '10:02:00.000', 'm1');
  put(2, '10:03:00.000', 'm2'); // the smaller m2, the larger one is in the subagent file
  put(3, '10:04:00.000', 'm3');
  put(1, '10:04:30.000', 'm3'); // a smaller repeat after the larger row of the same id
  put(5, '10:05:00.000', 'm5', { requestId: 'req-same' });
  put(6, '10:05:30.000', 'm6', { requestId: 'req-same' });
  put(1, '10:06:00.000', 'm7', { extra: { isSidechain: true } });
  s.row(1, '10:06:30.000', null, { noId: true, requestId: 'req-only' }); // requestId without message.id
  put(1, '10:07:00.000', 'm1', { file: 's2.jsonl' }); // resumed conversation, the same usage
  put(3, '10:07:30.000', 'm3', { file: 's2.jsonl' });
  put(4, '10:08:00.000', 'm2', { file: 's1/subagents/agent-x.jsonl' }); // larger usage under id m2
  const first = s.handoff('a', '10:10:00.000', '10:00:00.000');
  const [one] = first.sessions;
  assert.deepEqual([...one.sourceIds].sort(), ids(1, 2, 3, 5, 6, 7));
  assert.deepEqual(one.sourceTotals, { m1: w(1), m2: w(4), m3: w(3), m5: w(5), m6: w(6), m7: w(1) });
  assert.deepEqual(parts(one), expectParts([1, 4, 3, 5, 6, 1]));
  assert.equal(one.totalTokens, 68840);
  assert.deepEqual(parts(one), { input: 68820, output: 20, cacheRead: 62000, cacheWrite: 6200, total: 68840 });
  assert.equal(one.sourceTotals.m2, 8884);
  assert.equal(one.sourceTotals.m3, 4443);
  assert.equal(one.sourceTotals.m5, 17765);
  assert.equal(one.sourceTotals.m6, 35526);
  assert.equal(one.sourceTotals.m7, 1111);
  // the same total without the id-less row is the 67729 of the scratch run with m7 removed
  assert.equal(one.totalTokens - w(1), 67729);
  // without the reduction by id, the repeats would add 8887 = w1 (m1, s2) + w3 (m3, s2) + w1 (smaller m3) + w2 (smaller m2)
  const naive = written.reduce((acc, weight) => acc + w(weight), 0);
  assert.equal(naive - one.totalTokens, 8887);
  assert.equal(8887, w(1) + w(3) + w(1) + w(2));
  assert.equal(naive, 77727);
  // a second handoff with the same start and a window over every row adds nothing: existing excludes the ids
  const second = s.handoff('a', '10:20:00.000', '10:00:00.000');
  assert.equal(second.sessions.length, 2);
  emptySession(second.sessions[1]);
  assert.equal(ledgerTotal(second), 68840);
});

test('control 5b: a restored id with a larger usage is not counted again by the second handoff', t => {
  const s = stand(t);
  s.row(1, '10:02:00.000', 'm1');
  const first = s.handoff('a', '10:10:00.000', '10:00:00.000');
  session(first.sessions[0], 'Implementer', [1], [1]);
  assert.equal(first.sessions[0].totalTokens, 1111);
  s.row(4, '10:05:00.000', 'm1'); // the same id, now with usage w4
  const second = s.handoff('a', '10:20:00.000', '10:00:00.000');
  assert.equal(second.sessions.length, 2);
  // The second session is empty and m1 is not returned.
  emptySession(second.sessions[1]);
  assert.equal(ledgerTotal(second), 1111);
  assert.deepEqual(membership({ a: second }), { m1: ['a'] });
});

test('control 6: Archiver skips a row already counted for Implementer and takes only the row from the archive window before the Implementer endedAt', t => {
  const s = stand(t);
  s.row(1, '10:05:00.000', 'm1');
  s.row(4, '10:20:45.000', 'm4');
  s.handoff('a', '10:21:00.000', '10:00:00.000');
  s.row(5, '10:19:59.999', 'm5'); // before the archive window start 10:20:00.000: nobody's
  s.row(6, '10:20:30.000', 'm6'); // in [archive start - 120 s, Implementer endedAt): the Archiver's
  s.row(3, '10:21:30.000', 'm3'); // in [Implementer endedAt, archive start): swept into Implementer
  const ledger = s.archive('a', '10:22:00.000');
  const [implementer, archiver] = ledger.sessions;
  assert.equal(implementer.endedAt, utc('10:21:00.000'));
  assert.deepEqual(implementer.sourceIds, ids(1, 4, 3));
  assert.deepEqual(parts(implementer), { input: 14430, output: 8, cacheRead: 13000, cacheWrite: 1300, total: 14438 });
  assert.deepEqual(parts(implementer), expectParts([1, 4, 3]));
  assert.equal(archiver.startedAt, utc('10:22:00.000'));
  session(archiver, 'Archiver', [6], [6]);
  assert.deepEqual(parts(archiver), { input: 35520, output: 6, cacheRead: 32000, cacheWrite: 3200, total: 35526 });
  assert.equal(archiver.sourceIds.includes('m4'), false); // m4 is inside the archive window but already in Implementer
  assert.equal(archiver.sourceIds.includes('m5'), false);
  assert.deepEqual(membership({ a: ledger }), { m1: ['a'], m4: ['a'], m3: ['a'], m6: ['a'] });
  assert.equal(ledgerTotal(ledger), 14438 + 35526);
});

const archiveSlots = [['x', '10:22:00.000'], ['y', '10:22:03.000'], ['z', '10:22:07.000'], ['w', '10:22:31.000'], ['v', '10:24:00.000']];

function serial(t, order) {
  const s = stand(t);
  for (const name of archiveSlots.map(([n]) => n)) s.handoff(name, '09:30:00.000', '09:00:00.000');
  s.row(5, '10:00:00.000', 'm5');
  s.row(1, '10:20:30.000', 'm1');
  s.row(2, '10:21:00.000', 'm2');
  s.row(3, '10:21:40.000', 'm3');
  const out = {};
  archiveSlots.forEach(([, now], i) => {
    out[order[i]] = s.archive(order[i], now);
  });
  return out;
}

test('control 7: serial archives within 120 s attribute every Claude row once, to the first archive', t => {
  const ledgers = serial(t, ['x', 'y', 'z', 'w', 'v']);
  const archiver = name => ledgers[name].sessions.find(x => x.role === 'Archiver');
  session(archiver('x'), 'Archiver', [1, 2, 3], [1, 2, 3]);
  assert.deepEqual(parts(archiver('x')), { input: 7770, output: 6, cacheRead: 7000, cacheWrite: 700, total: 7776 });
  for (const name of ['y', 'z', 'w', 'v']) emptySession(archiver(name));
  // w5 at 10:00:00 lies after the Implementer endedAt 09:30 and before every archive window: nobody's
  assert.deepEqual(membership(ledgers), { m1: ['x'], m2: ['x'], m3: ['x'] });
  const all = ['x', 'y', 'z', 'w', 'v'].reduce((acc, name) => acc + archiver(name).totalTokens, 0);
  assert.equal(all, 7776);
  assert.equal(w(1) + w(2) + w(3), 7776);
});

test('control 7: the first archive in time owns the rows, whatever the change names', t => {
  const straight = serial(t, ['x', 'y', 'z', 'w', 'v']);
  const reversed = serial(t, ['z', 'y', 'x', 'w', 'v']);
  for (const [order, ledgers] of [[['x', 'y', 'z', 'w', 'v'], straight], [['z', 'y', 'x', 'w', 'v'], reversed]]) {
    const slots = order.map(name => ledgers[name].sessions.find(x => x.role === 'Archiver').sourceIds);
    assert.deepEqual(slots[0], ['m1', 'm2', 'm3'], order.join());
    for (const slot of slots.slice(1)) assert.deepEqual(slot, [], order.join());
  }
});

// A fresh ledger whose only session has zero duration, then three rows after it.
function zeroDuration(t) {
  const s = stand(t);
  const fresh = s.handoff('a', '10:00:00.000');
  const [zero] = fresh.sessions;
  assert.equal(zero.startedAt, zero.endedAt);
  assert.equal(zero.endedAt, utc('10:00:00.000'));
  assert.equal(zero.createdAt ?? fresh.createdAt, utc('10:00:00.000'));
  emptySession(zero);
  s.row(1, '10:01:00.000', 'm1'); // within 120 s after endedAt
  s.row(2, '10:03:00.000', 'm2'); // outside
  s.row(3, '10:30:00.000', 'm3');
  return s;
}
const collected = out => out.match(/collect: (\d+) new source\(s\)/)?.[1];

test('control 8a: the next-handoff sweep adds only rows up to 120 s after endedAt to the zero-duration Implementer (a foreign part of the conversation is possible, not shown), a row between nobody owns', t => {
  const s = zeroDuration(t);
  const ledger = s.handoff('a', '10:31:00.000', '10:30:00.000');
  const [zero, second] = ledger.sessions;
  assert.equal(zero.startedAt, utc('10:00:00.000'));
  assert.equal(zero.endedAt, utc('10:00:00.000'));
  session(zero, 'Implementer', [1], [1]);
  assert.equal(zero.totalTokens, 1111);
  assert.equal(second.startedAt, utc('10:30:00.000'));
  assert.equal(second.endedAt, utc('10:31:00.000'));
  session(second, 'Implementer', [3], [3]);
  assert.equal(second.totalTokens, 4443);
  assert.deepEqual(membership({ a: ledger }), { m1: ['a'], m3: ['a'] }); // m2 belongs to nobody
});

test('control 8b: metrics --collect backfill without cost flags gives the zero-duration Implementer every later row, 7776, shown only here; a repeat collect adds 0', t => {
  const s = zeroDuration(t);
  const { out, ledger } = s.collect('a', '10:40:00.000');
  assert.equal(collected(out), '3');
  const [zero] = ledger.sessions;
  assert.equal(ledger.sessions.length, 1);
  assert.equal(zero.startedAt, zero.endedAt);
  session(zero, 'Implementer', [1, 2, 3], [1, 2, 3]);
  assert.deepEqual(parts(zero), { input: 7770, output: 6, cacheRead: 7000, cacheWrite: 700, total: 7776 });
  assert.equal(zero.spendSource, 'adapter');
  const again = s.collect('a', '10:41:00.000');
  assert.equal(collected(again.out), '0'); // the stdout line, not a ledger change
  assert.deepEqual(again.ledger.sessions[0].sourceIds, zero.sourceIds);
  assert.equal(again.ledger.sessions[0].totalTokens, 7776);
});

test('control 8c: collect on a ledger with two sessions adds nothing and leaves the row between them to nobody', t => {
  const s = zeroDuration(t);
  const before = s.handoff('a', '10:31:00.000', '10:30:00.000');
  const { out, ledger } = s.collect('a', '10:40:00.000');
  assert.equal(collected(out), '0');
  assert.deepEqual(ledger.sessions.map(x => x.sourceIds), before.sessions.map(x => x.sourceIds));
  assert.deepEqual(ledger.sessions.map(x => x.totalTokens), [1111, 4443]);
  assert.deepEqual(membership({ a: ledger }), { m1: ['a'], m3: ['a'] });
});

test('control 8d: the archive-start sweep adds only rows up to 120 s after endedAt to the zero-duration Implementer (possible, not shown beyond that), the Archiver window starts at 10:48:00 and is empty', t => {
  const s = zeroDuration(t);
  const ledger = s.archive('a', '10:50:00.000');
  const [zero, archiver] = ledger.sessions;
  assert.equal(zero.startedAt, zero.endedAt);
  session(zero, 'Implementer', [1], [1]);
  assert.equal(zero.totalTokens, 1111);
  assert.equal(archiver.startedAt, utc('10:50:00.000'));
  assert.equal(archiver.endedAt, utc('10:50:00.000'));
  emptySession(archiver);
  assert.deepEqual(membership({ a: ledger }), { m1: ['a'] });
});

function leftoverStand(t) {
  const s = stand(t);
  const first = s.handoff('a', '10:00:00.000', '09:55:00.000');
  const [closed] = first.sessions;
  emptySession(closed);
  assert.equal(closed.startedAt, utc('09:55:00.000'));
  assert.equal(closed.endedAt, utc('10:00:00.000'));
  assert.equal(closed.threadId, null);
  assert.equal(first.pending, null);
  // Append only after closing, one millisecond either side of each boundary and exactly on it.
  s.row(1, '09:59:59.999', 'm1');
  s.row(2, '10:00:00.000', 'm2');
  s.row(3, '10:00:00.001', 'm3');
  s.row(4, '10:01:59.999', 'm4');
  s.row(5, '10:02:00.000', 'm5');
  s.row(6, '10:02:00.001', 'm6');
  return s;
}

function leftoverOwners(ledger, ...owners) {
  assert.equal(ledger.sessions.length, owners.length);
  assert.equal(ledger.sessions[0].endedAt, utc('10:00:00.000'));
  assert.deepEqual({
    sourceTotals: ledger.sessions.map(s => s.sourceTotals),
    totalTokens: ledger.spend.totalTokens,
  }, {
    sourceTotals: owners.map(rows => Object.fromEntries(rows.map(i => ['m' + i, w(i)]))),
    totalTokens: expectParts(owners.flat()).total,
  });
  ledger.sessions.forEach((s, i) => {
    const rows = owners[i];
    if (rows.length) session(s, 'Implementer', rows, rows);
    else emptySession(s);
  });
  const allIds = ledger.sessions.flatMap(s => s.sourceIds);
  assert.equal(new Set(allIds).size, allIds.length);
}

for (const [mode, start, previous, current] of [
  ['--started-at', '10:15:00.000', [2, 3, 4, 5], []],
  ['--restore', '10:15:00.000', [2, 3, 4, 5], []],
  // At 10:01:59.999 the current session's 120 s grace reaches back to m1.
  ['--restore', '10:01:59.999', [2, 3], [1, 4, 5, 6]],
  ['--restore', '10:02:00.000', [2, 3, 4], [5, 6]],
  ['--restore', '10:02:00.001', [2, 3, 4, 5], [6]],
]) {
  test(`Claude leftover handoff with ${mode} at ${start}`, t => {
    const s = leftoverStand(t);
    if (mode === '--restore') {
      s.run(['handoff', 'a', '--restore', '--platform', 'claude'], start);
      assert.equal(s.ledger('a').pending.startedAt, utc(start));
    }
    const ledger = s.handoff('a', '10:16:00.000', mode === '--started-at' ? start : undefined);
    const second = ledger.sessions[1];
    assert.equal(second.role, 'Implementer');
    assert.equal(second.startedAt, utc(start));
    assert.equal(second.endedAt, utc('10:16:00.000'));
    leftoverOwners(ledger, previous, current);

    const repeat = s.handoff('a', '10:17:00.000');
    leftoverOwners(repeat, previous, current, []);
    assert.equal(repeat.sessions[2].endedAt, utc('10:17:00.000'));
  });
}

test('Claude leftover archive at 10:15 includes m2 through m5 in the closed Implementer', t => {
  const s = leftoverStand(t);
  const ledger = s.archive('a', '10:15:00.000');
  const archiver = ledger.sessions[1];
  assert.equal(archiver.role, 'Archiver');
  assert.equal(archiver.startedAt, utc('10:15:00.000'));
  assert.equal(archiver.endedAt, utc('10:15:00.000'));
  leftoverOwners(ledger, [2, 3, 4, 5], []);
});

// ---- Attribution across changes: backfill, leftover, grown ids, old ledgers, unreadable ledgers, lock ----

const NOTE = /claude: 1 row\(s\) already counted by another change, skipped/;
const writeJson = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
};
const ledgerPath = (s, name) => join(s.project, 'openspec/changes', name, 'metrics.json');

test('control 8e: metrics --collect backfill skips a row already counted by another change', t => {
  const s = zeroDuration(t);
  const b = s.handoff('b', '10:35:00.000', '10:25:00.000');
  session(b.sessions[0], 'Implementer', [3], [3]);
  assert.equal(b.sessions[0].totalTokens, 4443);
  const { out, ledger: a } = s.collect('a', '10:40:00.000');
  assert.equal(collected(out), '2');
  assert.equal(a.sessions.length, 1);
  session(a.sessions[0], 'Implementer', [1, 2], [1, 2]);
  assert.deepEqual(parts(a.sessions[0]), { input: 3330, output: 3, cacheRead: 3000, cacheWrite: 300, total: 3333 });
  assert.equal(a.sessions[0].totalTokens, 3333);
  assert.deepEqual(membership({ a, b }), { m1: ['a'], m2: ['a'], m3: ['b'] });
});

test('leftover of the closed session skips a row counted by another change', t => {
  const s = stand(t);
  const first = s.handoff('a', '10:10:00.000', '10:00:00.000');
  emptySession(first.sessions[0]);
  s.row(1, '10:11:00.000', 'm1');
  const b = s.handoff('b', '10:20:00.000', '10:10:30.000');
  session(b.sessions[0], 'Implementer', [1], [1]);
  assert.equal(b.sessions[0].totalTokens, 1111);
  const a = s.handoff('a', '10:30:00.000', '10:20:00.000');
  assert.equal(a.sessions.length, 2);
  emptySession(a.sessions[0]);
  emptySession(a.sessions[1]);
  assert.deepEqual(membership({ a, b }), { m1: ['b'] });
  assert.equal(ledgerTotal(a) + ledgerTotal(b), 1111);
});

test('an id that grew after it was counted is credited to nobody', t => {
  const s = stand(t);
  s.row(1, '10:02:00.000', 'm1');
  const a = s.handoff('a', '10:10:00.000', '10:00:00.000');
  session(a.sessions[0], 'Implementer', [1], [1]);
  assert.equal(a.sessions[0].totalTokens, 1111);
  const before = readFileSync(ledgerPath(s, 'a'), 'utf8');
  s.row(4, '10:05:00.000', 'm1'); // the same id, now with usage w4
  const b = s.handoff('b', '10:20:00.000', '10:00:00.000');
  assert.equal(b.sessions.length, 1);
  emptySession(b.sessions[0]);
  assert.equal(readFileSync(ledgerPath(s, 'a'), 'utf8'), before);
  assert.equal(ledgerTotal(a) + ledgerTotal(b), 1111);
  assert.match(s.stderr, NOTE);
});

test('ids from ledgers written before the fix are never credited again and the files stay byte-identical', t => {
  const s = stand(t);
  const old = name => join(s.project, 'openspec/changes/archive/2026-12-01-' + name, 'metrics.json');
  for (const name of ['old-a', 'old-b']) {
    writeJson(old(name), {
      version: 2, change: name,
      sessions: [{ role: 'Archiver', platform: 'claude', sourceIds: ['m1', 'm2'], sourceTotals: { m1: 1111, m2: 2222 } }],
    });
  }
  const texts = ['old-a', 'old-b'].map(name => readFileSync(old(name), 'utf8'));
  s.row(1, '10:05:00.000', 'm1');
  s.row(2, '10:06:00.000', 'm2');
  s.row(3, '10:07:00.000', 'm3');
  const c = s.handoff('c', '10:10:00.000', '10:00:00.000');
  session(c.sessions[0], 'Implementer', [3], [3]);
  assert.equal(c.sessions[0].totalTokens, 4443);
  assert.deepEqual(['old-a', 'old-b'].map(name => readFileSync(old(name), 'utf8')), texts);
  assert.match(s.stderr, /2 row\(s\) already counted by another change/);
});

test('an unreadable sibling ledger stops Claude collection and a repair plus metrics --collect recovers the row', t => {
  const s = stand(t);
  s.change('plain'); // no ledger: ENOENT is not an error
  s.change('broken');
  writeJson(ledgerPath(s, 'broken'), '{not json');
  s.row(1, '10:02:00.000', 'm1');
  const a = s.handoff('a', '10:10:00.000', '10:00:00.000'); // exit code 0, or run() throws
  emptySession(a.sessions[0]);
  assert.match(s.stderr, /claude: skipped/);
  assert.match(s.stderr, /broken/);
  writeJson(ledgerPath(s, 'broken'), '{"version":2,"change":"broken","sessions":[]}');
  const { out, ledger } = s.collect('a', '10:20:00.000');
  assert.equal(collected(out), '1');
  session(ledger.sessions[0], 'Implementer', [1], [1]);
  assert.equal(ledger.sessions[0].totalTokens, 1111);

  // a directory without a ledger alone does not stop collection
  const second = stand(t);
  second.change('plain');
  second.row(1, '10:02:00.000', 'm1');
  const plain = second.handoff('a', '10:10:00.000', '10:00:00.000');
  session(plain.sessions[0], 'Implementer', [1], [1]);
  assert.equal(plain.sessions[0].totalTokens, 1111);
});

test('a collection waits for the metrics lock and then sees the ledger written meanwhile', async t => {
  const s = stand(t);
  s.row(1, '10:05:00.000', 'm1');
  s.change('b');
  const lock = join(s.project, '.agents/.hook-state/metrics.lock');
  mkdirSync(lock, { recursive: true });
  const child = s.spawnHandoff('b', '10:10:00.000', '10:00:00.000');
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(existsSync(ledgerPath(s, 'b')), false);
  mkdirSync(join(s.project, 'openspec/changes/a'), { recursive: true });
  const written = JSON.stringify({
    version: 2, change: 'a',
    sessions: [{ role: 'Implementer', platform: 'claude', sourceIds: ['m1'], sourceTotals: { m1: 1111 } }],
  });
  writeFileSync(ledgerPath(s, 'a'), written);
  rmSync(lock, { recursive: true });
  const result = await child;
  assert.equal(result.status, 0, result.stderr);
  emptySession(s.ledger('b').sessions[0]);
  assert.equal(readFileSync(ledgerPath(s, 'a'), 'utf8'), written);
});

test('an id in the own ledger is skipped silently', t => {
  const s = stand(t);
  s.row(1, '10:02:00.000', 'm1');
  const first = s.handoff('a', '10:10:00.000', '10:00:00.000');
  session(first.sessions[0], 'Implementer', [1], [1]);
  const second = s.handoff('a', '10:20:00.000', '10:00:00.000');
  assert.equal(second.sessions.length, 2);
  emptySession(second.sessions[1]);
  assert.doesNotMatch(s.stderr, /already counted by another change/);
});

test('a Cursor session does not read project ledgers', t => {
  const s = stand(t);
  s.change('broken');
  writeJson(ledgerPath(s, 'broken'), '{not json');
  s.change('k');
  s.run([
    'handoff', 'k', '--platform', 'cursor', '--model', 'claude-sonnet-5-5', '--runtime', 'local',
    '--closed-role', 'Implementer', '--done', 'probe', '--blocked', 'none', '--next-role', 'Archiver',
    '--next-command', '/opsx:archive k', '--started-at', utc('10:00:00.000'),
  ], '10:10:00.000');
  assert.doesNotMatch(s.stderr, /skipped unreadable/);
});

// A sibling ledger that carries its ids in only one of the two fields.
function siblingWithIds(s, fields) {
  s.change('sib');
  writeJson(ledgerPath(s, 'sib'), {
    version: 2, change: 'sib', sessions: [{ role: 'Archiver', platform: 'claude', ...fields }],
  });
}

test('a sibling ledger that lists its ids only in sourceTotals still owns them', t => {
  const s = stand(t);
  siblingWithIds(s, { sourceTotals: { m1: 1111 } });
  s.row(1, '10:02:00.000', 'm1');
  s.row(2, '10:03:00.000', 'm2');
  const c = s.handoff('c', '10:10:00.000', '10:00:00.000');
  session(c.sessions[0], 'Implementer', [2], [2]);
  assert.match(s.stderr, NOTE);
});

test('a sibling ledger that lists its ids only in sourceIds still owns them', t => {
  const s = stand(t);
  siblingWithIds(s, { sourceIds: ['m1'] });
  s.row(1, '10:02:00.000', 'm1');
  s.row(2, '10:03:00.000', 'm2');
  const c = s.handoff('c', '10:10:00.000', '10:00:00.000');
  session(c.sessions[0], 'Implementer', [2], [2]);
  assert.match(s.stderr, NOTE);
});

test('the already-counted note counts only rows that passed the cwd and window checks', t => {
  const s = stand(t);
  siblingWithIds(s, { sourceIds: ['m1', 'm2', 'm3', 'm5'] });
  s.row(1, '10:02:00.000', 'm1'); // in window, shared: the only one counted by the note
  s.row(2, '10:30:00.000', 'm2'); // after the window end, shared
  s.row(3, '10:03:00.000', 'm3', { cwd: '/elsewhere/project' }); // foreign cwd, shared
  s.row(5, '09:00:00.000', 'm5'); // before the window start, shared
  s.row(4, '10:04:00.000', 'm4');
  const c = s.handoff('c', '10:10:00.000', '10:00:00.000');
  session(c.sessions[0], 'Implementer', [4], [4]);
  assert.match(s.stderr, /claude: 1 row\(s\) already counted by another change, skipped/);
});

// ---- The five archived ledgers, read only ----

const archived = name => JSON.parse(readFileSync(
  join(repo, 'openspec/changes/archive/2026-12-14-' + name + '/metrics.json'), 'utf8')); // a missing file throws: not a skip
const SHARED = {
  msg_011Ci1FkgzAth3bZgifSHV86: 184642,
  msg_011Ci1FkwRaX8ipPMSK2QMVs: 188338,
  msg_011Ci1Fm8FCidNNNmoPbTXgH: 190984,
  msg_011Ci1FrbbeEqVfwWaqaKARS: 191875,
  msg_011Ci1FsFi5wv7JZqwJQGy5w: 198234,
};
const FOUR = [
  'verify-factory-spend-attribution', 'fix-factory-spend-attribution',
  'investigate-spec-reviewer-tokens', 'verify-codex-subagent-accounting',
];
const sumOf = values => Object.values(values).reduce((acc, v) => acc + v, 0);
const archiverOf = ledger => {
  const found = ledger.sessions.filter(x => x.role === 'Archiver' && x.platform === 'claude');
  assert.equal(found.length, 1);
  return found[0];
};

test('five archived ledgers: four Archivers hold the same five ids and totals (954073 each, 3816292 summed), the fifth holds another id', () => {
  const archivers = FOUR.map(name => archiverOf(archived(name)));
  for (const a of archivers) {
    assert.equal(a.model, 'claude-fable-5-2');
    assert.equal(a.spendSource, 'adapter');
    assert.deepEqual([...a.sourceIds].sort(), Object.keys(SHARED).sort());
    assert.deepEqual(a.sourceTotals, SHARED);
    assert.equal(a.totalTokens, 954073);
    assert.equal(sumOf(a.sourceTotals), 954073);
    assert.equal(sumOf(SHARED), 954073);
    assert.deepEqual(a.byModel.map(row => [row.model, row.totalTokens]), [['claude-fable-5-2', 954073]]);
  }
  const summed = archivers.reduce((acc, a) => acc + a.totalTokens, 0);
  assert.equal(summed, 4 * 954073);
  assert.equal(summed, 3816292);
  assert.equal(summed - 954073, 2862219); // overstatement against the unique five messages
  // the four sessions are seconds apart: 07:53:53 ... 07:54:06
  assert.deepEqual(archivers.map(a => a.startedAt.slice(0, 19)), [
    '2026-12-14T07:53:53', '2026-12-14T07:53:57', '2026-12-14T07:54:01', '2026-12-14T07:54:06',
  ]);

  const fifth = archiverOf(archived('fix-codex-thread-accounting'));
  assert.deepEqual(fifth.sourceIds, ['msg_011Ci1NN8upMifhWURFQ3q2s']);
  assert.deepEqual(fifth.sourceTotals, { msg_011Ci1NN8upMifhWURFQ3q2s: 249310 });
  assert.equal(fifth.totalTokens, 249310);
  assert.equal(fifth.model, 'claude-sonnet-5-5');
  assert.equal(fifth.spendSource, 'adapter');
  assert.equal(fifth.sourceIds.some(id => id in SHARED), false);
});

test('five archived ledgers: the two zero-duration Implementers share no id with any Archiver, every Claude session total equals byModel and sourceTotals', () => {
  const all = [...FOUR, 'fix-codex-thread-accounting'].map(name => [name, archived(name)]);
  const archiverIds = new Set(all.flatMap(([, ledger]) => archiverOf(ledger).sourceIds));
  assert.equal(archiverIds.size, 6);
  const expected = { 'verify-codex-subagent-accounting': [11, 1438459], 'fix-codex-thread-accounting': [7, 1505942] };
  for (const [name, [count, total]] of Object.entries(expected)) {
    const ledger = archived(name);
    const implementer = ledger.sessions.find(x => x.role === 'Implementer' && x.platform === 'claude');
    assert.equal(implementer.sourceIds.length, count);
    assert.equal(implementer.totalTokens, total);
    assert.equal(implementer.startedAt, implementer.endedAt);
    assert.equal(implementer.startedAt, ledger.createdAt);
    assert.equal(implementer.durationMs, 0);
    assert.equal(implementer.spendSource, 'adapter');
    assert.equal(implementer.sourceIds.some(id => archiverIds.has(id)), false);
  }
  for (const [name, ledger] of all) {
    for (const s of ledger.sessions.filter(x => x.platform === 'claude')) {
      assert.equal(s.totalTokens, s.byModel.reduce((acc, row) => acc + row.totalTokens, 0), name + ' ' + s.role);
      assert.equal(s.totalTokens, sumOf(s.sourceTotals), name + ' ' + s.role);
      assert.equal(s.sourceIds.length, Object.keys(s.sourceTotals).length, name + ' ' + s.role);
    }
  }
});
