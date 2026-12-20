import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as live from '../scripts/factory-live.mjs';
import { phasePlanFor } from '../scripts/factory-phase-models.mjs';
import { AGENT_PHASES } from '../scripts/factory-status.mjs';

const NOW = 1765790000000;
const FINAL_PHASES = ['held', 'budget', 'review', 'verify', 'blocked', 'planning-blocked', 'uncertain', 'planning'];
const TOP_KEYS = ['calls', 'check', 'final', 'limits', 'runId', 'version'];
const CALL_KEYS = ['action', 'endedAt', 'executor', 'lastEventAt', 'phase', 'role', 'seq', 'startedAt', 'tokens'];
const keys = value => Object.keys(value).sort();
function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'live-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

const journalFile = cwd => join(cwd, '.agents/factory/events/demo.json');
const recordFile = cwd => join(cwd, '.agents/factory/running/demo.json');
const put = (file, value) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};

function tree(root) {
  const out = [];
  const walk = dir => {
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      const info = lstatSync(path);
      if (info.isDirectory()) {
        out.push([path, 'dir', info.mtimeMs]);
        walk(path);
      } else {
        out.push([path, info.isSymbolicLink() ? 'link' : readFileSync(path, 'utf8'), info.mtimeMs]);
      }
    }
  };
  walk(root);
  return out;
}

const pendingTokens = { in: null, out: null, total: null, state: 'pending' };
const call = (over = {}) => ({
  seq: 1, role: 'Implementer', executor: 'codex', phase: 'uncertain', action: 'waiting-result',
  startedAt: NOW - 192000, lastEventAt: NOW - 192000, endedAt: null, tokens: pendingTokens, ...over,
});
const journal = (over = {}) => ({
  version: 1, runId: 'run-1', limits: { repairs: 2, tokens: 500000 }, calls: [call()], check: null, final: null, ...over,
});
const RUN = {
  usage: { tokens: 120000, costMicros: 0 }, repairs: 0, previous: 'PRIVATE previous',
  byRole: {
    Architect: { attempts: 1, tokens: 120000, costMicros: 0 },
    Implementer: { attempts: 1, tokens: 0, costMicros: 0 },
    Reviewer: { attempts: 0, tokens: 0, costMicros: 0 },
  },
};
const proof = { id: 'run-1', command: 'run' };
const view = (over = {}) => live.liveView({
  live: { state: 'ok', journal: journal(), record: proof }, run: RUN, call: 'alive', now: NOW, name: 'demo', ...over,
});
const text = result => result.lines.join('\n');

test('Parallel planning events close by sequence even when completion order differs', t => {
  const cwd = project(t);
  const journal = live.openJournal(cwd, 'demo', 'analysis');
  journal.start({ repairs: 1 }, 'claude');
  const ids = [1, 2, 3].map(() => journal.callOpen('Architect', 'uncertain'));
  journal.callClosed({ total: 30 }, ids[2]);
  journal.callUnknown(ids[0]);
  journal.callClosed({ total: 20 }, ids[1]);
  journal.callClosed({ total: 999 }, ids[2]);
  const calls = live.readLive(cwd, 'demo').journal.calls;
  assert.deepEqual(calls.map(c => c.tokens.total), [null, 20, 30]);
  assert.deepEqual(calls.map(c => c.action), ['result-unknown', 'result-recorded', 'result-recorded']);
});

test('A call closes at the end time its caller knows, and at the present when that time cannot be right', t => {
  const cwd = project(t);
  let clock = 1_000_000;
  t.mock.method(Date, 'now', () => clock);
  const journal = live.openJournal(cwd, 'demo', 'ends');
  journal.start({ repairs: 1 }, 'claude');
  const ids = [1, 2, 3, 4, 5, 6].map(() => journal.callOpen('Architect', 'uncertain'));
  clock += 5000;
  journal.callClosed({ total: 1 }, ids[0], clock - 3000);
  journal.callClosed({ total: 2 }, ids[1], clock - 9000);
  journal.callClosed({ total: 3 }, ids[2], clock + 1);
  journal.callUnknown(ids[3], clock - 1000);
  journal.callUnknown(ids[4], 'soon');
  journal.callClosed({ total: 6 }, ids[5], -1);
  const calls = live.readLive(cwd, 'demo').journal.calls;
  assert.deepEqual(calls.map(c => c.endedAt), [1_002_000, 1_005_000, 1_005_000, 1_004_000, 1_005_000, 1_005_000]);
  assert.deepEqual(calls.map(c => c.lastEventAt), calls.map(c => c.endedAt));
});

