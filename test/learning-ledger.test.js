import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as realFs from 'node:fs';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CANONICAL_ROLE_TOKENS as roles } from '../bin/agent-orchestrator.js';
import { buildDrafts, scanLearning } from '../bin/learning.js';
import { LEDGER_ROOT, decide, listLedger, protectedState } from '../bin/learning-ledger.js';
import { readProjection } from '../bin/rule-projection.js';

const UID = 4242;
const base = {
  source: 'add-a', ref: 'r1', kind: 'review', topic: 'hook-writes', role: 'Implementer',
  path: 'bin/hooks', rule: 'Avoid writes in hooks.', example: 'Report reads only.', reason: 'Hooks run often.', benefit: 'No side effects.',
};
const pair = (extra = {}) => [{ ...base, ...extra }, { ...base, ...extra, source: 'add-b', ref: 'r2' }];
const lesson = { id: 'hook-lesson', source: 'add-a', kind: 'lesson', status: 'confirmed', roles: ['Implementer'], paths: ['bin'], text: 'Other advice.' };

// Real files in a temp dir; lstat is faked so the temp ancestors look root-owned and the project dir looks owned by `owner`.
function fixture(t, { owner = UID, rootUid = 0, rootMode = null, overrides = {}, hooks = {} } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'ledger-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'ledger');
  const dir = join(root, 'demo');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  const rulesRoot = join(tmp, 'rules');
  const rulesDir = join(rulesRoot, 'demo');
  const workspace = join(tmp, 'workspace');
  mkdirSync(join(workspace, 'openspec'), { recursive: true });
  const fs = {
    ...realFs,
    lstatSync(path, opts) {
      const info = realFs.lstatSync(path, opts);
      if (!info) return info;
      const fake = Object.create(info);
      if (overrides[path]) return Object.assign(fake, overrides[path]);
      if (path === dir) return Object.assign(fake, { uid: owner });
      if (path === rulesDir || path.startsWith(rulesDir + '/')) return Object.assign(fake, { uid: owner });
      if (path === rulesRoot) return Object.assign(fake, { uid: 0, mode: info.mode & ~0o022 });
      if (root === path || root.startsWith(path === '/' ? '/' : path + '/')) {
        return Object.assign(fake, { uid: path === root ? rootUid : 0, mode: path === root && rootMode !== null ? rootMode : info.mode & ~0o022 });
      }
      return info;
    },
    ...hooks,
  };
  const ledger = { root, rulesRoot, fs, uid: UID, platform: 'linux' };
  let clock = 0;
  const inputs = (incidents, entries) => {
    mkdirSync(join(workspace, 'openspec'), { recursive: true });
    writeFileSync(join(workspace, 'openspec', 'learning.json'), JSON.stringify({ version: 1, incidents }));
    if (entries) writeFileSync(join(workspace, 'openspec', 'knowledge.json'), JSON.stringify({ version: 1, entries }));
  };
  const run = (action, digest, reason = 'Reviewed.', acks = [], extra = {}) => decide(action, digest, reason, acks, {
    project: 'demo', projectRoot: workspace, roles, now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)), ...ledger, ...extra,
  });
  const putRules = (bindings, mode = 0o755) => {
    mkdirSync(rulesDir, { recursive: true });
    chmodSync(rulesDir, mode);
    writeFileSync(join(rulesDir, 'rules.json'), JSON.stringify({ version: 1, project: 'demo', bindings }));
    chmodSync(join(rulesDir, 'rules.json'), 0o644);
  };
  const rules = () => readProjection('demo', { root: rulesRoot, fs });
  return { tmp, root, dir, rulesDir, fs, ledger, workspace, inputs, run, putRules, rules, files: () => readdirSync(dir).sort() };
}

