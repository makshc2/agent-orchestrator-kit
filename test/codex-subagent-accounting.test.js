import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const FIELDS = ['input', 'output', 'cached', 'total'];
const handoffArgs = startedAt => [
  cli, 'handoff', 'probe', '--platform', 'codex', '--model', 'mock-model', '--runtime', 'local',
  '--closed-role', 'Spec Reviewer', '--done', 'probe', '--blocked', 'none', '--next-role', 'Implementer',
  '--next-command', '/opsx:apply probe', '--started-at', startedAt,
];

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'codex-subagent-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sum(rows) {
  const out = { input: 0, output: 0, cached: 0, total: 0 };
  for (const row of rows) for (const field of FIELDS) out[field] += row[field];
  return out;
}

const same = (a, b) => FIELDS.every(field => a[field] === b[field]);

// Compares the request ledger with the last rollout counter of every thread.
// A run without children satisfies both definitions and is reported as independent.
function classify(ledger, counters, parentId) {
  const threads = Object.keys(counters);
  const own = id => sum(ledger.filter(row => row.thread === id));
  const known = ledger.every(row => threads.includes(row.thread));
  if (known && threads.every(id => same(counters[id], own(id)))) return 'independent';
  const children = threads.filter(id => id !== parentId);
  if (known && same(counters[parentId], sum(ledger)) && children.every(id => same(counters[id], own(id)))) {
    return 'inclusive';
  }
  return 'inconsistent';
}

function sessionComponents(session) {
  return [session.inputTokens, session.outputTokens, session.cacheReadTokens, session.totalTokens];
}

// ---- Default part: synthetic rollouts in the measured layout, node only ----

const utc = clock => '2026-12-14T' + clock + 'Z';

function synthetic(t, threads) {
  const root = temp(t);
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  const codex = join(home, '.codex');
  const sessions = join(codex, 'sessions');
  mkdirSync(join(cwd, 'openspec/changes/probe'), { recursive: true });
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
  threads.forEach(({ id, forked, counter }, i) => {
    const file = join(sessions, 'rollout-' + i + '.jsonl');
    const line = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: utc('10:01:00.000'), type, payload }) + '\n');
    const child = { subagent: { thread_spawn: { parent_thread_id: 'shared', depth: 1 } } };
    line('session_meta', {
      session_id: 'shared', id, cwd, source: i ? child : 'exec', ...(forked ? { forked_from_id: 'shared' } : {}),
    });
    if (forked) line('session_meta', { session_id: 'shared', id: 'shared', cwd, source: 'exec' });
    line('turn_context', { model: 'mock-model' });
    const [input_tokens, output_tokens, cached_input_tokens, total_tokens] = counter;
    line('event_msg', {
      type: 'token_count', info: { total_token_usage: { input_tokens, output_tokens, cached_input_tokens, total_tokens } },
    });
  });
  execFileSync(process.execPath, ['--import', pathToFileURL(clock).href, ...handoffArgs(utc('10:00:30.000'))], {
    cwd, timeout: 15000, stdio: 'pipe',
    env: { HOME: home, CODEX_HOME: codex, SESSIONS: sessions, NOW: utc('10:01:30.000'), DO_NOT_TRACK: '1' },
  });
  const metrics = JSON.parse(readFileSync(join(cwd, 'openspec/changes/probe/metrics.json'), 'utf8'));
  return metrics.sessions.at(-1);
}

const PARENT = [31000, 20, 7750, 31020];
const CHILD_A = [10000000, 3, 2500000, 10000003];
const CHILD_B = [100000000, 5, 25000000, 100000005];

test('Factory records the largest thread counter under the shared Codex session key', t => {
  const three = synthetic(t, [
    { id: 'shared', counter: PARENT }, { id: 'child-a', counter: CHILD_A }, { id: 'child-b', counter: CHILD_B },
  ]);
  assert.equal(three.spendSource, 'adapter');
  assert.equal(three.totalTokens, 100000005);
  assert.deepEqual(three.byModel.map(row => row.totalTokens), [100000005]);
  assert.deepEqual(three.sourceTotals, { shared: 100000005 });
  assert.equal(PARENT[3] + CHILD_A[3] + CHILD_B[3] - three.totalTokens, 10031023);
  // Measured on the current CLI: the session mixes components of different threads.
  assert.deepEqual(sessionComponents(three), [100000000, 22, 25000000, 100000005]);
  assert.notEqual(three.inputTokens + three.outputTokens, three.totalTokens);

  const forked = synthetic(t, [
    { id: 'shared', counter: [7000, 7, 1750, 7007] }, { id: 'child-a', forked: true, counter: CHILD_A },
  ]);
  assert.equal(forked.totalTokens, 10000003);
  assert.deepEqual(forked.byModel.map(row => row.totalTokens), [10000003]);
  assert.deepEqual(forked.sourceTotals, { shared: 10000003 });
  assert.deepEqual(sessionComponents(forked), [10000000, 7, 2500000, 10000003]);
});

