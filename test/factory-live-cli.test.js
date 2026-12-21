import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgents } from '../scripts/factory-agents.mjs';
import { statusReply } from './fixtures/factory-auth.js';
import { installFastNpx } from './fixtures/fast-npx.js';
import { phaseCharge, phasePlanFor, phaseRow } from '../scripts/factory-phase-models.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const entry = join(root, 'bin/agent-orchestrator.js');
const hasProc = existsSync('/proc/self/stat');
const needProc = hasProc ? false : 'needs /proc to prove a live process';
const sleep = ms => new Promise(done => setTimeout(done, ms));
// A timer that loses a race must not keep the process alive: two ref'd sleeps (60 s and 30 s) held this file open for a
// minute after its last test.
const capped = (promise, ms, value) => Promise.race([promise, new Promise(done => setTimeout(done, ms, value).unref())]);
const kit = (cwd, ...args) => spawnSync(process.execPath, [entry, 'factory', ...args], { cwd, encoding: 'utf8', timeout: 30000 });
const green = () => ({ status: 0, stdout: JSON.stringify({ pass: true, errors: [], warnings: [] }), stderr: '' });

async function waitFor(check, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw Error('Timed out waiting for a condition');
    await sleep(50);
  }
}

function identity(pid) {
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() + ':' + fields[19];
}

function idler(t) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  return child;
}

function tree(base) {
  const out = [];
  const walk = dir => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const info = lstatSync(path);
      if (info.isDirectory()) {
        out.push([path, 'dir', info.mtimeMs]);
        walk(path);
      } else {
        out.push([path, info.isSymbolicLink() ? 'link' : readFileSync(path, 'utf8'), info.mtimeMs]);
      }
    }
  };
  walk(base);
  return out;
}

function fixture(t, { limits = { repairs: 1 }, behavior = '' } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'live-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q'], { cwd });
  writeFileSync(join(cwd, '.gitignore'), '.agents/factory/\n');
  const adapter = join(cwd, 'adapter.mjs');
  const config = join(cwd, 'limits.json');
  const ticket = join(cwd, 'ticket.json');
  writeFileSync(ticket, JSON.stringify({
    ticket: 'PRIVATE ticket', files: 1, quick: false, local: true, knownCheck: true, highRisk: false,
  }));
  const intake = kit(cwd, 'intake', 'demo', ticket);
  assert.equal(intake.status, 0, intake.stderr);
  writeFileSync(config, JSON.stringify(limits));
  writeFileSync(adapter, `${statusReply.adapter}
    import fs from 'node:fs';
    const req = JSON.parse(fs.readFileSync(0, 'utf8'));
    const reply = { agent: req.role, summary: 'PRIVATE ' + req.role, tokens: 3, costMicros: 5, inputTokens: 1, outputTokens: 2 };
    if (req.role === 'Reviewer') reply.verdict = 'APPROVE';
    ${behavior}
    console.log(JSON.stringify(reply));
  `);
  const workflowFile = join(cwd, '.agents/factory/workflows/demo.json');
  const start = () => {
    const current = JSON.parse(readFileSync(workflowFile, 'utf8'));
    writeFileSync(workflowFile, JSON.stringify({ ...current, phase: 'apply', run: { digest: 'approved', startedAt: 1 } }));
    return { phase: 'apply' };
  };
  const invoke = (opts = {}) => runAgents(['run', 'demo', adapter, config], { cwd, checkPlan: green, start, ...opts });
  return {
    cwd, adapter, config, invoke,
    journalPath: join(cwd, '.agents/factory/events/demo.json'),
    recordPath: join(cwd, '.agents/factory/running/demo.json'),
    checkpoint: () => JSON.parse(readFileSync(join(cwd, '.agents/factory/agents/demo.json'), 'utf8')),
  };
}

const journalOf = f => JSON.parse(readFileSync(f.journalPath, 'utf8'));
const recordOf = f => JSON.parse(readFileSync(f.recordPath, 'utf8'));
const liveLines = out => out.split('\n').filter(line => line.startsWith('Live demo:'));
const callLines = out => liveLines(out).filter(line => /^Live demo: (Architect|Implementer|Reviewer)/.test(line));