test('1.1(1) the journal has a closed schema and states every token outcome', t => {
  const cwd = project(t);
  const journalOf = live.openJournal(cwd, 'demo', 'run-1');
  const read = () => JSON.parse(readFileSync(journalFile(cwd), 'utf8'));
  journalOf.start({ repairs: 1, tokens: 1000 }, 'codex');
  journalOf.callOpen('Architect', 'uncertain');
  let data = read();
  assert.deepEqual(keys(data), TOP_KEYS);
  assert.deepEqual(keys(data.calls[0]), CALL_KEYS);
  assert.equal(data.version, 1);
  assert.equal(data.runId, 'run-1');
  assert.deepEqual(data.limits, { repairs: 1, tokens: 1000 });
  assert.equal(data.calls[0].tokens.state, 'pending');
  assert.equal(data.calls[0].executor, 'codex');
  assert.equal(data.calls[0].endedAt, null);
  journalOf.callClosed({ total: 9, in: 4, out: 5 });
  journalOf.callOpen('Implementer', 'uncertain');
  journalOf.callClosed({ total: 9, in: 4, out: 4 });
  journalOf.callOpen('Reviewer', 'uncertain');
  journalOf.callClosed({ total: null });
  journalOf.callOpen('Architect', 'uncertain');
  journalOf.callUnknown();
  journalOf.callOpen('Implementer', 'uncertain');
  journalOf.checkOpen();
  journalOf.checkClosed();
  journalOf.finish('review');
  data = read();
  assert.deepEqual(keys(data), TOP_KEYS);
  assert.deepEqual(data.calls.map(c => c.tokens), [
    { in: 4, out: 5, total: 9, state: 'reported' },
    { in: null, out: null, total: 9, state: 'reported' },
    { in: null, out: null, total: null, state: 'absent' },
    { in: null, out: null, total: null, state: 'unknown' },
    { in: null, out: null, total: null, state: 'pending' },
  ]);
  assert.deepEqual(data.calls.map(c => c.action),
    ['result-recorded', 'result-recorded', 'result-recorded', 'result-unknown', 'waiting-result']);
  for (const entry of data.calls) {
    assert.deepEqual(keys(entry), CALL_KEYS);
    assert.ok(Object.keys(AGENT_PHASES).includes(entry.phase));
    assert.ok(['Architect', 'Implementer', 'Reviewer'].includes(entry.role));
  }
  assert.deepEqual(data.calls.map(c => c.seq), [1, 2, 3, 4, 5]);
  assert.deepEqual(keys(data.check), ['action', 'endedAt', 'lastEventAt', 'startedAt']);
  assert.equal(data.check.action, 'plan-check');
  assert.equal(typeof data.check.endedAt, 'number');
  assert.deepEqual(keys(data.final), ['at', 'phase']);
  assert.ok(FINAL_PHASES.includes(data.final.phase));
  assert.equal(data.final.phase, 'review');
  assert.equal(live.executorLabel('/home/x/scripts/factory-codex-adapter.mjs'), 'codex');
  assert.equal(live.executorLabel('/home/x/other.mjs'), 'adapter');
  assert.equal(live.executorLabel('/home/x/factory-codex-adapter-copy.mjs'), 'adapter');
});