test('the comparison tells independent, inclusive and inconsistent counters apart', () => {
  const row = (thread, [input, output, cached, total]) => ({ thread, input, output, cached, total });
  const ledger = [
    row('shared', [1000, 1, 250, 1001]), row('shared', [30000, 19, 7500, 30019]),
    row('child-a', CHILD_A), row('child-b', CHILD_B),
  ];
  const counters = parent => ({
    shared: row('shared', parent), 'child-a': row('child-a', CHILD_A), 'child-b': row('child-b', CHILD_B),
  });
  assert.equal(classify(ledger, counters(PARENT), 'shared'), 'independent');
  assert.equal(classify(ledger, counters([110031000, 28, 27507750, 110031028]), 'shared'), 'inclusive');
  assert.equal(classify(ledger, counters([31000, 20, 7750, 31021]), 'shared'), 'inconsistent');
});

// ---- Live part: the real codex binary against an in-process mock provider ----

const codexBin = process.env.CODEX_BIN || 'codex';
let cachedVersion;

function codexVersion() {
  if (cachedVersion) return cachedVersion;
  // Even the version query gets a throwaway home, so the real ~/.codex is never touched.
  const home = mkdtempSync(join(tmpdir(), 'codex-subagent-'));
  try {
    cachedVersion = execFileSync(codexBin, ['--version'], {
      encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: join(home, '.codex') },
    }).trim();
  } catch (error) {
    assert.fail('CODEX_LIVE_PROBE=1 needs a runnable codex binary, looked for ' + codexBin + ': ' + error.message);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  return cachedVersion;
}

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

// Refuses every proxied connection and keeps only its first line.
async function startSink(t) {
  const lines = [];
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.once('data', data => {
      lines.push(data.toString('latin1').split('\r\n')[0]);
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
  });
  const port = await listen(server);
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  return { port, lines };
}

// The mock chooses the usage of every response, so its ledger is independent of the CLI counters.
async function startMock(t, { children, childRequests = 1, fork = false, hold = false }) {
  const ledger = [];
  const stray = [];
  const perThread = new Map();
  const childOrder = [];
  const held = [];
  const state = { n: 0, waitSentAt: null };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/responses') {
        stray.push(req.method + ' ' + req.url);
        res.writeHead(404, { 'content-type': 'application/json' });
        return res.end('{}');
      }
      const thread = req.headers['thread-id'];
      const session = req.headers['session-id'];
      const parentThread = req.headers['x-codex-parent-thread-id'] ?? null;
      const isParent = thread === session;
      const j = (perThread.get(thread) || 0) + 1;
      perThread.set(thread, j);
      if (!isParent && !childOrder.includes(thread)) childOrder.push(thread);
      const base = isParent ? 1000 : 10 ** (6 + childOrder.indexOf(thread) + 1);
      const input = base * 2 ** (j - 1);
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* answered as an empty turn */ }
      const outputs = (body.input || []).filter(item => item.type === 'function_call_output').map(item => {
        try { return JSON.parse(typeof item.output === 'string' ? item.output : JSON.stringify(item.output)); } catch { return {}; }
      });
      const respond = () => {
        const n = ++state.n;
        const call = (name, args, namespace) => ({
          type: 'function_call', id: 'fc_' + n, call_id: 'call_' + n, name, ...(namespace ? { namespace } : {}),
          arguments: JSON.stringify(args), status: 'completed',
        });
        const message = text => ({
          type: 'message', id: 'msg_' + n, role: 'assistant', status: 'completed',
          content: [{ type: 'output_text', text, annotations: [] }],
        });
        let item;
        let sentWait = false;
        if (isParent) {
          const agents = outputs.map(output => output.agent_id).filter(Boolean);
          const done = new Set(outputs.flatMap(output => Object.entries(output.status || {})
            .filter(([, status]) => status && typeof status === 'object' && 'completed' in status).map(([id]) => id)));
          const pending = agents.filter(id => !done.has(id));
          if (agents.length < children) {
            item = call('spawn_agent', {
              message: 'synthetic child ' + (agents.length + 1), ...(fork ? { fork_context: true } : {}),
            }, 'multi_agent_v1');
          } else if (pending.length && j < 10) {
            item = call('wait_agent', { targets: pending, timeout_ms: 30000 }, 'multi_agent_v1');
            sentWait = true;
          } else {
            item = message('root done');
          }
        } else {
          item = j < childRequests ? call('list_agent_models', {}) : message('child done');
        }
        const usage = {
          input_tokens: input, input_tokens_details: { cached_tokens: input / 4 },
          output_tokens: n, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: input + n,
        };
        ledger.push({ n, thread, session, parentThread, input, cached: input / 4, output: n, total: input + n });
        const id = 'resp_' + n;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const event of [
          { type: 'response.created', response: { id } },
          { type: 'response.output_item.done', output_index: 0, item },
          { type: 'response.completed', response: { id, status: 'completed', output: [item], usage } },
        ]) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n');
        res.end();
        if (sentWait && state.waitSentAt === null) {
          state.waitSentAt = n;
          for (const release of held.splice(0)) release();
        }
      };
      if (hold && !isParent && state.waitSentAt === null) held.push(respond);
      else respond();
    });
  });
  const port = await listen(server);
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port, ledger, stray, state };
}

function rolloutFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return rolloutFiles(path);
    return /^rollout-.*\.jsonl$/.test(entry.name) ? [path] : [];
  });
}

// Reads only the first session_meta row and the token_count rows of a rollout.
function readRollout(file) {
  const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const meta = rows.find(row => row.type === 'session_meta').payload;
  const counts = rows.filter(row => row.payload?.type === 'token_count' && row.payload.info?.total_token_usage)
    .map(row => {
      const usage = row.payload.info.total_token_usage;
      return { input: usage.input_tokens, output: usage.output_tokens, cached: usage.cached_input_tokens, total: usage.total_tokens };
    });
  return {
    id: meta.id, sessionId: meta.session_id, cliVersion: meta.cli_version, forkedFromId: meta.forked_from_id ?? null,
    parentThreadId: meta.source?.subagent?.thread_spawn?.parent_thread_id ?? null, counts,
  };
}

function runCodex(cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(codexBin, ['exec', '--skip-git-repo-check', '-s', 'read-only', 'synthetic probe'], {
      cwd, env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 60000, killSignal: 'SIGKILL',
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stderr }));
  });
}

async function liveControl(t, options) {
  const version = codexVersion();
  t.diagnostic('codex --version: ' + version);
  const root = temp(t);
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  const codexHome = join(home, '.codex');
  mkdirSync(join(cwd, 'openspec/changes/probe'), { recursive: true });
  mkdirSync(codexHome, { recursive: true });
  const sink = await startSink(t);
  const mock = await startMock(t, options);
  writeFileSync(join(codexHome, 'config.toml'), [
    'model = "mock-model"', 'model_provider = "mock"', '', '[model_providers.mock]', 'name = "mock"',
    'base_url = "http://127.0.0.1:' + mock.port + '/v1"', 'wire_api = "responses"', '',
  ].join('\n'));
  const proxy = 'http://127.0.0.1:' + sink.port;
  const startedAt = new Date().toISOString();
  const run = await runCodex(cwd, {
    PATH: process.env.PATH, HOME: home, CODEX_HOME: codexHome,
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1',
    http_proxy: proxy, https_proxy: proxy, all_proxy: proxy, no_proxy: '127.0.0.1',
  });
  assert.equal(run.code, 0, 'codex exec failed (' + run.signal + '): ' + run.stderr);
  t.diagnostic('refused by the proxy sink: ' + JSON.stringify([...new Set(sink.lines)].sort()));
  t.diagnostic('stray mock requests: ' + JSON.stringify(mock.stray));

  const { ledger } = mock;
  const rollouts = rolloutFiles(join(codexHome, 'sessions')).map(readRollout);
  const sessionId = ledger[0].session;
  const parent = rollouts.find(rollout => rollout.id === sessionId);
  const kids = rollouts.filter(rollout => rollout !== parent);
  assert.deepEqual(rollouts.map(rollout => rollout.id).sort(), [...new Set(ledger.map(row => row.thread))].sort());
  assert.equal(kids.length, options.children);
  for (const rollout of rollouts) {
    assert.equal(rollout.sessionId, sessionId);
    assert.equal('codex-cli ' + rollout.cliVersion, version);
  }
  for (const kid of kids) {
    assert.equal(kid.parentThreadId, sessionId);
    assert.ok(ledger.filter(row => row.thread === kid.id).every(row => row.parentThread === sessionId && row.session === sessionId));
    assert.ok(ledger.filter(row => row.thread === kid.id).length <= 3);
  }
  const own = ledger.filter(row => row.thread === sessionId);
  assert.ok(own.length <= 10 && own.every(row => row.session === sessionId && row.parentThread === null));

  const counters = Object.fromEntries(rollouts.map(rollout => [rollout.id, rollout.counts.at(-1)]));
  const prefixes = own.map((_, i) => sum(own.slice(0, i + 1)));
  const distinct = parent.counts.filter((count, i, all) => !i || count.total !== all[i - 1].total);
  assert.deepEqual(distinct, prefixes);
  for (const rollout of rollouts) {
    t.diagnostic((rollout === parent ? 'parent' : 'child') + ': requests ' + ledger.filter(row => row.thread === rollout.id).length
      + ', ledger ' + JSON.stringify(sum(ledger.filter(row => row.thread === rollout.id)))
      + ', rollout ' + JSON.stringify(counters[rollout.id]));
  }
  const result = classify(ledger, counters, sessionId);
  t.diagnostic('comparison: ' + result);

  // What Factory records for the same rollouts, read through the real handoff with the real clock.
  execFileSync(process.execPath, handoffArgs(startedAt), {
    cwd, timeout: 15000, stdio: 'pipe', env: { HOME: home, CODEX_HOME: codexHome, DO_NOT_TRACK: '1' },
  });
  const session = JSON.parse(readFileSync(join(cwd, 'openspec/changes/probe/metrics.json'), 'utf8')).sessions.at(-1);
  const largest = rollouts.reduce((a, b) => (counters[b.id].total > counters[a.id].total ? b : a));
  const ledgerTotal = sum(ledger).total;
  assert.equal(session.spendSource, 'adapter');
  assert.equal(session.totalTokens, counters[largest.id].total);
  assert.deepEqual(session.byModel.map(row => row.totalTokens), [counters[largest.id].total]);
  assert.deepEqual(session.sourceTotals, { [sessionId]: counters[largest.id].total });
  const remainder = ledgerTotal - session.totalTokens;
  assert.equal(remainder, sum(ledger.filter(row => row.thread !== largest.id)).total);
  if (!options.children) assert.equal(remainder, 0);
  const [input, output, cached] = sessionComponents(session);
  const oneThread = rollouts.some(rollout => counters[rollout.id].input === input
    && counters[rollout.id].output === output && counters[rollout.id].cached === cached);
  t.diagnostic('Factory: ledger total ' + ledgerTotal + ', session ' + session.totalTokens + ', remainder ' + remainder
    + ', session input/output/cached ' + [input, output, cached].join('/') + ', components of one thread: ' + oneThread);
  return { ledger, parent, kids, counters, own, result, sessionId, waitSentAt: mock.state.waitSentAt };
}

