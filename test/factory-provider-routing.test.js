import test from 'node:test';
import { statusReply } from './fixtures/factory-auth.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadProviders } from '../scripts/factory-providers.mjs';
import { budgetCheck, createBudget } from '../scripts/factory-task-budget.mjs';
import { statusReport } from '../scripts/factory-status.mjs';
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
  writeFileSync(join(cwd, 'config.toml'), 'model = "gpt-6.2-sol"\n');
  put(intake, { identity: 'ticket:PRIVATE', tier: 'Standard', phase: 'proposal' });
  put(providers, map);
  put(config, { repairs: 1, tokens: 30, reviewerReserve: { tokens: 10 }, ...limits });

  const fake = String.raw`
    const input = fs.readFileSync(0, 'utf8');
    const { role, changeDir, identity, previous, remaining } = JSON.parse(input.split('\n').at(-1));
    const tasks = fs.readFileSync(changeDir + '/tasks.md', 'utf8');
    const { reserved } = JSON.parse(fs.readFileSync('.agents/factory/agents/demo.json'));
    const call = { cli, role, reserved, tasks, identity, previous, remaining };
    if (cli === 'codex') {
      const arg = key => process.argv.includes(key) ? process.argv[process.argv.indexOf(key) + 1] : null;
      call.pair = [arg('--model'), arg('-c')];
    }
    fs.appendFileSync('calls', JSON.stringify(call) + '\n');
    const patch = ${JSON.stringify(replies)}[role];
    const summary = 'PRIVATE ' + role;
    const agent = 'SESSION-' + role;
    const verdict = role === 'Reviewer' ? 'APPROVE' : undefined;
    if (patch === 'exit-127') process.exit(127);
    if (patch === 'exit-2') {
      console.error('PRIVATE launch diagnostics');
      console.log(JSON.stringify({ tokens: 7, costMicros: null }));
      process.exitCode = 2;
    } else if (cli === 'codex') {
      const last = process.argv[process.argv.indexOf('--output-last-message') + 1];
      const badUsage = patch === 'bad-usage';
      fs.writeFileSync(last, patch === 'corrupt' || badUsage ? '{"summary":"PRIVATE malformed"' : JSON.stringify({ summary, verdict }));
      console.log(JSON.stringify({ type: 'thread.started', thread_id: agent }));
      console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 2, output_tokens: badUsage ? -1 : 2 } }));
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
    `#!${process.execPath}\nconst fs = require('node:fs'), cli = '${cli}';\n${statusReply[cli]}\n` + fake, { mode: 0o700 });
  install('claude');
  install('cursor-agent');
  writeFileSync(adapter, statusReply.adapter + "import fs from 'node:fs'; const cli = 'direct';\n" + fake);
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
    const home = process.env.CODEX_HOME;
    try {
      process.env.PATH = bin;
      process.env.CODEX_HOME = cwd;
      const output = runAgents(['run', 'demo', providers, config], { providers: true, cwd, start, checkPlan, ...options });
      assert.doesNotMatch(JSON.stringify([output, journal()]), /PRIVATE|SESSION-|grok-4|direct\.mjs|Act as the factory/);
      return output;
    } finally {
      process.env.PATH = path;
      if (home === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = home;
    }
  }
  function approve() {
    writeFileSync(join(change, 'review.md'), 'Verdict: APPROVE\n');
  }
  return { cwd, intake, state, change, run, calls, journal, checkpoint, start, approve, providers, adapter, install, bin, checks: () => checks };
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

