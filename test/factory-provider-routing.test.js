import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAgents } from '../scripts/factory-agents.mjs';
import { readLive } from '../scripts/factory-live.mjs';

const routes = {
  Architect: { provider: 'claude' },
  Implementer: { provider: 'cursor' },
  Reviewer: { provider: 'grok-cursor', model: 'grok-4.7-medium' },
};
const read = path => JSON.parse(readFileSync(path));
const put = (path, data) => writeFileSync(path, JSON.stringify(data));

function fixture(t, { map = routes, limits = {}, replies = {} } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'PRIVATE routing '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const bin = join(cwd, 'bin');
  const change = join(cwd, 'openspec/changes/demo');
  const state = join(cwd, '.agents/factory');
  const intake = join(state, 'workflows/demo.json');
  const checkpoint = join(state, 'agents/demo.json');
  const providers = join(cwd, 'PRIVATE-routes.json');
  const config = join(cwd, 'limits.json');
  const adapter = join(cwd, 'direct.mjs');
  const log = join(cwd, 'calls');
  for (const dir of [bin, change, join(state, 'workflows')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(change, 'tasks.md'), 'PRIVATE tasks');
  writeFileSync(log, '');
  put(intake, { identity: 'ticket:PRIVATE', tier: 'Standard', phase: 'proposal' });
  put(providers, map);
  put(config, { repairs: 1, tokens: 30, reviewerReserve: { tokens: 10 }, ...limits });

  const fake = String.raw`
    const input = fs.readFileSync(0, 'utf8');
    const { role, changeDir, identity, previous, remaining } = JSON.parse(input.split('\n').at(-1));
    const tasks = fs.readFileSync(changeDir + '/tasks.md', 'utf8');
    const { reserved } = JSON.parse(fs.readFileSync('.agents/factory/agents/demo.json'));
    const call = { cli, role, reserved, tasks, identity, previous, remaining };
    fs.appendFileSync('calls', JSON.stringify(call) + '\n');
    const patch = ${JSON.stringify(replies)}[role];
    const summary = 'PRIVATE ' + role;
    const agent = 'SESSION-' + role;
    const verdict = role === 'Reviewer' ? 'APPROVE' : undefined;
    if (patch === 'exit-2') {
      console.error('PRIVATE launch diagnostics');
      process.exitCode = 2;
    } else if (cli === 'codex') {
      const last = process.argv[process.argv.indexOf('--output-last-message') + 1];
      fs.writeFileSync(last, patch === 'corrupt' ? '{"summary":"PRIVATE malformed"' : JSON.stringify({ summary, verdict }));
      console.log(JSON.stringify({ type: 'thread.started', thread_id: agent }));
      console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 2 } }));
    } else if (cli === 'direct') console.log(JSON.stringify({
      agent, summary, verdict, tokens: 7, inputTokens: 5, outputTokens: 2, costMicros: 9, ...patch,
    }));
    else if (patch === 'corrupt') console.log('PRIVATE malformed');
    else console.log(JSON.stringify({
      type: 'result', is_error: false, session_id: agent, result: JSON.stringify({ summary, verdict }),
      usage: { total_tokens: 7 }, costMicros: 9, ...patch,
    }));
  `;
  const install = cli => writeFileSync(join(bin, cli),
    `#!${process.execPath}\nconst fs = require('node:fs'), cli = '${cli}';\n` + fake, { mode: 0o700 });
  install('claude');
  install('cursor-agent');
  writeFileSync(adapter, "import fs from 'node:fs'; const cli = 'direct';\n" + fake);
  const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const journal = () => readLive(cwd, 'demo').journal;
  let checks = 0;
  function checkPlan() {
    checks++;
    return { status: 0, stdout: '{"pass":true,"errors":[]}' };
  }
  function start() {
    if (!existsSync(join(change, 'review.md'))) return { failed: true };
    put(intake, { ...read(intake), phase: 'apply', run: { digest: 'approved', startedAt: 1 } });
    return { phase: 'apply' };
  }
  function run(options = {}) {
    const path = process.env.PATH;
    try {
      process.env.PATH = bin;
      const output = runAgents(['run', 'demo', providers, config], { providers: true, cwd, start, checkPlan, ...options });
      assert.doesNotMatch(JSON.stringify([output, journal()]), /PRIVATE|SESSION-|grok-4|direct\.mjs|Act as the factory/);
      return output;
    } finally {
      process.env.PATH = path;
    }
  }
  function approve() {
    writeFileSync(join(change, 'review.md'), 'Verdict: APPROVE\n');
  }
  return { run, calls, journal, checkpoint, start, approve, providers, adapter, install, bin, checks: () => checks };
}

test('Claude planning waits for independent approval, then Cursor and Grok share OpenSpec and respect the reserve', t => {
  const f = fixture(t);
  const plan = f.run();
  assert.equal(plan.phase, 'review');
  assert.equal(f.checks(), 1);
  assert.match(plan.operator.operatorAction, /opsx:review demo.*factory run demo --providers PROVIDERS.json --limits LIMITS.json/);
  assert.equal(f.journal().calls[0].executor, 'claude');
  assert.equal(f.run().phase, 'blocked');
  assert.equal(f.calls().length, 1);
  f.approve();
  const result = f.run();
  assert.equal(result.phase, 'verify');
  assert.deepEqual(result.usage, { tokens: 21, costMicros: 27 });
  const calls = f.calls();
  assert.deepEqual(calls.map(c => [c.cli, c.role, c.previous, c.remaining]), [
    ['claude', 'Architect', null, { repairs: 1, tokens: 20 }],
    ['cursor-agent', 'Implementer', 'PRIVATE Architect', { repairs: 1, tokens: 13 }],
    ['cursor-agent', 'Reviewer', 'PRIVATE Implementer', { repairs: 1, tokens: 16 }],
  ]);
  for (const c of calls) {
    assert.deepEqual([c.identity, c.tasks, c.reserved], ['ticket:PRIVATE', 'PRIVATE tasks', c.role]);
  }
  assert.deepEqual(f.journal().calls.map(c => [c.role, c.executor]), [['Implementer', 'cursor'], ['Reviewer', 'grok-cursor']]);
  assert.equal(read(f.checkpoint).implementer, createHash('sha256').update('SESSION-Implementer').digest('hex'));
});

test('a shared session blocks approval across Cursor routes even with whitespace differences', t => {
  const f = fixture(t, { replies: { Reviewer: { session_id: ' SESSION-Implementer ' } } });
  assert.equal(f.run().phase, 'review');
  f.approve();
  assert.equal(f.run().phase, 'blocked');
  assert.equal(read(f.checkpoint).phase, 'blocked');
  assert.equal(f.calls().length, 3);
});

test('invalid Reviewer configuration blocks before any role reserves a call', t => {
  const f = fixture(t, { map: { ...routes, Reviewer: { ...routes.Reviewer, args: [] } } });
  const output = f.run();
  assert.equal(output.phase, 'blocked');
  assert.match(output.next, /map.*checkpoint/);
  assert.equal(existsSync(f.checkpoint), false);
  assert.deepEqual(f.calls(), []);
});

for (const change of ['model', 'adapter']) {
  test('rechecks ' + change + ' after direct Grok and before reserving Reviewer in the same run', t => {
    const map = { ...routes, Implementer: { provider: 'grok', adapter: './direct.mjs' } };
    const f = fixture(t, { map });
    assert.equal(f.run().phase, 'review');
    f.approve();
    const output = f.run({ start() {
      if (f.calls().length === 2) {
        if (change === 'model') put(f.providers, { ...map, Reviewer: { ...map.Reviewer, model: 'grok-5' } });
        else appendFileSync(f.adapter, '\n// changed\n');
      }
      return f.start();
    } });
    assert.equal(output.phase, 'blocked');
    assert.match(output.next, /map.*checkpoint/);
    assert.equal(read(f.checkpoint).phase, 'Reviewer');
    assert.deepEqual(f.journal().calls.map(c => c.executor), ['grok']);
    assert.deepEqual(f.journal().calls[0].tokens, { state: 'reported', total: 7, in: 5, out: 2 });
    assert.equal(f.run().phase, 'blocked');
    assert.deepEqual(f.calls().map(c => c.cli), ['claude', 'direct']);
  });
}

test('unknown Claude totals and partial Cursor usage stop at the token budget', t => {
  for (const [Architect, usage] of [[routes.Architect, null],
    [routes.Implementer, { inputTokens: 2, outputTokens: 5, cacheReadTokens: 1, cacheWriteTokens: 2 }]]) {
    const f = fixture(t, { map: { ...routes, Architect }, replies: { Architect: { usage } } });
    const output = f.run();
    assert.equal(output.phase, 'budget');
    assert.deepEqual(output.usage, { tokens: null, costMicros: 9 });
    assert.equal(f.journal().calls[0].tokens.state, 'absent');
    assert.equal(f.run().phase, 'budget');
    assert.equal(f.calls().length, 1);
  }
});

for (const verdict of [undefined, 'OK']) {
  test('a ' + (verdict ? 'wrong' : 'missing') + ' verdict records the completed review once without approval', t => {
    const result = JSON.stringify({ summary: 'PRIVATE review', verdict });
    const f = fixture(t, { replies: { Reviewer: { result } } });
    assert.equal(f.run().phase, 'review');
    f.approve();
    const output = f.run();
    const saved = read(f.checkpoint);
    assert.deepEqual([output.phase, saved.phase, saved.reserved], ['uncertain', 'uncertain', 'Reviewer']);
    assert.match(output.operator.finished, /Reviewer call .*no accepted result/);
    assert.doesNotMatch(output.operator.line, /interrupted|no recorded result/);
    assert.deepEqual(output.usage, { tokens: 21, costMicros: 27 });
    assert.deepEqual(output.byRole.Reviewer, { attempts: 1, tokens: 7, costMicros: 9 });
    assert.deepEqual(saved.usage, output.usage);
    assert.deepEqual(saved.byRole, output.byRole);
    const journal = f.journal();
    const call = journal.calls.at(-1);
    assert.deepEqual([call.role, call.tokens.state, call.tokens.total], ['Reviewer', 'reported', 7]);
    assert.ok(call.endedAt > 0);
    assert.equal(journal.final.phase, 'uncertain');
    const retry = f.run();
    assert.equal(retry.phase, 'uncertain');
    assert.deepEqual(retry.usage, output.usage);
    assert.deepEqual(retry.byRole, output.byRole);
    assert.deepEqual(read(f.checkpoint), saved);
    assert.equal(f.calls().length, 3);
  });
}

test('a direct Grok review exceeding its budget is charged before rejecting its verdict', t => {
  const f = fixture(t, {
    map: { ...routes, Reviewer: { provider: 'grok', adapter: './direct.mjs' } },
    limits: { roles: { Reviewer: { tokens: 6 } }, reviewerReserve: { tokens: 6 } },
    replies: { Reviewer: { verdict: 'OK' } },
  });
  assert.equal(f.run().phase, 'review');
  f.approve();
  const output = f.run();
  assert.equal(output.phase, 'budget');
  assert.deepEqual(output.byRole.Reviewer, { attempts: 1, tokens: 7, costMicros: 9 });
  assert.equal(f.journal().final.phase, 'budget');
});

test('missing Claude and corrupt Cursor output require manual checks without retries', t => {
  for (const missing of [true, false]) {
    const Architect = missing ? routes.Architect : routes.Implementer;
    const f = fixture(t, { map: { ...routes, Architect }, replies: { Architect: 'corrupt' } });
    if (missing) rmSync(join(f.bin, 'claude'));
    const output = f.run();
    assert.equal(output.phase, 'uncertain');
    assert.match(output.next, missing ? /Architect.*launch.*OpenSpec/ : /Architect.*response.*OpenSpec/);
    assert.equal(read(f.checkpoint).reserved, 'Architect');
    assert.equal(f.journal().calls[0].tokens.state, 'unknown');
    if (missing) f.install('claude');
    assert.equal(f.run().phase, 'uncertain');
    assert.equal(f.calls().length, missing ? 0 : 1);
  }
});

for (const [provider, failure, category] of [
  ['codex', 'corrupt', /Architect.*response could not be accepted/],
  ['codex', 'missing', /Architect.*launch failed/],
  ['claude', 'exit-2', /Architect.*launch failed/],
]) {
  test('codex-category: ' + provider + ' ' + failure + ' requires manual inspection without replay', t => {
    const f = fixture(t, { map: { ...routes, Architect: { provider } }, replies: { Architect: failure } });
    if (provider === 'codex' && failure !== 'missing') f.install('codex');

    const output = f.run();
    const saved = read(f.checkpoint);

    assert.deepEqual([output.phase, saved.phase, saved.reserved], ['uncertain', 'uncertain', 'Architect']);
    assert.match(output.next, category);
    assert.match(output.next, /OpenSpec.*manually without replay/);
    assert.doesNotMatch(output.next, /factory-codex-|answer\.json/);
    assert.equal(f.journal().calls[0].tokens.state, 'unknown');
    if (failure === 'missing') f.install('codex');
    assert.equal(f.run().phase, 'uncertain');
    assert.deepEqual(read(f.checkpoint), saved);
    assert.deepEqual(f.calls().map(call => call.cli), failure === 'missing' ? [] : [provider]);
  });
}
