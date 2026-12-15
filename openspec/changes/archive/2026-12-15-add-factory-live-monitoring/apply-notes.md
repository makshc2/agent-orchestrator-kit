# Apply notes: add-factory-live-monitoring

Порядок: 1.1 → 1.2 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2 → 4.1 → 5.1 → 6.1. Не міняти порядок і не змішувати задачі.
Червоні: до 2.1 `test/factory-live.test.js` падає (`ERR_MODULE_NOT_FOUND`); до 3.2 `test/factory-live-cli.test.js` падає. Зелені: 2.1 `1.1(1|2)`, 2.2 `1.1(1..3)`, 2.3 усі `1.1`, 3.2 `1.2(1|5|7a|8|10)`, 4.1 усі `1.2`.
Запуск: `node --test --test-name-pattern "^1\.1\((1|2)\)" test/factory-live.test.js`; перед тестами виміряти ресурси, `--test-concurrency=1`, без `npx vitest`.
`factory-live.mjs` без імпортів із `factory-agents.mjs` і `factory-status.mjs` (цикл заборонено); `allowance` не експортувати й не імпортувати.
`package.json` `files` (3.1) до першого статичного імпорту `factory-live.mjs` у `factory-agents.mjs` (3.2).
Єдина правка наявних тестів: елемент `'scripts/factory-live.mjs'` у списку `test/factory-status.test.js:938-940`; очікувань не змінювати.
`markRunning` лише отримує `end.id`; формат запису, `callInfo`, `allowance`, `advance`, `loadRun`, `limitsFrom`, `dispatch` не чіпати.
Журнал best-effort: помилка запису не змінює вивід, код завершення, контрольну точку; `runAgents` створює один `journal` і викликає `finish(output.phase)` один раз.
Приватність: писар без текстових параметрів; у журнал і `live` не потрапляють `PRIVATE`, шляхи, `runId`, ім'я адаптера (`codex` або `adapter`).
`running` лише коли `journal.runId === record.id`, `command === 'run'`, `callInfo` alive; інакше `unknown (no live proof)`.
Без `--live` вивід `status`/`watch` побайтово незмінний; `readLive`/`liveView` нічого не пишуть.
CLI-тести 1.2: `git init` + `.gitignore` з `.agents/factory/`; адаптер чекає сигнал синхронно; `run` через асинхронний `spawn`.
Не чіпати: `scripts/factory-codex-adapter.mjs` і його тест, `docs/agent-factory-plan.md`, CHANGELOG, версію пакета, інші `openspec/` файли, поточну правку `docs/agent-factory-plan.md` у робочому дереві.
Не позначати пункт плану виконаним. Чекбокс 6.1 лишає `factory verify`.
Перевірка: `node --test --test-concurrency=1 test/factory*.test.js`, `npx openspec validate add-factory-live-monitoring --strict --type change`, `npx agent-orchestrator-kit gate-check --review add-factory-live-monitoring`.
