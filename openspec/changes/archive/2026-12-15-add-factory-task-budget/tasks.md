## 1. Розрахунок

- [x] 1.1 Перевіряти профіль і розраховувати межі
  Files: new file: scripts/factory-task-budget.mjs, new file: test/factory-task-budget.test.js
  Do: Додати чисту функцію для закритої схеми taskBudget з profile, global та необов’язковим непорожнім частковим override. У profile вимагати executors для Architect, Implementer, Reviewer (усі adapter або кожен з codex, claude, cursor, grok, grok-cursor) і бази Standard, Strict. У базах та global вимагати tokens, timeMs, repairs, verify (безпечні додатні цілі, repairs також 0). Для кожного виміру обмежити максимум бази ефективного tier та вибірки стелею global, для verify ще й явним budget. Застосувати поправки, відхилити перевищення стель і невідомі ключі. Тестувати обидві бази, порожню історію й помилки.
  Done-when: `node --test test/factory-task-budget.test.js` підтверджує, що база 80 токенів, спостереження 120, стеля 100 й поправка 90 дають рекомендацію 100 і результат 90, а поправка 101 відхиляється.

- [x] 1.2 Перевіряти завершені локальні запуски
  Files: new file: scripts/factory-task-budget.mjs, new file: test/factory-task-budget.test.js
  Do: Для інших допустимих NAME у .agents/factory/ читати лише звичайні файли без симлінків на шляху. Зіставити workflows/NAME.json (human-pr), agents/NAME.json (verify) і NAME.json (passed без planDrift, усі PASS, є full). Вимагати спільні digest і startedAt, відкинути всі дублікати пари й резервації. Звірити 1 ≤ workflow.success = NAME.attempts ≤ workflow.attempts ≤ workflow.budget = збережена межа verify, незмінний ефективний tier і виконавців із запитом. Із agents.taskBudget звірити executors з профілем і snapshotHash з перерахованим SHA-256 версії, канонічних входів та розрахунку workflow.taskBudget. Перевіряти у тимчасовому cwd.
  Done-when: Тести допускають узгоджену трійку до перевірки витрат, виключають дублікати, симлінки, чужий профіль, підміну знімка, перевитрату verify й неповний PASS.

- [x] 1.3 Звіряти реєстри без подвійного обліку
  Files: new file: scripts/factory-task-budget.mjs, new file: test/factory-task-budget.test.js
  Do: Лише читати всі активні й архівні metrics.json під openspec/changes без симлінків. Доведена відсутність для NAME дає missing. Інакше вимагати три фактичні мітки codex та один v2 у NAME або archive/YYYY-MM-DD-NAME зі збігом change, без pending, з непорожніми закритими codex-сесіями adapter без чужих платформ у byModel. Звірити непорожні унікальні sourceIds з ключами sourceTotals і sourceSessions та власними точками codexProgress за id, sessionId й totalTokens. Сума потоків дорівнює totalTokens сесії, сума сесій дорівнює spend.totalTokens і usage.tokens. За розбіжності чи непідтвердженого походження відкинути запуск як unreliable, показувати лише кількості за причинами.
  Done-when: Фікстури доводять одноразовий облік з реєстром і без нього та unreliable за двох реєстрів, нечитного JSON, розбіжності суми або однакових сум у суто Codex-реєстрі й профілі з Reviewer claude. Файли незмінні.

- [x] 1.4 Відкинути спірні джерела в межах проєкту
  Files: new file: scripts/factory-task-budget.mjs, new file: test/factory-task-budget.test.js
  Do: Для кожного потоку кандидата перевірити всі активні й архівні реєстри, навіть поза вибіркою. Відкидати повтори id в інших сесіях за sourceIds, ключами sourceTotals, sources[].id або іншою точкою codexProgress. Для його sessionId виключати старі точки з id сесії без sessionId, ключ sourceTotals сесії без sourceSessions та будь-який legacyBase на точці цієї сесії. Відкидати codexOverlaps за id потоку або NAME в first чи second. Якщо перевірка неможлива, виключати залежні записи як unreliable без розкриття id.
  Done-when: За рівних сум окремі фікстури legacyBase, старого ключа, дубля джерела і чужого codexOverlaps без дубля sourceIds дають unreliable і базовий профіль за відсутності інших даних.

