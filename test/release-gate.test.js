import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { ensureSuite, fingerprint, proofPath } from '../scripts/release-gate.mjs';

function checkout(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'release-gate-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  git('init', '-q');
  writeFileSync(join(cwd, '.gitignore'), 'ignored/\nnode_modules/\n');
  writeFileSync(join(cwd, 'a.js'), 'one');
  mkdirSync(join(cwd, 'bin'));
  writeFileSync(join(cwd, 'bin/tool.js'), '#!/usr/bin/env node\n');
  symlinkSync('a.js', join(cwd, 'shortcut.js'));
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  return cwd;
}

// A stand-in for `npm test`: counts its runs, may touch the tree meanwhile and exits with the given status.
function suite(status = 0, during = () => {}) {
  const run = cwd => {
    run.count++;
    during(cwd);
    return status;
  };
  run.count = 0;
  return run;
}

function gate(cwd, run, options = {}) {
  const lines = [];
  return { status: ensureSuite({ cwd, run, log: line => lines.push(line), ...options }), lines };
}

test('a green suite leaves a proof inside .git and the same tree is not tested again', t => {
  const cwd = checkout(t);
  const run = suite();
  assert.equal(gate(cwd, run).status, 0);
  assert.equal(run.count, 1);
  assert.ok(existsSync(proofPath(cwd)));
  assert.ok(proofPath(cwd).startsWith(join(realpathSync(cwd), '.git')), 'The proof must stay outside the hashed tree');
  const again = gate(cwd, run);
  assert.equal(again.status, 0);
  assert.equal(run.count, 1);
  assert.match(again.lines.join('\n'), /already passed on this exact tree.*Not running it again/);
});

test('any change to the files, their mode or the installed dependencies runs the suite again', t => {
  const changes = {
    'edited file': cwd => writeFileSync(join(cwd, 'a.js'), 'two'),
    'new file': cwd => writeFileSync(join(cwd, 'new.js'), 'x'),
    'deleted file': cwd => rmSync(join(cwd, 'a.js')),
    // Same bytes under another name: only the file names tell this apart from the original tree.
    'renamed file': cwd => execFileSync('git', ['mv', 'a.js', 'b.js'], { cwd }),
    'executable bit': cwd => chmodSync(join(cwd, 'bin/tool.js'), 0o755),
    'symbolic link': cwd => symlinkSync('a.js', join(cwd, 'link.js')),
    'retargeted symbolic link': cwd => {
      rmSync(join(cwd, 'shortcut.js'));
      symlinkSync('bin/tool.js', join(cwd, 'shortcut.js'));
    },
    'installed dependencies': cwd => {
      mkdirSync(join(cwd, 'node_modules'));
      writeFileSync(join(cwd, 'node_modules/.package-lock.json'), '{}');
    },
  };
  for (const [name, change] of Object.entries(changes)) {
    const cwd = checkout(t);
    const run = suite();
    gate(cwd, run);
    change(cwd);
    assert.equal(gate(cwd, run).status, 0, name);
    assert.equal(run.count, 2, name);
    gate(cwd, run);
    assert.equal(run.count, 2, name + ' keeps the proof of its own run');
  }
});

test('ignored files do not change what is proven', t => {
  const cwd = checkout(t);
  const run = suite();
  gate(cwd, run);
  mkdirSync(join(cwd, 'ignored'));
  writeFileSync(join(cwd, 'ignored/log.txt'), 'noise');
  gate(cwd, run);
  assert.equal(run.count, 1);
});

test('a failing suite blocks the release and removes the older proof', t => {
  const cwd = checkout(t);
  const green = suite();
  gate(cwd, green);
  writeFileSync(join(cwd, 'a.js'), 'broken');
  const result = gate(cwd, suite(3));
  assert.equal(result.status, 3);
  assert.match(result.lines.join('\n'), /nothing may be published/);
  assert.equal(existsSync(proofPath(cwd)), false);
  // The bytes that were proven before are back, but the proof went with the failed run.
  writeFileSync(join(cwd, 'a.js'), 'one');
  gate(cwd, green);
  assert.equal(green.count, 2);
});

