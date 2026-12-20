import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { statusReply } from './fixtures/factory-auth.js';
import assert from 'node:assert/strict';
import fs, { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runAgents } from '../scripts/factory-agents.mjs';
import { statusReport } from '../scripts/factory-status.mjs';
import { readLive } from '../scripts/factory-live.mjs';
import { readPlan } from '../scripts/factory.mjs';
import { workflow } from '../scripts/factory-workflow.mjs';

function fixture(t, { quick = false, strict = false, limits = { repairs: 1 }, behavior = '' } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'agents-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const adapter = join(cwd, 'adapter with spaces.mjs');
  const config = join(cwd, 'limits.json');
  const intake = join(cwd, 'ticket.json');
  const file = join(cwd, '.agents/factory/agents/demo.json');
  const ticket = 'PRIVATE $(touch injected)';
  writeFileSync(intake, JSON.stringify({ ticket, files: 1, quick, local: true, knownCheck: true, highRisk: strict }));
  workflow(['intake', 'demo', intake], { cwd });
  writeFileSync(config, JSON.stringify(limits));
  writeFileSync(adapter, `${statusReply.adapter}
    import fs from 'node:fs';
    const req = JSON.parse(fs.readFileSync(0, 'utf8'));
    fs.appendFileSync('calls', JSON.stringify(req) + '\\n');
    const reply = { agent: req.role, summary: 'PRIVATE ' + req.role, tokens: 3, costMicros: 5 };
    ${behavior}
    console.log(JSON.stringify(reply));
  `);
  const invoke = (opts = {}) => runAgents(['run', 'demo', adapter, config], { cwd, checkPlan: green, ...opts });
  const calls = () => readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  return { cwd, adapter, config, file, calls, invoke, ticket };
}

test('an undeclared direct adapter cannot run even for discovery or reserve a call', t => {
  const f = fixture(t);
  const declared = readFileSync(f.adapter, 'utf8');
  writeFileSync(f.adapter, `import fs from 'node:fs';
    fs.writeFileSync('executed', 'PRIVATE');
    ${statusReply.adapter}
  `);
  const result = f.invoke();
  assert.equal(result.phase, 'auth-blocked');
  assert.equal(result.reason, 'UNSUPPORTED_ADAPTER');
  assert.equal(result.provider, 'adapter');
  assert.match(result.message, /factory-auth-status-v1/);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|adapter with spaces/);
  assert.ok(!existsSync(join(f.cwd, 'executed')));
  assert.ok(!existsSync(f.file));

  writeFileSync(f.adapter, declared);
  assert.equal(f.invoke().phase, 'review');
  assert.deepEqual(f.calls().map(call => call.role), ['Architect']);
});

test('real Node adapter receives inert ticket and pauses privately for review', t => {
  const f = fixture(t);
  const output = f.invoke();
  assert.equal(output.phase, 'review');
  assert.equal(output.next, '/opsx:review demo');
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
  assert.equal(f.calls()[0].identity, 'ticket:' + f.ticket);
  assert.equal(f.calls()[0].role, 'Architect');
  assert.equal(statSync(f.file).mode & 0o077, 0);
  assert.ok(!existsSync(join(f.cwd, 'injected')));
  assert.throws(fixture(t, { quick: true }).invoke, /intake/);
});

test('changed intake, limits or adapter cannot resume a bound run', t => {
  for (const type of ['intake', 'limits', 'adapter']) {
    const f = fixture(t);
    f.invoke();
    if (type === 'adapter') appendFileSync(f.adapter, '\n// edit');
    if (type === 'limits') writeFileSync(f.config, '{"repairs":3}');
    if (type === 'intake') {
      const path = join(f.cwd, '.agents/factory/workflows/demo.json');
      writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path)), identity: 'ticket:other' }));
    }
    assert.throws(f.invoke, /Binding/);
    assert.equal(f.calls().length, 1);
  }
});

test('invalid or interrupted launches are never replayed', t => {
  for (const behavior of ['reply.tokens = -1;', 'reply.summary = "";', 'process.exit(1);',
    'console.log("PRIVATE");', 'console.log("x".repeat(70000));']) {
    const f = fixture(t, { behavior });
    assert.equal(f.invoke().phase, 'uncertain');
    assert.equal(f.invoke().phase, 'uncertain');
    assert.equal(f.calls().length, 1);
  }
  const f = fixture(t, { behavior: 'while(true) {}' });
  assert.equal(f.invoke({ timeout: 200 }).phase, 'uncertain');
  assert.equal(f.invoke().phase, 'uncertain');
});

function reviewed(t, options = {}) {
  const f = fixture(t, options);
  const plan = { digest: 'approved', startedAt: 1 };
  const state = { gates: 0, blocked: false };
  function start([action, name]) {
    assert.deepEqual([action, name], ['start', 'demo']);
    state.gates++;
    if (state.blocked) return { phase: 'proposal', failed: true };
    const path = join(f.cwd, '.agents/factory/workflows/demo.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path)), phase: 'apply', run: plan }));
    return { phase: 'apply' };
  }
  const run = () => f.invoke({ start });
  assert.equal(run().phase, 'review');
  assert.equal(state.gates, 0);
  return { ...f, state, plan, run };
}

const repair = `
  if (req.role === 'Reviewer') {
    reply.verdict = req.remaining.repairs ? 'REQUEST CHANGES' : 'APPROVE';
    reply.summary = 'fix the issue';
  }
`;

test('Strict subprocess pilot hands feedback to repair, meters usage and never replays approval', t => {
  const f = reviewed(t, { strict: true, limits: { repairs: 1, tokens: 20, costMicros: 30 }, behavior: repair });
  const output = f.run();
  assert.equal(output.phase, 'verify');
  assert.match(output.next, /verify demo --reviewed$/);
  assert.deepEqual(output.usage, { tokens: 15, costMicros: 25 });
  assert.deepEqual(f.run(), output);
  assert.equal(f.state.gates, 4);
  const calls = f.calls();
  assert.deepEqual(calls.map(c => c.role), ['Architect', 'Implementer', 'Reviewer', 'Implementer', 'Reviewer']);
  assert.equal(calls[1].previous, 'PRIVATE Architect');
  assert.equal(calls[3].previous, 'fix the issue');
  assert.deepEqual(calls[4].remaining, { tokens: 8, costMicros: 10, repairs: 0 });
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE|fix the issue/);
});

const finding = {
  topic: 'report-scope', role: 'Reviewer', path: 'src/report.js', rule: 'Check the report scope.',
  example: 'The report included unrelated rows.', reason: 'Rows belong to separate projects.', benefit: 'Reports stay isolated.',
};
const line = patch => 'LEARNING_V1 ' + JSON.stringify({ ...finding, ...patch });
const requestChanges = patch => 'if (req.role === "Reviewer") Object.assign(reply, '
  + JSON.stringify({ verdict: 'REQUEST CHANGES', summary: line(), ...patch }) + ');';

function learningCache(cwd) {
  execFileSync('git', ['init', '--quiet'], { cwd });
  writeFileSync(join(cwd, '.gitignore'), '.agents/factory/\n');
  const file = join(cwd, '.agents/factory/learning/cache.json');
  return () => existsSync(file) ? JSON.parse(readFileSync(file)) : { observations: [], announced: [] };
}

const held = f => JSON.parse(readFileSync(f.file, 'utf8')).learningCandidates;

