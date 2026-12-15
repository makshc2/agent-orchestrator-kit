# Примітки до реалізації

- Після перевірки рев’ю запустіть `node scripts/factory-workflow.mjs start mark-unreliable-historical-spend` до початку реалізації.
- У `projectLedgers` використайте сирий JSON та шлях. `loadMetricsFile` примусово задає версію й назву, перетворює типи ID і нормалізує `sources`.
- Порівнюйте шлях і `change` цілі. Пропускайте решту копій цієї зміни. Обчисліть перетин множин Claude після обходу.
- Для Codex розрізняйте відсутність власного ключа в `sourceSessions` і пошкоджене значення. Для Claude допустимий лише відсутній або порожній словник.
- Збережіть поведінку `projectSourceIds`, `previousSnapshots`, діагностику розбіжностей, пропусків та `codexOverlaps`. Перевіряйте знеособлення окремо для нових рядків stderr.
- Перевіряйте stdout кожного режиму окремо. `--summary-json` перераховує агрегати в пам’яті. Не змінюйте цей шлях, файли реєстрів, схему, збір чи бюджет.
- Запустіть `node --test test/historical-spend.test.js` з ізольованими фікстурами.
- Після незалежного схвалення за відкритої 3.1 виконайте `node scripts/factory-workflow.mjs verify mark-unreliable-historical-spend --reviewed`.
- Після повного PASS та фази `verified` позначте 3.1 і перевірте `human-pr` через `node scripts/factory-workflow.mjs resume mark-unreliable-historical-spend`.