test('files that change while the suite runs leave no proof and stop the release', t => {
  const cwd = checkout(t);
  const result = gate(cwd, suite(0, dir => writeFileSync(join(dir, 'a.js'), 'edited meanwhile')));
  assert.equal(result.status, 1);
  assert.match(result.lines.join('\n'), /changed while the suite ran/);
  assert.equal(existsSync(proofPath(cwd)), false);
});

test('--force, another Node version, another proof format and an unreadable proof each run the suite again', t => {
  const cwd = checkout(t);
  const run = suite();
  gate(cwd, run);
  gate(cwd, run, { force: true });
  assert.equal(run.count, 2);
  const file = proofPath(cwd);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), node: 'v0.0.1' }));
  gate(cwd, run);
  assert.equal(run.count, 3);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version: 2 }));
  gate(cwd, run);
  assert.equal(run.count, 4);
  writeFileSync(file, '{not json');
  gate(cwd, run);
  assert.equal(run.count, 5);
  gate(cwd, run);
  assert.equal(run.count, 5);
});

test('outside a Git checkout the suite runs every time and no proof is kept', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-gate-plain-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'a.js'), 'one');
  assert.equal(fingerprint(cwd), null);
  assert.equal(proofPath(cwd), null);
  const run = suite();
  assert.equal(gate(cwd, run).status, 0);
  assert.equal(gate(cwd, run).status, 0);
  assert.equal(run.count, 2);
  assert.equal(gate(cwd, suite(4)).status, 4);
});

// `npm publish` calls the command line entry point, and a gate that skipped itself would exit with 0 and look like a pass.
test('the command line entry point runs the suite, also through a symbolic link, and passes its status on', { skip: process.platform === 'win32' }, t => {
  const cwd = checkout(t);
  mkdirSync(join(cwd, 'scripts'));
  copyFileSync(new URL('../scripts/release-gate.mjs', import.meta.url), join(cwd, 'scripts/release-gate.mjs'));
  const stubs = mkdtempSync(join(tmpdir(), 'release-gate-npm-'));
  t.after(() => rmSync(stubs, { recursive: true, force: true }));
  const calls = join(stubs, 'calls');
  writeFileSync(join(stubs, 'npm'), '#!/bin/sh\necho "$(pwd -P) $@" >> "$STUB_CALLS"\nexit "$STUB_STATUS"\n', { mode: 0o755 });
  symlinkSync(cwd, join(stubs, 'checkout'));
  const runs = () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean) : []);
  const cli = (status, ...args) => spawnSync(process.execPath, [join(stubs, 'checkout/scripts/release-gate.mjs'), ...args], {
    env: { ...process.env, PATH: stubs + delimiter + process.env.PATH, STUB_CALLS: calls, STUB_STATUS: String(status) },
    encoding: 'utf8',
  });
  assert.equal(cli(0).status, 0);
  assert.deepEqual(runs(), [realpathSync(cwd) + ' test'], 'The entry point must run npm test in the checkout instead of skipping it');
  assert.equal(cli(0).status, 0);
  assert.equal(runs().length, 1, 'The same tree is not tested again');
  assert.equal(cli(0, '--force').status, 0);
  assert.equal(runs().length, 2);
  writeFileSync(join(cwd, 'a.js'), 'two');
  assert.equal(cli(7).status, 7);
  assert.equal(runs().length, 3);
  assert.equal(existsSync(proofPath(cwd)), false);
});

test('publishing and the release check go through the gate while npm test stays the plain suite', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts.test, 'node --test test/*.test.js');
  assert.equal(scripts['release:gate'], 'node scripts/release-gate.mjs');
  for (const name of ['prepublishOnly', 'release:check']) {
    assert.match(scripts[name], /\brelease:gate\b/, name);
    assert.doesNotMatch(scripts[name], /npm test/, name + ' must not run the suite a second time');
  }
});
