import { RATES } from '../bin/openai-cost-estimate.js';
import { retryPlan, PLANNING_REPAIRS } from '../scripts/factory-retries.mjs';
import { codexProjection } from '../scripts/factory-projection.mjs';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { statusReply } from './fixtures/factory-auth.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { phasePlanFor, phaseCharge, phaseRow, validatePhaseCalls } from '../scripts/factory-phase-models.mjs';
import { codexEstimate } from '../scripts/factory-usd.mjs';
import { factory, readPlan } from '../scripts/factory.mjs';
import { runAgents } from '../scripts/factory-agents.mjs';
import { liveView, readLive } from '../scripts/factory-live.mjs';
import { statusReport } from '../scripts/factory-status.mjs';
import * as budgets from '../scripts/factory-task-budget.mjs';
import { workflow } from '../scripts/factory-workflow.mjs';
import { project as cycleProject, checkpointOf } from './fixtures/factory-cycle-project.js';

const read = path => JSON.parse(readFileSync(path));
function put(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}
const vector = (tokens, timeMs, repairs, verify) => ({ tokens, timeMs, repairs, verify });
const labels = provider => ({ Architect: provider, Implementer: provider, Reviewer: provider });
const base = vector(80, 500, 1, 2);
const strict = vector(120, 600, 2, 4);
const empty = { accepted: 0, missing: 0, unreliable: 0, invalid: 0, duplicate: 0, maximum: null };
const evidence = { change: 'demo', key: 'a'.repeat(16), evidenceId: 'b'.repeat(64), scope: 'full', reused: true };
const checks = [{ status: 'PASS', ...evidence }];
const config = (executors = labels('adapter'), Standard = base) => ({
  profile: { executors, Standard, Strict: strict }, global: vector(200, 700, 3, 5), mode: 'hard',
});

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'PRIVATE-budget-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const paths = (name = 'demo') => ({
    state: join(cwd, '.agents/factory/workflows', name + '.json'),
    agents: join(cwd, '.agents/factory/agents', name + '.json'),
    record: join(cwd, '.agents/factory', name + '.json'),
    tasks: join(cwd, 'openspec/changes', name, 'tasks.md'),
  });
  const files = paths();
  const input = join(cwd, 'ticket.json');
  function assess(action, taskBudget, patch = {}, name = 'demo') {
    put(input, { ticket: 'PRIVATE', files: 1, quick: false, local: true, knownCheck: true, highRisk: false, taskBudget, ...patch });
    return workflow([action, name, input], { cwd });
  }
  const preview = (budget, patch) => assess('triage', budget, patch).taskBudget;
  const record = { startedAt: 1, attempts: 0, evidence, checks, planDrift: false, passed: false };
  function execute([action]) {
    if (action === 'verify') {
      assert.equal(read(files.state).reservation, record.attempts);
      record.attempts++;
    }
    put(files.record, record);
    return record;
  }
  function tasks(done = false) {
    const dir = dirname(files.tasks);
    mkdirSync(join(dir, 'specs/demo'), { recursive: true });
    for (const file of ['design', 'proposal', 'apply-notes', 'specs/demo/spec']) writeFileSync(join(dir, file + '.md'), file);
    writeFileSync(join(dir, 'review.md'), 'Verdict: APPROVE');
    writeFileSync(files.tasks, done ? '- [x] 1.1 implement' : '- [ ] 1.1 implement');
    record.digest ??= readPlan(dir).digest;
  }
  const invoke = (...args) => workflow([args[0], 'demo', ...args.slice(1)], { cwd, execute, report: () => ({ change: 'demo', checks: record.checks }) });
  return { cwd, paths, ...files, assess, preview, invoke, tasks, evidence: record, status: () => statusReport(cwd, 'demo') };
}

test('effective tier chooses the base, preview is read-only and no manual default limits verify', t => {
  const f = project(t);
  const budget = config();
  assert.deepEqual(f.preview(budget), {
    base, history: empty, ceilings: budget.global, recommended: base, override: {}, limits: base,
  });
  const preview = f.preview(budget, { tier: 'Strict' });
  assert.deepEqual(preview.limits, strict);
  assert.ok(!existsSync(join(f.cwd, '.agents')));
  const intake = f.assess('intake', budget, { tier: 'Strict' });
  assert.deepEqual(intake.taskBudget, preview);
  assert.equal(intake.budget, 4);
  const { hash, ...snapshot } = read(f.state).taskBudget;
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(snapshot, { version: 3, inputs: { tier: 'Strict', config: budget, budget: null }, calculation: preview });
});

test('closed profile and overrides are checked before either command writes state', t => {
  const f = project(t);
  const { profile, global } = config();
  for (const patch of [
    { extra: true }, { profile: { ...profile, Strict: undefined } }, { profile: { ...profile, extra: {} } },
    { profile: { ...profile, Standard: { ...base, timeMs: 0.5 } } },
    { profile: { ...profile, executors: { ...labels('adapter'), Reviewer: 'codex' } } },
    { profile: { ...profile, executors: { ...labels('codex'), Architect: undefined } } },
    { profile: { ...profile, executors: labels('PRIVATE') } },
    { global: { ...global, verify: 0 } }, { global: { ...global, repairs: -1 } },
    { global: { ...global, tokens: 2 ** 53 } }, { global: { ...global, extra: 1 } },
    { override: {} }, { override: { extra: 1 } }, { override: { tokens: 101 } }, { override: { verify: 4 } },
  ]) {
    const budget = { profile, global: { ...global, tokens: 100 }, ...patch };
    for (const action of ['triage', 'intake']) assert.throws(() => f.assess(action, budget, { budget: 3 }), /taskBudget/);
  }
  for (const action of ['triage', 'intake']) assert.throws(() => f.assess(action, config(), { quick: true }), /Standard/);
  assert.ok(!existsSync(join(f.cwd, '.agents')));
  assert.equal(f.assess('intake').taskBudget, undefined);
  const manual = read(f.state);
  assert.equal(manual.budget, 2);
  assert.throws(() => f.assess('intake', config()), /budget/);
  assert.deepEqual(read(f.state), manual);
});

test('a refreshed or escalated intake keeps the original calculation and spent attempts', t => {
  const f = project(t);
  const budget = config();
  f.assess('intake', budget, { budget: 5 });
  f.tasks();
  f.invoke('start');
  assert.equal(f.invoke('verify').phase, 'failed');
  const initial = read(f.state);
  history(f);
  assert.equal(f.assess('intake', budget, { budget: 5, files: 2 }).triage.revision, 2);
  assert.deepEqual(read(f.state).taskBudget, initial.taskBudget);
  assert.equal(f.assess('intake', undefined, { highRisk: true }).tier, 'Strict');
  const raised = read(f.state);
  assert.deepEqual(raised.taskBudget, initial.taskBudget);
  assert.equal(raised.attempts, 1);
  assert.equal(raised.run, undefined);
  assert.throws(() => f.invoke('verify', '--reviewed'), /start/);
  assert.throws(() => f.assess('intake', { ...budget, override: { tokens: 70 } }), /budget/);
  assert.throws(() => f.assess('intake', budget, { budget: 2 }), /budget/);
  assert.deepEqual(read(f.state), raised);
});

test('Strict consumes the single reviewed attempt once and requires fresh full evidence', t => {
  for (const passed of [false, true]) {
    const f = project(t);
    f.assess('intake', { ...config(), override: { verify: 1 } }, { tier: 'Strict' });
    f.tasks();
    f.invoke('start');
    assert.throws(() => f.invoke('verify'), /reviewed/);
    assert.equal(read(f.state).attempts, 0);
    f.evidence.passed = passed;
    assert.equal(f.invoke('verify', '--reviewed').phase, passed ? 'verified' : 'failed');
    f.tasks(true);
    assert.equal(f.invoke('resume').phase, passed ? 'human-pr' : 'exhausted');
    assert.equal(f.invoke('verify', '--reviewed').phase, passed ? 'human-pr' : 'exhausted');
    assert.equal(f.evidence.attempts, 1);
    assert.deepEqual(f.status().taskBudget.verify, { cap: 1, used: 1, remaining: 0 });
    if (passed) {
      f.evidence.checks = [];
      assert.equal(f.invoke('resume').phase, 'exhausted');
    }
  }
});

function agentRecord(state, limits, tokens = 30, timeMs = 10, repairs = 0) {
  const { executors } = state.taskBudget.inputs.config.profile;
  const roles = ['Architect', ...Array(repairs + 1).fill(['Implementer', 'Reviewer']).flat()];
  const charges = roles.map(role => ({ role, tokens, costMicros: null, timeMs }));
  const calls = charges.map((charge, i) => ({
    role: charge.role, attempt: roles.slice(0, i + 1).filter(role => role === charge.role).length, slot: null,
    executor: executors[charge.role], kind: 'linked', fingerprint: createHash('sha256').update('call-' + i).digest('hex'),
    tokens: charge.tokens, costMicros: null, costSource: null,
    freshInput: null, output: null, cacheRead: null, cacheWrite: null,
  }));
  const byRole = {};
  for (const role of roles) {
    const count = role === 'Architect' ? 1 : repairs + 1;
    byRole[role] = { attempts: count, tokens: tokens * count, costMicros: null };
  }
  return {
    phase: 'verify', plan: state.run, usage: { tokens: tokens * roles.length, costMicros: null }, byRole,
    timeMs: timeMs * roles.length, repairs, planningRepairs: 0,
    taskBudget: { snapshotHash: state.taskBudget.hash, executors, originalLimits: limits, effectiveLimits: limits, charges,
      ...(state.taskBudget.version === 3 && { calls }) },
  };
}