test('1.1(2) the writer is private, atomic, link-safe, replacing and bounded', t => {
  const cwd = project(t);
  const journalOf = live.openJournal(cwd, 'demo', 'run-1');
  journalOf.start({ repairs: 0 }, 'adapter');
  journalOf.callOpen('Architect', 'uncertain');
  assert.equal(statSync(journalFile(cwd)).mode & 0o777, 0o600);
  assert.equal(statSync(join(cwd, '.agents/factory/events')).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(join(cwd, '.agents/factory/events')), ['demo.json']);

  for (const link of ['.agents', '.agents/factory', '.agents/factory/events', '.agents/factory/events/demo.json']) {
    const dir = project(t);
    const outside = project(t);
    const file = join(outside, 'orig.json');
    const isFile = link.endsWith('demo.json');
    if (isFile) writeFileSync(file, 'orig');
    mkdirSync(join(dir, link, '..'), { recursive: true });
    symlinkSync(isFile ? file : outside, join(dir, link));
    const guarded = live.openJournal(dir, 'demo', 'run-1');
    assert.doesNotThrow(() => {
      guarded.start({ repairs: 0 }, 'adapter');
      guarded.callOpen('Architect', 'uncertain');
      guarded.callClosed({ total: 1 });
      guarded.finish('review');
    });
    assert.deepEqual(readdirSync(outside), isFile ? ['orig.json'] : [], link);
    if (isFile) assert.equal(readFileSync(file, 'utf8'), 'orig');
    assert.ok(lstatSync(join(dir, link)).isSymbolicLink(), link);
  }

  const broken = project(t);
  put(journalFile(broken), '{"version":1,"runId"');
  live.openJournal(broken, 'demo', 'run-2').start({ repairs: 0 }, 'adapter');
  assert.equal(JSON.parse(readFileSync(journalFile(broken), 'utf8')).runId, 'run-2');

  const stale = project(t);
  const old = live.openJournal(stale, 'demo', 'run-old');
  old.start({ repairs: 0 }, 'adapter');
  old.callOpen('Implementer', 'uncertain');
  const fresh = live.openJournal(stale, 'demo', 'run-new');
  fresh.start({ repairs: 1 }, 'codex');
  let data = JSON.parse(readFileSync(journalFile(stale), 'utf8'));
  assert.equal(data.runId, 'run-new');
  assert.deepEqual(data.calls, []);
  assert.deepEqual(data.limits, { repairs: 1 });

  const many = project(t);
  const long = live.openJournal(many, 'demo', 'run-1');
  long.start({ repairs: 0 }, 'adapter');
  for (let i = 0; i < 70; i++) {
    long.callOpen('Architect', 'uncertain');
    long.callClosed({ total: i });
  }
  data = JSON.parse(readFileSync(journalFile(many), 'utf8'));
  assert.equal(data.calls.length, 64);
  assert.deepEqual([data.calls[0].seq, data.calls[63].seq], [7, 70]);
  assert.deepEqual(readdirSync(join(many, '.agents/factory/events')), ['demo.json']);
  assert.ok(statSync(journalFile(many)).size <= 65536);
});

test('1.1(3) readLive reports absent, unreadable and ok without throwing', t => {
  const cwd = project(t);
  assert.deepEqual(live.readLive(cwd, 'demo'), { state: 'absent' });
  const writer = live.openJournal(cwd, 'demo', 'run-1');
  writer.start({ repairs: 1, tokens: 500 }, 'codex');
  writer.callOpen('Reviewer', 'uncertain');
  const good = readFileSync(journalFile(cwd), 'utf8');
  let found = live.readLive(cwd, 'demo');
  assert.equal(found.state, 'ok');
  assert.equal(found.journal.runId, 'run-1');
  assert.equal(found.journal.calls[0].role, 'Reviewer');
  assert.equal(found.record, null);
  put(recordFile(cwd), { id: 'run-1', command: 'run', pid: 1, host: 'h', startedAt: 1 });
  found = live.readLive(cwd, 'demo');
  assert.deepEqual(found.record, { id: 'run-1', command: 'run' });

  const bad = (label, content) => {
    writeFileSync(journalFile(cwd), content);
    const out = live.readLive(cwd, 'demo');
    assert.deepEqual(out, { state: 'unreadable' }, label);
    assert.doesNotMatch(JSON.stringify(out), /PRIVATE/);
  };
  bad('truncated', good.slice(0, 40));
  bad('oversize', JSON.stringify({ ...JSON.parse(good), pad: 'x'.repeat(70000) }));
  bad('top-level key', JSON.stringify({ ...JSON.parse(good), summary: 'PRIVATE' }));
  const withCall = patch => {
    const data = JSON.parse(good);
    Object.assign(data.calls[0], patch);
    return JSON.stringify(data);
  };
  bad('call key', withCall({ summary: 'PRIVATE' }));
  bad('role enum', withCall({ role: 'PRIVATE' }));
  bad('phase enum', withCall({ phase: 'PRIVATE' }));
  bad('action enum', withCall({ action: 'PRIVATE' }));
  bad('executor enum', withCall({ executor: 'PRIVATE' }));
  bad('token sum', withCall({ tokens: { in: 1, out: 1, total: 3, state: 'reported' } }));
  bad('cached input above input', withCall({ tokens: { in: 1, out: 2, total: 3, cached: 3, state: 'reported' } }));
  bad('token state', withCall({ tokens: { in: null, out: null, total: null, state: 'PRIVATE' } }));
  bad('final enum', JSON.stringify({ ...JSON.parse(good), final: { phase: 'PRIVATE', at: 1 } }));
  bad('version', JSON.stringify({ ...JSON.parse(good), version: 2 }));
  bad('array', '[]');

  rmSync(journalFile(cwd));
  const outside = project(t);
  writeFileSync(join(outside, 'demo.json'), good);
  symlinkSync(join(outside, 'demo.json'), journalFile(cwd));
  assert.deepEqual(live.readLive(cwd, 'demo'), { state: 'unreadable' });
  rmSync(journalFile(cwd));
  mkdirSync(journalFile(cwd));
  assert.deepEqual(live.readLive(cwd, 'demo'), { state: 'unreadable' });

  const linked = project(t);
  const target = project(t);
  mkdirSync(join(target, 'factory/events'), { recursive: true });
  writeFileSync(join(target, 'factory/events/demo.json'), good);
  symlinkSync(target, join(linked, '.agents'));
  assert.deepEqual(live.readLive(linked, 'demo'), { state: 'unreadable' });
});

