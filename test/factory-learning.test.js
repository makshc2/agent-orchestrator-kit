import { createHash } from 'node:crypto';
import { proofEnvelope, confirmedFailure } from '../bin/hooks/workflow/learning-proof.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { answerLearning, collectCheckFailures, collectReviewFindings, findingCandidates, formatLearningDraft, recordCorrection, withLearning } from '../bin/factory-learning.js';
import { project as cycleProject } from './fixtures/factory-cycle-project.js';
import { buildPrompt } from '../scripts/factory-codex-adapter.mjs';
import { checkedAgents } from '../scripts/factory-task-budget.mjs';
import { markRunning } from '../scripts/factory-status.mjs';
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

test('findingCandidates parses review lines exactly like collectReviewFindings and writes nothing', t => {
  const { cwd, cachePath } = project(t);
  const summary = ['PRIVATE session', ' ' + line(finding), line({ ...finding, uid: 0 }), line(finding),
    'LEARNING_V1 {', line({ ...finding, topic: 'second-topic' }), line({ ...finding, topic: 'third-topic', example: 'é'.repeat(2100) })].join('\r\n');
  assert.ok(summary.length <= 4096);
  const candidates = findingCandidates('change-a', summary);
  // An indented line, an unknown field, broken JSON and a payload over 4096 bytes are skipped.
  assert.deepEqual(candidates, [makeObservation('change-a', 'review', finding),
    makeObservation('change-a', 'review', { ...finding, topic: 'second-topic' })]);
  assert.equal(existsSync(join(cwd, cachePath)), false);
  assert.deepEqual(findingCandidates('change-a', summary.padEnd(4097)), []);
  assert.deepEqual(findingCandidates('change-a', 7), []);
  // The legacy collector records the same observations, deduplicated by ref.
  assert.equal(collectReviewFindings(cwd, 'change-a', summary), true);
  assert.deepEqual(readLearningCache(cwd).observations.map(item => item.ref), [...new Set(candidates.map(item => item.ref))]);
});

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

function privateFailure(t, baseCommand) {
  const { cwd, put, cache } = project(t);
  const sha = value => createHash('sha256').update(value).digest('hex');
  const config = { ok: true, baseCommand, baseDigest: sha(baseCommand) };
  const key = 'a'.repeat(16);
  const report = { change: 'change-a', inputDigest: sha('inputs'), reportFingerprint: sha('report'),
    checks: [{ key, status: 'FAIL', scope: 'full', outcome: 'failed', accepted: false }] };
  const proof = {
    change: report.change, key, sessionDigest: sha('session'), mode: 'full',
    baseDigest: config.baseDigest, actualDigest: config.baseDigest,
    inputDigest: report.inputDigest, postDigest: report.inputDigest, status: 'failed',
    spawned: true, closed: true, error: false, exitCode: 1, signal: null,
    timedOut: false, reused: false, unstable: false, cases: [],
  };
  const receive = raw => confirmedFailure(cwd, report.change, 'session', { status: 0, output: [,,, raw] }, report, config);
  return { cwd, put, cache, receive, proof, report, sha };
}

test('fd3-diagnostic-overflow preserves the entire TAP proof and its learning identity', t => {
  const { cwd, put, cache, receive, proof, report, sha } = privateFailure(t, 'node --test');
  put('a.test.js', '');
  const location = { path: 'a.test.js', line: 17 };
  proof.cases.push({ check: sha('check'), ...location });
  const diagnostic = { check: 1, exitCode: 1, category: 'assertion', locations: [location], omitted: 0 };
  const base = JSON.stringify(proof);
  const exact = JSON.stringify({ ...proof, diagnostic }).padEnd(8192);
  const overflow = exact + ' ';
  const expected = { cases: proof.cases, reportFingerprint: report.reportFingerprint };
  assert.deepEqual(receive(proofEnvelope(exact, base)), { ...expected, diagnostic });
  assert.equal(proofEnvelope(overflow, base), base);
  const accepted = receive(proofEnvelope(overflow, base));
  assert.deepEqual(accepted, expected);
  assert.ok(collectCheckFailures(cwd, proof.change, accepted.cases, accepted.reportFingerprint));
  const [observation] = cache().observations;
  assert.equal(observation.fingerprint, report.reportFingerprint);
  assert.equal(observation.check, proof.cases[0].check);
  assert.equal(receive(overflow), null);
  assert.equal(receive(base.slice(0, -1)), null);
  assert.equal(proofEnvelope(overflow, base.padEnd(8193)), null);
  assert.equal(proofEnvelope('é'.repeat(4097), base), base);
});

