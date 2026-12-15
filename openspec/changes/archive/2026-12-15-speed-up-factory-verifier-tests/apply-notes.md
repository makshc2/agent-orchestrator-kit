# Apply notes

- Змінити лише `.agents/orchestrator.yaml`: `verifier.test_command` на `node --test --test-concurrency=2 test/*.test.js`.
- Не змінювати `options: {"timeoutMs":300000}`, інші рядки yaml, тести, `package.json` (`test`), CI, шаблони й профілі. `TIMEOUT_RANGE` у `bin/hooks/install.js` лишається 1..300000.
- Задача 1.2 нічого не пише в репозиторій. Підсумок (код виходу, pass/total, fail, skipped, секунди) зафіксувати в Done сесії.
- Перед прогоном зняти `nproc`, loadavg і MemAvailable. Команда лише повна: код 0, fail 0, skipped 0, тривалість < 300 с. Другий набір не запускати.
- Вимір 2026-12-15 (1003/1003, 249 с, max load 5.98, min RAM 8454 MiB, 12 ядер) — орієнтир. Якщо дерево змінилось, прогін повторити: запас до ліміту hooks близько 51 с.
- CI читає `npm test` (`node --test test/*.test.js` у `package.json`), не цей yaml.