test('authorized append writes a numbered event with full draft and metadata', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [draft] = buildDrafts(pair());
  const result = f.run('approve', draft.digest, 'Looks right.');
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(f.files(), ['000001.json']);
  const event = JSON.parse(readFileSync(join(f.dir, '000001.json'), 'utf8'));
  assert.deepEqual(event, {
    seq: 1, action: 'approve', digest: draft.digest, draft, uid: UID, time: '2026-01-01T00:00:00.000Z', rationale: 'Looks right.', acknowledgements: [],
  });
  assert.deepEqual(protectedState('demo', f.ledger), { ok: true, active: [draft], decided: [draft.digest] });
});

test('rejects unsafe slugs, platforms, accounts, ownership and permissions', (t) => {
  const f = fixture(t);
  for (const project of ['../x', 'Demo', 'a/b', '', '..']) {
    assert.deepEqual(listLedger(project, f.ledger), { ok: false, error: 'learning project must be a lowercase slug' });
  }
  assert.match(listLedger('demo', { ...f.ledger, platform: 'win32' }).error, /unsupported/);
  assert.match(listLedger('demo', { ...f.ledger, uid: 0 }).error, /non-root/);
  assert.match(listLedger('demo', { ...f.ledger, uid: UID + 1 }).error, /not owned by this account/);
  assert.match(listLedger('other', f.ledger).error, /not provisioned/);
  assert.match(listLedger('demo', fixture(t, { rootUid: 1000 }).ledger).error, /not owned by root/);
  assert.match(listLedger('demo', fixture(t, { rootMode: 0o40777 }).ledger).error, /writable by group or others/);
  const loose = fixture(t);
  chmodSync(loose.dir, 0o750);
  assert.match(listLedger('demo', loose.ledger).error, /mode 0700/);
  const linked = fixture(t);
  rmSync(linked.dir, { recursive: true });
  mkdirSync(join(linked.tmp, 'elsewhere'), { mode: 0o700 });
  symlinkSync(join(linked.tmp, 'elsewhere'), linked.dir);
  assert.match(listLedger('demo', linked.ledger).error, /not a directory/);
});

test('a private ancestor owned by a non-root account blocks reads and writes', (t) => {
  const overrides = {};
  const f = fixture(t, { overrides });
  overrides[f.tmp] = { uid: UID, mode: 0o40700 };
  f.inputs(pair());
  const [draft] = buildDrafts(pair());
  assert.match(listLedger('demo', f.ledger).error, /not owned by root/);
  assert.match(f.run('approve', draft.digest).error, /not owned by root/);
  assert.deepEqual(f.files(), []);
});

test('rehashing malformed snapshots cannot make them valid history', (t) => {
  const f = fixture(t);
  const incidents = pair({ kind: 'check', fingerprint: 'a'.repeat(64), check: 'read-only' });
  f.inputs(incidents);
  const [draft] = buildDrafts(incidents);
  const { event } = f.run('approve', draft.digest);
  assert.deepEqual(protectedState('demo', f.ledger).active, [draft]);
  const invalid = [
    ...['scope', 'references', 'example', 'reason', 'benefit'].map(field => body => { delete body[field]; }),
    body => { body.key = '0'.repeat(64); },
    body => { body.scope.path = 'bin'; },
    body => { body.extra = true; },
    body => { body.example = ''; },
    body => { body.references.pop(); },
    body => { body.references.push(body.references[0]); },
    body => { body.references.reverse(); },
    body => { body.references[0].fingerprint = 'invalid'; },
    body => { body.references[0].extra = true; },
    body => { body.examples.reverse(); },
    body => { body.examples[1].ref = 'different'; },
    body => { body.examples.pop(); },
    body => { body.examples[0].example = 'Not the first.'; },
    body => { body.examples[1].extra = true; },
    body => { body.version = 3; },
    body => { Object.assign(body, buildDrafts(pair({ role: 'Unknown' }))[0]); },
    body => { Object.assign(body, buildDrafts(pair({ path: '../bin' }))[0]); },
  ];
  for (const mutate of invalid) {
    const body = structuredClone(draft);
    mutate(body);
    delete body.digest;
    const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const file = join(f.dir, '000001.json');
    const raw = JSON.stringify({ ...event, digest, draft: { ...body, digest } });
    writeFileSync(file, raw);
    assert.match(protectedState('demo', f.ledger).error, /event 1 is malformed/);
    assert.match(f.run('disable', digest).error, /event 1 is malformed/);
    assert.equal(readFileSync(file, 'utf8'), raw);
    assert.deepEqual(f.files(), ['000001.json']);
  }
});

