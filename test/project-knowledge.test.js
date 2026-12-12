import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CANONICAL_ROLE_TOKENS } from '../bin/agent-orchestrator.js';
import { readKnowledge, renderKnowledge } from '../bin/project-knowledge.js';

const lesson = {
  id: 'read-only', source: 'add-pr-evidence-report', kind: 'lesson', status: 'confirmed',
  roles: ['Implementer'], paths: ['bin/hooks'], text: 'Avoid writes.',
};

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'knowledge-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const parent = join(root, 'openspec');
  mkdirSync(parent);
  const file = join(parent, 'knowledge.json');
  const save = (entries) => writeFileSync(file, JSON.stringify({ version: 1, entries }));
  return { root, parent, file, save, read: () => readKnowledge(root, CANONICAL_ROLE_TOKENS) };
}

test('optional registry accepts all kinds and enforces byte cap and closed schema', (t) => {
  const { file, read } = project(t);
  assert.deepEqual(read(), []);
  const entries = ['lesson', 'decision', 'example'].map((kind) => ({ ...lesson, id: kind, kind }));
  const full = JSON.stringify({ version: 1, entries }).padEnd(65536);
  writeFileSync(file, full);
  assert.deepEqual(read(), entries);
  for (const raw of [full + ' ', '{SENTINEL', 'null', '{"version":1,"entries":{},"other":1}',
    '{"version":1,"entries":[],"other":1}', '{"version":2,"entries":[]}']) {
    writeFileSync(file, raw);
    assert.equal(read(), null);
  }
});

test('rejects entire registry even for stale malformed or sensitive entries', (t) => {
  const { save, read } = project(t);
  const texts = [' ', 'x'.repeat(241), 'a\n', 'a\0b', '/etc/passwd', 'at ~/file', 'C:\\temp', 'https://site',
    'x@example.org', '-----BEGIN RSA PRIVATE KEY-----', 'Bearer SENTINEL', 'sk-SENTINEL', 'ghp_SENTINEL',
    'password=abc', 'secret: abc', '"token": "abc"'];
  for (const patch of [{ id: lesson.id }, { id: 'a'.repeat(65) }, { source: undefined }, { source: 'Bad-' },
    { other: true }, { roles: [] }, { roles: ['code-writer'] }, { status: 'new' }, { kind: 'new' }, { paths: [] },
    ...['../src', 'a/./b', 'a//b', '/bin', 'a\\b', 'a/', '.git', 'ghp_SENTINEL'].map((path) => ({ paths: [path] })),
    ...texts.map((text) => ({ text }))]) {
    save([lesson, { ...lesson, id: 'other', status: 'stale', ...patch }]);
    assert.equal(read(), null);
  }
});

test('rejects nonregular files and symlinks at either level', (t) => {
  const { root, file, parent, read, save } = project(t);
  mkdirSync(file);
  assert.equal(read(), null);
  rmSync(file, { recursive: true });
  save([lesson]);
  const target = join(root, 'target');
  renameSync(file, target);
  symlinkSync(target, file);
  assert.equal(read(), null);
  rmSync(file);
  renameSync(target, file);
  renameSync(parent, target);
  symlinkSync(target, parent, 'dir');
  assert.equal(read(), null);
});

test('sorts before deduplication and limits distinct advisory records', () => {
  const entries = ['b', 'a1', 'a-1', 'c', 'd'].map((id) => ({ ...lesson, id, text: id }));
  entries[1].text = '  Same   words ';
  entries[2].text = 'Same words';
  const render = () => renderKnowledge(entries, 'Implementer', ['bin/hooks', 'bin/hooks/a.js']);
  const output = render();
  entries.reverse();
  assert.equal(render(), output);
  const [heading, ...lines] = output.split('\n');
  assert.match(heading, /advisory/);
  assert.deepEqual(lines.map((line) => JSON.parse(line)), ['a-1', 'b', 'c'].map((id) => ({
    id, kind: lesson.kind, source: lesson.source, text: id === 'a-1' ? 'Same words' : id,
  })));
});

test('requires confirmed status, matching role and case-sensitive path boundary', () => {
  const entries = [lesson, { ...lesson, paths: ['bin/hook'] }, { ...lesson, paths: ['Bin/hooks'] },
    { ...lesson, paths: ['bin'], status: 'stale' }, { ...lesson, paths: ['bin'], roles: ['Architect'] }];
  assert.equal(renderKnowledge(entries, 'Implementer', ['bin/hooks-extra']), '');
  assert.ok(renderKnowledge([lesson], 'Implementer', ['bin/hooks/report.js']));
});