const bookkeeping = (tokens, costMicros, reviewer = 0) => ({
  usage: { tokens, costMicros }, repairs: 0,
  byRole: {
    Architect: { attempts: 1, tokens, costMicros },
    Implementer: { attempts: 0, tokens: 0, costMicros: 0 },
    Reviewer: { attempts: 0, tokens: reviewer, costMicros: 0 },
  },
});

test('1.1(4) budgetView mirrors the allowance arithmetic with literal expectations', t => {
  const limits = { repairs: 2, tokens: 1000, reviewerReserve: { tokens: 300 } };
  const run = bookkeeping(400, 0);
  assert.deepEqual(live.budgetView(limits, run, 'Implementer').tokens, { cap: 1000, used: 400, remaining: 300, state: 'ok' });
  assert.deepEqual(live.budgetView(limits, run, 'Architect').tokens.remaining, 300);
  assert.deepEqual(live.budgetView(limits, run, 'Reviewer').tokens, { cap: 1000, used: 400, remaining: 600, state: 'ok' });
  assert.deepEqual(live.budgetView(limits, bookkeeping(400, 0, 100), 'Implementer').tokens.remaining, 400);

  const capped = { repairs: 2, tokens: 1000, roles: { Implementer: { tokens: 100 } } };
  const spent = bookkeeping(400, 0);
  spent.byRole.Implementer.tokens = 30;
  assert.deepEqual(live.budgetView(capped, spent, 'Implementer').tokens, { cap: 100, used: 30, remaining: 70, state: 'ok' });
  assert.deepEqual(live.budgetView(capped, spent, 'Reviewer').tokens, { cap: 1000, used: 400, remaining: 600, state: 'ok' });

  const cost = { repairs: 0, costMicros: 50 };
  assert.deepEqual(live.budgetView(cost, bookkeeping(5, null), 'Implementer').costMicros,
    { cap: 50, used: null, remaining: null, state: 'unknown' });
  assert.deepEqual(live.budgetView(cost, bookkeeping(5, 20), 'Implementer').costMicros,
    { cap: 50, used: 20, remaining: 30, state: 'ok' });

  assert.deepEqual(live.budgetView({ repairs: 0, tokens: 400 }, run, 'Implementer').tokens,
    { cap: 400, used: 400, remaining: 0, state: 'exhausted' });
  assert.deepEqual(live.budgetView({ repairs: 0 }, run, 'Implementer').tokens,
    { cap: null, used: null, remaining: null, state: 'unlimited' });
  assert.deepEqual(live.budgetView({ repairs: 0 }, run, 'Implementer').costMicros,
    { cap: null, used: null, remaining: null, state: 'unlimited' });

  assert.deepEqual(live.budgetView({ repairs: 2 }, { ...run, repairs: 1 }, 'Implementer').repairs, { cap: 2, used: 1, remaining: 1 });
  assert.deepEqual(live.budgetView({ repairs: 2, tokens: 10 }, null, 'Implementer').tokens,
    { cap: 10, used: null, remaining: null, state: 'unknown' });
  assert.deepEqual(live.budgetView({ repairs: 2 }, null, 'Implementer').repairs, { cap: 2, used: null, remaining: null });
});