test('an unpriced Codex role blocks a manual USD run before any provider can be charged', t => {
  const f = fixture(t, { map: { ...routes, Reviewer: { provider: 'codex' } }, limits: { costMicros: 10000 } });
  f.install('codex');
  put(join(f.bin, '../models_cache.json'), { models: [
    { slug: 'gpt-5-unknown', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
  ] });
  const result = f.run();
  assert.equal(result.phase, 'blocked');
  assert.match(result.next, /review.*Codex/);
  assert.deepEqual(f.calls(), []);
  assert.ok(!existsSync(f.checkpoint));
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
    // A changed map or adapter is named as the likely cause, not the generic refusal.
    assert.match(output.next, /provider map, adapter files, limits, intake or the installed Factory release changed/);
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

const exact = { tokens: 21, reviewerReserve: { tokens: 7 } };
function checkReview(t, provider, reply, {
  limits = exact, phase = 'uncertain', tokens = 7, costMicros = 9, state = 'reported',
} = {}) {
  const Reviewer = provider === 'grok-cursor' ? routes.Reviewer : { provider };
  const f = fixture(t, { map: { ...routes, Reviewer }, limits, replies: { Reviewer: reply } });
  if (provider === 'codex') f.install('codex');
  assert.equal(f.run().phase, 'review');
  f.approve();

  const output = f.run();
  const saved = read(f.checkpoint);
  const journal = f.journal();
  const call = journal.calls.at(-1);
  assert.deepEqual([output.phase, saved.phase, journal.final.phase, saved.repairs], [phase, phase, phase, 0]);
  assert.deepEqual(output.byRole.Reviewer, { attempts: 1, tokens, costMicros });
  assert.deepEqual(output.usage, {
    tokens: tokens === null ? null : 14 + tokens,
    costMicros: costMicros === null ? null : 18 + costMicros,
  });
  assert.deepEqual(saved.usage, output.usage);
  assert.deepEqual(saved.byRole, output.byRole);
  assert.deepEqual([call.role, call.executor, call.tokens.state, call.tokens.total],
    ['Reviewer', provider, state, state === 'reported' ? tokens : null]);
  assert.ok(call.endedAt > 0);
  assert.doesNotMatch(JSON.stringify(saved), /SESSION-|PRIVATE malformed|PRIVATE review/);
  if (phase === 'uncertain') {
    assert.equal(saved.reserved, 'Reviewer');
    assert.equal(saved.previous, 'PRIVATE Implementer');
    assert.match(output.next, reply === 'exit-2' ? /Reviewer.*launch failed/ : /Reviewer.*response could not be accepted/);
    assert.match(output.next, /OpenSpec.*manually without replay/);
    assert.doesNotMatch(output.next, /factory-codex-|answer\.json/);
  }
  assert.equal(f.run().phase, phase);
  assert.deepEqual(read(f.checkpoint), saved);
  assert.deepEqual(f.calls().map(c => c.role), ['Architect', 'Implementer', 'Reviewer']);
}

test('reply-usage: Cursor text APPROVE consumes exactly the remaining tokens and cost once', t => {
  checkReview(t, 'cursor', { result: 'APPROVE' }, { limits: { ...exact, costMicros: 27 } });
});

test('reply-usage: Codex charges known tokens once for a broken answer file', t => {
  checkReview(t, 'codex', 'corrupt', { costMicros: 27 });
});

test('reply-usage: zero cost without tokens closes the review without accepting its verdict', t => {
  const limits = { tokens: undefined, reviewerReserve: undefined, costMicros: 27 };
  for (const [provider, fields] of [
    ['claude', {}], ['grok-cursor', { summary: ' ' }], ['claude', { summary: 'PRIVATE review', extra: true }],
  ]) {
    const result = JSON.stringify({ verdict: 'APPROVE', ...fields });
    checkReview(t, provider, { result, usage: null, costMicros: 0 }, { limits, tokens: null, costMicros: 0, state: 'absent' });
  }
});

test('reply-usage: exceeding the balance or missing a capped price takes priority over a bad review', t => {
  const limits = { tokens: 20, reviewerReserve: { tokens: 6 } };
  checkReview(t, 'cursor', { result: '{"verdict":"REQUEST CHANGES"}' }, { limits, phase: 'budget' });
  checkReview(t, 'codex', 'corrupt', { limits: { ...exact, costMicros: 44 }, phase: 'budget', costMicros: 27 });
  checkReview(t, 'codex', 'corrupt', { limits: { ...exact, costMicros: 45 }, phase: 'uncertain', costMicros: 27 });
});

for (const [reason, patch] of [
  ['failed process', 'exit-2'], ['broken envelope', 'corrupt'], ['error result', { is_error: true }],
  ['wrong type', { type: 'error' }], ['failure subtype', { subtype: 'error' }], ['non-string result', { result: {} }],
  ['malformed denials', { permission_denials: 'PRIVATE' }], ['invalid session', { session_id: ' ' }],
  ['invalid tokens', { usage: { total_tokens: -1 } }], ['invalid cost', { costMicros: 1.5 }],
  ['no counters', { usage: null, costMicros: null }], ['bad Codex telemetry', 'bad-usage'],
]) {
  test('reply-usage: ' + reason + ' leaves the review unknown without charging or retrying', t => {
    const reply = typeof patch === 'string' ? patch : { result: 'APPROVE', ...patch };
    checkReview(t, patch === 'bad-usage' ? 'codex' : 'claude', reply, { tokens: 0, costMicros: 0, state: 'unknown' });
  });
}

test('reply-usage: a denied tool call is no reason to lose a Claude review or its cost', t => {
  const denied = { permission_denials: [{ tool_name: 'Read', tool_input: 'PRIVATE' }] };
  checkReview(t, 'claude', { result: 'APPROVE', ...denied });
  const f = fixture(t, { map: { ...routes, Reviewer: { provider: 'claude' } }, replies: { Reviewer: denied } });
  assert.equal(f.run().phase, 'review');
  f.approve();
  const output = f.run();
  assert.equal(output.phase, 'verify');
  assert.deepEqual(output.byRole.Reviewer, { attempts: 1, tokens: 7, costMicros: 9 });
  assert.equal(f.calls().length, 3);
});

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

test('missing CLI blocks before reservation and can be retried after installation', t => {
  for (const provider of ['claude', 'codex']) {
    const f = fixture(t, { map: { ...routes, Architect: { provider } } });
    rmSync(join(f.bin, provider), { force: true });
    const output = f.run();
    assert.equal(output.phase, 'auth-blocked');
    assert.match(output.next, /Architect.*ENOENT/);
    assert.ok(!existsSync(f.checkpoint));
    assert.deepEqual(f.calls(), []);
    f.install(provider);
    assert.equal(f.run().phase, 'review');
    assert.deepEqual(f.calls().map(c => c.role), ['Architect']);
  }
});

test('failed Claude and corrupt Cursor output require manual checks without retries', t => {
  for (const launch of [true, false]) {
    const Architect = launch ? routes.Architect : routes.Implementer;
    const f = fixture(t, { map: { ...routes, Architect }, replies: { Architect: launch ? 'exit-127' : 'corrupt' } });
    const output = f.run();
    assert.equal(output.phase, 'uncertain');
    assert.match(output.next, launch ? /Architect.*launch.*OpenSpec/ : /Architect.*response.*OpenSpec/);
    assert.equal(read(f.checkpoint).reserved, 'Architect');
    assert.equal(f.journal().calls[0].tokens.state, 'unknown');
    assert.equal(f.run().phase, 'uncertain');
    assert.equal(f.calls().length, 1);
  }
});

for (const [provider, failure, category] of [
  ['codex', 'corrupt', /Architect.*response could not be accepted/],
  ['codex', 'exit-127', /Architect.*launch failed/],
  ['claude', 'exit-2', /Architect.*launch failed/],
]) {
  test('codex-category: ' + provider + ' ' + failure + ' requires manual inspection without replay', t => {
    const f = fixture(t, { map: { ...routes, Architect: { provider } }, replies: { Architect: failure } });
    if (provider === 'codex') f.install('codex');

    const output = f.run();
    const saved = read(f.checkpoint);

    assert.deepEqual([output.phase, saved.phase, saved.reserved], ['uncertain', 'uncertain', 'Architect']);
    assert.match(output.next, category);
    if (failure === 'exit-2') {
      assert.deepEqual(output.diagnostic, { provider, role: 'Architect', reason: 'PROCESS_FAILED', exitCode: 2 });
      assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
    }
    assert.match(output.next, /OpenSpec.*manually without replay/);
    assert.doesNotMatch(output.next, /factory-codex-|answer\.json/);
    assert.equal(f.journal().calls[0].tokens.state, 'unknown');
    assert.equal(f.run().phase, 'uncertain');
    assert.deepEqual(read(f.checkpoint), saved);
    assert.deepEqual(f.calls().map(call => call.cli), [provider]);
  });
}

const roles = ['Architect', 'Implementer', 'Reviewer'];
const entry = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));

function sealedRoute(t, providers, options = {}) {
  const executors = Object.fromEntries(roles.map((role, i) => [role, providers[i]]));
  const map = Object.fromEntries(roles.map(role => [role, { provider: executors[role] }]));
  const f = fixture(t, { map, ...options });
  f.install('codex');
  const cap = { tokens: 200, timeMs: 60000, repairs: 1, verify: 2 };
  const config = { profile: { executors, Standard: cap, Strict: cap }, global: cap };
  const budget = name => createBudget(f.cwd, name, 'Standard', config, 2);
  put(f.intake, { ...read(f.intake), budget: 2, attempts: 0, taskBudget: budget('demo') });
  const cli = (command, ...flags) => {
    const child = spawnSync(process.execPath, [entry, 'factory', command, 'demo', ...flags], {
      cwd: f.cwd, encoding: 'utf8', timeout: 15000,
      env: { HOME: join(f.cwd, 'home'), PATH: f.bin, DO_NOT_TRACK: '1' },
    });
    assert.equal(child.status, 0, child.stderr);
    assert.doesNotMatch(child.stdout + child.stderr, /PRIVATE|SESSION-|fingerprint|freshInput|costSource|grok-4|claude-haiku/);
    return JSON.parse(child.stdout);
  };
  return { ...f, cli, history: () => budget('next').calculation.history };
}

for (const [provider, patch, phase, kind] of [
  ['codex', 'corrupt', 'uncertain', 'unlinked'],
  ['claude', { result: 'bad', costMicros: null }, 'uncertain', 'linked'],
  ['cursor', { result: 'bad', costMicros: null }, 'budget', 'linked'],
  ['claude', { result: 'bad', costMicros: -1 }, 'uncertain', null],
  ['cursor', { result: 'bad', costMicros: -1 }, 'uncertain', null],
  ['claude', { result: '{"summary":"ok"}', usage: null, costMicros: null }, 'uncertain', null],
  ['cursor', { result: '{"summary":"ok","verdict":"OK"}', usage: null, costMicros: null }, 'uncertain', null],
]) {
  test('v3 malformed review from ' + provider + ' keeps ' + (kind ?? 'no') + ' evidence without replay', t => {
    const limits = phase === 'budget' ? { costMicros: 30 } : {};
    const f = sealedRoute(t, ['claude', 'cursor', provider], { limits, replies: { Reviewer: patch } });
    assert.equal(f.run().phase, 'review');
    f.approve();
    const result = f.run();
    assert.equal(result.phase, phase);
    const saved = read(f.checkpoint);
    const { calls, charges } = saved.taskBudget;
    assert.equal(calls.length, kind ? 3 : 2);
    assert.equal(charges.length, calls.length);
    assert.deepEqual(result.usage, kind ? { tokens: 21, costMicros: provider === 'codex' ? 45 : null } : { tokens: 14, costMicros: 18 });
    if (kind) {
      assert.equal(calls[2].kind, kind);
      assert.equal(calls[2].fingerprint, kind === 'linked'
        ? createHash('sha256').update('SESSION-Reviewer').digest('hex') : null);
      assert.equal(calls[2].costSource, provider === 'codex' ? 'estimated' : null);
      if (provider === 'codex') {
        assert.equal(result.codexEstimate.estimatedMicros, 27);
        assert.deepEqual(saved.phaseCalls, [{ phase: 'review', occurrence: 1, model: 'gpt-6.2-sol', effort: 'high',
          tokens: 7, inputTokens: 5, cacheReadTokens: 2, outputTokens: 2, costMicros: 27 }]);
      }
    }
    assert.equal(f.journal().calls.at(-1).tokens.state, kind ? 'reported' : 'unknown');
    assert.deepEqual(statusReport(f.cwd, 'demo').agents.usage, result.usage);
    assert.equal(f.run().phase, phase);
    assert.equal(f.calls().length, 3);
    assert.deepEqual(read(f.checkpoint), saved);
  });
}

// Exercise the actual collectors and compact ledger writer, independently of
// the Factory checkpoint. All files, CLI doubles, HOME and clock are local.
function collectRole(f, provider, role, index) {
  const home = join(f.cwd, 'home');
  const codex = join(home, '.codex');
  const clock = join(home, 'clock.mjs');
  const at = offset => new Date(Date.UTC(2026, 9, 1, 0, index * 10 + offset)).toISOString();
  const timestamp = at(1);
  const session = 'SESSION-' + role;
  const jsonl = (file, rows) => appendFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  mkdirSync(home, { recursive: true });
  if (provider === 'claude') {
    const dir = join(home, '.claude/projects', f.cwd.replace(/[/.]/g, '-'));
    mkdirSync(dir, { recursive: true });
    jsonl(join(dir, 'probe.jsonl'), [1, 2].map(i => ({
      type: 'assistant', cwd: f.cwd, timestamp, sessionId: session,
      message: { id: role + '-' + i, role: 'assistant', model: 'claude-haiku-4-5',
        usage: { input_tokens: i, cache_read_input_tokens: 1, cache_creation_input_tokens: 0, output_tokens: 1 } },
    })));
  } else if (provider === 'cursor') {
    const dir = join(f.cwd, '.agents/spend');
    mkdirSync(dir, { recursive: true });
    jsonl(join(dir, 'cursor-usage.jsonl'), [{ at: timestamp, conversationId: session, id: 'event-' + index,
      inputTokens: 5, outputTokens: 2, cacheReadTokens: 1, model: 'grok-4.6' }]);
  } else {
    mkdirSync(join(codex, 'sessions'), { recursive: true });
    jsonl(join(codex, 'sessions/rollout-' + index + '.jsonl'), [
      { timestamp: at(0), type: 'session_meta', payload: { cwd: f.cwd, session_id: 'group-' + index, id: session } },
      { timestamp, type: 'turn_context', payload: { model: 'gpt-5.4' } },
      { timestamp, type: 'event_msg', payload: { type: 'token_count',
        info: { total_token_usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 } } } },
    ]);
  }
  writeFileSync(clock, `
    const Clock = Date;
    globalThis.Date = class extends Clock {
      static now() { return Clock.parse(process.env.TEST_END); }
      constructor(...args) { super(...(args.length ? args : [process.env.TEST_END])); }
    };
  `);
  const child = spawnSync(process.execPath, ['--import', pathToFileURL(clock).href, entry,
    'handoff', 'demo', '--platform', provider, '--runtime', 'local', '--model', 'probe',
    '--closed-role', role, '--done', 'Offline test', '--blocked', 'none', '--next-role', 'Implementer',
    '--next-command', '/opsx:apply demo', '--started-at', at(0)], {
    cwd: f.cwd, encoding: 'utf8', timeout: 15000,
    env: { HOME: home, CODEX_HOME: codex, PATH: f.bin, TEST_END: at(2), DO_NOT_TRACK: '1',
      ...(provider === 'cursor' && { CURSOR_CONVERSATION_ID: session }) },
  });
  assert.equal(child.status, 0, child.stderr);
}

