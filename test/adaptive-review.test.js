import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/adaptive-review.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'adaptive-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  const commit = () => {
    git('-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'sample');
    return git('rev-parse', 'HEAD');
  };
  const write = (name, value) => writeFileSync(join(cwd, name), value);
  const base = commit();
  function add(name) {
    write(name, 'content');
    git('add', name);
  }
  add('one\npath');
  const head = commit();
  write('spec.md', '### Requirement: One\n');
  function run(action, ...args) {
    return spawnSync(process.execPath, [script, action, ...args], { cwd, encoding: 'utf8' });
  }
  const plan = (end = head) => run('plan', base, end, 'spec.md');
  return { write, base, head, add, commit, plan, run };
}

function output(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('plan counts committed paths and spec headings, binding raw inputs', t => {
  const f = fixture(t);
  const first = output(f.plan());
  assert.equal(first.recommendation, 'Quick');
  f.write('spec.md', '### Requirement: One\nchanged');
  assert.notEqual(output(f.plan()).snapshot, first.snapshot);
  f.add('second');
  const two = f.commit();
  assert.equal(output(f.plan(two)).recommendation, 'Standard');
  for (const name of ['3', '4', '5']) f.add(name);
  const five = output(f.plan(f.commit()));
  assert.equal(five.files, 5);
  assert.equal(five.recommendation, 'Strict');
  f.write('spec.md', '### Requirement: Test\n'.repeat(3));
  assert.equal(output(f.plan()).recommendation, 'Strict');
});

test('plan refuses empty diffs, empty requirements, unreadable specs and invalid revisions', t => {
  const f = fixture(t);
  for (const id of [f.base, 'HEAD', '0'.repeat(40)]) assert.notEqual(f.plan(id).status, 0);
  assert.notEqual(f.run('plan', f.base, f.head, 'missing').status, 0);
  f.write('spec.md', '### Requirement:   \n');
  assert.notEqual(f.plan().status, 0);
});

function comparison(t) {
  const f = fixture(t);
  const { snapshot } = output(f.plan());
  const review = reviewer => ({ reviewer, snapshot, issues: [], costUsd: 1 });
  const reviews = { baseline: review('a'), requirements: review('b'), architecture: review('c') };
  const input = { reviews, rulings: {}, tests: 'pass', budget: 'available' };
  function compareRaw(json) {
    f.write('input.json', json);
    return f.run('compare', f.base, f.head, 'spec.md', 'input.json');
  }
  const compare = (value = input) => compareRaw(JSON.stringify(value));
  return { ...f, input, compare, compareRaw };
}

test('compare rejects drift, invalid fields, missing rulings and duplicate reviewers or issues', t => {
  const { input, compare, write } = comparison(t);
  for (const patch of [{ reviewer: 'b' }, { reviewer: ' ' }, { snapshot: 'other' }, { costUsd: -1 },
    { issues: ['x'] }, { issues: ['x', 'x'] }, { costUsd: 'unknown' }]) {
    const copy = structuredClone(input);
    Object.assign(copy.reviews.baseline, patch);
    if (patch.issues?.length === 2) copy.rulings.x = 'confirmed';
    assert.notEqual(compare(copy).status, 0);
  }
  for (const patch of [{ budget: 'ok' }, { tests: null }, { reviews: {} }, { rulings: { extra: 'confirmed' } }]) {
    assert.notEqual(compare({ ...input, ...patch }).status, 0);
  }
  write('spec.md', '### Requirement: Revised');
  assert.notEqual(compare().status, 0);
});

test('compare deduplicates confirmed findings, preserves unknown costs and escalates disputes', t => {
  const { input, compare } = comparison(t);
  input.reviews.baseline.issues = ['old', 'ignored'];
  input.reviews.requirements.issues = ['old', 'new'];
  input.reviews.architecture.issues = ['new', 'maybe'];
  input.rulings = { old: 'confirmed', new: 'confirmed', ignored: 'dismissed', maybe: 'disputed' };
  const result = output(compare());
  assert.deepEqual(result.baseline, ['old']);
  assert.deepEqual(result.specialists, ['new', 'old']);
  assert.deepEqual(result.specialistsOnly, ['new']);
  assert.deepEqual(result.costUsd, { baseline: 1, specialists: 2 });
  assert.ok(result.blocked && result.humanRequired);
  input.reviews.architecture.costUsd = null;
  assert.equal(output(compare()).costUsd.specialists, null);
});

test('mandatory test and budget decisions are independent of review agreement', t => {
  const { input, compare } = measuredComparison(t);
  const { telemetry, ...legacy } = input;
  for (const [tests, budget, block, human] of [
    ['pass', 'available', false, false], ['fail', 'available', true, false],
    ['unknown', 'available', false, true], ['fail', 'exhausted', true, true],
  ]) {
    for (const value of [legacy, input]) {
      const { blocked, humanRequired } = output(compare({ ...value, tests, budget }));
      assert.deepEqual([blocked, humanRequired], [block, human]);
    }
  }
});

function measuredComparison(t) {
  const f = comparison(t);
  const { reviews } = f.input;
  reviews.baseline.costUsd = 4;
  reviews.architecture.costUsd = 2;
  f.input.telemetry = {
    snapshot: reviews.baseline.snapshot,
    baseline: { tokens: 100, durationMs: 200 },
    requirements: { tokens: 10, durationMs: 40 },
    architecture: { tokens: 20, durationMs: 30 },
    consolidation: { tokens: 5, durationMs: 10, costUsd: 0.5 },
  };
  return f;
}

test('compare preserves original bytes and decisions and measures only additional review effort', t => {
  const { input, compare } = measuredComparison(t);
  input.reviews.baseline.issues = ['old'];
  input.reviews.requirements.issues = ['old', 'new'];
  input.reviews.architecture.issues = ['new', 'maybe'];
  input.rulings = { old: 'confirmed', new: 'confirmed', maybe: 'disputed' };
  const { telemetry, ...legacy } = input;
  const { snapshot } = telemetry;
  const expected = {
    snapshot, baseline: ['old'], specialists: ['new', 'old'], specialistsOnly: ['new'],
    costUsd: { baseline: 4, specialists: 3 }, blocked: true, humanRequired: true,
  };

  const original = compare(legacy);
  assert.equal(original.status, 0, original.stderr);
  assert.equal(original.stdout, JSON.stringify(expected) + '\n');
  assert.deepEqual(output(compare()), {
    ...expected,
    telemetry: {
      snapshot,
      baseline: { tokens: 100, durationMs: 200, costUsd: 4 },
      requirements: { tokens: 10, durationMs: 40, costUsd: 1 },
      architecture: { tokens: 20, durationMs: 30, costUsd: 2 },
      consolidation: { tokens: 5, durationMs: 10, costUsd: 0.5 },
      additional: { tokens: 35, durationMs: 80, costUsd: 3.5 },
    },
  });
});

test('compare propagates unknowns independently and preserves measured zeros', t => {
  const { input, compare } = measuredComparison(t);
  for (const [source, role, field] of [
    ['telemetry', 'consolidation', 'costUsd'], ['reviews', 'architecture', 'costUsd'],
    ['telemetry', 'requirements', 'tokens'], ['telemetry', 'architecture', 'durationMs'],
  ]) {
    const copy = structuredClone(input);
    copy[source][role][field] = null;
    const { telemetry, costUsd, blocked, humanRequired } = output(compare(copy));
    assert.equal(telemetry[role][field], null);
    assert.deepEqual(telemetry.additional, { tokens: 35, durationMs: 80, costUsd: 3.5, [field]: null });
    assert.equal(costUsd.specialists, source === 'reviews' ? null : 3);
    assert.deepEqual([blocked, humanRequired], [false, false]);
  }

  input.telemetry.baseline = { tokens: null, durationMs: null };
  input.reviews.baseline.costUsd = null;
  for (const role of ['requirements', 'architecture']) {
    input.telemetry[role] = { tokens: 0, durationMs: 0 };
    input.reviews[role].costUsd = 0;
  }
  const zero = { tokens: 0, durationMs: 0, costUsd: 0 };
  input.telemetry.consolidation = zero;
  const { telemetry, costUsd } = output(compare());
  assert.deepEqual(telemetry.baseline, { tokens: null, durationMs: null, costUsd: null });
  assert.deepEqual(telemetry.additional, zero);
  assert.deepEqual(costUsd, { baseline: null, specialists: 0 });
});

function assertRejected(result, label) {
  assert.ok(result.status > 0, label);
  assert.equal(result.stdout, '', label);
}

test('compare rejects stale, incomplete or extended telemetry and repeated reviewers', t => {
  const { input, compare } = measuredComparison(t);
  for (const mutate of [
    value => { value.telemetry = null; },
    ({ telemetry }) => { telemetry.snapshot = '0'.repeat(64); },
    ({ telemetry }) => { delete telemetry.snapshot; },
    ({ telemetry }) => { delete telemetry.architecture; },
    ({ telemetry }) => { delete telemetry.requirements.tokens; },
    ({ telemetry }) => { delete telemetry.consolidation.costUsd; },
    ({ telemetry }) => { telemetry.extra = telemetry.baseline; },
    ({ telemetry }) => { telemetry.requirements.costUsd = 9; },
    ({ telemetry }) => { telemetry.consolidation.extra = 0; },
    ({ reviews }) => { reviews.architecture.reviewer = reviews.requirements.reviewer; },
  ]) {
    const copy = structuredClone(input);
    mutate(copy);
    assertRejected(compare(copy), String(mutate));
  }
});

test('compare rejects invalid counters and costs, including nonfinite JSON numbers', t => {
  const { input, compareRaw } = measuredComparison(t);
  for (const [source, role, field, values] of [
    ['telemetry', 'baseline', 'tokens', [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, '10']],
    ['telemetry', 'requirements', 'durationMs', [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, 'overflow']],
    ['telemetry', 'consolidation', 'costUsd', [-1, 'overflow']],
    ['reviews', 'architecture', 'costUsd', ['overflow']],
  ]) {
    for (const value of values) {
      const copy = structuredClone(input);
      copy[source][role][field] = value;
      const json = JSON.stringify(copy).replace('"overflow"', '1e309');
      assertRejected(compareRaw(json), `${role}.${field} = ${value}`);
    }
  }
});

test('compare rejects overflowing totals even when every individual value is valid', t => {
  const { input, compare } = measuredComparison(t);
  for (const field of ['tokens', 'durationMs']) {
    const copy = structuredClone(input);
    copy.telemetry.consolidation[field] = Number.MAX_SAFE_INTEGER;
    assertRejected(compare(copy), field);
  }
  input.reviews.architecture.costUsd = Number.MAX_VALUE;
  input.telemetry.consolidation.costUsd = Number.MAX_VALUE;
  assertRejected(compare(), 'additional cost');
  input.telemetry.consolidation.costUsd = null;
  input.reviews.requirements.costUsd = Number.MAX_VALUE;
  assertRejected(compare(), 'specialist cost');
});
