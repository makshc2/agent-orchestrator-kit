import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchProvider, loadProviders } from '../scripts/factory-providers.mjs';

const claude = { provider: 'claude' };
const cursor = { provider: 'cursor' };
const grokCursor = { provider: 'grok-cursor', model: 'grok-4.7-medium' };
const routes = { Architect: { provider: 'codex' }, Implementer: cursor, Reviewer: claude };
const ok = { agent: 'id', tokens: 7, costMicros: 9, summary: 'ok' };
const answer = verdict => JSON.stringify({ summary: 'ok', verdict });
const result = {
  type: 'result', is_error: false, session_id: 'id', result: answer(), usage: { total_tokens: 7 }, costMicros: 9,
};

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'factory providers '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const bin = join(cwd, 'bin');
  mkdirSync(bin);
  const map = join(bin, 'routes.json');
  function load(data) {
    writeFileSync(map, JSON.stringify(data));
    return loadProviders(map);
  }
  const request = {
    name: 'demo', tier: 'Standard', role: 'Implementer', identity: 'ticket:PRIVATE',
    changeDir: join(cwd, 'openspec/changes/demo'), previous: 'PRIVATE plan', remaining: { repairs: 1 },
  };
  const fake = (name, source) => writeFileSync(join(bin, name), '#!' + process.execPath + '\n' + source, { mode: 0o700 });
  function run(route, role, patch = {}, timeout = 5000) {
    const env = { PATH: bin, REPLY: typeof patch === 'string' ? patch : JSON.stringify({ ...result, ...patch }) };
    return dispatchProvider(route, { ...request, role }, { cwd, timeout, env });
  }
  return { cwd, bin, map, request, load, fake, run };
}

test('maps require exactly three roles with closed routes and valid model or adapter', t => {
  const { load, map } = fixture(t);
  assert.deepEqual(load(routes).routes, routes);
  assert.throws(() => loadProviders('routes.json'), /configuration/);
  for (const invalid of [
    { Architect: claude, Reviewer: cursor }, { ...routes, Extra: cursor },
    ...[{ provider: 'other' }, { ...claude, args: [] }, { ...cursor, model: 'grok-4' },
      { ...grokCursor, model: 'grok-4 medium' }, { ...grokCursor, model: 'grok-' + 'a'.repeat(97) },
      { provider: 'grok' }, { provider: 'grok', adapter: map }, { provider: 'grok', adapter: './missing.mjs' },
    ].map(Reviewer => ({ ...routes, Reviewer })),
  ]) assert.throws(() => load(invalid), /Invalid provider configuration/);
});

test('direct Grok resolves beside its map, binds file bytes and receives the original JSON request', t => {
  const { cwd, bin, map, load, request, run } = fixture(t);
  const adapter = join(bin, 'direct.mjs');
  writeFileSync(adapter, `
    import fs from 'node:fs';
    fs.writeFileSync('stdin.json', fs.readFileSync(0));
    console.log(JSON.stringify(${JSON.stringify(ok)}));
  `);
  const { routes: loaded, binding } = load({ ...routes, Implementer: { provider: 'grok', adapter: './direct.mjs' } });
  assert.equal(loaded.Implementer.adapter, adapter);
  const files = [map, adapter, ...['factory-providers', 'factory-codex-adapter']
    .map(name => fileURLToPath(new URL('../scripts/' + name + '.mjs', import.meta.url)))];
  assert.deepEqual(new Map(binding.map(b => [b.path, b.sha256])),
    new Map(files.map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex')])));
  assert.deepEqual(run(loaded.Implementer, request.role), ok);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'stdin.json'))), request);
});

function codexFixture(t) {
  const { fake, run } = fixture(t);
  fake('codex', `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const input = fs.readFileSync(0, 'utf8');
    const sandbox = JSON.parse(input.split('\\n').at(-1)).role === 'Reviewer' ? 'read-only' : 'workspace-write';
    if (args[args.indexOf('--sandbox') + 1] !== sandbox || !input.includes('ticket:PRIVATE')) process.exit(1);
    fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.parse(process.env.REPLY).result);
    console.log('{"type":"thread.started","thread_id":"id"}');
    console.log('{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}');
  `);
  return run;
}

test('Codex uses the bundled read-only reviewer and converts its JSONL telemetry', t => {
  const run = codexFixture(t);
  const usage = { ...ok, costMicros: null, inputTokens: 5, outputTokens: 2 };
  assert.deepEqual(run(routes.Architect, 'Reviewer', { result: answer('APPROVE') }), { ...usage, verdict: 'APPROVE' });
  for (const verdict of ['OK', undefined]) {
    assert.deepEqual(run(routes.Architect, 'Reviewer', { result: answer(verdict) }), usage);
  }
});

test('reply-usage: only a Codex Reviewer retains tokens from a broken answer file', t => {
  const run = codexFixture(t);
  const patch = { result: '{"summary":"PRIVATE"' };
  assert.deepEqual(run(routes.Architect, 'Reviewer', patch), { usageOnly: true, tokens: 7, costMicros: null });
  assert.throws(() => run(routes.Architect, 'Implementer', patch), { message: 'Invalid provider response' });
});