test('Strict holds each accepted pattern once as a candidate before repair and writes no cache at review time', t => {
  const summary = [
    'PRIVATE feedback', line(), 'LEARNING_V1 {', ' ' + line({ role: 'Explorer' }), line({ source: 'forged' }),
    line({ role: 'Spec Reviewer', example: 'Later example.' }), line({ role: 'Implementer' }),
  ].join('\r\n').padEnd(4096);
  const f = reviewed(t, { strict: true, behavior: repair + 'if (req.remaining.repairs) { ' + requestChanges({ summary }) + ' }' });
  const cache = learningCache(f.cwd);
  mkdirSync(join(f.cwd, 'openspec'));
  const incidents = ['Spec Reviewer', 'Implementer'].map((role, i) => ({
    ...finding, source: 'earlier', ref: 'review-' + i, role, kind: 'review', example: 'A previous report mixed projects.',
  }));
  writeFileSync(join(f.cwd, 'openspec/learning.json'), JSON.stringify({ version: 1, incidents }));
  const out = f.run();
  assert.equal(out.phase, 'verify');
  assert.equal(f.calls()[3].previous, summary);
  assert.deepEqual(out.usage, { tokens: 15, costMicros: 25 });
  const candidates = held(f);
  assert.deepEqual(candidates.map(({ source, kind, role, example }) => [source, kind, role, example]), [
    ['demo', 'review', 'Spec Reviewer', finding.example], ['demo', 'review', 'Implementer', finding.example],
  ]);
  // Nothing reaches the cache before the person answers, so no draft can be offered from this run.
  assert.equal(existsSync(join(f.cwd, '.agents/factory/learning')), false);
  assert.deepEqual(cache().observations, []);
  assert.equal(out.learningSuggestion, undefined);
  assert.equal(f.run().learningSuggestion, undefined);
  assert.deepEqual(held(f), candidates);
  assert.doesNotMatch(JSON.stringify(out), /PRIVATE|LEARNING_V1|forged|Later example/);
  assert.equal(f.calls().length, 5);
});

test('legacy final repairs hold only independent, accepted and fully accounted review findings', t => {
  for (const [patch, phase, accepted = false] of [
    [{}, 'blocked', true], [{ tokens: null, costMicros: null }, 'blocked', true],
    [{ agent: ' Implementer ' }, 'blocked'], [{ agent: ' ' }, 'uncertain'],
    [{ verdict: 'APPROVE' }, 'verify'], [{ verdict: 'OK' }, 'uncertain'], [{ verdict: undefined }, 'uncertain'],
    [{ summary: 'Plain review feedback' }, 'blocked'], [{ summary: line().padEnd(4097) }, 'uncertain'],
    [{ usageOnly: true }, 'blocked'], [{ tokens: Number.MAX_SAFE_INTEGER }, 'uncertain'],
  ]) {
    const f = reviewed(t, { limits: { repairs: 0 }, behavior: requestChanges(patch) });
    learningCache(f.cwd);
    const output = f.run();
    assert.equal(output.phase, phase);
    assert.deepEqual(f.run(), output);
    assert.equal(held(f)?.length ?? 0, Number(accepted), JSON.stringify(patch));
    assert.equal(existsSync(join(f.cwd, '.agents/factory/learning')), false);
    assert.equal(f.calls().length, 3);
    assert.doesNotMatch(JSON.stringify(output), /PRIVATE|LEARNING_V1|report-scope/);
  }
});

test('review accounting alone cannot hold a candidate if the final checkpoint save fails', t => {
  const f = reviewed(t, { limits: { repairs: 0 }, behavior: requestChanges() });
  const cache = learningCache(f.cwd);
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === f.file && JSON.parse(readFileSync(from)).phase === 'blocked') throw Error('PRIVATE write error');
    return rename(from, to);
  };
  syncBuiltinESMExports();
  try {
    assert.equal(f.run().phase, 'uncertain');
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
  const state = JSON.parse(readFileSync(f.file));
  assert.equal(state.reserved, 'Reviewer');
  assert.deepEqual(state.usage, { tokens: 9, costMicros: 15 });
  assert.equal(state.learningCandidates, undefined);
  assert.equal(f.run().phase, 'uncertain');
  assert.equal(f.calls().length, 3);
  assert.deepEqual(cache().observations, []);
});

test('an unavailable learning cache no longer matters at review time: the candidate is held and nothing warns', t => {
  const f = reviewed(t, { behavior: repair + 'if (req.remaining.repairs) { ' + requestChanges() + ' }' });
  const output = f.run();
  assert.equal(output.phase, 'verify');
  assert.equal(output.learningWarning, undefined);
  assert.equal(held(f).length, 1);
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE|LEARNING_V1|report-scope/);
  assert.doesNotMatch(readFileSync(f.file, 'utf8'), /recordingFailed|learningWarning|invalidStart/);
  assert.equal(f.run().learningWarning, undefined);
  assert.equal(f.calls().length, 5);
});

test('a run holds at most five distinct candidates: the first five win and later ones are dropped without an error', t => {
  const seven = Array.from({ length: 7 }, (_, i) => line({ topic: 'topic-' + (i + 1), path: 'src/file-' + (i + 1) + '.js' }));
  const f = reviewed(t, { limits: { repairs: 1 }, behavior: requestChanges({ summary: ['PRIVATE note', ...seven].join('\n') }) });
  learningCache(f.cwd);
  const output = f.run();
  assert.equal(output.phase, 'blocked');
  // Two reviews with the same seven findings: still the first five, once each.
  assert.deepEqual(held(f).map(item => item.topic), ['topic-1', 'topic-2', 'topic-3', 'topic-4', 'topic-5']);
  assert.equal(f.calls().filter(call => call.role === 'Reviewer').length, 2);
  // A sixth candidate or a forged one written by hand makes the checkpoint invalid.
  const state = JSON.parse(readFileSync(f.file, 'utf8'));
  for (const candidates of [[...state.learningCandidates, state.learningCandidates[0]],
    [{ ...state.learningCandidates[0], rule: 'Changed by hand.' }], 'PRIVATE']) {
    writeFileSync(f.file, JSON.stringify({ ...state, learningCandidates: candidates }));
    assert.throws(() => f.run(), /Invalid checkpoint/);
    assert.equal(f.calls().filter(call => call.role === 'Reviewer').length, 2);
  }
});

test('the private text of a review never appears in a run result or a status', t => {
  const f = reviewed(t, { limits: { repairs: 0 }, behavior: requestChanges({ summary: 'PRIVATE finding text\n' + line() }) });
  learningCache(f.cwd);
  const output = f.run();
  assert.equal(output.phase, 'blocked');
  assert.equal(held(f).length, 1);
  const status = statusReport(f.cwd, 'demo');
  for (const shown of [JSON.stringify(output), JSON.stringify(status)]) assert.doesNotMatch(shown, /PRIVATE|LEARNING_V1/);
});

test('Quick, missing workflows and refused starts skip even malformed learning inputs', t => {
  const f = reviewed(t, { behavior: repair });
  const quick = fixture(t, { quick: true });
  for (const { cwd } of [f, quick]) {
    mkdirSync(join(cwd, 'openspec'));
    writeFileSync(join(cwd, 'openspec/learning.json'), 'PRIVATE');
  }
  f.state.blocked = true;
  for (const output of [
    quick.invoke({ providers: true }), f.run(), f.invoke({ providers: true }),
    runAgents(['run', 'missing', f.adapter, f.config], { cwd: f.cwd, providers: true }),
  ]) {
    assert.equal(output.phase, 'blocked');
    assert.equal(output.learningWarning, undefined);
    assert.equal(output.learningSuggestion, undefined);
  }
  f.state.blocked = false;
  const output = f.run();
  assert.equal(output.phase, 'verify');
  assert.ok(output.learningWarning);
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
});

