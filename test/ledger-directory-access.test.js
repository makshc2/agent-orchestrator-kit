import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const changes = 'openspec/changes';
const archive = changes + '/archive';
const start = '2025-05-01T10:00:00.000Z';
const at = '2025-05-01T10:01:00.000Z';
const thread = 'private-thread';
const sessionId = 'private-session';
const codexRow = {
  platform: 'codex', model: 'test', inputTokens: 70, outputTokens: 10, totalTokens: 80,
  cacheReadTokens: 5, cacheCreationTokens: null, costUsd: null, costUsdEstimated: 0.0012,
  costSource: 'api-estimate-fallback',
};
const point = totalTokens => ({ id: thread, sessionId, totalTokens, at: start });
const collect = ['metrics', 'demo', '--collect'];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ledger-access-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  const env = {
    HOME: home, CODEX_HOME: join(home, '.codex'), AMP_DATA_DIR: join(home, 'amp'),
    XDG_CONFIG_HOME: join(home, '.config'), AOK_AMP_BIN: join(root, 'no-amp'), NO_COLOR: '1',
  };
  function write(path, ...rows) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  }
  const target = join(cwd, changes, 'demo/metrics.json');
  const peer = join(cwd, archive, '2025-04-30-peer/metrics.json');
  const initial = {
    version: 2, change: 'demo', createdAt: start, codexProgress: [point(80)], codexOverlaps: [],
    sessions: [{
      role: 'Implementer', platform: 'codex', spendSource: 'adapter', startedAt: start, endedAt: at,
      sourceIds: [thread], sourceTotals: { [thread]: 80 }, sourceSessions: { [thread]: sessionId },
      byModel: [codexRow], totalTokens: 80,
    }],
  };
  write(target, initial);
  write(peer, {
    version: 2, change: 'peer', codexProgress: [point(100)],
    sessions: [{ platform: 'claude', sourceIds: ['private-shared'] }],
  });
  const original = readFileSync(peer);
  write(join(cwd, '.agents/spend/cursor-usage.jsonl'),
    { at, id: 'cursor-row', model: 'test', inputTokens: 10, outputTokens: 1 });
  write(join(env.AMP_DATA_DIR, 'threads/local.json'), {
    id: 'local', env: { initial: { trees: [{ uri: 'file://' + cwd }] } },
    messages: [{ messageId: 'row', usage: { inputTokens: 20, outputTokens: 2, timestamp: at, model: 'test' } }],
  });
  write(join(home, '.claude/projects', cwd.replace(/[/.]/g, '-'), 'local.jsonl'),
    ...['private-shared', 'private-new'].map(id => ({
      type: 'assistant', timestamp: at, cwd,
      message: { id, model: 'test', usage: { input_tokens: 30, output_tokens: 3 } },
    })));
  write(join(env.CODEX_HOME, 'sessions/rollout-local.jsonl'),
    { timestamp: start, type: 'session_meta', payload: { id: thread, session_id: sessionId, cwd } },
    { timestamp: start, type: 'turn_context', payload: { model: 'test' } },
    { timestamp: at, type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: {
      input_tokens: 120, output_tokens: 20, total_tokens: 140,
    } } } });

  // Deny listing, not traversal to a known file. Also works when tests run as root.
  const hook = join(root, 'deny.mjs');
  writeFileSync(hook, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const original = fs.readdirSync;
    let pass = 0;
    fs.readdirSync = function (path, options) {
      if (path === process.env.DIRECTORY && options?.withFileTypes === true
          && (!process.env.PASS || ++pass === Number(process.env.PASS))) {
        throw Object.assign(new Error('private-error ' + path), { code: process.env.CODE });
      }
      return original.apply(this, arguments);
    };
    syncBuiltinESMExports();
  `);
  function run(args, directory, pass, code = 'EACCES') {
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, cli, ...args], {
      cwd, encoding: 'utf8', timeout: 15000,
      env: { ...env, DIRECTORY: directory && join(cwd, directory), PASS: pass, CODE: code },
    });
    assert.ifError(result.error);
    assert.deepEqual(readFileSync(peer), original);
    if (code === 'EIO') return result;
    assert.equal(result.status, 0, result.stderr);
    if (directory && code === 'EACCES') {
      assert.match(result.stderr, /EACCES/);
      assert.ok(result.stderr.includes(directory), result.stderr);
      // Handoff separately reports the normal path to its memory file.
      const diagnostics = result.stderr.split('\n').filter(line => !line.includes('Memory JSON upserted:'));
      assert.ok(diagnostics.every(line => !line.includes(root)));
      assert.doesNotMatch(result.stderr, /private-|collect: adapters failed/);
    }
    return result;
  }
  return { run, initial, target, write };
}

function checkContributions(ledger, { claude, codex }) {
  const session = ledger.sessions[0];
  const totals = { [thread]: codex ? 140 : 80, 'cursor-row': 11, 'local:row': 22 };
  if (claude) totals['private-new'] = 33;
  assert.deepEqual([...session.sourceIds].sort(), Object.keys(totals).sort());
  assert.deepEqual(session.sourceTotals, totals);
  assert.deepEqual(session.sourceSessions, { [thread]: sessionId });
  const expected = { cursor: 11, amp: 22, codex: codex ? 120 : 80 };
  if (claude) expected.claude = 33;
  assert.equal(session.byModel.length, Object.keys(expected).length);
  assert.deepEqual(Object.fromEntries(session.byModel.map(row => [row.platform, row.totalTokens])), expected);
  assert.equal(session.totalTokens, Object.values(expected).reduce((a, b) => a + b));
  assert.deepEqual(ledger.codexOverlaps, []);
  if (codex) {
    assert.equal(ledger.codexProgress[0].totalTokens, 140);
    assert.equal(ledger.codexProgress[0].delta, 40);
  } else {
    assert.deepEqual(ledger.codexProgress, [point(80)]);
    assert.deepEqual(session.byModel.filter(row => row.platform === 'codex'), [codexRow]);
  }
}

for (const directory of [changes, archive]) {
  test(`denied ${directory} keeps independent spend and recovers Claude and Codex only once`, t => {
    const { run } = fixture(t);
    const { stdout, stderr } = run([...collect, '--json'], directory);
    checkContributions(JSON.parse(stdout), { claude: false, codex: false });
    assert.match(stderr, /claude: skipped.*EACCES.*restore access.*metrics \S+ --collect/i);
    assert.match(stderr, /codex.*defer.*EACCES.*restore access.*metrics \S+ --collect/i);
    assert.match(stderr, /incomplete.*history/i);
    const restored = JSON.parse(run([...collect, '--json']).stdout);
    checkContributions(restored, { claude: true, codex: true });
    assert.deepEqual(JSON.parse(run([...collect, '--json']).stdout), restored);
  });
}

for (const directory of [undefined, changes, archive]) {
  test(`named collection keeps summary JSON clean and confirms text output with ${directory ?? 'full access'}`, t => {
    const { run } = fixture(t);
    const { stdout, stderr } = run([...collect, '--summary-json'], directory);
    const summary = JSON.parse(stdout);
    assert.equal(summary.version, 2);
    assert.equal(summary.change, 'demo');
    assert.equal(summary.spend.totalTokens, directory ? 113 : 186);
    assert.deepEqual(Object.keys(summary).sort(), [
      'archivedAt', 'change', 'createdAt', 'phases', 'spend', 'spendByModel', 'spendByPlatform', 'totals', 'version',
    ]);
    if (directory) assert.match(stderr, /incomplete.*history/i);
    assert.match(run(collect, directory).stdout, /collect: \d+ new source/);
  });
}

test('a transient denial affects only the platform whose scan failed', t => {
  for (const pass of [1, 2, 3]) {
    const { run } = fixture(t);
    const { stdout, stderr } = run([...collect, '--json'], archive, pass);
    checkContributions(JSON.parse(stdout), { claude: pass !== 1, codex: pass !== 2 });
    assert.equal(/claude: skipped/.test(stderr), pass === 1);
    assert.equal(/codex.*defer/i.test(stderr), pass === 2);
    assert.equal(/incomplete.*history/i.test(stderr), pass === 3);
  }
});

test('a matching counter in a readable peer cannot establish an overlap during a partial scan', t => {
  const { run, write, target } = fixture(t);
  write(join(dirname(target), '../other/metrics.json'), {
    version: 2, change: 'other', sessions: [],
    codexProgress: [{ ...point(140), at, delta: 40 }],
  });
  const denied = run([...collect, '--json'], archive, 2);
  checkContributions(JSON.parse(denied.stdout), { claude: true, codex: false });
  assert.doesNotMatch(denied.stderr, /shared Codex increment/);
  const recovered = JSON.parse(run([...collect, '--json']).stdout);
  assert.deepEqual(recovered.codexOverlaps, [{
    id: thread, sessionId, at, totalTokens: 140, delta: 40, first: 'other', second: 'demo',
  }]);
});

test('Codex-only handoff defers the entire increment without a complete baseline', t => {
  const { run, initial, target } = fixture(t);
  const { stderr } = run(['handoff', 'demo', '--platform', 'codex', '--closed-role', 'Implementer',
    '--runtime', 'local', '--model', 'test', '--done', 'Offline', '--blocked', 'none',
    '--next-role', 'Reviewer', '--next-command', '/opsx:review demo', '--started-at', start], archive);
  const ledger = JSON.parse(readFileSync(target));
  assert.match(stderr, /codex.*defer/i);
  assert.doesNotMatch(stderr, /claude: skipped/);
  assert.deepEqual(ledger.codexProgress, initial.codexProgress);
  assert.deepEqual(ledger.codexOverlaps, initial.codexOverlaps);
  assert.equal(ledger.sessions.length, 2);
  assert.equal(ledger.sessions[1].totalTokens, null);
});

test('read-only diagnostics inspect the raw target once even when the root cannot be listed', t => {
  const { run, target, initial, write } = fixture(t);
  initial.sessions[0].sourceSessions = {};
  initial.sessions[0].totalTokens = 81;
  initial.codexOverlaps.push({ first: 'demo', second: 'peer', delta: 7 });
  for (const version of [2, 1]) {
    write(target, { ...initial, version });
    const bytes = readFileSync(target);
    for (const flags of [[], ['--json'], ['--summary-json']]) {
      const args = ['metrics', 'demo', ...flags];
      const control = run(args);
      const { stdout, stderr } = run(args, changes);
      assert.equal(stdout, control.stdout);
      assert.equal(stderr.match(/incomplete.*history/gi)?.length, 1);
      assert.equal(stderr.match(/session=81 byModel=80/g)?.length, 1);
      assert.equal(stderr.match(/shared Codex increment 7/g)?.length, 1);
      assert.equal(stderr.match(/legacy source format/g)?.length ?? 0, version === 2 ? 1 : 0);
      assert.deepEqual(readFileSync(target), bytes);
    }
  }
});

test('a missing directory stays silent and other listing errors still propagate', t => {
  const { run } = fixture(t);
  const args = ['metrics', 'demo', '--json'];
  assert.equal(run(args, archive, undefined, 'ENOENT').stderr, '');
  const failure = run(args, archive, undefined, 'EIO');
  assert.notEqual(failure.status, 0);
  assert.match(failure.stderr, /private-error/);
});
