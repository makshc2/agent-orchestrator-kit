import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const utc = clock => '2026-12-13T' + clock + 'Z';
const parent = ['22:12:27.716', 76969248, 148028, 76331008, 77117276];
const first = ['22:10:54.116', 436300, 5812, 408704, 442112];
const last = ['22:12:27.702', 791375, 1975, 711808, 793350];
const names = ['main', 'child-a', 'child-b'];

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'reviewer-replay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fixture(t, cli, order, separate) {
  const root = temp(t);
  const cwd = join(root, 'project');
  const change = join(cwd, 'openspec/changes/probe');
  const home = join(root, 'home');
  const codex = join(home, '.codex');
  const sessions = join(codex, 'sessions');
  mkdirSync(change, { recursive: true });
  mkdirSync(sessions, { recursive: true });
  const clock = join(root, 'clock.mjs');
  // Only fix the clock and the directory enumeration order in the child CLI.
  writeFileSync(clock, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const read = fs.readdirSync;
    fs.readdirSync = (path, ...args) => {
      const entries = read(path, ...args);
      return path === process.env.SESSIONS ? entries.sort((a,b) => a.name.localeCompare(b.name)) : entries;
    };
    syncBuiltinESMExports();
    const Native = Date;
    globalThis.Date = class extends Native {
      static now() { return Native.parse(process.env.NOW); }
      constructor(...args) { super(...(args.length ? args : [Date.now()])); }
    };
  `);
  function append(i, type, timestamp, payload) {
    const file = join(sessions, 'rollout-' + order.indexOf(i) + '.jsonl');
    appendFileSync(file, JSON.stringify({ timestamp: utc(timestamp), type, payload }) + '\n');
  }
  function count(i, [time, input_tokens, output_tokens, cached_input_tokens, total_tokens]) {
    append(i, 'event_msg', time, {
      type: 'token_count', info: { total_token_usage: { input_tokens, output_tokens, cached_input_tokens, total_tokens } },
    });
  }
  [parent, first, last].forEach((row, i) => {
    append(i, 'session_meta', '22:10:00.000', {
      id: names[i], cwd, session_id: separate ? names[i] : names[0],
      ...(i ? { parent_thread_id: names[0], source: { subagent: {} } } : {}),
    });
    append(i, 'turn_context', '22:10:00.000', { model: 'synthetic-model' });
    count(i, row);
  });
  function persist(start, end) {
    execFileSync(process.execPath, [
      '--import', pathToFileURL(clock).href, cli, 'handoff', 'probe', '--platform', 'codex',
      '--model', 'synthetic-model', '--runtime', 'local', '--closed-role', 'Spec Reviewer',
      '--done', 'probe', '--blocked', 'none', '--next-role', 'Implementer',
      '--next-command', '/opsx:apply probe', '--started-at', utc(start),
    ], {
      cwd, timeout: 15000, stdio: 'pipe',
      env: { HOME: home, CODEX_HOME: codex, SESSIONS: sessions, NOW: utc(end), DO_NOT_TRACK: '1' },
    });
    return JSON.parse(readFileSync(join(change, 'metrics.json'), 'utf8'));
  }
  return {
    initial: () => persist('22:11:05.468', '22:12:32.462'),
    growChild() {
      count(2, ['22:22:10.000', last[1] + 100, last[2], last[3], last[4] + 100]);
      return persist('22:22:00.000', '22:22:30.000');
    },
  };
}

function check(metrics, sessionTotal, modelTotal, counters, spend, models) {
  const session = metrics.sessions.at(-1);
  assert.equal(session.role, 'Spec Reviewer');
  assert.equal(session.spendSource, sessionTotal === null ? 'unreported' : 'adapter');
  assert.equal(session.totalTokens, sessionTotal);
  assert.deepEqual(session.byModel.map(row => row.totalTokens), modelTotal === null ? [] : [modelTotal]);
  assert.deepEqual(session.sourceTotals, counters);
  assert.equal(metrics.spend.totalTokens, spend);
  assert.deepEqual(metrics.spendByModel.map(row => row.totalTokens), [models]);
}

function historicalCli(t) {
  const root = temp(t);
  // Disallow transport even on Git versions that ignore GIT_NO_LAZY_FETCH.
  const git = (...args) => execFileSync('git', args, {
    cwd: repo, encoding: 'utf8',
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
  });
  const rev = '6048a24780e03f2473071661fb8f7ab45803fb23';
  const files = git('ls-tree', '-r', '--name-only', '-z', rev, '--', 'bin').split('\0').filter(Boolean);
  for (const file of [...files, 'package.json']) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, git('show', rev + ':' + file));
  }
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  return join(root, 'bin/agent-orchestrator.js');
}

function components(row) {
  return [row.inputTokens, row.outputTokens, row.cacheReadTokens, row.totalTokens];
}

function replay(t, cli, legacy) {
  const shared = fixture(t, cli, [0, 1, 2], false);
  const swapped = fixture(t, cli, [0, 2, 1], false);
  const initial = shared.initial();
  if (legacy) {
    // Historical expectations of 6048a24, kept verbatim.
    check(initial, 2380050, 78352738, { main: 77117276 }, 2380050, 78352738);
    assert.deepEqual(components(initial.sessions[0]), [2374125, 5925, 2135424, 2380050]);
    assert.deepEqual(components(initial.sessions[0].byModel[0]), [78196923, 155815, 77451520, 78352738]);
    check(shared.growChild(), null, null, {}, 2380050, 78352738);
    check(swapped.initial(), 3 * first[4], 78352738, { main: 77117276 }, 3 * first[4], 78352738);
  } else {
    // Current CLI: every thread of the shared key is added, in either traversal order.
    const threads = { main: 77117276, 'child-a': 442112, 'child-b': 793350 };
    for (const metrics of [initial, swapped.initial()]) {
      check(metrics, 78352738, 78352738, threads, 78352738, 78352738);
      assert.deepEqual(components(metrics.sessions[0]), [78196923, 155815, 77451520, 78352738]);
      assert.deepEqual(components(metrics.sessions[0].byModel[0]), [78196923, 155815, 77451520, 78352738]);
    }
    check(shared.growChild(), 100, 100, { 'child-b': 793450 }, 78352838, 78352838);
  }

  const separate = fixture(t, cli, [0, 1, 2], true);
  check(separate.initial(), 78352738, 78352738, {
    main: 77117276, 'child-a': 442112, 'child-b': 793350,
  }, 78352738, 78352738);
  check(separate.growChild(), 100, 100, { 'child-b': 793450 }, 78352838, 78352838);
}

test('current CLI handles shared and distinct Codex keys, traversal order and child growth', t => {
  replay(t, join(repo, 'bin/agent-orchestrator.js'), false);
});

if (process.env.REPLAY_6048A24 === '1') {
  test('6048a24 reproduces the three Spec Reviewer totals and the last-file effect', t => {
    replay(t, historicalCli(t), true);
  });
}