test('blocked gates and changed reviewed plan prevent dispatch', t => {
  const f = reviewed(t, { behavior: repair });
  f.state.blocked = true;
  assert.equal(f.run().phase, 'blocked');
  assert.equal(f.calls().length, 1);
  f.state.blocked = false;
  const start = args => {
    const path = join(f.cwd, '.agents/factory/workflows/demo.json');
    const current = JSON.parse(readFileSync(path));
    const run = { ...f.plan, startedAt: ++f.state.gates };
    writeFileSync(path, JSON.stringify({ ...current, run }));
    return { phase: 'apply' };
  };
  assert.equal(f.invoke({ start }).phase, 'blocked');
  assert.equal(f.calls().length, 2);
});

test('rejects invalid verdict, same identity and exhausted repairs without additional launches', t => {
  for (const [behavior, phase] of [
    ['', 'uncertain'],
    ['reply.agent = "same"; reply.verdict = "APPROVE";', 'blocked'],
    ['reply.verdict = "REQUEST CHANGES";', 'blocked'],
  ]) {
    const f = reviewed(t, { behavior, limits: { repairs: 0 } });
    assert.equal(f.run().phase, phase);
    assert.equal(f.run().phase, phase);
    assert.equal(f.calls().length, 3);
  }
});

test('usage caps stop dispatch and unknown totals stay independent', t => {
  for (const [limits, behavior] of [
    [{ repairs: 0, tokens: 3 }, ''],
    [{ repairs: 0, costMicros: 4 }, ''],
    [{ repairs: 0, tokens: 100 }, 'reply.tokens = null;'],
    [{ repairs: 0, costMicros: 100 }, 'reply.costMicros = null;'],
  ]) {
    const f = fixture(t, { limits, behavior });
    let checks = 0;
    const first = f.invoke({ checkPlan() { checks++; return green(); } });
    assert.equal(checks, 1);
    assert.equal(first.phase, limits.tokens === 3 ? 'review' : 'budget');
    assert.equal(f.invoke().phase, 'budget');
    assert.equal(f.invoke().phase, 'budget');
    assert.equal(f.calls().length, 1);
  }
  const f = reviewed(t, { behavior: repair + "if(req.role === 'Architect') reply.tokens = null;" });
  const result = f.run();
  assert.deepEqual(result.usage, { tokens: null, costMicros: 25 });
  assert.equal(result.next, 'node scripts/factory-workflow.mjs verify demo');
  const overflow = reviewed(t, { behavior: 'reply.tokens = Number.MAX_SAFE_INTEGER;' });
  assert.equal(overflow.run().phase, 'uncertain');
  assert.equal(overflow.calls().length, 2);
});

test('a damaged checkpoint cannot replay the architect or expose arbitrary usage', t => {
  const f = fixture(t);
  f.invoke();
  const state = JSON.parse(readFileSync(f.file));
  for (const bad of [null, { ...state, phase: 'Architect' }, { ...state, phase: 'Reviewer' },
    { ...state, repairs: -1 }, { ...state, usage: { tokens: 'PRIVATE', costMicros: 5 } }]) {
    writeFileSync(f.file, JSON.stringify(bad));
    assert.throws(f.invoke, /checkpoint/i);
  }
  assert.equal(f.calls().length, 1);
});

test('failed review command preserves usage and resumes only at implementation', t => {
  const f = reviewed(t, { behavior: repair });
  const result = f.invoke({ start() { throw Error('PRIVATE'); } });
  assert.equal(result.phase, 'blocked');
  assert.deepEqual(result.usage, { tokens: 3, costMicros: 5 });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.equal(f.run().phase, 'verify');
  assert.equal(f.calls().length, 5);
});

const report = (...errors) => ({
  status: errors.length ? 1 : 0,
  stdout: JSON.stringify({ pass: !errors.length, errors, warnings: ['PRIVATE warning'] }),
  stderr: 'PRIVATE log',
});
const green = () => report();

function enhanced(t, behavior = '', overrides = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'analysis fixture '));
  const original = process.env.PATH;
  t.after(() => {
    process.env.PATH = original;
    rmSync(cwd, { recursive: true, force: true });
  });
  process.env.PATH = cwd;
  const store = join(cwd, '.agents/factory');
  const file = join(store, 'agents/demo.json');
  const state = join(store, 'workflows/demo.json');
  const read = path => JSON.parse(readFileSync(path));
  const put = (path, value) => writeFileSync(path, JSON.stringify(value));
  const limits = { repairs: 1, tokens: 140, costMicros: 1000, initialCostMicros: 800, reviewerReserve: { tokens: 20, costMicros: 100 }, ...overrides };
  const base = { tokens: 140, timeMs: 30000, repairs: 1, verify: 2 };
  const executors = { Architect: 'claude', Implementer: 'claude', Reviewer: 'claude' };
  const taskBudget = { mode: 'hard', profile: { Standard: base, Strict: base, executors }, global: { ...base, tokens: 400 } };
  const decision = { offerDigest: 'a'.repeat(64), answer: 'yes' };
  const input = join(cwd, 'ticket.json');
  put(input, { description: 'Migration', files: 2, quick: false, local: false, knownCheck: true, highRisk: true, taskBudget });
  workflow(['intake', 'demo', input], { cwd, prompt: { limits, analysisDecision: decision } });
  const config = join(cwd, 'limits.json');
  const providers = join(cwd, 'providers.json');
  put(config, limits);
  put(providers, Object.fromEntries(Object.keys(executors).map(role => [role, { provider: 'claude' }])));
  writeFileSync(join(cwd, 'claude'), '#!' + process.execPath + '\n' + `
    ${statusReply.claude}
    const fs = require('node:fs');
    const request = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\\n').pop());
    const {slot, role, proposals} = request;
    const run = JSON.parse(fs.readFileSync('.agents/factory/agents/demo.json'));
    fs.appendFileSync('calls', JSON.stringify(request) + '\\n');
    if (slot) {
      if (run.reserved !== 'Architect' || run.byRole.Architect.attempts !== 1 || run.analysis.slots.length !== 3) process.exit(3);
      fs.writeFileSync('ready-' + slot, '');
      const until = Date.now() + 4000;
      while (![1,2,3].every(i => fs.existsSync('ready-' + i))) {
        if (Date.now() > until) process.exit(4);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    const reply = {type:'result', is_error:false, session_id: role ?? 'session-' + slot,
      costMicros: slot ? slot * 10 : 15, usage: {total_tokens: slot ? slot * 10 : 15},
      result: JSON.stringify({summary: slot ? 'PRIVATE-' + slot : proposals ? 'PRIVATE-SYNTHESIS' : 'ok',
        verdict: role === 'Reviewer' ? 'APPROVE' : undefined})};
    ${behavior}
    console.log(JSON.stringify(reply));
  `, { mode: 0o700 });
  let clock = 0;
  const invoke = (options = {}) => runAgents(['run', 'demo', providers, config], {
    cwd, providers: true, checkPlan: green, confirmedAnalysis: decision, now: () => clock += 10, ...options,
  });
  const calls = () => existsSync(join(cwd, 'calls'))
    ? readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n').map(JSON.parse) : [];
  const start = () => {
    put(state, { ...read(state), phase: 'apply', run: { digest: 'approved', startedAt: 1 } });
    return { phase: 'apply' };
  };
  return { cwd, store, file, state, read, put, invoke, calls, start, status: () => statusReport(cwd, 'demo') };
}