test('1.1(5) liveView shows only what is proven and everything else as unknown', t => {
  const proven = view();
  assert.match(text(proven), /^Live demo: Implementer \| executor: codex \| phase: uncertain \| action: waiting-result/);
  assert.match(text(proven), /state: running/);
  assert.match(text(proven), /duration: 3m12s/);
  assert.match(text(proven), /last event: 3m12s ago/);
  assert.match(text(proven), /tokens in\/out\/total: awaiting data/);
  assert.match(text(proven), /budget tokens: 380000 left before this call \(call spend pending\)/);
  assert.equal(proven.data.running, true);
  assert.equal(proven.data.call.durationMs, 192000);
  assert.deepEqual(proven.data.budget.tokens, { cap: 500000, used: 120000, remaining: 380000, state: 'ok' });

  const stamp = new Date(NOW - 192000).toISOString();
  const cases = {
    'call not alive': { call: 'orphaned' },
    'call gone': { call: 'gone' },
    'call unproven': { call: 'unproven' },
    'other run id': { live: { state: 'ok', journal: journal(), record: { id: 'other', command: 'run' } } },
    'verify record': { live: { state: 'ok', journal: journal(), record: { id: 'run-1', command: 'verify' } } },
    'no record': { live: { state: 'ok', journal: journal(), record: null } },
  };
  for (const [label, over] of Object.entries(cases)) {
    const shown = view(over);
    assert.match(text(shown), /unknown \(no live proof\)/, label);
    assert.doesNotMatch(text(shown), /awaiting data|running/, label);
    assert.match(text(shown), new RegExp(stamp.replaceAll('.', '\\.') + ' \\(stale\\)'), label);
    assert.equal(shown.data.running, 'unknown', label);
    assert.equal(shown.data.call.durationMs, null, label);
    assert.equal(shown.data.call.sinceLastEventMs, null, label);
    assert.equal(shown.data.call.tokens.state, 'pending', label);
  }

  const closed = (tokens, over = {}) => view({
    live: { state: 'ok', journal: journal({ calls: [call({ endedAt: NOW - 1000, action: 'result-recorded', tokens, ...over })] }), record: null },
    call: 'gone',
  });
  const absent = closed({ in: null, out: null, total: null, state: 'absent' });
  assert.match(text(absent), /not reported by executor/);
  assert.equal(absent.data.running, false);
  assert.equal(absent.data.call.durationMs, 191000);
  const total = closed({ in: null, out: null, total: 9, state: 'reported' });
  assert.match(text(total), /total 9/);
  assert.match(text(total), /not reported/);
  assert.doesNotMatch(text(total), /awaiting data/);
  const split = closed({ in: 4, out: 5, total: 9, state: 'reported' });
  assert.match(text(split), /4/);
  assert.match(text(split), /5/);
  assert.match(text(split), /9/);
  assert.match(text(closed({ in: 4, out: 5, total: 9, cached: 3, state: 'reported' })), /4\/5\/9 \(cached input: 3\)/);
  assert.match(text(closed({ in: null, out: null, total: null, state: 'unknown' })), /unknown \(result not recorded\)/);

  const done = { action: 'result-recorded', endedAt: NOW - 5000, tokens: { in: null, out: null, total: 9, state: 'reported' } };
  const checking = over => view({
    live: { state: 'ok', journal: journal({
      calls: [call({ role: 'Architect', ...done })],
      check: { action: 'plan-check', startedAt: NOW - 4000, lastEventAt: NOW - 4000, endedAt: null }, ...over,
    }), record: proof },
    call: 'alive',
  });
  assert.match(text(checking()), /plan-check running/);
  assert.equal(checking().data.check.endedAt, null);
  assert.equal(checking().data.call.endedAt, NOW - 5000);
  const unproven = view({
    live: { state: 'ok', journal: journal({
      calls: [call({ role: 'Architect', ...done })],
      check: { action: 'plan-check', startedAt: NOW - 4000, lastEventAt: NOW - 4000, endedAt: null },
    }), record: proof },
    call: 'orphaned',
  });
  assert.doesNotMatch(text(unproven), /plan-check running/);
  assert.match(text(unproven), /unknown \(no live proof\)/);

  const future = view({ live: { state: 'ok', journal: journal({ calls: [call({ startedAt: NOW + 5000, lastEventAt: NOW + 5000 })] }), record: proof } });
  assert.equal(future.data.call.durationMs, null);
  assert.match(text(future), /duration: unknown/);

  const none = live.liveView({ live: { state: 'absent' }, run: null, call: 'gone', now: NOW, name: 'demo' });
  assert.match(text(none), /monitoring: no data/);
  assert.deepEqual(none.data, { state: 'absent' });
  const broken = live.liveView({ live: { state: 'unreadable' }, run: null, call: 'gone', now: NOW, name: 'demo' });
  assert.match(text(broken), /monitoring: unknown \(journal unreadable\)/);
  assert.deepEqual(broken.data, { state: 'unreadable' });

  const unreadableRun = view({ run: null });
  assert.equal(unreadableRun.data.budget.tokens.state, 'unknown');
  assert.match(text(unreadableRun), /awaiting data/);

  assert.deepEqual(keys(proven.data), ['budget', 'call', 'check', 'final', 'running', 'state']);
  assert.deepEqual(keys(proven.data.call), ['action', 'durationMs', 'endedAt', 'executor', 'lastEventAt', 'phase', 'role', 'sinceLastEventMs', 'startedAt', 'tokens']);
  assert.deepEqual(keys(proven.data.call.tokens), ['in', 'out', 'state', 'total']);
  assert.deepEqual(keys(proven.data.budget), ['costMicros', 'repairs', 'tokens']);
  assert.deepEqual(proven.data.budget.costMicros, { cap: null, used: null, remaining: null, state: 'unlimited' });
  assert.deepEqual(proven.data.budget.repairs, { cap: 2, used: 0, remaining: 2 });
  assert.equal(proven.data.state, 'ok');
  assert.equal(proven.data.check, null);
  assert.equal(proven.data.final, null);
  assert.doesNotMatch(JSON.stringify(proven.data), /run-1/);
});

