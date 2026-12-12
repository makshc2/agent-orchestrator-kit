import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const KIT = fileURLToPath(new URL('..', import.meta.url));
const HOOK = join(KIT, 'templates/scripts/pre-commit-gate-check.sh');
const WORKFLOW = readFileSync(join(KIT, '.github/workflows/agent-verify.yml'), 'utf8');
const UID = 4242;
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const ZERO = '0'.repeat(40);

const VERIFY = `  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5

      - uses: actions/setup-node@v5
        with:
          node-version: 22

      - name: Install dependencies
        run: npm ci

      - name: OpenSpec validate
        run: npx openspec validate --all --strict

      - name: Test
        run: npm test
`;

function jobs(text) {
  const body = text.slice(text.indexOf('\njobs:\n') + 7);
  const out = {};
  const parts = body.split(/^ {2}(?=[a-z][\w-]*:\n)/m).filter(Boolean);
  for (const part of parts) out[part.slice(0, part.indexOf(':'))] = `  ${part}`;
  return out;
}

const steps = (job) => job.split(/^ {6}- /m).slice(1).map((s) => `- ${s}`);
const RULES = jobs(WORKFLOW).rules;
const CI_COMMAND = /- name: Rule checks\n\s+run: (.+)\n?/.exec(RULES)?.[1];

test('workflow keeps verify unchanged and adds a conditional downstream rules job', () => {
  assert.deepEqual(Object.keys(jobs(WORKFLOW)), ['verify', 'rules']);
  assert.equal(jobs(WORKFLOW).verify, `${VERIFY}\n`);
  assert.match(RULES, /^ {4}needs: verify$/m);
  assert.match(RULES, /^ {4}if: success\(\) && vars\.AOK_RULE_PROJECT != ''$/m);
  assert.match(RULES, /^ {4}runs-on: \[self-hosted, linux, aok-rules\]$/m);
  assert.match(RULES, /^ {4}permissions:\n {6}contents: read\n {4}env:/m);
  const env = /^ {4}env:\n((?: {6}.+\n)+)/m.exec(RULES)[1];
  assert.equal(env, [
    '      AOK_RULE_PROJECT: ${{ vars.AOK_RULE_PROJECT }}',
    "      AOK_RULE_BASE: ${{ github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.event.before }}",
    '',
  ].join('\n'));

  const list = steps(RULES);
  assert.equal(list.length, 4);
  assert.match(list[0], /^- uses: actions\/checkout@v5\n {8}with:\n {10}fetch-depth: 0\n {10}persist-credentials: false\n/);
  const nodeVersion = (job) => /node-version: (\S+)/.exec(job)[1];
  assert.match(list[1], /^- uses: actions\/setup-node@v5\n/);
  assert.equal(nodeVersion(list[1]), nodeVersion(jobs(WORKFLOW).verify));
  assert.match(list[2], /run: npm ci --ignore-scripts\n/);
  assert.equal(CI_COMMAND, 'node bin/agent-orchestrator.js rules check --project "$AOK_RULE_PROJECT" --base "$AOK_RULE_BASE"');

  for (const line of RULES.split('\n').filter((l) => /^\s+(- )?run:/.test(l))) assert.doesNotMatch(line, /\$\{\{/);
  assert.doesNotMatch(RULES, /sudo|secrets\.|mount|learning|\/var\/lib|write-all|GITHUB_TOKEN/i);
});

// Git repo whose bin/ points at the kit (as a checkout would), a fixture projection root, an npx shim and a preload.
function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'rules-int-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const repo = join(tmp, 'repo');
  const rulesRoot = join(tmp, 'rules');
  const rulesDir = join(rulesRoot, 'demo');
  const shims = join(tmp, 'shims');
  const log = join(tmp, 'npx.log');
  for (const d of [repo, rulesDir, shims]) mkdirSync(d, { recursive: true });
  chmodSync(rulesDir, 0o755);
  symlinkSync(join(KIT, 'bin'), join(repo, 'bin'));

  // Test-only seam: the fixed projection root is redirected to the fixture by patching node:fs in the child.
  const preload = join(tmp, 'projection-preload.cjs');
  writeFileSync(preload, `const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const ROOT = '/var/lib/agent-orchestrator-rules';
const FIXTURE = ${JSON.stringify(rulesRoot)};
const map = (p) => (typeof p === 'string' && (p === ROOT || p.startsWith(ROOT + '/')) ? FIXTURE + p.slice(ROOT.length) : p);
const { lstatSync, readFileSync } = fs;
fs.lstatSync = function (path, opts) {
  const info = lstatSync(map(path), opts);
  if (!info || map(path) === path) return info;
  const fake = Object.create(info);
  return Object.assign(fake, path === ROOT ? { uid: 0, mode: info.mode & ~0o022 } : { uid: ${UID} });
};
fs.readFileSync = function (path, ...rest) { return readFileSync(map(path), ...rest); };
syncBuiltinESMExports();
`);
  writeFileSync(join(shims, 'npx'), `#!/bin/sh
echo "$2" >> ${JSON.stringify(log)}
shift
if [ "$1" = gate-check ] && [ -n "$SHIM_GATE_FAIL" ]; then echo "review gate failed" >&2; exit 3; fi
exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(KIT, 'bin/agent-orchestrator.js'))} "$@"
`);
  chmodSync(join(shims, 'npx'), 0o755);

  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, '.git/info/exclude'), 'bin\n');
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
  const env = (extra) => {
    const base = { ...process.env, PATH: `${shims}:${process.env.PATH}`, NODE_OPTIONS: `--require ${preload}`, NO_COLOR: '1' };
    delete base.AOK_RULE_PROJECT;
    delete base.AOK_RULE_BASE;
    delete base.SHIM_GATE_FAIL;
    return { ...base, ...extra };
  };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  const hook = (extra = {}) => {
    rmSync(log, { force: true });
    return spawnSync('sh', [HOOK], { cwd: repo, encoding: 'utf8', env: env(extra) });
  };
  const ci = (extra = {}) => spawnSync('sh', ['-c', CI_COMMAND], { cwd: repo, encoding: 'utf8', env: env(extra) });
  return { tmp, repo, rulesDir, git, write, commit, putRules, hook, ci, calls };
}