test('routed reviews use the accounted session fingerprint and exclude usage-only replies', async t => {
  const git = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  for (const [label, session, malformed, expected] of [
    ['independent', ' Reviewer ', false, 1], ['same session', ' Implementer ', false, 0],
    ['usage only', ' Reviewer ', true, 0],
  ]) await t.test(label, t => {
    const result = JSON.stringify({ verdict: 'REQUEST CHANGES', summary: line(), ...(malformed && { extra: true }) });
    const patch = JSON.stringify({ session_id: session, result });
    const f = enhanced(t, 'if (role === "Reviewer") Object.assign(reply, ' + patch + ');', { repairs: 0 });
    symlinkSync(git, join(f.cwd, 'git'));
    const cache = learningCache(f.cwd);
    assert.equal(f.invoke().phase, 'review');
    const out = f.invoke({ start: f.start });
    assert.equal(out.phase, malformed ? 'uncertain' : 'budget');
    const saved = f.read(f.file);
    const fingerprint = createHash('sha256').update(session.trim()).digest('hex');
    assert.equal(saved.taskBudget.calls.at(-1).fingerprint, fingerprint);
    assert.equal(saved.reserved, malformed ? 'Reviewer' : undefined);
    // An independent finding is held in the checkpoint for the person's answer; the cache stays untouched.
    assert.equal(saved.learningCandidates?.length ?? 0, expected);
    assert.deepEqual(cache().observations, []);
    assert.equal(f.calls().length, 6);
    assert.ok(!JSON.stringify([out, cache()]).includes(fingerprint));
  });
});

test('Strict analysis overlaps three isolated sessions, charges one interval, checks only the consolidated plan and repair', t => {
  const f = enhanced(t);
  let checks = 0;
  const out = f.invoke({ checkPlan: () => ++checks === 1 ? report('Fix headings') : green() });
  assert.equal(out.phase, 'review', JSON.stringify(out));
  assert.equal(checks, 2);
  const calls = f.calls();
  assert.deepEqual(calls.slice(0, 3).map(c => c.slot).sort(), [1, 2, 3]);
  for (const call of calls.slice(0, 3)) {
    assert.equal(call.proposals, undefined);
    assert.deepEqual(call.remaining, { repairs: 1, costMicros: 200, tokens: 30 });
  }
  assert.deepEqual(calls[3].proposals, ['PRIVATE-1', 'PRIVATE-2', 'PRIVATE-3']);
  assert.equal(calls[4].previous, 'Fix headings');
  assert.equal(calls[4].proposals, undefined);
  assert.deepEqual(out.byRole.Architect, { attempts: 3, tokens: 90, costMicros: 90 });
  assert.equal(f.read(f.file).timeMs, 30);
  const evidence = f.read(f.file).taskBudget.calls;
  assert.deepEqual(evidence.map(c => [c.role, c.attempt, c.slot, c.tokens]), [
    ['Architect', 1, 1, 10], ['Architect', 1, 2, 20], ['Architect', 1, 3, 30],
    ['Architect', 2, null, 15], ['Architect', 3, null, 15],
  ]);
  assert.deepEqual(out.analysis.slots, [1, 2, 3].map(slot =>
    ({ slot, outcome: 'ok', tokens: 10 * slot, costMicros: 10 * slot })));
  assert.equal(out.analysis.synthesis.tokens, 15);
  const live = readLive(f.cwd, 'demo');
  assert.deepEqual(live.journal.calls.map(c => c.tokens.total), [10, 20, 30, 15, 15]);
  assert.deepEqual(f.status().agents.analysis, out.analysis);
  for (const { fingerprint } of evidence) assert.ok(!JSON.stringify([live, out, f.status()]).includes(fingerprint));
  assert.doesNotMatch(JSON.stringify([live, out, f.status(), f.read(f.file), calls[4]]), /PRIVATE-/);
  assert.equal(f.invoke({ start: () => ({ failed: true }) }).phase, 'blocked');
  assert.equal(f.calls().length, 5);
  const end = f.invoke({ start: f.start });
  assert.equal(end.phase, 'verify');
  assert.equal(f.status().taskBudget.tokens.used, 120);
  assert.deepEqual(f.calls().slice(5).map(c => c.role), ['Implementer', 'Reviewer']);
});

test('Strict analysis gives every parallel call its own end time in the journal', t => {
  const f = enhanced(t, 'if (slot) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, slot * 200);');
  assert.equal(f.invoke().phase, 'review');
  const [first, second, third] = readLive(f.cwd, 'demo').journal.calls;
  for (const call of [first, second, third]) {
    assert.equal(call.action, 'result-recorded');
    assert.ok(call.endedAt >= call.startedAt);
  }
  assert.ok(third.endedAt - first.endedAt >= 200, [first, second, third].map(call => call.endedAt - call.startedAt).join());
  assert.ok(first.endedAt <= second.endedAt && second.endedAt <= third.endedAt);
});

test('A missing launch decision or changed checkpoint cannot authorize analysis or a continuation', t => {
  const f = enhanced(t);
  assert.equal(f.invoke({ confirmedAnalysis: undefined }).phase, 'blocked');
  assert.deepEqual(f.calls(), []);
  assert.equal(f.invoke().phase, 'review');
  const original = f.read(f.file);
  const workflow = f.read(f.state);
  for (const change of [
    (a, w) => w.prompt.analysisDecision.answer = 'no',
    (a, w) => w.prompt.analysisDecision.offerDigest = 'b'.repeat(64),
    (a, w) => w.prompt.limits.costMicros++,
    (a, w) => w.triage.recommended = 'Standard',
    a => a.analysis.slots[0] = 2,
    a => a.taskBudget.charges[0].items[2].slot = 1,
    a => a.taskBudget.charges[0].items[0].costMicros++,
    a => a.taskBudget.charges[0].items[0].tokens = null,
    a => a.taskBudget.charges[0].items[0].outcome = 'invalid',
    a => delete a.taskBudget.calls,
    a => a.taskBudget.calls.pop(),
    a => a.taskBudget.calls[0].slot = 2,
    a => a.taskBudget.calls[3].attempt = 1,
    a => a.taskBudget.calls[3].executor = 'codex',
    a => a.taskBudget.calls[3].role = 'Reviewer',
    a => a.taskBudget.calls[0].extra = true,
    a => delete a.taskBudget.calls[0].cacheWrite,
    a => a.taskBudget.calls[0].output = 11,
    a => a.taskBudget.calls[0].costSource = null,
    a => a.taskBudget.calls[0].fingerprint = 'A'.repeat(64),
    (a, w) => w.taskBudget.version = 2,
    (a, w) => w.taskBudget.version = 4,
    a => a.planningRepairs++,
  ]) {
    const a = structuredClone(original);
    const w = structuredClone(workflow);
    change(a, w);
    f.put(f.state, w);
    f.put(f.file, a);
    assert.equal(f.status().taskBudget.state, 'unavailable');
    assert.equal(f.invoke({ start: f.start }).phase, 'blocked');
    assert.deepEqual(f.read(f.file), a);
    assert.deepEqual(f.read(f.state), w);
  }
  f.put(f.state, workflow);
  for (const attempts of [1, 2]) {
    const a = structuredClone(original);
    a.phase = 'uncertain';
    a.reserved = 'Architect';
    a.previous = null;
    a.byRole.Architect.attempts = attempts;
    const [batch] = a.taskBudget.charges.splice(0, 2);
    a.taskBudget.charges.push(batch);
    a.taskBudget.calls.length = batch.items.length;
    a.timeMs = batch.timeMs;
    for (const key of ['tokens', 'costMicros']) a.usage[key] = a.byRole.Architect[key] = batch[key];
    f.put(f.file, a);
    assert.equal(f.invoke().phase, 'uncertain');
    assert.equal(f.invoke({ raiseTokens: 200 }).phase, 'blocked');
  }
  assert.equal(f.calls().length, 4);
});

