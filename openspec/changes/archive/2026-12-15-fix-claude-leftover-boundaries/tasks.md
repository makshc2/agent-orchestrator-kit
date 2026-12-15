## 1. Межі дозбору

- [x] 1.1 Додати регресійні тести CLI до виправлення
  Files: test/claude-spend-attribution.test.js
  Do: У кожному тесті на окремому stand(t) після порожнього handoff Claude 09:55–10:00 UTC без threadId дописати m1–m6 з вагами 1–6 на −1, 0, 1, 119999, 120000, 120001 мс від E = 10:00. Дати новим тестам префікс «Claude leftover». Окремо перевірити handoff о 10:16 з --started-at 10:15 без pending, handoff о 10:16 після справжнього `handoff a --restore --platform claude` о 10:15 та archive о 10:15. Перша сесія має тільки m2–m5 і 33 314, друга порожня. Повтор handoff на активній зміні о 10:17 без нових рядків зберігає суми й id, третя сесія порожня.
  Для handoff о 10:16 без --started-at після такого ж restore на E + 119999, 120000, 120001 мс звірити пари власників відповідно (m2–m3 / m1, m4–m6), (m2–m4 / m5–m6), (m2–m5 / m6). У першій парі грейс поточної сесії охоплює m1. Перевірити sourceIds і відсутність повторів між сесіями, для непорожніх сесій компоненти через expectParts, для порожніх викликати emptySession. Зберегти 3b і 8a–8d.
  Done-when: Кондуктор запускає `node --test test/claude-spend-attribution.test.js`. До виправлення тести «Claude leftover» з пізнім restore та archive падають через m2–m4 і 15 549 замість m2–m5 і 33 314. Після 1.2 усі проходять.

- [x] 1.2 Узгодити час та включність кінця дозбору
  Files: bin/agent-orchestrator.js
  Do: У sessionLeftoverEnd повертати кінець і exclusiveEnd разом. Для E = endedAt, C = E + LEFTOVER_GRACE_MS і нормалізованого P = pending.startedAt брати [E, P), коли P існує і є threadId або коли P існує і P ≤ C. Інакше брати [E, C]. Зберегти обробку відсутніх дат. Передати пару в attachLeftoverSources з metricsRecordSessionEnd і metricsPrepareArchiveStart для handoff та archive з прапорцем --collect і без нього. Зберегти вибір і роботу адаптерів, вікно поточної сесії в collectWindowStart, окрему команду metrics --collect, фільтри та схеми.
  Done-when: `node --test test/claude-spend-attribution.test.js` проходить. Кондуктор через CLAUDE_ATTRIBUTION_CLI перевірив нові тести на двох тимчасових копіях CLI та видалив їх. Повернення старої виключності за pending спричиняє падіння через втрату m5 у пізніх restore й archive, умова t <= start у leftoverTimestampInWindow окремо виявляє втрату m2.

## 2. Документація

- [x] 2.1 Зафіксувати точні межі й відтворення
  Files: README.md, docs/claude-spend-attribution.md, docs/agent-factory-plan.md
  Do: У README біля metrics і звіті Claude описати дозбір від endedAt включно до +120 с включно, виключний початок pending за раннього старту або збігу, а з threadId за будь-якого pending. Пояснити, що для handoff і archive прапорець --collect розширює вибір адаптерів за тих самих меж дозбору. Відділити грейс поточної сесії та власне вікно команди metrics --collect. У звіті замінити застарілий пункт «Що не встановлено» про межі результатами стенда, зберегти історичні виміри, додати команду `node --test test/claude-spend-attribution.test.js`, розподіл рядків і фактичні падіння на двох копіях через CLAUDE_ATTRIBUTION_CLI. У плані оновити лише пункт про межі в таблиці й порядку повернення.
  Done-when: Читач відтворює 33 314 замість 15 549 та бачить власника рядка на збігу меж. План позначає прогалину закритою.

## 3. Приймання Strict

- [x] 3.1 Підтвердити результат незалежним рев’ю та повною перевіркою
  Files: openspec/changes/fix-claude-leftover-boundaries/tasks.md
  Do: Перед кожною перевіркою отримати незалежне схвалення актуальних коду, тестів і документації, зауваження усунути в межах відповідних завдань. З відкритою 3.1 виконати `node scripts/factory-workflow.mjs verify fix-claude-leftover-boundaries --reviewed`. Лише після full PASS Strict у фазі verified позначити 3.1 та виконати `node scripts/factory-workflow.mjs resume fix-claude-leftover-boundaries`.
  Done-when: Схвалення й full PASS передують останній позначці, resume показує human-pr.
