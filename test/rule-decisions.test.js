import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CANONICAL_ROLE_TOKENS as roles } from '../bin/agent-orchestrator.js';
import { buildDrafts } from '../bin/learning.js';
import { decide, listLedger } from '../bin/learning-ledger.js';
import { enforceRule, observeRule } from '../bin/rule-decisions.js';
import { readProjection } from '../bin/rule-projection.js';

const UID = 4242;
const base = {
  source: 'add-a', ref: 'r1', kind: 'review', topic: 'hook-writes', role: 'Implementer',
  path: 'bin/hooks', rule: 'Avoid writes in hooks.', example: 'Report reads only.', reason: 'Hooks run often.', benefit: 'No side effects.',
};
const pair = (extra = {}) => [{ ...base, ...extra }, { ...base, ...extra, source: 'add-b', ref: 'r2' }];
const sample = (extra = {}) => ({ complete: true, eligibleFiles: 1, findings: 2, ...extra });
const PEER = { digest: 'e'.repeat(64), path: 'lib', check: 'private-import-v1', mode: 'enforce', files: 3, findings: 0 };

// Ledger dir (0700) and rules dir (0755) owned by UID under fake root-owned ancestors.
function fixture(t, { hooks = {} } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'rule-decisions-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'ledger');
  const rulesRoot = join(tmp, 'rules');
  const dir = join(root, 'demo');
  const rulesDir = join(rulesRoot, 'demo');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  mkdirSync(rulesDir, { recursive: true });
  chmodSync(rulesDir, 0o755);
  const workspace = join(tmp, 'workspace');
  mkdirSync(join(workspace, 'openspec'), { recursive: true });
  const fs = {
    ...realFs,
    lstatSync(path, opts) {
      const info = realFs.lstatSync(path, opts);
      if (!info) return info;
      const fake = Object.create(info);
      for (const owned of [dir, rulesDir]) if (path === owned || path.startsWith(owned + '/')) return Object.assign(fake, { uid: UID });
      if (path === tmp || tmp.startsWith(path === '/' ? '/' : path + '/') || path === root || path === rulesRoot) {
        return Object.assign(fake, { uid: 0, mode: info.mode & ~0o022 });
      }
      return info;
    },
    ...hooks,
  };
  const ledger = { root, rulesRoot, fs, uid: UID, platform: 'linux' };
  const inputs = (incidents) => writeFileSync(join(workspace, 'openspec', 'learning.json'), JSON.stringify({ version: 1, incidents }));
  let clock = 0;
  const run = (action, digest, extra = {}) => decide(action, digest, 'Reviewed.', [], {
    project: 'demo', projectRoot: workspace, roles, now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)), ...ledger, ...extra,
  });
  const rules = () => readProjection('demo', { root: rulesRoot, fs });
  const putRules = (bindings) => {
    const file = join(rulesDir, 'rules.json');
    writeFileSync(file, JSON.stringify({ version: 1, project: 'demo', bindings }));
    chmodSync(file, 0o644);
  };
  const approve = (incidents = pair()) => {
    inputs(incidents);
    const [draft] = buildDrafts(incidents);
    assert.equal(run('approve', draft.digest).ok, true);
    return draft;
  };
  return { tmp, dir, rulesDir, ledger, run, rules, putRules, approve, inputs, history: () => readdirSync(dir).sort() };
}

test('observe binds an active digest to its draft scope path with sample counts, then enforce promotes', (t) => {
  const f = fixture(t);
  const draft = f.approve();
  const observed = observeRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample() }, f.ledger);
  const binding = { digest: draft.digest, path: 'bin/hooks', check: 'trailing-space-v1', mode: 'observe', files: 1, findings: 2 };
  assert.deepEqual(observed, { ok: true, binding });
  assert.deepEqual(f.rules().projection.bindings, [binding]);
  assert.match(observeRule({ project: 'demo', digest: draft.digest, check: 'private-import-v1', sample: sample() }, f.ledger).error, /already bound/);
  assert.match(enforceRule({ project: 'demo', digest: draft.digest, check: 'private-import-v1' }, f.ledger).error, /no matching observed binding/);
  assert.deepEqual(enforceRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1' }, f.ledger), { ok: true, binding: { ...binding, mode: 'enforce' } });
  assert.deepEqual(f.rules().projection.bindings, [{ ...binding, mode: 'enforce' }]);
  assert.match(enforceRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1' }, f.ledger).error, /no matching observed binding/);
  assert.deepEqual(f.history(), ['000001.json']);
});

