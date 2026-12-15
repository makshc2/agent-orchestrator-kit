## 1. Штатна команда перевірок

- [x] 1.1 Записати concurrency 2 у verifier.test_command
  Files: .agents/orchestrator.yaml
  Do: Замінити в `.agents/orchestrator.yaml` значення `verifier.test_command` з `node --test --test-concurrency=1 test/*.test.js` на `node --test --test-concurrency=2 test/*.test.js`. Інші рядки файлу не змінювати, зокрема залишити `options: {"timeoutMs":300000}`.
  Done-when: Файл містить рядок `test_command: node --test --test-concurrency=2 test/*.test.js` і рядок `options: {"timeoutMs":300000}`, і не містить `--test-concurrency=1`.

- [x] 1.2 Підтвердити повний набір цієї команди
  Files: .agents/orchestrator.yaml
  Do: З кореня репозиторію виконати `node --test --test-concurrency=2 test/*.test.js` (значення `verifier.test_command` після 1.1) і не змінювати файли. Зафіксувати код виходу, кількість pass і total, skipped і тривалість у секундах. Попередній вимір 2026-12-15 на 12 ядрах уже дав 1003/1003, 249 с, max load 5.98, min RAM 8454 MiB.
  Done-when: Команда завершується з кодом 0, у підсумку fail дорівнює 0 і skipped дорівнює 0, а тривалість менша за 300 с.
