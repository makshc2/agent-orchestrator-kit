import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { detectSessionClient, resolveRestoreClient, readAmpSessionHint, readCodexModel, parseAmpThreadList, isUsableTtyPath } from '../bin/session-client.js';
import { collectSpend } from '../bin/spend-collect.js';

test('detectSessionClient: Amp env beats Cursor env', () => {
  const client = detectSessionClient({
    env: { AMP_CURRENT_THREAD: 'T-1', CURSOR_AGENT: '1' },
  });
  assert.deepEqual(client, { platform: 'amp', threadId: 'T-1', source: 'amp-env' });
});

test('detectSessionClient: Cursor env when Amp env is empty', () => {
  const client = detectSessionClient({
    env: { CURSOR_AGENT: '1', CURSOR_CONVERSATION_ID: 'c-1' },
    parentComm: 'node',
  });
  assert.equal(client.platform, 'cursor');
  assert.equal(client.source, 'cursor-env');
  assert.equal(client.threadId, 'c-1');
});

test('detectSessionClient: parent amp + session.json tty', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-client-tty-'));
  try {
    const amp = join(root, 'amp');
    mkdirSync(amp, { recursive: true });
    writeFileSync(join(amp, 'session.json'), JSON.stringify({
      lastThreadId: 'T-other',
      lastThreadByTerminal: {
        'tty:/dev/pts/1': { lastThreadId: 'T-tty', updatedAt: Date.now() },
      },
    }));
    const client = detectSessionClient({
      env: { AMP_DATA_DIR: amp },
      homedir: root,
      parentComm: 'amp',
      ttyKey: 'tty:/dev/pts/1',
      now: Date.now(),
    });
    assert.equal(client.platform, 'amp');
    assert.equal(client.threadId, 'T-tty');
    assert.equal(client.source, 'amp-parent');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('readAmpSessionHint ignores stale tty mapping', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-client-stale-'));
  try {
    const amp = join(root, 'amp');
    mkdirSync(amp, { recursive: true });
    writeFileSync(join(amp, 'session.json'), JSON.stringify({
      lastThreadByTerminal: {
        'tty:/dev/pts/1': { lastThreadId: 'T-old', updatedAt: Date.now() - 8 * 60 * 60 * 1000 },
      },
    }));
    const hint = readAmpSessionHint({
      env: { AMP_DATA_DIR: amp },
      homedir: root,
      ttyKey: 'tty:/dev/pts/1',
      now: Date.now(),
    });
    assert.equal(hint.threadId, '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detectSessionClient: parent amp without tty uses threads list, not lastThreadId', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-client-list-'));
  try {
    const amp = join(root, 'amp');
    mkdirSync(amp, { recursive: true });
    writeFileSync(join(amp, 'session.json'), JSON.stringify({
      lastThreadId: 'T-01a05425-4ae7-735e-aa8b-0441efc12b01',
    }));
    const client = detectSessionClient({
      env: { AMP_DATA_DIR: amp },
      homedir: root,
      parentComm: 'amp',
      ttyKey: 'tty:/dev/null',
      listAmpThreads: () => [
        'T-01a0541e-a7f5-779f-9305-4b9a467c90f8',
        'T-01a05425-4ae7-735e-aa8b-0441efc12b01',
      ],
    });
    assert.equal(client.platform, 'amp');
    assert.equal(client.threadId, 'T-01a0541e-a7f5-779f-9305-4b9a467c90f8');
    assert.equal(client.source, 'amp-threads-list');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detectSessionClient: no env / no amp parent / no tty uses fresh lastThreadId as amp-session-last', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-client-last-'));
  try {
    const amp = join(root, 'amp');
    mkdirSync(amp, { recursive: true });
    writeFileSync(join(amp, 'session.json'), JSON.stringify({
      lastThreadId: 'T-lock',
      updatedAt: Date.now(),
    }));
    const client = detectSessionClient({
      parentComm: 'node',
      env: { AMP_DATA_DIR: amp },
      ttyKey: 'tty:/dev/null',
      now: Date.now(),
    });
    assert.equal(client.platform, 'amp');
    assert.equal(client.threadId, 'T-lock');
    assert.equal(client.source, 'amp-session-last');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detectSessionClient: Amp env beats a simultaneous fresh lastThreadId of another id', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-client-env-last-'));
  try {
    const amp = join(root, 'amp');
    mkdirSync(amp, { recursive: true });
    writeFileSync(join(amp, 'session.json'), JSON.stringify({
      lastThreadId: 'T-other',
      updatedAt: Date.now(),
    }));
    const client = detectSessionClient({
      parentComm: 'node',
      env: { AMP_DATA_DIR: amp, AMP_CURRENT_THREAD: 'T-env' },
      ttyKey: 'tty:/dev/null',
      now: Date.now(),
    });
    assert.equal(client.platform, 'amp');
    assert.equal(client.threadId, 'T-env');
    assert.equal(client.source, 'amp-env');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('collectSpend with amp-session-last threadId T-lock does not ingest another thread', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-client-tlock-collect-'));
  try {
    const amp = join(root, 'amp');
    const cwd = join(root, 'proj');
    mkdirSync(amp, { recursive: true });
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(amp, 'session.json'), JSON.stringify({
      lastThreadId: 'T-lock',
      updatedAt: Date.now(),
    }));
    const client = detectSessionClient({
      parentComm: 'node',
      env: { AMP_DATA_DIR: amp },
      ttyKey: 'tty:/dev/null',
      now: Date.now(),
    });
    assert.equal(client.threadId, 'T-lock');
    assert.equal(client.source, 'amp-session-last');
    const result = collectSpend({
      cwd,
      env: { HOME: join(root, 'home'), AMP_DATA_DIR: amp },
      homedir: join(root, 'home'),
      windowStart: '2026-08-30T00:00:00.000Z',
      windowEnd: '2026-08-30T23:59:59.000Z',
      platforms: ['amp'],
      ampThreadId: client.threadId,
      listRecentAmpThreads: false,
      exportAmpThread: (id) => ({
        id,
        agentMode: 'low',
        env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
        messages: [{
          messageId: 'm-lock',
          usage: {
            model: 'accounts/fireworks/models/glm-5p2',
            totalInputTokens: 20,
            outputTokens: 4,
            timestamp: '2026-08-30T12:00:00.000Z',
          },
        }],
      }),
    });
    assert.ok(result.sources.length >= 1);
    assert.ok(result.sources.every((src) => String(src.id).startsWith('T-lock:')));
    assert.equal(result.sources.some((src) => String(src.id).startsWith('T-archive:')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('parseAmpThreadList reads Thread ID column', () => {
  const text = [
    'Title                                         Last Updated  Visibility  Messages  Thread ID',
    '────────────────────────────────────────────  ────────────  ──────────  ────────  ──────────────────────────────────────',
    'Модель Amp-агента                             2m ago        Workspace   4         T-01a0541e-a7f5-779f-9305-4b9a467c90f8',
    'Визначення назви агента                       3m ago        Workspace   1         T-01a05425-4ae7-735e-aa8b-0441efc12b01',
  ].join('\n');
  assert.deepEqual(parseAmpThreadList(text), [
    'T-01a0541e-a7f5-779f-9305-4b9a467c90f8',
    'T-01a05425-4ae7-735e-aa8b-0441efc12b01',
  ]);
});

test('isUsableTtyPath rejects /dev/null and pipes', () => {
  assert.equal(isUsableTtyPath('/dev/null'), false);
  assert.equal(isUsableTtyPath('tty:/dev/null'), false);
  assert.equal(isUsableTtyPath('pipe:[123]'), false);
  assert.equal(isUsableTtyPath('/dev/pts/1'), true);
});

test('resolveRestoreClient: --platform overrides detection', () => {
  const client = resolveRestoreClient({
    env: { AMP_CURRENT_THREAD: 'T-1' },
    platform: 'cursor',
  });
  assert.equal(client.platform, 'cursor');
  assert.equal(client.threadId, 'T-1');
  assert.equal(client.source, 'flag');
});

test('collectSpend Amp CLI export is used when injected', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-amp-cli-'));
  try {
    const cwd = join(root, 'proj');
    mkdirSync(cwd, { recursive: true });
    const result = collectSpend({
      cwd,
      env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp') },
      homedir: join(root, 'home'),
      windowStart: '2026-08-30T00:00:00.000Z',
      windowEnd: '2026-08-30T23:59:59.000Z',
      platforms: ['amp'],
      ampThreadId: 'T-cli',
      exportAmpThread: (id) => ({
        id,
        agentMode: 'low',
        env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
        messages: [{
          messageId: 'm1',
          usage: {
            model: 'accounts/fireworks/models/glm-5p2',
            totalInputTokens: 100,
            outputTokens: 9,
            timestamp: '2026-08-30T12:00:00.000Z',
          },
        }],
      }),
      usageAmpThread: () => ({
        costUsd: 1.3,
        models: [{ model: 'GLM-5.2', costUsd: 0.67, inputTokens: 100, outputTokens: 9 }],
      }),
    });
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].id, 'T-cli:m1');
    assert.equal(result.sources[0].via, 'amp-cli');
    assert.equal(result.sources[0].model, 'accounts/fireworks/models/glm-5p2');
    assert.equal(result.sources[0].agentMode, 'low');
    assert.equal(result.byPlatform.amp.source, 'amp-cli');
    assert.equal(result.ampThreads[0].agentMode, 'low');
    assert.equal(result.ampThreads[0].costUsd, 1.3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const CODEX_MAX_AGE_MS = 2 * 60 * 60 * 1000;

function codexFixture(prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, 'home');
  const codexHome = join(root, 'codex-home');
  const cwd = join(root, 'proj');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(codexHome, 'sessions'), { recursive: true });
  mkdirSync(cwd, { recursive: true });
  return { root, home, codexHome, cwd };
}

function writeCodexRollout(sessionsRoot, { cwd, sessionId, timestamp, name = 'rollout-1.jsonl', mtime = null }) {
  const dir = join(sessionsRoot, '2026', '12', '08');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `${JSON.stringify({
    type: 'session_meta',
    payload: { cwd, session_id: sessionId, timestamp },
  })}\n`);
  if (mtime != null) utimesSync(file, new Date(mtime), new Date(mtime));
  return file;
}

test('readCodexModel uses matching session metadata and the latest complete turn across long tool outputs', t => {
  const { root, home, codexHome, cwd } = codexFixture('aok-codex-model-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: home, CODEX_HOME: codexHome, CODEX_SESSION_ID: 'second', CODEX_THREAD_ID: 'first' };
  const sessions = join(codexHome, 'sessions');
  const context = model => JSON.stringify({ type: 'turn_context', payload: { model } }) + '\n';
  const make = (id, name = id) => writeCodexRollout(sessions, { cwd, sessionId: id, name: 'rollout-' + name + '.jsonl' });
  appendFileSync(make('mismatch', '0-first'), context('wrong-thread'));
  const first = make('first');
  appendFileSync(first, context('old') + context('gpt-6.3-astra'));
  appendFileSync(first, JSON.stringify({ type: 'response_item', payload: { data: 'x'.repeat(270000), model: 'ignored' } })
    + '\n{"type":"turn_context","payload":');
  appendFileSync(make('second'), context('gpt-6.2-sol'));
  assert.deepEqual(readCodexModel(env), { model: 'gpt-6.3-astra', source: 'session' });
  delete env.CODEX_THREAD_ID;
  assert.deepEqual(readCodexModel(env), { model: 'gpt-6.2-sol', source: 'session' });
  delete env.CODEX_SESSION_ID;
  assert.equal(readCodexModel(env), null);
});

test('readCodexModel reads the top-level user setting only, with CODEX_HOME taking precedence', t => {
  const { root, home, codexHome } = codexFixture('aok-codex-config-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex/config.toml'), '# model = "ignored"\n model = "gpt-6-luna" # comment\n');
  assert.deepEqual(readCodexModel({ HOME: home }), { model: 'gpt-6-luna', source: 'config' });
  const env = { HOME: home, CODEX_HOME: codexHome };
  const file = join(codexHome, 'config.toml');
  writeFileSync(file, "[profiles.unused]\nmodel = 'ignored'\n");
  assert.equal(readCodexModel(env), null);
  writeFileSync(file, "developer_instructions = '''\nmodel = 'ignored'\n'''\nmodel = 'gpt-6-sol'\n");
  assert.deepEqual(readCodexModel(env), { model: 'gpt-6-sol', source: 'config' });
  writeFileSync(file, "model='gpt-6.1-terra'\n[profiles.unused]\nmodel = 'ignored'\n");
  assert.deepEqual(readCodexModel(env), { model: 'gpt-6.1-terra', source: 'config' });
});

function writeFreshAmpSession(dir, lastThreadId, updatedAt) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.json'), JSON.stringify({ lastThreadId, updatedAt }));
}

test('detectSessionClient: Amp env beats parent codex', () => {
  const ctx = codexFixture('aok-codex-amp-env-');
  try {
    const client = detectSessionClient({
      parentComm: 'codex',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome, AMP_CURRENT_THREAD: 'T-amp' },
      ttyKey: 'tty:/dev/null',
    });
    assert.deepEqual(client, { platform: 'amp', threadId: 'T-amp', source: 'amp-env' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: Cursor env beats parent codex', () => {
  const ctx = codexFixture('aok-codex-cursor-env-');
  try {
    const client = detectSessionClient({
      parentComm: 'codex',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: {
        HOME: ctx.home,
        CODEX_HOME: ctx.codexHome,
        CURSOR_AGENT: '1',
        CURSOR_CONVERSATION_ID: 'c-cursor',
      },
      ttyKey: 'tty:/dev/null',
    });
    assert.deepEqual(client, { platform: 'cursor', threadId: 'c-cursor', source: 'cursor-env' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: Claude env beats parent codex', () => {
  const ctx = codexFixture('aok-codex-claude-env-');
  try {
    const client = detectSessionClient({
      parentComm: 'codex',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome, CLAUDECODE: '1' },
      ttyKey: 'tty:/dev/null',
    });
    assert.deepEqual(client, { platform: 'claude', threadId: null, source: 'claude-env' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: parent codex beats a fresh Amp session.json', () => {
  const ctx = codexFixture('aok-codex-parent-');
  try {
    const amp = join(ctx.root, 'amp');
    const now = Date.now();
    writeFreshAmpSession(amp, 'T-amp-fresh', now);
    const client = detectSessionClient({
      parentComm: 'codex',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome, AMP_DATA_DIR: amp },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.equal(client.platform, 'codex');
    assert.equal(client.source, 'codex-parent');
    assert.equal(client.threadId, null);
    assert.notEqual(client.platform, 'amp');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: parent name that starts with codex beats a fresh Amp session.json', () => {
  const ctx = codexFixture('aok-codex-prefix-');
  try {
    const amp = join(ctx.root, 'amp');
    const now = Date.now();
    writeFreshAmpSession(amp, 'T-amp-fresh', now);
    const client = detectSessionClient({
      parentComm: 'codex-cli',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome, AMP_DATA_DIR: amp },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.equal(client.platform, 'codex');
    assert.equal(client.source, 'codex-parent');
    assert.equal(client.threadId, null);
    assert.notEqual(client.platform, 'amp');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: parent codex takes threadId from a matching rollout older than 2h', () => {
  const ctx = codexFixture('aok-codex-parent-old-');
  try {
    const amp = join(ctx.root, 'amp');
    const now = Date.now();
    const old = now - (CODEX_MAX_AGE_MS + 60 * 1000);
    const elsewhere = join(ctx.root, 'elsewhere');
    mkdirSync(elsewhere, { recursive: true });
    writeFreshAmpSession(amp, 'T-amp-fresh', now);
    const sessions = join(ctx.codexHome, 'sessions');
    writeCodexRollout(sessions, {
      cwd: elsewhere,
      sessionId: 'sess-other',
      timestamp: new Date(now).toISOString(),
      name: 'rollout-other.jsonl',
    });
    writeCodexRollout(sessions, {
      cwd: ctx.cwd,
      sessionId: 'sess-old',
      timestamp: new Date(old).toISOString(),
      name: 'rollout-old.jsonl',
      mtime: old,
    });
    const client = detectSessionClient({
      parentComm: 'codex',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome, AMP_DATA_DIR: amp },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.equal(client.platform, 'codex');
    assert.equal(client.source, 'codex-parent');
    assert.equal(client.threadId, 'sess-old');
    assert.notEqual(client.platform, 'amp');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: fresh matching codex rollout returns source codex-rollout', () => {
  const ctx = codexFixture('aok-codex-fresh-');
  try {
    const now = Date.now();
    writeCodexRollout(join(ctx.codexHome, 'sessions'), {
      cwd: ctx.cwd,
      sessionId: 'sess-fresh',
      timestamp: new Date(now).toISOString(),
      name: 'rollout-fresh.jsonl',
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.deepEqual(client, { platform: 'codex', threadId: 'sess-fresh', source: 'codex-rollout' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: fresh codex rollout under HOME/.codex returns source codex-rollout', () => {
  const ctx = codexFixture('aok-codex-home-');
  try {
    const now = Date.now();
    writeCodexRollout(join(ctx.home, '.codex', 'sessions'), {
      cwd: ctx.cwd,
      sessionId: 'sess-home',
      timestamp: new Date(now).toISOString(),
      name: 'rollout-home.jsonl',
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.deepEqual(client, { platform: 'codex', threadId: 'sess-home', source: 'codex-rollout' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: newest matching codex rollout supplies the session id', () => {
  const ctx = codexFixture('aok-codex-newest-');
  try {
    const now = Date.now();
    const older = now - 30 * 60 * 1000;
    const newer = now - 5 * 60 * 1000;
    const sessions = join(ctx.codexHome, 'sessions');
    writeCodexRollout(sessions, {
      cwd: ctx.cwd,
      sessionId: 'sess-older',
      timestamp: new Date(older).toISOString(),
      name: 'rollout-older.jsonl',
      mtime: older,
    });
    writeCodexRollout(sessions, {
      cwd: ctx.cwd,
      sessionId: 'sess-newer',
      timestamp: new Date(newer).toISOString(),
      name: 'rollout-newer.jsonl',
      mtime: newer,
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.deepEqual(client, { platform: 'codex', threadId: 'sess-newer', source: 'codex-rollout' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: codex rollout with a stale timestamp and a fresh mtime still selects codex', () => {
  const ctx = codexFixture('aok-codex-mtime-');
  try {
    const now = Date.now();
    const stale = now - (CODEX_MAX_AGE_MS + 60 * 1000);
    writeCodexRollout(join(ctx.codexHome, 'sessions'), {
      cwd: ctx.cwd,
      sessionId: 'sess-mtime',
      timestamp: new Date(stale).toISOString(),
      name: 'rollout-mtime.jsonl',
      mtime: now - 1000,
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.deepEqual(client, { platform: 'codex', threadId: 'sess-mtime', source: 'codex-rollout' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: codex rollout with a fresh timestamp and a stale mtime still selects codex', () => {
  const ctx = codexFixture('aok-codex-stamp-');
  try {
    const now = Date.now();
    const stale = now - (CODEX_MAX_AGE_MS + 60 * 1000);
    writeCodexRollout(join(ctx.codexHome, 'sessions'), {
      cwd: ctx.cwd,
      sessionId: 'sess-stamp',
      timestamp: new Date(now).toISOString(),
      name: 'rollout-stamp.jsonl',
      mtime: stale,
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.deepEqual(client, { platform: 'codex', threadId: 'sess-stamp', source: 'codex-rollout' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: fresh Amp session.json beats a fresh codex rollout', () => {
  const ctx = codexFixture('aok-codex-amp-file-');
  try {
    const amp = join(ctx.root, 'amp');
    const now = Date.now();
    writeFreshAmpSession(amp, 'T-amp-fresh', now);
    writeCodexRollout(join(ctx.codexHome, 'sessions'), {
      cwd: ctx.cwd,
      sessionId: 'sess-fresh',
      timestamp: new Date(now).toISOString(),
      name: 'rollout-fresh.jsonl',
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome, AMP_DATA_DIR: amp },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.equal(client.platform, 'amp');
    assert.equal(client.threadId, 'T-amp-fresh');
    assert.equal(client.source, 'amp-session-last');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: codex rollout older than 2h on timestamp and mtime does not select codex', () => {
  const ctx = codexFixture('aok-codex-stale-');
  try {
    const now = Date.now();
    const old = now - (CODEX_MAX_AGE_MS + 60 * 1000);
    writeCodexRollout(join(ctx.codexHome, 'sessions'), {
      cwd: ctx.cwd,
      sessionId: 'sess-stale',
      timestamp: new Date(old).toISOString(),
      name: 'rollout-stale.jsonl',
      mtime: old,
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.deepEqual(client, { platform: null, threadId: null, source: 'none' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: fresh codex rollout with another cwd does not select codex', () => {
  const ctx = codexFixture('aok-codex-cwd-');
  try {
    const now = Date.now();
    const elsewhere = join(ctx.root, 'elsewhere');
    mkdirSync(elsewhere, { recursive: true });
    writeCodexRollout(join(ctx.codexHome, 'sessions'), {
      cwd: elsewhere,
      sessionId: 'sess-elsewhere',
      timestamp: new Date(now).toISOString(),
      name: 'rollout-elsewhere.jsonl',
    });
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
      ttyKey: 'tty:/dev/null',
      now,
    });
    assert.deepEqual(client, { platform: null, threadId: null, source: 'none' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('detectSessionClient: CODEX_HOME alone does not select codex', () => {
  const ctx = codexFixture('aok-codex-home-only-');
  try {
    const client = detectSessionClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
      ttyKey: 'tty:/dev/null',
      now: Date.now(),
    });
    assert.deepEqual(client, { platform: null, threadId: null, source: 'none' });
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('resolveRestoreClient: --platform codex returns source flag', () => {
  const ctx = codexFixture('aok-codex-flag-');
  try {
    const client = resolveRestoreClient({
      platform: 'codex',
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome },
    });
    assert.equal(client.platform, 'codex');
    assert.equal(client.source, 'flag');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('resolveRestoreClient: AOK_PLATFORM=codex returns source aok-platform', () => {
  const ctx = codexFixture('aok-codex-aok-');
  try {
    const client = resolveRestoreClient({
      parentComm: 'node',
      cwd: ctx.cwd,
      homedir: ctx.home,
      env: { HOME: ctx.home, CODEX_HOME: ctx.codexHome, AOK_PLATFORM: 'codex' },
    });
    assert.equal(client.platform, 'codex');
    assert.equal(client.source, 'aok-platform');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});
