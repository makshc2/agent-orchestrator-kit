import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fingerprint, treeFingerprint } from '../bin/hooks/workflow/fingerprint.js';

const module = fileURLToPath(new URL('../bin/hooks/workflow/fingerprint.js', import.meta.url));
const CHANGE = 'demo';
const GIT = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' };

function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'aok-tree-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'project');
  mkdirSync(join(cwd, 'openspec/changes', CHANGE), { recursive: true });
  mkdirSync(join(cwd, '.agents'));
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { env: { ...process.env, ...GIT }, stdio: 'pipe' });
  git('init', '-q');
  const put = (file, body) => writeFileSync(join(cwd, file), body);
  put('a.js', 'one\n');
  put('package.json', '{"name":"demo"}\n');
  put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node a.js\n');
  put(`openspec/changes/${CHANGE}/tasks.md`, '- [ ] 1.1 Work\n- [ ] 1.2 [factory-verify] Verify\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  return { cwd, dir, git, put };
}

const digest = async (cwd, options = {}) => {
  const state = await treeFingerprint(cwd, CHANGE, options);
  assert.equal(state.unstable, false);
  assert.match(state.digest, /^[a-f0-9]{64}$/);
  return state.digest;
};

test('the content digest follows file content and nothing else', async t => {
  const p = project(t);
  const base = await digest(p.cwd);
  assert.equal(await digest(p.cwd), base, 'two reads of one tree agree');

  // Git state is not code: staging, committing and amending the same files keep the digest.
  p.git('add', '-A');
  assert.equal(await digest(p.cwd), base, 'staged');
  p.git('commit', '-q', '--allow-empty', '-m', 'empty');
  assert.equal(await digest(p.cwd), base, 'a new HEAD with the same files');
  p.put('b.js', 'new\n');
  const withNew = await digest(p.cwd);
  assert.notEqual(withNew, base, 'an untracked file is code');
  p.git('add', 'b.js');
  assert.equal(await digest(p.cwd), withNew, 'the same file once tracked');
  p.git('commit', '-qm', 'b');
  assert.equal(await digest(p.cwd), withNew, 'and once committed');

  // Every change of a file changes it.
  p.put('a.js', 'two\n');
  const edited = await digest(p.cwd);
  assert.notEqual(edited, withNew, 'edit');
  unlinkSync(join(p.cwd, 'b.js'));
  const removed = await digest(p.cwd);
  assert.notEqual(removed, edited, 'a tracked file removed from the working tree');
  p.git('rm', '-q', '--cached', 'b.js');
  assert.equal(await digest(p.cwd), removed, 'and removed from the index too');
  chmodSync(join(p.cwd, 'a.js'), 0o755);
  assert.notEqual(await digest(p.cwd), removed, 'the executable bit');
});

test('the content digest ignores progress, the task checkboxes and tool caches, but not the task text', async t => {
  const p = project(t);
  mkdirSync(join(p.cwd, 'node_modules/pkg'), { recursive: true });
  p.put('node_modules/pkg/index.js', 'module.exports = 1;\n');
  const base = await digest(p.cwd);
  p.put(`openspec/changes/${CHANGE}/tasks.md`, '- [x] 1.1 Work\n- [x] 1.2 [factory-verify] Verify\n');
  assert.equal(await digest(p.cwd), base, 'checking a box is progress');
  p.put(`openspec/changes/${CHANGE}/handoff.md`, 'notes\n');
  assert.equal(await digest(p.cwd), base, 'handoff.md is progress');
  mkdirSync(join(p.cwd, 'node_modules/.vite'), { recursive: true });
  p.put('node_modules/.vite/results.json', '{}\n');
  assert.equal(await digest(p.cwd), base, 'a test runner cache is not input');
  p.put('node_modules/pkg/index.js', 'module.exports = 2;\n');
  assert.notEqual(await digest(p.cwd), base, 'a dependency is input');
  p.put('node_modules/pkg/index.js', 'module.exports = 1;\n');
  p.put(`openspec/changes/${CHANGE}/tasks.md`, '- [x] 1.1 Work harder\n- [x] 1.2 [factory-verify] Verify\n');
  assert.notEqual(await digest(p.cwd), base, 'the text of a task is input');
});

test('the content digest does not depend on the environment, PATH or the folder', async t => {
  const p = project(t);
  const ask = (cwd, env) => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { treeFingerprint } from ${JSON.stringify(module)};
     process.stdout.write((await treeFingerprint(process.cwd(), ${JSON.stringify(CHANGE)}, {})).digest);`],
  { cwd, env, encoding: 'utf8' }).stdout;
  const here = ask(p.cwd, { PATH: process.env.PATH, HOME: p.dir });
  assert.match(here, /^[a-f0-9]{64}$/);
  assert.equal(ask(p.cwd, { PATH: process.env.PATH, HOME: p.dir, ANYTHING: '1', _: '/other', SHLVL: '9', OLDPWD: '/x' }), here, 'other variables');
  const gitDir = dirname(execFileSync('which', ['git'], { encoding: 'utf8' }).trim());
  assert.equal(ask(p.cwd, { PATH: gitDir, HOME: '/elsewhere' }), here, 'a different PATH and HOME');
  const moved = join(p.dir, 'moved');
  cpSync(p.cwd, moved, { recursive: true });
  assert.equal(ask(moved, { PATH: process.env.PATH, HOME: p.dir }), here, 'the same files in another folder');
  // The full verification digest keeps its environment on purpose, which is the reason for a separate digest.
  const full = async env => (await fingerprint(p.cwd, CHANGE, {}, env)).digest;
  assert.notEqual(await full({ A: '1', PATH: process.env.PATH }), await full({ A: '2', PATH: process.env.PATH }));
});
