import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { collectCheckFailures, collectReviewFindings, formatLearningDraft, recordCorrection, withLearning } from '../bin/factory-learning.js';
import { makeObservation, readLearningCache, updateLearningCache } from '../bin/learning-store.js';
import { learningScan } from '../bin/agent-orchestrator.js';
import { workflow } from '../scripts/factory-workflow.mjs';
import { statusReport } from '../scripts/factory-status.mjs';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const finding = {
  topic: 'report-purity', role: 'Implementer', path: 'bin/report',
  rule: 'Keep the report read-only.', example: 'Removed the extra write.',
  reason: 'Reports are inspected often.', benefit: 'Avoids incidental changes.',
};
const line = item => 'LEARNING_V1 ' + JSON.stringify(item);

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-learning-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  mkdirSync(join(cwd, 'openspec'));
  const put = (path, data) => writeFileSync(join(cwd, path), data);
  put('.gitignore', '.agents/factory/\n');
  const cachePath = '.agents/factory/learning/cache.json';
  const run = (...args) => workflow(args, { cwd });
  const intake = (name, extra = {}) => {
    put(name + '.json', JSON.stringify({
      description: 'PRIVATE prompt', files: 4, quick: false, local: false, highRisk: false, knownCheck: true, ...extra,
    }));
    return run('intake', name, name + '.json');
  };
  assert.equal(intake('change-a').tier, 'Standard');
  assert.equal(intake('change-b', { highRisk: true }).tier, 'Strict');
  const scan = async () => JSON.parse((await learningScan({ json: true }, { cwd })).stdout);
  const cache = () => readLearningCache(cwd);
  return { cwd, cachePath, run, put, scan, cache, intake };
}

test('one change contributes at most once across channels and the other change produces one local suggestion', async t => {
  const { cwd, run, cache, scan } = project(t);
  const before = statusReport(cwd, 'change-b');
  const summary = ['PRIVATE session', ' ' + line(finding), line({ ...finding, uid: 0 }), line(finding), line(finding)].join('\r\n');
  assert.equal(collectReviewFindings(cwd, 'change-a', summary), true);
  assert.equal(recordCorrection(cwd, 'change-a', { ...finding, example: 'Redundant.' }).duplicate, true);
  assert.equal(run('resume', 'change-a').learningSuggestion, undefined);
  const second = { ...finding, example: 'Removed a second write.' };
  const output = recordCorrection(cwd, 'change-b', second);
  const { learningSuggestion: suggestion } = output;
  assert.deepEqual([suggestion.mode, suggestion.decisionStatus], ['draft-only', 'unchecked']);
  assert.deepEqual(suggestion.draft.examples.map(x => x.example), [finding.example, second.example]);
  assert.deepEqual(suggestion.draft.references.map(x => x.kind), ['review', 'correction']);
  assert.deepEqual(cache().announced, [suggestion.draft.digest]);
  assert.deepEqual(statusReport(cwd, 'change-b'), before);
  assert.doesNotMatch(JSON.stringify(cache()), /PRIVATE|Redundant|uid|prompt|session/);
  assert.equal(run('resume', 'change-b').learningSuggestion, undefined);
  assert.deepEqual((await scan()).drafts.map(item => item.draft), [suggestion.draft]);
  assert.equal(existsSync(join(cwd, 'openspec/knowledge.json')), false);
  assert.equal(existsSync(join(cwd, 'openspec/learning.json')), false);
});

test('selection compares every hidden peer and the registry, then announces one unseen revision at a time', async t => {
  const { cwd, put, run, scan, cache, intake } = project(t);
  const other = { ...finding, rule: 'Persist the report.' };
  const consider = { id: 'existing', kind: 'lesson', source: 'old', status: 'confirmed', roles: ['Implementer'], paths: ['bin'], text: 'Check results.' };
  const entries = [consider, { ...consider, id: 'duplicate', text: other.rule }];
  const registry = JSON.stringify({ version: 1, entries });
  put('openspec/knowledge.json', registry);
  for (const name of ['change-b', 'change-a']) {
    assert.equal(collectReviewFindings(cwd, name, [other, finding].map(line).join('\n')), true);
    assert.equal(collectCheckFailures(cwd, name, [{ check: 'b'.repeat(64), path: 'test/basic.js', line: 4 }], 'f'.repeat(64)), true);
  }
  const { drafts } = await scan();
  assert.equal(drafts.length, 3);
  assert.deepEqual(cache().announced, []);
  assert.deepEqual(drafts.map(x => x.draft.key), drafts.map(x => x.draft.key).sort());
  for (const [index, item] of drafts.entries()) {
    const result = run('resume', 'change-a');
    assert.deepEqual(result.learningSuggestion, { mode: 'draft-only', decisionStatus: 'unchecked', ...item });
    const { draft, comparison } = item;
    if (draft.path === finding.path) {
      const peer = drafts.find(x => x.draft.path === finding.path && x.draft.key !== draft.key);
      assert.deepEqual(comparison.conflicts, [{ type: 'draft', digest: peer.draft.digest }]);
      assert.match(formatLearningDraft(item), /conflict draft .*acknowledge existing/);
      if (draft.rule === other.rule) assert.match(formatLearningDraft(item), /duplicate knowledge duplicate/);
    }
    assert.deepEqual(cache().announced, drafts.slice(0, index + 1).map(x => x.draft.digest));
  }
  assert.equal(run('resume', 'change-a').learningSuggestion, undefined);
  assert.deepEqual((await scan()).drafts, drafts);
  intake('change-c');
  const next = recordCorrection(cwd, 'change-c', finding).learningSuggestion;
  assert.equal(next.draft.references.length, 3);
  assert.ok(drafts.every(x => x.draft.digest !== next.draft.digest));
  assert.equal(readFileSync(join(cwd, 'openspec/knowledge.json'), 'utf8'), registry);
});

