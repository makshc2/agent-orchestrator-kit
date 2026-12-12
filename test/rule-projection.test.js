import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PROJECTION_ROOT, readProjection, retireBinding, writeProjection } from '../bin/rule-projection.js';

const OWNER = 4242;
const D1 = 'a'.repeat(64);
const D2 = 'b'.repeat(64);
const bind = (digest, extra = {}) => ({ digest, path: 'bin/hooks', check: 'trailing-space-v1', mode: 'observe', files: 1, findings: 2, ...extra });
const doc = (bindings = [bind(D1)]) => ({ version: 1, project: 'demo', bindings });

// Real files in a temp dir; lstat is faked so temp ancestors look root-owned and the project tree looks owned by `owner`.
function fixture(t, { owner = OWNER, overrides = {}, provision = true, hooks = {} } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'rules-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'rules');
  const dir = join(root, 'demo');
  const file = join(dir, 'rules.json');
  if (provision) {
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o755);
  }
  const fs = {
    ...realFs,
    lstatSync(path, opts) {
      const info = realFs.lstatSync(path, opts);
      if (!info) return info;
      const fake = Object.create(info);
      if (overrides[path]) return Object.assign(fake, overrides[path]);
      if (path === dir || path.startsWith(dir + '/')) return Object.assign(fake, { uid: owner });
      if (root === path || root.startsWith(path === '/' ? '/' : path + '/')) return Object.assign(fake, { uid: 0, mode: info.mode & ~0o022 });
      return info;
    },
    ...hooks,
  };
  const opts = { root, fs, uid: OWNER };
  const put = (body, mode = 0o644) => {
    writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
    chmodSync(file, mode);
  };
  return { tmp, root, dir, file, fs, opts, put, files: () => readdirSync(dir).sort() };
}

test('projection root is fixed and writes roundtrip atomically with mode 0644', (t) => {
  assert.equal(PROJECTION_ROOT, '/var/lib/agent-orchestrator-rules');
  const f = fixture(t);
  assert.deepEqual(readProjection('demo', f.opts), { ok: true, absent: true });
  assert.deepEqual(writeProjection('demo', doc(), f.opts), { ok: true });
  assert.deepEqual(f.files(), ['rules.json']);
  assert.equal(realFs.statSync(f.file).mode & 0o777, 0o644);
  assert.deepEqual(readProjection('demo', f.opts), { ok: true, projection: doc() });
  assert.deepEqual(writeProjection('demo', doc([bind(D1), bind(D2, { mode: 'enforce', check: 'private-import-v1', findings: 0 })]), f.opts), { ok: true });
  assert.equal(readProjection('demo', f.opts).projection.bindings.length, 2);
});

test('absent root or project directory reads as absent; writes require provisioning', (t) => {
  const f = fixture(t, { provision: false });
  assert.deepEqual(readProjection('demo', f.opts), { ok: true, absent: true });
  assert.match(writeProjection('demo', doc(), f.opts).error, /not provisioned/);
  mkdirSync(f.root);
  assert.deepEqual(readProjection('demo', f.opts), { ok: true, absent: true });
});

test('unsafe ownership and modes are refused', (t) => {
  const cases = [
    [(f) => ({ [f.root]: { uid: 1000 } }), /not owned by root/],
    [(f) => ({ [f.tmp]: { uid: 0, mode: 0o40777 } }), /writable by group or others/],
    [(f) => ({ [f.dir]: { uid: 0 } }), /non-root maintainer/],
    [(f) => ({ [f.dir]: { uid: OWNER, mode: 0o40775 } }), /mode 0755/],
    [(f) => ({ [f.dir]: { uid: OWNER, mode: 0o40700 } }), /mode 0755/],
  ];
  for (const [make, error] of cases) {
    const overrides = {};
    const f = fixture(t, { overrides });
    f.put(doc());
    Object.assign(overrides, make(f));
    assert.match(readProjection('demo', f.opts).error, error);
    assert.match(writeProjection('demo', doc([]), f.opts).error, error);
    assert.deepEqual(JSON.parse(readFileSync(f.file, 'utf8')), doc());
  }
  const loose = fixture(t);
  loose.put(doc(), 0o664);
  assert.match(readProjection('demo', loose.opts).error, /mode 0644/);
  const foreign = fixture(t, { overrides: {} });
  foreign.put(doc());
  const fake = fixture(t, { overrides: { } });
  fake.put(doc());
  const other = { ...fake.fs, lstatSync: (p, o) => (p === fake.file ? Object.assign(Object.create(realFs.lstatSync(p, o)), { uid: OWNER + 1, mode: 0o100644 }) : fake.fs.lstatSync(p, o)) };
  assert.match(readProjection('demo', { ...fake.opts, fs: other }).error, /owner does not match/);
  assert.match(writeProjection('demo', doc(), { ...foreign.opts, uid: OWNER + 1 }).error, /not owned by this account/);
  assert.match(writeProjection('demo', doc(), { ...foreign.opts, uid: 0 }).error, /non-root/);
});

