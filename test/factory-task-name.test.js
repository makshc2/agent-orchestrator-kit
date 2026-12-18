import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freeName, slugOf, taskName } from '../scripts/factory-task-name.mjs';
import { validName } from '../scripts/factory-status.mjs';

const day = new Date(2026, 11, 7, 12);

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'task-name-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

test('the name is the main English words of the description plus the day-first date', t => {
  const cwd = project(t);
  assert.equal(taskName('Add Kerberos auth to the login page and the API', cwd, day), 'kerberos-auth-07-12-2026');
  assert.equal(taskName('Kerberos auth', cwd, new Date(2026, 11, 17)), 'kerberos-auth-17-12-2026');
  // Repeated words are the subject; one-off words follow in the order they appear.
  assert.equal(slugOf('Реалізувати авторизацію через Kerberos SSO за документацією (PDF: «CS-Kerberos SSO: реалізація в auth-int» та «CS-Kerberos SSO: теорія»)'), 'kerberos-sso');
  assert.equal(slugOf('Fix the login redirect, then the redirect cache'), 'login-redirect');
  assert.equal(slugOf('Refactor parser and lexer'), 'refactor-parser');
});

test('other scripts are not transliterated and every result is a valid name', t => {
  const cwd = project(t);
  assert.equal(slugOf('Додати авторизацію через Kerberos'), 'kerberos');
  for (const text of ['Додай пошук', 'Dodaj wyszukiwanie', 'x'.repeat(500), '12 34 56', '日本語の説明', '', '   ', undefined, 'A b c']) {
    assert.ok(validName(taskName(text, cwd, day)), String(text));
  }
});

test('descriptions without English words fall back to a plain task name', t => {
  const cwd = project(t);
  assert.equal(taskName('Додай пошук за назвою', cwd, day), 'task-07-12-2026');
  assert.equal(taskName('日本語の説明', cwd, day), 'task-07-12-2026');
  assert.equal(taskName('404 500', cwd, day), 'task-07-12-2026');
  assert.equal(taskName(undefined, cwd, day), 'task-07-12-2026');
});

test('the name stays short even for long words', () => {
  const slug = slugOf('internationalization localization infrastructure modernization framework');
  assert.equal(slug, 'internationalization-localization');
  assert.ok(slug.length <= 60);
  assert.equal(slugOf('x'.repeat(500)), 'x'.repeat(24));
});

test('an existing task, prompt, change or archived change gets a numeric suffix', t => {
  const cwd = project(t);
  const base = 'kerberos-auth-07-12-2026';
  assert.equal(taskName('Kerberos auth', cwd, day), base);
  mkdirSync(join(cwd, 'openspec/changes', base), { recursive: true });
  assert.equal(taskName('Kerberos auth', cwd, day), base + '-2');
  mkdirSync(join(cwd, '.agents/factory/agents'), { recursive: true });
  writeFileSync(join(cwd, '.agents/factory/agents', base + '-2.json'), '{}');
  assert.equal(taskName('Kerberos auth', cwd, day), base + '-3');
  mkdirSync(join(cwd, 'openspec/changes/archive', '2026-12-08-' + base + '-3'), { recursive: true });
  assert.equal(taskName('Kerberos auth', cwd, day), base + '-4');
  mkdirSync(join(cwd, '.agents/factory/prompts', base + '-4'), { recursive: true });
  assert.equal(taskName('Kerberos auth', cwd, day), base + '-5');
  assert.ok(validName(base + '-5'));
});

test('the suggested free name counts a taken numbered name up, and a date-like ending gets -2', t => {
  const cwd = project(t);
  const change = name => mkdirSync(join(cwd, 'openspec/changes', name), { recursive: true });
  change('kerberos-sso-17-12-2026');
  assert.equal(freeName(cwd, 'kerberos-sso-17-12-2026'), 'kerberos-sso-17-12-2026-2');
  change('kerberos-sso-17-12-2026-2');
  assert.equal(freeName(cwd, 'kerberos-sso-17-12-2026-2'), 'kerberos-sso-17-12-2026-3');
  change('kerberos-sso-17-12-2026-3');
  assert.equal(freeName(cwd, 'kerberos-sso-17-12-2026'), 'kerberos-sso-17-12-2026-4');
  // Only a number that follows a taken name is a counter: login-17-12 ends in a date, not in a counter.
  change('login-17-12');
  assert.equal(freeName(cwd, 'login-17-12'), 'login-17-12-2');
  for (const name of ['kerberos-sso-17-12-2026-4', 'login-17-12-2']) assert.ok(validName(name), name);
});