test('two real concurrent resume processes announce one draft and exhaustive scan recovers a missed result', async t => {
  const { cwd, cache, scan } = project(t);
  const changes = ['change-a', 'change-b'];
  for (const name of changes) assert.equal(collectReviewFindings(cwd, name, line(finding)), true);
  const results = await Promise.all(changes.map(name => promisify(execFile)(process.execPath, [cli, 'factory', 'resume', name], { cwd })));
  const parsed = results.map(r => JSON.parse(r.stdout));
  assert.equal(parsed.filter(r => r.learningSuggestion).length, 1);
  const [{ draft, comparison }] = (await scan()).drafts;
  assert.deepEqual(cache().announced, [draft.digest]);
  for (const [index, { learningSuggestion, operator, attempts }] of parsed.entries()) {
    const { stderr } = results[index];
    assert.equal(attempts, 0);
    assert.ok(stderr.trimEnd().endsWith(operator.line));
    if (learningSuggestion) {
      assert.ok(stderr.includes(formatLearningDraft({ draft, comparison })));
      assert.match(stderr, /Protected decision status unchecked/);
      assert.deepEqual(learningSuggestion.draft, draft);
    } else assert.doesNotMatch(stderr, /learning/i);
  }
});

test('Quick and read-only operations are unchanged with corrupt data, Standard reports a fixed warning and preserves results', t => {
  const { cwd, put, cachePath, run, intake } = project(t);
  intake('quick', { files: 1, quick: true, local: true });
  const quiet = () => [
    run('resume', 'quick'), run('triage', 'change-b', 'change-b.json'), statusReport(cwd, 'change-b'),
  ];
  const before = quiet();
  const baseline = run('resume', 'change-a');
  mkdirSync(join(cwd, '.agents/factory/learning'), { mode: 0o700 });
  writeFileSync(join(cwd, cachePath), '{PRIVATE', { mode: 0o600 });
  assert.deepEqual(quiet(), before);
  const { learningWarning, ...result } = run('resume', 'change-a');
  assert.match(learningWarning, /^Project learning unavailable/);
  assert.doesNotMatch(learningWarning, /PRIVATE/);
  assert.deepEqual(result, baseline);
  assert.equal(collectReviewFindings(cwd, 'change-a', line(finding)), false);
  assert.equal(collectCheckFailures(cwd, 'change-a', [{ check: 'a'.repeat(64), path: 'test/a.js', line: 5 }], 'b'.repeat(64)), false);
  assert.equal(readFileSync(join(cwd, cachePath), 'utf8'), '{PRIVATE');
  rmSync(join(cwd, cachePath));
  put('.gitignore', '');
  assert.equal(collectReviewFindings(cwd, 'change-a', line(finding)), false);
  assert.equal(withLearning(cwd, baseline, true).learningWarning, learningWarning);
  assert.equal(readFileSync(join(cwd, '.gitignore'), 'utf8'), '');
  assert.equal(existsSync(join(cwd, cachePath)), false);
});

test('a mark at the byte limit never announces a digest which its own write will invalidate', async t => {
  const { cwd, run, cache, scan, cachePath } = project(t);
  const observations = Array.from({ length: 100 }, (_, i) => makeObservation('source-' + i, 'review',
    { ...finding, example: 'é'.repeat(80) }));
  let spare = 65536 - Buffer.byteLength(JSON.stringify({ version: 1, observations, announced: [] }) + '\n');
  for (const item of observations) {
    const n = Math.min(spare, 240 - item.reason.length);
    item.reason += 'x'.repeat(n);
    spare -= n;
  }
  assert.equal(spare, 0);
  updateLearningCache(cwd, cache => cache.observations.push(...observations));
  assert.equal(readFileSync(join(cwd, cachePath)).length, 65536);
  const initial = (await scan()).drafts[0].draft.digest;
  const { draft, comparison } = run('resume', 'change-a').learningSuggestion;
  const saved = cache();
  assert.notEqual(draft.digest, initial);
  assert.deepEqual(saved.observations, observations.slice(1));
  assert.deepEqual(saved.announced, [draft.digest]);
  assert.deepEqual((await scan()).drafts, [{ draft, comparison }]);
  assert.equal(run('resume', 'change-b').learningSuggestion, undefined);
});