test('reply-usage: a broken review returns only the trusted CLI counters', t => {
  const { fake, run } = fixture(t);
  for (const name of ['claude', 'cursor-agent']) fake(name, 'console.log(process.env.REPLY)');
  assert.deepEqual(run(cursor, 'Reviewer', { result: 'APPROVE' }), { usageOnly: true, tokens: 7, costMicros: 9 });
  for (const route of [claude, grokCursor]) {
    for (const fields of [{}, { summary: ' ' }, { summary: 'PRIVATE', tokens: 99 }]) {
      const patch = { result: JSON.stringify({ verdict: 'APPROVE', ...fields }), usage: undefined, costMicros: 0 };
      assert.deepEqual(run(route, 'Reviewer', patch), { usageOnly: true, tokens: null, costMicros: 0 });
    }
  }
});

test('reply-usage: a provider cannot supply the internal marker or invent counters in review text', t => {
  const { fake, run, bin } = fixture(t);
  fake('cursor-agent', 'console.log(process.env.REPLY)');
  const forged = { usageOnly: true, tokens: 7, costMicros: 9 };
  const invalid = { message: 'Invalid provider response' };
  assert.throws(() => run(cursor, 'Reviewer', {
    result: JSON.stringify(forged), usage: undefined, costMicros: undefined,
  }), invalid);
  assert.deepEqual(run(cursor, 'Reviewer', { usageOnly: true, result: answer('APPROVE') }), { ...ok, verdict: 'APPROVE' });
  assert.throws(() => run(cursor, 'Implementer', { result: 'APPROVE' }), invalid);
  fake('direct.mjs', 'console.log(process.env.REPLY)');
  const direct = { provider: 'grok', adapter: join(bin, 'direct.mjs') };
  assert.throws(() => run(direct, 'Reviewer', JSON.stringify(forged)), invalid);
  assert.deepEqual(run(direct, 'Reviewer', JSON.stringify({ ...ok, usageOnly: true })), ok);
});

test('each CLI gets a fresh process, exact allowed flags and private role context on stdin', t => {
  const { cwd, fake, run } = fixture(t);
  for (const name of ['claude', 'cursor-agent']) fake(name, `
    const fs = require('node:fs');
    const input = fs.readFileSync(0, 'utf8');
    fs.writeFileSync('call', JSON.stringify({ name: '${name}', pid: process.pid, args: process.argv.slice(2), input }));
    console.log(process.env.REPLY);
  `);
  const base = ['-p', '--output-format', 'json'];
  const safe = [...base, '--no-session-persistence', '--safe-mode', '--permission-prompts', 'none'];
  const unknown = { ...ok, tokens: null, costMicros: null };
  const absent = { usage: undefined, costMicros: undefined };
  const pids = new Set();
  function check(route, args, patch, expected, role = 'Implementer') {
    assert.deepEqual(run(route, role, patch), expected);
    const call = JSON.parse(readFileSync(join(cwd, 'call')));
    assert.equal(call.name, route === claude ? 'claude' : 'cursor-agent');
    assert.deepEqual(call.args, args);
    assert.ok(!pids.has(call.pid));
    pids.add(call.pid);
    assert.match(call.input, /"summary"/);
    assert.equal(call.input.includes('"verdict"'), role === 'Reviewer');
    const data = JSON.parse(call.input.split('\n').at(-1));
    assert.deepEqual([data.role, data.identity, data.previous], [role, 'ticket:PRIVATE', 'PRIVATE plan']);
  }
  check(claude, safe, { subtype: 'success', permission_denials: [] }, ok);
  check(cursor, base, {}, ok);
  check(claude, safe, absent, unknown);
  check(cursor, base, absent, unknown);
  check(cursor, base, { usage: { inputTokens: 3, outputTokens: 4, cacheReadTokens: 1 }, costMicros: undefined }, unknown);
  check(claude, [...safe, '--tools', 'Read,Grep,Glob'], { result: answer('REQUEST CHANGES') },
    { ...ok, verdict: 'REQUEST CHANGES' }, 'Reviewer');
  check(grokCursor, [...base, '--mode', 'ask', '--model', grokCursor.model], { result: answer('APPROVE') },
    { ...ok, verdict: 'APPROVE' }, 'Reviewer');
  for (const verdict of [undefined, 'OK']) check(cursor, [...base, '--mode', 'ask'], { result: answer(verdict) }, ok, 'Reviewer');
});

test('failed launches and untrusted CLI replies are distinguished without echoing diagnostics', t => {
  const { fake, run } = fixture(t);
  fake('claude', `
    console.error('PRIVATE');
    if (process.env.REPLY === 'fail') process.exit(1);
    if (process.env.REPLY === 'hang') setInterval(() => {}, 1000);
    console.log(process.env.REPLY);
  `);
  for (const mode of ['fail', 'hang']) {
    assert.throws(() => run(claude, 'Architect', mode, mode === 'hang' ? 200 : 5000),
      { code: 'PROVIDER_LAUNCH', message: 'Provider launch failed' });
  }
  for (const patch of [
    'PRIVATE', { result: 'PRIVATE' }, { is_error: true }, { subtype: 'error' }, { permission_denials: ['PRIVATE'] },
    { session_id: undefined }, { session_id: ' '.repeat(2) }, { session_id: 'x'.repeat(129) },
    { result: JSON.stringify({ summary: 'x'.repeat(4097) }) }, { result: answer('APPROVE') },
    { usage: { total_tokens: -1 } }, { costMicros: Number.MAX_SAFE_INTEGER + 1 },
  ]) assert.throws(() => run(claude, 'Architect', patch), { message: 'Invalid provider response' });
});