test('verify-counter: Strict spends one attempt even when Factory already verified the same plan', t => {
  const f = project(t);
  f.assess('intake', { ...config(), override: { verify: 1 } }, { tier: 'Strict' });
  const { tasks } = f.paths();
  const dir = dirname(tasks);
  mkdirSync(join(dir, 'specs/probe'), { recursive: true });
  for (const file of ['proposal.md', 'design.md', 'apply-notes.md', 'specs/probe/spec.md']) {
    writeFileSync(join(dir, file), 'plan');
  }
  writeFileSync(join(dir, 'review.md'), 'Verdict: APPROVE\n');
  writeFileSync(tasks, '- [ ] 1.1 test\n');
  const direct = args => factory(args, f.cwd, (_, step) => ({
    status: 0, stdout: JSON.stringify(step === 'verify' ? evidence : { change: 'demo', checks }),
  }));
  direct(['start', 'demo']);
  const first = direct(['verify', 'demo']);
  let reserved;
  function execute(args) {
    assert.equal(reserved, undefined, 'resume must not call Factory again');
    if (args[0] === 'verify') reserved = read(f.state);
    return direct(args);
  }
  const step = (action, ...args) => workflow([action, 'demo', ...args], { cwd: f.cwd, execute, report: () => ({ change: 'demo', checks }) });
  step('start');
  assert.equal(step('verify', '--reviewed').phase, 'verified');
  const verified = read(f.state);
  const second = read(f.record);
  assert.deepEqual([verified.budget, verified.attempts, verified.success, second.attempts, second.retries], [1, 1, 2, 2, 1]);
  assert.deepEqual([reserved.attempts, reserved.reservation, reserved.success], [1, 1, undefined]);
  assert.equal(step('resume').phase, 'verified');

  for (const state of [verified, reserved]) {
    put(f.state, state);
    assert.equal(workflow(['resume', 'demo'], { cwd: f.cwd, execute, report: () => [] }).phase, 'exhausted');
    put(f.state, state);
    put(f.record, first);
    assert.equal(step('resume').phase, 'exhausted');
    assert.deepEqual(read(f.record), first);
    put(f.record, second);
  }
  put(f.state, reserved);
  assert.equal(step('resume').phase, 'verified');
  assert.deepEqual(read(f.state), verified);
  writeFileSync(tasks, '- [x] 1.1 test\n');
  assert.equal(step('resume').phase, 'human-pr');
  assert.deepEqual(read(f.record), second);
  put(f.agents, agentRecord(verified, { tokens: 120, repairs: 2 }));
  const next = f.assess('triage', config(), { tier: 'Strict' }, 'next');
  assert.deepEqual(next.taskBudget.history, { ...empty, accepted: 1, missing: 1, maximum: vector(90, 30, 0, 1) });
});

// Create a sealed workflow through intake. Vary one historical proof at a time, without spawning roles.
const previous = 'private-history';
function history(f, {
  executors = labels('adapter'), cap = vector(100, 30, 1, 4), limits = { tokens: 100, repairs: 1 },
  tokens, timeMs, repairs, attempts = 1, name = previous, startedAt = 11, tier, mode = 'hard', version = 2,
} = {}) {
  const files = f.paths(name);
  f.assess('intake', { ...config(executors, cap), mode }, { tier }, name);
  const plan = { digest: name, startedAt };
  const state = { ...read(files.state), phase: 'human-pr', run: plan, attempts, success: attempts };
  // Historical fixtures predate per-call attribution.
  const { hash, ...snapshot } = state.taskBudget;
  snapshot.version = version;
  if (version === 1) delete snapshot.inputs.config.mode;
  const canonical = JSON.stringify(snapshot, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  state.taskBudget = { ...snapshot, hash: createHash('sha256').update(canonical).digest('hex') };
  const record = { ...plan, attempts, checks, planDrift: false, passed: true };
  const agents = agentRecord(state, limits, tokens, timeMs, repairs);
  function save(rows, target = files) {
    for (const [key, value] of Object.entries(rows)) put(target[key], value);
  }
  const rows = { state, agents, record };
  save(rows);
  return { files, rows, save };
}

test('each maximum is clipped to both ceilings before the partial override', t => {
  const f = project(t);
  const cap = vector(120, 400, 3, 4);
  const { files } = history(f, { cap, limits: { tokens: 120, repairs: 3 }, tokens: 10, timeMs: 40, repairs: 3, attempts: 4 });
  const run = read(files.agents);
  run.taskBudget.charges[0].tokens += 30;
  run.byRole.Architect.tokens += 30;
  run.usage.tokens += 30;
  run.taskBudget.charges[0].timeMs += 40;
  run.timeMs += 40;
  put(files.agents, run);
  const override = { tokens: 90, repairs: 0 };
  const budget = { ...config(), global: vector(100, 700, 3, 5), override };
  const preview = f.preview(budget, { budget: 3 });
  assert.deepEqual(preview, {
    base, history: { ...empty, accepted: 1, missing: 1, maximum: cap },
    ceilings: vector(100, 700, 3, 3), recommended: vector(100, 500, 3, 3), override, limits: vector(90, 500, 0, 3),
  });
  assert.deepEqual(f.assess('intake', budget, { budget: 3 }).taskBudget, preview);
});

test('history requires one complete unreserved run, matching snapshot, route and full PASS', t => {
  const f = project(t);
  const { rows, save } = history(f);
  const sample = () => f.preview(config()).history;
  assert.equal(sample().accepted, 1);
  assert.equal(f.preview(config(labels('codex'))).history.accepted, 0);
  assert.equal(f.preview(config(), { tier: 'Strict' }).history.accepted, 0);
  for (const change of [
    w => w.phase = 'verified', w => w.reservation = 0, w => w.run = { ...w.run, startedAt: 12 },
    w => w.tier = 'Strict', w => w.budget++, w => w.success++, w => w.attempts = 5,
    w => w.taskBudget.inputs.config.profile.Strict.tokens++, w => w.taskBudget.calculation.limits.tokens++,
    (w, a) => a.plan = { ...a.plan, digest: 'other' }, (w, a) => a.phase = 'blocked', (w, a) => a.reserved = 'Reviewer',
    (w, a) => a.taskBudget.snapshotHash = '0'.repeat(64), (w, a) => a.taskBudget.executors.Reviewer = 'claude',
    (w, a) => a.taskBudget.effectiveLimits = { tokens: 101, repairs: 1 },
    (w, a) => a.byRole.Reviewer.attempts++, (w, a) => a.byRole.Implementer.tokens++, (w, a) => a.usage.tokens--,
    (w, a) => delete a.timeMs, (w, a) => a.timeMs++, (w, a) => a.taskBudget.charges.reverse(),
    (w, a) => a.taskBudget.charges[1].timeMs = 2 ** 53,
    (w, a, r) => r.passed = false, (w, a, r) => r.planDrift = true,
    (w, a, r) => r.checks = [{ scope: 'narrowed', status: 'PASS' }],
    (w, a, r) => r.checks = [...checks, { scope: 'narrowed', status: 'FAIL' }],
  ]) {
    const copy = structuredClone(rows);
    change(copy.state, copy.agents, copy.record);
    save(copy);
    assert.deepEqual(sample(), { ...empty, invalid: 1 }, String(change));
  }
  save(rows);
  save(rows, f.paths('other'));
  assert.deepEqual(sample(), { ...empty, duplicate: 2 });
});

test('neither a linked file nor a linked parent directory proves historical consumption', t => {
  for (const directory of [true, false]) {
    const f = project(t);
    const { files } = history(f);
    const path = directory ? dirname(files.agents) : files.record;
    const target = join(f.cwd, 'PRIVATE-target');
    renameSync(path, target);
    symlinkSync(target, path);
    assert.equal(f.preview(config()).history.accepted, 0);
  }
});

test('consistent sums cannot justify an impossible sequence of calls', t => {
  for (const options of [
    { tokens: 40 }, { timeMs: 11 }, { tokens: 10, timeMs: 1, repairs: 2 },
    ...[{ roles: { Reviewer: { tokens: 29 } } }, { reviewerReserve: { tokens: 41 } },
      { costMicros: 10 }, { roles: { Architect: { costMicros: 1 } } },
    ].map(extra => ({ limits: { repairs: 1, tokens: 100, ...extra } })),
  ]) {
    const f = project(t);
    history(f, options);
    assert.deepEqual(f.preview(config()).history, { ...empty, invalid: 1 }, JSON.stringify(options));
  }
});

const codex = labels('codex');
const id = 'PRIVATE-thread';
const sessionId = 'PRIVATE-session';
const archive = 'archive/2026-01-02-';
const metrics = (f, name = previous) => join(f.cwd, 'openspec/changes', name, 'metrics.json');
function ledger(change = previous) {
  const suffix = change === previous ? '' : '-' + change;
  const session = sessionId + suffix;
  const ids = [id, 'PRIVATE-child', 'PRIVATE-other'].map(key => key + suffix);
  const points = ids.map(id => ({ id, sessionId: session, totalTokens: 30 }));
  const sessions = [ids.slice(0, 2), ids.slice(2)].map(sourceIds => ({
    sourceIds, platform: 'codex', spendSource: 'adapter', endedAt: '2026-01-01T09:00:00Z',
    byModel: [{ platform: 'codex', model: 'PRIVATE-model' }], totalTokens: 30 * sourceIds.length,
    sourceSessions: Object.fromEntries(sourceIds.map(key => [key, session])),
    sourceTotals: Object.fromEntries(sourceIds.map(key => [key, 30])),
  }));
  return { change, version: 2, sessions, codexProgress: points, spend: { totalTokens: 90 } };
}

// Include empty directories and link destinations without traversing links.
function projectBytes(dir) {
  return Object.fromEntries(readdirSync(dir, { withFileTypes: true }).map(entry => {
    const path = join(dir, entry.name);
    const value = entry.isDirectory() ? projectBytes(path) : entry.isSymbolicLink() ? readlinkSync(path) : readFileSync(path);
    return [entry.name, value];
  }));
}

const oneRun = { accepted: 1, maximum: vector(90, 30, 0, 1) };
function diagnosis(f, status, counters, { name = previous, executors = codex, tier, cli = false } = {}) {
  const triage = () => f.preview(config(executors), { tier });
  const preview = triage();
  assert.deepEqual(preview.history, { ...empty, ...counters });
  const before = projectBytes(f.cwd);
  const expected = {
    status, tokens: ['confirmed', 'missing'].includes(status) ? 90 : null, difference: status === 'confirmed' ? 0 : null,
  };
  if (cli) {
    const entry = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
    const child = spawnSync(process.execPath, [entry, 'factory', 'budget-check', name], {
      cwd: f.cwd, encoding: 'utf8', timeout: 10000,
    });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, '');
    assert.doesNotMatch(child.stdout, /private|metrics\.json|\.agents|syntaxerror/i);
    assert.deepEqual(JSON.parse(child.stdout), expected);
  } else {
    assert.deepEqual(budgets.budgetCheck(f.cwd, name), expected);
  }
  assert.deepEqual(projectBytes(f.cwd), before);
  assert.deepEqual(triage(), preview);
}