test('forged workspace ledgers and HOME overrides confer no authority', (t) => {
  const f = fixture(t);
  const forged = { seq: 1, action: 'approve', digest: 'a'.repeat(64), draft: {}, uid: UID, time: 'x', rationale: 'x', acknowledgements: [] };
  mkdirSync(join(f.workspace, 'demo'), { mode: 0o700 });
  writeFileSync(join(f.workspace, 'demo', '000001.json'), JSON.stringify(forged));
  const saved = { HOME: process.env.HOME, AGENT_ORCHESTRATOR_LEDGER: process.env.AGENT_ORCHESTRATOR_LEDGER };
  process.env.HOME = f.workspace;
  process.env.AGENT_ORCHESTRATOR_LEDGER = f.workspace;
  try {
    assert.equal(LEDGER_ROOT, '/var/lib/agent-orchestrator');
    const { root, ...rest } = f.ledger;
    const fallback = listLedger('demo', rest);
    if (fallback.ok) assert.ok(!fallback.history.some((event) => event.digest === forged.digest));
    assert.equal(listLedger('demo', { ...f.ledger, root: f.workspace }).ok, false);
    assert.deepEqual(listLedger('demo', f.ledger), { ok: true, history: [], active: [], decided: [] });
  } finally {
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

test('lock contention refuses without writing and releases the lock afterwards', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [draft] = buildDrafts(pair());
  writeFileSync(join(f.dir, '.lock'), '');
  assert.deepEqual(f.run('approve', draft.digest), { ok: false, error: 'learning ledger is locked by another decision' });
  assert.deepEqual(f.files(), ['.lock']);
  rmSync(join(f.dir, '.lock'));
  assert.equal(f.run('approve', draft.digest).ok, true);
  assert.deepEqual(f.files(), ['000001.json']);
});

test('corrupted, discontinuous or inconsistent history is refused', (t) => {
  const [draft] = buildDrafts(pair());
  const good = { seq: 1, action: 'approve', digest: draft.digest, draft, uid: UID, time: '2026-01-01T00:00:00.000Z', rationale: 'Ok.', acknowledgements: [] };
  const cases = [
    [{ '000001.json': '{not json' }, /event 1 is malformed/],
    [{ '000002.json': JSON.stringify({ ...good, seq: 2 }) }, /discontinuous/],
    [{ '000001.json': JSON.stringify({ ...good, draft: { ...draft, rule: 'Tampered.' } }) }, /event 1 is malformed/],
    [{ '000001.json': JSON.stringify({ ...good, extra: 1 }) }, /event 1 is malformed/],
    [{ '000001.json': JSON.stringify(good), '000002.json': JSON.stringify({ ...good, seq: 2 }) }, /inconsistent/],
    [{ '000001.json': JSON.stringify({ ...good, action: 'disable' }) }, /inconsistent/],
    [{ 'notes.txt': 'x' }, /unexpected entry/],
  ];
  for (const [files, error] of cases) {
    const f = fixture(t);
    f.inputs(pair());
    for (const [name, body] of Object.entries(files)) writeFileSync(join(f.dir, name), body);
    assert.match(listLedger('demo', f.ledger).error, error);
    const before = f.files();
    assert.match(f.run('reject', draft.digest).error, error);
    assert.deepEqual(f.files(), before);
  }
});

test('stale digests and replays are refused', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [draft] = buildDrafts(pair());
  assert.match(f.run('approve', 'b'.repeat(64)).error, /does not match a current pending draft/);
  assert.equal(f.run('approve', draft.digest).ok, true);
  assert.match(f.run('approve', draft.digest).error, /already decided/);
  assert.match(f.run('reject', draft.digest).error, /already decided/);
  f.inputs(pair({ example: 'Changed example.' }));
  assert.match(f.run('approve', 'c'.repeat(64)).error, /does not match/);
  assert.match(f.run('approve', 'xyz').error, /64 lowercase hex/);
  assert.match(f.run('approve', draft.digest, ' ').error, /safe reason/);
  assert.match(f.run('launch', draft.digest).error, /approve, reject or disable/);
  assert.deepEqual(f.files(), ['000001.json']);
});

test('reject one conflicting draft, then approve its peer', (t) => {
  const f = fixture(t);
  const incidents = [...pair(), ...pair({ rule: 'Allow writes in hooks.', ref: 'r3' }).map((item, i) => ({ ...item, ref: `r${3 + i}` }))];
  f.inputs(incidents);
  const [a, b] = buildDrafts(incidents);
  assert.match(f.run('approve', a.digest).error, /duplicates or conflicts/);
  assert.match(f.run('reject', b.digest, 'No.', ['hook-lesson']).error, /not required/);
  assert.equal(f.run('reject', b.digest, 'Wrong direction.').ok, true);
  assert.equal(f.run('approve', a.digest).ok, true);
  const listed = listLedger('demo', f.ledger);
  assert.deepEqual(listed.history.map((e) => [e.action, e.digest]), [['reject', b.digest], ['approve', a.digest]]);
  assert.deepEqual(listed.active, [a]);
});

test('approval rechecks the registry for duplicates and acknowledgements', (t) => {
  const f = fixture(t);
  const [draft] = buildDrafts(pair());
  f.inputs(pair(), [{ ...lesson, text: 'Avoid  writes in HOOKS.' }]);
  assert.match(f.run('approve', draft.digest).error, /duplicates or conflicts/);
  f.inputs(pair(), [lesson, { ...lesson, id: 'old-lesson', status: 'stale' }]);
  assert.match(f.run('approve', draft.digest).error, /requires acknowledgement/);
  assert.match(f.run('approve', draft.digest, 'Ok.', ['hook-lesson', 'old-lesson']).error, /not required/);
  assert.match(f.run('approve', draft.digest, 'Ok.', ['unknown-id']).error, /not required/);
  writeFileSync(join(f.workspace, 'openspec', 'knowledge.json'), '{broken');
  assert.match(f.run('approve', draft.digest, 'Ok.', ['hook-lesson']).error, /registry is invalid/);
  f.inputs(pair(), [lesson]);
  const result = f.run('approve', draft.digest, 'Ok.', ['hook-lesson']);
  assert.equal(result.ok, true);
  assert.deepEqual(result.event.acknowledgements, ['hook-lesson']);
  assert.deepEqual(f.files(), ['000001.json']);
});

test('a new revision replaces the active advice of the same key', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [v1] = buildDrafts(pair());
  assert.equal(f.run('approve', v1.digest).ok, true);
  f.inputs(pair({ example: 'Second example.' }));
  const [v2] = buildDrafts(pair({ example: 'Second example.' }));
  assert.equal(v2.key, v1.key);
  assert.equal(f.run('approve', v2.digest).ok, true);
  const listed = listLedger('demo', f.ledger);
  assert.deepEqual(listed.active, [v2]);
  assert.deepEqual(listed.history.map((e) => e.draft), [v1, v2]);
  assert.match(f.run('disable', v1.digest).error, /not active/);
});