for (const providers of [['claude', 'cursor', 'codex'], ...['claude', 'cursor', 'codex'].map(p => [p, p, p])]) {
  test('sealed budget reconciles independent CLI sessions for ' + providers.join('/'), t => {
    const f = sealedRoute(t, providers);
    assert.equal(f.run().phase, 'review');
    f.approve();
    const output = f.run();
    assert.equal(output.phase, 'verify');
    const status = statusReport(f.cwd, 'demo');
    assert.deepEqual(output.byRole, status.agents.byRole);
    assert.deepEqual(output.usage, status.agents.usage);
    const publicStatus = f.cli('status', '--json');
    assert.deepEqual(publicStatus.agents.byRole, output.byRole);
    assert.deepEqual(publicStatus.agents.usage, output.usage);
    const prices = providers.map((provider, i) => provider !== 'codex' ? 9 : i === 2 ? 27 : 14);
    assert.deepEqual(output.usage, { tokens: 21, costMicros: prices.reduce((sum, price) => sum + price, 0) });
    const { calls } = read(f.checkpoint).taskBudget;
    const visible = JSON.stringify([output, status, publicStatus, f.journal()]);
    for (const [i, role] of roles.entries()) {
      assert.deepEqual(output.byRole[role], { attempts: 1, tokens: 7, costMicros: prices[i] });
      const hash = createHash('sha256').update('SESSION-' + role).digest('hex');
      assert.equal(calls[i].fingerprint, hash);
      assert.equal(visible.includes(hash), false);
    }
    assert.doesNotMatch(visible, /SESSION-|PRIVATE|fingerprint|freshInput|costSource/);
    const w = read(f.intake);
    put(f.intake, { ...w, phase: 'human-pr', attempts: 1, success: 1 });
    put(join(f.state, 'demo.json'), { ...w.run, attempts: 1, passed: true, planDrift: false,
      checks: [{ scope: 'full', status: 'PASS' }] });
    const check = () => budgetCheck(f.cwd, 'demo');
    assert.deepEqual(check(), { status: 'missing', tokens: 21, difference: null });
    assert.equal(f.history().missing, 1);
    for (const [index, role] of roles.entries()) collectRole(f, providers[index], role, index);
    const file = join(f.change, 'metrics.json');
    const ledger = read(file);
    assert.deepEqual(ledger.sessions.map(s => s.role), ['Architect', 'Implementer', 'Spec Reviewer']);
    assert.deepEqual(ledger.sessions.map(s => s.totalTokens), [7, 7, 7]);
    assert.deepEqual(check(), { status: 'confirmed', tokens: 21, difference: 0 });
    assert.deepEqual(f.cli('budget-check'), check());
    assert.deepEqual([f.history().accepted, f.history().missing], [1, 0]);
    assert.deepEqual(read(file), ledger);
    const rejected = { status: 'unreliable', tokens: null, difference: null };
    const expanded = structuredClone(ledger);
    for (const s of expanded.sessions) {
      s.sources = s.sourceIds.map(id => ({
        id, platform: s.platform, totalTokens: s.sourceTotals[id],
        ...(s.platform === 'codex' ? { sessionId: s.sourceSessions[id] } : { fingerprint: s.sourceBindings[id].fingerprint }),
      }));
    }
    put(file, expanded);
    assert.deepEqual(check(), { status: 'confirmed', tokens: 21, difference: 0 });
    expanded.sessions[0].sources[0].totalTokens++;
    put(file, expanded);
    assert.deepEqual(check(), rejected);
    for (const edit of [
      l => { l.pending = {}; },
      l => { l.sessions[0].role = 'Implementer'; l.sessions[1].role = 'Architect'; },
      l => { delete l.sessions[0].sourceBindings; delete l.sessions[0].sourceSessions; },
      l => { l.sessions[0].sourceIds.push(l.sessions[0].sourceIds[0]); },
      l => { l.sessions[0].endedAt = null; },
      l => { l.sessions[0].spendSource = 'flag'; },
      l => { l.spend.totalTokens++; },
    ]) {
      const changed = structuredClone(ledger);
      edit(changed);
      put(file, changed);
      assert.deepEqual(check(), rejected);
    }
    if (providers[0] === providers[1] && providers[0] !== 'codex') {
      const changed = structuredClone(ledger);
      const [a, b] = changed.sessions;
      for (const binding of Object.values(a.sourceBindings)) binding.fingerprint = calls[1].fingerprint;
      for (const binding of Object.values(b.sourceBindings)) binding.fingerprint = calls[0].fingerprint;
      put(file, changed);
      assert.deepEqual(check(), rejected);
    }
    put(file, ledger);
    const archive = join(f.cwd, 'openspec/changes/archive/2026-10-02-other');
    mkdirSync(archive, { recursive: true });
    if (providers[0] !== 'codex') {
      // Different event IDs still dispute ownership of the same CLI session.
      const platform = providers[0];
      const fingerprint = calls[0].fingerprint;
      const rawKey = platform === 'claude' ? 'sessionId' : 'conversationId';
      for (const session of [
        { sourceBindings: { other: { platform, fingerprint } } },
        { sources: [{ id: 'other', platform, [rawKey]: ' SESSION-Architect ' }] },
      ]) {
        put(join(archive, 'metrics.json'), { version: 2, change: 'other', sessions: [session] });
        assert.deepEqual(check(), rejected);
      }
    }
    put(join(archive, 'metrics.json'), { ...ledger, change: 'other' });
    assert.deepEqual(check(), rejected);
    assert.equal(f.history().unreliable, 1);
    assert.equal(f.history().accepted, 0);
  });
}

