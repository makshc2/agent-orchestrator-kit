import { messagesForAgent } from '../scripts/factory-agent-messages.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { dispatchAnalysis, dispatchProvider, loadProviders, supportsAnalysis } from '../scripts/factory-providers.mjs';
import { ANALYSIS_LIMIT, analysisReplySchema, normalizeReviewReply, reviewReplySchema } from '../scripts/factory-analysis-reply.mjs';

const claude = { provider: 'claude' };
const cursor = { provider: 'cursor' };
const grokCursor = { provider: 'grok-cursor', model: 'grok-4.7-medium' };
const routes = { Architect: { provider: 'codex' }, Implementer: cursor, Reviewer: claude };
const ok = { agent: 'id', tokens: 7, costMicros: 9, summary: 'ok' };
const evidence = { fingerprint: createHash('sha256').update('id').digest('hex'), freshInput: null,
  output: null, cacheRead: null, cacheWrite: null, costSource: 'reported' };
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

function analysisFixture(t) {
  const f = fixture(t);
  const { name, identity, changeDir } = f.request;
  const analysis = { name, identity, changeDir, tier: 'Strict', kind: 'analysis', slot: 1,
    remaining: { repairs: 0, tokens: 50, costMicros: 1000 } };
  for (const name of ['claude', 'cursor-agent', 'codex']) f.fake(name, `
    const fs = require('node:fs');
    const input = fs.readFileSync(0, 'utf8');
    fs.writeFileSync('call', JSON.stringify({ pid: process.pid, args: process.argv.slice(2), input }));
    console.log(process.env.REPLY);
  `);
  const options = patch => ({ cwd: f.cwd, env: { PATH: f.bin, REPLY: JSON.stringify({ ...result, ...patch }) } });
  const analyze = (route, patch, request = analysis) => dispatchAnalysis(route, request, options(patch));
  return { ...f, analysis, analyze, options, call: join(f.cwd, 'call') };
}

test('analysis validates supported routes and closed Strict input before launching anything', t => {
  const { bin, analysis, analyze, call, options } = analysisFixture(t);
  for (const route of [routes.Architect, claude, cursor]) assert.equal(supportsAnalysis(route), true);
  const direct = { provider: 'grok', adapter: join(bin, 'direct.mjs') };
  writeFileSync(direct.adapter, "import fs from 'node:fs'; fs.writeFileSync('call', 'launched');");
  for (const route of [null, {}, { provider: 'other' }, { ...claude, args: [] }, direct, grokCursor]) {
    assert.equal(supportsAnalysis(route), false);
    assert.throws(() => analyze(route));
  }
  for (const route of [routes.Architect, claude, cursor]) {
    for (const patch of [
      { kind: 'role' }, { role: 'Architect' }, { tier: 'Standard' }, { tier: 'Quick' }, { previous: null },
      { proposals: ['A', 'B', 'C'] }, { slot: 0 }, { slot: 4 }, { slot: '2' }, { slot: 1.5 }, { name: '../bad' },
      { changeDir: bin }, { identity: ' ' }, { remaining: { repairs: 0, tokens: 0 } }, { codexModel: '--help' },
    ]) assert.throws(() => analyze(route, {}, { ...analysis, ...patch }));
    assert.throws(() => dispatchProvider(route, analysis, options()));
  }
  assert.throws(() => dispatchProvider(direct, analysis, options()));
  assert.ok(!existsSync(call));
});