test('v1 and v2 budgets still reconcile all-Codex ledgers and reject mixed schemas', t => {
  for (const version of [1, 2]) {
    const f = project(t);
    const { files, rows } = history(f, { executors: codex, version });
    put(metrics(f), ledger());
    assert.equal(Object.hasOwn(rows.agents.taskBudget, 'calls'), false);
    diagnosis(f, 'confirmed', oneRun);
    rows.agents.taskBudget.calls = [];
    put(files.agents, rows.agents);
    diagnosis(f, 'ineligible', { invalid: 1 });
  }
});

test('budget-check distinguishes absent, active, archived and disputed proof for the same 90 tokens', t => {
  const f = project(t);
  history(f, { executors: codex });
  const file = metrics(f);
  const archived = metrics(f, archive + previous);
  diagnosis(f, 'missing', { ...oneRun, missing: 1 });
  put(file, ledger());
  diagnosis(f, 'confirmed', oneRun, { cli: true });
  rmSync(file);
  put(archived, ledger());
  diagnosis(f, 'confirmed', oneRun);
  put(file, ledger());
  diagnosis(f, 'unreliable', { unreliable: 1 });
  rmSync(archived);
  const conflict = ledger();
  conflict.sessions[0].sourceSessions[id] = 'PRIVATE-wrong';
  for (const data of [conflict, { ...ledger(), pending: {} }, { ...ledger(), spend: { totalTokens: 91 } }]) {
    put(file, data);
    diagnosis(f, 'unreliable', { unreliable: 1 });
  }
  put(file, ledger());
  put(metrics(f, archive + 'other'), { change: 'other', version: 2, sessions: [{ sourceIds: [id] }] });
  diagnosis(f, 'unreliable', { unreliable: 1 });
  rmSync(metrics(f, archive + 'other'));
  writeFileSync(file, '{PRIVATE-ledger');
  diagnosis(f, 'unreliable', { unreliable: 1 }, { cli: true });
});

test('budget-check uses the sealed Strict route and rejects Codex proof for a Claude reviewer', t => {
  const f = project(t);
  const profile = { executors: { ...codex, Reviewer: 'claude' }, tier: 'Strict' };
  history(f, profile);
  diagnosis(f, 'missing', { ...oneRun, missing: 1 }, profile);
  put(metrics(f), ledger());
  diagnosis(f, 'unreliable', { unreliable: 1 }, profile);
});

test('budget-check detects both copies before stale proof while triage excludes its own name', t => {
  const f = project(t);
  const { rows, save } = history(f, { executors: codex });
  put(metrics(f), ledger());
  const other = f.paths('other');
  save({ ...rows, record: { ...rows.record, startedAt: 12 } }, other);
  for (const name of [previous, 'other']) diagnosis(f, 'duplicate', { duplicate: 2 }, { name });
  const current = budgets.createBudget(f.cwd, 'other', 'Standard', config(codex));
  assert.deepEqual(current.calculation.history, { ...empty, ...oneRun });
  for (const plan of [{ ...rows.state.run, startedAt: 12 }, { ...rows.state.run, digest: 'other' }]) {
    save({ state: { ...rows.state, run: plan }, agents: { ...rows.agents, plan }, record: { ...rows.record, ...plan } }, other);
    diagnosis(f, 'confirmed', { ...oneRun, accepted: 2, missing: 1 });
    diagnosis(f, 'missing', { ...oneRun, accepted: 2, missing: 1 }, { name: 'other' });
  }
});

test('budget-check rejects incomplete, legacy, stale, inconsistent or raised runs before ledger checks', t => {
  const f = project(t);
  const { files, rows, save } = history(f, { executors: codex });
  put(metrics(f), { ...ledger(), pending: {} });
  for (const change of [
    w => w.phase = 'verified', w => delete w.taskBudget, (w, a, r) => r.startedAt++,
    (w, a) => a.taskBudget.charges[0].tokens++,
    (w, a) => {
      a.taskBudget.tokenRaises = [{ after: 1, tokens: 110 }];
      a.taskBudget.effectiveLimits = { ...a.taskBudget.originalLimits, tokens: 110 };
    },
  ]) {
    const copy = structuredClone(rows);
    change(copy.state, copy.agents, copy.record);
    save(copy);
    diagnosis(f, 'ineligible', { invalid: 1 });
  }
  writeFileSync(files.state, '{PRIVATE-workflow');
  diagnosis(f, 'ineligible', { invalid: 1 });
  rmSync(files.state);
  diagnosis(f, 'ineligible', empty);
});

test('budget-check excludes consistent charges over either advisory target', t => {
  for (const overrun of [{ tokens: 34 }, { timeMs: 11 }]) {
    const f = project(t);
    history(f, { executors: codex, mode: 'advisory', limits: { repairs: 1 }, ...overrun });
    diagnosis(f, 'ineligible', { invalid: 1 });
  }
});

test('budget-check rejects linked Factory and ledger files and ancestors even with valid targets', t => {
  const f = project(t);
  const { files } = history(f, { executors: codex });
  const proof = metrics(f);
  put(proof, ledger());
  const target = join(f.cwd, 'PRIVATE-target');
  for (const path of [files.state, files.agents, files.record, dirname(files.state), dirname(files.agents),
    join(f.cwd, '.agents'), proof, dirname(proof), join(f.cwd, 'openspec')]) {
    renameSync(path, target);
    symlinkSync(target, path);
    if (path.startsWith(join(f.cwd, 'openspec'))) diagnosis(f, 'unreliable', { unreliable: 1 });
    else diagnosis(f, 'ineligible', { invalid: 1 });
    rmSync(path);
    renameSync(target, path);
  }
});

test('triage and first intake use only reliable history and preserve its evidence byte for byte', t => {
  for (const missing of [0, 1]) {
    const f = project(t);
    const first = history(f, { executors: codex });
    if (!missing) put(metrics(f), ledger());
    const larger = history(f, { executors: codex, name: 'larger', startedAt: 12, tokens: 33 });
    put(metrics(f, 'larger'), ledger('larger')); // 90 in the ledger, 99 in the charges
    const legacy = history(f, { executors: codex, name: 'legacy', startedAt: 13 });
    delete legacy.rows.state.taskBudget;
    legacy.save(legacy.rows);

    const files = [first, larger, legacy].flatMap(({ files }) => [files.state, files.agents, files.record]);
    files.push(metrics(f, 'larger'));
    if (!missing) files.push(metrics(f));
    const before = files.map(file => readFileSync(file));
    function unchanged() {
      files.forEach((file, i) => assert.deepEqual(readFileSync(file), before[i], file));
      assert.equal(existsSync(metrics(f)), !missing);
    }

    const budget = config(codex);
    const limits = { ...base, tokens: 90 };
    const preview = f.assess('triage', budget);
    assert.equal(preview.saved, false);
    assert.ok(!existsSync(f.state));
    assert.deepEqual(preview.taskBudget, {
      base, ceilings: budget.global, recommended: limits, override: {}, limits,
      history: { accepted: 1, missing, unreliable: 1, invalid: 1, duplicate: 0, maximum: vector(90, 30, 0, 1) },
    });
    unchanged();
    assert.deepEqual(f.assess('intake', budget).taskBudget, preview.taskBudget);
    assert.deepEqual(read(f.state).taskBudget.calculation, preview.taskBudget);
    unchanged();
  }
});

function unreliable(f, executors = codex, reason = '') {
  const preview = f.preview(config(executors));
  assert.deepEqual(preview.history, { ...empty, unreliable: 1 }, reason);
  assert.deepEqual(preview.limits, base);
  assert.doesNotMatch(JSON.stringify(preview), /private|metrics\.json/i);
}

