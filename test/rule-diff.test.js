import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { LIMITS, addedLines, argvBytes, captureDiff, parseRawRecords, runGit } from '../bin/rule-diff.js';

function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rule-diff-'));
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
  const commit = () => { git('add', '-A'); git('commit', '-q', '-m', 'c', '--allow-empty'); return git('rev-parse', 'HEAD').trim(); };
  return { dir, git, write, commit };
}

const byPath = (result) => Object.fromEntries(result.candidates.map((c) => [c.path, c]));
const reasons = (result) => result.gaps.map((g) => g.reason);

test('addedLines is a line-multiset difference with trailing CR stripped', () => {
  assert.deepEqual(addedLines('a\nb\n', 'b\na\n'), []);
  assert.deepEqual(addedLines('x \n', 'x \nx \n'), ['x ']);
  assert.deepEqual(addedLines('a\r\nb\r\n', 'a\nb\nc\r\n'), ['c']);
  assert.deepEqual(addedLines('', 'one'), ['one']);
});

test('staged: HEAD to index only, ignoring unstaged content; unborn HEAD uses empty tree', async (t) => {
  const r = repo(t);
  r.write('src/a.txt', 'old \n');
  r.git('add', '-A');
  const unborn = await captureDiff({ cwd: r.dir, scopePath: 'src', staged: true });
  assert.deepEqual(unborn.gaps, []);
  assert.equal(byPath(unborn)['src/a.txt'].before, '');
  assert.deepEqual(byPath(unborn)['src/a.txt'].added, ['old ']);

  r.commit();
  r.write('src/a.txt', 'old \nstaged \n');
  r.git('add', '-A');
  r.write('src/a.txt', 'fixed\n');
  const result = await captureDiff({ cwd: r.dir, scopePath: 'src', staged: true });
  const c = byPath(result)['src/a.txt'];
  assert.equal(c.before, 'old \n');
  assert.equal(c.after, 'old \nstaged \n');
  assert.deepEqual(c.added, ['staged ']);
});

test('base to HEAD: renames within scope, entry into scope as creation, sibling prefixes, deletions, symlinks, binary', async (t) => {
  const r = repo(t);
  const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n') + '\n';
  r.write('src/old.js', body);
  r.write('out/in.js', body + 'x\n');
  r.write('src/gone.txt', 'bye\n');
  r.write('src/bin.dat', 'ok\n');
  const base = r.commit();
  renameSync(join(r.dir, 'src/old.js'), join(r.dir, 'src/new.js'));
  r.write('src/new.js', body + 'added\n');
  mkdirSync(join(r.dir, 'src/sub'));
  renameSync(join(r.dir, 'out/in.js'), join(r.dir, 'src/sub/in.js'));
  unlinkSync(join(r.dir, 'src/gone.txt'));
  r.write('src/bin.dat', Buffer.from([1, 0, 2]));
  r.write('srcx/sibling.txt', 'nope \n');
  symlinkSync('new.js', join(r.dir, 'src/link.js'));
  r.write('src/weird name\tü.txt', 'odd\n');
  r.commit();

  const result = await captureDiff({ cwd: r.dir, scopePath: 'src/', base });
  assert.deepEqual(result.gaps, []);
  const c = byPath(result);
  assert.deepEqual(Object.keys(c).sort(), ['src/new.js', 'src/sub/in.js', 'src/weird name\tü.txt']);
  assert.equal(c['src/new.js'].oldPath, 'src/old.js');
  assert.equal(c['src/new.js'].before, body);
  assert.deepEqual(c['src/new.js'].added, ['added']);
  assert.equal(c['src/sub/in.js'].before, '');
  assert.equal(c['src/sub/in.js'].status, 'A');
  assert.equal(c['src/sub/in.js'].added.length, 21);

  const exact = await captureDiff({ cwd: r.dir, scopePath: 'src/new.js', base });
  assert.deepEqual(Object.keys(byPath(exact)), ['src/new.js']);
});