test('Claude and Cursor restrict fresh analysis sessions and receive the three proposals only on synthesis', t => {
  const { analysis, analyze, call, options, request } = analysisFixture(t);
  const base = ['-p', '--output-format', 'json'];
  const safe = [...base, '--no-session-persistence', '--safe-mode', '--permission-prompts', 'none'];
  const pids = new Set();
  // The synthesis writer may edit only the four plan files of its change.
  const plan = ['--tools', 'Read,Grep,Glob,Write,Edit', '--permission-mode', 'dontAsk', '--allowedTools',
    ...['proposal.md', 'design.md', 'tasks.md', 'specs/*/spec.md'].map(file => 'Edit(./openspec/changes/demo/' + file + ')')];
  for (const [route, args, readOnly, writer] of [
    [claude, safe, ['--tools', 'Read,Grep,Glob', '--json-schema', JSON.stringify(analysisReplySchema)], [...safe, ...plan]],
    [cursor, base, ['--mode', 'ask'], base]]) {
    for (const slot of [1, 2, 3]) {
      assert.deepEqual(analyze(route, {}, { ...analysis, slot }), { ...ok, ...evidence });
      const record = JSON.parse(readFileSync(call));
      assert.ok(!pids.has(record.pid));
      pids.add(record.pid);
      assert.deepEqual(record.args, [...args, ...readOnly]);
      assert.match(record.input, /independently.*solution.*risks.*tests.*at most 8000 characters/);
      assert.doesNotMatch(record.input, /"verdict"|Create only|PRIVATE plan/);
      assert.deepEqual(JSON.parse(record.input.split('\n').at(-1)),
        { ...analysis, slot, changeDir: 'openspec/changes/demo', knowledge: '' });
    }
    const proposals = ['PRIVATE A', 'PRIVATE B', 'PRIVATE C'];
    const synthesis = { ...request, tier: 'Strict', role: 'Architect', previous: null, proposals };
    assert.deepEqual(dispatchProvider(route, synthesis, options()), { ...ok, ...evidence });
    const record = JSON.parse(readFileSync(call));
    assert.deepEqual(record.args, writer);
    assert.match(record.input, /Compare all three.*resolve disagreements.*one consolidated OpenSpec plan/);
    assert.deepEqual(JSON.parse(record.input.split('\n').at(-1)).proposals, proposals);
  }
});

test('analysis accounts for malformed proposals only from successful validated CLI envelopes', t => {
  const { analyze } = analysisFixture(t);
  for (const route of [claude, cursor]) {
    for (const [body, invalidReason] of [['PRIVATE', 'INVALID_JSON'], [answer('APPROVE'), 'INVALID_RESPONSE_FIELDS'],
      ['{"summary":"PRIVATE","tokens":123}', 'INVALID_RESPONSE_FIELDS']]) {
      assert.deepEqual(analyze(route, { result: body }), { ...evidence, usageOnly: true, invalidReason, tokens: 7, costMicros: 9 });
    }
    // A summary over the limit is a usable answer: it is cut to the limit and marked as truncated.
    const cut = analyze(route, { result: JSON.stringify({ summary: 'x'.repeat(ANALYSIS_LIMIT + 1) }) });
    assert.deepEqual({ ...cut, summary: undefined }, { ...ok, ...evidence, summary: undefined });
    assert.equal(cut.summary.length, ANALYSIS_LIMIT);
    assert.ok(cut.summary.startsWith('xxx') && cut.summary.endsWith('\n[truncated]'));
    // A denied read-only call in a Claude analysis slot did not run, so the measured answer is kept; Cursor has no such rule.
    // An answer that is not text (a Claude structured answer may arrive in another field) is an unusable proposal, still measured.
    assert.deepEqual(analyze(route, { result: {} }), { ...evidence, usageOnly: true, invalidReason: 'INVALID_JSON', tokens: 7, costMicros: 9 });
    const denied = { permission_denials: [{ tool_name: 'Glob' }] };
    if (route === claude) assert.deepEqual(analyze(route, { result: JSON.stringify({ summary: 'ok' }), ...denied }), { ...ok, ...evidence });
    for (const patch of [
      { is_error: true }, ...(route === claude ? [] : [{ permission_denials: ['PRIVATE'] }]), { session_id: ' ' }, { subtype: 'error' },
      { usage: { total_tokens: -1 } }, { costMicros: 0.1 }, { usage: undefined, costMicros: undefined },
    ]) assert.throws(() => analyze(route, { result: '{"tokens":0,"costMicros":0}', ...patch }),
      { message: 'Invalid provider response' }, JSON.stringify(patch));
  }
  assert.deepEqual(analyze(claude, { result: 'PRIVATE', usage: undefined, costMicros: undefined, total_cost_usd: 0.000009 }),
    { ...evidence, usageOnly: true, invalidReason: 'INVALID_JSON', tokens: null, costMicros: 9 });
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
  // The map and the adapter are bound by their bytes; the kit itself is bound by its release, not by its files.
  const kitVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const byPath = (a, b) => a.path.localeCompare(b.path);
  assert.deepEqual([...binding].sort(byPath), [
    ...[map, adapter].map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })),
    { path: 'agent-orchestrator-kit', version: kitVersion },
  ].sort(byPath));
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
  assert.deepEqual(run(routes.Architect, 'Reviewer', { result: '{"summary":"ok","verdict":"REQUEST CHANGES","verdict":"APPROVE"}' }),
    { usageOnly: true, tokens: 7, costMicros: null });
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
  // The reason is a fixed category: the reply itself is never returned.
  assert.deepEqual(run(cursor, 'Reviewer', { result: '{"summary":"ok","verdict":"REQUEST CHANGES","verdict":"APPROVE"}' }),
    { ...evidence, usageOnly: true, invalidReason: 'INVALID_JSON', tokens: 7, costMicros: 9 });
  assert.deepEqual(run(cursor, 'Reviewer', { result: 'APPROVE' }),
    { ...evidence, usageOnly: true, invalidReason: 'INVALID_JSON', tokens: 7, costMicros: 9 });
  for (const route of [claude, grokCursor]) {
    for (const [fields, invalidReason] of [[{}, 'INVALID_RESPONSE_FIELDS'], [{ summary: ' ' }, 'EMPTY_SUMMARY'],
      [{ summary: 'PRIVATE', tokens: 99 }, 'INVALID_RESPONSE_FIELDS']]) {
      const patch = { result: JSON.stringify({ verdict: 'APPROVE', ...fields }), usage: undefined, costMicros: 0 };
      assert.deepEqual(run(route, 'Reviewer', patch), { ...evidence, usageOnly: true, invalidReason, tokens: null, costMicros: 0 });
    }
  }
});