test('ledger-sources: the 90-token ledger must agree with every detailed Codex source', t => {
  const f = project(t);
  history(f, { executors: codex });
  const file = metrics(f);
  const data = ledger();
  const session = data.sessions[0];
  const [a, b] = session.sourceIds.map(id => ({ id, sessionId, platform: 'codex', totalTokens: 30 }));
  session.sources = [b, a];
  put(file, data);
  assert.equal(f.preview(config(codex)).history.accepted, 1);
  for (const sources of [
    [{ ...a, platform: 'claude' }, b], [{ ...a, totalTokens: 1000 }, b], [{ ...a, id: 'PRIVATE-extra' }, b],
    [{ ...a, totalTokens: 31 }, { ...b, totalTokens: 29 }], [{ ...a, sessionId: 'PRIVATE-wrong' }, b],
    [a, a], [a], [{ ...a, totalTokens: null }, b],
  ]) {
    session.sources = sources;
    put(file, data);
    unreliable(f, codex, JSON.stringify(sources));
    assert.equal(readFileSync(file, 'utf8'), JSON.stringify(data));
  }
});

test('retries: one Factory attempt allows zero retries or an omitted counter', t => {
  const f = project(t);
  const { rows, save } = history(f, { executors: codex });
  put(metrics(f), ledger());
  const sample = () => f.preview(config(codex)).history;
  const accepted = { ...empty, accepted: 1, maximum: vector(90, 30, 0, 1) };
  assert.deepEqual(sample(), accepted);
  rows.record.retries = 0;
  save(rows);
  assert.deepEqual(sample(), accepted);
  rows.record.retries = 5;
  save(rows);
  assert.deepEqual(sample(), { ...empty, invalid: 1 });
});

test('active and archived ledgers only confirm usage, never increase it or change on disk', t => {
  const f = project(t);
  history(f, { executors: codex });
  const file = metrics(f);
  const archived = metrics(f, archive + previous);
  const sample = () => f.preview(config(codex)).history;
  const expected = { ...empty, accepted: 1, maximum: vector(90, 30, 0, 1) };
  assert.deepEqual(sample(), { ...expected, missing: 1 });
  put(file, ledger());
  assert.deepEqual(sample(), expected);
  rmSync(file);
  put(archived, ledger());
  assert.deepEqual(sample(), expected);
  put(file, ledger());
  unreliable(f);
  for (const path of [file, archived]) assert.equal(readFileSync(path, 'utf8'), JSON.stringify(ledger()));
});

test('a matching total cannot replace a closed Codex session with unique, verifiable counters', t => {
  const f = project(t);
  history(f, { executors: codex });
  const file = metrics(f);
  for (const mutate of [
    m => m.version--, m => m.change = 'other', m => m.pending = {}, m => m.spend.totalTokens++,
    m => m.sessions = [], (m, s) => s.endedAt = null, (m, s) => s.spendSource = 'manual',
    (m, s) => s.endedAt = 'PRIVATE-invalid-date', (m, s) => s.startedAt = '2026-02-01T08:00:00Z',
    (m, s) => s.platform = 'claude', (m, s) => s.byModel.push({ platform: 'claude' }),
    (m, s) => s.sourceIds.push(id), (m, s) => delete s.sourceTotals[id], (m, s) => s.sourceSessions.extra = sessionId,
    (m, s) => s.sourceSessions[id] = 'wrong', (m, s) => s.totalTokens++,
    m => m.codexProgress.shift(), m => m.codexProgress[0].legacyBase = 0, m => m.codexProgress[0].totalTokens++,
    (m, s) => { s.sourceTotals[id]++; m.codexProgress[0].totalTokens++; },
    (m, s) => { s.sourceTotals[id]++; m.codexProgress[0].totalTokens++; s.totalTokens++; m.spend.totalTokens++; },
  ]) {
    const data = ledger();
    mutate(data, data.sessions[0]);
    put(file, data);
    unreliable(f, codex, String(mutate));
  }
  writeFileSync(file, '{PRIVATE');
  unreliable(f);
  assert.equal(readFileSync(file, 'utf8'), '{PRIVATE');
  const target = join(f.cwd, 'PRIVATE');
  put(target, ledger());
  rmSync(file);
  symlinkSync(target, file);
  unreliable(f);
});

test('Codex-only metrics cannot confirm identical usage for a Claude reviewer', t => {
  const f = project(t);
  const executors = { ...codex, Reviewer: 'claude' };
  history(f, { executors });
  assert.equal(f.preview(config(executors)).history.accepted, 1);
  put(metrics(f), ledger());
  unreliable(f, executors);
});

test('unrelated archived changes can dispute attribution even without another sourceIds entry', t => {
  const f = project(t);
  history(f, { executors: codex });
  put(metrics(f), ledger());
  const other = metrics(f, archive + 'other');
  const clean = { change: 'other', version: 2, sessions: [] };
  put(other, clean);
  assert.equal(f.preview(config(codex)).history.accepted, 1);
  for (const conflict of [
    { sessions: [{ sourceIds: [id] }] }, { sessions: [{ sources: [{ id }] }] },
    { sessions: [{ sourceTotals: { [id]: 30 } }] }, { sessions: [{ sourceTotals: { [sessionId]: 30 } }] },
    { codexProgress: [{ id, sessionId, totalTokens: 30 }] }, { codexProgress: [{ id: sessionId }] },
    { codexProgress: [{ id: 'other', sessionId, legacyBase: 0 }] },
    { codexOverlaps: [{ id }] }, { codexOverlaps: [{ first: previous }] }, { codexOverlaps: [{ second: previous }] },
  ]) {
    put(other, { ...clean, ...conflict });
    unreliable(f, codex, JSON.stringify(conflict));
  }
  writeFileSync(other, '{PRIVATE');
  unreliable(f);
});

// Both entry points use this local Node program, including the custom provider route.
const pilotUsage = { tokens: 10, costMicros: null };
function pilot(t, {
  providers = false, executors = labels(providers ? 'grok' : 'adapter'), cap = vector(100, 50, 2, 2),
  limits = { repairs: 1 }, replies = [], durations = [1, 1, 1], advisory = false,
} = {}) {
  const f = project(t);
  const profile = config(executors, cap);
  if (advisory) delete profile.mode;
  f.assess('intake', profile);
  f.tasks();
  const adapter = join(f.cwd, 'local.mjs');
  const map = join(f.cwd, 'providers.json');
  const file = join(f.cwd, 'limits.json');
  const calls = join(f.cwd, 'calls.json');
  put(calls, []);
  put(file, limits);
  put(map, labels({ provider: 'grok', adapter }));
  writeFileSync(adapter, `${statusReply.adapter}
    import fs from 'node:fs';
    const request = JSON.parse(fs.readFileSync(0));
    const calls = JSON.parse(fs.readFileSync('calls.json'));
    const reply = ${JSON.stringify(replies)}[calls.length];
    calls.push(request);
    fs.writeFileSync('calls.json', JSON.stringify(calls));
    if (reply === 'interrupt') process.exit(1);
    console.log(JSON.stringify({ agent: request.role, summary: 'PRIVATE', ...${JSON.stringify(pilotUsage)},
      verdict: 'APPROVE', ...reply }));
  `);
  const times = durations.flatMap((ms, i) => [i * 10000, i * 10000 + ms]);
  const args = ['run', 'demo', providers ? map : adapter, file];
  const run = options => runAgents(args, {
    cwd: f.cwd, providers, now: () => times.shift(), start: () => f.invoke('start'),
    checkPlan: () => ({ status: 0, stdout: '{"pass":true,"errors":[]}' }), ...options,
  });
  return { ...f, file, map, args, run, calls: () => read(calls) };
}

test('both dispatch modes intersect limits and preserve the unused reviewer reserve', t => {
  const limits = { tokens: 150, repairs: 1, costMicros: 80, roles: { Implementer: { tokens: 50 } }, reviewerReserve: { tokens: 30 } };
  for (const providers of [false, true]) {
    const f = pilot(t, { providers, limits, replies: Array(3).fill({ costMicros: 4 }) });
    assert.equal(f.status().taskBudget.state, 'provisional');
    assert.equal(f.run().phase, 'review');
    assert.equal(f.run().phase, 'verify');
    const calls = f.calls();
    assert.deepEqual(calls.map(c => c.remaining), [
      { tokens: 70, repairs: 1, costMicros: 80 }, { tokens: 50, repairs: 1, costMicros: 76 },
      { tokens: 80, repairs: 1, costMicros: 72 },
    ]);
    assert.deepEqual(read(f.agents).taskBudget, {
      snapshotHash: read(f.state).taskBudget.hash, executors: labels(providers ? 'grok' : 'adapter'),
      originalLimits: limits, effectiveLimits: { ...limits, tokens: 100 },
      calls: calls.map(({ role }) => ({ role, executor: providers ? 'grok' : 'adapter', attempt: 1, slot: null,
        fingerprint: createHash('sha256').update(role).digest('hex'), kind: 'linked', tokens: 10, costMicros: 4,
        costSource: 'reported', freshInput: null, output: null, cacheRead: null, cacheWrite: null })),
      charges: calls.map(({ role }) => ({ role, costMicros: 4, tokens: 10, timeMs: 1 })),
    });
    assert.doesNotMatch(JSON.stringify(f.status()), /PRIVATE|snapshotHash|originalLimits|charges/);
  }
});