if (process.env.CODEX_LIVE_PROBE === '1') {
  test('live baseline: a parent without children counts its own requests', async t => {
    const { counters, own, sessionId } = await liveControl(t, { children: 0 });
    // The baseline cannot tell independent from inclusive, so only the equality is asserted.
    assert.deepEqual(counters[sessionId], sum(own));
  });

  test('live: one child keeps its usage out of the parent counter', async t => {
    const { result } = await liveControl(t, { children: 1 });
    assert.equal(result, 'independent');
  });

  test('live: two children keep their usage out of the parent counter', async t => {
    const { result } = await liveControl(t, { children: 2 });
    assert.equal(result, 'independent');
  });

  test('live: the parent counter does not move while only the child makes requests', async t => {
    const { result, ledger, kids, parent, own, waitSentAt } = await liveControl(t, { children: 1, childRequests: 3, hold: true });
    assert.equal(result, 'independent');
    const waitIndex = own.findIndex(row => row.n === waitSentAt);
    const next = own[waitIndex + 1];
    const childRows = ledger.filter(row => row.thread === kids[0].id);
    assert.equal(childRows.length, 3);
    assert.ok(childRows.every(row => row.n > waitSentAt && row.n < next.n));
    const before = sum(own.slice(0, waitIndex + 1));
    const beforeAt = parent.counts.findLastIndex(count => count.total === before.total);
    const after = parent.counts.slice(beforeAt + 1).find(count => count.total !== before.total);
    t.diagnostic('parent before the interval ' + JSON.stringify(parent.counts[beforeAt]) + ', after ' + JSON.stringify(after));
    for (const field of FIELDS) assert.equal(after[field] - parent.counts[beforeAt][field], next[field]);
  });

  test('live: a forked child starts its counter from its own first request', async t => {
    const { result, ledger, kids } = await liveControl(t, { children: 1, fork: true });
    assert.equal(result, 'independent');
    assert.ok(kids[0].forkedFromId);
    const first = ledger.find(row => row.thread === kids[0].id);
    const difference = FIELDS.map(field => kids[0].counts[0][field] - first[field]);
    t.diagnostic('fork_context: first child counter minus its first request (input/output/cached/total) ' + difference.join('/'));
    assert.deepEqual(difference, [0, 0, 0, 0]);
  });
}