test('revision lifecycle: approve v1, reject v2, disable v1 after removing inputs, full ordered history', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [v1] = buildDrafts(pair());
  assert.equal(f.run('approve', v1.digest, 'First.').ok, true);
  f.inputs(pair({ example: 'Second example.' }));
  const [v2] = buildDrafts(pair({ example: 'Second example.' }));
  assert.equal(f.run('reject', v2.digest, 'Worse.').ok, true);
  assert.deepEqual(listLedger('demo', f.ledger).active, [v1]);
  rmSync(join(f.workspace, 'openspec'), { recursive: true });
  assert.match(f.run('disable', v1.digest, 'Retired.', ['hook-lesson']).error, /not required/);
  assert.equal(f.run('disable', v1.digest, 'Retired.').ok, true);
  assert.match(f.run('disable', v1.digest, 'Again.').error, /not active/);
  f.inputs(pair());
  assert.match(f.run('approve', v1.digest).error, /already decided/);
  const listed = listLedger('demo', f.ledger);
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.active, []);
  assert.deepEqual(listed.decided, [v1.digest, v2.digest].sort());
  assert.deepEqual(listed.history.map((e) => [e.seq, e.action, e.digest, e.rationale, e.time]), [
    [1, 'approve', v1.digest, 'First.', '2026-01-01T00:00:00.000Z'],
    [2, 'reject', v2.digest, 'Worse.', '2026-01-01T00:00:01.000Z'],
    [3, 'disable', v1.digest, 'Retired.', '2026-01-01T00:00:02.000Z'],
  ]);
  assert.deepEqual(f.files(), ['000001.json', '000002.json', '000003.json']);
});