test('missing limits, impossible reserves and executor mismatches fail before reservation', t => {
  const f = pilot(t, { limits: { repairs: 1, tokens: 150, reviewerReserve: { tokens: 110 } } });
  assert.throws(() => runAgents(f.args.slice(0, -1), { cwd: f.cwd }), /arguments/);
  assert.throws(f.run, /reserve/);
  const direct = pilot(t, { executors: codex });
  assert.throws(direct.run, /Executor/);
  const mapped = pilot(t, { providers: true, executors: { ...labels('grok'), Reviewer: 'claude' } });
  assert.equal(mapped.run().phase, 'blocked');
  for (const project of [f, direct, mapped]) {
    assert.deepEqual(project.calls(), []);
    assert.ok(!existsSync(project.agents));
  }
});

test('resume validates the snapshot, charges, and even limits clipped away before the next reservation', t => {
  const f = pilot(t, { limits: { repairs: 1, tokens: 150 } });
  assert.equal(f.run().phase, 'review');
  const state = read(f.state);
  const agents = read(f.agents);
  for (const mutate of [
    a => delete a.timeMs, a => a.timeMs++, a => a.taskBudget.charges[0].timeMs++,
    a => a.taskBudget.executors.Reviewer = 'PRIVATE', a => a.taskBudget.effectiveLimits.tokens--,
    a => a.taskBudget.originalLimits.tokens++, a => a.taskBudget.snapshotHash = 'PRIVATE',
  ]) {
    const copy = structuredClone(agents);
    mutate(copy);
    put(f.agents, copy);
    assert.throws(f.run, /checkpoint|taskBudget|Binding/);
    assert.deepEqual(read(f.agents), copy);
    assert.doesNotMatch(JSON.stringify(f.status()), /PRIVATE/);
  }
  put(f.agents, agents);
  put(f.state, { ...state, budget: 3 });
  assert.throws(f.run, /taskBudget/);
  put(f.state, { ...state, taskBudget: { ...state.taskBudget, hash: 'PRIVATE' } });
  assert.throws(f.run, /taskBudget/);
  assert.deepEqual(f.status().taskBudget, { state: 'unavailable' });
  assert.doesNotMatch(JSON.stringify(f.status()), /PRIVATE/);
  put(f.state, state);
  assert.throws(() => f.run({ start() {
    const result = f.invoke('start');
    put(f.file, { repairs: 1, tokens: 151 });
    return result;
  } }), /Binding/);
  assert.deepEqual(read(f.agents), agents);
  assert.equal(f.calls().length, 1);
});

test('damaged v3 evidence blocks workflow resume, start and verify before any state is written', t => {
  const f = pilot(t);
  assert.equal(f.run().phase, 'review');
  assert.equal(f.run().phase, 'verify');
  const agents = read(f.agents);
  for (const damage of [a => delete a.taskBudget.calls, a => a.taskBudget.calls[0].attempt++, a => a.taskBudget.calls.pop()]) {
    const broken = structuredClone(agents);
    damage(broken);
    put(f.agents, broken);
    const before = projectBytes(f.cwd);
    assert.throws(f.run, /Invalid taskBudget/);
    assert.deepEqual(projectBytes(f.cwd), before);
    for (const action of ['resume', 'start', 'verify']) {
      assert.throws(() => workflow([action, 'demo'], {
        cwd: f.cwd, prepareStore() { assert.fail('must validate before preparing storage'); },
        execute() { assert.fail('must not start a check'); },
      }), /Invalid taskBudget/);
      assert.deepEqual(projectBytes(f.cwd), before);
    }
  }
});

test('rounded dispatch time survives review, planning and code retries and is accepted as history', t => {
  const roles = ['Architect', 'Architect', 'Implementer', 'Reviewer', 'Implementer', 'Reviewer'];
  const times = [10, 20, 5, 5, 5, 5];
  const charges = roles.map((role, i) => ({ role, ...pilotUsage, timeMs: times[i] }));
  const byRole = labels({ attempts: 2, tokens: 2 * pilotUsage.tokens, costMicros: null });
  const usage = { tokens: roles.length * pilotUsage.tokens, costMicros: null };
  const f = pilot(t, {
    limits: { tokens: 60, repairs: 3, reviewerReserve: { tokens: 20 } },
    replies: [{}, {}, {}, { verdict: 'REQUEST CHANGES' }], durations: [9.25, 20, 5, 5, 5, 5],
  });
  let checks = 0;
  function checkPlan() {
    return ++checks === 1 ? { status: 1, stdout: '{"pass":false,"errors":["fix"]}' }
      : { status: 0, stdout: '{"pass":true,"errors":[]}' };
  }
  assert.equal(f.run({ checkPlan }).phase, 'review');
  assert.equal(read(f.agents).timeMs, 30);
  for (let i = 0; i < 2; i++) {
    const result = f.run();
    const { agents, taskBudget } = f.status();
    const saved = read(f.agents);
    const calls = f.calls();
    assert.deepEqual(calls.map(c => c.role), roles);
    assert.deepEqual(calls.map(c => c.remaining.tokens), [40, 30, 20, 30, 10, 10]);
    assert.deepEqual(saved.taskBudget.charges, charges);
    assert.deepEqual(saved.taskBudget.calls.map(c => [c.role, c.attempt, c.slot]), [
      ['Architect', 1, null], ['Architect', 2, null], ['Implementer', 1, null],
      ['Reviewer', 1, null], ['Implementer', 2, null], ['Reviewer', 2, null],
    ]);
    assert.deepEqual([saved.planningRepairs, saved.repairs, saved.timeMs], [1, 1, 50]);
    for (const report of [result, agents, saved]) {
      assert.equal(report.phase, 'verify');
      assert.deepEqual(report.byRole, byRole);
      assert.deepEqual(report.usage, usage);
    }
    assert.deepEqual([agents.planningRepairs, agents.repairs], [1, 1]);
    assert.deepEqual(taskBudget, {
      state: 'recorded', tokens: { cap: 60, used: 60, remaining: 0 }, timeMs: { cap: 50, used: 50, remaining: 0 },
      repairs: { cap: 2, used: 1, remaining: 1 }, verify: { cap: 2, used: 0, remaining: 2 },
    });
  }
  f.evidence.passed = true;
  f.invoke('verify');
  f.tasks(true);
  assert.equal(f.invoke('resume').phase, 'human-pr');
  assert.deepEqual(Object.keys(read(f.state)).sort(), [
    'attempts', 'budget', 'identity', 'phase', 'reason', 'run', 'success', 'taskBudget', 'tier', 'triage',
  ]);
  const next = f.assess('triage', config(), {}, 'next');
  assert.deepEqual(next.taskBudget.history, { ...empty, accepted: 1, missing: 1, maximum: vector(60, 50, 1, 1) });
});

test('the final charge precedes approval, and budget stops survive run and resume', t => {
  for (const [options, count, tokens, timeMs] of [
    [{ durations: [1, 1, 49] }, 3, 30, 51],
    [{ replies: [{}, {}, { tokens: null }] }, 3, null, 3],
    [{ replies: [{}, {}, { tokens: 81 }] }, 3, 101, 3],
    [{ limits: { repairs: 0 }, replies: [{}, {}, { verdict: 'REQUEST CHANGES' }] }, 3, 30, 3],
    [{ durations: [50] }, 1, 10, 50],
    [{ replies: [{ tokens: 100 }] }, 1, 100, 1],
  ]) {
    const f = pilot(t, options);
    assert.equal(f.run().phase, 'review');
    assert.equal(f.run().phase, 'budget', JSON.stringify(options));
    const saved = read(f.agents);
    assert.equal(saved.taskBudget.charges.length, count);
    f.invoke('resume');
    assert.equal(f.run().phase, 'budget');
    assert.deepEqual(read(f.agents), saved);
    assert.equal(f.calls().length, count);
    const { taskBudget, operator } = f.status();
    assert.match(operator.operatorAction, /by hand/);
    assert.deepEqual(taskBudget.tokens, { cap: 100, used: tokens, remaining: tokens === null ? null : Math.max(0, 100 - tokens) });
    assert.deepEqual(taskBudget.timeMs, { cap: 50, used: timeMs, remaining: Math.max(0, 50 - timeMs) });
  }
});

test('corrections validate the existing role charges before touching the project cache', async t => {
  const { recordCorrection } = await import('../bin/factory-learning.js');
  const f = pilot(t);
  assert.equal(spawnSync('git', ['init', '--quiet'], { cwd: f.cwd }).status, 0);
  writeFileSync(join(f.cwd, '.gitignore'), '.agents/factory/\n');
  assert.equal(f.run().phase, 'review');
  const saved = read(f.agents);
  const damaged = structuredClone(saved);
  delete damaged.taskBudget.calls;
  put(f.agents, damaged);
  const finding = {
    topic: 'charge-review', role: 'Implementer', path: 'src/usage.js', rule: 'Charge completed reviews.',
    example: 'A review was omitted.', reason: 'Each call incurs usage.', benefit: 'The balance remains accurate.',
  };
  assert.throws(() => recordCorrection(f.cwd, 'demo', finding));
  assert.equal(existsSync(join(f.cwd, '.agents/factory/learning')), false);
  put(f.agents, saved);
  assert.equal(recordCorrection(f.cwd, 'demo', finding).recorded, true);
  assert.deepEqual(read(f.agents), saved);
});

