## 1. Перевірки обліку

- [x] 1.1 Звірити публічні підсумки та джерела історії
  Files: test/factory-task-budget.test.js
  Do: Розширити pilot у тестах rounded dispatch та interrupted call. Звірити run, status().agents і списання для порядку Architect двічі, далі дві пари Implementer/Reviewer по 10 токенів, costMicros null, по дві спроби та 20 токенів на роль, разом 60. У status підтвердити 50 мс і по одному planningRepairs та repairs. Останньому Reviewer доступні 10. Повтор run зберігає шість викликів і списань. За переривання Implementer до і після resume/run звірити uncertain, одну його спробу, лише списання Architect на 10, два виклики, невідомий баланс часу й токенів.
  У двох тимчасових project(t) через history, agentRecord та ledger створити по три завершені Standard codex із різними парами digest/startedAt і незалежними джерелами. Перший має 90 токенів з підтвердним реєстром у першому наборі та без нього у другому, другий має 99 із суперечливим реєстром, третій без знімка. Звірити triage без запису і перший intake з його знімком за бази 80, побайтову незмінність історичних записів і реєстрів після кожної команди.
  Done-when: `node --test test/factory-task-budget.test.js` проходить зі звіркою повторів і обох наборів, accepted=unreliable=invalid=1, duplicate=0, missing відповідно 0 та 1, maximum=vector(90,30,0,1), ліміт 90 токенів.

- [x] 1.2 Довести доступність Reviewer після використання резерву
  Files: test/factory-agents.test.js
  Do: Додати тест reviewed із repair, repairs=1, межами tokens=20 і costMicros=30, reviewerReserve 3 і 5 без меж ролей. Після першого Reviewer з витратами 3 і 5 та виправлення перевірити в п’ятому запиті Reviewer залишок 8 і 10, підсумок Reviewer за дві спроби 6 і 10, usage 15 і 25 та незмінність результату й п’яти викликів при повторі.
  Done-when: `node --test test/factory-agents.test.js` проходить із новим тестом переходу у verify після повного використання обох резервів.

## 2. Звіт і план

- [x] 2.1 Відокремити локальні спостереження від контрольних прикладів
  Files: new file: docs/factory-budget-accounting.md, docs/agent-factory-plan.md
  Do: Українською описати перевірки 1.1–1.2, команди тестів, factory status NAME --json, різницю між резервуванням і списанням та роль usage адаптера. Описати відтворення через factory triage без запису з тимчасовим входом, окремо Standard і Strict для трійок codex та adapter, база й стеля 25000 токенів, 90000 мс, 0 виправлень і 1 перевірка. Навести знеособлені дані до intake цієї зміни на 4c47009 — 28 workflows (25 human-pr, 1 failed, 2 proposal), 0 taskBudget, у всіх чотирьох переглядах invalid=28, accepted=missing=unreliable=duplicate=0, maximum=null, saved=false, базові межі, незмінні хеші 169 JSON. Описати порівняння хешів. У пунктах 3 і 4 бюджету та порядку повернення дати посилання й висновки, зберегти попередні правки.
  Done-when: Посилання ведуть до звіту без персональних даних та ідентифікаторів запусків. В обох документах вказано відсів до читання metrics та необхідність повторити позитивну звірку на завершеному реальному запуску зі знімком і реєстром.

## 3. Завершення Strict

- [x] 3.1 Провести незалежне рев’ю і повну перевірку
  Files: openspec/changes/verify-factory-budget-accounting/tasks.md
  Do: Отримати незалежне рев’ю тестів і документації, усунути зауваження в межах відповідних завдань і підтвердити актуальне схвалення. Залишити 3.1 відкритим до full PASS від `node scripts/factory-workflow.mjs verify verify-factory-budget-accounting --reviewed`. Тоді позначити 3.1 та виконати `node scripts/factory-workflow.mjs resume verify-factory-budget-accounting`.
  Done-when: Незалежний огляд схвалив результат, Strict verify підтвердив full PASS до останньої позначки, resume показує human-pr.