for (const priced of [true, false]) {
  test('legacy ' + (priced ? 'priced' : 'unpriced') + ' routing preserves original binding and request shape', t => {
    const limits = { repairs: 1, tokens: 30, ...(priced && { costMicros: 1000 }), reviewerReserve: { tokens: 10 } };
    const f = fixture(t, { limits, map: { ...routes, Reviewer: { provider: 'codex' } } });
    f.install('codex');
    const original = loadProviders(f.providers).binding;
    const pricing = { model: 'gpt-6-luna', usdPerMillion: { input: 0.1, cacheRead: 0.01, output: 0.5 },
      source: 'config', roles: ['Reviewer'] };
    const signature = binding => createHash('sha256').update(JSON.stringify([
      'demo', 'ticket:PRIVATE', 'Standard', 'providers-v1', binding, limits, ...(priced ? [pricing] : []), 'byRole',
    ])).digest('hex');
    const legacy = {
      providers: true, phase: 'review', binding: signature(original), repairs: 0, planningRepairs: 0, previous: 'legacy plan',
      usage: { tokens: 7, costMicros: 9 }, ...(priced && { codexPricing: pricing }),
      byRole: { Architect: { attempts: 1, tokens: 7, costMicros: 9 },
        Implementer: { attempts: 0, tokens: 0, costMicros: 0 }, Reviewer: { attempts: 0, tokens: 0, costMicros: 0 } },
    };
    mkdirSync(join(f.state, 'agents'));
    f.approve();
    put(join(f.cwd, 'models_cache.json'), { models: [] });
    // The map is bound by its bytes, the kit by its release only.
    assert.deepEqual(original.map(entry => Object.keys(entry)), [['path', 'sha256'], ['path', 'version']]);
    for (const index of [0, 1]) {
      const previous = structuredClone(original);
      if (index) previous[index].version = '0.0.0'; else previous[index].sha256 = 'f'.repeat(64);
      put(f.checkpoint, { ...legacy, binding: signature(previous) });
      assert.equal(f.run().phase, 'blocked');
      assert.equal(statusReport(f.cwd, 'demo').agents.phase, 'review');
      assert.deepEqual(f.calls(), []);
    }
    put(f.checkpoint, legacy);
    const finished = f.run();
    assert.equal(finished.phase, 'verify', JSON.stringify(finished));
    assert.equal(finished.byRole.Reviewer.costMicros, priced ? 2 : null);
    assert.deepEqual(f.calls().at(-1).pair, [priced ? 'gpt-6-luna' : null, null]);
    assert.equal(read(f.checkpoint).binding, legacy.binding);
    assert.ok(!Object.hasOwn(read(f.checkpoint), 'phasePlan'));
  });
}