test('an exhausted repair budget holds only an independent review within every hard allowance as a candidate', t => {
  const summary = 'LEARNING_V1 ' + JSON.stringify({
    topic: 'charge-review', role: 'Implementer', path: 'src/usage.js', rule: 'Charge completed reviews.',
    example: 'A review was omitted.', reason: 'Each call incurs usage.', benefit: 'The balance remains accurate.',
  });
  for (const [providers, patch, timeMs, accepted = false] of [
    [false, {}, 48, true], [true, {}, 48, true], [false, { agent: ' Implementer ' }, 48],
    [true, { agent: ' Implementer ' }, 48], [false, { usageOnly: true }, 48], [true, { usageOnly: true }, 48],
    [true, { tokens: 11 }, 48], [false, { tokens: null }, 48], [true, { costMicros: 5 }, 48],
    [false, { costMicros: null }, 48], [false, {}, 49],
  ]) {
    const reply = { summary, verdict: 'REQUEST CHANGES', tokens: 10, costMicros: 4, ...patch };
    const f = pilot(t, {
      providers, limits: { repairs: 0, tokens: 30, costMicros: 12 }, durations: [1, 1, timeMs],
      replies: [{ costMicros: 4 }, { costMicros: 4 }, reply],
    });
    assert.equal(spawnSync('git', ['init', '--quiet'], { cwd: f.cwd }).status, 0);
    writeFileSync(join(f.cwd, '.gitignore'), '.agents/factory/\n');
    const cache = join(f.cwd, '.agents/factory/learning/cache.json');
    assert.equal(f.run().phase, 'review');
    const output = f.run();
    assert.equal(output.phase, 'budget');
    const saved = read(f.agents);
    assert.equal(saved.reserved, undefined);
    assert.deepEqual(saved.taskBudget.charges.at(-1), {
      role: 'Reviewer', tokens: reply.tokens, costMicros: reply.costMicros, timeMs,
    });
    assert.deepEqual(f.run(), output);
    assert.deepEqual(read(f.agents), saved);
    assert.equal(f.calls().length, 3);
    assert.equal(saved.taskBudget.calls.length, 3);
    // The finding waits in the checkpoint for the person's answer; nothing reaches the cache at review time.
    assert.equal(saved.learningCandidates?.length ?? 0, Number(accepted));
    if (accepted) assert.equal(saved.learningCandidates[0].topic, 'charge-review');
    assert.equal(existsSync(cache), false);
    assert.doesNotMatch(JSON.stringify(output), /PRIVATE|LEARNING_V1|charge-review/);
  }
});

test('an explicit token increase recovers an existing plan and preserves its Architect charge', t => {
  for (const providers of [false, true]) {
    const f = pilot(t, {
      providers, limits: { tokens: 180, repairs: 1, reviewerReserve: { tokens: 15 } },
      replies: [{ tokens: 134 }, {}, {}],
    });
    assert.equal(f.run().phase, 'budget');
    const stopped = read(f.agents);
    const intake = read(f.state);
    for (const raiseTokens of [149, 201]) {
      const attempt = () => f.run({ raiseTokens });
      if (providers) assert.equal(attempt().phase, 'blocked');
      else assert.throws(attempt, /taskBudget/);
      assert.deepEqual(read(f.agents), stopped);
    }
    const invalidPlan = () => f.run({ raiseTokens: 180, checkPlan: () => ({ status: 1, stdout: '{}' }) });
    if (providers) assert.equal(invalidPlan().phase, 'blocked');
    else assert.throws(invalidPlan, /valid plan/);
    assert.deepEqual(read(f.agents), stopped);

    assert.equal(f.run({ raiseTokens: 180 }).phase, 'review');
    assert.deepEqual(f.calls().map(call => call.role), ['Architect']);
    assert.deepEqual(read(f.state), intake);
    assert.deepEqual(f.status().taskBudget.tokens, { cap: 180, used: 134, remaining: 46 });
    assert.deepEqual(read(f.agents).taskBudget.charges, stopped.taskBudget.charges);

    assert.equal(f.run({ start: () => ({ failed: true }) }).phase, 'blocked');
    assert.equal(f.calls().length, 1);
    assert.equal(f.run().phase, 'verify');
    assert.deepEqual(f.calls().map(call => [call.role, call.remaining.tokens]), [
      ['Architect', 85], ['Implementer', 31], ['Reviewer', 36],
    ]);
    assert.deepEqual(f.status().taskBudget.tokens, { cap: 180, used: 154, remaining: 26 });
  }
});

test('new default targets warn after token and time overruns without skipping review', t => {
  const f = pilot(t, {
    advisory: true, replies: [{ tokens: 120 }, { tokens: 40 }, { tokens: 25 }], durations: [60, 1, 1],
  });
  assert.equal(f.run().phase, 'review');
  assert.deepEqual(f.status().taskBudget.exceeded, ['tokens', 'timeMs']);
  assert.equal(f.run().phase, 'verify');
  assert.deepEqual(f.calls().map(call => [call.role, call.remaining]), [
    ['Architect', { repairs: 1 }], ['Implementer', { repairs: 1 }], ['Reviewer', { repairs: 1 }],
  ]);
  assert.deepEqual(f.status().taskBudget.tokens, { cap: 100, used: 185, remaining: 0 });
});

test('token increases resume a finished Implementer and Reviewer without replay', t => {
  const f = pilot(t, {
    advisory: true, limits: { tokens: 100, repairs: 1 },
    replies: [{ tokens: 60 }, { tokens: 50 }, { tokens: 25 }],
  });
  assert.equal(f.run().phase, 'review');
  assert.equal(f.run().phase, 'budget');
  assert.equal(read(f.agents).budgetResume, 'Reviewer');
  assert.match(f.status().operator.operatorAction, /--raise-tokens TOTAL/);
  assert.equal(f.run({ raiseTokens: 130 }).phase, 'Reviewer');
  assert.equal(f.calls().length, 2);
  assert.equal(f.run().phase, 'budget');
  assert.equal(read(f.agents).budgetResume, 'verify');
  assert.equal(f.run({ raiseTokens: 150 }).phase, 'verify');
  assert.equal(f.run().phase, 'verify');
  assert.deepEqual(f.calls().map(call => call.role), ['Architect', 'Implementer', 'Reviewer']);
  assert.deepEqual(read(f.agents).taskBudget.tokenRaises, [{ after: 2, tokens: 130 }, { after: 3, tokens: 150 }]);
  assert.equal(f.status().taskBudget.tokenLimit, 150);
});

test('raising tokens preserves accepted repair feedback and refuses an uncertain call', t => {
  const f = pilot(t, {
    advisory: true, limits: { tokens: 100, repairs: 1 },
    replies: [{ tokens: 30 }, { tokens: 40 }, { tokens: 35, verdict: 'REQUEST CHANGES' }, 'interrupt'],
    durations: [1, 1, 1],
  });
  assert.equal(f.run().phase, 'review');
  assert.equal(f.run().phase, 'budget');
  assert.equal(f.run({ raiseTokens: 150 }).phase, 'Implementer');
  assert.equal(f.run().phase, 'uncertain');
  const request = f.calls().at(-1);
  assert.equal(request.role, 'Implementer');
  assert.equal(request.previous, 'PRIVATE');
  assert.equal(request.remaining.repairs, 0);
  const uncertain = read(f.agents);
  assert.throws(() => f.run({ raiseTokens: 180 }), /recoverable budget stop/);
  assert.deepEqual(read(f.agents), uncertain);
});

test('reply-usage: a reserved Cursor review without a summary is charged once across resume and run', t => {
  const usage = { tokens: 7, costMicros: 9 };
  const f = pilot(t, {
    providers: true, executors: { ...labels('grok'), Reviewer: 'cursor' },
    replies: [usage, usage], durations: [1, 2, 3.25],
  });
  put(f.map, { ...read(f.map), Reviewer: { provider: 'cursor' } });
  writeFileSync(join(f.cwd, 'cursor-agent'), `#!${process.execPath}
    ${statusReply['cursor-agent']}
    const fs = require('node:fs');
    const calls = JSON.parse(fs.readFileSync('calls.json'));
    const { reserved, taskBudget } = JSON.parse(fs.readFileSync('.agents/factory/agents/demo.json'));
    calls.push({ reserved, charges: taskBudget.charges.length });
    fs.writeFileSync('calls.json', JSON.stringify(calls));
    console.log(JSON.stringify({
      type: 'result', is_error: false, session_id: 'PRIVATE-review', usage: { total_tokens: 7 }, costMicros: 9,
      result: JSON.stringify({ verdict: 'REQUEST CHANGES' }),
    }));
  `, { mode: 0o700 });
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = f.cwd;

  assert.equal(f.run().phase, 'review');
  assert.equal(f.run().phase, 'uncertain');
  const saved = read(f.agents);
  assert.deepEqual(f.calls().slice(2), [{ reserved: 'Reviewer', charges: 2 }]);
  assert.deepEqual(saved.taskBudget.charges, [
    { role: 'Architect', ...usage, timeMs: 1 }, { role: 'Implementer', ...usage, timeMs: 2 },
    { role: 'Reviewer', ...usage, timeMs: 4 },
  ]);
  assert.deepEqual([saved.phase, saved.reserved, saved.repairs, saved.timeMs], ['uncertain', 'Reviewer', 0, 7]);
  assert.equal(saved.taskBudget.calls.length, 3);
  const evidence = saved.taskBudget.calls[2];
  assert.equal(evidence.kind, 'linked');
  assert.equal(evidence.fingerprint, createHash('sha256').update('PRIVATE-review').digest('hex'));
  assert.equal(evidence.costSource, 'reported');
  assert.deepEqual(saved.byRole.Reviewer, { attempts: 1, ...usage });
  assert.deepEqual(saved.usage, { tokens: 21, costMicros: 27 });

  f.invoke('resume');
  assert.deepEqual(read(f.agents), saved);
  assert.equal(f.run().phase, 'uncertain');
  assert.deepEqual(read(f.agents), saved);
  assert.equal(f.calls().length, 3);
});

