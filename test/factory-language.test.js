import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectLanguage, languages, storedLanguage, validateLanguage, workflowLanguage } from '../scripts/factory-language.mjs';

test('offline detection ignores quoted examples and code, with deterministic project fallback', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'language-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [i, example] of ['Зроби пошук', 'Fix the bug', 'Dodaj przycisk', 'Crea una página',
    'Erstelle eine Seite', 'Ajoute un bouton', '画面を作成', '添加页面'].entries()) {
    assert.equal(detectLanguage(example + ' "додай нову форму" `git add file` https://add.example/new', cwd), languages[i]);
  }
  assert.equal(detectLanguage('Dodaj przycisk ‘create a new page’', cwd), 'pl');
  assert.equal(detectLanguage('KIT-123', cwd), 'en');
  mkdirSync(join(cwd, '.agents'));
  writeFileSync(join(cwd, '.agents/orchestrator.yaml'), 'project:\n  agent_language: "pl-PL"');
  for (const text of ['', 'KIT-123', 'Fix додай', 'src/file.js --add', '???']) assert.equal(detectLanguage(text, cwd), 'pl');
  assert.equal(detectLanguage('Додай у форму login', cwd), 'uk');
  for (const code of ['xx', '__proto__', null, 'en\nfoo']) assert.throws(() => validateLanguage(code));
});

test('only supported languages can be selected, restored or used as a project default', t => {
  assert.deepEqual(languages, ['uk', 'en', 'pl', 'es', 'de', 'fr', 'ja', 'zh']);
  const cwd = mkdtempSync(join(tmpdir(), 'unsupported-language-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, '.agents/factory/workflows');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(cwd, '.agents/orchestrator.yaml'), 'project:\n  agent_language: ru-RU\n');
  assert.equal(detectLanguage('KIT-123', cwd), 'en');
  const state = { triage: { language: 'ru' } };
  writeFileSync(join(dir, 'demo.json'), JSON.stringify(state));
  assert.equal(storedLanguage(cwd, 'demo'), undefined);
  assert.throws(() => workflowLanguage(state, cwd), /Invalid Factory language/);
});

test('catalogues share languages, keys and substitutions', async () => {
  for (const prefix of ['', 'design-', 'session-', 'cli-', 'agent-', 'status-']) {
    const module = await import('../scripts/factory-' + prefix + 'messages.mjs');
    const catalog = module[(prefix.slice(0,-1) || 'prompt') + 'Messages'];
    assert.deepEqual(Object.keys(catalog).sort(), [...languages].sort());
    const signature = object => Object.fromEntries(Object.entries(object).map(([key, value]) => {
      assert.ok(value, prefix + key);
      return [key, (String(value).match(/\{\w+\}/g) ?? []).sort()];
    }));
    for (const code of languages) assert.deepEqual(signature(catalog[code]), signature(catalog.en), prefix + code);
    // The recommended ceiling of the preview names its amount in every language.
    if (!prefix) for (const code of languages) assert.equal(catalog[code].recommended.split('{0}').length, 2, code);
    // Both learning questions are asked in every language.
    if (!prefix) for (const code of languages) assert.match(catalog[code].learningAsk, /\(a\).*\(b\)/, code);
    // The one-pass repair wording exists in every language and never carries the learning marker.
    if (prefix === 'agent-') for (const code of languages) {
      for (const key of ['completeReview', 'fixAll']) assert.ok(catalog[code][key] && !catalog[code][key].includes('LEARNING_V1'), code + key);
      assert.match(catalog[code].completeReview, /3000/, code);
    }
  }
});
