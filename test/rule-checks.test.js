import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { captureDiff } from '../bin/rule-diff.js';
import { CHECK_IDS, importSpecifiers, isCheckId, runCheck } from '../bin/rule-checks.js';

function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rule-checks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  const write = (rel, content) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  };
  const commit = () => { git('add', '-A'); git('commit', '-q', '-m', 'c'); return git('rev-parse', 'HEAD').trim(); };
  return { dir, git, write, commit };
}

const both = (candidates) => Object.fromEntries(CHECK_IDS.map((id) => [id, runCheck(id, candidates)]));

test('registry is closed and malicious ids stay inert', () => {
  assert.deepEqual([...CHECK_IDS].sort(), ['private-import-v1', 'trailing-space-v1', 'trailing-space-v2']);
  globalThis.__ruleCheckPwned = false;
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', "x');globalThis.__ruleCheckPwned=true;('", '../trailing-space-v1', 'trailing-space-v3', 42, null]) {
    assert.equal(isCheckId(id), false);
    assert.throws(() => runCheck(id, []), (err) => err.code === 'unknown-check' && !String(err.message).includes(String(id)));
  }
  assert.equal(globalThis.__ruleCheckPwned, false);
  delete globalThis.__ruleCheckPwned;
});

test('supplied text is matched, never evaluated', () => {
  globalThis.__ruleCheckPwned = false;
  const after = "import x from './private/a.js';\n${globalThis.__ruleCheckPwned = true}\n";
  const res = runCheck('private-import-v1', [{ path: 'a.js', before: '', after, added: after.split('\n') }]);
  assert.equal(res.findings, 1);
  assert.equal(globalThis.__ruleCheckPwned, false);
  delete globalThis.__ruleCheckPwned;
});

test('import forms: import-from, side-effect import, export-from; not require or dynamic import', () => {
  const text = [
    "import a from './private/a.js';",
    'import { b } from "lib/private/b.js"',
    "import './private/side.js';",
    "export * from '../private/re.js';",
    "export { c } from './private/c.js';",
    "const d = require('./private/d.js');",
    "const e = await import('./private/e.js');",
    "import('./private/f.js');",
    "import g from './privateish/g.js';",
  ].join('\r\n');
  assert.deepEqual([...importSpecifiers(text)], ['./private/a.js', 'lib/private/b.js', './private/side.js', '../private/re.js', './private/c.js', './privateish/g.js']);
  assert.equal(runCheck('private-import-v1', [{ path: 'x.js', before: '', after: text, added: [] }]).findings, 5);
});

test('staged edit: old violations add zero, new violation counts, unstaged fix ignored, CRLF works', async (t) => {
  const r = repo(t);
  r.write('app/a.js', "import x from './private/x.js';\r\nold \r\nclean\r\n");
  r.commit();
  r.write('app/a.js', "import x from './private/x.js';\r\nold \r\nclean\r\nnew \r\nalso\r\n");
  r.git('add', '-A');
  r.write('app/a.js', 'fixed\n');
  const { candidates, gaps } = await captureDiff({ cwd: r.dir, scopePath: 'app', staged: true });
  assert.deepEqual(gaps, []);
  assert.deepEqual(both(candidates), {
    'trailing-space-v1': { check: 'trailing-space-v1', eligibleFiles: 1, findings: 1 },
    'trailing-space-v2': { check: 'trailing-space-v2', eligibleFiles: 1, findings: 1 },
    'private-import-v1': { check: 'private-import-v1', eligibleFiles: 1, findings: 0 },
  });
});

test('moved imports and duplicate imports add zero, a different private import counts once', async (t) => {
  const r = repo(t);
  r.write('m/a.js', "import x from './private/x.js';\nconst y = 1;\n");
  const base = r.commit();
  r.write('m/a.js', [
    'const y = 1;',
    "import x from './private/x.js';",
    "import x2 from './private/x.js';",
    "import z from './private/z.js';",
    "import z2 from './private/z.js';",
    '',
  ].join('\n'));
  r.commit();
  const { candidates } = await captureDiff({ cwd: r.dir, scopePath: 'm', base });
  assert.equal(runCheck('private-import-v1', candidates).findings, 1);
});

test('duplicated old trailing-space line counts once as new (multiset)', async (t) => {
  const r = repo(t);
  r.write('t.txt', 'bad \n');
  const base = r.commit();
  r.write('t.txt', 'bad \nbad \nbad \n');
  r.commit();
  const { candidates } = await captureDiff({ cwd: r.dir, scopePath: 't.txt', base });
  assert.equal(runCheck('trailing-space-v1', candidates).findings, 2);
});

test('README-only edit: one trailing-space eligible file, zero import files; README plus clean .js gives two and one', async (t) => {
  const r = repo(t);
  r.write('README.md', 'hello\n');
  r.write('src/x.js', 'a\n');
  r.write('src/X.JS', 'a\n');
  const base = r.commit();
  r.write('README.md', 'hello\nworld\n');
  const head1 = r.commit();
  const readme = (await captureDiff({ cwd: r.dir, scopePath: 'README.md', base })).candidates;
  assert.deepEqual(both(readme), {
    'trailing-space-v1': { check: 'trailing-space-v1', eligibleFiles: 1, findings: 0 },
    'trailing-space-v2': { check: 'trailing-space-v2', eligibleFiles: 0, findings: 0 },
    'private-import-v1': { check: 'private-import-v1', eligibleFiles: 0, findings: 0 },
  });

  r.write('src/x.js', 'b\n');
  r.write('src/X.JS', 'b\n');
  r.write('README.md', 'hello\n');
  r.commit();
  const all = (await captureDiff({ cwd: r.dir, scopePath: 'src', base: head1 })).candidates;
  assert.equal(runCheck('trailing-space-v1', all).eligibleFiles, 2);
  assert.equal(runCheck('private-import-v1', all).eligibleFiles, 1);

  // A touched file with no added lines (pure deletion of a line) is still eligible.
  r.write('src/x.js', '');
  r.commit();
  const { candidates } = await captureDiff({ cwd: r.dir, scopePath: 'src/x.js', base: head1 });
  assert.equal(candidates[0].added.length, 0);
  assert.equal(runCheck('trailing-space-v1', candidates).eligibleFiles, 1);
});

test('Markdown eligibility depends on the final suffix and check version', () => {
  const candidates = ['a.Md', 'b.mDC', 'c.MarkDown', 'd.md.js'].map(path => ({
    path, before: 'old \n', after: 'old \nnew \nnext\t\n', added: ['new ', 'next\t'],
  }));
  for (const [check, eligibleFiles, findings] of [
    ['trailing-space-v1', 4, 8], ['trailing-space-v2', 1, 2],
  ]) {
    assert.deepEqual(runCheck(check, candidates), { check, eligibleFiles, findings });
  }
});