test('a full test exception requires a separate matching proof and never creates learning cases', t => {
  const { receive, proof, put, sha } = privateFailure(t, 'node --test');
  put('a.test.js', '');
  const location = { path: 'a.test.js', line: 42 };
  proof.diagnostic = { check: 1, exitCode: 1, category: 'test-error', locations: [location], omitted: 0 };
  const exceptionProof = { kind: 'node-test-exception', ...location };
  const run = (overrides = {}) => receive(JSON.stringify({ ...proof, exceptionProof, ...overrides }));
  assert.deepEqual(run().diagnostic, proof.diagnostic);
  assert.deepEqual(run().cases, []);
  assert.equal(receive(JSON.stringify(proof)), null);
  for (const change of [{ line: 5 }, { path: 'x.test.js' }, { kind: 'other' }, { extra: true }]) {
    assert.equal(run({ exceptionProof: { ...exceptionProof, ...change } }), null);
  }
  for (const change of [{ unstable: true }, { exitCode: 2 }, { signal: 'SIGTERM' }, { timedOut: true },
    { cases: [{ check: sha('mixed'), ...location }] }, { browserProof: {} }, { sessionDigest: sha('old') },
    { diagnostic: { ...proof.diagnostic, check: 2 } }, { diagnostic: { ...proof.diagnostic, locations: [] } }]) {
    assert.equal(run(change), null);
  }
});

test('full Playwright FAIL requires a separate closed proof matching the first location', t => {
  const { receive, proof, put, sha } = privateFailure(t, 'node browser.cjs --reporter=json');
  put('a.spec.ts', '');
  const location = { path: 'a.spec.ts', line: 42 };
  proof.diagnostic = { check: 1, exitCode: 1, category: 'browser', locations: [location], omitted: 0 };
  const browserProof = { kind: 'playwright-assertion', ...location, retry: 0, unexpected: 1 };
  const run = (overrides = {}) => receive(JSON.stringify({ ...proof, browserProof, ...overrides }));
  assert.deepEqual(run().diagnostic, proof.diagnostic);
  assert.equal(receive(JSON.stringify(proof)), null);
  for (const change of [{ line: 5 }, { retry: -1 }, { unexpected: 0 }, { kind: 'other' }, { extra: true }]) {
    assert.equal(run({ browserProof: { ...browserProof, ...change } }), null);
  }
  assert.equal(run({ cases: [{ check: sha('mixed'), ...location }] }), null);
  assert.equal(run({ diagnostic: { ...proof.diagnostic, check: 2 } }), null);
});

// A finished task (human-pr) that holds review findings as learning candidates.
function finishedWithCandidates(t, topics, scenario = 'plain') {
  const p = cycleProject(t, scenario);
  assert.equal(p.approve().phase, 'human-pr');
  const file = join(p.cwd, '.agents/factory/agents/demo.json');
  const candidates = topics.map(topic => makeObservation('demo', 'review', { ...finding, topic, example: 'Example of ' + topic + '.' }));
  const state = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...state, learningCandidates: candidates }) + '\n');
  const bytes = () => readFileSync(file, 'utf8');
  const cache = join(p.cwd, '.agents/factory/learning/cache.json');
  return { p, file, candidates, bytes, cache };
}