test('An empty analysis share cannot launch even one worker', t => {
  const f = enhanced(t, '', { initialCostMicros: 3 });
  assert.equal(f.invoke().phase, 'budget');
  assert.equal(f.invoke().phase, 'budget');
  assert.equal(f.status().agents.byRole.Architect.attempts, 0);
  assert.deepEqual(f.calls(), []);
  const stopped = f.read(f.file);
  f.put(f.file, { ...stopped, budgetResume: 'review' });
  assert.equal(f.status().taskBudget.state, 'unavailable');
  assert.equal(f.invoke({ raiseTokens: 200 }).phase, 'blocked');
});

test('An approved enhanced plan survives an Implementer token increase without another batch', t => {
  const f = enhanced(t, 'if(role==="Implementer") reply.usage.total_tokens=60');
  assert.equal(f.invoke().phase, 'review');
  const dir = join(f.cwd, 'openspec/changes/demo');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'tasks.md'), '- [ ] 1.1 Verify');
  const start = args => workflow(args, { cwd: f.cwd, execute() {
    const record = { digest: 'approved', startedAt: 1, attempts: 0 };
    f.put(join(f.store, 'demo.json'), record);
    return record;
  } });
  assert.equal(f.invoke({ start }).phase, 'budget');
  assert.equal(f.invoke({ start, raiseTokens: 200 }).phase, 'Reviewer');
  assert.equal(f.invoke({ start }).phase, 'verify');
  assert.deepEqual(f.calls().slice(3).map(c => c.role), ['Architect', 'Implementer', 'Reviewer']);
});

