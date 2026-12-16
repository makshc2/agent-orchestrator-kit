import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, utimesSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { collectSpend, attachCursorEstimates, enrichMetricsCursorEstimates } from '../bin/spend-collect.js';
import { attachLeftoverSources, recomputeMetricsAggregates } from '../bin/agent-orchestrator.js';
import { ratesForModel } from '../bin/openai-cost-estimate.js';

function encodeClaudeProject(cwd) {
  return String(cwd).replace(/[/.]/g, '-');
}

function writeClaudeJsonl(home, cwd, rows) {
  const projectDir = join(home, '.claude', 'projects', encodeClaudeProject(cwd));
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, 'session.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
}

function writeAmpThread(ampDir, thread) {
  mkdirSync(join(ampDir, 'threads'), { recursive: true });
  writeFileSync(join(ampDir, 'threads', 't1.json'), JSON.stringify(thread));
}

test('claude jsonl: window, cwd, encode, cache_*, null cost, dedup', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-claude-'));
  const cwd = join(root, 'proj.dir');
  const home = join(root, 'home');
  mkdirSync(cwd, { recursive: true });
  const inWindow = '2026-08-29T12:00:00.000Z';
  writeClaudeJsonl(home, cwd, [
    {
      type: 'assistant',
      cwd,
      timestamp: inWindow,
      message: {
        id: 'msg-1',
        role: 'assistant',
        model: 'claude-opus-4-7',
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 3,
          cache_creation_input_tokens: 2,
        },
      },
    },
    {
      type: 'assistant',
      cwd,
      timestamp: '2026-08-29T08:00:00.000Z',
      message: {
        id: 'msg-old',
        role: 'assistant',
        model: 'claude-opus-4-7',
        usage: { input_tokens: 99, output_tokens: 1 },
      },
    },
    {
      type: 'assistant',
      cwd: join(root, 'other'),
      timestamp: inWindow,
      message: {
        id: 'msg-other',
        role: 'assistant',
        model: 'claude-opus-4-7',
        usage: { input_tokens: 7, output_tokens: 1 },
      },
    },
  ]);
  const env = { HOME: home, AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') };
  const result = collectSpend({
    cwd,
    homedir: home,
    env,
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
    existingSourceIds: [],
  });
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].id, 'msg-1');
  assert.equal(result.sources[0].platform, 'claude');
  assert.equal(result.sources[0].model, 'claude-opus-4-7');
  assert.equal(result.sources[0].inputTokens, 15);
  assert.equal(result.sources[0].outputTokens, 5);
  assert.equal(result.sources[0].totalTokens, 20);
  assert.equal(result.sources[0].costUsd, null);
  assert.equal(result.byPlatform.claude.source, 'claude-jsonl');

  const dedup = collectSpend({
    cwd,
    homedir: home,
    env,
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
    existingSourceIds: ['msg-1'],
  });
  assert.equal(dedup.sources.length, 0);
  rmSync(root, { recursive: true, force: true });
});

