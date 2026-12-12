import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { CANONICAL_ROLE_TOKENS as roles, learningDecide } from '../bin/agent-orchestrator.js';
import { buildDrafts } from '../bin/learning.js';
import { decide } from '../bin/learning-ledger.js';
import { escapeText, rulesCheck, rulesEnforce, rulesObserve } from '../bin/rules.js';

const CLI = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const UID = 4242;
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const base = {
  source: 'add-a', ref: 'r1', kind: 'review', topic: 'hook-writes', role: 'Implementer',
  path: 'src', rule: 'No trailing spaces.', example: 'Trim lines.', reason: 'Noise in diffs.', benefit: 'Clean diffs.',
};
const incidents = [base, { ...base, source: 'add-b', ref: 'r2' }];

// Git repo plus ledger and rules roots; lstat is faked so ancestors look root-owned and project dirs look owned by UID.
function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'rules-cli-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const repo = join(tmp, 'repo');
  const root = join(tmp, 'ledger');
  const rulesRoot = join(tmp, 'rules');
  const dir = join(root, 'demo');
  const rulesDir = join(rulesRoot, 'demo');
  for (const d of [repo, dir, rulesDir]) mkdirSync(d, { recursive: true });
  chmodSync(dir, 0o700);
  chmodSync(rulesDir, 0o755);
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
  };
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  const write = (rel, content) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), content);
  };
  const commit = () => { git('add', '-A'); git('commit', '-q', '-m', 'c', '--allow-empty'); return git('rev-parse', 'HEAD').trim(); };
  const putRules = (bindings) => {
    const file = join(rulesDir, 'rules.json');
    writeFileSync(file, JSON.stringify({ version: 1, project: 'demo', bindings }));
    chmodSync(file, 0o644);
  };
  const ledger = { root, rulesRoot, fs, uid: UID, platform: 'linux' };
  const check = (opts) => rulesCheck({ project: 'demo', ...opts }, { cwd: repo, rulesRoot, fs });
  return { tmp, repo, rulesDir, git, write, commit, putRules, ledger, check };
}

const bind = (digest, path, check, mode) => ({ digest, path, check, mode, files: 1, findings: 0 });
const json = async (promise) => {
  const res = await promise;
  return { ...res, report: JSON.parse(res.stdout) };
};