function cli(root, ...args) {
  const script = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root, NO_COLOR: '1' },
  });
  return { status, stdout, stderr };
}

const query = ['knowledge', '--role', 'Implementer', '--path', 'src', '--path', 'bin/hooks/report.js'];
const empty = { status: 0, stdout: '', stderr: '' };

test('manual lookup without a change matches second path once without writes', (t) => {
  const { root, file, save } = project(t);
  assert.deepEqual(cli(root, ...query), empty);
  save([lesson]);
  const before = readFileSync(file, 'utf8');
  assert.deepEqual(cli(root, ...query), { ...empty, stdout: renderKnowledge([lesson], 'Implementer', ['bin/hooks']) + '\n' });
  assert.deepEqual(cli(root, ...query.slice(0, 5)), empty);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(readdirSync(root, { recursive: true }), ['openspec', join('openspec', 'knowledge.json')]);
});

test('argument and registry failures never echo input', (t) => {
  const { root, save } = project(t);
  assert.match(cli(root, 'handoff', '--unknown').stderr, /unknown option/i);
  save([lesson, { ...lesson, id: 'other', text: 'Bearer SENTINEL', status: 'stale' }]);
  for (const args of [['knowledge'], query.slice(0, 3), [...query, '--path'], [...query, '--SENTINEL'],
    [...query, 'SENTINEL'], [...query, '--role', 'Architect'], [...query, '--path', '../SENTINEL'],
    ['knowledge', '--role', 'code-writer', '--path', 'src']]) {
    assert.deepEqual(cli(root, ...args), { status: 1, stdout: '', stderr: 'Invalid knowledge arguments.\n' });
  }
  assert.deepEqual(cli(root, ...query), { status: 1, stdout: '', stderr: 'Invalid project knowledge registry.\n' });
});

const tasks = `- [x] 1.1 Old task
  Files: src
- [ ] 1.2 Next task
  Files: new file: docs/a, new file: bin/hooks/report.js
- [ ] 1.3 Later task
  Files: src`;

function change(parent, role, scope = tasks) {
  const dir = join(parent, 'changes', 'later-change');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'tasks.md'), scope);
  writeFileSync(join(dir, 'handoff.md'), `# Handoff

## Closed role
Architect

## Next command
/opsx:apply later-change

## Next role
${role}

## Done
Planned.

## Attach
- tasks.md
`);
  return join(dir, 'metrics.json');
}

const restore = ['handoff', 'later-change', '--restore'];

test('restore appends only advice for the first unchecked task with metrics disabled', (t) => {
  const { root, parent, save } = project(t);
  const metrics = change(parent, 'Implementer');
  const run = () => cli(root, ...restore, '--no-metrics');
  const baseline = run();
  assert.equal(baseline.status, 0);
  save([lesson, { ...lesson, id: 'src', paths: ['src'], text: 'Unrelated' }]);
  assert.deepEqual(run(), { ...baseline, stdout: baseline.stdout + cli(root, 'knowledge', '--role', 'Implementer', '--path', 'bin/hooks/report.js').stdout });
  assert.throws(() => readFileSync(metrics), { code: 'ENOENT' });
});

test('restore skips unusable registry or scope without changing output or exit', (t) => {
  for (const [role, scope, raw] of [
    ['Unknown', tasks], ['Implementer', tasks, '{'], ['Implementer', tasks.replaceAll('[ ]', '[x]')],
    ['Implementer', tasks.replace('docs/a', '../src')], ['Implementer', tasks.replace('bin/hooks', 'bin/other')],
    ['Implementer', '- [ ] 1.1 No files\n- [ ] 1.2 Other\n  Files: bin/hooks'],
  ]) {
    const { root, parent, save, file } = project(t);
    change(parent, role, scope);
    const run = () => cli(root, ...restore, '--no-metrics');
    const baseline = run();
    assert.equal(baseline.status, 0);
    if (raw) writeFileSync(file, raw);
    else save([lesson]);
    assert.deepEqual(run(), baseline);
  }
});

test('knowledge role aliases leave pending.role unchanged', (t) => {
  for (const [alias, role] of [['code-writer', 'Implementer'], ['spec-architect', 'Architect'], ['spec-reviewer', 'Spec Reviewer']]) {
    const { root, parent, save } = project(t);
    const metrics = change(parent, alias);
    const pendingRole = () => JSON.parse(readFileSync(metrics, 'utf8')).pending.role;
    assert.equal(cli(root, ...restore).status, 0);
    const before = pendingRole();
    rmSync(metrics);
    save([{ ...lesson, roles: [role] }]);
    const result = cli(root, ...restore);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Avoid writes/);
    assert.equal(pendingRole(), before);
  }
});
