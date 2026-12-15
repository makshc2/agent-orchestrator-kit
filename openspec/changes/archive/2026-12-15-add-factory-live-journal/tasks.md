## 1. Підтвердження наявної реалізації

- [x] 1.1 Звірити журнал і облік викликів
  Files: scripts/factory-live.mjs, scripts/factory-agents.mjs
  Do: Без редагування звірити з 490b039 приватний атомарний запис, закриту схему, заміну журналу новим запуском, стани токенів, залишок бюджету з резервом Reviewer, прив’язку до живого процесу й окрему перевірку плану.
  Done-when: `git diff --exit-code 490b039 -- scripts/factory-live.mjs scripts/factory-agents.mjs` повертає 0. У коді є запис через rename з правами 0600, новий runId, перевірка дозволених полів, pending/reported/absent, бюджет ролі, доказ живого процесу і check після закриття Architect.

- [x] 1.2 Звірити доступність журналу в пакеті та CLI
  Files: bin/agent-orchestrator.js, scripts/factory-status.mjs, package.json, README.md
  Do: Без редагування перевірити командні опції, читання статусу, включення модуля в пакет і опис у README. Звірити поведінку без опції, відображення невідомого стану й обмеження телеметрії Codex.
  Done-when: `git diff --exit-code 490b039 -- bin/agent-orchestrator.js scripts/factory-status.mjs package.json README.md` повертає 0. Пакет містить scripts/factory-live.mjs, status і watch читають журнал лише з --live, README описує обидві команди, awaiting data і сумарні токени Codex.

- [x] 1.3 Перевірити сценарії журналу та сумісність статусу
  Files: test/factory-live.test.js, test/factory-live-cli.test.js, test/factory-status.test.js
  Do: Без редагування звірити тести з 490b039 і виконати `node --test --test-concurrency=2 test/factory-live.test.js test/factory-live-cli.test.js test/factory-status.test.js` на Linux з /proc. Перевірити сценарії журналу, бюджету, приватності, доказу живого виклику, перевірки плану, заміни журналу і виводу без --live.
  Done-when: `git diff --exit-code 490b039 -- test/factory-live.test.js test/factory-live-cli.test.js test/factory-status.test.js` і вузький прогін повертають 0. У підсумку fail 0 і skipped 0.

## 2. Приймання Strict

- [x] 2.1 Підтвердити повний прогін через Factory
  Files: package.json
  Do: Без редагування перевірити `git diff --exit-code 490b039 -- package.json`, виконати `npx openspec validate add-factory-live-journal --strict --type change` і `npx agent-orchestrator-kit gate-check --review add-factory-live-journal`. Звірити команду verifier, timeoutMs 300000 і ресурси. Після незалежного рев’ю коду з відкритою цією позначкою запустити `npx agent-orchestrator-kit factory verify add-factory-live-journal --reviewed`. Повний набір вручну не дублювати.
  Done-when: Diff і обидві перевірки плану повертають 0. Factory підтверджує фазу verified та поточний full PASS для `node --test --test-concurrency=2 test/*.test.js` з fail 0, skipped 0 і тривалістю набору менш як 300 с. Лише тоді позначити завдання виконаним.