test('learning answer: two yes answers record a held candidate, any no drops it, an unanswered one stays', t => {
  const { p, file, candidates: [a, b, c], bytes, cache } = finishedWithCandidates(t, ['topic-a', 'topic-b', 'topic-c']);
  const before = bytes();
  const running = join(p.cwd, '.agents/factory/running/demo.json');
  const mark = readFileSync(running, 'utf8');
  const answer = (ref, add, recurs) => ({ ref, add, recurs });
  // Each wrong input is refused whole and touches no file.
  for (const input of [null, [], { answers: 'yes' }, { answers: [answer(a.ref, true, true)], extra: 1 },
    { answers: [{ ...answer(a.ref, true, true), note: 'x' }] }, { answers: [answer(a.ref, true, true), answer(a.ref, false, false)] },
    { answers: [answer('f'.repeat(64), true, true)] }, { answers: [answer(a.ref, 'yes', true)] }, { answers: [{ ref: a.ref, add: true }] }]) {
    assert.throws(() => answerLearning(p.cwd, 'demo', input), JSON.stringify(input));
    assert.equal(bytes(), before);
    assert.equal(readFileSync(running, 'utf8'), mark);
    assert.equal(existsSync(cache), false);
  }
  assert.deepEqual(answerLearning(p.cwd, 'demo', { answers: [] }), { change: 'demo', recorded: 0, dropped: 0, pending: 3 });
  assert.equal(bytes(), before);
  assert.deepEqual(answerLearning(p.cwd, 'demo', { answers: [answer(a.ref, true, true), answer(b.ref, true, false)] }),
    { change: 'demo', recorded: 1, dropped: 1, pending: 1 });
  assert.deepEqual(readLearningCache(p.cwd).observations, [a]);
  const saved = JSON.parse(bytes());
  assert.deepEqual(saved.learningCandidates, [c]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const workflowState = JSON.parse(readFileSync(join(p.cwd, '.agents/factory/workflows/demo.json'), 'utf8'));
  assert.deepEqual(checkedAgents(p.cwd, 'demo', workflowState).learningCandidates, [c]);
  assert.deepEqual(p.run(['status', 'demo', '--json']).agents.learningQuestions.map(item => item.ref), [c.ref]);
  assert.throws(() => answerLearning(p.cwd, 'demo', { answers: [answer(a.ref, true, true)] }));
  assert.deepEqual(answerLearning(p.cwd, 'demo', { answers: [answer(c.ref, false, true)] }), { change: 'demo', recorded: 0, dropped: 1, pending: 0 });
  assert.equal(Object.hasOwn(JSON.parse(bytes()), 'learningCandidates'), false);
  assert.deepEqual(readLearningCache(p.cwd).observations, [a]);
  assert.equal(p.run(['status', 'demo', '--json']).agents.learningQuestions, undefined);
});

test('learning answer changes nothing before human review or while a call is running', t => {
  const { p, bytes } = finishedWithCandidates(t, ['topic-a']);
  const [held] = JSON.parse(bytes()).learningCandidates;
  const input = JSON.stringify({ answers: [{ ref: held.ref, add: true, recurs: true }] });
  const before = bytes();
  const close = markRunning(p.cwd, 'demo', 'run');
  try {
    const child = spawnSync(process.execPath, [cli, 'learning', 'answer', 'demo', '--json'], { cwd: p.cwd, env: p.env, input, encoding: 'utf8' });
    assert.equal(child.status, 1);
    assert.equal(child.stdout, '');
    assert.match(child.stderr, /^Answer refused\. Nothing was changed\./);
  } finally { close(); }
  assert.equal(bytes(), before);
  assert.equal(existsSync(join(p.cwd, '.agents/factory/learning')), false);
  // Once the call has ended, the same answer goes through.
  const after = spawnSync(process.execPath, [cli, 'learning', 'answer', 'demo', '--json'], { cwd: p.cwd, env: p.env, input, encoding: 'utf8' });
  assert.equal(after.status, 0, after.stderr);
  assert.deepEqual(JSON.parse(after.stdout), { change: 'demo', recorded: 1, dropped: 0, pending: 0 });
  const paused = cycleProject(t, 'reserve');
  assert.equal(paused.approve(1).phase, 'budget');
  const file = join(paused.cwd, '.agents/factory/agents/demo.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), learningCandidates: [held] }) + '\n');
  const state = readFileSync(file, 'utf8');
  assert.throws(() => answerLearning(paused.cwd, 'demo', JSON.parse(input)), /Invalid Factory change/);
  assert.equal(readFileSync(file, 'utf8'), state);
});

test('prompts built while candidates are held carry no candidate text, and two changes with one pattern still make a draft', async t => {
  const { p, candidates: [held] } = finishedWithCandidates(t, ['topic-a']);
  const changeDir = join(p.cwd, 'openspec/changes/demo');
  const request = { name: 'demo', tier: 'Standard', identity: 'description: Add a greeting module', changeDir, remaining: { repairs: 1 } };
  for (const patch of [{ role: 'Architect', previous: null }, { role: 'Implementer', previous: 'Fix it.' },
    { role: 'Reviewer', previous: 'Done.' }, { role: 'Reviewer', previous: null, operation: 'spec-review' }]) {
    const prompt = buildPrompt({ ...request, ...patch }, p.cwd);
    assert.ok(!prompt.includes(held.rule) && !prompt.includes(held.example) && !prompt.includes(held.ref), JSON.stringify(patch));
  }
  answerLearning(p.cwd, 'demo', { answers: [{ ref: held.ref, add: true, recurs: true }] });
  // The answer announces no draft; with a second change on the same pattern the scan offers it as before.
  assert.equal(collectReviewFindings(p.cwd, 'other-change', line({ ...finding, topic: 'topic-a', example: 'Another change.' })), true);
  const { drafts } = JSON.parse((await learningScan({ json: true }, { cwd: p.cwd })).stdout);
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0].draft.examples.map(item => item.source).sort(), ['demo', 'other-change']);
});

test('both learning commands accept a finished automatic task beyond its verification forecast', t => {
  const { p, candidates: [held] } = finishedWithCandidates(t, ['over-forecast'], 'verify-vary');
  const { attempts, budget } = p.run(['status', 'demo', '--json']).workflow;
  assert.ok(attempts > budget);
  assert.deepEqual(answerLearning(p.cwd, 'demo', { answers: [{ ref: held.ref, add: true, recurs: true }] }),
    { change: 'demo', recorded: 1, dropped: 0, pending: 0 });
  assert.equal(recordCorrection(p.cwd, 'demo', finding).recorded, true);
});
