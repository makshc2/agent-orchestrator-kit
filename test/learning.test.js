import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CANONICAL_ROLE_TOKENS as roles } from '../bin/agent-orchestrator.js';
import { buildDrafts, compareDraft, loadLearningInputs, normalizeRule, scanLearning, validDraft, validateLearning } from '../bin/learning.js';
import { makeObservation } from '../bin/learning-store.js';
import { formatLearningDraft } from '../bin/factory-learning.js';

const review = {
  source: 'add-pr-evidence-report', ref: 'finding-1', kind: 'review', topic: 'hook-writes', role: 'Implementer',
  path: 'bin/hooks', rule: 'Avoid writes in hooks.', example: 'Report reads only.', reason: 'Hooks run often.', benefit: 'No side effects.',
};
const check = { ...review, source: 'add-quick', ref: 'gate-1', kind: 'check', rule: '  avoid   WRITES in hooks. ', fingerprint: 'a'.repeat(64), check: 'read-only' };
const correction = { ...review, source: 'add-zeta', ref: 'edit-1', kind: 'correction', example: 'Later example.' };
const lesson = { id: 'hook-lesson', source: 'add-pr-evidence-report', kind: 'lesson', status: 'confirmed', roles: ['Implementer'], paths: ['bin'], text: 'Other advice.' };

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'learning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const parent = join(root, 'openspec');
  mkdirSync(parent);
  const file = join(parent, 'learning.json');
  const save = (incidents) => writeFileSync(file, JSON.stringify({ version: 1, incidents }));
  return { root, parent, file, save, load: () => loadLearningInputs(root, roles) };
}

test('accepts all three kinds and absent inputs', (t) => {
  const { root, save, load } = project(t);
  assert.deepEqual(load(), { incidents: [], knowledge: [], error: null });
  save([review, check, correction, review]);
  assert.deepEqual(load(), { incidents: [review, check, correction, review], knowledge: [], error: null });
  writeFileSync(join(root, 'openspec', 'knowledge.json'), JSON.stringify({ version: 1, entries: [lesson] }));
  assert.deepEqual(load().knowledge, [lesson]);
});

test('rejects invalid records with sanitized messages', (t) => {
  const { save, load } = project(t);
  const { fingerprint, check: key, ...plain } = check;
  const bad = ['Bearer SENTINEL', 'x'.repeat(241), ' ', 'a\nSENTINEL', '/etc/SENTINEL', 'https://SENTINEL', 'password=SENTINEL'];
  const cases = [
    { ...review, fingerprint }, { ...correction, check: key }, { ...plain, kind: 'check' }, { ...check, fingerprint: 'A'.repeat(64) },
    { ...check, fingerprint: 'SENTINEL' }, { ...check, check: 'SENTINEL' }, { ...review, kind: 'SENTINEL' }, { ...review, SENTINEL: 1 },
    { ...review, role: 'SENTINEL' }, { ...review, path: '../SENTINEL' }, { ...review, topic: 'SENTINEL' }, { ...review, ref: undefined },
    ...['rule', 'example', 'reason', 'benefit'].flatMap((field) => bad.map((value) => ({ ...review, [field]: value }))),
  ];
  for (const incident of cases) {
    save([review, incident]);
    const result = load();
    assert.deepEqual(result.incidents, []);
    assert.match(result.error, /^learning incident 2 /);
    assert.doesNotMatch(result.error, /SENTINEL|etc|https|password|Bearer/);
  }
  save([review, { ...review, rule: 'Different rule.' }]);
  assert.match(load().error, /reuses a source and ref/);
  assert.equal(validateLearning({ version: 1, incidents: [], extra: 'SENTINEL' }, roles), 'learning data must be version 1 with only an incidents list');
  assert.match(validateLearning({ version: 2, incidents: [] }, roles), /version 1/);
});

