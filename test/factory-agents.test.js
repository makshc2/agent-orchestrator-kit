import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runAgents } from '../scripts/factory-agents.mjs';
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
  writeFileSync(adapter, `
    import fs from 'node:fs';
    const req = JSON.parse(fs.readFileSync(0, 'utf8'));
    fs.appendFileSync('calls', JSON.stringify(req) + '\\n');
    const reply = { agent: req.role, summary: 'PRIVATE ' + req.role, tokens: 3, costMicros: 5 };
    ${behavior}
    console.log(JSON.stringify(reply));
  `);
  const invoke = (opts = {}) => runAgents(['run', 'demo', adapter, config], { cwd, ...opts });
  const calls = () => readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  return { cwd, adapter, config, file, calls, invoke, ticket };
}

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
    const f = reviewed(t, { limits, behavior });
    assert.equal(f.run().phase, 'budget');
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
