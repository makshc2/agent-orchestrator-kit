import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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
  const invoke = (opts = {}) => runAgents(['run', 'demo', adapter, config], { cwd, checkPlan: green, ...opts });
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

const report = (...errors) => ({
  status: errors.length ? 1 : 0,
  stdout: JSON.stringify({ pass: !errors.length, errors, warnings: ['PRIVATE warning'] }),
  stderr: 'PRIVATE log',
});
const green = () => report();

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
    if (pass) {
      delete state.planningRepairs;
      writeFileSync(f.file, JSON.stringify(state));
    }
    assert.equal(f.invoke({ start: () => ({ failed: true }) }).phase, pass ? 'blocked' : 'planning-blocked');
    assert.deepEqual(f.calls().map(c => c.previous), [null, 'tasks.md:1\nproposal.md:2', 'artifact budget: large']);
    assert.ok(f.calls().every(c => c.remaining.repairs === 1));
  }
});

test('invalid or unavailable checks stop privately without partial feedback', t => {
  for (const child of [null, { ...green(), error: Error('PRIVATE ETIMEDOUT') },
    { ...green(), status: 1 }, { status: 1, stdout: 'PRIVATE' }, report('bad\0data'),
    report('PRIVATE', 'x'.repeat(4090)), report('  '), { ...green(), stderr: 'x'.repeat(65537) },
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