- [x] 1.5 Перевірити досяжність історичного verify
  Files: new file: scripts/factory-task-budget.mjs, new file: test/factory-task-budget.test.js
  Do: З agents.taskBudget.originalLimits і знімка відтворити мінімум tokens та repairs, зберегти costMicros, roles й reviewerReserve, звірити весь effectiveLimits і допустимість резерву. На charges з нуля перевірити 1 + planningRepairs викликів Architect (до двох повторів), потім 1 + repairs пар Implementer і Reviewer в межах repairs. Перед кожним вимагати додатний час і allowance з ролями та невикористаним резервом. Не допускати перевищення часу або виданого залишку, null обмеженого показника, небезпечних чисел. Звірити суми й спроби з byRole, usage і timeMs. Вибірка містить usage.tokens, timeMs, repairs і workflow.attempts.
  Done-when: За узгоджених сум тести відкидають 120 токенів при межі 100, підміну перетину, порушення резерву, рольової межі, часу, repairs і null обмеженої ціни. Точне фінальне споживання та null без грошової межі проходять.

## 2. Workflow і ролі

- [x] 2.1 Показати оцінку й зафіксувати межу verify
  Files: scripts/factory-workflow.mjs, new file: scripts/factory-task-budget.mjs, new file: test/factory-task-budget.test.js, test/factory-status.test.js, package.json
  Do: Додати модуль до files пакета та списку копій у тесті прямого запуску ролей. Для нового taskBudget Standard/Strict у triage без запису й intake спільно добирати історію, показувати базу, кількості за причинами, максимум або null, стелі, рекомендацію, поправки й результат. Перший intake атомарно додає лише ключ верхнього рівня workflow.taskBudget (версія, входи з ефективним tier та явним budget, розрахунок і SHA-256 цих трьох канонічних полів), встановлює budget = результат verify без ручного дефолту. Далі перевіряти знімок і межу без перерахунку, приймати пропуск чи повтор початкових параметрів. Відхиляти зміну, пізнє увімкнення та Quick. При підвищенні tier зберегти знімок і attempts, скасувати допуск. Зберегти ручний шлях, резервування verify, Strict та exhausted. У factory-status перевірити чинний точний набір ключів після ручного успіху та той самий набір з taskBudget після автоматичного.
  Done-when: Тести workflow у тимчасовому cwd з підставним execute доводять збіг перегляду з intake, збереження знімка й attempts при повторі intake зі зміною історії, оновленні triage й підвищенні tier, відмову без --reviewed до списання, один запуск за verify 1, exhausted після невдачі та визнання успіху без повтору. Проходять також тести factory-status і factory-workflow.

- [x] 2.2 Обмежити запуск ролей і зберегти прив’язку
  Files: scripts/factory-agents.mjs, new file: scripts/factory-task-budget.mjs, new file: test/factory-task-budget.test.js
  Do: Для taskBudget перевірити обов’язковий --limits, взяти менші tokens і repairs зі знімком (відсутній tokens необмежений), зберегти costMicros, roles та повторно перевірити reviewerReserve. Перед кожною резервацією звіряти profile.executors з executorLabel спільного адаптера або provider кожної ролі. У приватному agents.taskBudget зберегти snapshotHash (перевірений SHA-256 знімка workflow.taskBudget), executors (фактичні мітки), originalLimits (нормалізований файл), effectiveLimits (перетин) і порожній charges для нового запуску. Включити незмінні чотири поля до відбитка з маршрутом. Винести перевірку лімітів і allowance у спільні з історією функції без циклічних імпортів. Залишити старий відбиток ручного режиму. У live передавати перетнуті ліміти чинної схеми.
  Done-when: Локальні підставні адаптери та мапа провайдерів підтверджують залишок Architect 70 за меж 100 і 150 та резерву 30. Неможливий резерв, підміна виконавця, знімка чи обрізаної межі блокують наступний виклик до резервації.