test('approval alone cannot enforce, and observe preserves peers', (t) => {
  const f = fixture(t);
  f.putRules([PEER]);
  const draft = f.approve();
  assert.match(enforceRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1' }, f.ledger).error, /no matching observed binding/);
  assert.equal(observeRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample({ findings: 0 }) }, f.ledger).ok, true);
  assert.deepEqual(f.rules().projection.bindings.map((b) => b.digest), [PEER.digest, draft.digest]);
});

test('empty, incomplete and malformed samples and unknown checks are refused without writes', (t) => {
  const f = fixture(t);
  const draft = f.approve();
  const call = (extra) => observeRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample(), ...extra }, f.ledger);
  for (const bad of [sample({ eligibleFiles: 0 }), sample({ complete: false }), sample({ findings: -1 }), sample({ eligibleFiles: 1.5 }), null, undefined]) {
    assert.match(call({ sample: bad }).error, /complete sample with eligible files/);
  }
  for (const check of ['unknown-v1', 'constructor', '__proto__', '', undefined]) assert.match(call({ check }).error, /not registered/);
  assert.match(observeRule({ project: 'demo', digest: draft.digest, check: 'custom-v1', sample: sample() }, { ...f.ledger, checks: ['trailing-space-v1'] }).error, /not registered/);
  assert.match(call({ digest: 'xyz' }).error, /64 lowercase hex/);
  assert.deepEqual(f.rules(), { ok: true, absent: true });
});

test('agent accounts and stale or inactive digests are refused', (t) => {
  const f = fixture(t);
  const draft = f.approve();
  const args = { project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample() };
  assert.match(observeRule(args, { ...f.ledger, uid: UID + 1 }).error, /not owned by this account/);
  assert.match(observeRule(args, { ...f.ledger, uid: 0 }).error, /non-root/);
  assert.match(enforceRule(args, { ...f.ledger, uid: UID + 1 }).error, /not owned by this account/);
  assert.match(observeRule({ ...args, digest: 'c'.repeat(64) }, f.ledger).error, /not active advice/);
  assert.equal(f.run('disable', draft.digest).ok, true);
  assert.match(observeRule(args, f.ledger).error, /not active advice/);
  assert.deepEqual(f.rules(), { ok: true, absent: true });
});

test('observed pair becomes stale once its digest is disabled', (t) => {
  const f = fixture(t);
  const draft = f.approve();
  assert.equal(observeRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample() }, f.ledger).ok, true);
  assert.equal(f.run('disable', draft.digest).ok, true);
  assert.deepEqual(f.rules().projection.bindings, []);
  assert.match(enforceRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1' }, f.ledger).error, /not active advice/);
});

test('lock contention refuses observation and promotion', (t) => {
  const f = fixture(t);
  const draft = f.approve();
  writeFileSync(join(f.dir, '.lock'), '');
  const args = { project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample() };
  assert.match(observeRule(args, f.ledger).error, /locked by another decision/);
  assert.match(enforceRule(args, f.ledger).error, /locked by another decision/);
  assert.deepEqual(f.rules(), { ok: true, absent: true });
  rmSync(join(f.dir, '.lock'));
  assert.equal(observeRule(args, f.ledger).ok, true);
  assert.deepEqual(readdirSync(f.dir).sort(), ['000001.json']);
});

test('unsafe projection and failed projection writes refuse without partial state', (t) => {
  const f = fixture(t);
  const draft = f.approve();
  chmodSync(f.rulesDir, 0o775);
  const args = { project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample() };
  assert.match(observeRule(args, f.ledger).error, /mode 0755/);
  chmodSync(f.rulesDir, 0o755);
  const g = fixture(t, { hooks: { renameSync: (from, to) => { if (to.endsWith('rules.json')) throw new Error('boom'); return realFs.renameSync(from, to); } } });
  const other = g.approve();
  assert.match(observeRule({ ...args, digest: other.digest }, g.ledger).error, /write failed/);
  assert.deepEqual(g.rules(), { ok: true, absent: true });
  assert.deepEqual(readdirSync(g.rulesDir), []);
});

test('ledger listing is unchanged by rule decisions', (t) => {
  const f = fixture(t);
  const draft = f.approve();
  const before = listLedger('demo', f.ledger);
  observeRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1', sample: sample() }, f.ledger);
  enforceRule({ project: 'demo', digest: draft.digest, check: 'trailing-space-v1' }, f.ledger);
  assert.deepEqual(listLedger('demo', f.ledger), before);
  assert.equal(JSON.parse(readFileSync(join(f.dir, '000001.json'), 'utf8')).action, 'approve');
});