test('binary predecessor counts as absent', async (t) => {
  const r = repo(t);
  r.write('f.txt', Buffer.from([0, 1]));
  const base = r.commit();
  r.write('f.txt', 'text\n');
  r.commit();
  const c = byPath(await captureDiff({ cwd: r.dir, scopePath: 'f.txt', base }))['f.txt'];
  assert.equal(c.before, '');
  assert.deepEqual(c.added, ['text']);
});

test('missing, unknown, invalid and all-zero base are gaps, never throws', async (t) => {
  const r = repo(t);
  r.write('a', '1\n');
  r.commit();
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'a' })), ['base-missing']);
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'a', base: 'f'.repeat(40) })), ['base-missing']);
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'a', base: '--output=/tmp/x' })), ['base-invalid']);
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'a', base: 'HEAD' })), ['base-invalid']);
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'a', base: '0'.repeat(40) })), ['base-zero']);
  const blob = r.git('hash-object', 'a').trim();
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'a', base: blob })), ['base-missing']);
  await assert.rejects(captureDiff({ cwd: r.dir, scopePath: '../x', staged: true }), TypeError);
});

test('unmerged index entry is a gap while other staged files still count', async (t) => {
  const r = repo(t);
  r.write('s/c.txt', 'base\n');
  r.commit();
  r.git('checkout', '-q', '-b', 'other');
  r.write('s/c.txt', 'other\n');
  r.commit();
  r.git('checkout', '-q', 'main');
  r.write('s/c.txt', 'main\n');
  r.commit();
  try { r.git('merge', '-q', 'other'); } catch { /* conflict expected */ }
  r.write('s/ok.txt', 'new \n');
  r.git('add', 's/ok.txt');
  const result = await captureDiff({ cwd: r.dir, scopePath: 's', staged: true });
  assert.ok(result.gaps.some((g) => g.reason === 'unmerged' && g.path === 's/c.txt'));
  assert.deepEqual(byPath(result)['s/ok.txt'].added, ['new ']);
});

test('injected read failures and timeouts keep independent complete pairs', async (t) => {
  const r = repo(t);
  r.write('d/a.txt', 'a\n');
  r.write('d/b.txt', 'b\n');
  const base = r.commit();
  r.write('d/a.txt', 'a\nA \n');
  r.write('d/b.txt', 'b\nB \n');
  r.commit();
  const badOid = r.git('rev-parse', 'HEAD:d/a.txt').trim();
  const runner = (args, opts) => (args[0] === 'cat-file' && args.includes(badOid)
    ? Promise.resolve({ ok: false, stdout: Buffer.alloc(0), truncated: false, reason: 'git-failed' })
    : runGit(args, opts));
  const result = await captureDiff({ cwd: r.dir, scopePath: 'd', base, runner });
  assert.deepEqual(result.gaps, [{ reason: 'read-failed', path: 'd/a.txt' }]);
  assert.deepEqual(Object.keys(byPath(result)), ['d/b.txt']);

  const slow = (args, opts) => (args[0] === 'diff-tree'
    ? Promise.resolve({ ok: false, stdout: Buffer.alloc(0), truncated: false, reason: 'timeout' })
    : runGit(args, opts));
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'd', base, runner: slow })), ['timeout']);

  const garbled = (args, opts) => (args[0] === 'diff-tree'
    ? Promise.resolve({ ok: true, stdout: Buffer.from('not a record\0x\0'), truncated: false })
    : runGit(args, opts));
  assert.deepEqual(reasons(await captureDiff({ cwd: r.dir, scopePath: 'd', base, runner: garbled })), ['malformed-record']);
});