test('1.1(6) no private text reaches the journal, the lines or the data', t => {
  const cwd = project(t);
  const adapter = '/home/PRIVATE/sk-abc123-adapter.mjs';
  const label = live.executorLabel(adapter);
  assert.equal(label, 'adapter');
  const writer = live.openJournal(cwd, 'demo', 'run-1');
  writer.start({ repairs: 1, tokens: 1000 }, label);
  writer.callOpen('Architect', 'uncertain');
  writer.callClosed({ total: 9, in: 4, out: 5 });
  writer.checkOpen();
  writer.checkClosed();
  writer.callOpen('Implementer', 'uncertain');
  const file = readFileSync(journalFile(cwd), 'utf8');
  const found = live.readLive(cwd, 'demo');
  const shown = live.liveView({
    live: { ...found, record: proof },
    run: { ...RUN, previous: 'PRIVATE previous', reserved: 'Implementer', identity: 'ticket:PRIVATE', summary: 'PRIVATE summary', plan: { digest: 'PRIVATE' } },
    call: 'alive', now: Date.now(), name: 'demo',
  });
  for (const output of [file, text(shown), JSON.stringify(shown.data), JSON.stringify(found)]) {
    assert.doesNotMatch(output, /PRIVATE|sk-abc123|\/home\//);
  }
  assert.equal(shown.data.call.executor, 'adapter');
  assert.match(text(shown), /executor: adapter/);
});

test('phase summaries survive absent journals and budgets without implying live proof or charging unused calls', () => {
  const { roles, rows } = phasePlanFor({ tier: 'Standard', repairs: 1, tokens: 100,
    executors: { Implementer: 'codex', Reviewer: 'codex' } }, { source: 'bundled' });
  const states = ['charged', 'unknown', 'unused', 'unused'];
  const codexEstimate = {
    roles, estimatedMicros: null, source: 'bundled', byModel: {
      'gpt-6.1-terra': { calls: 1, tokens: 7, estimatedMicros: 14 },
      'gpt-6.2-sol': { calls: 1, tokens: null, estimatedMicros: null },
    },
    phases: rows.map((row, index) => ({ ...row, state: states[index], calls: index < 2 ? 1 : 0,
      estimatedMicros: index === 0 ? 14 : null })),
  };
  for (const state of ['absent', 'unreadable']) {
    const shown = view({ live: { state }, run: null, codexEstimate });
    assert.deepEqual(shown.data, { state, codexEstimate });
    assert.match(text(shown), /Codex implementation \(Implementer\).*gpt-6\.1-terra.*reasoning: medium.*forecast per call: \$0\.000091.*charged \$0\.000014/);
    assert.match(text(shown), /Codex review .*gpt-6\.2-sol.*reasoning: high.*incurred estimate: unknown/);
    assert.match(text(shown), /Codex fix .*calls: 0\/1.*incurred estimate: unused/);
    assert.doesNotMatch(text(shown), /unused \$|unknown \$|running/);
    for (const row of rows) assert.ok(text(shown).includes(row.reason));
  }
  const untrusted = view({ run: { ...RUN, codexEstimate: { phases: [{ model: 'PRIVATE' }] } } });
  assert.doesNotMatch(JSON.stringify(untrusted), /PRIVATE/);
});

test('1.1(7) reading and viewing never write', t => {
  const cwd = project(t);
  const writer = live.openJournal(cwd, 'demo', 'run-1');
  writer.start({ repairs: 1 }, 'codex');
  writer.callOpen('Implementer', 'uncertain');
  put(recordFile(cwd), { id: 'run-1', command: 'run', pid: process.pid, host: 'h', startedAt: 1 });
  const before = tree(cwd);
  for (let i = 0; i < 3; i++) {
    const found = live.readLive(cwd, 'demo');
    live.liveView({ live: found, run: RUN, call: 'alive', now: Date.now(), name: 'demo' });
    live.readLive(cwd, 'missing');
  }
  assert.deepEqual(tree(cwd), before);
  const empty = project(t);
  const untouched = tree(empty);
  live.readLive(empty, 'demo');
  assert.deepEqual(tree(empty), untouched);
});

test('future-clock makes an open call or check unknown even with a matching live run', () => {
  const future = NOW + 5000;
  for (const times of [
    { startedAt: future, lastEventAt: NOW },
    { startedAt: NOW - 1000, lastEventAt: future },
    { startedAt: future, lastEventAt: future },
  ]) {
    const open = {
      call: journal({ calls: [call(times)] }),
      check: journal({ calls: [], check: { action: 'plan-check', ...times, endedAt: null } }),
    };
    for (const [kind, data] of Object.entries(open)) {
      const label = kind + ' ' + JSON.stringify(times);
      const shown = view({ live: { state: 'ok', journal: data, record: proof } });
      assert.equal(shown.data.running, 'unknown', label);
      assert.match(text(shown), /unknown \(no live proof\)/, label);
      assert.doesNotMatch(text(shown), /awaiting data|running/, label);
      if (kind === 'call') {
        assert.equal(shown.data.call.durationMs, null, label);
        assert.equal(shown.data.call.sinceLastEventMs, null, label);
        assert.match(text(shown), /duration: unknown/, label);
      }
    }
  }
});

test('dir-mode tightens an existing events directory without changing a symlink target', t => {
  const cwd = project(t);
  const dir = join(cwd, '.agents/factory/events');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o755);
  live.openJournal(cwd, 'demo', 'run-1').start({ repairs: 0 }, 'adapter');
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(journalFile(cwd)).mode & 0o777, 0o600);

  const linked = project(t);
  const target = project(t);
  chmodSync(target, 0o755);
  put(join(target, 'demo.json'), 'original');
  const before = tree(target);
  mkdirSync(join(linked, '.agents/factory'), { recursive: true });
  symlinkSync(target, join(linked, '.agents/factory/events'));
  live.openJournal(linked, 'demo', 'run-2').start({ repairs: 0 }, 'adapter');
  assert.equal(statSync(target).mode & 0o777, 0o755);
  assert.deepEqual(tree(target), before);
});

