# Приймання add-factory-live-journal

- Після перевірки схеми рев’ю виконати `npx agent-orchestrator-kit factory start add-factory-live-journal`. До завершення verify змінювати в плані лише позначки виконання 1.1–1.3.
- Для 1.1–1.3 виконати вказані в завданнях `git diff --exit-code 490b039 -- …`. Продукт, тести, конфігурацію, адаптер Codex і план Factory не редагувати. Стару зміну зберегти. Дельту надалі синхронізувати лише раз.
- На Linux із /proc виконати `node --test --test-concurrency=2 test/factory-live.test.js test/factory-live-cli.test.js test/factory-status.test.js`. Потрібні код 0, fail 0 і skipped 0.
- Виконати `npx openspec validate add-factory-live-journal --strict --type change` та `npx agent-orchestrator-kit gate-check --review add-factory-live-journal`.
- Перевірити доступні ресурси, `node --test --test-concurrency=2 test/*.test.js` у verifier та `timeoutMs` 300000. Повний набір вручну не запускати.
- Підготувати зчитування підсумку stdout головного процесу тестів під час verify. У записі hooks лічильники дорівнюють null. Зберегти лише підсумкові рядки поза робочим деревом.
- Після незалежного рев’ю коду з відкритим 2.1 виконати `npx agent-orchestrator-kit factory verify add-factory-live-journal --reviewed`. Перевірити `npx agent-orchestrator-kit factory report add-factory-live-journal --json`.
- Закрити 2.1 лише за фази verified, поточного full PASS, fail 0, skipped 0 і тривалості набору менш як 300 с. За TIMEOUT чи браку доказів залишити 2.1 відкритим.