test('Manual Strict verification after a lost code reply preserves the reservation and the approved run', async t => {
  for (const role of ['Implementer', 'Reviewer']) await t.test(role, t => {
    const f = enhanced(t, 'if(role === "' + role + '") process.exit(2)');
    assert.equal(f.invoke().phase, 'review');
    const dir = join(f.cwd, 'openspec/changes/demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'tasks.md'), '- [ ] 1.1 Verify');
    mkdirSync(join(dir, 'specs/demo'), { recursive: true });
    for (const file of ['design', 'proposal', 'apply-notes', 'specs/demo/spec']) writeFileSync(join(dir, file + '.md'), file);
    writeFileSync(join(dir, 'review.md'), 'Verdict: APPROVE');
    const evidence = { change: 'demo', key: 'a'.repeat(16), evidenceId: 'b'.repeat(64), scope: 'full', reused: true };
    const record = { digest: readPlan(dir).digest, startedAt: 1, attempts: 0, planDrift: false, evidence };
    const commands = [];
    const run = args => workflow(args, {
      cwd: f.cwd,
      execute([action]) {
        commands.push(action);
        if (action === 'verify') Object.assign(record, { passed: true, attempts: record.attempts + 1 });
        f.put(join(f.store, 'demo.json'), record);
        return record;
      },
      report: () => ({ change: 'demo', checks: [{ status: 'PASS', ...evidence }] }),
    });
    assert.equal(f.invoke({ start: run }).phase, 'uncertain');
    const stopped = f.read(f.file);
    const dispatches = f.calls();
    assert.equal(stopped.reserved, role);
    assert.equal(stopped.taskBudget.calls.length, dispatches.length - 1);
    assert.equal(f.status().taskBudget.usd.spentUsd, null);
    const initial = commands.length;
    assert.throws(() => run(['start', 'demo']), /In-depth planning must finish before reviewed start/);
    assert.throws(() => run(['verify', 'demo']), /In-depth planning must finish before reviewed start/);
    const verify = () => run(['verify', 'demo', '--reviewed']);
    f.put(f.file, { ...stopped, plan: { ...stopped.plan, startedAt: 2 } });
    assert.throws(verify, /In-depth planning must finish before reviewed start/);
    f.put(f.file, stopped);
    assert.equal(verify().phase, 'verified');
    assert.deepEqual(commands.slice(initial), ['verify']);
    assert.deepEqual(f.read(f.file), stopped);
    assert.equal(f.invoke({ start: run }).phase, 'uncertain');
    assert.deepEqual(f.calls(), dispatches);
    assert.equal(f.status().taskBudget.usd.spentUsd, null);
  });
});

test('Enhanced token increases resume only after the separately charged synthesis', t => {
  const f = enhanced(t, 'if(proposals) reply.usage.total_tokens=70');
  assert.equal(f.invoke().phase, 'budget');
  assert.equal(f.invoke({ raiseTokens: 200 }).phase, 'review');
  assert.deepEqual(f.read(f.file).taskBudget.tokenRaises, [{ after: 2, tokens: 200 }]);
  assert.equal(f.invoke({ start: f.start }).phase, 'verify');
  assert.equal(f.status().taskBudget.tokens.used, 160);
  assert.equal(f.calls().length, 6);
});

test('Replacing the planning executable during analysis blocks synthesis without losing usage', t => {
  const f = enhanced(t, 'if(slot===1) fs.appendFileSync("claude", " ")');
  const result = f.invoke();
  assert.equal(result.phase, 'planning-blocked');
  assert.equal(result.usage.costMicros, 60);
  assert.equal(f.status().taskBudget.usd.spentUsd, 0.00006);
  assert.equal(f.invoke().phase, 'blocked');
  assert.equal(f.calls().length, 3);
});

test('Analysis does not replay interrupted, over-budget, incomplete or duplicated sessions', async t => {
  for (const [label, behavior, phase, spent, count] of [
    ['worker failed', 'if(slot===2)process.exit(2)', 'budget', null, 3],
    ['price unknown', 'if(slot===2)delete reply.costMicros', 'budget', null, 3],
    ['invalid reply', 'if(slot===2)reply.result="bad"', 'planning-blocked', 60, 3],
    ['over share', 'if(slot===2)reply.costMicros=201', 'budget', 241, 3],
    ['duplicate', 'if(slot===2)reply.session_id="session-1"', 'planning-blocked', 60, 3],
    ['reused synthesis', 'if(proposals)reply.session_id="session-3"', 'planning-blocked', 75, 4],
    ['hold', `if(slot===1){fs.mkdirSync('.agents/factory/holds');fs.writeFileSync('.agents/factory/holds/demo.json','{"kind":"pause","at":1}')}`, 'planning-blocked', 60, 3],
  ]) await t.test(label, t => {
    const f = enhanced(t, behavior);
    const out = f.invoke();
    assert.equal(out.phase, phase);
    assert.equal(out.usage.costMicros, spent);
    assert.equal(out.analysis.slots[0].tokens, 10);
    assert.equal(out.analysis.slots[2].tokens, 30);
    if (label === 'worker failed') {
      assert.deepEqual(out.diagnostic, { provider: 'claude', role: 'Architect', slot: 2, reason: 'PROCESS_FAILED', exitCode: 2 });
      assert.deepEqual(f.read(f.file).taskBudget.calls[1], {
        role: 'Architect', attempt: 1, slot: 2, executor: 'claude', kind: 'unknown',
        fingerprint: null, freshInput: null, output: null, cacheRead: null, cacheWrite: null,
        tokens: null, costMicros: null, costSource: null,
      });
    }
    assert.equal(f.status().taskBudget.state, 'recorded');
    rmSync(join(f.store, 'holds/demo.json'), { force: true });
    assert.match(f.status().operator.operatorAction, /fresh consent/);
    const plan = join(f.cwd, 'openspec/changes/demo');
    mkdirSync(plan, { recursive: true });
    writeFileSync(join(plan, 'tasks.md'), '- [ ] 1.1 Plan already present');
    writeFileSync(join(plan, 'review.md'), 'Verdict: APPROVE');
    assert.throws(() => workflow(['start', 'demo'], { cwd: f.cwd,
      execute: () => ({ digest: 'approved', startedAt: 1 }) }), /In-depth planning must finish before reviewed start/);
    assert.equal(f.read(f.state).phase, 'proposal');
    assert.equal(f.invoke({ raiseTokens: 200 }).phase, 'blocked');
    assert.equal(f.invoke().phase, phase);
    assert.equal(f.calls().length, count);
  });
});

test('real offline Tier 1 returns both missing headings and checks the corrected plan', t => {
  const f = fixture(t, { behavior: `
    fs.mkdirSync(req.changeDir + '/specs/demo', { recursive: true });
    process.chdir(req.changeDir);
    fs.writeFileSync('proposal.md', \`## Why
Users need greetings.
## What Changes
Add greetings.
## Capabilities
New greetings.
## Impact
CLI.
\`);
    fs.writeFileSync('tasks.md', \`## 1. Greetings
- [ ] 1.1 Add greeting
  Files: hello.js
  Do: Print hello.
  Done-when: Output is hello.
\`);
    fs.writeFileSync('specs/demo/spec.md', !req.previous ? '## ADDED Requirements' : \`## ADDED Requirements
### Requirement: Greeting
The CLI SHALL print hello.
#### Scenario: Default
- **WHEN** invoked
- **THEN** hello appears
\`);
    if (req.previous?.includes('Non-goals') && req.previous.includes('Acceptance criteria'))
      fs.appendFileSync('proposal.md', '## Non-goals\\nNo flags.\\n## Acceptance criteria\\nPrint hello.');
  ` });
  symlinkSync(new URL('../node_modules', import.meta.url), join(f.cwd, 'node_modules'), 'junction');
  writeFileSync(join(f.cwd, 'package.json'), '{"name":"pilot","version":"1.0.0"}');
  const result = f.invoke({ checkPlan: undefined });
  assert.deepEqual(f.calls().map(c => c.role), ['Architect', 'Architect']);
  assert.match(f.calls()[1].previous, /Non-goals.*\n.*Acceptance criteria/);
  assert.match(f.calls()[1].previous, /no non-empty ADDED/);
  assert.doesNotMatch(f.calls()[1].previous, /npm notice/);
  assert.equal(result.phase, 'review');
});

test('the architect learns which scenarios a MODIFIED requirement dropped, from the real offline check', t => {
  const spec = (scenarios, text = 'The extension SHALL log the user in.') => '### Requirement: Login\n' + text + '\n'
    + scenarios.map(name => '\n#### Scenario: ' + name + '\n- **WHEN** it runs\n- **THEN** it works\n').join('');
  const f = fixture(t, { behavior: `
    fs.mkdirSync(req.changeDir + '/specs/ext', { recursive: true });
    process.chdir(req.changeDir);
    fs.writeFileSync('proposal.md', '## Why\\nLogin is slow for every user.\\n## What Changes\\nSilent login.\\n## Non-goals\\nNone.\\n## Acceptance criteria\\nWorks.\\n');
    fs.writeFileSync('tasks.md', '## 1. Login\\n- [ ] 1.1 Login\\n  Files: a.js\\n  Do: Log in.\\n  Done-when: It works.\\n');
    const kept = req.previous?.includes('"Cancelled by user"') ? 'Cancelled by user' : 'Cancelled in window';
    fs.writeFileSync('specs/ext/spec.md', '## MODIFIED Requirements\\n' + ${JSON.stringify(spec(['Default', '@']))}.replace('@', kept)
      .replace('log the user in.', 'log the user in silently.'));
  ` });
  mkdirSync(join(f.cwd, 'openspec/specs/ext'), { recursive: true });
  writeFileSync(join(f.cwd, 'openspec/specs/ext/spec.md'), '# ext Specification\n\n## Purpose\nDescribe how the extension signs users in, in every browser.\n\n## Requirements\n'
    + spec(['Default', 'Cancelled by user']));
  symlinkSync(new URL('../node_modules', import.meta.url), join(f.cwd, 'node_modules'), 'junction');
  writeFileSync(join(f.cwd, 'package.json'), '{"name":"pilot","version":"1.0.0"}');
  const result = f.invoke({ checkPlan: undefined });
  assert.deepEqual(f.calls().map(c => c.role), ['Architect', 'Architect']);
  const [header, detail] = f.calls()[1].previous.split('\n');
  assert.equal(header, "openspec validate --strict failed: Change 'demo' has issues");
  assert.match(detail, /^\[ERROR\] ext\/spec\.md: MODIFIED "Login" omits scenario\(s\) the current spec still has: "Cancelled by user"/);
  assert.equal(result.phase, 'review');
});

test('a long plan check report reaches the architect as whole findings and the rest is counted', t => {
  const f = fixture(t);
  const findings = Array.from({ length: 12 }, (_, i) => 'finding ' + i + ' ' + 'x'.repeat(480));
  let checks = 0;
  const output = f.invoke({ checkPlan: () => ++checks === 1 ? report('openspec validate --strict failed: Change \'demo\' has issues', ...findings) : green() });
  assert.equal(output.phase, 'review');
  const { previous } = f.calls()[1];
  assert.ok(previous.length <= 4096);
  const lines = previous.split('\n');
  assert.equal(lines[0], "openspec validate --strict failed: Change 'demo' has issues");
  assert.deepEqual(lines.slice(1, -1), findings.slice(0, lines.length - 2));
  assert.equal(lines.at(-1), '[' + (13 - lines.length + 1) + ' more findings not shown. The check runs again after this repair.]');
  // One finding longer than the limit is shown from its start, never dropped.
  const g = fixture(t);
  let again = 0;
  g.invoke({ checkPlan: () => ++again === 1 ? report('y'.repeat(5000)) : green() });
  assert.equal(g.calls()[1].previous, 'y'.repeat(4084) + ' [truncated]');
  // A report of a large plan passes 64 KiB with every validator line and is still read, not treated as unusable.
  const h = fixture(t);
  const many = Array.from({ length: 300 }, (_, i) => '[ERROR] s' + i + '/spec.md: ' + 'z'.repeat(280));
  const large = report("openspec validate --strict failed: Change 'demo' has issues", ...many);
  assert.ok(Buffer.byteLength(large.stdout) > 65536);
  let third = 0;
  assert.equal(h.invoke({ checkPlan: () => ++third === 1 ? large : green() }).phase, 'review');
  assert.ok(h.calls()[1].previous.length <= 4096);
  assert.match(h.calls()[1].previous, /^openspec validate --strict failed: Change 'demo' has issues\n\[ERROR\] s0\/spec\.md: /);
  assert.match(h.calls()[1].previous, /\n\[\d+ more findings not shown\. The check runs again after this repair\.\]$/);
});

test('planning replaces findings, reserves usage before checking and preserves code repairs', t => {
  for (const pass of [true, false]) {
    const f = fixture(t, { strict: true });
    const reports = [report('tasks.md:1', 'proposal.md:2'), report('artifact budget: large'), pass ? green() : report('third')];
    const output = f.invoke({ checkPlan() {
      const state = JSON.parse(readFileSync(f.file));
      assert.equal(state.phase, 'uncertain');
      assert.equal(state.usage.tokens, f.calls().length * 3);
      return reports.shift();
    } });
    assert.equal(output.phase, pass ? 'review' : 'planning-blocked');
    assert.deepEqual(output.usage, { tokens: 9, costMicros: 15 });
    const state = JSON.parse(readFileSync(f.file));
    assert.equal(state.planningRepairs, 2);
    assert.equal(state.repairs, 0);
    assert.doesNotMatch(JSON.stringify([state, output]), /warning|log|tasks.md|artifact budget|third/);
    assert.equal(f.invoke({ start: () => ({ failed: true }) }).phase, pass ? 'blocked' : 'planning-blocked');
    assert.deepEqual(f.calls().map(c => c.previous), [null, 'tasks.md:1\nproposal.md:2', 'artifact budget: large']);
    assert.ok(f.calls().every(c => c.remaining.repairs === 1));
  }
});

test('invalid or unavailable checks stop privately without partial feedback', t => {
  for (const child of [null, { ...green(), error: Error('PRIVATE ETIMEDOUT') },
    { ...green(), status: 1 }, { status: 1, stdout: 'PRIVATE' }, report('bad\0data'),
    report('  '), { ...green(), stderr: 'x'.repeat(4 * 1024 * 1024 + 1) },
    report('openspec validate --strict failed: npm error PRIVATE'),
    report('projected main specs: OpenSpec validation did not return a complete JSON report: PRIVATE')]) {
    const f = fixture(t);
    const output = f.invoke({ checkPlan: () => child });
    assert.equal(output.phase, 'planning-blocked');
    assert.deepEqual(f.invoke(), output);
    assert.doesNotMatch(JSON.stringify(output) + readFileSync(f.file), /PRIVATE/);
    assert.equal(f.calls().length, 1);
  }
});

test('planning caps and interrupted repairs stop durably', t => {
  for (const [key, cap] of [['tokens', 6], ['costMicros', 10]]) {
    for (const unknown of [true, false]) {
      const f = fixture(t, { limits: { repairs: 0, [key]: cap },
        behavior: unknown ? 'if (req.previous) reply.' + key + ' = null;' : '' });
      const output = f.invoke({ checkPlan: () => report('fix') });
      assert.equal(output.phase, 'budget');
      assert.equal(output.usage[key], unknown ? null : cap);
      assert.deepEqual(f.invoke(), output);
      assert.equal(f.calls().length, 2);
    }
  }
  const f = fixture(t, { behavior: 'if (req.previous) process.exit(1);' });
  assert.equal(f.invoke({ checkPlan: () => report('fix') }).phase, 'uncertain');
  assert.equal(f.invoke().phase, 'uncertain');
  assert.equal(f.calls().length, 2);
  const state = JSON.parse(readFileSync(f.file));
  assert.equal(state.planningRepairs, 1);
  writeFileSync(f.file, JSON.stringify({ ...state, planningRepairs: 3 }));
  assert.throws(f.invoke, /checkpoint/);
});

test('offline pilot charges actual overspend and never dispatches review', t => {
  const f = reviewed(t, { limits: { repairs: 1, tokens: 500000, reviewerReserve: { tokens: 50000 } },
    behavior: "reply.tokens = req.role === 'Architect' ? 154928 : 1006851; reply.costMicros = null;" });
  const out = f.run();
  assert.equal(out.phase, 'budget');
  assert.deepEqual(out.usage, { tokens: 1161779, costMicros: null });
  assert.deepEqual(out.byRole.Implementer, { attempts: 1, tokens: 1006851, costMicros: null });
  assert.equal(out.byRole.Reviewer.attempts, 0);
  assert.doesNotMatch(JSON.stringify(out), /PRIVATE/);
  assert.deepEqual(f.run(), out);
  assert.deepEqual(f.calls().map(c => c.remaining.tokens), [450000, 295072]);
});

test('cumulative role caps and unspent review reserve survive repairs and key reordering', t => {
  const limits = { repairs: 1, tokens: 16, costMicros: 25, reviewerReserve: { tokens: 7, costMicros: 10 },
    roles: { Architect: { tokens: 3 }, Implementer: { costMicros: 10 }, Reviewer: { tokens: 8 } } };
  const f = reviewed(t, { limits, behavior: repair });
  writeFileSync(f.config, JSON.stringify({ ...limits, roles: { Reviewer: { tokens: 9 } } }));
  assert.throws(f.run, /Binding/);
  writeFileSync(f.config, JSON.stringify({ ...limits, roles: Object.fromEntries(Object.entries(limits.roles).reverse()) }));
  const out = f.run();
  assert.equal(out.phase, 'verify');
  assert.deepEqual(out.byRole.Reviewer, { attempts: 2, tokens: 6, costMicros: 10 });
  assert.deepEqual(f.calls().map(c => [c.remaining.tokens, c.remaining.costMicros]),
    [[3,15], [6,10], [8,15], [3,5], [4,5]]);
  assert.deepEqual(f.run(), out);
});

test('a second Reviewer can use the global balance after the first spends the full reserve', t => {
  const limits = { repairs: 1, tokens: 20, costMicros: 30, reviewerReserve: { tokens: 3, costMicros: 5 } };
  const f = reviewed(t, { limits, behavior: repair });

  const out = f.run();
  const calls = f.calls();

  assert.equal(out.phase, 'verify');
  assert.deepEqual(calls.map(c => c.role), ['Architect', 'Implementer', 'Reviewer', 'Implementer', 'Reviewer']);
  assert.deepEqual(calls[1].remaining, { tokens: 14, costMicros: 20, repairs: 1 });
  assert.deepEqual(calls[3].remaining, { tokens: 11, costMicros: 15, repairs: 0 });
  assert.deepEqual(calls[4].remaining, { tokens: 8, costMicros: 10, repairs: 0 });
  assert.deepEqual(out.byRole.Reviewer, { attempts: 2, tokens: 6, costMicros: 10 });
  assert.deepEqual(out.usage, { tokens: 15, costMicros: 25 });
  assert.deepEqual(f.run(), out);
  assert.deepEqual(f.calls(), calls);
});

test('role-only and global final caps override approval and allow exact consumption', t => {
  for (const cap of [2, 3, 4]) {
    const f = reviewed(t, { limits: { repairs: 0, roles: { Reviewer: { tokens: cap } } }, behavior: repair });
    assert.equal(f.run().phase, cap === 2 ? 'budget' : 'verify');
  }
  for (const usage of ['null', '6']) {
    const f = reviewed(t, { limits: { repairs: 0, costMicros: 15 },
      behavior: repair + "if(req.role === 'Reviewer') reply.costMicros = " + usage });
    const out = f.run();
    assert.equal(out.phase, 'budget');
    assert.equal(out.usage.costMicros, usage === 'null' ? null : 16);
    assert.deepEqual(f.run(), out);
    assert.equal(f.calls().length, 3);
  }
});

test('role exhaustion and uncertain calls retain counts and confirmed totals', t => {
  const f = fixture(t, { limits: { repairs: 0, roles: { Architect: { tokens: 6 } } } });
  const out = f.invoke({ checkPlan: () => report('fix') });
  assert.equal(out.phase, 'budget');
  assert.deepEqual(out.byRole.Architect, { attempts: 2, tokens: 6, costMicros: 10 });
  assert.deepEqual(f.invoke(), out);
  const g = reviewed(t);
  const uncertain = g.run();
  assert.equal(uncertain.phase, 'uncertain');
  assert.equal(uncertain.usage.tokens, 9);
  assert.equal(uncertain.byRole.Reviewer.attempts, 1);
  assert.deepEqual(g.run(), uncertain);
  const h = fixture(t, { behavior: 'if(req.previous) process.exit(1);' });
  assert.deepEqual(h.invoke({ checkPlan: () => report('fix') }).byRole.Architect,
    { attempts: 2, tokens: 3, costMicros: 5 });
});

test('reject malformed budgets, impossible reserves and damaged role data', t => {
  for (const extra of [{ roles: {} }, { roles: [] }, { roles: { Other: { tokens: 1 } } },
    ...[null, {}, [], { tokens: 0 }, { tokens: 1.5 }, { costMicros: 2 ** 53 }, { other: 2 }]
      .map(Architect => ({ roles: { Architect } })),
    { reviewerReserve: { costMicros: 1 } }, { reviewerReserve: { tokens: 11 } },
    { reviewerReserve: { tokens: 5 }, roles: { Reviewer: { tokens: 4 } } }]) {
    assert.throws(fixture(t, { limits: { repairs: 0, tokens: 10, ...extra } }).invoke);
  }
  const f = fixture(t);
  f.invoke();
  const state = JSON.parse(readFileSync(f.file));
  for (const patch of [{ attempts: 2 }, { tokens: 4 }, { summary: 'PRIVATE' }, { costMicros: null }]) {
    const bad = structuredClone(state);
    Object.assign(bad.byRole.Architect, patch);
    writeFileSync(f.file, JSON.stringify(bad));
    assert.throws(f.invoke);
  }
  delete state.byRole;
  writeFileSync(f.file, JSON.stringify(state));
  assert.throws(f.invoke, /Binding/);
  delete state.planningRepairs;
  const workflowFile = join(f.cwd, '.agents/factory/workflows/demo.json');
  const old = JSON.parse(readFileSync(workflowFile));
  delete old.triage.language;
  writeFileSync(workflowFile, JSON.stringify(old));
  const hash = data => createHash('sha256').update(data).digest('hex');
  state.binding = hash(JSON.stringify(['demo', 'ticket:' + f.ticket, 'Standard', f.adapter,
    hash(readFileSync(f.adapter)), { repairs: 1 }]));
  writeFileSync(f.file, JSON.stringify(state));
  const legacy = f.invoke({ start() { throw Error(); } });
  assert.equal(legacy.byRole, null);
  assert.equal(legacy.usage.tokens, 3);
});

test('a full review reserve stops before planning and resumes without a launch', t => {
  for (const key of ['tokens', 'costMicros']) {
    const f = fixture(t, { limits: { repairs: 0, [key]: 10, reviewerReserve: { [key]: 10 } } });
    const out = f.invoke();
    assert.equal(out.phase, 'budget');
    assert.equal(out.byRole.Architect.attempts, 0);
    assert.deepEqual(f.invoke(), out);
    assert.equal(existsSync(join(f.cwd, 'calls')), false);
  }
});

test('overflow keeps Tier 1 and capped stops while reporting only representable totals', t => {
  for (const capped of [true, false]) {
    const f = fixture(t, { limits: capped ? { repairs: 0, tokens: 10 } : { repairs: 0 },
      behavior: 'if (req.previous) reply.tokens = Number.MAX_SAFE_INTEGER;' });
    let checks = 0;
    const out = f.invoke({ checkPlan: () => ++checks === 1 ? report('fix') : green() });
    assert.equal(checks, 2);
    assert.equal(out.phase, capped ? 'budget' : 'uncertain');
    assert.deepEqual(out.usage, { tokens: null, costMicros: 10 });
    assert.deepEqual(out.byRole.Architect, { attempts: 2, tokens: null, costMicros: 10 });
    assert.deepEqual(f.invoke(), out);
    assert.equal(f.calls().length, 2);
  }
});

test('a changed kit release blocks a saved enhanced run without dispatch or checkpoint migration', t => {
  const f = enhanced(t);
  assert.equal(f.invoke().phase, 'review');
  const saved = f.read(f.file);
  const original = fs.readFileSync;
  try {
    const kitPackage = new URL('../package.json', import.meta.url);
    fs.readFileSync = (path, ...args) => [kitPackage.href, fileURLToPath(kitPackage)].includes(String(path))
      ? JSON.stringify({ version: '0.0.1' }) : original(path, ...args);
    syncBuiltinESMExports();
    assert.equal(f.status().agents.phase, 'review');
    assert.equal(f.invoke({ start: f.start }).phase, 'blocked');
    assert.deepEqual(f.read(f.file), saved);
    assert.equal(f.calls().length, 4);
  } finally {
    fs.readFileSync = original;
    syncBuiltinESMExports();
  }
  assert.equal(f.invoke({ start: f.start }).phase, 'verify');
  assert.equal(f.calls().length, 6);
});

test('adapter receives language only via child environment and resume checks the bound code', t => {
  const before = process.env.FACTORY_TASK_LANGUAGE;
  const f = fixture(t, { behavior: `
    if ('language' in req || process.env.FACTORY_TASK_LANGUAGE !== 'pl'
        || !process.env.FACTORY_TASK_INSTRUCTIONS.includes('po polsku')) process.exit(1);
  ` });
  const file = join(f.cwd, '.agents/factory/workflows/demo.json');
  const state = JSON.parse(readFileSync(file));
  state.triage.language = 'pl';
  writeFileSync(file, JSON.stringify(state));
  assert.equal(f.invoke().phase, 'review');
  assert.equal(process.env.FACTORY_TASK_LANGUAGE, before);
  const saved = readFileSync(f.file);
  for (const language of ['fr', undefined, '../en']) {
    state.triage.language = language;
    writeFileSync(file, JSON.stringify(state));
    assert.throws(f.invoke);
    assert.deepEqual(readFileSync(f.file), saved);
    assert.equal(f.calls().length, 1);
  }
});

test('prompt ticket disagreement blocks analysis before reservation', t => {
  const f = enhanced(t);
  const folder = join(f.store, 'prompts/demo');
  mkdirSync(folder, { recursive: true });
  f.put(join(folder, 'ticket.json'), { language: 'ja' });
  assert.equal(f.invoke().phase, 'blocked');
  assert.deepEqual(f.calls(), []);
  assert.equal(existsSync(f.file), false);
});

test('language changes during analysis stop synthesis and retain only completed charges', t => {
  const f = enhanced(t, `
    if (slot === 1) {
      const file = '.agents/factory/workflows/demo.json';
      const state = JSON.parse(fs.readFileSync(file));
      state.triage.language = 'ja';
      fs.writeFileSync(file, JSON.stringify(state));
    }
  `);
  const state = f.read(f.state);
  state.triage.language = 'fr';
  f.put(f.state, state);
  const result = f.invoke();
  assert.equal(result.phase, 'planning-blocked');
  assert.equal(result.usage.costMicros, 60);
  assert.deepEqual(f.calls().map(call => call.language), ['fr', 'fr', 'fr']);
  assert.equal(f.invoke().phase, 'blocked');
  assert.equal(f.calls().length, 3);
});