test('traversal and malformed slugs never build a path', (t) => {
  const f = fixture(t);
  for (const project of ['../demo', 'Demo', 'a/b', '', '..', '-x']) {
    assert.deepEqual(readProjection(project, f.opts), { ok: false, error: 'rule project must be a lowercase slug' });
    assert.equal(writeProjection(project, { ...doc(), project }, f.opts).ok, false);
  }
  f.put(doc([bind(D1, { path: '../etc' })]));
  assert.match(readProjection('demo', f.opts).error, /invalid/);
});

test('symlinks and hard links are refused', (t) => {
  const linked = fixture(t);
  writeFileSync(join(linked.tmp, 'elsewhere.json'), JSON.stringify(doc()));
  chmodSync(join(linked.tmp, 'elsewhere.json'), 0o644);
  symlinkSync(join(linked.tmp, 'elsewhere.json'), linked.file);
  assert.match(readProjection('demo', linked.opts).error, /not a regular file/);
  const hard = fixture(t);
  hard.put(doc());
  linkSync(hard.file, join(hard.tmp, 'second.json'));
  assert.match(readProjection('demo', hard.opts).error, /single link/);
  assert.match(writeProjection('demo', doc([]), hard.opts).error, /single link/);
  const dirLink = fixture(t, { provision: false });
  mkdirSync(join(dirLink.tmp, 'real'), { mode: 0o755 });
  mkdirSync(dirLink.root);
  symlinkSync(join(dirLink.tmp, 'real'), dirLink.dir);
  assert.match(readProjection('demo', dirLink.opts).error, /not a directory/);
});

test('schema: unknown fields, wrong project, invalid or duplicate bindings', (t) => {
  const bad = [
    '{not json',
    { ...doc(), extra: 1 },
    { ...doc(), version: 2 },
    { ...doc(), project: 'other' },
    doc([{ ...bind(D1), extra: true }]),
    doc([bind('x')]),
    doc([bind(D1, { check: 'unknown-v1' })]),
    doc([bind(D1, { check: 'constructor' })]),
    doc([bind(D1, { mode: 'block' })]),
    doc([bind(D1, { files: 0 })]),
    doc([bind(D1, { findings: -1 })]),
    doc([bind(D1, { findings: 1.5 })]),
    doc([bind(D1, { path: '/abs' })]),
    doc([bind(D1, { path: 'a//b' })]),
    doc([bind(D1), bind(D1, { path: 'lib' })]),
    { version: 1, project: 'demo' },
  ];
  for (const body of bad) {
    const f = fixture(t);
    f.put(body);
    assert.match(readProjection('demo', f.opts).error, /invalid|not valid JSON/);
    if (typeof body !== 'string') assert.match(writeProjection('demo', body, f.opts).error, /invalid/);
  }
});

test('oversized projections are refused', (t) => {
  const f = fixture(t);
  f.put(' '.repeat(64 * 1024) + JSON.stringify(doc()));
  assert.match(readProjection('demo', f.opts).error, /64 KiB/);
  const g = fixture(t);
  const many = Array.from({ length: 400 }, (_, i) => bind(i.toString(16).padStart(64, '0'), { path: 'bin/' + 'x'.repeat(100) }));
  assert.match(writeProjection('demo', doc(many), g.opts).error, /64 KiB/);
  assert.deepEqual(g.files(), []);
});

test('atomic failure keeps the previous file and leaves no temp file', (t) => {
  for (const hook of ['renameSync', 'writeSync', 'fsyncSync']) {
    const f = fixture(t, { hooks: { [hook]: () => { throw new Error('boom'); } } });
    f.put(doc());
    assert.deepEqual(writeProjection('demo', doc([]), f.opts), { ok: false, error: 'rule projection write failed' });
    assert.deepEqual(f.files(), ['rules.json']);
    assert.deepEqual(JSON.parse(readFileSync(f.file, 'utf8')), doc());
  }
});

test('retirement removes only the digest and tolerates absence', (t) => {
  const f = fixture(t);
  assert.deepEqual(retireBinding('demo', D1, f.opts), { ok: true, removed: false });
  f.put(doc([bind(D1), bind(D2)]));
  assert.deepEqual(retireBinding('demo', 'c'.repeat(64), f.opts), { ok: true, removed: false });
  assert.deepEqual(retireBinding('demo', D1, f.opts), { ok: true, removed: true });
  assert.deepEqual(readProjection('demo', f.opts).projection, doc([bind(D2)]));
  const broken = fixture(t, { hooks: { renameSync: () => { throw new Error('boom'); } } });
  broken.put(doc());
  assert.equal(retireBinding('demo', D1, broken.opts).ok, false);
});