function keysOf(value, found = new Set()) {
  if (Array.isArray(value)) value.forEach(item => keysOf(item, found));
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      keysOf(inner, found);
    }
  }
  return found;
}

const VALID = {
  version: 1, runId: 'r1', limits: { repairs: 1 }, check: null, final: null,
  calls: [{
    seq: 1, role: 'Architect', executor: 'adapter', phase: 'uncertain', action: 'result-recorded',
    startedAt: 1, lastEventAt: 2, endedAt: 2, tokens: { in: null, out: null, total: 3, state: 'reported' },
  }],
};
const pendingCall = (over = {}) => ({
  seq: 1, role: 'Implementer', executor: 'adapter', phase: 'uncertain', action: 'waiting-result',
  startedAt: Date.now(), lastEventAt: Date.now(), endedAt: null,
  tokens: { in: null, out: null, total: null, state: 'pending' }, ...over,
});

function writeJournal(f, value) {
  mkdirSync(join(f.cwd, '.agents/factory/events'), { recursive: true });
  writeFileSync(f.journalPath, typeof value === 'string' ? value : JSON.stringify(value));
}

function writeRecord(f, mark) {
  mkdirSync(join(f.cwd, '.agents/factory/running'), { recursive: true });
  writeFileSync(f.recordPath, JSON.stringify({ host: hostname(), startedAt: 1, ...mark }));
}

test('1.2(1) a run leaves a journal bound to its record with reported tokens', t => {
  const f = fixture(t);
  const first = f.invoke();
  assert.equal(first.phase, 'review');
  let data = journalOf(f);
  assert.deepEqual(data.calls.map(c => c.role), ['Architect']);
  assert.equal(data.runId, recordOf(f).id);
  assert.equal(data.final.phase, first.phase);

  const second = f.invoke();
  assert.equal(second.phase, 'verify');
  data = journalOf(f);
  assert.deepEqual(data.calls.map(c => c.role), ['Implementer', 'Reviewer']);
  for (const entry of data.calls) {
    assert.deepEqual(entry.tokens, { in: 1, out: 2, total: 3, state: 'reported' });
    assert.equal(entry.action, 'result-recorded');
    assert.equal(typeof entry.endedAt, 'number');
    assert.equal(entry.executor, 'adapter');
  }
  assert.equal(data.runId, recordOf(f).id);
  assert.equal(data.final.phase, second.phase);
  assert.equal(data.limits.repairs, 1);
  const found = keysOf(data);
  for (const key of ['summary', 'previous', 'identity']) assert.ok(!found.has(key), key);
  assert.doesNotMatch(readFileSync(f.journalPath, 'utf8'), /PRIVATE/);
});