test('rejects symlinks, nonregular, oversized, non-JSON input and invalid knowledge', (t) => {
  const { root, file, parent, save, load } = project(t);
  const unreadable = /^learning data is unreadable/;
  writeFileSync(file, JSON.stringify({ version: 1, incidents: [review] }).padEnd(65536));
  assert.equal(load().error, null);
  writeFileSync(file, '{SENTINEL');
  assert.match(load().error, unreadable);
  writeFileSync(file, JSON.stringify({ version: 1, incidents: [review] }).padEnd(65537));
  assert.match(load().error, unreadable);
  rmSync(file);
  mkdirSync(file);
  assert.match(load().error, unreadable);
  rmSync(file, { recursive: true });
  save([review]);
  const target = join(root, 'target');
  renameSync(file, target);
  symlinkSync(target, file);
  assert.match(load().error, unreadable);
  rmSync(file);
  renameSync(target, file);
  renameSync(parent, target);
  symlinkSync(target, parent, 'dir');
  assert.match(load().error, unreadable);
  rmSync(parent);
  renameSync(target, parent);
  writeFileSync(join(parent, 'knowledge.json'), JSON.stringify({ version: 1, entries: [{ ...lesson, text: 'Bearer SENTINEL' }] }));
  assert.deepEqual(load(), { incidents: [], knowledge: [], error: 'project knowledge registry is invalid' });
  assert.deepEqual(readdirSync(root, { recursive: true }).sort(), ['openspec', join('openspec', 'knowledge.json'), join('openspec', 'learning.json')]);
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify({ version: 1, incidents: [review] }));
});

test('one draft from matching incidents regardless of order with replay deduplication', () => {
  assert.equal(normalizeRule('  A\t b  C '), 'a b c');
  const [draft] = buildDrafts([correction, check, review]);
  assert.equal(buildDrafts([review, check, correction]).length, 1);
  assert.deepEqual(buildDrafts([review, correction, check, review, check]), [draft]);
  assert.deepEqual(draft.references.map(({ source }) => source), ['add-pr-evidence-report', 'add-quick', 'add-zeta']);
  assert.deepEqual(draft.references[1], { source: 'add-quick', ref: 'gate-1', kind: 'check', fingerprint: 'a'.repeat(64), check: 'read-only' });
  assert.equal(draft.example, review.example);
  assert.deepEqual(draft.scope, { role: 'Implementer', path: 'bin/hooks' });
  assert.match(draft.key, /^[0-9a-f]{64}$/);
  assert.match(draft.digest, /^[0-9a-f]{64}$/);
  const [revision] = buildDrafts([review, check]);
  assert.equal(revision.key, draft.key);
  assert.notEqual(revision.digest, draft.digest);
  assert.deepEqual(buildDrafts([review, review]), []);
  assert.deepEqual(buildDrafts([review, { ...check, role: 'Architect' }]), []);
  assert.deepEqual(buildDrafts([review, { ...check, path: 'bin/hooks/a.js' }]), []);
});

test('one source counts once, every example is bound, and the two displayed examples are independent', () => {
  const other = { ...review, ref: 'finding-2', example: 'Same change again.' };
  assert.deepEqual(buildDrafts([review, other]), []);
  const [item] = scanLearning([correction, other, review, other], [lesson]);
  const { draft } = item;
  assert.equal(draft.version, 2);
  assert.equal(validDraft(draft, draft.digest), true);
  assert.deepEqual(draft.examples, [review, other, correction].map(({ source, ref, example }) => ({ source, ref, example })));
  assert.equal(draft.example, draft.examples[0].example);
  const text = formatLearningDraft(item);
  assert.match(text, /finding-1 — Report reads only\./);
  assert.match(text, /edit-1 — Later example\./);
  assert.doesNotMatch(text, /Same change again/);
  assert.match(text, /finding-2 \(review\)/);
  assert.match(text, /acknowledge hook-lesson/);
  for (const index of [1, 2]) {
    const list = [review, other, correction];
    list[index] = { ...list[index], example: 'New detail.' };
    const [revision] = buildDrafts(list);
    assert.equal(revision.key, draft.key);
    assert.notEqual(revision.digest, draft.digest);
  }
});