test('task language changes live prose and leaves event and budget data unchanged', () => {
  for (const call of ['alive', 'unknown']) {
    const options = { call, taskBudget: { state: 'unavailable' } };
    const pl = view({ ...options, language: 'pl' });
    assert.deepEqual(pl.data, view(options).data);
    assert.match(text(pl), /Na żywo demo: Implementer .*wykonawca: codex/);
    assert.match(text(pl), /budżet zadania niedostępny/);
    assert.doesNotMatch(text(pl), /no live proof|awaiting data|budget tokens/);
  }
});

test('localized retries and projection changes stay outside the journal', t => {
  const cwd = project(t);
  const writer = live.openJournal(cwd, 'demo', 'run-1');
  const lines = [];
  writer.observe(line => lines.push(line), 'uk');
  writer.start({ repairs: 2 }, 'codex');
  const forecast = { spentMicros: 220, baseMicros: 5000000, retryMicros: 6000000, baseRisk: false, retryRisk: true, source: 'history' };
  writer.projection(forecast);
  writer.projection(forecast);
  writer.callOpen('Implementer', 'uncertain', 'codex', { attempt: 2 });
  writer.callUnknown();
  writer.finish('uncertain');
  assert.equal(lines.length, 4);
  assert.match(lines[0], /0\.000220.*5\.000000.*6\.000000 \(вище стелі\)/);
  assert.match(lines[1], /Реалізація.*повтор.*спроба 2.*виконується/);
  assert.match(lines[2], /результат не записано/);
  assert.match(lines[3], /Не вдалося/);
  const { journal } = live.readLive(cwd, 'demo');
  assert.deepEqual(keys(journal), TOP_KEYS);
  assert.deepEqual(keys(journal.calls[0]), CALL_KEYS);
  assert.doesNotMatch(JSON.stringify(journal), /повтор|6000000/);
});