test('1.2(2) status --live shows a call in flight and never writes', { skip: needProc }, async t => {
  const f = fixture(t, { behavior: `
    fs.writeFileSync('ready', '1');
    while (!fs.existsSync('signal')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  ` });
  const child = spawn(process.execPath, [entry, 'factory', 'run', 'demo', '--adapter', f.adapter, '--limits', f.config],
    { cwd: f.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let seen = '';
  child.stdout.on('data', chunk => { seen += chunk; });
  child.stderr.on('data', chunk => { seen += chunk; });
  const closed = new Promise(done => child.on('close', done));
  await waitFor(() => existsSync(join(f.cwd, 'ready')) && existsSync(f.journalPath) && existsSync(f.recordPath));

  const before = tree(f.cwd);
  const text = kit(f.cwd, 'status', 'demo', '--live');
  const json = kit(f.cwd, 'status', 'demo', '--live', '--json');
  assert.deepEqual(tree(f.cwd), before);
  assert.deepEqual([text.status, json.status], [0, 0]);
  assert.match(text.stdout, /waiting-result/);
  assert.match(text.stdout, /Architect/);
  assert.match(text.stdout, /executor: adapter/);
  assert.match(text.stdout, /awaiting data/);
  assert.match(text.stdout, /RUNNING/);
  const report = JSON.parse(json.stdout);
  assert.equal(report.live.running, true);
  assert.equal(report.live.call.role, 'Architect');
  assert.equal(report.live.call.action, 'waiting-result');
  assert.equal(report.live.call.tokens.state, 'pending');
  assert.equal(report.live.call.executor, 'adapter');
  assert.doesNotMatch(text.stdout + text.stderr + json.stdout + json.stderr, /PRIVATE/);
  assert.doesNotMatch(json.stdout, new RegExp(journalOf(f).runId));

  writeFileSync(join(f.cwd, 'signal'), '1');
  const done = await waitFor(() => {
    const out = kit(f.cwd, 'status', 'demo', '--live', '--json');
    const parsed = out.status === 0 ? JSON.parse(out.stdout) : null;
    return parsed?.live?.call?.tokens?.state === 'reported' ? parsed : null;
  });
  assert.deepEqual(done.live.call.tokens, { in: 1, out: 2, total: 3, state: 'reported' });
  await capped(closed, 60000);
  assert.doesNotMatch(seen, /PRIVATE/);
});

test('1.2(3) without --live the output is byte-identical with or without a journal', t => {
  const empty = mkdtempSync(join(tmpdir(), 'live-empty-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const shown = kit(empty, 'status', 'demo');
  assert.equal(shown.status, 0);
  assert.equal(shown.stdout, 'Factory demo: STOPPED (nothing is running) | phase: none | finished: nothing yet'
    + ' | action required: npx agent-orchestrator-kit factory intake demo FILE.json\n');

  const f = fixture(t);
  const plain = [kit(f.cwd, 'status', 'demo'), kit(f.cwd, 'status', 'demo', '--json')];
  writeJournal(f, VALID);
  const after = [kit(f.cwd, 'status', 'demo'), kit(f.cwd, 'status', 'demo', '--json')];
  for (let i = 0; i < 2; i++) {
    assert.equal(plain[i].status, 0);
    assert.equal(after[i].stdout, plain[i].stdout);
    assert.equal(after[i].stderr, plain[i].stderr);
    assert.equal(after[i].status, plain[i].status);
  }
  assert.doesNotMatch(after[0].stdout + after[1].stdout, /Live demo|"live"/);
});

test('1.2(4) watch --live prints on a tuple change and not on duration alone', { skip: needProc }, async t => {
  const f = fixture(t);
  const helper = idler(t);
  const mark = command => ({ id: 'r1', pid: helper.pid, command, proc: identity(helper.pid) });
  writeRecord(f, mark('run'));
  writeJournal(f, { ...VALID, runId: 'r1', calls: [pendingCall()] });
  const child = spawn(process.execPath, [entry, 'factory', 'watch', 'demo', '--live', '--interval', '0.1', '--timeout', '60'],
    { cwd: f.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let out = '';
  child.stdout.on('data', chunk => { out += chunk; });
  const closed = new Promise(done => child.on('close', code => done(code)));

  await waitFor(() => callLines(out).length === 1);
  assert.match(out, /awaiting data/);
  const operator = out.split('\n').filter(line => line.startsWith('Factory demo:'));
  assert.equal(operator.length, 1);

  const shifted = pendingCall({ startedAt: Date.now() - 60000, lastEventAt: Date.now() - 30000 });
  writeJournal(f, { ...VALID, runId: 'r1', calls: [shifted] });
  await sleep(1000);
  assert.equal(callLines(out).length, 1);

  writeJournal(f, {
    ...VALID, runId: 'r1',
    calls: [pendingCall({ action: 'result-recorded', endedAt: Date.now(), tokens: { in: null, out: null, total: 9, state: 'reported' } })],
  });
  await waitFor(() => callLines(out).length === 2);
  assert.match(callLines(out)[1], /total 9/);
  assert.equal(out.split('\n').filter(line => line.startsWith('Factory demo:')).length, 1);
  assert.doesNotMatch(out, /PRIVATE/);

  helper.kill('SIGKILL');
  assert.equal(await capped(closed, 30000, 'timeout'), 0);
});

test('watch --live refreshes for a phase charge alone, without a budget or a changed journal', { skip: needProc }, async t => {
  const f = fixture(t);
  const file = join(f.cwd, '.agents/factory/agents/demo.json');
  const workflow = JSON.parse(readFileSync(join(f.cwd, '.agents/factory/workflows/demo.json')));
  const phasePlan = phasePlanFor({ tier: workflow.tier, assessment: workflow.triage, repairs: 1,
    executors: { Architect: 'grok', Implementer: 'codex', Reviewer: 'claude' } }, { source: 'bundled' });
  const pending = {
    phase: 'uncertain', reserved: 'Implementer', repairs: 0, planningRepairs: 0,
    phasePlan, phaseCalls: [], usage: { tokens: 3, costMicros: 5 }, previous: 'PRIVATE feedback',
    byRole: {
      Architect: { attempts: 1, tokens: 3, costMicros: 5 },
      Implementer: { attempts: 1, tokens: 0, costMicros: 0 },
      Reviewer: { attempts: 0, tokens: 0, costMicros: 0 },
    },
  };
  mkdirSync(join(file, '..'), { recursive: true });
  const save = checkpoint => {
    writeFileSync(file + '.tmp', JSON.stringify(checkpoint));
    renameSync(file + '.tmp', file);
  };
  save(pending);
  const read = () => JSON.parse(kit(f.cwd, 'status', 'demo', '--live', '--json').stdout);
  assert.deepEqual(read().live.codexEstimate.phases.map(row => row.state), ['unknown', 'unused']);
  const helper = idler(t);
  const mark = { id: 'r1', pid: helper.pid, command: 'run', proc: identity(helper.pid) };
  writeRecord(f, mark);
  writeJournal(f, { ...VALID, calls: [pendingCall({ executor: 'codex' })] });
  const before = readFileSync(f.journalPath, 'utf8');
  const child = spawn(process.execPath, [entry, 'factory', 'watch', 'demo', '--live', '--interval', '0.05', '--timeout', '15'],
    { cwd: f.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let out = '';
  child.stdout.on('data', chunk => { out += chunk; });
  const closed = new Promise(done => child.on('close', done));
  await waitFor(() => out.includes('incurred estimate: pending'));
  const charge = phaseCharge(phaseRow(phasePlan, 'Implementer', 1),
    { tokens: 7, inputTokens: 5, cacheReadTokens: 2, outputTokens: 2 });
  const charged = { ...pending, phaseCalls: [charge], usage: { tokens: 10, costMicros: 19 },
    byRole: { ...pending.byRole, Implementer: { attempts: 1, tokens: 7, costMicros: 14 } } };
  save(charged);
  await waitFor(() => out.includes('incurred estimate: charged $0.000014'));
  assert.equal(out.split('\n').filter(line => line.startsWith('Factory demo:')).length, 1);
  assert.equal(readFileSync(f.journalPath, 'utf8'), before);
  assert.doesNotMatch(out, /PRIVATE|Codex architect|Codex review/);
  writeRecord(f, { ...mark, done: true });
  assert.equal(await closed, 0);
  const report = read();
  assert.equal(report.taskBudget, undefined);
  assert.deepEqual(report.live.codexEstimate.roles, ['Implementer']);
  assert.equal(report.live.codexEstimate.estimatedMicros, 14);
  assert.equal(report.agents.usage.costMicros, 19);

  const damaged = structuredClone(charged);
  damaged.phasePlan.rows[0].model = 'claude-PRIVATE';
  damaged.byRole.Architect.sessionId = 'PRIVATE';
  damaged.codexEstimate = { phases: [{ model: 'PRIVATE' }] };
  save(damaged);
  assert.equal(read().live.codexEstimate, undefined);
  assert.doesNotMatch(JSON.stringify(read()) + kit(f.cwd, 'watch', 'demo', '--live').stdout, /PRIVATE|gpt-/);
});

test('1.2(5) a linked or regular events path changes neither output nor target', t => {
  const base = fixture(t);
  const expected = base.invoke();
  for (const kind of ['link', 'file']) {
    const f = fixture(t);
    const outside = mkdtempSync(join(tmpdir(), 'live-out-'));
    t.after(() => rmSync(outside, { recursive: true, force: true }));
    const events = join(f.cwd, '.agents/factory/events');
    if (kind === 'link') {
      symlinkSync(outside, events);
    } else {
      writeFileSync(events, 'plain');
    }
    const output = f.invoke();
    assert.deepEqual(output, expected, kind);
    if (kind === 'link') {
      assert.deepEqual(readdirSync(outside), []);
      assert.ok(lstatSync(events).isSymbolicLink());
    } else {
      assert.equal(readFileSync(events, 'utf8'), 'plain');
    }
    assert.equal(f.checkpoint().phase, 'review');
  }
});

test('1.2(6) a dead call, an open call without proof or a foreign record gives unknown', async t => {
  const f = fixture(t);
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeJournal(f, { ...VALID, runId: 'r1', calls: [pendingCall()] });
  writeRecord(f, { id: 'r1', pid: dead, command: 'run', proc: 'boot:1' });
  const check = (label, out) => {
    assert.equal(out.status, 0, label);
    const lines = liveLines(out.stdout).join('\n');
    assert.match(lines, /unknown \(no live proof\)/, label);
    assert.doesNotMatch(lines, /awaiting data|running/, label);
  };
  check('dead pid', kit(f.cwd, 'status', 'demo', '--live'));
  assert.equal(JSON.parse(kit(f.cwd, 'status', 'demo', '--live', '--json').stdout).live.running, 'unknown');

  if (!hasProc) return;
  const helper = idler(t);
  const proc = identity(helper.pid);
  writeRecord(f, { id: 'v1', pid: helper.pid, command: 'verify', proc });
  check('verify record', kit(f.cwd, 'status', 'demo', '--live'));
  assert.equal(JSON.parse(kit(f.cwd, 'status', 'demo', '--live', '--json').stdout).live.running, 'unknown');
  writeRecord(f, { id: 'other', pid: helper.pid, command: 'run', proc });
  check('other id', kit(f.cwd, 'status', 'demo', '--live'));
  writeRecord(f, { id: 'r1', pid: helper.pid, command: 'run', proc });
  const proven = kit(f.cwd, 'status', 'demo', '--live', '--json');
  assert.equal(JSON.parse(proven.stdout).live.running, true);
});

test('1.2(7a) the next run replaces a broken or foreign journal with a valid one', t => {
  for (const stale of ['{"version":1,"runId"', { ...VALID, runId: 'old-run', calls: [pendingCall({ role: 'Reviewer' })] }]) {
    const f = fixture(t);
    writeJournal(f, stale);
    const output = f.invoke();
    assert.equal(output.phase, 'review');
    const data = journalOf(f);
    assert.equal(data.runId, recordOf(f).id);
    assert.notEqual(data.runId, 'old-run');
    assert.deepEqual(data.calls.map(c => c.role), ['Architect']);
    assert.equal(data.calls[0].tokens.state, 'reported');
    assert.equal(data.final.phase, 'review');
  }
});

test('1.2(7b) an unreadable journal is shown as unknown with exit code 0', t => {
  const f = fixture(t);
  writeJournal(f, '{"version":1,"runId"');
  const shown = kit(f.cwd, 'status', 'demo', '--live');
  assert.equal(shown.status, 0);
  assert.match(shown.stdout, /monitoring: unknown \(journal unreadable\)/);
  const json = kit(f.cwd, 'status', 'demo', '--live', '--json');
  assert.equal(json.status, 0);
  assert.equal(JSON.parse(json.stdout).live.state, 'unreadable');
  const missing = fixture(t);
  const absent = kit(missing.cwd, 'status', 'demo', '--live');
  assert.equal(absent.status, 0);
  assert.match(absent.stdout, /monitoring: no data/);
});

test('1.2(8) a reviewer without a verdict keeps its reported tokens', t => {
  const f = fixture(t, { behavior: "if (req.role === 'Reviewer') delete reply.verdict;" });
  assert.equal(f.invoke().phase, 'review');
  const output = f.invoke();
  assert.equal(output.phase, 'uncertain');
  const reviewer = journalOf(f).calls.find(c => c.role === 'Reviewer');
  assert.equal(reviewer.tokens.state, 'reported');
  assert.equal(reviewer.tokens.total, f.checkpoint().byRole.Reviewer.tokens);
  assert.equal(reviewer.tokens.total, 3);
  assert.equal(typeof reviewer.endedAt, 'number');
  assert.equal(journalOf(f).final.phase, 'uncertain');
});

test('1.2(9) the plan check is shown separately while the architect call is closed', { skip: needProc }, t => {
  const f = fixture(t);
  const shots = [];
  const output = f.invoke({
    checkPlan() {
      shots.push(kit(f.cwd, 'status', 'demo', '--live'), kit(f.cwd, 'status', 'demo', '--live', '--json'));
      return green();
    },
  });
  assert.equal(output.phase, 'review');
  assert.equal(shots.length, 2);
  const [text, json] = shots;
  assert.equal(text.status, 0);
  assert.match(text.stdout, /plan-check running/);
  assert.match(text.stdout, /Architect/);
  const report = JSON.parse(json.stdout);
  assert.equal(report.live.running, true);
  assert.equal(report.live.check.endedAt, null);
  assert.equal(typeof report.live.call.endedAt, 'number');
  assert.deepEqual(report.live.call.tokens, { in: 1, out: 2, total: 3, state: 'reported' });
  assert.doesNotMatch(text.stdout + json.stdout, /PRIVATE/);
  const data = journalOf(f);
  assert.equal(typeof data.check.endedAt, 'number');
});

test('1.2(10) a hold before the run gives a held journal with no open call', t => {
  const f = fixture(t);
  const paused = kit(f.cwd, 'pause', 'demo');
  assert.equal(paused.status, 0, paused.stderr);
  const output = f.invoke();
  assert.equal(output.phase, 'held');
  const data = journalOf(f);
  assert.equal(data.final.phase, 'held');
  assert.ok(data.calls.every(c => c.endedAt !== null));
  assert.equal(data.runId, recordOf(f).id);
  assert.equal(existsSync(join(f.cwd, 'calls')), false);
});

test('limit-binding keeps the original journal and balance after rejecting new manual limits', t => {
  const f = fixture(t, { limits: { repairs: 1, tokens: 100 } });
  assert.equal(f.invoke().phase, 'review');
  const checkpoint = f.checkpoint();
  const original = journalOf(f);
  assert.equal(checkpoint.usage.tokens, 3);
  assert.equal(original.limits.tokens, 100);

  writeFileSync(f.config, JSON.stringify({ repairs: 1, tokens: 1000 }));
  assert.throws(() => f.invoke(), /Binding changed/);
  assert.deepEqual(f.checkpoint(), checkpoint);
  assert.deepEqual(journalOf(f), original);

  const text = kit(f.cwd, 'status', 'demo', '--live');
  const json = kit(f.cwd, 'status', 'demo', '--live', '--json');
  assert.equal(text.status, 0, text.stderr);
  assert.equal(json.status, 0, json.stderr);
  assert.match(text.stdout, /budget tokens: 97 left/);
  assert.deepEqual(JSON.parse(json.stdout).live.budget.tokens, { cap: 100, used: 3, remaining: 97, state: 'ok' });
});

test('recheck opens and closes a separate plan check after a hold during failed validation', t => {
  const f = fixture(t);
  let paused;
  const first = f.invoke({
    checkPlan() {
      paused = kit(f.cwd, 'pause', 'demo');
      return { status: 1, stdout: JSON.stringify({ pass: false, errors: ['repair'] }) };
    },
  });
  assert.equal(paused.status, 0, paused.stderr);
  assert.equal(first.phase, 'held');
  assert.equal(f.checkpoint().phase, 'planning');
  assert.equal(typeof journalOf(f).check.endedAt, 'number');

  const resumed = kit(f.cwd, 'resume', 'demo');
  assert.equal(resumed.status, 0, resumed.stderr);
  let during;
  const second = f.invoke({
    checkPlan() {
      during = journalOf(f);
      return green();
    },
  });

  assert.equal(second.phase, 'review');
  assert.ok(during.calls.every(c => c.endedAt !== null));
  assert.equal(during.check?.action, 'plan-check');
  assert.equal(typeof during.check.startedAt, 'number');
  assert.equal(typeof during.check.lastEventAt, 'number');
  assert.equal(during.check.endedAt, null);
  const after = journalOf(f);
  assert.equal(after.runId, during.runId);
  assert.equal(after.check.startedAt, during.check.startedAt);
  assert.equal(typeof after.check.endedAt, 'number');
});

function progressProject(t) {
  const home = mkdtempSync(join(tmpdir(), 'progress-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, 'project');
  const bin = join(home, 'node_modules/.bin');
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(cwd, '.agents'), { recursive: true });
  for (const tool of ['sh', 'git']) {
    symlinkSync(process.env.PATH.split(':').map(dir => join(dir, tool)).find(existsSync), join(bin, tool));
  }
  symlinkSync(process.execPath, join(bin, 'node'));
  symlinkSync(join(root, 'node_modules/.bin/openspec'), join(bin, 'openspec'));
  installFastNpx(bin);
  writeFileSync(join(bin, 'claude'), '#!' + process.execPath + '\n' + statusReply.claude + `
    const fs = require('node:fs');
    const req = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\\n').pop());
    const put = (file, data) => fs.writeFileSync(req.changeDir + '/' + file, data);
    const step = req.operation ?? req.role;
    if (step === 'Quick') {
      fs.mkdirSync(req.changeDir, { recursive: true });
      put('tasks.md', '- [x] 1.1 Greeting');
    }
    if (step === 'plan') {
      fs.mkdirSync(req.changeDir + '/specs/demo', { recursive: true });
      put('proposal.md', '## Why\\nGreet users.\\n## What Changes\\nPrint hello.\\n## Capabilities\\nGreeting.\\n## Impact\\nCLI.\\n## Non-goals\\nFlags.\\n## Acceptance criteria\\nPrint hello.');
      put('design.md', 'One greeting.');
      put('specs/demo/spec.md', '## ADDED Requirements\\n### Requirement: Greeting\\nThe CLI SHALL print hello.\\n#### Scenario: Default\\n- **WHEN** invoked\\n- **THEN** hello appears\\n');
      put('tasks.md', '- [ ] 1.1 Greeting\\n  Files: hello.js\\n  Do: Print hello.\\n  Done-when: Output is hello.\\n'
        + '- [ ] 1.2 [factory-verify] Verify\\n  Files: hello.js\\n  Do: Run node hello.js.\\n  Done-when: Exit code is zero.\\n');
    }
    if (step === 'implement') {
      fs.writeFileSync('../waiting', '');
      for (let i = 0; i < 400 && !fs.existsSync('../release'); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      if (fs.existsSync('../fail')) process.exit(5);
      fs.writeFileSync('hello.js', 'console.log("hello");');
      put('tasks.md', fs.readFileSync(req.changeDir + '/tasks.md', 'utf8').replace('[ ]', '[x]'));
    }
    const summary = step === 'spec-review' ? '1.1 | ✓ | greeting\\n1.2 | ✓ | verify' : 'PRIVATE response';
    const verdict = req.role === 'Reviewer' ? 'APPROVE' : undefined;
    console.log(JSON.stringify({ type: 'result', is_error: false, session_id: step,
      usage: { total_tokens: 12 }, total_cost_usd: 0.01, result: JSON.stringify({ summary, verdict }) }));
  `, { mode: 0o700 });
  writeFileSync(join(cwd, '.agents/orchestrator.yaml'), 'verifier:\n  test_command: node hello.js\n');
  writeFileSync(join(cwd, 'hello.js'), '');
  const env = { PATH: bin, HOME: home, npm_config_offline: 'true', DO_NOT_TRACK: '1', OPENSPEC_TELEMETRY: '0', GIT_CONFIG_NOSYSTEM: '1' };
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture']]) {
    assert.equal(spawnSync('git', args, { cwd, env }).status, 0);
  }
  const prompt = [entry, 'factory', 'prompt', '--json'];
  const sync = (input, ...args) => spawnSync(process.execPath, [...prompt, ...args], {
    cwd, env, input: JSON.stringify(input), encoding: 'utf8', timeout: 60000,
  });
  function preview(tier, ...args) {
    const result = sync({ name: 'demo', description: tier === 'Quick' ? 'Fix typo' : 'Add a PRIVATE greeting', answers: { mode: 'auto', tier } }, ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    const plan = JSON.parse(result.stdout);
    assert.equal(plan.preview.tier, tier);
    return { ...plan.request, confirm: plan.confirmation };
  }
  return { cwd, env, home, prompt, sync, preview };
}

for (const tier of ['Standard', 'Strict']) test('progress-before-exit: ' + tier, async t => {
  const { cwd, env, home, prompt, sync, preview } = progressProject(t);
  const confirmed = preview(tier);
  const child = spawn(process.execPath, [...prompt, '--progress'], { cwd, env, timeout: 60000 });
  t.after(() => child.kill());
  let err = '', out = '';
  child.stderr.on('data', chunk => { err += chunk; });
  child.stdout.on('data', chunk => { out += chunk; });
  const done = new Promise(resolve => child.on('close', resolve));
  child.stdin.end(JSON.stringify(confirmed));
  await waitFor(() => child.exitCode !== null || existsSync(join(home, 'waiting')));
  assert.equal(child.exitCode, null, err + out);
  assert.match(err, /Planning.*Plan review.*Implementation.*attempt 1/s);
  assert.equal(out, '');
  assert.equal(kit(cwd, 'pause', 'demo').status, 0);
  writeFileSync(join(home, 'release'), '');
  assert.equal(await done, 1);
  assert.equal(JSON.parse(out).phase, 'held');
  assert.match(err, /paused/);
  assert.doesNotMatch(err, /PRIVATE|hello\.js|greeting/);
  assert.equal(kit(cwd, 'resume', 'demo').status, 0);
  const resumed = sync(undefined, '--progress', '--continue', 'demo');
  assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
  assert.equal(JSON.parse(resumed.stdout).phase, 'human-pr');
  assert.match(resumed.stderr, /Code review.*Verification.*finished/s);
});

test('progress is silent for preview and Quick', t => {
  const { preview, sync } = progressProject(t);
  const quick = sync(preview('Quick', '--progress'), '--progress');
  assert.equal(quick.status, 0, quick.stderr);
  assert.equal(quick.stderr, '');
  assert.equal(JSON.parse(quick.stdout).phase, 'quick');
});

test('a disconnected progress reader preserves the controlled error and sole JSON result', async t => {
  const { cwd, env, home, prompt, preview } = progressProject(t);
  const input = preview('Standard');
  writeFileSync(join(home, 'release'), '');
  writeFileSync(join(home, 'fail'), '');
  const child = spawn(process.execPath, [...prompt, '--progress'], { cwd, env, timeout: 60000 });
  child.stderr.destroy();
  let out = '';
  child.stdout.on('data', chunk => { out += chunk; });
  const done = new Promise(resolve => child.on('close', resolve));
  child.stdin.end(JSON.stringify(input));
  assert.equal(await done, 1);
  assert.equal(JSON.parse(out).phase, 'uncertain');
});