const bind = (digest, path, mode) => ({ digest, path, check: 'trailing-space-v1', mode, files: 1, findings: 0 });
const BIG = `${'x'.repeat(1023)}\n`.repeat(1100);

test('hook: opt-out and a failing review gate never invoke rule checks', (t) => {
  const f = fixture(t);
  f.write('lib/a.txt', 'tail \n');
  f.git('add', '-A');
  f.putRules([bind(A, 'lib', 'enforce')]);
  const optOut = f.hook();
  assert.equal(optOut.status, 0, optOut.stderr);
  assert.deepEqual(f.calls(), ['gate-check']);
  const failed = f.hook({ AOK_RULE_PROJECT: 'demo', SHIM_GATE_FAIL: '1' });
  assert.equal(failed.status, 3);
  assert.match(failed.stderr, /review gate failed/);
  assert.deepEqual(f.calls(), ['gate-check']);
});

test('missing projection: hook and CI show unavailable and exit 0', (t) => {
  const f = fixture(t);
  f.write('lib/keep.txt', 'ok\n');
  const start = f.commit();
  f.write('lib/a.txt', 'tail \n');
  f.git('add', '-A');
  const hook = f.hook({ AOK_RULE_PROJECT: 'demo' });
  assert.equal(hook.status, 0, hook.stderr);
  assert.deepEqual(f.calls(), ['gate-check', 'rules']);
  assert.match(hook.stdout, /rules check demo \(staged\): unavailable\n {2}unavailable: projection-absent/);
  f.commit();
  const ci = f.ci({ AOK_RULE_PROJECT: 'demo', AOK_RULE_BASE: start });
  assert.equal(ci.status, 0, ci.stderr);
  assert.match(ci.stdout, /rules check demo \(base\): unavailable\n {2}unavailable: projection-absent/);
});

test('enforced finding plus gap: hook and CI show both and exit 1 on equivalent snapshots', (t) => {
  const f = fixture(t);
  f.write('lib/keep.txt', 'ok\n');
  f.write('big/keep.txt', 'ok\n');
  const start = f.commit();
  f.putRules([bind(A, 'lib', 'enforce'), bind(B, 'big', 'observe')]);
  f.write('lib/a.txt', 'tail \n');
  f.write('big/large.txt', BIG);
  f.git('add', '-A');
  for (const res of [f.hook({ AOK_RULE_PROJECT: 'demo' }), (f.commit(), f.ci({ AOK_RULE_PROJECT: 'demo', AOK_RULE_BASE: start }))]) {
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stdout, /: blocked\n/);
    assert.match(res.stdout, new RegExp(`blocked ${A} trailing-space-v1 enforce lib: 1 eligible files, 1 new findings`));
    assert.match(res.stdout, /unavailable: output-limit big\/large\.txt/);
  }
});

test('CI: missing or all-zero base is visible unavailable with exit 0', (t) => {
  const f = fixture(t);
  f.write('lib/a.txt', 'tail \n');
  f.commit();
  f.putRules([bind(A, 'lib', 'enforce')]);
  for (const [value, reason] of [[undefined, 'base-missing'], ['', 'base-missing'], [ZERO, 'base-zero']]) {
    const res = f.ci({ AOK_RULE_PROJECT: 'demo', ...(value === undefined ? {} : { AOK_RULE_BASE: value }) });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /: unavailable\n/);
    assert.match(res.stdout, new RegExp(`unavailable: ${reason}`));
  }
});

test('hostile project and base values stay single inert arguments in hook and CI', (t) => {
  const f = fixture(t);
  const head = f.commit();
  f.putRules([bind(A, 'lib', 'enforce')]);
  const marker = join(f.tmp, 'pwned');
  const payloads = [`$(touch ${marker})`, `demo; touch ${marker}`, `\`touch ${marker}\``, '--json', '--staged --project demo'];
  for (const value of payloads) {
    for (const res of [f.hook({ AOK_RULE_PROJECT: value }), f.ci({ AOK_RULE_PROJECT: value, AOK_RULE_BASE: head })]) {
      assert.equal(res.status, 2, value);
      assert.ok(!res.stdout.includes(value) && !res.stderr.includes(value), value);
    }
    const base = f.ci({ AOK_RULE_PROJECT: 'demo', AOK_RULE_BASE: value });
    assert.ok(!base.stdout.includes(value) && !base.stderr.includes(value), value);
    if (value.startsWith('-')) assert.equal(base.status, 2, value);
    else {
      assert.equal(base.status, 0, value);
      assert.match(base.stdout, /unavailable: base-invalid/);
    }
  }
  assert.ok(!existsSync(marker));
});