- [x] 2.3 Обліковувати час і зупиняти виклики
  Files: scripts/factory-agents.mjs, new file: test/factory-task-budget.test.js
  Do: Для taskBudget вимірювати монотонним годинником лише dispatch і dispatchProvider, додавати округлені вгору мс до окремого timeMs в agents одним записом з usage, byRole й додаванням до agents.taskBudget.charges одного рядка {role, tokens, costMicros, timeMs} на відповідь до оцінки вердикту. Валідувати накопичувач при відновленні. Зберігати budget за перевищення чи невідомих обмежених витрат навіть при APPROVE, за відсутності доступного часу чи токенів перед викликом або REQUEST CHANGES без repairs. Точне споживання допускає завершення ролі. Залишити окремі planningRepairs, резервування спроб і uncertain без повтору. Тестувати підставним годинником і локальними адаптерами.
  Done-when: Два виклики Architect на 10 та 20 мс і дві пари Implementer та Reviewer по 5 мс після паузи дають 50 мс, по дві спроби ролі та по одному виправленню плану й коду. Збережені витрати успішного запуску проходять перевірку історії. Тести межі, перевищення, null, переривання та повторних run і resume доводять відсутність повторного списання або запуску після зупинки.

## 3. Показ і перевірка

- [x] 3.1 Показувати залишки без розкриття приватних даних
  Files: scripts/factory-status.mjs, scripts/factory-live.mjs, bin/agent-orchestrator.js, test/factory-status.test.js, new file: test/factory-task-budget.test.js
  Do: Для taskBudget у status --json та status/watch --live показувати перевірені межі, витрати й невід’ємні залишки tokens, timeMs, repairs, verify зі станів, до run позначати попередні межі, під час виклику очікування, невідоме залишати null. Врахувати перетин, резерв та обмеження ролі у live, оновити порівняння watch. Для budget вимагати ручного рішення. Зберегти схему журналу та ручний вивід. Перевірити нові поля й помилки на витоки приватних значень.
  Done-when: Тести з маркерами в тікеті, реєстрі й пошкодженій контрольній точці показують очікування та правильний залишок після відповіді без подвійного обліку, шляхів, текстів, моделей, назв чужих змін, id джерел чи сесій у нових даних.

- [x] 3.2 Перевірити встановлений пакет і пояснити оператору розрахунок
  Files: test/factory-consumer-cli.test.js, README.md, new file: docs/factory-task-budget.md, package.json
  Do: Розширити наявний офлайн-тест пакета в окремому cwd сценарієм triage, intake, run з локальним підставним адаптером до budget і повторним run, status --json та --live. Додати до пакета й README посилання на інструкцію з повним тікетом, обома режимами запуску, прикладом максимуму, відсівом metrics.json, поправками до intake, взаємодією з --limits і budget, невідомою ціною, можливим перевищенням за один виклик і ручним рішенням після зупинки.
  Done-when: `node --test test/factory-consumer-cli.test.js` проходить офлайн без вихідного дерева kit у споживача, пакет містить модуль та інструкцію, після повтору кількість викликів незмінна.

- [x] 3.3 Завершити перевірку Strict
  Files: openspec/changes/add-factory-task-budget/tasks.md
  Do: Лишити це завдання відкритим до незалежного рев’ю та успішного `npx agent-orchestrator-kit factory verify add-factory-task-budget --reviewed`. Використовувати лише локальні підставні адаптери. Після повного PASS позначити завдання виконаним і викликати `npx agent-orchestrator-kit factory resume add-factory-task-budget`.
  Done-when: Є актуальний повний PASS, resume показує human-pr без повторного виконання перевірки.
