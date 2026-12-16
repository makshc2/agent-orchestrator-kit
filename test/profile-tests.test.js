import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { aggregate, collect, operations } from '../scripts/profile-tests.js';

async function sample(offset) {
  const files = ['a', 'b'].map(name => resolve('test', name + '.test.js'));
  const events = [];
  for (const file of files) {
    const emit = (type, name, nesting, duration_ms) => events.push({
      type, data: { file, name, nesting, line: 7, column: 2, details: { duration_ms } },
    });
    for (const group of ['left', 'right']) {
      emit('test:start', group, 0);
      for (let i = 1; i <= 7; i++) {
        emit('test:start', 'repeat', 1);
        emit('test:pass', 'repeat', 1, i + offset);
      }
      emit('test:pass', group, 0, 500);
    }
    emit('test:complete', file, 0, 1000);
  }
  events.push({ type: 'test:summary', data: { success: true } });
  return { ...await collect(events, files), records: [], elapsedMs: 1234 };
}

test('three complete profiles rank leaves by median and stable origin', async () => {
  const profiles = await Promise.all([100, 0, 2].map(sample));
  const { top20, tests, groups, files } = aggregate(profiles);
  assert.equal(tests.length, 28);
  assert.equal(groups.length, 4);
  assert.equal(files.length, 2);
  assert.equal(top20.length, 20);
  assert.ok(top20.every(r => r.samples === 3));
  assert.deepEqual(top20.map(r => r.medianMs), Array.from({ length: 20 }, (_, i) => 9 - Math.floor(i / 4)));
  assert.deepEqual(top20.slice(0, 4).map(r => r.key), ['a', 'b'].flatMap(f =>
    ['left', 'right'].map(g => JSON.stringify([join('test', f + '.test.js'), 7, 2, g, 'repeat']) + '#7')));
  assert.throws(() => aggregate(profiles.slice(1)), /three/);
  profiles[0].rows.shift();
  assert.throws(() => aggregate(profiles), /Incomplete/);
  await assert.rejects(collect([], ['missing']), /Incomplete/);
});

test('overlapping process durations do not change elapsed suite time', async () => {
  const profile = await sample(0);
  profile.records = [900, 1200, 800, 1000].map(ms => ({ category: 'git:init', ms, failed: ms === 800 }));
  const report = aggregate([profile, profile, profile]);
  assert.equal(report.runs[0].elapsedMs, 1234);
  assert.deepEqual(report.operations, [{ category: 'git:init', count: 12, failures: 3, totalMs: 11700, medianMs: 950 }]);
});

test('worker preload records direct, shell and async helpers once, without arguments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-control-'));
  try {
    const preload = new URL('../scripts/profile-processes.js', import.meta.url);
    preload.searchParams.set('output', dir);
    mkdirSync(join(dir, 'other'));
    writeFileSync(join(dir, 'agent-orchestrator.js'), 'process.exitCode = 0;');
    writeFileSync(join(dir, 'worker.mjs'), `
      import { execFile, execFileSync, execSync, spawn, spawnSync } from 'node:child_process';
      import { promisify } from 'node:util';
      import { once } from 'node:events';
      const options = { stdio: 'ignore' };
      execFileSync('git', ['init', '-q'], options);
      execSync('git add -A && git commit -q -m "initial"', options);
      execSync('git init -q . && git add -A && git -c user.email=t@t -c user.name=t commit -qm base --allow-empty',
        { ...options, cwd: 'other' });
      await promisify(execFile)('git', ['-C', 'other', 'commit', '--allow-empty', '-qm', 'second']);
      spawnSync('git', ['commit', '-qm', 'private-value'], options);
      const helper = () => spawn(process.execPath, ['agent-orchestrator.js', 'status', 'private-value'], options);
      await once(helper(), 'close');
      execSync('node "agent-orchestrator.js" status', options);
      execFileSync(process.execPath, ['--import', 'node:fs', '--require=path', 'agent-orchestrator.js', 'hooks', 'verify'], options);
      spawnSync('sh', ['-c', 'node agent-orchestrator.js rules check --project "private-value"'], options);
      await once(spawn('sh', ['-c', 'node agent-orchestrator.js rules check'], options), 'close');
      try { execFileSync('git', ['invalid-command'], options); } catch {}
    `);
    const result = spawnSync(process.execPath, ['--import', preload.href, 'worker.mjs'], {
      cwd: dir, stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        ...process.env, NODE_TEST_CONTEXT: 'child-v8', HOME: dir, GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@t',
      },
    });
    assert.equal(result.status, 0);
    const records = JSON.parse(readFileSync(join(dir, result.pid + '.json'), 'utf8'));
    assert.ok(records.every(r => r.ms > 0 && Object.keys(r).sort().join() === 'category,failed,ms'));
    assert.deepEqual(Object.fromEntries(operations(records).map(r => [r.category, [r.count, r.failures]])), {
      'git:init': [1, 0], 'compound:git:add+git:first-commit': [1, 0],
      'compound:git:init+git:add+git:first-commit': [1, 0],
      'git:commit': [2, 1], 'cli:status': [2, 0], 'git:other': [1, 1],
      'cli:hooks verify': [1, 0], 'cli:rules check': [2, 0],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
