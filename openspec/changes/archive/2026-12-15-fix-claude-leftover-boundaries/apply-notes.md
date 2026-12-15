# fix-claude-leftover-boundaries

- Після схвалення виконати `node scripts/factory-workflow.mjs start fix-claude-leftover-boundaries` до реалізації.
- 1.1 — На окремих `stand(t)` додати рядки після порожнього handoff. До й після 1.2 виконати `node --test test/claude-spend-attribution.test.js`. За пізнього restore та archive зафіксувати перехід від 15 549 до 33 314.
- 1.2 — E = endedAt, C = E + 120 с, P = нормалізований pending.startedAt. За наявного P та (непорожнього last.threadId або P ≤ C) брати [E, P), інакше [E, C]. Порівнювати мілісекунди.
- Час і exclusiveEnd передавати разом в обох викликах незалежно від --collect. Зберегти обробку відсутніх дат, фільтри, порядок і вибір адаптерів.
- Звіряти id та компоненти кожної сесії. За P = C − 1 мс грейс поточної сесії охоплює m1. За P = C поточна отримує m5.
- Перевірити дві окремі тимчасові копії через `CLAUDE_ATTRIBUTION_CLI=<копія>/bin/agent-orchestrator.js node --test test/claude-spend-attribution.test.js`. Зафіксувати фактичні падіння через втрату m5 і m2 відповідно, видалити копії.
- 2.1 — У README в описах archive та Change metrics (рядки 779 і 1260) вказати вікно Archiver [P − 120 с, now]. Окремо описати дозбір і вікно metrics --collect. Зберегти історичні виміри.
- Не змінювати collectWindowStart, metrics --collect, адаптери, хук Cursor, схеми, архівні реєстри чи інші пункти плану.
- 3.1 — Після незалежного схвалення з відкритою 3.1 виконати `node scripts/factory-workflow.mjs verify fix-claude-leftover-boundaries --reviewed`. Після full PASS і verified позначити 3.1 та виконати `node scripts/factory-workflow.mjs resume fix-claude-leftover-boundaries`.