const binding = (digest, extra = {}) => ({ digest, path: 'bin/hooks', check: 'trailing-space-v1', mode: 'enforce', files: 1, findings: 1, ...extra });
const PEER = binding('e'.repeat(64), { path: 'lib', check: 'private-import-v1', mode: 'observe' });

// Reproduce the old wire format independently, including its two-reference threshold.
function legacy(incidents) {
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const { topic, role, path, rule, example, reason, benefit } = incidents[0];
  const key = hash({ topic, role, path, rule: rule.toLowerCase() });
  const references = incidents.map(({ source, ref, kind }) => ({ source, ref, kind }));
  const body = { key, topic, role, path, rule, example, reason, benefit, scope: { role, path }, references };
  return { ...body, digest: hash(body) };
}

function historicalEvent(draft, seq = 1, action = 'approve', rationale = 'Ok.') {
  return {
    seq, action, digest: draft.digest, draft, uid: UID, time: '2026-01-01T00:00:00.000Z', rationale, acknowledgements: [],
  };
}

test('original v1 approvals, rejections, replacements and disables stay closed across mixed histories', (t) => {
  const f = fixture(t);
  const first = pair();
  const second = pair({ example: 'Replacement.' });
  const declined = pair({ example: 'Rejected.' });
  const sameSource = [base, { ...base, ref: 'r2' }];
  const current = pair({ example: 'Current.' });
  const events = [
    historicalEvent(legacy(first)), historicalEvent(legacy(second), 2),
    historicalEvent(legacy(declined), 3, 'reject'), historicalEvent(legacy(second), 4, 'disable'),
    historicalEvent(legacy(sameSource), 5, 'reject'), historicalEvent(legacy(current), 6),
  ];
  for (const event of events) writeFileSync(join(f.dir, String(event.seq).padStart(6, '0') + '.json'), JSON.stringify(event));
  const state = protectedState('demo', f.ledger);
  assert.deepEqual(state.active, [legacy(current)]);
  f.putRules([binding(legacy(current).digest)]);
  assert.deepEqual(buildDrafts(sameSource), []);
  for (const incidents of [first, second, declined, current, [current[0], { ...current[1], example: 'Only v2 saw this.' }]]) {
    assert.deepEqual(scanLearning(incidents, [], state), []);
    const [revision] = buildDrafts(incidents);
    f.inputs(incidents);
    for (const action of ['approve', 'reject']) assert.match(f.run(action, revision.digest).error, /current pending draft/);
  }
  assert.deepEqual(f.rules().projection.bindings, [binding(legacy(current).digest)]);
  assert.deepEqual(listLedger('demo', f.ledger).history, events);
  const successor = [...current, { ...base, source: 'add-c' }];
  const [{ draft }] = scanLearning(successor, [], state);
  f.inputs(successor);
  assert.equal(f.run('approve', draft.digest).ok, true);
  assert.deepEqual(f.rules().projection.bindings, []);
  const listed = listLedger('demo', f.ledger);
  assert.deepEqual(listed.active, [draft]);
  assert.deepEqual(listed.history.slice(0, 6), events);
  assert.deepEqual(scanLearning(current, [], listed), []);
});