test('Claude streamed rows deduplicate six message ids to live token total', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-claude-live-dedup-'));
  try {
    const cwd = join(root, 'project');
    const home = join(root, 'home');
    mkdirSync(cwd, { recursive: true });
    const inputs = [50000, 60000, 70000, 80000, 90000, 9148];
    const rows = [];
    inputs.forEach((input, index) => {
      const row = {
        type: 'assistant',
        cwd: join(cwd, 'openspec/changes/x'),
        timestamp: '2026-09-07T12:00:00.000Z',
        message: {
          id: `msg-${index + 1}`,
          role: 'assistant',
          model: 'claude-opus-5',
          usage: { input_tokens: input, output_tokens: 0 },
        },
      };
      rows.push(row, row);
      if (index < 3) rows.push(row);
    });
    writeClaudeJsonl(home, cwd, rows);
    const result = collectSpend({
      cwd,
      homedir: home,
      env: { HOME: home, AMP_DATA_DIR: join(root, 'amp') },
      platforms: ['claude'],
      windowStart: '2026-09-07T11:00:00.000Z',
      windowEnd: '2026-09-07T13:00:00.000Z',
    });
    assert.equal(result.ids.length, 6);
    assert.equal(result.byPlatform.claude.inputTokens, 359148);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Claude collector includes session subagents and excludes other cwd', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-claude-subagents-'));
  try {
    const cwd = join(root, 'project');
    const home = join(root, 'home');
    const projectDir = join(home, '.claude', 'projects', encodeClaudeProject(cwd));
    const subagents = join(projectDir, 'session-id', 'subagents');
    mkdirSync(subagents, { recursive: true });
    const make = (id, rowCwd) => ({
      type: 'assistant',
      cwd: rowCwd,
      timestamp: '2026-09-07T12:00:00.000Z',
      message: { id, role: 'assistant', model: 'claude-opus-5', usage: { input_tokens: 10, output_tokens: 1 } },
    });
    writeFileSync(join(subagents, 'agent-a.jsonl'), `${JSON.stringify(make('subagent-a', cwd))}\n${JSON.stringify(make('foreign', '/other/project'))}\n`);
    const result = collectSpend({
      cwd,
      homedir: home,
      env: { HOME: home, AMP_DATA_DIR: join(root, 'amp') },
      platforms: ['claude'],
      windowStart: '2026-09-07T11:00:00.000Z',
      windowEnd: '2026-09-07T13:00:00.000Z',
    });
    assert.deepEqual(result.ids, ['subagent-a']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('amp thread: trees uri match, fallback cwd signals, skip other project, no ledger → null credits', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-amp-'));
  const cwd = join(root, 'work');
  mkdirSync(cwd, { recursive: true });
  const amp = join(root, 'amp');
  const env = { HOME: join(root, 'home'), AMP_DATA_DIR: amp, XDG_CONFIG_HOME: join(root, 'xdg') };
  writeAmpThread(amp, {
    env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
    messages: [
      {
        messageId: 'amp-1',
        usage: {
          inputTokens: 8,
          outputTokens: 2,
          model: 'amp-model',
          timestamp: '2026-08-29T12:00:00.000Z',
        },
      },
    ],
  });
  const threadText = readFileSync(join(amp, 'threads', 't1.json'), 'utf-8');
  assert.doesNotMatch(threadText, /meta\.cwd/);
  const matched = collectSpend({
    cwd,
    env,
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  assert.equal(matched.sources.length, 1);
  assert.equal(matched.sources[0].platform, 'amp');
  assert.equal(matched.sources[0].id, 't1:amp-1');
  assert.equal(matched.sources[0].inputTokens, 8);
  assert.equal(matched.sources[0].outputTokens, 2);
  assert.equal(matched.sources[0].model, 'amp-model');
  assert.equal(matched.sources[0].costUsd, null);
  assert.equal(matched.sources[0].ampCredits, null);
  assert.equal(matched.byPlatform.amp.source, 'amp-thread');

  const dedup = collectSpend({
    cwd,
    env,
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
    existingSourceIds: ['t1:amp-1'],
  });
  assert.equal(dedup.sources.length, 0);

  writeAmpThread(amp, {
    messages: [
      {
        messageId: 'amp-notrees',
        usage: {
          inputTokens: 8,
          outputTokens: 2,
          model: 'amp-model',
          timestamp: '2026-08-29T12:00:00.000Z',
        },
      },
    ],
  });
  const skipped = collectSpend({
    cwd,
    env,
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  assert.ok(!skipped.sources.some((src) => String(src.id).includes('amp-notrees')));

  writeAmpThread(amp, {
    env: { initial: { cwd } },
    messages: [
      {
        messageId: 'amp-cwd',
        usage: {
          inputTokens: 9,
          outputTokens: 1,
          model: 'amp-model',
          timestamp: '2026-08-29T12:00:00.000Z',
        },
      },
    ],
  });
  const byCwd = collectSpend({
    cwd,
    env,
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  assert.ok(byCwd.sources.some((src) => src.id === 't1:amp-cwd'));

  writeFileSync(join(amp, 'threads', 'T-current.json'), JSON.stringify({
    id: 'T-current',
    messages: [
      {
        messageId: 'amp-current',
        usage: {
          inputTokens: 4,
          outputTokens: 1,
          model: 'amp-model',
          timestamp: '2026-08-29T12:00:00.000Z',
        },
      },
    ],
  }));
  const byThread = collectSpend({
    cwd,
    env: { ...env, AMP_CURRENT_THREAD: 'T-current' },
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  assert.ok(byThread.sources.some((src) => src.id === 'T-current:amp-current'));

  writeAmpThread(amp, {
    messages: [
      {
        messageId: 'amp-mention',
        content: `working in ${cwd}`,
        usage: {
          inputTokens: 3,
          outputTokens: 1,
          model: 'amp-model',
          timestamp: '2026-08-29T12:00:00.000Z',
        },
      },
    ],
  });
  const byMention = collectSpend({
    cwd,
    env,
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  assert.ok(byMention.sources.some((src) => src.id === 't1:amp-mention'));

  writeAmpThread(amp, {
    env: { initial: { trees: [{ uri: 'file:///tmp/other-project' }] } },
    messages: [
      {
        messageId: 'amp-other',
        usage: {
          totalInputTokens: 40,
          outputTokens: 2,
          model: 'amp-model',
          timestamp: '2026-08-29T12:00:00.000Z',
        },
      },
    ],
  });
  const other = collectSpend({
    cwd,
    env,
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  assert.ok(!other.sources.some((src) => String(src.id).includes('amp-other')));
  rmSync(root, { recursive: true, force: true });
});

test('amp thread-local messageIds do not collide across threads', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-amp-collide-'));
  const cwd = join(root, 'work');
  mkdirSync(cwd, { recursive: true });
  const amp = join(root, 'amp');
  mkdirSync(join(amp, 'threads'), { recursive: true });
  const usage = (tokens) => ({
    inputTokens: tokens,
    outputTokens: 1,
    model: 'amp-model',
    timestamp: '2026-08-29T12:00:00.000Z',
  });
  writeFileSync(join(amp, 'threads', 'T-aaa.json'), JSON.stringify({
    id: 'T-aaa',
    env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
    messages: [{ messageId: 1, usage: usage(10) }],
  }));
  writeFileSync(join(amp, 'threads', 'T-bbb.json'), JSON.stringify({
    id: 'T-bbb',
    env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
    messages: [{ messageId: 1, usage: usage(20) }],
  }));
  const result = collectSpend({
    cwd,
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: amp, XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  const ids = result.sources.map((src) => src.id).sort();
  assert.deepEqual(ids, ['T-aaa:1', 'T-bbb:1']);
  assert.equal(result.byPlatform.amp.inputTokens, 30);
  rmSync(root, { recursive: true, force: true });
});

test('amp inputTokens prefers totalInputTokens', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-amp-total-'));
  const cwd = join(root, 'work');
  mkdirSync(cwd, { recursive: true });
  const amp = join(root, 'amp');
  writeAmpThread(amp, {
    env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
    messages: [
      {
        toMessageId: 'amp-total',
        usage: {
          totalInputTokens: 50,
          inputTokens: 8,
          cacheCreationInputTokens: 1,
          cacheReadInputTokens: 1,
          outputTokens: 4,
          model: 'amp-model',
          timestamp: '2026-08-29T12:00:00.000Z',
        },
      },
    ],
  });
  const result = collectSpend({
    cwd,
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: amp, XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  assert.equal(result.sources[0].inputTokens, 50);
  rmSync(root, { recursive: true, force: true });
});

test('cursor without a hook usage file returns empty sources and a note', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-cursor-'));
  const result = collectSpend({
    cwd: join(root, 'work'),
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
  });
  assert.deepEqual(result.sources, []);
  assert.ok(result.notes.some((note) => /cursor/i.test(note)));
  const src = readFileSync(new URL('../bin/spend-collect.js', import.meta.url), 'utf-8');
  assert.doesNotMatch(src, /better-sqlite3|sql\.js|ccusage/);
  rmSync(root, { recursive: true, force: true });
});

test('Claude project ids skip only Claude rows', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-claude-project-ids-'));
  try {
    const cwd = join(root, 'work');
    const home = join(root, 'home');
    const at = '2026-08-29T12:00:00.000Z';
    mkdirSync(join(cwd, '.agents', 'spend'), { recursive: true });
    writeClaudeJsonl(home, cwd, [{
      type: 'assistant', cwd, timestamp: at,
      message: { id: 'msg-1', role: 'assistant', model: 'claude-opus-4-7', usage: { input_tokens: 10, output_tokens: 5 } },
    }]);
    writeFileSync(join(cwd, '.agents', 'spend', 'cursor-usage.jsonl'), JSON.stringify({
      id: 'msg-1', event: 'stop', model: 'cursor-grok-4.6-high-fast', inputTokens: 5, outputTokens: 5, at,
    }) + '\n');
    const collect = extra => collectSpend({
      cwd,
      env: { HOME: home, AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
      homedir: home,
      windowStart: '2026-08-29T11:00:00.000Z',
      windowEnd: '2026-08-29T13:00:00.000Z',
      existingSourceIds: [],
      ...extra,
    });

    const skipped = collect({ existingClaudeSourceIds: ['msg-1'] });
    assert.equal(skipped.sources.filter((src) => src.platform === 'claude').length, 0);
    const cursor = skipped.sources.filter((src) => src.platform === 'cursor');
    assert.equal(cursor.length, 1);
    assert.equal(cursor[0].id, 'msg-1');

    const blocked = collect({ claudeBlockedBy: ['broken'] });
    assert.equal(blocked.sources.filter((src) => src.platform === 'claude').length, 0);
    assert.ok(blocked.notes.some((note) => note.includes('claude: skipped') && note.includes('broken')));
    assert.equal(blocked.sources.filter((src) => src.platform === 'cursor').length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('cursor hook jsonl: window, dedup, max record per repeated id, no-token rows skipped', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-cursor-hook-'));
  const cwd = join(root, 'work');
  const spendDir = join(cwd, '.agents', 'spend');
  mkdirSync(spendDir, { recursive: true });
  const rows = [
    { id: 'g-1', event: 'stop', model: 'cursor-grok-4.6-high-fast', inputTokens: 100, outputTokens: 10, at: '2026-08-29T12:00:00.000Z' },
    { id: 'g-1', event: 'stop', model: 'cursor-grok-4.6-high-fast', inputTokens: 400, outputTokens: 40, at: '2026-08-29T12:05:00.000Z' },
    { id: 'g-old', event: 'stop', model: 'cursor-grok-4.6-high-fast', inputTokens: 9, outputTokens: 9, at: '2026-08-29T08:00:00.000Z' },
    { id: 'g-dedup', event: 'stop', model: 'cursor-grok-4.6-high-fast', inputTokens: 5, outputTokens: 5, at: '2026-08-29T12:00:00.000Z' },
    { id: 'g-empty', event: 'stop', model: 'cursor-grok-4.6-high-fast', inputTokens: null, outputTokens: null, at: '2026-08-29T12:00:00.000Z' },
  ];
  writeFileSync(join(spendDir, 'cursor-usage.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const result = collectSpend({
    cwd,
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
    existingSourceIds: ['g-dedup'],
  });
  const cursorSources = result.sources.filter((src) => src.platform === 'cursor');
  assert.equal(cursorSources.length, 1);
  assert.equal(cursorSources[0].id, 'g-1');
  assert.equal(cursorSources[0].inputTokens, 400);
  assert.equal(cursorSources[0].outputTokens, 40);
  assert.equal(cursorSources[0].totalTokens, 440);
  assert.equal(cursorSources[0].model, 'cursor-grok-4.6-high-fast');
  assert.equal(cursorSources[0].costUsd, null);
  assert.equal(cursorSources[0].costUsdEstimated, 0.0021);
  assert.equal(cursorSources[0].costSource, 'api-estimate');
  assert.equal(result.byPlatform.cursor.source, 'cursor-hook');
  rmSync(root, { recursive: true, force: true });
});

test('cursor hook jsonl: CURSOR_CONVERSATION_ID filters rows; without env both in-window rows stay', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-cursor-convid-'));
  const cwd = join(root, 'work');
  const spendDir = join(cwd, '.agents', 'spend');
  mkdirSync(spendDir, { recursive: true });
  const rows = [
    { id: 'conv-x', event: 'stop', conversationId: 'X', model: 'cursor-grok-4.6', inputTokens: 10, outputTokens: 1, at: '2026-08-29T12:00:00.000Z' },
    { id: 'conv-y', event: 'stop', conversationId: 'Y', model: 'cursor-grok-4.6', inputTokens: 20, outputTokens: 2, at: '2026-08-29T12:05:00.000Z' },
  ];
  writeFileSync(join(spendDir, 'cursor-usage.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const base = {
    cwd,
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  };
  const filtered = collectSpend({
    ...base,
    env: { ...base.env, CURSOR_CONVERSATION_ID: 'Y' },
  });
  const filteredCursor = filtered.sources.filter((src) => src.platform === 'cursor');
  assert.equal(filteredCursor.length, 1);
  assert.equal(filteredCursor[0].id, 'conv-y');

  const unfiltered = collectSpend(base);
  const unfilteredIds = unfiltered.sources.filter((src) => src.platform === 'cursor').map((src) => src.id).sort();
  assert.deepEqual(unfilteredIds, ['conv-x', 'conv-y']);
  rmSync(root, { recursive: true, force: true });
});

test('cursor hook jsonl: stop and afterAgentResponse with different ids collapse to one turn', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-cursor-pair-'));
  const cwd = join(root, 'work');
  const spendDir = join(cwd, '.agents', 'spend');
  mkdirSync(spendDir, { recursive: true });
  writeFileSync(join(spendDir, 'cursor-usage.jsonl'), `${[
    {
      id: '198c3bea-d10b-483c-81d4-26c7e761a38e',
      event: 'afterAgentResponse',
      conversationId: 'e5938d8e-dfd8-41ca-a9b3-e3642988d99a',
      model: 'cursor-grok-4.6-xhigh-fast',
      inputTokens: 3388022,
      outputTokens: 14932,
      cacheReadTokens: 3113472,
      at: '2026-08-31T14:02:30.217Z',
    },
    {
      id: '2e0e5c14-c1f7-4f6d-8fba-dc433e2f6070',
      event: 'stop',
      conversationId: 'e5938d8e-dfd8-41ca-a9b3-e3642988d99a',
      model: 'cursor-grok-4.6-xhigh-fast',
      inputTokens: 3388022,
      outputTokens: 14932,
      cacheReadTokens: 3113472,
      at: '2026-08-31T14:02:30.304Z',
    },
  ].map((row) => JSON.stringify(row)).join('\n')}\n`);
  const result = collectSpend({
    cwd,
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-31T13:59:47.000Z',
    windowEnd: '2026-08-31T14:03:08.400Z',
  });
  const cursorSources = result.sources.filter((src) => src.platform === 'cursor');
  assert.equal(cursorSources.length, 1);
  assert.equal(cursorSources[0].id, '2e0e5c14-c1f7-4f6d-8fba-dc433e2f6070');
  assert.equal(cursorSources[0].inputTokens, 3388022);
  assert.equal(cursorSources[0].costUsdEstimated, 8.7817);
  assert.equal(cursorSources[0].event, undefined);
  rmSync(root, { recursive: true, force: true });
});

test('cursor hook jsonl: existing source fingerprint skips the paired stop row', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-cursor-fp-skip-'));
  const cwd = join(root, 'work');
  const spendDir = join(cwd, '.agents', 'spend');
  mkdirSync(spendDir, { recursive: true });
  writeFileSync(join(spendDir, 'cursor-usage.jsonl'), `${JSON.stringify({
    id: 'stop-pair',
    event: 'stop',
    model: 'cursor-grok-4.6-xhigh-fast',
    inputTokens: 3388022,
    outputTokens: 14932,
    cacheReadTokens: 3113472,
    at: '2026-08-31T14:02:30.304Z',
  })}\n`);
  const result = collectSpend({
    cwd,
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-31T13:59:47.000Z',
    windowEnd: '2026-08-31T14:03:08.400Z',
    existingSourceIds: ['after-pair'],
    existingSources: [{
      id: 'after-pair',
      platform: 'cursor',
      model: 'cursor-grok-4.6-xhigh-fast',
      inputTokens: 3388022,
      outputTokens: 14932,
      cacheReadTokens: 3113472,
    }],
  });
  assert.equal(result.sources.filter((src) => src.platform === 'cursor').length, 0);
  rmSync(root, { recursive: true, force: true });
});

test('cursor hook jsonl: non-grok model writes fallback estimate', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-cursor-fallback-'));
  const cwd = join(root, 'work');
  const spendDir = join(cwd, '.agents', 'spend');
  mkdirSync(spendDir, { recursive: true });
  writeFileSync(join(spendDir, 'cursor-usage.jsonl'), `${JSON.stringify({
    id: 'g-gpt',
    event: 'stop',
    model: 'gpt-5.6',
    inputTokens: 1000000,
    outputTokens: 1000000,
    at: '2026-08-29T12:00:00.000Z',
  })}\n`);
  const result = collectSpend({
    cwd,
    env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
  });
  const cursorSources = result.sources.filter((src) => src.platform === 'cursor');
  assert.equal(cursorSources.length, 1);
  assert.equal(cursorSources[0].costUsd, null);
  assert.equal(cursorSources[0].costUsdEstimated, 18);
  assert.equal(cursorSources[0].costSource, 'api-estimate-fallback');
  assert.equal(cursorSources[0].platform, 'cursor');
  rmSync(root, { recursive: true, force: true });
});

test('attachCursorEstimates backfills cache and grok long-fast estimate onto legacy sources', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-enrich-cursor-'));
  const cwd = join(root, 'work');
  mkdirSync(join(cwd, '.agents', 'spend'), { recursive: true });
  writeFileSync(join(cwd, '.agents', 'spend', 'cursor-usage.jsonl'), `${JSON.stringify({
    id: '5642f1f3-db39-4b87-9749-f41bd0871d53',
    event: 'stop',
    model: 'cursor-grok-4.6-xhigh-fast',
    inputTokens: 648131,
    outputTokens: 7891,
    cacheReadTokens: 631424,
    at: '2026-08-31T13:41:18.378Z',
  })}\n`);
  const sources = [{
    id: '5642f1f3-db39-4b87-9749-f41bd0871d53',
    platform: 'cursor',
    model: 'cursor-grok-4.6-xhigh-fast',
    inputTokens: 648131,
    outputTokens: 7891,
    totalTokens: 656022,
    costUsd: null,
    ampCredits: null,
    at: '2026-08-31T13:41:18.378Z',
  }];
  assert.equal(attachCursorEstimates(sources, cwd), true);
  assert.equal(sources[0].cacheReadTokens, 631424);
  assert.equal(sources[0].costUsdEstimated, 1.5859);
  assert.equal(sources[0].costSource, 'api-estimate');
  const metrics = {
    sessions: [{
      sources,
      inputTokens: 648131,
      outputTokens: 7891,
      totalTokens: 656022,
      costUsdEstimated: null,
      spendSource: 'unreported',
    }],
  };
  assert.equal(enrichMetricsCursorEstimates(metrics, cwd), true);
  assert.equal(metrics.sessions[0].costUsdEstimated, 1.5859);
  assert.equal(metrics.sessions[0].spendSource, 'adapter');
  rmSync(root, { recursive: true, force: true });
});

test('cursor spend hook script records usage and stays silent without token fields', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-hook-script-'));
  mkdirSync(join(root, '.agents'), { recursive: true });
  const hookPath = new URL('../templates/scripts/cursor-spend-hook.cjs', import.meta.url).pathname;
  const run = (payload) => execFileSync('node', [hookPath], {
    cwd: root,
    input: payload,
    encoding: 'utf-8',
  });
  run(JSON.stringify({
    hook_event_name: 'stop',
    conversation_id: 'c-1',
    generation_id: 'g-1',
    model: 'cursor-grok-4.6-high-fast',
    input_tokens: 1000,
    output_tokens: 50,
    cache_read_tokens: 900,
    cache_write_tokens: 10,
  }));
  run(JSON.stringify({ hook_event_name: 'stop', generation_id: 'g-2' }));
  run('not json at all');
  const usageFile = join(root, '.agents', 'spend', 'cursor-usage.jsonl');
  const lines = readFileSync(usageFile, 'utf-8').split('\n').filter((line) => line.trim());
  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.id, 'g-1');
  assert.equal(record.inputTokens, 1000);
  assert.equal(record.outputTokens, 50);
  assert.equal(record.model, 'cursor-grok-4.6-high-fast');
  run(JSON.stringify({
    hook_event_name: 'afterAgentResponse',
    conversation_id: 'c-stable',
    model: 'cursor-grok-4.6-xhigh-fast',
    input_tokens: 10,
    output_tokens: 2,
    cache_read_tokens: 4,
  }));
  run(JSON.stringify({
    hook_event_name: 'stop',
    conversation_id: 'c-stable',
    model: 'cursor-grok-4.6-xhigh-fast',
    input_tokens: 10,
    output_tokens: 2,
    cache_read_tokens: 4,
  }));
  const all = readFileSync(usageFile, 'utf-8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  assert.equal(all[1].id, 'c-stable:10:2:4');
  assert.equal(all[2].id, all[1].id);
  rmSync(root, { recursive: true, force: true });
});

const fingerprint = key => createHash('sha256').update(key).digest('hex');

test('Claude binds a new message once from JSONL and ignores later increases even with a different key', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'aok-claude-keys-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const home = join(cwd, 'home');
  const row = (id, sessionId, input_tokens = 5) => ({
    type: 'assistant', timestamp: '2026-10-02T10:00:01Z', cwd, sessionId,
    message: { id, role: 'assistant', model: 'claude-haiku-4-5', usage: { input_tokens, output_tokens: 2 } },
  });
  writeClaudeJsonl(home, cwd, [
    row('a', ' private-α '), row('b', null), row('c', 'one'), row('c', 'two'), row('d', 123),
  ]);
  const session = { platform: 'claude', endedAt: '2026-10-02T10:00:00Z', totalTokens: 50, spendSource: 'flag' };
  const metrics = { version: 2, sessions: [session] };
  const collect = () => attachLeftoverSources(metrics, session, '2026-10-02T10:01:00Z', { cwd, homedir: home, env: {} });
  assert.equal(collect(), 4);
  assert.deepEqual(session.sourceBindings, { a: { platform: 'claude', fingerprint: fingerprint('private-α') } });
  assert.deepEqual(session.sourceTotals, { a: 7, b: 7, c: 7, d: 7 });
  assert.equal(session.sources, undefined);
  assert.equal(session.totalTokens, 50);
  assert.equal(session.spendSource, 'flag');
  const before = structuredClone(metrics);
  writeClaudeJsonl(home, cwd, [row('a', 'other', 70), row('b', 'late', 80)]);
  assert.equal(collect(), 0);
  assert.deepEqual(metrics, before);
});

for (const target of ['cli', 'hook', 'template']) {
  test('Cursor ' + target + ' separates equal conversations, credits growth once and rejects a disputed key', t => {
    const cwd = mkdtempSync(join(tmpdir(), 'aok-cursor-keys-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const dir = join(cwd, 'openspec/changes/demo');
    const file = join(dir, 'metrics.json');
    const spend = join(cwd, '.agents/spend');
    mkdirSync(dir, { recursive: true });
    mkdirSync(spend, { recursive: true });
    const endedAt = '2026-10-02T10:00:00Z';
    const first = { endedAt, platform: 'cursor', sourceIds: ['earlier'], sourceTotals: { earlier: 2 },
      totalTokens: 2, spendSource: 'flag' };
    const session = { endedAt, platform: 'cursor', totalTokens: 99, spendSource: 'flag' };
    const metrics = { version: 2, change: 'demo', sessions: [first, session] };
    writeFileSync(file, JSON.stringify(metrics));
    const row = (id, conversationId, inputTokens = 5) => ({
      id, conversationId, model: 'grok-4.6', at: '2026-10-02T10:00:10Z', inputTokens, outputTokens: 2,
    });
    const rows = [{ ...row('a', ' α '), event: 'afterAgentResponse' }, row('b', 'β'), row('earlier', 'old', 15),
      row('c', null, 2), row('d', 'one', 3), row('d', 'two', 4)];
    const collect = () => {
      writeFileSync(join(spend, 'cursor-usage.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
      if (target === 'cli') {
        attachLeftoverSources(metrics, session, '2026-10-02T10:01:00Z', { cwd, env: {} });
        return structuredClone(session);
      }
      const script = new URL((target === 'hook' ? '../' : '../templates/') + 'scripts/cursor-spend-collect.cjs', import.meta.url);
      execFileSync(process.execPath, [script.pathname], { cwd, input: '{}\n' });
      return JSON.parse(readFileSync(file)).sessions.at(-1);
    };
    const before = collect();
    assert.deepEqual(before.sourceBindings, {
      a: { platform: 'cursor', fingerprint: fingerprint('α') },
      b: { platform: 'cursor', fingerprint: fingerprint('β') },
    });
    assert.deepEqual(before.sourceTotals, { a: 7, b: 7, c: 4, d: 6 });
    rows.push({ ...row('another-id', 'α'), event: 'stop' });
    assert.deepEqual(collect(), before);
    rows.push(row('a', 'α', 9));
    rows.push({ ...row('paired-growth', 'α', 9), event: 'stop' });
    const grown = collect();
    assert.deepEqual(grown.sourceBindings, before.sourceBindings);
    assert.deepEqual(grown.sourceTotals, { a: 11, b: 7, c: 4, d: 6 });
    assert.equal(grown.byModel[0].totalTokens, 28);
    assert.equal(grown.sourceIds.length, 4);
    assert.equal(grown.totalTokens, 99);
    assert.equal(grown.spendSource, 'flag');
    assert.equal(grown.sources, undefined);
    assert.deepEqual(collect(), grown);
    rows.push(row('a', 'different', 9));
    const disputed = collect();
    assert.deepEqual(disputed.sourceBindings, { b: before.sourceBindings.b });
    assert.deepEqual(disputed.sourceTotals, grown.sourceTotals);
    assert.doesNotMatch(JSON.stringify(disputed), /α|β|different/);
  });
}

test('cursor spend hook leftover attaches after stop without a separate collect', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-hook-leftover-'));
  try {
    const endedAt = new Date(Date.now() - 5000).toISOString();
    const threadId = 'thread-hook-leftover';
    mkdirSync(join(root, 'openspec/changes/add-thing'), { recursive: true });
    writeFileSync(join(root, 'openspec/changes/add-thing/metrics.json'), `${JSON.stringify({
      sessions: [{
        startedAt: new Date(Date.parse(endedAt) - 60000).toISOString(),
        endedAt,
        durationMs: 60000,
        role: 'Implementer',
        phase: 'apply',
        platform: 'cursor',
        threadId,
        sources: [],
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        costUsd: null,
        costUsdEstimated: null,
        spendSource: 'unreported',
      }],
      pending: null,
    }, null, 2)}\n`);
    mkdirSync(join(root, '.agents'), { recursive: true });
    const hookPath = new URL('../scripts/cursor-spend-hook.cjs', import.meta.url).pathname;
    const stdout = execFileSync('node', [hookPath], {
      cwd: root,
      input: JSON.stringify({
        hook_event_name: 'stop',
        conversation_id: threadId,
        generation_id: 'hook-leftover-stop',
        model: 'cursor-grok-4.6',
        input_tokens: 40,
        output_tokens: 2,
      }),
      encoding: 'utf-8',
    });
    assert.equal(stdout, '');
    const jsonl = readFileSync(join(root, '.agents/spend/cursor-usage.jsonl'), 'utf-8');
    assert.match(jsonl, /hook-leftover-stop/);
    const metrics = JSON.parse(readFileSync(join(root, 'openspec/changes/add-thing/metrics.json'), 'utf-8'));
    const last = metrics.sessions[metrics.sessions.length - 1];
    assert.equal(last.sourceIds.filter((id) => id === 'hook-leftover-stop').length, 1);
    const collectPath = new URL('../scripts/cursor-spend-collect.cjs', import.meta.url).pathname;
    execFileSync('node', [collectPath], {
      cwd: root,
      input: '{}\n',
      encoding: 'utf-8',
    });
    const again = JSON.parse(readFileSync(join(root, 'openspec/changes/add-thing/metrics.json'), 'utf-8'));
    assert.equal(again.sessions.at(-1).sourceIds.filter((id) => id === 'hook-leftover-stop').length, 1);
    assert.notEqual(again.spend.costUsdTotal, undefined, 'sessionEnd leftover recompute writes costUsdTotal');
    assert.equal(again.spend.costUsdTotal, again.spend.costUsd ?? again.spend.costUsdEstimated);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('sessionEnd leftover attaches only last.threadId conversation rows', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-leftover-convid-'));
  try {
    const endedAt = '2026-09-02T16:20:21.000Z';
    const at = '2026-09-02T16:20:40.000Z';
    mkdirSync(join(root, 'openspec/changes/archive/2026-09-02-add-auth'), { recursive: true });
    writeFileSync(join(root, 'openspec/changes/archive/2026-09-02-add-auth/metrics.json'), `${JSON.stringify({
      sessions: [{
        startedAt: '2026-09-02T16:19:00.000Z',
        endedAt,
        durationMs: 81000,
        role: 'Archiver',
        phase: 'archive',
        platform: 'cursor',
        threadId: 'A',
        sources: [],
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        costUsd: null,
        costUsdEstimated: null,
        spendSource: 'unreported',
      }],
      pending: null,
    }, null, 2)}\n`);
    mkdirSync(join(root, '.agents/spend'), { recursive: true });
    writeFileSync(join(root, '.agents/spend/cursor-usage.jsonl'), `${[
      { id: 'archiver-a', event: 'stop', conversationId: 'A', model: 'cursor-grok-4.6', inputTokens: 11, outputTokens: 1, at },
      { id: 'hotfix-b', event: 'stop', conversationId: 'B', model: 'cursor-grok-4.6', inputTokens: 99, outputTokens: 9, at },
    ].map((row) => JSON.stringify(row)).join('\n')}\n`);
    const collectPath = new URL('../scripts/cursor-spend-collect.cjs', import.meta.url).pathname;
    execFileSync('node', [collectPath], {
      cwd: root,
      input: '{}\n',
      encoding: 'utf-8',
    });
    const metrics = JSON.parse(readFileSync(join(root, 'openspec/changes/archive/2026-09-02-add-auth/metrics.json'), 'utf-8'));
    const ids = metrics.sessions.at(-1).sourceIds || [];
    assert.ok(ids.includes('archiver-a'));
    assert.ok(!ids.includes('hotfix-b'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('hook writes consumer jsonl in multi-root; collect from kit updates consumer archive', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'aok-multiroot-'));
  const kit = join(tmp, 'kit');
  const consumer = join(tmp, 'consumer');
  try {
    const conversationId = 'consumer-thread';
    const endedAt = new Date(Date.now() - 8000).toISOString();
    mkdirSync(join(kit, '.agents'), { recursive: true });
    mkdirSync(join(kit, 'openspec/changes/kit-change'), { recursive: true });
    writeFileSync(join(kit, 'openspec/changes/kit-change/metrics.json'), `${JSON.stringify({
      sessions: [],
      pending: null,
    }, null, 2)}\n`);
    mkdirSync(join(consumer, 'openspec/changes/archive/2026-09-02-add-auth'), { recursive: true });
    writeFileSync(join(consumer, 'openspec/changes/archive/2026-09-02-add-auth/metrics.json'), `${JSON.stringify({
      sessions: [{
        startedAt: new Date(Date.parse(endedAt) - 30000).toISOString(),
        endedAt,
        durationMs: 30000,
        role: 'Archiver',
        phase: 'archive',
        platform: 'cursor',
        threadId: conversationId,
        sources: [],
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        costUsd: null,
        costUsdEstimated: null,
        spendSource: 'unreported',
      }],
      pending: null,
    }, null, 2)}\n`);
    mkdirSync(join(consumer, '.agents'), { recursive: true });
    const hookPath = new URL('../scripts/cursor-spend-hook.cjs', import.meta.url).pathname;
    execFileSync('node', [hookPath], {
      cwd: kit,
      input: JSON.stringify({
        hook_event_name: 'stop',
        conversation_id: conversationId,
        generation_id: 'multi-root-g1',
        model: 'cursor-grok-4.6',
        input_tokens: 15,
        output_tokens: 1,
        workspace_roots: [kit, consumer],
      }),
      encoding: 'utf-8',
    });
    const consumerJsonl = join(consumer, '.agents/spend/cursor-usage.jsonl');
    const kitJsonl = join(kit, '.agents/spend/cursor-usage.jsonl');
    assert.ok(existsSync(consumerJsonl));
    assert.match(readFileSync(consumerJsonl, 'utf-8'), /multi-root-g1/);
    if (existsSync(kitJsonl)) {
      assert.doesNotMatch(readFileSync(kitJsonl, 'utf-8'), /multi-root-g1/);
    }
    const collectPath = new URL('../scripts/cursor-spend-collect.cjs', import.meta.url).pathname;
    execFileSync('node', [collectPath], {
      cwd: kit,
      input: `${JSON.stringify({ workspace_roots: [kit, consumer], conversation_id: conversationId })}\n`,
      encoding: 'utf-8',
    });
    const archived = JSON.parse(readFileSync(join(consumer, 'openspec/changes/archive/2026-09-02-add-auth/metrics.json'), 'utf-8'));
    assert.ok((archived.sessions.at(-1).sourceIds || []).includes('multi-root-g1'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('collectSpend Amp CLI keeps Cost on ampThreads and does not copy it onto sources after recompute', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-amp-cost-once-'));
  const cwd = join(root, 'work');
  mkdirSync(cwd, { recursive: true });
  try {
    const result = collectSpend({
      cwd,
      env: { HOME: join(root, 'home'), AMP_DATA_DIR: join(root, 'amp'), XDG_CONFIG_HOME: join(root, 'xdg') },
      homedir: join(root, 'home'),
      windowStart: '2026-08-30T00:00:00.000Z',
      windowEnd: '2026-08-30T23:59:59.000Z',
      platforms: ['amp'],
      ampThreadId: 'T-apply',
      exportAmpThread: (id) => ({
        id,
        agentMode: 'low',
        env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
        messages: ['m1', 'm2', 'm3'].map((messageId) => ({
          messageId,
          usage: {
            model: 'accounts/fireworks/models/glm-5p2',
            totalInputTokens: 100,
            outputTokens: 9,
            timestamp: '2026-08-30T12:00:00.000Z',
          },
        })),
      }),
      usageAmpThread: () => ({
        costUsd: 12.69,
        models: [{ model: 'GLM-5.2', costUsd: 12.69, inputTokens: 300, outputTokens: 27 }],
      }),
    });
    assert.equal(result.ampThreads[0].costUsd, 12.69);
    assert.equal(result.sources.length, 3);
    for (const src of result.sources) {
      assert.notEqual(src.costUsd, 12.69);
    }

    const metrics = {
      sessions: [{
        phase: 'apply',
        platform: 'amp',
        costUsd: result.ampThreads[0].costUsd,
        sourceIds: result.ids,
        sourceTotals: result.totals,
        byModel: result.byModel,
      }],
    };
    recomputeMetricsAggregates(metrics);
    assert.equal(metrics.spend.costUsd, 12.69);
    assert.equal(metrics.spendByPlatform.amp.costUsd, 12.69);
    assert.notEqual(metrics.spend.costUsd, 38.07);
    assert.equal('sources' in metrics.sessions[0], false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('collectSpend bills an Amp thread Cost once but allows leftover rebill', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-amp-thread-dedup-'));
  const cwd = join(root, 'work');
  mkdirSync(cwd, { recursive: true });
  const options = {
    cwd,
    env: { HOME: join(root, 'home') },
    homedir: join(root, 'home'),
    windowStart: '2026-08-30T00:00:00.000Z',
    windowEnd: '2026-08-30T23:59:59.000Z',
    platforms: ['amp'],
    ampThreadId: 'T-apply',
    existingThreadIds: ['T-apply'],
    exportAmpThread: (id) => ({
      id,
      env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
      messages: [{ messageId: 'm1', usage: { model: 'amp-model', inputTokens: 4, outputTokens: 1, timestamp: '2026-08-30T12:00:00.000Z' } }],
    }),
    usageAmpThread: () => ({
      costUsd: 3.5,
      models: [{ model: 'amp-model', costUsd: 3.5, inputTokens: 4, outputTokens: 1 }],
    }),
  };
  try {
    const duplicate = collectSpend(options);
    assert.equal(duplicate.ampThreads[0].costUsd, null);
    assert.equal(duplicate.ampThreads[0].models[0].costUsd, null);

    const leftover = collectSpend({ ...options, rebillThreadId: 'T-apply' });
    assert.equal(leftover.ampThreads[0].costUsd, 3.5);
    assert.equal(leftover.ampThreads[0].models[0].costUsd, 3.5);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('collectSpend leftover ampThreadId T-apply does not export env T-archive', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-collect-leftover-tid-'));
  const cwd = join(root, 'work');
  mkdirSync(cwd, { recursive: true });
  const exported = [];
  try {
    const result = collectSpend({
      cwd,
      env: {
        HOME: join(root, 'home'),
        AMP_DATA_DIR: join(root, 'amp'),
        XDG_CONFIG_HOME: join(root, 'xdg'),
        AMP_CURRENT_THREAD: 'T-archive',
      },
      homedir: join(root, 'home'),
      windowStart: '2026-08-30T00:00:00.000Z',
      windowEnd: '2026-08-30T23:59:59.000Z',
      platforms: ['amp'],
      ampThreadId: 'T-apply',
      listRecentAmpThreads: false,
      exportAmpThread: (id) => {
        exported.push(id);
        return {
          id,
          env: { initial: { trees: [{ uri: `file://${cwd}` }] } },
          messages: [{
            messageId: '1',
            usage: {
              model: 'accounts/fireworks/models/glm-5p2',
              totalInputTokens: 8,
              outputTokens: 1,
              timestamp: '2026-08-30T12:00:00.000Z',
            },
          }],
        };
      },
    });
    assert.equal(exported.includes('T-archive'), false);
    assert.ok(!result.sources.some((src) => String(src.id).startsWith('T-archive:')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('leftover recompute rounds costUsdEstimated sum to four decimals', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-round-usd4-'));
  try {
    mkdirSync(join(root, 'openspec/changes/add-thing'), { recursive: true });
    writeFileSync(join(root, 'openspec/changes/add-thing/metrics.json'), `${JSON.stringify({
      sessions: [{
        startedAt: '2026-09-02T16:00:00.000Z',
        endedAt: '2026-09-02T16:01:00.000Z',
        durationMs: 60000,
        role: 'Implementer',
        phase: 'apply',
        platform: 'cursor',
        threadId: null,
        sources: [
          { id: 'e1', platform: 'cursor', costUsdEstimated: 2.3911 },
          { id: 'e2', platform: 'cursor', costUsdEstimated: 2.8153 },
          { id: 'e3', platform: 'cursor', costUsdEstimated: 1.355 },
        ],
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        costUsd: null,
        costUsdEstimated: null,
        spendSource: 'unreported',
      }],
      pending: null,
    }, null, 2)}\n`);
    const collectPath = new URL('../scripts/cursor-spend-collect.cjs', import.meta.url).pathname;
    execFileSync('node', [collectPath], {
      cwd: root,
      input: '{}\n',
      encoding: 'utf-8',
    });
    const metrics = JSON.parse(readFileSync(join(root, 'openspec/changes/add-thing/metrics.json'), 'utf-8'));
    assert.equal(metrics.spend.costUsdEstimated, 6.5614);
    assert.notEqual(metrics.spend.costUsdEstimated, 6.561400000000001);
    assert.equal(metrics.spendByPlatform.cursor.costUsdEstimated, 6.5614);
    assert.equal(metrics.phases.apply.costUsdEstimated, 6.5614);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('session estimate keeps the adapter cache-split value instead of the coarse recompute', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-claude-cache-estimate-'));
  try {
    const cwd = join(root, 'project');
    const home = join(root, 'home');
    mkdirSync(cwd, { recursive: true });
    writeClaudeJsonl(home, cwd, [{
      type: 'assistant',
      cwd,
      timestamp: '2026-09-07T12:00:30.000Z',
      message: {
        id: 'msg-cache-split',
        role: 'assistant',
        model: 'claude-opus-5',
        usage: {
          input_tokens: 100000,
          cache_read_input_tokens: 900000,
          cache_creation_input_tokens: 0,
          output_tokens: 10000,
        },
      },
    }]);
    const session = {
      role: 'Implementer',
      phase: 'apply',
      platform: 'claude',
      threadId: null,
      startedAt: '2026-09-07T11:50:00.000Z',
      endedAt: '2026-09-07T12:00:00.000Z',
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      costUsd: null,
      costUsdEstimated: null,
      spendSource: 'unreported',
      sourceIds: [],
      sourceTotals: {},
      byModel: [],
    };
    const added = attachLeftoverSources({ sessions: [session] }, session, '2026-09-07T12:01:00.000Z', {
      cwd,
      homedir: home,
      env: { HOME: home, AMP_DATA_DIR: join(root, 'amp') },
    });
    assert.equal(added, 1);
    assert.equal(session.inputTokens, 1000000);
    assert.equal(session.costUsd, null);
    // 100k * $5 + 900k * $0.5 + 10k * $25 per MTok, not 1M * $5 + 10k * $25
    assert.equal(session.costUsdEstimated, 1.2);
    assert.equal(session.byModel[0].costUsdEstimated, 1.2);
    assert.equal(session.byModel[0].costSource, 'api-estimate');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeCodexRollout(codexHome, { cwd, sessionId, model = 'gpt-5.4', events, name = 'rollout-1.jsonl', mtime = null }) {
  const folder = join(codexHome, 'sessions', '2026', '12', '08');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, name);
  const lines = [
    {
      timestamp: '2026-08-29T11:30:00.000Z',
      type: 'session_meta',
      payload: { cwd, session_id: sessionId },
    },
    { type: 'turn_context', payload: { model } },
    ...events,
  ];
  writeFileSync(file, `${lines.map((row) => JSON.stringify(row)).join('\n')}\n`);
  if (mtime != null) utimesSync(file, new Date(mtime), new Date(mtime));
  return file;
}

function codexTokenCount(timestamp, usage, lastOutput = 13) {
  return {
    timestamp,
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        last_token_usage: { output_tokens: lastOutput },
        total_token_usage: usage,
      },
    },
  };
}

function collectCodexFixture(root, cwd, codexHome, options = {}) {
  const home = join(root, 'home');
  return collectSpend({
    cwd,
    homedir: home,
    env: {
      HOME: home,
      CODEX_HOME: codexHome,
      AMP_DATA_DIR: join(root, 'amp'),
      XDG_CONFIG_HOME: join(root, 'xdg'),
    },
    platforms: ['codex'],
    windowStart: '2026-08-29T11:00:00.000Z',
    windowEnd: '2026-08-29T13:00:00.000Z',
    ...options,
  });
}

test('codex rollout cumulative total uses the last token_count', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-codex-total-'));
  try {
    const cwd = join(root, 'proj');
    const home = join(root, 'home');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(home, { recursive: true });
    const at = '2026-08-29T12:00:00.000Z';
    const mtime = '2026-08-29T12:30:00.000Z';
    writeCodexRollout(codexHome, {
      cwd,
      sessionId: 'sess-1',
      mtime,
      events: [
        codexTokenCount('2026-08-29T11:40:00.000Z', {
          input_tokens: 40,
          output_tokens: 13,
          total_tokens: 53,
        }),
        codexTokenCount(at, {
          input_tokens: 100,
          output_tokens: 10,
          reasoning_output_tokens: 3,
          cached_input_tokens: 0,
          total_tokens: 110,
        }),
      ],
    });
    const result = collectCodexFixture(root, cwd, codexHome);
    assert.equal(result.sources.length, 1);
    const source = result.sources[0];
    assert.equal(source.id, 'sess-1');
    const prior = { existingSourceIds: ['sess-1'], existingSourceTotals: { 'sess-1': 200 } };
    assert.deepEqual(collectCodexFixture(root, cwd, codexHome, prior).sources, []);
    assert.deepEqual(collectCodexFixture(root, cwd, codexHome, { ...prior, deferCodexProgress: true }).sources, [source]);
    assert.equal(source.platform, 'codex');
    assert.equal(source.model, 'gpt-5.4');
    assert.equal(source.inputTokens, 100);
    assert.equal(source.outputTokens, 10);
    assert.equal(source.totalTokens, 110);
    assert.equal(source.costUsd, null);
    assert.equal(source.costSource, 'api-estimate');
    assert.equal(source.at, at);
    assert.notEqual(source.at, mtime);
    assert.equal(result.byPlatform.codex.source, 'codex-rollout');
    assert.equal(result.byPlatform.codex.inputTokens, 100);
    assert.equal(result.byPlatform.codex.outputTokens, 10);
    assert.equal(result.byPlatform.codex.totalTokens, 110);
    assert.equal(result.byPlatform.codex.costUsd, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('codex rollout other cwd produces no source', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-codex-cwd-'));
  try {
    const cwd = join(root, 'proj');
    const elsewhere = join(root, 'elsewhere');
    const home = join(root, 'home');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(elsewhere, { recursive: true });
    mkdirSync(home, { recursive: true });
    writeCodexRollout(codexHome, {
      cwd: elsewhere,
      sessionId: 'sess-elsewhere',
      events: [
        codexTokenCount('2026-08-29T12:00:00.000Z', {
          input_tokens: 100,
          output_tokens: 10,
          total_tokens: 110,
        }),
      ],
    });
    const result = collectCodexFixture(root, cwd, codexHome);
    assert.equal(result.sources.length, 0);
    assert.equal(result.sources.some((source) => source.id === 'sess-elsewhere'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('codex rollout missing sessions directory yields no rows', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-codex-missing-'));
  try {
    const cwd = join(root, 'proj');
    const home = join(root, 'home');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(home, { recursive: true });
    mkdirSync(codexHome, { recursive: true });
    assert.equal(existsSync(join(codexHome, 'sessions')), false);
    const result = collectCodexFixture(root, cwd, codexHome);
    assert.equal(result.sources.length, 0);
    assert.deepEqual(result.ids, []);
    assert.ok(result.notes.includes('codex: sessions folder missing'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('codex rollout cached-only million tokens uses the cache rate', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-codex-cache-only-'));
  try {
    const cwd = join(root, 'proj');
    const home = join(root, 'home');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(home, { recursive: true });
    writeCodexRollout(codexHome, {
      cwd,
      sessionId: 'sess-cache-only',
      events: [
        codexTokenCount('2026-08-29T12:00:00.000Z', {
          input_tokens: 1000000,
          cached_input_tokens: 1000000,
          output_tokens: 0,
        }),
      ],
    });
    const result = collectCodexFixture(root, cwd, codexHome);
    const rates = ratesForModel('gpt-5.4');
    assert.equal(result.sources.length, 1);
    const source = result.sources[0];
    assert.equal(source.model, 'gpt-5.4');
    assert.equal(source.costUsd, null);
    assert.equal(source.costSource, 'api-estimate');
    assert.equal(source.costUsdEstimated, rates.cacheRead);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('codex rollout combined charge prices uncached input and cached input separately', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-codex-cache-mix-'));
  try {
    const cwd = join(root, 'proj');
    const home = join(root, 'home');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(home, { recursive: true });
    writeCodexRollout(codexHome, {
      cwd,
      sessionId: 'sess-cache-mix',
      events: [
        codexTokenCount('2026-08-29T12:00:00.000Z', {
          input_tokens: 1000000,
          cached_input_tokens: 400000,
          output_tokens: 0,
        }),
      ],
    });
    const result = collectCodexFixture(root, cwd, codexHome);
    const rates = ratesForModel('gpt-5.4');
    const expected = (600000 * rates.input + 400000 * rates.cacheRead) / 1e6;
    assert.equal(result.sources.length, 1);
    const source = result.sources[0];
    assert.equal(source.model, 'gpt-5.4');
    assert.equal(source.costUsd, null);
    assert.equal(source.costSource, 'api-estimate');
    assert.equal(source.costUsdEstimated, expected);
    assert.notEqual(source.costUsdEstimated, (1000000 * rates.input) / 1e6);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// One rollout per thread: the first session_meta row carries payload.id, a forked
// child repeats the id of its parent in a second row.
function writeCodexThread(codexHome, cwd, { name, sessionId = 'sess-shared', id, forkedFrom, totals }) {
  const folder = join(codexHome, 'sessions', '2026', '12', '08');
  mkdirSync(folder, { recursive: true });
  const meta = (threadId) => ({
    timestamp: '2026-08-29T11:30:00.000Z',
    type: 'session_meta',
    payload: { cwd, session_id: sessionId, ...(threadId == null ? {} : { id: threadId }) },
  });
  const lines = [
    meta(id),
    ...(forkedFrom ? [meta(forkedFrom)] : []),
    { type: 'turn_context', payload: { model: 'gpt-5.4' } },
    ...totals.map((total, index) => codexTokenCount(`2026-08-29T12:0${index}:00.000Z`, {
      input_tokens: total - 10,
      output_tokens: 10,
      total_tokens: total,
    })),
  ];
  writeFileSync(join(folder, name), `${lines.map((row) => JSON.stringify(row)).join('\n')}\n`);
}

function codexThreadFixture(prefix, threads) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  try {
    const cwd = join(root, 'proj');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(join(root, 'home'), { recursive: true });
    for (const thread of threads) writeCodexThread(codexHome, cwd, thread);
    const result = collectCodexFixture(root, cwd, codexHome);
    result.sources.sort((a, b) => a.id.localeCompare(b.id));
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('collectCodex keys a source by the first session_meta payload.id', () => {
  const { sources } = codexThreadFixture('aok-codex-thread-', [
    { name: 'rollout-1.jsonl', id: 'sess-shared', totals: [100] },
    { name: 'rollout-2.jsonl', id: 'child-a', totals: [40] },
    { name: 'rollout-3.jsonl', id: 'child-b', forkedFrom: 'sess-shared', totals: [70] },
  ]);
  assert.deepEqual(sources.map((source) => [source.id, source.sessionId, source.threadKnown, source.totalTokens]), [
    ['child-a', 'sess-shared', true, 40],
    ['child-b', 'sess-shared', true, 70],
    ['sess-shared', 'sess-shared', true, 100],
  ]);
  assert.equal(sources[0].startedAt, '2026-08-29T11:30:00.000Z');
});

test('collectCodex falls back to session_id without payload.id', () => {
  const { sources, notes } = codexThreadFixture('aok-codex-legacy-key-', [
    { name: 'rollout-1.jsonl', sessionId: 'sess-old', totals: [100] },
  ]);
  assert.deepEqual(sources.map((source) => [source.id, source.sessionId, source.threadKnown]), [
    ['sess-old', 'sess-old', false],
  ]);
  assert.deepEqual(notes, []);
});

test('collectCodex collapses duplicate thread ids', () => {
  const { sources, notes } = codexThreadFixture('aok-codex-duplicate-', [
    { name: 'rollout-1.jsonl', id: 'child-a', totals: [40] },
    { name: 'rollout-2.jsonl', id: 'child-a', totals: [70] },
  ]);
  assert.deepEqual(sources.map((source) => [source.id, source.totalTokens]), [['child-a', 70]]);
  assert.deepEqual(notes, ['codex: duplicate thread id child-a, kept the largest counter']);
});

test('collectCodex exposes the peak counter of a rollout', () => {
  const { sources } = codexThreadFixture('aok-codex-peak-', [
    { name: 'rollout-1.jsonl', id: 'sess-shared', totals: [100, 90] },
  ]);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].totalTokens, 90);
  assert.equal(sources[0].at, '2026-08-29T12:01:00.000Z');
  assert.deepEqual(sources[0].peak, { totalTokens: 100, inputTokens: 90, outputTokens: 10, cacheReadTokens: null });
});

test('codex rollout token_count timestamp before the window excludes the file even when mtime is inside', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-codex-window-'));
  try {
    const cwd = join(root, 'proj');
    const home = join(root, 'home');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(home, { recursive: true });
    const mtime = '2026-08-29T12:00:00.000Z';
    const file = writeCodexRollout(codexHome, {
      cwd,
      sessionId: 'sess-old',
      mtime,
      events: [
        codexTokenCount('2026-08-29T08:00:00.000Z', {
          input_tokens: 100,
          output_tokens: 10,
          total_tokens: 110,
        }),
      ],
    });
    const mtimeMs = statSync(file).mtimeMs;
    assert.ok(mtimeMs >= Date.parse('2026-08-29T11:00:00.000Z'));
    assert.ok(mtimeMs <= Date.parse('2026-08-29T13:00:00.000Z'));
    const result = collectCodexFixture(root, cwd, codexHome);
    assert.equal(result.sources.length, 0);
    assert.equal(result.sources.some((source) => source.id === 'sess-old'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('codex rollout leftover does not attach Cursor hook rows', () => {
  const root = mkdtempSync(join(tmpdir(), 'aok-codex-leftover-'));
  try {
    const cwd = join(root, 'proj');
    const home = join(root, 'home');
    const codexHome = join(root, 'codex-home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(home, { recursive: true });
    const at = '2026-09-07T12:00:30.000Z';
    writeCodexRollout(codexHome, {
      cwd,
      sessionId: 'sess-codex-leftover',
      events: [
        codexTokenCount(at, {
          input_tokens: 100,
          output_tokens: 10,
          total_tokens: 110,
        }),
      ],
    });
    mkdirSync(join(cwd, '.agents/spend'), { recursive: true });
    writeFileSync(join(cwd, '.agents/spend/cursor-usage.jsonl'), `${JSON.stringify({
      id: 'cursor-hook-omit',
      event: 'stop',
      model: 'cursor-grok-4.6',
      inputTokens: 50,
      outputTokens: 5,
      at,
    })}\n`);
    const session = {
      role: 'Implementer',
      phase: 'apply',
      platform: 'codex',
      threadId: null,
      startedAt: '2026-09-07T11:50:00.000Z',
      endedAt: '2026-09-07T12:00:00.000Z',
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      costUsd: null,
      costUsdEstimated: null,
      spendSource: 'unreported',
      sourceIds: [],
      sourceTotals: {},
      byModel: [],
    };
    const added = attachLeftoverSources({ sessions: [session] }, session, '2026-09-07T12:01:00.000Z', {
      cwd,
      homedir: home,
      env: {
        HOME: home,
        CODEX_HOME: codexHome,
        AMP_DATA_DIR: join(root, 'amp'),
      },
    });
    assert.equal(added, 1);
    assert.ok(session.sourceIds.includes('sess-codex-leftover'));
    assert.equal(session.sourceIds.includes('cursor-hook-omit'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