test('merge gives curated sources precedence but binds all claims to the reviewed set', (t) => {
  const { root, save } = project(t);
  const { source, ref, kind, ...finding } = review;
  const shadow = makeObservation(source, 'correction', { ...finding, example: 'Secondary.' });
  const long = makeObservation('b'.repeat(100), 'review', finding);
  const one = makeObservation('unrelated', 'review', { ...finding, topic: 'unrelated' });
  const load = (observations, project = 'demo') => loadLearningInputs(root, roles, { project, evidence: { version: 1, observations } });
  assert.match(validateLearning({ version: 1, incidents: [long] }, roles), /invalid source/);
  const extra = { ...review, ref: 'another' };
  save([extra, review]);
  const all = load([long, shadow, one]);
  assert.equal(all.error, null);
  assert.deepEqual(all.incidents, [extra, review, long, one]);
  const [draft] = buildDrafts(all.incidents);
  assert.equal(validDraft(draft, draft.digest), true);
  assert.deepEqual(draft.references.map(item => item.ref), [extra.ref, ref, long.ref]);
  save([review, extra]);
  assert.equal(load([one, shadow, long]).evidenceDigest, all.evidenceDigest);
  for (const variant of [load([long]), load([long, shadow]), load([long, one]), load([long, shadow, one], 'other')]) {
    assert.deepEqual(buildDrafts(variant.incidents), [draft]);
    assert.notEqual(variant.evidenceDigest, all.evidenceDigest);
  }
  save([shadow]);
  assert.deepEqual(load([shadow]).incidents, [shadow]);
  save([{ ...shadow, kind: 'review' }]);
  assert.match(load([shadow]).error, /inconsistent evidence reference/);
});

test('compares scopes, flags duplicates, conflicts and acknowledgements and skips stale', () => {
  const [draft] = buildDrafts([review, check]);
  const peer = (patch) => buildDrafts([{ ...review, ...patch }, { ...correction, ...patch }])[0];
  const conflict = peer({ rule: 'Allow writes.', path: 'bin' });
  const sibling = peer({ rule: 'Allow writes.', path: 'bin/hook' });
  const otherRole = peer({ rule: 'Allow writes.', role: 'Architect' });
  const otherTopic = peer({ rule: 'Allow writes.', topic: 'other', path: 'bin/hooks/x' });
  const duplicate = peer({ topic: 'other', path: 'bin/hooks/x' });
  const knowledge = [lesson, { ...lesson, id: 'dup', text: ' AVOID writes in hooks. ' }, { ...lesson, id: 'stale', status: 'stale' },
    { ...lesson, id: 'far', paths: ['src'] }, { ...lesson, id: 'arch', roles: ['Architect'] }];
  const result = compareDraft(draft, { peers: [conflict, sibling, otherRole, otherTopic, duplicate], active: [{ ...draft, digest: 'own' }], knowledge });
  assert.deepEqual(result, {
    duplicates: [{ type: 'draft', digest: duplicate.digest }, { type: 'knowledge', id: 'dup' }],
    conflicts: [{ type: 'draft', digest: conflict.digest }],
    acknowledgements: ['hook-lesson'],
  });
  assert.deepEqual(compareDraft(draft, { active: [conflict] }).conflicts, [{ type: 'active', digest: conflict.digest }]);
  const scanned = scanLearning([review, check, { ...review, ref: 'x', rule: 'Allow writes.' }, { ...correction, rule: 'Allow writes.' }], []);
  assert.equal(scanned.length, 2);
  const [a, b] = scanned;
  assert.deepEqual(a.comparison.conflicts, [{ type: 'draft', digest: b.draft.digest }]);
  assert.deepEqual(b.comparison.conflicts, [{ type: 'draft', digest: a.draft.digest }]);
  assert.deepEqual(scanLearning([review, check], [], { decided: [draft.digest] }), []);
});
