import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preflight, providerExecutable } from '../scripts/factory-auth.mjs';
import { statusReply } from './fixtures/factory-auth.js';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'PRIVATE auth '));
  const env = process.env;
  process.env = { PATH: cwd, HOME: cwd, CODEX_HOME: cwd };
  t.after(() => {
    process.env = env;
    rmSync(cwd, { recursive: true, force: true });
  });
  const log = join(cwd, 'checks');
  function fake(name, source = statusReply[name]) {
    writeFileSync(join(cwd, name), `#!${process.execPath}
      const fs = require('node:fs');
      if (fs.readFileSync(0).length || process.env.HOME !== process.cwd()) process.exit(2);
      fs.appendFileSync('checks', process.argv.slice(2).join(' ') + '\\n');
      ${source}
    `, { mode: 0o700 });
  }
  return { cwd, fake, checks: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] };
}

test('preflight checks each selected client once per attempt in the dispatch context', t => {
  const { cwd, fake, checks } = fixture(t);
  fake('claude');
  fake('cursor-agent');
  const routes = { Architect: { provider: 'claude' }, Implementer: { provider: 'cursor' },
    Reviewer: { provider: 'grok-cursor', model: 'grok-4' } };
  const probes = ['--safe-mode auth status --json', 'status --format json'];
  assert.equal(preflight(routes, cwd), null);
  assert.deepEqual(checks(), probes);
  fake('cursor-agent', `console.log(JSON.stringify({ status: 'authenticated', isAuthenticated: true,
    hasAccessToken: true, hasRefreshToken: true, message: 'Logged in (unable to fetch user details) PRIVATE' }))`);
  const refusal = preflight(routes, cwd, 'uk');
  assert.equal(refusal.phase, 'auth-blocked');
  assert.deepEqual(refusal.providers, ['cursor', 'grok-cursor']);
  assert.deepEqual(refusal.roles, ['Implementer', 'Reviewer']);
  assert.match(refusal.message, /увійдіть/);
  assert.doesNotMatch(JSON.stringify(refusal), /PRIVATE/);
  assert.deepEqual(checks(), [...probes, ...probes]);
});

test('ambiguous, failed or excessive status output cannot authorize a call or leak diagnostics', t => {
  const { cwd, fake } = fixture(t);
  for (const [name, source, reason] of [
    ['codex', "console.error('Logged in using ChatGPT\\nPRIVATE')", 'INVALID_STATUS'],
    ['codex', "console.error('Logged in using ChatGPT'); process.exitCode = 1", 'AUTH'],
    ['claude', "console.log('PRIVATE loggedIn: true')", 'INVALID_STATUS'],
    ['claude', `console.log('{"loggedIn":false,"loggedIn":true}')`, 'INVALID_STATUS'],
    ['claude', "console.log(JSON.stringify({ loggedIn: false, email: 'PRIVATE' }))", 'INVALID_STATUS'],
    ['claude', "console.log('PRIVATE'.repeat(50000))", 'ENOBUFS'],
    ['claude', 'setInterval(() => {}, 500)', 'ETIMEDOUT'],
  ]) {
    fake(name, source);
    const refusal = preflight({ Quick: { provider: name } }, cwd);
    assert.equal(refusal.reason, reason);
    assert.doesNotMatch(JSON.stringify(refusal), /PRIVATE/);
  }
});

test('a stored CLI login cannot authorize a different environment key', t => {
  const { cwd, fake, checks } = fixture(t);
  for (const [provider, name, variable] of [['cursor', 'cursor-agent', 'CURSOR_API_KEY'], ['codex', 'codex', 'CODEX_API_KEY']]) {
    process.env[variable] = 'PRIVATE';
    fake(name);
    const refusal = preflight({ Quick: { provider } }, cwd);
    assert.equal(refusal.reason, 'UNSUPPORTED_KEY');
    assert.doesNotMatch(JSON.stringify(refusal), /PRIVATE/);
  }
  assert.deepEqual(checks(), []);
});

test('generation and status resolve the same absolute executable and detect a replacement', t => {
  const { cwd, fake } = fixture(t);
  fake('replacement', statusReply.codex);
  fake('original', "fs.renameSync('replacement', 'original'); " + statusReply.codex);
  symlinkSync('original', join(cwd, 'codex'));
  process.env.PATH = '.:' + cwd;
  assert.equal(providerExecutable('codex'), join(cwd, 'original'));
  const route = { Quick: { provider: 'codex' } };
  assert.equal(preflight(route, cwd).reason, 'EXECUTABLE_CHANGED');
  assert.equal(preflight(route, cwd), null);
});

test('custom status requires a declared protocol, receives no request and accepts only a closed success', t => {
  const { cwd, checks } = fixture(t);
  const adapter = join(cwd, 'PRIVATE.mjs');
  const route = { Reviewer: { provider: 'grok', adapter } };
  const code = `import fs from 'node:fs';
    fs.appendFileSync('checks', process.argv.slice(2).join(' ') + ':' + process.env.FACTORY_TASK_LANGUAGE + ':' + fs.readFileSync(0).length);
    console.log('{"authenticated":true}');
  `;
  writeFileSync(adapter, code);
  assert.equal(preflight(route, cwd).reason, 'UNSUPPORTED_ADAPTER');
  assert.deepEqual(checks(), []);
  writeFileSync(adapter, '// factory-auth-status-v1\n' + code);
  assert.equal(preflight(route, cwd, 'pl'), null);
  assert.deepEqual(checks(), ['--factory-auth-status:pl:0']);
  writeFileSync(adapter, '// factory-auth-status-v1\n' + code.replace('true}', 'true,"secret":"PRIVATE"}'));
  const refusal = preflight(route, cwd);
  assert.equal(refusal.reason, 'INVALID_STATUS');
  assert.doesNotMatch(JSON.stringify(refusal), /PRIVATE/);
});
