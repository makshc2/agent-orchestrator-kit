## 1. Регресія та облік

- [x] 1.1 Відтворити подвійний облік і хибні компоненти
  Files: test/factory-spend-attribution.test.js
  Do: Зберегти еталон 100 → 140 → 140 і CLI з тимчасовими HOME та CODEX_HOME. Замінити очікування завищення на суму 140 для контролю, переходу та перетину. Перевірити внесок B 40 при переході, sourceTotals 140, повтор unreported, 40/0 для 80/20 → 120/20 і 120/20 після повторного дозбору.
  Done-when: Тест «Codex spend attribution: A then B then B» у node --test test/factory-spend-attribution.test.js падає до виправлення й проходить після нього.

- [x] 1.2 Зберігати проєктний максимум Codex без гонок
  Files: bin/agent-orchestrator.js, new file: bin/codex-progress.js, test/factory-spend-attribution.test.js
  Do: Ввести опційний кореневий codexProgress у metrics v2 з останніми id, timestamp, total/input/output/cache та приростом на rollout. Вибирати максимум total між станом у пам'яті й metrics активних та архівних змін за session_id. Старі sourceTotals без codexProgress враховувати за суто Codex byModel або за відсутності рядків та session.platform codex. Для збігу id зі змішаними чи неповними рядками без codexProgress попередити та ігнорувати неоднозначну базу. Ізолювати інші платформи, пропускати пошкоджені файли з попередженням. Серіалізувати CLI-записи metrics (поза автономним Cursor hook) від читання до атомарного rename й переміщення archive спільним проєктним lock з обмеженим очікуванням, звільненням у finally та без повторного захоплення. Захопити lock до першого запису CLI, для archive до prepare та утримати через move й фіналізацію. Після таймауту завершити ненульовим кодом до записів і move, у stderr запропонувати повтор після звільнення. Додати тести максимуму, змішаних старих даних, збігу id з Cursor, таймауту persist та archive і повтору.
  Done-when: Тести підтверджують вибір 100 з архіву при локальних 90, незалежну базу іншого id та звільнення lock після помилки. При зайнятому lock файли незмінні, повтор archive після звільнення встановлює archivedAt, pending null і Archiver під lock.

- [x] 1.3 Застосувати точні прирости на всіх шляхах збору
  Files: bin/agent-orchestrator.js, new file: bin/codex-progress.js, bin/spend-collect.js, test/factory-spend-attribution.test.js, test/spend-collect.test.js
  Do: У CLI виключити Codex із загального фільтра id інших платформ. Після фільтрації вікна для persist, archive, leftover та metrics --collect застосувати проєктну базу один раз, зберігати кумулятивний sourceTotals, передавати лише внесок у сесію та byModel. Брати повний новий id, пропускати повтор і спад без зниження бази. Відняти input/output/cache окремо, лишити null для відсутньої чи спадної пари, переоцінити USD з приросту чинним оцінювачем без billed USD. Зберегти прапорці й поведінку інших платформ. При пріоритетних свіжих Amp usage totals або заміні моделей таблицею Amp відкласти вхідний Codex без id, sourceTotals чи прогресу, включно з backfill. Оновлювати базу лише разом із записаним внеском byModel. Перевірити синтетичний змішаний збір та два окремі Codex persist у вікні. Додати перевірки кешу, оцінки, спадів, старих баз і шляхів збору.
  Done-when: node --test test/factory-spend-attribution.test.js test/spend-collect.test.js проходить, включно з 40/0/30 для 80/20/10 → 120/20/40 та внеском 40 після 100 → 90 → 140. Після пріоритетного Amp моделі та підсумки Amp збережено, окремі повтори Codex 100 дають 100 і 0.

## 2. Походження чисел і перевірка

- [x] 2.1 Виявляти спільну подію та окремо розбіжність моделей
  Files: bin/agent-orchestrator.js, new file: bin/codex-progress.js, test/factory-spend-attribution.test.js
  Do: Для збігу останніх Codex id, timestamp і total між змінами зберегти у другому журналі один компактний запис перетину з обома змінами та приростом навіть при нульовому внеску. Повідомити у stderr про невідомі зміну й роль при виявленні та читанні metrics обох сторін. При читанні окремо повідомляти роль, spendSource й обидва totalTokens за розбіжності відомого підсумку сесії з повністю відомою непорожньою сумою byModel. Перевірити конкурентні CLI, інший timestamp, неповні дані, незмінні файли й JSON stdout та Spec Reviewer з --total-tokens 7 при модельних 100.
  Done-when: node --test test/factory-spend-attribution.test.js підтверджує спільний приріст 40 один раз, видимість невідомого автора обом читачам та діагностику flag 7 проти 100.

- [x] 2.2 Описати межі висновків
  Files: docs/factory-spend-attribution.md
  Do: Зберегти історичні спостереження й архівну звірку. Описати новий еталон, межі локальної історії, ризик паралельного запису автономного Cursor hook поза CLI lock, неоднозначні старі id та відкладений збір при пріоритеті Amp, перший знімок, невідомого власника, null компонентів, синтетичну розбіжність через прапорець і відсутність доказу причини історичного розриву.
  Done-when: Документ розрізняє попередні 240/280, поточні 140 та незалежну пробу Spec Reviewer 7/100.

- [x] 2.3 Завершити Strict після незалежного перегляду
  Files: openspec/changes/fix-factory-spend-attribution/tasks.md
  Do: Залишити цей пункт відкритим до успіху npx openspec validate fix-factory-spend-attribution --strict та повної перевірки Factory після незалежного схвалення. Результати записати лише в handoff. Після PASS позначити пункт виконаним.
  Done-when: node scripts/factory-workflow.mjs verify fix-factory-spend-attribution --reviewed завершується повним PASS до закриття пункту.