test('a refused change to the limits cannot replace the approved live balance', t => {
  const f = pilot(t, { limits: { tokens: 80, repairs: 1 } });
  assert.equal(f.run().phase, 'review');
  put(f.file, { tokens: 100, repairs: 1 });
  assert.throws(f.run, /Binding/);
  const { agents, taskBudget } = f.status();
  const live = readLive(f.cwd, 'demo');
  assert.equal(live.journal.limits.tokens, 80);
  const view = liveView({ name: 'demo', live, run: agents, taskBudget, now: Date.now(), call: 'gone' });
  assert.equal(view.data.budget.tokens.remaining, 70);
  assert.equal(taskBudget.tokens.remaining, 70);
});

test('an interrupted call remains reserved without a fabricated zero charge or replay', t => {
  const f = pilot(t, { replies: [{}, 'interrupt'] });
  assert.equal(f.run().phase, 'review');
  for (const resume of [false, true]) {
    if (resume) f.invoke('resume');
    const result = f.run();
    const { agents, taskBudget } = f.status();
    const saved = read(f.agents);
    assert.deepEqual(f.calls().map(c => c.role), ['Architect', 'Implementer']);
    assert.deepEqual(saved.taskBudget.charges, [{ role: 'Architect', ...pilotUsage, timeMs: 1 }]);
    assert.deepEqual(saved.taskBudget.calls.map(c => c.role), ['Architect']);
    assert.equal(saved.reserved, 'Implementer');
    assert.equal(agents.reserved, 'Implementer');
    for (const report of [result, agents, saved]) {
      assert.equal(report.phase, 'uncertain');
      assert.deepEqual(report.usage, pilotUsage);
      assert.deepEqual(report.byRole, {
        Architect: { attempts: 1, ...pilotUsage },
        Implementer: { attempts: 1, tokens: 0, costMicros: 0 },
        Reviewer: { attempts: 0, tokens: 0, costMicros: 0 },
      });
    }
    assert.equal(taskBudget.state, 'unknown');
    for (const meter of [taskBudget.tokens, taskBudget.timeMs]) {
      assert.equal(meter.used, null);
      assert.equal(meter.remaining, null);
    }
    const live = readLive(f.cwd, 'demo');
    const view = liveView({ name: 'demo', live, run: agents, taskBudget, now: Date.now(), call: 'gone' });
    assert.equal(view.data.budget.tokens.remaining, null);
  }
});

test('a partial Codex batch keeps known evidence, never prices an unknown slot or counts synthesis', () => {
  const phasePlan = phasePlanFor({ tier: 'Strict', executors: labels('codex'), repairs: 2, enhanced: true,
    tokens: 180000 }, { source: 'bundled' });
  const phaseCalls = [1, 2, 3].map(slot => phaseCharge(phaseRow(phasePlan, 'Architect', 1, slot),
    slot === 2 ? null : { tokens: 7, inputTokens: 5, cacheReadTokens: 2, outputTokens: 2, costMicros: 100 }));
  const unused = { attempts: 0, tokens: 0, costMicros: 0 };
  const usage = { tokens: null, costMicros: null };
  const run = { phasePlan, phaseCalls, phase: 'budget', usage, analysis: { slots: [1, 2, 3] },
    byRole: { Architect: { attempts: 1, ...usage }, Implementer: unused, Reviewer: unused } };
  assert.deepEqual(validatePhaseCalls(run), []);
  const summary = codexEstimate(run);
  assert.equal(summary.estimatedMicros, null);
  assert.equal(summary.byModel['gpt-6.2-sol'].estimatedMicros, null);
  assert.deepEqual(summary.phases.slice(0, 4).map(r => [r.state, r.estimatedMicros]), [
    ['charged', 27], ['unknown', null], ['charged', 27], ['unused', null],
  ]);
  for (const mutate of [
    r => { r.phaseCalls[0].costMicros = 0; }, r => { r.phaseCalls.reverse(); },
    r => { r.phaseCalls[0].effort = 'medium'; }, r => { r.phaseCalls[0].inputTokens++; },
    r => { r.phasePlan = null; r.phaseCalls = null; r.codexPricing = { model: 'gpt-6-sol', roles: ['Architect'] }; },
  ]) {
    const altered = structuredClone(run);
    mutate(altered);
    assert.throws(() => validatePhaseCalls(altered));
    assert.equal(codexEstimate(altered), undefined);
  }
});

test('a Codex-planned automatic task may use all six plan corrections and plan reviews, a direct run two', () => {
  const originals = { ...RATES };
  let plan;
  try {
    for (const model of Object.keys(RATES)) RATES[model] = { input: 2, cacheRead: 1, output: 8 };
    plan = phasePlanFor({ tier: 'Standard', executors: labels('codex'), repairs: 1, tokens: 80000, cycle: 1 }, { source: 'bundled' });
  } finally {
    Object.assign(RATES, originals);
  }
  // The forecast prices the two corrections a plan usually needs; the automatic cycle may use six.
  assert.deepEqual(['correction', 'spec-re-review'].map(phase => plan.rows.find(row => row.phase === phase).occurrences), [2, 2]);
  const active = retryPlan({ phasePlan: plan, automation: { maxRepairs: 10, completions: 2, checks: [] }, repairs: 0 });
  assert.equal(phaseRow(active, 'Architect', 1 + PLANNING_REPAIRS).occurrence, PLANNING_REPAIRS);
  assert.equal(phaseRow(active, 'Reviewer', 1 + PLANNING_REPAIRS, undefined, true).occurrence, PLANNING_REPAIRS);
  assert.throws(() => phaseRow(active, 'Architect', 2 + PLANNING_REPAIRS), /Invalid Codex phase plan/);
  assert.equal(phaseRow(plan, 'Architect', 3).occurrence, 2);
  assert.throws(() => phaseRow(plan, 'Architect', 4), /Invalid Codex phase plan/);
});

test('projection follows 14 paid calls across skipped reviews, restoration and verification', () => {
  const automation = { maxRepairs: 3, completions: 2, checks: [] };
  const limits = { repairs: 3, costMicros: 10000000 };
  const workflow = { attempts: 0, budget: 2 };
  const rates = { input: 2, cacheRead: 1, output: 8 };
  const originals = { ...RATES };
  let plan;
  try {
    for (const model of Object.keys(RATES)) RATES[model] = rates;
    plan = phasePlanFor({ tier: 'Standard', executors: labels('codex'), repairs: 3, tokens: 80000, cycle: 1 }, { source: 'bundled' });
  } finally {
    Object.assign(RATES, originals);
  }
  const history = plan.rows.flatMap(row => Array(3).fill({ ...row, tokens: 70000, inputTokens: 60000, cacheReadTokens: 0, outputTokens: 10000 }));
  let run = { phasePlan: plan, automation, phaseCalls: [], specRounds: [], planningRepairs: 0, repairs: 0,
    usage: { costMicros: 0, tokens: 0 }, byRole: Object.fromEntries(Object.keys(labels()).map(role =>
      [role, { attempts: 0, costMicros: 0, tokens: 0 }])) };
  function pay(role, phase, changes = {}) {
    const i = run.phaseCalls.length;
    const [inputTokens, cacheReadTokens] = i === 6 ? [100000, 30000] : [[60000, 0], [100000, 80000], [120000, 120000]][i % 3];
    const outputTokens = 10000;
    const spec = role === 'Reviewer' && !run.approvedDigest;
    const attempt = ++run.byRole[role].attempts - (role === 'Reviewer' && !spec ? run.specRounds.length : 0);
    if (spec) run.specRounds.push(run.byRole.Architect.attempts);
    const charge = phaseCharge(phaseRow(retryPlan(run), role, attempt, undefined, spec),
      { inputTokens, cacheReadTokens, outputTokens, tokens: inputTokens + outputTokens });
    run.phaseCalls.push(charge);
    for (const key of ['tokens', 'costMicros']) {
      run.byRole[role][key] += charge[key];
      run.usage[key] += charge[key];
    }
    Object.assign(run, { phase }, changes);
    validatePhaseCalls(run);
  }
  function totals(...expected) {
    const { spentMicros, baseMicros, retryMicros } = codexProjection(plan, limits, { history, run, workflow });
    assert.deepEqual([spentMicros, baseMicros, retryMicros], expected.map(n => n * 1000), 'after call ' + run.phaseCalls.length);
  }
  // While the plan is unapproved, the retry total holds every planning repair the automatic cycle has left (6 in all),
  // each a correction and a plan review at $0.20.
  pay('Architect', 'planning');
  totals(200, 1000, 4600);
  pay('Architect', 'review', { planningRepairs: 1 });
  pay('Reviewer', 'planning');
  totals(600, 1400, 4600);
  pay('Architect', 'review', { planningRepairs: 2 });
  pay('Reviewer', 'review', { approvedDigest: 'approved' });
  totals(1000, 1400, 3000);
  pay('Implementer', 'Implementer', { repairs: 1, unreviewed: [1] });
  totals(1200, 1600, 3000);
  pay('Implementer', 'Implementer', { repairs: 2, unreviewed: [1, 2], failedChecks: [2] });
  totals(1450, 1900, 3050);
  run = JSON.parse(JSON.stringify(run));
  validatePhaseCalls(run);
  totals(1450, 1900, 3050);
  pay('Implementer', 'Implementer', { repairs: 3, unreviewed: [1, 2, 3] });
  totals(1650, 2050, 2850);
  pay('Implementer', 'Reviewer');
  pay('Reviewer', 'Implementer', { repairs: 4 });
  totals(2050, 2450, 2850);
  pay('Implementer', 'Reviewer');
  pay('Reviewer', 'verify');
  totals(2450, 2450, 2850);
  workflow.attempts++;
  totals(2450, 2450, 2450);
  Object.assign(run, { phase: 'Implementer', repairs: 5 });
  totals(2450, 2850, 2850);
  pay('Implementer', 'Reviewer');
  pay('Reviewer', 'verify');
  workflow.success = ++workflow.attempts;
  totals(2850, 2850, 2850);
  run.phaseCalls[0].costMicros = null;
  const missing = codexProjection(plan, limits, { history, run, workflow });
  assert.deepEqual([missing.spentMicros, missing.baseMicros, missing.retryMicros, missing.retryRisk], [null, null, null, null]);
});

