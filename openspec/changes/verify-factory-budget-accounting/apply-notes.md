# Підказки для реалізації

- Збережіть попередні правки плану та пілот. Не змінюйте виконання Factory, схеми, CLI чи архіви. Працюйте офлайн.
- Виведіть очікування з відповідей адаптера. Зіставте їх окремо з викликами, списаннями, run і status до та після повтору. 9,25 мс округлюються до 10.
- За переривання спроба Implementer збережена, сума підтверджена лише для Architect. Невідомі залишки шукайте у status.taskBudget.
- У reviewed з repair перевірте п’ятий запит після повного використання резерву за обома показниками.
- Узгодьте пари digest/startedAt у трьох файлах кожного запуску, розділіть джерела Codex між реєстрами. Порівняйте байти після кожної команди.
- Для triage використайте нове ім’я без стану. 28 workflow і 169 JSON належать до вимірювання перед intake. Нуль unreliable не доводить якості реєстрів.
- Виконайте `node --test test/factory-task-budget.test.js` та `node --test test/factory-agents.test.js`.
- Після незалежного схвалення запустіть `node scripts/factory-workflow.mjs verify verify-factory-budget-accounting --reviewed` з відкритим 3.1.
- Після full PASS позначте 3.1 і перевірте human-pr через `node scripts/factory-workflow.mjs resume verify-factory-budget-accounting`.
