## Why

Повний набір із `--test-concurrency=1` не лишає запасу під жорсткий ліміт hooks verification: `timeoutMs` може бути лише 1..300000 (`bin/hooks/install.js`, `TIMEOUT_RANGE`), а поточне значення вже 300000. Вимір 2026-12-15 на 12 ядрах показав, що `node --test --test-concurrency=2 test/*.test.js` завершується 1003/1003 за 249 с (max load 5.98, min RAM 8454 MiB).

## What Changes

- У `.agents/orchestrator.yaml` значення `verifier.test_command` змінюється з `node --test --test-concurrency=1 test/*.test.js` на `node --test --test-concurrency=2 test/*.test.js`.
- Інші рядки цього файлу, тести, timeout і CI не змінюються.

## Capabilities

### New Capabilities

- `kit-verifier-test-command`: штатна команда повного набору репозиторію kit із `--test-concurrency=2`, яка завершується кодом 0 без пропусків і швидше ніж за 300 с.

### Modified Capabilities

Немає. `apply-test-discipline`, `kit-factory-verification` і `agent-workflow-automation` вимагають запускати налаштований `verifier.test_command`, але не фіксують concurrency цього репозиторію.

## Impact

- Єдиний файл продукту: `.agents/orchestrator.yaml`, один рядок `verifier.test_command`.
- Локальні apply, `hooks verify` і factory verify цього репозиторію читають цей рядок і запускатимуть набір із двома процесами.
- CI (`.github/workflows/agent-verify.yml`) виконує `npm test` (`node --test test/*.test.js` у `package.json`) і `verifier.test_command` не читає.

## Non-goals

- Не змінювати `hooks.policies.verification.options.timeoutMs`: він лишається 300000. Діапазон `TIMEOUT_RANGE` у `bin/hooks/install.js` жорсткий, 1..300000, і ця зміна його не розширює.
- Не видаляти, не пропускати і не переписувати тести.
- Не змінювати CI, script `test` у `package.json`, шаблони й профілі `orchestrator.yaml`. CI цей yaml не читає, тож рядок `verifier.test_command` на CI не впливає.
- Не змінювати жоден інший рядок `.agents/orchestrator.yaml`.

## Acceptance criteria

- У `.agents/orchestrator.yaml` рядок `verifier.test_command` дорівнює `node --test --test-concurrency=2 test/*.test.js`, а решта файлу без змін.
- Повний запуск цієї команди з кореня репозиторію завершується кодом 0, без пропущених тестів і за менше ніж 300 с.
