import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inferredRisks, triage, tiers, QUICK_MAX_FILES, WIDE_FILES, SENSITIVE_PREFIXES, DESCRIPTION_KEYWORDS } from '../scripts/factory-triage.mjs';

const base = { description: 'Rename a local helper', files: 2, quick: true, local: true, knownCheck: true, highRisk: false };
const codes = result => result.reasons.map(r => r.code);

test('fixture table', () => {
  const table = [
    [{}, 'Quick', ['quick-eligible']],
    [{ paths: ['test/a.test.js', 'docs/a.md'] }, 'Quick', ['quick-eligible']],
    [{ paths: ['bin/agent-orchestrator.js'] }, 'Standard', ['sensitive-path:bin/']],
    [{ files: 4 }, 'Standard', ['files-over-quick-limit']],
    [{ highRisk: true, files: 4 }, 'Strict', ['high-risk-flag', 'files-over-quick-limit']],
    [{ files: 6, paths: ['scripts/x.mjs'] }, 'Strict', ['wide-sensitive-scope', 'files-over-quick-limit', 'sensitive-path:scripts/']],
    [{ files: 6, paths: ['docs/a.md'] }, 'Standard', ['files-over-quick-limit']],
    [{ risks: ['Security'] }, 'Strict', ['risk-declared:security']],
    [{ risks: ['perf'] }, 'Standard', ['risk-other:perf']],
    [{ description: 'Update migration notes' }, 'Standard', ['risk-keyword:migration']],
    [{ dependencies: ['add-x'] }, 'Standard', ['dependencies-declared']],
    [{ knownCheck: false, local: false, quick: false }, 'Standard', ['quick-not-requested', 'not-local', 'no-known-check']],
    [{ highRisk: true, files: 4, knownCheck: false }, 'Strict', ['high-risk-flag', 'files-over-quick-limit', 'no-known-check']],
    [{ paths: ['package.json'] }, 'Standard', ['sensitive-path:package.json']],
    [{ paths: ['package.json.bak'] }, 'Quick', ['quick-eligible']],
  ];
  for (const [patch, recommended, expected] of table) {
    const result = triage({ ...base, ...patch });
    assert.equal(result.recommended, recommended, JSON.stringify(patch));
    assert.deepEqual(codes(result), expected, JSON.stringify(patch));
  }
});

test('unknown is labelled, not guessed', () => {
  const result = triage(base);
  assert.deepEqual(result.unknown, ['paths', 'risks', 'dependencies']);
  assert.equal(result.signals.paths, 'unknown');
  assert.equal(result.signals.risks, 'unknown');
  assert.equal(result.signals.dependencies, 'unknown');
  const empty = triage({ ...base, paths: [] });
  assert.deepEqual(empty.signals.paths, []);
  assert.deepEqual(empty.unknown, ['risks', 'dependencies']);
  const bare = triage({ ...base, description: undefined });
  assert.equal(bare.unknown.at(-1), 'description');
  assert.equal(bare.signals.keywords, 'unknown');
});

test('keywords keep text out', () => {
  const result = triage({ ...base, description: 'Migration and release notes with PRIVATE-TOKEN' });
  assert.deepEqual(result.signals.keywords, ['migration', 'release']);
  assert.ok(!JSON.stringify(result).includes('PRIVATE-TOKEN'));
});

test('invalid fields', () => {
  const cases = [
    [{ paths: ['../x'] }, 'paths'],
    [{ paths: ['/abs'] }, 'paths'],
    [{ paths: ['a' + String.fromCharCode(92) + 'b'] }, 'paths'],
    [{ paths: ['a', 'b', 'c'] }, 'paths'],
    [{ paths: 'bin/' }, 'paths'],
    [{ risks: [''] }, 'risks'],
    [{ dependencies: [1] }, 'dependencies'],
    [{ paths: Array(51).fill('a'), files: 60 }, 'paths'],
  ];
  const seen = new Set();
  for (const [patch, field] of cases) {
    assert.throws(() => triage({ ...base, ...patch }), { message: /^Invalid triage field / });
    try {
      triage({ ...base, ...patch });
    } catch (error) {
      assert.ok(error.message.endsWith(field), error.message);
      seen.add(field);
    }
  }
  for (const field of ['paths', 'risks', 'dependencies']) assert.ok(seen.has(field), field);
});

test('thresholds are exported', () => {
  assert.equal(QUICK_MAX_FILES, 3);
  assert.equal(WIDE_FILES, 6);
  assert.deepEqual(tiers, ['Quick', 'Standard', 'Strict']);
  for (const prefix of ['bin/', 'scripts/', 'templates/', 'profiles/', 'openspec/specs/', '.github/', 'package.json']) {
    assert.ok(SENSITIVE_PREFIXES.includes(prefix), prefix);
  }
});

test('normalizes and dedupes paths', () => {
  assert.deepEqual(triage({ ...base, paths: ['./bin/a.js', 'bin/a.js'] }).signals.paths, ['bin/a.js']);
});

test('stays local', () => {
  const source = readFileSync(new URL('../scripts/factory-triage.mjs', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\bimport\s*[\w{*(]|\bfetch\s*\(|child_process|\bspawn\w*\s*\(|\bexec\w*\s*\(|\brequire\s*\(/);
});

test('repeated ./ prefixes are stripped', () => {
  const result = triage({ ...base, paths: ['././bin/a.js', './bin/a.js'] });
  assert.deepEqual(result.signals.paths, ['bin/a.js']);
  assert.deepEqual(codes(result), ['sensitive-path:bin/']);
});

test('risk spelling is normalised before matching', () => {
  for (const [risk, code] of [['data loss', 'data-loss'], ['Breaking_Change', 'breaking-change'], [' data  loss ', 'data-loss']]) {
    const result = triage({ ...base, risks: [risk] });
    assert.equal(result.recommended, 'Strict', risk);
    assert.deepEqual(codes(result), ['risk-declared:' + code], risk);
  }
});

test('every description keyword is pinned', () => {
  const expected = ['security', 'secret', 'credential', 'migration', 'delete', 'breaking', 'release', 'publish',
    'безпек', 'секрет', 'міграці', 'видален', 'публікац', 'реліз'];
  assert.deepEqual([...DESCRIPTION_KEYWORDS], expected);
  for (const keyword of expected) {
    const result = triage({ ...base, description: 'Please handle ' + keyword + ' here' });
    assert.equal(result.recommended, 'Standard', keyword);
    assert.ok(codes(result).includes('risk-keyword:' + keyword), keyword);
  }
});

test('list item length boundary is 200', () => {
  assert.doesNotThrow(() => triage({ ...base, risks: ['a'.repeat(200)] }));
  assert.throws(() => triage({ ...base, risks: ['a'.repeat(201)] }), { message: /^Invalid triage field risks/ });
});

test('translations and mixed task descriptions produce a single risk hint', () => {
  for (const description of ['міграція migration', 'migrazione migration', 'migracja', 'migración', '移行', '迁移']) {
    const result = triage({ ...base, description });
    assert.equal(result.recommended, 'Standard');
    assert.equal(result.signals.keywords.length, 1);
  }
});

test('public identifiers and translated login pages do not imply publication or credentials', () => {
  for (const text of ['Fix typo in publicApi.js', 'Erstelle eine Seite zur Anmeldung', 'Add a login page']) {
    assert.deepEqual(inferredRisks(text), []);
  }
  assert.deepEqual(inferredRisks('Publica la aplicación'), ['release']);
});