test('a direct run does not overwrite a phase checkpoint changed during the reviewed start', t => {
  const f = fixture(t, { map: { ...routes, Implementer: { provider: 'codex' } } });
  f.install('codex');
  assert.equal(f.run().phase, 'review');
  f.approve();
  const changed = read(f.checkpoint);
  delete changed.phasePlan;
  const result = f.run({ start() {
    put(f.checkpoint, changed);
    return f.start();
  } });
  assert.equal(result.phase, 'blocked');
  assert.deepEqual(read(f.checkpoint), changed);
  assert.deepEqual(f.calls().map(call => call.role), ['Architect']);
});

test('direct mixed runs freeze new unpriced routes and reject stripped plans or changed evidence', t => {
  const f = fixture(t, { map: { ...routes, Implementer: { provider: 'codex' } } });
  f.install('codex');
  assert.equal(f.run().phase, 'review');
  const saved = read(f.checkpoint);
  assert.deepEqual(saved.phasePlan.roles, ['Implementer']);
  assert.deepEqual(saved.phaseCalls, []);
  f.approve();
  put(join(f.cwd, 'models_cache.json'), { models: [] });
  for (const edit of [
    data => { delete data.phasePlan; delete data.phaseCalls; },
    data => { data.phasePlan.version++; }, data => { data.phasePlan.roles.push('Reviewer'); },
    data => { data.phasePlan.rows.reverse(); }, data => { data.phasePlan.rows[0].effort = 'high'; },
  ]) {
    const damaged = structuredClone(saved);
    edit(damaged);
    put(f.checkpoint, damaged);
    assert.equal(f.run().phase, 'blocked');
    assert.equal(f.calls().length, 1);
  }
  put(f.checkpoint, saved);
  assert.equal(f.run().phase, 'verify');
  assert.deepEqual(f.calls()[1].pair, ['gpt-6.1-terra', 'model_reasoning_effort="medium"']);
  const finished = read(f.checkpoint);
  finished.phaseCalls[0].inputTokens++;
  put(f.checkpoint, finished);
  assert.equal(f.run().phase, 'blocked');
  assert.equal(f.calls().length, 3);
});