function cli(cwd, args, nodeArgs = []) {
  return spawnSync(process.execPath, [...nodeArgs, CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
}

test('mixed modes: observed findings and an enforced finding block with 1; observation alone exits 0', async (t) => {
  const f = fixture(t);
  f.write('src/keep.txt', 'ok\n');
  f.write('lib/keep.txt', 'ok\n');
  const start = f.commit();
  f.write('src/a.js', "import x from './private/x.js';\nconst a = 1; \nconst b = 2;\t\n");
  f.write('lib/b.txt', 'tail \n');
  f.commit();
  f.putRules([bind(A, 'src', 'trailing-space-v1', 'observe'), bind(B, 'src', 'private-import-v1', 'observe'), bind(C, 'lib', 'trailing-space-v1', 'enforce')]);

  const mixed = await json(f.check({ base: start, json: true }));
  assert.equal(mixed.status, 1);
  assert.equal(mixed.report.outcome, 'blocked');
  assert.deepEqual(mixed.report.bindings.map((b) => [b.digest, b.mode, b.eligibleFiles, b.findings, b.outcome]), [
    [A, 'observe', 1, 2, 'observed'], [B, 'observe', 1, 1, 'observed'], [C, 'enforce', 1, 1, 'blocked'],
  ]);
  assert.doesNotMatch(mixed.stdout, /tail|const a|private\/x/);

  const text = await f.check({ base: start });
  assert.equal(text.status, 1);
  assert.match(text.stdout, /^rules check demo \(base\): blocked$/m);
  assert.match(text.stdout, new RegExp(`observed ${A} trailing-space-v1 observe src: 1 eligible files, 2 new findings`));
  assert.match(text.stdout, new RegExp(`blocked ${C} trailing-space-v1 enforce lib: 1 eligible files, 1 new findings`));

  f.putRules([bind(A, 'src', 'trailing-space-v1', 'observe'), bind(C, 'lib', 'trailing-space-v1', 'observe')]);
  const observed = await json(f.check({ base: start, json: true }));
  assert.equal(observed.status, 0);
  assert.equal(observed.report.outcome, 'observed');
});

// An unmerged index path inside one binding's scope is a gap for that binding only.
function conflicted(f, name) {
  f.write('lib/keep.txt', 'ok\n');
  f.write(`other/${name}`, 'base\n');
  f.commit();
  f.git('checkout', '-q', '-b', 'side');
  f.write(`other/${name}`, 'side\n');
  f.commit();
  f.git('checkout', '-q', 'main');
  f.write(`other/${name}`, 'main\n');
  f.commit();
  assert.throws(() => f.git('merge', '-q', 'side'));
  f.write('lib/new.txt', 'tail \n');
  f.git('add', 'lib/new.txt');
}

test('blocked beside an unreadable binding exits 1; observed beside a gap exits 0; both stay visible', async (t) => {
  const f = fixture(t);
  conflicted(f, 'c.txt');
  f.putRules([bind(A, 'lib', 'trailing-space-v1', 'enforce'), bind(B, 'other', 'trailing-space-v1', 'observe')]);
  const blocked = await json(f.check({ staged: true, json: true }));
  assert.equal(blocked.status, 1);
  assert.equal(blocked.report.outcome, 'blocked');
  assert.deepEqual(blocked.report.bindings.map((b) => b.outcome), ['blocked', 'unavailable']);
  assert.deepEqual(blocked.report.bindings[1].gaps, [{ reason: 'unmerged', path: 'other/c.txt' }]);
  const text = await f.check({ staged: true });
  assert.equal(text.status, 1);
  assert.match(text.stdout, /blocked/);
  assert.match(text.stdout, /unavailable: unmerged other\/c\.txt/);

  f.putRules([bind(A, 'lib', 'trailing-space-v1', 'observe'), bind(B, 'other', 'trailing-space-v1', 'observe')]);
  const observed = await json(f.check({ staged: true, json: true }));
  assert.equal(observed.status, 0);
  assert.equal(observed.report.outcome, 'observed');
  assert.equal(observed.report.bindings[1].outcome, 'unavailable');
});

test('unavailable alone exits 0 for absent, invalid or unsafe projections and missing, zero, malformed or unknown bases', async (t) => {
  const f = fixture(t);
  f.write('src/a.txt', 'x \n');
  const head = f.commit();
  const absent = await json(f.check({ base: head, json: true }));
  assert.deepEqual([absent.status, absent.report.outcome, absent.report.gaps], [0, 'unavailable', [{ reason: 'projection-absent' }]]);

  writeFileSync(join(f.rulesDir, 'rules.json'), '{"version":1,"project":"demo","bindings":[{"secret-raw":1}]}');
  chmodSync(join(f.rulesDir, 'rules.json'), 0o644);
  const invalid = await f.check({ base: head });
  assert.equal(invalid.status, 0);
  assert.match(invalid.stdout, /unavailable: projection-invalid/);
  assert.doesNotMatch(invalid.stdout, /secret-raw/);
  chmodSync(join(f.rulesDir, 'rules.json'), 0o666);
  assert.match((await f.check({ base: head })).stdout, /projection-invalid/);

  f.putRules([bind(A, 'src', 'trailing-space-v1', 'enforce')]);
  for (const [value, reason] of [['', 'base-missing'], ['0'.repeat(40), 'base-zero'], ['$(touch x)', 'base-invalid'], ['1'.repeat(40), 'base-missing']]) {
    const res = await json(f.check({ base: value, json: true }));
    assert.equal(res.status, 0, reason);
    assert.equal(res.report.outcome, 'unavailable');
    assert.deepEqual(res.report.bindings[0].gaps, [{ reason }]);
    if (value) assert.ok(!res.stdout.includes(value));
  }
});

test('skipped for empty projections or no eligible files; clean when eligible without findings', async (t) => {
  const f = fixture(t);
  f.write('src/keep.txt', 'ok\n');
  const start = f.commit();
  f.write('src/README.md', 'fine\n');
  f.commit();
  f.putRules([]);
  const empty = await json(f.check({ base: start, json: true }));
  assert.deepEqual([empty.status, empty.report.outcome, empty.report.bindings], [0, 'skipped', []]);

  f.putRules([bind(A, 'src', 'private-import-v1', 'enforce'), bind(B, 'docs', 'trailing-space-v1', 'enforce')]);
  const skipped = await json(f.check({ base: start, json: true }));
  assert.deepEqual([skipped.status, skipped.report.outcome], [0, 'skipped']);

  f.putRules([bind(A, 'src', 'trailing-space-v1', 'enforce'), bind(B, 'docs', 'trailing-space-v1', 'enforce')]);
  const clean = await json(f.check({ base: start, json: true }));
  assert.deepEqual([clean.status, clean.report.outcome], [0, 'clean']);
  assert.deepEqual(clean.report.bindings.map((b) => b.outcome), ['clean', 'skipped']);
});

test('control characters in text identifiers and paths are escaped; JSON stays escaped too', async (t) => {
  assert.equal(escapeText('a\x1b[31mb\\\n\x9b'), 'a\\x1b[31mb\\\\\\x0a\\x9b');
  const f = fixture(t);
  conflicted(f, 'evil\x1b[2Jname.txt');
  f.putRules([bind(B, 'other', 'trailing-space-v1', 'observe')]);
  const text = await f.check({ staged: true });
  assert.equal(text.status, 0);
  assert.ok(!text.stdout.includes('\x1b'));
  assert.match(text.stdout, /unavailable: unmerged other\/evil\\x1b\[2Jname\.txt/);
  const raw = await f.check({ staged: true, json: true });
  assert.ok(!raw.stdout.includes('\x1b'));
  assert.equal(JSON.parse(raw.stdout).bindings[0].gaps[0].path, 'other/evil\x1b[2Jname.txt');
});

test('usage errors: missing or malformed slug, option-like values and bad mode are nonzero and never echoed', async (t) => {
  const f = fixture(t);
  const cases = [
    [{ staged: true, project: undefined }, /requires --project/],
    [{ staged: true, project: 'Bad;$(touch pwned)' }, /lowercase slug/],
    [{ staged: true, project: '--json' }, /option-like/],
    [{ base: '--output=x' }, /option-like/],
    [{}, /exactly one of/],
    [{ staged: true, base: 'a'.repeat(40) }, /exactly one of/],
  ];
  for (const [opts, message] of cases) {
    const res = await rulesCheck({ project: 'demo', ...opts }, { cwd: f.repo, rulesRoot: join(f.tmp, 'rules') });
    assert.equal(res.status, 2);
    assert.match(res.stderr, message);
    for (const value of Object.values(opts)) if (typeof value === 'string' && value !== 'demo') assert.ok(!res.stderr.includes(value));
  }
  for (const args of [['--project', 'Bad$(touch pwned)', '--staged'], ['--project', '--staged'], ['--project', 'demo', '--base', '--json']]) {
    const res = cli(f.repo, ['rules', 'check', ...args]);
    assert.equal(res.status, 2, args.join(' '));
    assert.ok(!res.stderr.includes('touch pwned'));
    assert.ok(!existsSync(join(f.repo, 'pwned')));
  }
  const missingProject = cli(f.repo, ['rules', 'observe', A, '--check', 'trailing-space-v1', '--base', 'a'.repeat(40)]);
  assert.equal(missingProject.status, 2);
  assert.equal((await rulesObserve(A, { project: 'demo', check: '--x', base: 'a'.repeat(40) })).status, 2);
  const unknown = await rulesEnforce(A, { project: 'demo', check: 'secret-check-v9' }, { ledger: f.ledger });
  assert.equal(unknown.status, 1);
  assert.ok(!unknown.stderr.includes('secret-check-v9'));
});

test('approve -> observe -> enforce -> disable on the same offending diff: check exits 0, 1, 0', async (t) => {
  const f = fixture(t);
  f.write('openspec/learning.json', JSON.stringify({ version: 1, incidents }));
  f.write('src/keep.txt', 'ok\n');
  const start = f.commit();
  f.write('src/a.txt', 'one \ntwo\t\n');
  f.commit();
  const [draft] = buildDrafts(incidents);
  const approved = decide('approve', draft.digest, 'Reviewed.', [], { project: 'demo', projectRoot: f.repo, roles, ...f.ledger });
  assert.equal(approved.ok, true);

  assert.match((await f.check({ base: start })).stdout, /: unavailable\n  unavailable: projection-absent/);
  const premature = await rulesEnforce(draft.digest, { project: 'demo', check: 'trailing-space-v1' }, { ledger: f.ledger });
  assert.equal(premature.status, 1);
  const refused = await rulesObserve(draft.digest, { project: 'demo', check: 'private-import-v1', base: start }, { cwd: f.repo, ledger: f.ledger });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /0 eligible files/);

  const observed = await rulesObserve(draft.digest, { project: 'demo', check: 'trailing-space-v1', base: start }, { cwd: f.repo, ledger: f.ledger });
  assert.equal(observed.status, 0, observed.stderr);
  assert.match(observed.stdout, /1 eligible files, 2 new findings/);
  const afterBind = await json(f.check({ base: start, json: true }));
  assert.deepEqual([afterBind.status, afterBind.report.outcome], [0, 'observed']);
  assert.equal((await rulesObserve(draft.digest, { project: 'demo', check: 'trailing-space-v1', base: start }, { cwd: f.repo, ledger: f.ledger })).status, 1);

  const enforced = await rulesEnforce(draft.digest, { project: 'demo', check: 'trailing-space-v1' }, { ledger: f.ledger });
  assert.equal(enforced.status, 0, enforced.stderr);
  assert.match(enforced.stdout, /1 eligible files, 2 findings/);
  const afterPromote = await json(f.check({ base: start, json: true }));
  assert.deepEqual([afterPromote.status, afterPromote.report.outcome], [1, 'blocked']);

  const disabled = await learningDecide('disable', draft.digest, { project: 'demo', reason: 'Retire.' }, { cwd: f.repo, ledger: f.ledger });
  assert.equal(disabled.status, 0, disabled.stderr);
  const afterRetire = await json(f.check({ base: start, json: true }));
  assert.deepEqual([afterRetire.status, afterRetire.report.outcome, afterRetire.report.bindings], [0, 'skipped', []]);
});

test('rules modules load lazily: other commands skip rules.js and rules check skips the learning ledger', (t) => {
  const source = readFileSync(CLI, 'utf8');
  assert.doesNotMatch(source, /^\s*import\s[^(]*['"]\.\/rules?(-[a-z]+)?\.js['"]/m);
  assert.doesNotMatch(readFileSync(new URL('../bin/rules.js', import.meta.url), 'utf8'), /^\s*import\s[^(]*['"]\.\/(learning-ledger|rule-decisions)\.js['"]/m);
  if (typeof createRequire(import.meta.url)('node:module').registerHooks !== 'function') {
    t.skip('module.registerHooks is unavailable on this Node version');
    return;
  }
  const f = fixture(t);
  const log = join(f.tmp, 'loaded.txt');
  const hook = join(f.tmp, 'trace.mjs');
  writeFileSync(hook, `import { registerHooks } from 'node:module';
import { appendFileSync } from 'node:fs';
registerHooks({ load(url, context, next) { appendFileSync(${JSON.stringify(log)}, url + '\\n'); return next(url, context); } });
`);
  const url = (name) => pathToFileURL(join(CLI, '..', name)).href;
  const loaded = (args) => {
    rmSync(log, { force: true });
    cli(f.repo, args, ['--import', pathToFileURL(hook).href]);
    return existsSync(log) ? readFileSync(log, 'utf8').split('\n') : [];
  };
  const other = loaded(['--version']);
  assert.ok(other.some((u) => u.endsWith('/bin/agent-orchestrator.js')));
  assert.ok(!other.includes(url('rules.js')));
  const check = loaded(['rules', 'check', '--project', 'demo', '--staged']);
  assert.ok(check.includes(url('rules.js')));
  assert.ok(!check.includes(url('learning-ledger.js')));
  assert.ok(!check.includes(url('rule-decisions.js')));
});

test('Markdown eligibility skips docs alone and blocks code in a mixed diff', async (t) => {
  const f = fixture(t);
  const start = f.commit();
  f.putRules([bind(A, 'src', 'trailing-space-v2', 'enforce')]);
  f.write('src/notes.MDC', 'break  \n');
  f.commit();
  const docs = await json(f.check({ base: start, json: true }));
  assert.deepEqual([docs.status, docs.report.outcome], [0, 'skipped']);
  f.write('src/notes.md.js', 'code\t\n');
  f.commit();
  const mixed = await json(f.check({ base: start, json: true }));
  assert.equal(mixed.status, 1);
  assert.deepEqual(mixed.report.bindings.map(b => [b.eligibleFiles, b.findings, b.outcome]), [[1, 1, 'blocked']]);
});
