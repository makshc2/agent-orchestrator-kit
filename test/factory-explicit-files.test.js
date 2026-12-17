import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { explicitPaths, explicitReadRules } from '../scripts/factory-explicit-files.mjs';

function home(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'explicit-files-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, body = 'x') => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), body);
    return join(root, path);
  };
  const cwd = join(root, 'work/project');
  mkdirSync(cwd, { recursive: true });
  return { root, cwd, put, rules: text => explicitReadRules(text, { cwd, home: root }) };
}

test('only paths written out in the task text are found, and URLs are not paths', () => {
  assert.deepEqual(explicitPaths('Read /tmp/a.pdf, then ~/Downloads/b.txt. Also (/var/log/c.log) and "/opt/d".'),
    ['/tmp/a.pdf', '~/Downloads/b.txt', '/var/log/c.log', '/opt/d']);
  assert.deepEqual(explicitPaths('See https://example.com/a/b and src/relative.js and a/b'), []);
  assert.deepEqual(explicitPaths('the file is in /tmp/x.pdf!'), ['/tmp/x.pdf']);
  assert.deepEqual(explicitPaths(undefined), []);
  assert.deepEqual(explicitPaths({ text: '/tmp/a' }), []);
});

test('a named file outside the project is readable on its own, a named folder only below itself', t => {
  const h = home(t);
  const file = h.put('Завантаження/kerberos.pdf');
  h.put('Завантаження/other.pdf');
  const dir = join(h.root, 'docs');
  h.put('docs/readme.md');
  assert.deepEqual(h.rules('Compare with ' + file + ' and ~/docs/'), ['Read(/' + file + ')', 'Read(/' + dir + '/**)']);
  assert.deepEqual(h.rules('See ~/Завантаження/kerberos.pdf.'), ['Read(/' + file + ')']);
  // The same file twice is one rule.
  assert.deepEqual(h.rules(file + ' ' + file + ' ~/Завантаження/kerberos.pdf'), ['Read(/' + file + ')']);
});

test('nothing is granted for missing, sensitive, system or project paths', t => {
  const h = home(t);
  const inside = join(h.cwd, 'src/a.js');
  mkdirSync(join(h.cwd, 'src'), { recursive: true });
  writeFileSync(inside, 'x');
  const secrets = ['.ssh/id_rsa', '.aws/credentials', '.config/gh/hosts.yml', 'keys/server.pem', 'app/.env', '.npmrc', 'docs/credentials.json']
    .map(path => h.put(path));
  const outside = h.put('notes/ok.txt');
  const text = ['/etc/passwd', '/proc/self/environ', '/', h.root, '/tmp', join(h.root, 'missing.txt'),
    inside, h.cwd, ...secrets].join(' ');
  assert.deepEqual(h.rules(text), []);
  // Secret folders are refused as a whole, not only their files.
  assert.deepEqual(h.rules(join(h.root, '.ssh') + ' ' + join(h.root, '.aws')), []);
  assert.deepEqual(h.rules(text + ' ' + outside), ['Read(/' + outside + ')']);
  // A folder next to or above the project is a named folder like any other.
  assert.deepEqual(h.rules(join(h.root, 'work')), ['Read(/' + join(h.root, 'work') + '/**)']);
});

test('a link cannot lead from an allowed name to a sensitive file', t => {
  const h = home(t);
  const secret = h.put('.ssh/id_ed25519');
  const link = join(h.root, 'notes.txt');
  symlinkSync(secret, link);
  assert.deepEqual(h.rules(link), []);
  const elsewhere = h.put('safe/real.txt');
  symlinkSync(elsewhere, join(h.root, 'alias.txt'));
  // The rule names the real file, so the link itself grants nothing more.
  assert.deepEqual(h.rules(join(h.root, 'alias.txt')), ['Read(/' + elsewhere + ')']);
});

test('paths that cannot survive a rule list are refused, and the list is bounded', t => {
  const h = home(t);
  h.put('with space/a.txt');
  h.put('comma,name.txt');
  h.put('glob*.txt');
  h.put('paren(1).txt');
  const refused = ['comma,name.txt', 'glob*.txt', 'paren(1).txt'].map(name => join(h.root, name));
  assert.deepEqual(h.rules(refused.join(' ') + ' ' + join(h.root, 'with space/a.txt')), []);
  const many = Array.from({ length: 20 }, (_, i) => h.put('many/f' + i + '.txt'));
  assert.equal(h.rules(many.join(' ')).length, 12);
});
