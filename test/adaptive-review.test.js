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
  function compare(value = input) {
    f.write('input.json', JSON.stringify(value));
    return f.run('compare', f.base, f.head, 'spec.md', 'input.json');
  }
  return { ...f, input, compare };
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
  const { input, compare } = comparison(t);
  for (const [tests, budget, block, human] of [
    ['pass', 'available', false, false], ['fail', 'available', true, false],
    ['unknown', 'available', false, true], ['fail', 'exhausted', true, true],
  ]) {
    const { blocked, humanRequired } = output(compare({ ...input, tests, budget }));
    assert.deepEqual([blocked, humanRequired], [block, human]);
  }
});