test('complete pretty-printed event including newline must fit 256 KiB before a binding is retired', (t) => {
  const f = fixture(t);
  const limit = 256 * 1024;
  const cases = Array.from({ length: 375 }, (_, i) => ({
    ...base, source: 'change-' + i, ref: 'a'.repeat(64), kind: 'check', check: 'c'.repeat(64),
    fingerprint: 'f'.repeat(64), example: 'x',
  }));
  const size = draft => Buffer.byteLength(JSON.stringify(historicalEvent(draft, 2, 'disable'), null, 2) + '\n');
  let spare = limit - size(buildDrafts(cases)[0]);
  // Keep the first example fixed because it also occurs at the top level.
  for (const item of cases.slice(1)) {
    const add = Math.min(239, spare);
    item.example += 'x'.repeat(add);
    spare -= add;
  }
  const [draft] = buildDrafts(cases);
  assert.equal(size(draft), limit);
  const prior = JSON.stringify(historicalEvent(draft));
  assert.ok(Buffer.byteLength(prior) < limit);
  writeFileSync(join(f.dir, '000001.json'), prior);
  f.putRules([binding(draft.digest)]);
  assert.match(f.run('disable', draft.digest, 'Ok..').error, /exceeds 256 KiB/);
  assert.deepEqual(f.files(), ['000001.json']);
  assert.deepEqual(f.rules().projection.bindings, [binding(draft.digest)]);
  assert.equal(f.run('disable', draft.digest, 'Ok.').ok, true);
  assert.equal(readFileSync(join(f.dir, '000002.json')).length, limit);
  const listed = listLedger('demo', f.ledger);
  assert.deepEqual(listed.active, []);
  assert.equal(listed.history[1].draft.digest, draft.digest);
});

test('disable retires its rule binding first and preserves peers; absent projection is fine', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [draft] = buildDrafts(pair());
  assert.equal(f.run('approve', draft.digest).ok, true);
  f.putRules([binding(draft.digest), PEER]);
  assert.equal(f.run('disable', draft.digest).ok, true);
  assert.deepEqual(f.rules().projection.bindings, [PEER]);
  const g = fixture(t);
  g.inputs(pair());
  assert.equal(g.run('approve', draft.digest).ok, true);
  assert.equal(g.run('disable', draft.digest).ok, true);
  assert.deepEqual(g.rules(), { ok: true, absent: true });
});

test('same-key replacement retires the predecessor binding; other approvals leave bindings alone', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [v1] = buildDrafts(pair());
  f.putRules([PEER]);
  assert.equal(f.run('approve', v1.digest).ok, true);
  assert.deepEqual(f.rules().projection.bindings, [PEER]);
  f.putRules([binding(v1.digest), PEER]);
  f.inputs(pair({ example: 'Second example.' }));
  const [v2] = buildDrafts(pair({ example: 'Second example.' }));
  assert.equal(f.run('reject', v2.digest).ok, true);
  assert.deepEqual(f.rules().projection.bindings, [binding(v1.digest), PEER]);
  f.inputs(pair({ example: 'Third example.' }));
  const [v3] = buildDrafts(pair({ example: 'Third example.' }));
  assert.equal(f.run('approve', v3.digest).ok, true);
  assert.deepEqual(f.rules().projection.bindings, [PEER]);
  assert.deepEqual(listLedger('demo', f.ledger).active, [v3]);
});