test('a denied tool call does not discard a paid Claude review, whatever the verdict', t => {
  const { fake, run } = fixture(t);
  for (const name of ['claude', 'cursor-agent']) fake(name, 'console.log(process.env.REPLY)');
  const denied = { permission_denials: [{ tool_name: 'Read', tool_input: { file_path: '/PRIVATE' } }] };
  for (const verdict of ['APPROVE', 'REQUEST CHANGES']) {
    assert.deepEqual(run(claude, 'Reviewer', { result: answer(verdict), ...denied }), { ...ok, ...evidence, verdict });
    const structured = { result: '', structured_output: { summary: 'ok', verdict }, ...denied };
    assert.deepEqual(run(claude, 'Reviewer', structured), { ...ok, ...evidence, verdict });
  }
  // The denial never turns a reply without a verdict into a review. It is charged like any other unusable reply.
  assert.deepEqual(run(claude, 'Reviewer', { result: 'APPROVE', ...denied }),
    { ...evidence, usageOnly: true, invalidReason: 'INVALID_JSON', tokens: 7, costMicros: 9 });
  // Without any counter there is nothing to charge, and Cursor reports no such list.
  for (const [route, patch] of [[claude, { result: 'APPROVE', usage: undefined, costMicros: undefined }],
    [claude, { result: answer('APPROVE'), permission_denials: 'PRIVATE' }], [cursor, { result: answer('APPROVE') }]]) {
    assert.throws(() => run(route, 'Reviewer', { ...denied, ...patch }), error => {
      assert.equal(error.message, 'Invalid provider response');
      assert.doesNotMatch(JSON.stringify(error), /PRIVATE/);
      return true;
    });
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
  assert.deepEqual(run(cursor, 'Reviewer', { usageOnly: true, result: answer('APPROVE') }), { ...ok, ...evidence, verdict: 'APPROVE' });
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
  // Safe mode drops the project's permission rules: the Implementer is granted edits and shell, never history changes.
  const implementer = [...safe, '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', '--disallowedTools',
    ...['commit', 'push', 'reset', 'clean', 'stash', 'rebase', 'checkout', 'restore'].map(verb => 'Bash(git ' + verb + ' *)'),
    'Bash(sudo *)', 'Bash(rm -rf *)'];
  const unknown = { ...ok, tokens: null, costMicros: null };
  const absent = { usage: undefined, costMicros: undefined };
  const pids = new Set();
  function check(route, args, patch, expected, role = 'Implementer') {
    assert.deepEqual(run(route, role, patch), { ...evidence, ...expected,
      ...(expected.costMicros === null && { costSource: null }), ...(patch.usage?.inputTokens && { output: 4, cacheRead: 1 }) });
    const call = JSON.parse(readFileSync(join(cwd, 'call')));
    assert.equal(call.name, route === claude ? 'claude' : 'cursor-agent');
    assert.deepEqual(call.args, args);
    assert.ok(!pids.has(call.pid));
    pids.add(call.pid);
    assert.match(call.input, /"summary"/);
    assert.equal(call.input.includes('Do not send progress updates'), route !== claude);
    assert.equal(call.input.includes('"verdict"'), role === 'Reviewer');
    assert.equal(call.input.includes('LEARNING_V1 '), role === 'Reviewer');
    // Every CLI gets the one-pass wording: the code Reviewer lists every finding, the Implementer fixes them all.
    assert.equal(call.input.includes(messagesForAgent('en').completeReview), role === 'Reviewer');
    assert.equal(call.input.includes(messagesForAgent('en').fixAll), role === 'Implementer');
    const data = JSON.parse(call.input.split('\n').at(-1));
    assert.deepEqual([data.role, data.identity, data.previous], [role, 'ticket:PRIVATE', 'PRIVATE plan']);
  }
  check(claude, implementer, { subtype: 'success', permission_denials: [] }, ok);
  // A denied call did not run: the paid implementation reply is kept and checked from the files afterwards.
  check(claude, implementer, { permission_denials: [{ tool_name: 'WebFetch' }] }, ok);
  // After a long tool session the closing message may carry a sentence or a fence around the summary object.
  const summary = JSON.stringify({ summary: 'ok' });
  check(claude, implementer, { result: 'The work is done.\n\n' + summary }, ok);
  check(claude, implementer, { result: 'The work is done.\n```json\n' + summary + '\n```' }, ok);
  check(claude, implementer, { result: 'Edited {"summary": 1} first. ' + summary }, ok);
  // No usable summary: a paid Claude implementation keeps its accounting, the files carry the result.
  const fallback = { ...ok, summary: 'Implementation call finished without the required summary' };
  check(claude, implementer, { result: 'PRIVATE prose with no object' }, fallback);
  check(claude, implementer, { result: summary + ' trailing PRIVATE' }, fallback);
  check(claude, implementer, { result: JSON.stringify({ summary: 'ok', extra: 1 }) }, fallback);
  check(claude, implementer, { result: 'PRIVATE', usage: undefined }, { ...fallback, tokens: null });
  assert.throws(() => run(claude, 'Implementer', { result: 'PRIVATE', usage: undefined, costMicros: undefined }),
    { message: 'Invalid provider response' });
  check(cursor, base, {}, ok);
  check(claude, implementer, absent, unknown);
  check(cursor, base, absent, unknown);
  check(cursor, base, { usage: { inputTokens: 3, outputTokens: 4, cacheReadTokens: 1 }, costMicros: undefined }, unknown);
  check(claude, [...safe, '--tools', 'Read,Grep,Glob', '--json-schema', JSON.stringify(reviewReplySchema)],
    { result: answer('REQUEST CHANGES') }, { ...ok, verdict: 'REQUEST CHANGES' }, 'Reviewer');
  check(cursor, [...base, '--mode', 'ask'], { session_id: ' id ', result: answer('REQUEST CHANGES') },
    { ...ok, agent: ' id ', verdict: 'REQUEST CHANGES' }, 'Reviewer');
  check(grokCursor, [...base, '--mode', 'ask', '--model', grokCursor.model], { result: answer('APPROVE') },
    { ...ok, verdict: 'APPROVE' }, 'Reviewer');
  for (const verdict of [undefined, 'OK']) check(cursor, [...base, '--mode', 'ask'], { result: answer(verdict) }, ok, 'Reviewer');
});

test('Claude reads exactly the files a task names outside the project, in every role', t => {
  const { cwd, fake, request, bin } = fixture(t);
  const named = mkdtempSync(join(tmpdir(), 'named-'));
  t.after(() => rmSync(named, { recursive: true, force: true }));
  const file = realpathSync(join(named, '..')) + '/' + named.split('/').at(-1) + '/kerberos.pdf';
  writeFileSync(file, 'x');
  fake('claude', `
    const fs = require('node:fs');
    fs.writeFileSync('call', JSON.stringify(process.argv.slice(2)));
    console.log(process.env.REPLY);
  `);
  const env = { PATH: bin, HOME: cwd, REPLY: JSON.stringify({ ...result, result: JSON.stringify({ summary: 'ok' }) }) };
  const allowed = () => {
    const args = JSON.parse(readFileSync(join(cwd, 'call'), 'utf8'));
    const at = args.indexOf('--allowedTools');
    const rest = at < 0 ? [] : args.slice(at + 1);
    const end = rest.findIndex(arg => arg.startsWith('--'));
    return end < 0 ? rest : rest.slice(0, end);
  };
  const named_ = { ...request, identity: 'ticket:Compare the output with ' + file + ', please' };
  for (const role of ['Implementer', 'Reviewer']) {
    dispatchProvider(claude, { ...named_, role }, { cwd, timeout: 5000, env });
    const own = role === 'Implementer' ? ['Bash'] : [];
    assert.deepEqual(allowed(), [...own, 'Read(/' + file + ')'], role);
    dispatchProvider(claude, { ...request, role }, { cwd, timeout: 5000, env });
    assert.deepEqual(allowed(), own, role);
  }
  // The planning call keeps its narrow write rules and adds the same read rule.
  dispatchProvider(claude, { ...named_, role: 'Architect', operation: 'plan' }, { cwd, timeout: 5000, env });
  const plan = allowed();
  assert.equal(plan.at(-1), 'Read(/' + file + ')');
  assert.deepEqual(plan.slice(0, -1).map(rule => rule.replace(/\/[^/]+$/, '')), Array(4).fill('Edit(./openspec/changes/demo').map((rule, i) => i === 3 ? rule + '/specs/*' : rule));
  // A path in the task is never turned into an allowance for a file that does not exist.
  dispatchProvider(claude, { ...request, identity: 'ticket:See ' + file + '.missing', role: 'Reviewer' }, { cwd, timeout: 5000, env });
  assert.deepEqual(allowed(), []);
});

test('every analysis slot may read the files the task names outside the project and nothing else', t => {
  const { analysis, analyze, call } = analysisFixture(t);
  const named = mkdtempSync(join(tmpdir(), 'named-'));
  t.after(() => rmSync(named, { recursive: true, force: true }));
  const folder = realpathSync(named);
  writeFileSync(join(folder, 'kerberos.pdf'), 'x');
  const tail = () => {
    const args = JSON.parse(readFileSync(call, 'utf8')).args;
    return args.includes('--allowedTools') ? args.slice(args.indexOf('--allowedTools') + 1) : [];
  };
  for (const slot of [1, 2, 3]) {
    analyze(claude, {}, { ...analysis, slot, identity: 'ticket:Compare with ' + folder + '/kerberos.pdf and ' + folder + '/' });
    assert.deepEqual(tail(), ['Read(/' + folder + '/kerberos.pdf)', 'Read(/' + folder + '/**)'], 'slot ' + slot);
  }
  analyze(claude, {}, { ...analysis, identity: 'ticket:Only a relative src/a.js and /etc/passwd' });
  assert.deepEqual(tail(), []);
});

test('a timed-out external CLI cannot leave a worker writing to the project',
  { skip: process.platform === 'win32' }, async t => {
    const { fake, run, cwd } = fixture(t);
    fake('claude', `
      require('node:child_process').spawn(process.execPath, ['-e',
        "setTimeout(() => require('node:fs').writeFileSync('late-write', ''), 900)"
      ], { stdio: 'inherit' });
      require('node:fs').writeFileSync('started', '');
      console.error('PRIVATE');
    `);
    assert.throws(() => run(claude, 'Architect', {}, 500),
      { diagnostic: { reason: 'ETIMEDOUT', exitCode: null } });
    assert.ok(existsSync(join(cwd, 'started')));
    await delay(1100);
    assert.ok(!existsSync(join(cwd, 'late-write')));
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

test('an analysis may be longer than a review, and both are cut instead of refused', t => {
  const { analyze } = analysisFixture(t);
  const summary = 'ж'.repeat(ANALYSIS_LIMIT - 5) + ' тест';
  for (const route of [claude, cursor]) assert.equal(analyze(route, { result: JSON.stringify({ summary }) }).summary, summary);
  assert.equal(analyze(claude, { result: '', structured_output: { summary } }).summary, summary);
  // A review becomes the `previous` text of the next call and of the checkpoint, so its own limit stays.
  const review = normalizeReviewReply({ summary: 'y'.repeat(4097), verdict: 'APPROVE' });
  assert.deepEqual([review.summary.length, review.summary.endsWith('\n[truncated]'), review.verdict], [4096, true, 'APPROVE']);
  assert.match(reviewReplySchema.properties.summary.description, /At most 4096 characters/);
});

// The reviewer of 2026-12-18 answered with 16 task lines and 4.4 thousand characters. The plain cut at the limit removed
// the last task, the reply was rejected for a missing line and the paid review was lost.
test('a spec review longer than its limit keeps every task line: passing lines give way first, blockers last', () => {
  const rows = Array.from({ length: 16 }, (_, index) => {
    const id = Math.floor(index / 4) + 1 + '.' + (index % 4 + 1);
    const blocker = [5, 9].includes(index);
    return [id, blocker ? '✗' : '✓', (blocker ? 'Блокер: ' : 'Добре: ') + (blocker ? 'б'.repeat(600) : 'д'.repeat(250 + index))];
  });
  const table = rows.map(([id, mark, words]) => id + ' | ' + mark + ' | ' + words).join('\n');
  assert.ok(table.length > 4096);
  const fitted = normalizeReviewReply({ summary: table, verdict: 'REQUEST CHANGES' });
  assert.equal(fitted.verdict, 'REQUEST CHANGES');
  assert.ok(fitted.summary.length <= 4096);
  assert.ok(!fitted.summary.includes('[truncated]'));
  const lines = fitted.summary.split('\n');
  assert.deepEqual(lines.map(line => line.slice(0, 7)), rows.map(([id, mark]) => id + ' | ' + mark));
  assert.deepEqual(lines.filter(line => line.includes('✗')), rows.filter(row => row[1] === '✗').map(([id, mark, words]) => id + ' | ' + mark + ' | ' + words));
  assert.ok(lines.filter(line => line.includes('✓')).every(line => line.endsWith('…') || line.length < 270));
  // A table that fits is not touched, and so is a reply that is not a table: those keep the plain cut.
  assert.equal(normalizeReviewReply({ summary: rows.slice(0, 3).map(([id, mark, words]) => id + ' | ' + mark + ' | ' + words).join('\n'), verdict: 'APPROVE' }).summary.includes('…'), false);
  const prose = normalizeReviewReply({ summary: 'ж'.repeat(5000), verdict: 'APPROVE' });
  assert.ok(prose.summary.endsWith('\n[truncated]') && prose.summary.length === 4096);
  // Too many tasks for even the shortest lines: nothing can keep them all, so the plain cut applies.
  const crowd = Array.from({ length: 150 }, (_, index) => '1.' + (index + 1) + ' | ✓ | ' + 'ц'.repeat(60)).join('\n');
  assert.ok(normalizeReviewReply({ summary: crowd, verdict: 'APPROVE' }).summary.endsWith('\n[truncated]'));
});

// Only the CLI metadata is real. The local wrapper supplies an anonymous
// session and a valid role answer, never the original prompt or answer.
test('versioned CLI samples retain cache categories without fabricating a total or a price', t => {
  const { fake, run } = fixture(t);
  const sample = provider => JSON.parse(readFileSync(new URL('./fixtures/factory-providers/' + provider + '.json', import.meta.url)));
  for (const name of ['claude', 'cursor-agent']) fake(name, 'console.log(process.env.REPLY)');
  const [a, b] = [sample('claude'), sample('cursor')];
  for (const data of [a, b]) {
    assert.ok(data.version);
    assert.doesNotMatch(JSON.stringify(data), /session_id|conversationId|prompt|uuid|account|email/);
  }
  assert.deepEqual(run(claude, 'Implementer', { costMicros: undefined, ...a.result }), {
    ...ok, ...evidence, tokens: 22201, freshInput: 10, output: 252, cacheRead: 0, cacheWrite: 21939, costMicros: 153749,
  });
  assert.deepEqual(run(cursor, 'Implementer', { costMicros: undefined, ...b.result }), {
    ...ok, ...evidence, tokens: null, output: 58, cacheRead: 1152, cacheWrite: 0, costMicros: null, costSource: null,
  });
});

test('synthetic CLI totals constrain partial data and count only non-overlapping components', t => {
  const { fake, run } = fixture(t);
  for (const name of ['claude', 'cursor-agent']) fake(name, 'console.log(process.env.REPLY)');
  const usage = { inputTokens: 12, cacheReadTokens: 4, cacheWriteTokens: 3, outputTokens: 5 };
  for (const [total, fresh] of [[20, 8], [24, 12], [17, 5], [21, 9], [23, null], [undefined, null]]) {
    const reply = run(cursor, 'Implementer', { usage: { ...usage, totalTokens: total } });
    assert.deepEqual([reply.tokens, reply.freshInput, reply.costMicros], [fresh === null ? null : total, fresh, 9]);
  }
  const withReasoning = { inputTokens: 12, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 5, reasoningTokens: 3 };
  for (const [totalTokens, expected] of [[17, 17], [20, null], [undefined, null]]) {
    const got = run(cursor, 'Implementer', { usage: { ...withReasoning, totalTokens } });
    assert.deepEqual([got.tokens, got.costMicros], [expected, 9]);
  }
  const counts = { input_tokens: 12, cache_read_input_tokens: 4, cache_creation_input_tokens: 3, output_tokens: 5 };
  for (const [patch, expected] of [
    [counts, 24], [{ ...counts, total_tokens: 24 }, 24], [{ ...counts, total_tokens: 20 }, null],
    [{ ...counts, input_tokens: Number.MAX_SAFE_INTEGER }, null], [{ ...counts, input_tokens: null }, null],
    [{ ...counts, cache_creation: { ephemeral_5m_input_tokens: 4 } }, null],
    [{ cache_creation: { ephemeral_5m_input_tokens: 4 }, total_tokens: 2 }, null],
    [{ output_tokens: 3, total_tokens: 7 }, 7], [{ output_tokens: 8, total_tokens: 7 }, null],
    [{ total_tokens: 0 }, 0], [{ total_tokens: 1, totalTokens: 0 }, null],
  ]) {
    const got = run(claude, 'Implementer', { usage: patch });
    assert.deepEqual([got.tokens, got.costMicros], [expected, 9]);
  }
  for (const route of [claude, cursor]) {
    const independent = run(route, 'Implementer', { usage: { total_tokens: 7, cumulative: true } });
    assert.deepEqual([independent.tokens, independent.costMicros, independent.costSource], [null, 9, 'reported']);
    const unknown = run(route, 'Implementer', { cumulative: true });
    assert.deepEqual([unknown.tokens, unknown.costMicros, unknown.costSource], [null, null, null]);
    for (const verdict of ['wrong', undefined]) {
      assert.throws(() => run(route, 'Reviewer', { result: answer(verdict), usage: null, costMicros: null }),
        /Invalid provider response/);
    }
    for (const bad of [-1, 0.5, '12', Number.MAX_SAFE_INTEGER + 1]) {
      const usage = { total_tokens: 7, [route === claude ? 'input_tokens' : 'inputTokens']: bad };
      assert.throws(() => run(route, 'Reviewer', { usage, result: 'bad' }), /Invalid provider response/);
    }
    for (const bad of [-1, '0.01', false]) {
      assert.throws(() => run(route, 'Reviewer', { total_cost_usd: bad, result: 'bad' }), /Invalid provider response/);
    }
  }
});

test('reported cost takes precedence, estimates use only exact tariffs and round once', t => {
  const { fake, run } = fixture(t);
  for (const name of ['claude', 'cursor-agent']) fake(name, 'console.log(process.env.REPLY)');
  const usage = { input_tokens: 0, cache_read_input_tokens: 1, cache_creation_input_tokens: 1, output_tokens: 1 };
  const model = 'claude-haiku-4-5';
  for (const [patch, amount, source] of [
    [{}, 7, 'estimated'], [{ model: model + '-unknown' }, null, null], [{ costMicros: 0 }, 0, 'reported'],
    [{ total_cost_usd: 0.000123 }, 123, 'reported'], [{ total_cost_usd: 1e-8 }, 1, 'reported'],
    [{ total_cost_usd: 1e18 }, null, null], [{ costMicros: 1, total_cost_usd: 0 }, null, null],
    [{ costMicros: 9, total_cost_usd: 0.000009 }, 9, 'reported'],
  ]) {
    const got = run(claude, 'Implementer', { usage, model, costMicros: null, ...patch });
    assert.deepEqual([got.tokens, got.costMicros, got.costSource], [3, amount, source]);
  }
  const counters = { inputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 0, outputTokens: 1, totalTokens: 3 };
  const oneHour = run(claude, 'Implementer', { costMicros: null, model,
    usage: { ...usage, cache_creation: { ephemeral_1h_input_tokens: 1 } } });
  assert.deepEqual([oneHour.tokens, oneHour.costMicros, oneHour.costSource], [3, null, null]);
  for (const [model, expected] of [['grok-4.6', 9], ['grok-4.6-fast', 17], ['unknown-grok-4.6', null]]) {
    const got = run(cursor, 'Implementer', { usage: counters, model, costMicros: null });
    assert.deepEqual([got.costMicros, got.costSource], [expected, expected === null ? null : 'estimated']);
  }
});

test('grok receives localized instructions in its child environment with original stdin', t => {
  const { cwd, bin, request, fake } = fixture(t);
  const adapter = join(bin, 'direct.mjs');
  fake('direct.mjs', `
    import fs from 'node:fs';
    fs.writeFileSync('received', JSON.stringify([process.env.FACTORY_TASK_LANGUAGE,
      process.env.FACTORY_TASK_INSTRUCTIONS, fs.readFileSync(0, 'utf8')]));
    console.log(JSON.stringify(${JSON.stringify(ok)}));
  `);
  const env = { FACTORY_TASK_LANGUAGE: 'en' };
  dispatchProvider({ provider: 'grok', adapter }, { ...request, language: 'uk' }, { cwd, env });
  const [language, instruction, input] = JSON.parse(readFileSync(join(cwd, 'received')));
  assert.equal(language, 'uk');
  assert.match(instruction, /українською/);
  assert.equal(input, JSON.stringify(request));
  assert.deepEqual(env, { FACTORY_TASK_LANGUAGE: 'en' });
});

test('localized CLI prompts precede the unchanged task identity', t => {
  const { request, options, call } = analysisFixture(t);
  for (const route of [claude, cursor, grokCursor]) {
    dispatchProvider(route, { ...request, language: 'de' }, options());
    const lines = JSON.parse(readFileSync(call)).input.split('\n');
    assert.equal(JSON.parse(lines.pop()).identity, request.identity);
    assert.match(lines[0], /Gib nur ein JSON/);
    assert.match(lines.join('\n'), /auf Deutsch/);
  }
});

test('diagnostic categories never forward provider output, including JSON errors', t => {
  const { fake, run } = fixture(t);
  assert.throws(() => run(cursor, 'Architect'), { diagnostic: { reason: 'ENOENT', exitCode: null } });
  fake('cursor-agent', "console.error('Workspace Trust Required /PRIVATE'); process.exitCode = 1");
  assert.throws(() => run(cursor, 'Architect'), { diagnostic: { reason: 'WORKSPACE_TRUST', exitCode: 1 } });
  fake('claude', 'console.log(process.env.REPLY); process.exitCode = 1');
  for (const [message, reason] of [
    ['Not logged in', 'AUTH'], ['HTTP 429', 'RATE_LIMIT'], ['insufficient credits', 'BILLING'],
    ['connection error', 'NETWORK'], ['unknown option', 'CLI_ARGUMENTS'], ['other', 'PROVIDER_ERROR'],
  ]) {
    assert.throws(() => run(claude, 'Architect', { is_error: true, result: message + ' PRIVATE' }), error => {
      assert.deepEqual(error.diagnostic, { reason, exitCode: 1 });
      assert.doesNotMatch(JSON.stringify(error), /PRIVATE/);
      return true;
    });
  }
  fake('claude', 'console.log(process.env.REPLY)');
  assert.throws(() => run(claude, 'Architect', { permission_denials: ['PRIVATE'] }),
    { diagnostic: { reason: 'PERMISSION_DENIED', exitCode: 0 } });
});

test('Cursor progress before the final object is diagnosed without accepting a partial answer', t => {
  const { fake, run } = fixture(t);
  fake('cursor-agent', 'console.log(process.env.REPLY)');
  const usage = { inputTokens: 16064, outputTokens: 1926, cacheReadTokens: 78336, cacheWriteTokens: 0, reasoningTokens: 766 };
  assert.throws(() => run(cursor, 'Architect', { usage, costMicros: undefined, result: 'Working...Writing files.' + answer() }),
    { diagnostic: { reason: 'TEXT_BEFORE_JSON', exitCode: 0 } });
  const reply = run(cursor, 'Architect', { usage, costMicros: undefined, result: answer() });
  assert.deepEqual([reply.tokens, reply.costMicros, reply.freshInput], [null, null, null]);
});