test('a budget-only task shows its repairs without a cap in the journal, the budget line and the Codex rows', t => {
  const cwd = project(t);
  const writer = live.openJournal(cwd, 'demo', 'run-1');
  writer.start({ repairs: null, costMicros: 10000000 }, 'codex');
  const stored = live.readLive(cwd, 'demo');
  assert.equal(stored.state, 'ok');
  assert.deepEqual(stored.journal.limits, { repairs: null, costMicros: 10000000 });
  assert.deepEqual(live.budgetView({ repairs: null }, { ...RUN, repairs: 7 }, 'Implementer').repairs, { cap: null, used: 7, remaining: null });
  assert.deepEqual(live.budgetView({ repairs: null }, null, 'Implementer').repairs, { cap: null, used: null, remaining: null });
  const meter = (cap, used) => ({ cap, used, remaining: cap === null ? null : cap - used });
  const taskBudget = { state: 'recorded', tokens: meter(1000, 10), timeMs: meter(5000, 20),
    repairs: { cap: null, forecast: 1, used: 7, remaining: null }, verify: meter(2, 1) };
  const shown = view({ live: { state: 'ok', journal: journal({ limits: { repairs: null } }), record: proof },
    run: { ...RUN, repairs: 7, limits: { repairs: null } }, taskBudget });
  const line = shown.lines.find(l => l.includes('verify:'));
  assert.match(line, /repairs: 7 used \|/);
  assert.doesNotMatch(line, /repairs: 7\/|null/);
  assert.match(line, /verify: 1\/2 used, 1 left/);
  assert.doesNotMatch(text(shown), /repairs: \d+ left|4503599627/);
  const { rows } = phasePlanFor({ tier: 'Standard', repairs: 1, tokens: 100, executors: { Implementer: 'codex' } }, { source: 'bundled' });
  const phases = rows.map(row => ({ ...row, occurrences: row.phase === 'fix' ? null : row.occurrences, state: 'unused', calls: 0, estimatedMicros: null }));
  const lines = live.codexLines({ phases });
  assert.match(lines.find(l => l.startsWith('Codex fix')), /calls: 0 \|/);
  assert.match(lines.find(l => l.startsWith('Codex implementation')), /calls: 0\/1 \|/);
});

test('an unlimited USD ceiling shows the spend without the sentinel cap and prints no cost balance', () => {
  const limits = { repairs: null, costMicros: 2 ** 52, initialCostMicros: 1000000 };
  const view = live.budgetView(limits, { usage: { tokens: 10, costMicros: 30000000 }, byRole: {}, repairs: 2 }, 'Implementer');
  assert.deepEqual(view.costMicros, { cap: null, used: 30000000, remaining: null, state: 'unlimited' });
  assert.deepEqual(live.budgetView(limits, null, 'Implementer').costMicros, { cap: null, used: null, remaining: null, state: 'unlimited' });
  assert.doesNotMatch(JSON.stringify(view), /4503599627/);
});

test('a spend notice is one progress line in the task language, only for the three thresholds', t => {
  const cwd = project(t);
  for (const [language, expected] of [['en', 'Spend reached $25; the task has no ceiling and continues'],
    ['uk', 'Витрати досягли $25; стелі немає, задача триває']]) {
    const lines = [];
    const journal = live.openJournal(cwd, 'demo', 'notices-' + language);
    journal.observe(line => lines.push(line), language);
    journal.start({ repairs: null, costMicros: 2 ** 52, initialCostMicros: 1000000 }, 'claude');
    for (const usd of [25, 30, '50', null]) journal.spendNotice(usd);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].endsWith(expected), lines[0]);
  }
  // Without an observer (no --progress) nothing is sent and nothing breaks.
  assert.equal(live.openJournal(cwd, 'demo', 'silent').spendNotice(100), undefined);
});