// A finished budget-only prompt task (four calls of $0.01 under a $10 ceiling) whose checkpoint a test reprices.
function budgetOnlyTask(t) {
  const p = cycleProject(t, 'plain');
  assert.equal(p.approve().phase, 'human-pr');
  const agents = checkpointOf(p);
  assert.deepEqual(agents.automation, { budgetOnly: true, checks: [] });
  const snapshot = budgets.checkBudget(read(join(p.cwd, '.agents/factory/workflows/demo.json')));
  // costs holds the micros of each charge (null for an unknown cost); estimates the operator estimates by charge index.
  function priced(costs, estimates = {}, patch = {}) {
    const a = structuredClone(agents);
    a.taskBudget.charges.forEach((charge, i) => {
      charge.costMicros = costs[i];
      Object.assign(a.taskBudget.calls[i], { costMicros: costs[i], costSource: costs[i] === null ? null : 'reported' });
    });
    const value = i => costs[i] ?? estimates[i] ?? null;
    const sum = list => list.reduce((total, i) => total === null || value(i) === null ? null : total + value(i), 0);
    const indexes = costs.map((_, i) => i);
    a.usage.costMicros = sum(indexes);
    for (const role of ['Architect', 'Implementer', 'Reviewer']) {
      a.byRole[role].costMicros = sum(indexes.filter(i => a.taskBudget.charges[i].role === role));
    }
    Object.assign(a.taskBudget, patch);
    return a;
  }
  const check = run => budgets.validateCharges(run, snapshot);
  const save = run => put(join(p.cwd, '.agents/factory/agents/demo.json'), run);
  return { p, agents, priced, check, save };
}

test('ceiling raises of a budget-only task replay after the call they follow, ascending and above the usage', t => {
  const { agents, priced, check } = budgetOnlyTask(t);
  assert.equal(check(agents).costMicros, 10000000);
  const cent = 10000;
  const limits = costMicros => ({ ...agents.taskBudget.effectiveLimits, costMicros });
  // The Implementer call overran the $10 ceiling, and the raise to $12 replays right after it.
  const overrun = [cent, cent, 9985000, cent];
  const raised = priced(overrun, {}, { ceilingRaises: [{ after: 3, costMicros: 12000000 }], effectiveLimits: limits(12000000) });
  assert.equal(check(raised).costMicros, 12000000);
  assert.throws(() => check(priced(overrun)), /Invalid taskBudget/, 'an overrun before another call needs a raise');
  for (const costMicros of [10004000, 10005000]) {
    assert.throws(() => check(priced(overrun, {}, { ceilingRaises: [{ after: 3, costMicros }], effectiveLimits: limits(costMicros) })),
      /Invalid taskBudget/, 'a raise not above the usage');
  }
  // A raise after the last call, for example one too small that paused again, must still exceed the usage.
  const late = [cent, cent, cent, 9990000];
  assert.equal(check(priced(late, {}, { ceilingRaises: [{ after: 4, costMicros: 11000000 }], effectiveLimits: limits(11000000) })).costMicros, 11000000);
  assert.throws(() => check(priced(late, {}, { ceilingRaises: [{ after: 4, costMicros: 10010000 }], effectiveLimits: limits(10010000) })),
    /Invalid taskBudget/, 'a last raise not above the usage');
  // A forecast pause raises after a call that did not overrun.
  const plain = [cent, cent, cent, cent];
  assert.equal(check(priced(plain, {}, { ceilingRaises: [{ after: 2, costMicros: 11000000 }], effectiveLimits: limits(11000000) })).costMicros, 11000000);
  const two = [{ after: 2, costMicros: 11000000 }, { after: 3, costMicros: 12000000 }];
  assert.equal(check(priced(plain, {}, { ceilingRaises: two, effectiveLimits: limits(12000000) })).costMicros, 12000000);
  for (const ceilingRaises of [[], [{ after: 2, costMicros: 11000000, by: 'user' }], [{ after: 2 }],
    [{ after: 2, costMicros: 12000000 }, { after: 3, costMicros: 11000000 }],
    [{ after: 2, costMicros: 11000000 }, { after: 2, costMicros: 12000000 }], [{ after: 5, costMicros: 12000000 }],
    [{ after: 0, costMicros: 12000000 }]]) {
    assert.throws(() => check(priced(plain, {}, { ceilingRaises, effectiveLimits: limits(12000000) })), /Invalid taskBudget/,
      JSON.stringify(ceilingRaises));
  }
  assert.throws(() => check(priced(plain, {}, { ceilingRaises: [{ after: 2, costMicros: 11000000 }] })), /Invalid taskBudget/,
    'the effective limits must match the replay');
  assert.throws(() => check(priced(plain, {}, { ceilingRaises: [{ after: 2, costMicros: 11000000 }], effectiveLimits: limits(11000000),
    tokenRaises: [{ after: 2, tokens: 100 }] })), /Invalid taskBudget/, 'not together with token raises');
  const numeric = { ...priced(plain, {}, { ceilingRaises: [{ after: 2, costMicros: 11000000 }], effectiveLimits: limits(11000000) }),
    automation: { maxRepairs: 1, completions: 2, checks: [] } };
  assert.throws(() => check(numeric), /Invalid taskBudget/, 'only a budget-only task');
  assert.equal(check({ ...priced(plain), automation: numeric.automation }).costMicros, 10000000);
});

test('operator estimates replace an unknown cost in the sums and an overrun or unknown last cost is valid in any phase', t => {
  const { agents, priced, check } = budgetOnlyTask(t);
  const cent = 10000;
  const unknown = [cent, cent, null, cent];
  const estimate = { operatorCosts: [{ index: 2, costMicros: 800000 }] };
  assert.equal(check(priced(unknown, { 2: 800000 }, estimate)).costMicros, 10000000);
  assert.throws(() => check(priced(unknown)), /Invalid taskBudget/, 'an unknown cost before another call');
  assert.throws(() => check(priced([cent, cent, cent, cent], {}, { operatorCosts: [{ index: 1, costMicros: cent }] })),
    /Invalid taskBudget/, 'an estimate for a known cost');
  assert.throws(() => check(priced(unknown, {}, estimate)), /Invalid taskBudget/, 'the usage must include the estimate');
  for (const operatorCosts of [[], [{ index: 1, costMicros: 800000 }], [{ index: 2, costMicros: 800000, note: 'x' }],
    [{ index: 2, costMicros: -1 }], [{ index: 4, costMicros: 1 }]]) {
    assert.throws(() => check(priced(unknown, { 2: 800000 }, { operatorCosts })), /Invalid taskBudget/, JSON.stringify(operatorCosts));
  }
  assert.throws(() => check({ ...priced(unknown, { 2: 800000 }, estimate), automation: { maxRepairs: 1, completions: 2, checks: [] } }),
    /Invalid taskBudget/, 'only a budget-only task');
  // After a final approval the last call may have overrun or have no cost: verification follows, and so may a pause.
  const numeric = { maxRepairs: 1, completions: 2, checks: [] };
  for (const last of [9990000, null]) {
    const run = priced([cent, cent, cent, last]);
    assert.equal(run.phase, 'verify');
    assert.equal(check(run).costMicros, 10000000);
    assert.equal(check({ ...run, phase: 'budget' }).costMicros, 10000000);
    assert.throws(() => check({ ...run, automation: numeric }), /Invalid taskBudget/, 'a numeric policy keeps its stop');
    assert.equal(check({ ...run, automation: numeric, phase: 'budget' }).costMicros, 10000000);
  }
  assert.throws(() => check(priced([cent, 9990000, cent, cent])), /Invalid taskBudget/, 'not before another call');
  assert.equal(agents.taskBudget.ceilingRaises, undefined);
});

test('a budget-only task with a ceiling raise or an operator estimate is not budget history', t => {
  const { agents, priced, save, p } = budgetOnlyTask(t);
  const before = budgets.budgetCheck(p.cwd, 'demo').status;
  assert.notEqual(before, 'ineligible');
  const cent = 10000;
  const limits = { ...agents.taskBudget.effectiveLimits, costMicros: 11000000 };
  save(priced([cent, cent, cent, cent], {}, { ceilingRaises: [{ after: 2, costMicros: 11000000 }], effectiveLimits: limits }));
  assert.equal(budgets.budgetCheck(p.cwd, 'demo').status, 'ineligible');
  save(priced([cent, cent, null, cent], { 2: cent }, { operatorCosts: [{ index: 2, costMicros: cent }] }));
  assert.equal(budgets.budgetCheck(p.cwd, 'demo').status, 'ineligible');
  save(agents);
  assert.equal(budgets.budgetCheck(p.cwd, 'demo').status, before);
});