test('real timeout limit kills the call', async (t) => {
  const r = repo(t);
  // Keep Git waiting on a real ref lock so a fast command cannot beat the timer.
  const head = r.commit();
  r.write('.git/refs/heads/busy.lock', '');
  const res = await runGit(['-c', 'core.filesRefLockTimeout=5000', 'update-ref', 'refs/heads/busy', head], {
    cwd: r.dir, limits: { ...LIMITS, timeoutMs: 50 },
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'timeout');
});

test('argv limit at and over threshold', async (t) => {
  const r = repo(t);
  const args = ['--version'];
  const size = argvBytes(args);
  assert.equal(size, 'git\0--version\0'.length);
  assert.equal((await runGit(args, { cwd: r.dir, limits: { ...LIMITS, argvBytes: size } })).ok, true);
  const over = await runGit(args, { cwd: r.dir, limits: { ...LIMITS, argvBytes: size - 1 } });
  assert.equal(over.reason, 'argv-limit');
});

async function manyFiles(t, n) {
  const r = repo(t);
  r.write('keep', 'k\n');
  const base = r.commit();
  for (let i = 0; i < n; i += 1) r.write(`m/f${String(i).padStart(3, '0')}.txt`, `v${i} \n`);
  r.commit();
  return { r, base };
}

test('record limit counts raw records: 256 at threshold, 257 over keeps the first 256', async (t) => {
  const at = await manyFiles(t, 256);
  const ok = await captureDiff({ cwd: at.r.dir, scopePath: 'm', base: at.base });
  assert.deepEqual(ok.gaps, []);
  assert.equal(ok.candidates.length, 256);

  const over = await manyFiles(t, 257);
  const res = await captureDiff({ cwd: over.r.dir, scopePath: 'm', base: over.base });
  assert.deepEqual(reasons(res), ['record-limit']);
  assert.equal(res.candidates.length, 256);

  // Out-of-scope records still consume the raw cap.
  over.r.write('m/zzz.txt', 'last\n');
  over.r.commit();
  const narrow = await captureDiff({ cwd: over.r.dir, scopePath: 'm/zzz.txt', base: over.base });
  assert.deepEqual(reasons(narrow), ['record-limit']);
  assert.equal(narrow.candidates.length, 0);
});

test('output limit at and over threshold preserves complete records', async (t) => {
  const { r, base } = await manyFiles(t, 3);
  const full = await runGit(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', base, 'HEAD'], { cwd: r.dir });
  const len = full.stdout.length;
  const at = await captureDiff({ cwd: r.dir, scopePath: 'm', base, limits: { outputBytes: len } });
  assert.deepEqual(at.gaps, []);
  assert.equal(at.candidates.length, 3);
  const over = await captureDiff({ cwd: r.dir, scopePath: 'm', base, limits: { outputBytes: len - 1 } });
  assert.deepEqual(reasons(over), ['output-limit']);
  assert.equal(over.candidates.length, 2);
  const parsed = parseRawRecords(full.stdout.subarray(0, len - 1), { truncated: true });
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.malformed, false);
});

test('per-blob output limit and total blob budget at and over threshold', async (t) => {
  const r = repo(t);
  r.write('b/1.txt', '');
  r.write('b/2.txt', '');
  const base = r.commit();
  r.write('b/1.txt', 'x'.repeat(100));
  r.write('b/2.txt', 'y'.repeat(100));
  r.commit();
  const diffLen = (await runGit(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', base, 'HEAD'], { cwd: r.dir })).stdout.length;
  // Blob reads also return a short size line, so the output cap stays above that.
  const big = Math.max(diffLen, 100);
  const atBlob = await captureDiff({ cwd: r.dir, scopePath: 'b', base, limits: { outputBytes: big } });
  assert.equal(atBlob.candidates.length, 2);

  const atBudget = await captureDiff({ cwd: r.dir, scopePath: 'b', base, limits: { blobBytes: 200 } });
  assert.deepEqual(atBudget.gaps, []);
  assert.equal(atBudget.candidates.length, 2);
  const overBudget = await captureDiff({ cwd: r.dir, scopePath: 'b', base, limits: { blobBytes: 199 } });
  assert.deepEqual(overBudget.gaps, [{ reason: 'blob-limit', path: 'b/2.txt' }]);
  assert.deepEqual(Object.keys(byPath(overBudget)), ['b/1.txt']);

  r.write('b/1.txt', 'x'.repeat(diffLen + 50));
  r.commit();
  const overBlob = await captureDiff({ cwd: r.dir, scopePath: 'b', base, limits: { outputBytes: diffLen + 49 } });
  assert.deepEqual(overBlob.gaps, [{ reason: 'output-limit', path: 'b/1.txt' }]);
  assert.deepEqual(Object.keys(byPath(overBlob)), ['b/2.txt']);
});