test('unsafe projection or failed retirement aborts disable and replacement without a decision', (t) => {
  const f = fixture(t);
  f.inputs(pair());
  const [v1] = buildDrafts(pair());
  assert.equal(f.run('approve', v1.digest).ok, true);
  f.putRules([binding(v1.digest)], 0o775);
  assert.match(f.run('disable', v1.digest).error, /rule binding retirement failed: .*mode 0755/);
  f.inputs(pair({ example: 'Second example.' }));
  const [v2] = buildDrafts(pair({ example: 'Second example.' }));
  assert.match(f.run('approve', v2.digest).error, /rule binding retirement failed/);
  assert.deepEqual(f.files(), ['000001.json']);
  assert.deepEqual(listLedger('demo', f.ledger).active, [v1]);

  const g = fixture(t, { hooks: { renameSync: (from, to) => { if (to.endsWith('rules.json')) throw new Error('boom'); return realFs.renameSync(from, to); } } });
  g.inputs(pair());
  assert.equal(g.run('approve', v1.digest).ok, true);
  g.putRules([binding(v1.digest), PEER]);
  assert.match(g.run('disable', v1.digest).error, /rule binding retirement failed: rule projection write failed/);
  assert.deepEqual(g.files(), ['000001.json']);
  assert.deepEqual(g.rules().projection.bindings, [binding(v1.digest), PEER]);
  assert.deepEqual(listLedger('demo', g.ledger).active, [v1]);
});

test('a failed ledger write after retirement leaves prior advice active and unbound', (t) => {
  let failLedger = false;
  const f = fixture(t, { hooks: { renameSync: (from, to) => { if (failLedger && to.endsWith('.json') && !to.endsWith('rules.json')) throw new Error('boom'); return realFs.renameSync(from, to); } } });
  f.inputs(pair());
  const [v1] = buildDrafts(pair());
  assert.equal(f.run('approve', v1.digest).ok, true);
  f.putRules([binding(v1.digest), PEER]);
  failLedger = true;
  assert.match(f.run('disable', v1.digest).error, /learning ledger write failed/);
  assert.deepEqual(f.rules().projection.bindings, [PEER]);
  assert.deepEqual(listLedger('demo', f.ledger).active, [v1]);
  assert.deepEqual(f.files(), ['000001.json']);
  failLedger = false;
  assert.equal(f.run('disable', v1.digest).ok, true);
});

test('a partial event write cleans up its own temporary file and permits a retry without a second retirement', t => {
  let partial = false;
  const f = fixture(t, { hooks: {
    writeFileSync(fd, data, ...args) {
      if (partial && Buffer.isBuffer(data)) {
        realFs.writeFileSync(fd, data.subarray(0, 32));
        throw Error('PRIVATE write failure');
      }
      realFs.writeFileSync(fd, data, ...args);
    },
  } });
  f.inputs(pair());
  const [draft] = buildDrafts(pair());
  assert.equal(f.run('approve', draft.digest).ok, true);
  f.putRules([binding(draft.digest), PEER]);
  partial = true;
  assert.deepEqual(f.run('disable', draft.digest), { ok: false, error: 'learning ledger write failed' });
  assert.deepEqual(f.files(), ['000001.json']);
  assert.deepEqual(f.rules().projection.bindings, [PEER]);
  assert.deepEqual(listLedger('demo', f.ledger).active, [draft]);
  partial = false;
  assert.equal(f.run('disable', draft.digest).ok, true);
  assert.deepEqual(f.files(), ['000001.json', '000002.json']);
});
