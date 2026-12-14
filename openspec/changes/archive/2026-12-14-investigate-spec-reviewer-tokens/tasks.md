## 1. Синтетичне відтворення

- [x] 1.1 Відтворити першу сесію на поточному CLI
  Files: new file: test/spec-reviewer-tokens.test.js
  Do: За прикладом test/factory-spend-attribution.test.js запустити реальний handoff Spec Reviewer --platform codex без прапорців витрат у тимчасових cwd, HOME і CODEX_HOME без приватних журналів чи мережі. Вікно 2026-12-13 UTC 22:11:05.468–22:12:32.462 ±120 с. Три rollout однієї моделі в контрольованому порядку мають по одному session_meta, спільні cwd та вигаданий session_id, різні id, перший id=session_id, два source.subagent з parent_thread_id=session_id. Останні token_count (час, input/output/cache/total) 22:12:27.716 76969248/148028/76331008/77117276, 22:10:54.116 436300/5812/408704/442112, 22:12:27.702 791375/1975/711808/793350. Перевірити сесію, byModel, sourceTotals та агрегати зміни. Прибрати тимчасові дані.
  Done-when: node --test test/spec-reviewer-tokens.test.js проходить без Git із числовими перевірками поточного CLI.

- [x] 1.2 Зіставити версії та контрольні проби
  Files: new file: test/spec-reviewer-tokens.test.js
  Do: За REPLAY_6048A24=1 додатково витягти bin ревізії 6048a24 через git ls-tree і git show у тимчасовий каталог з локальними залежностями та запустити той самий тест через старий CLI. За явного запуску вимагати наявності ревізії. Для обох CLI окремо переставити останній файл без зміни часу та призначити три незалежні session_id у вихідному порядку. Для обох наборів ключів у наступному віддаленому вікні збільшити лише останній дочірній total та input на 100. Перевірити сесію, byModel, sourceTotals, spend і spendByModel на кожному кроці.
  Done-when: REPLAY_6048A24=1 node --test test/spec-reviewer-tokens.test.js перевіряє обидві версії, історичну трійку 2380050/78352738/77117276, перестановку та вплив ключа на приріст дитини.

## 2. Звірка та перевірка

- [x] 2.1 Пояснити механізм розходження
  Files: new file: docs/spec-reviewer-tokens.md
  Do: Навести обидві команди тесту, умови та таблицю результатів з test/spec-reviewer-tokens.test.js. Простежити через функції bin/spend-collect.js і bin/agent-orchestrator.js обох версій шлях від трьох id зі спільним session_id до сесії, моделі й джерела. Пояснити для 6048a24 три повтори 793350, суму трьох файлів 78352738 і максимум 77117276. Оцінити за контролями вплив порядку та ризик маскування дитини поточним максимумом.
  Done-when: Читач може відтворити три суми й зіставити внесок другої сесії за двох варіантів ключа на обох CLI.

- [x] 2.2 Звірити сім журналів
  Files: new file: docs/spec-reviewer-tokens.md
  Do: Додати команду читання проєктних metrics.json активних або архівних змін і таблицю сесій з розривом за роллю, byModel, sourceTotals та окремо spend і Σ spendByModel зміни. Звірити перші Spec Reviewer з наданими трійками total головного й двох дочірніх потоків (спільний session_id, різні id) fix-factory-spend-attribution 77117276/442112/793350, verify-factory-spend-attribution 66934231/192529/370017, add-factory-consumer-cli 21754820/248370/240070, fix-factory-client-parity 41521832/317021/341657, verify-cursor-desktop-mcp 45658968/165289/159782, verify-factory-client-parity 35707197/158151/232259, verify-factory-consumer-readiness 15188610/191880/231648. Зіставити п’ять архівів із docs/factory-spend-attribution.md. Відмежувати надані знімки від даних журналу, вказати невідомі включення дочірніх витрат, власника й фактичну вартість, запропонувати незалежну перевірку без виправлення.
  Done-when: Для семи змін наведено арифметику розриву та агрегати, відтворювані без приватних логів, і межі висновку.

- [x] 2.3 Перевірити повний набір
  Files: new file: test/spec-reviewer-tokens.test.js, new file: docs/spec-reviewer-tokens.md
  Do: Запустити обидві документовані проби й повний npm test. Перевірити відповідність звіту вимірюванням і незмінність runtime та історичних даних. Статус запусків записати тільки в handoff.
  Done-when: Обидві проби й повний npm test завершилися PASS, звіт узгоджений з перевірками.
