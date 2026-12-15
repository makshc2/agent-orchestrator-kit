## 1. Ручна проба Linux

Після незалежного APPROVE плану кондуктор виконує `node scripts/factory-workflow.mjs start verify-factory-portable-browser-parity`. Лише кондуктор запускає тести й живі проби.

- [x] 1.1 Ізолювати встановлення й перевірити походження Browser
  Files: new file: scripts/verify-browser-parity.py
  Do: На Python 3.11+ stdlib підготувати одноразовий bwrap із чистим середовищем без справжнього HOME, зовнішньої мережі, секретів і моделей. З копії пакета зробити npm pack --ignore-scripts, обчислити SHA-256, встановити архів офлайн, надати локальний @playwright/mcp. У чистому Git-проєкті виконати init --profile generic --ci none та mcp-setup. Звірити launcher із шаблоном пакета і browser у mcpServers файлів .mcp.json та .cursor/mcp.json, amp.mcpServers у .amp/settings.json та mcp_servers у .codex/config.toml.
  Done-when: Допускається лише node з одним аргументом scripts/browser-mcp-launcher.cjs, абсолютним у Amp. Невідповідність блокує залежні проби. Усі виходи, включно з тайм-аутом, прибирають процеси й тимчасові дані та повертають знеособлений результат.

- [x] 1.2 Перевірити читання напряму й докази клієнтів
  Files: new file: scripts/verify-browser-parity.py
  Do: Через незмінений launcher виконати initialize, notifications/initialized, tools/list та tools/call для browser_navigate на випадкову адресу 127.0.0.1, browser_snapshot і browser_close. Почати зі штатного sandbox, лише за явної помилки sandbox дозволити один окремий повтор з PLAYWRIGHT_MCP_SANDBOX=false в офлайн-bwrap. Кожному CLI дати окремий профіль і лише його незмінений запис Browser.
  Done-when: Читання потребує успішної відповіді на відповідний snapshot з точним незалежним маркером із тіла сторінки. Обидві спроби й закриття відображаються окремо, коли відбулися.

- [x] 1.3 Розрізнити етапи CLI без моделей
  Files: new file: scripts/verify-browser-parity.py
  Do: Перевірити claude mcp list до й після дозволу Browser на Connected, cursor-agent --trust mcp list, mcp enable browser і mcp list-tools browser, codex mcp list до й після довіри та app-server mcpServerStatus/list без turn/start. Штатним викликом без моделі за його наявності прочитати новий маркер через Browser без зміни сервера. Amp лишити статичним.
  Done-when: Для кожного CLI є окремі докази або причини пропуску виявлення, дозволу, підключення, інструментів Browser і читання. Збій команди, лише список чи результат іншого шляху не дають успіху читання.

- [x] 1.4 Покрити хибні підтвердження
  Files: new file: test/browser_parity_test.py
  Do: Додати окремі unittest на синтетичних даних без запуску CLI чи браузера. Перевірити правильний результат і відмови через підміну launcher-а, відносний шлях Amp, помилку MCP, чужий id, хибний маркер, лише список, тайм-аут і помилку поза sandbox.
  Done-when: Кондуктор отримує PASS від python3 -B test/browser_parity_test.py, включно з перевіркою забороненого повтору.

## 2. Пілот і звіт кондуктора

- [x] 2.1 Провести безкоштовні перевірки
  Files: new file: docs/factory-browser-parity.md
  Do: Запустити python3 -B scripts/verify-browser-parity.py. Українською записати передумови й команди повторення, версії, SHA-256 архіву, результати setup, прямого stdio й кожного CLI, режим sandbox і стан прибирання. Замість недоступних доказів вказати конкретний блокер.
  Done-when: Для кожного етапу видно фактичний успіх, збій чи пропуск без приватних даних і сирих журналів.

- [x] 2.2 Окремо перевірити агентів після безкоштовного етапу
  Files: new file: docs/factory-browser-parity.md
  Do: Лише кондуктор на тимчасовому стенді поза Git через штатні CLI Claude Code, Cursor Agent і Codex з чинною авторизацією виконує до трьох спроб на доступний клієнт. На спробу один короткий запит відкрити через перевірений Browser нову loopback-адресу й назвати маркер, якого немає в запиті та URL. При блокуванні доступу, потребі входу, відсутності клієнта чи вичерпанні орієнтира в десятки тисяч токенів на клієнт припинити його проби. Прибрати стенд, не змінювати глобальні дозволи, не копіювати й не виводити облікові дані.
  Done-when: Звіт фіксує кількість, обмеження, час, токени й вартість на клієнт (невідоме null), причини зупинки та результат кожної спроби. Успіх вимагає і збігу маркера, і доказу виклику саме Browser для цієї адреси без іншого каналу.

- [x] 2.3 Зафіксувати межі пілоту
  Files: new file: docs/factory-browser-parity.md, docs/agent-factory-plan.md
  Do: Підсумувати пілот окремо від вимоги чотирьох клієнтів. У плані оновити лише розділ «Паритет Browser MCP» і пункт 6 «Порядку повернення», додати посилання на звіт.
  Done-when: Обидва документи відділяють Cursor Agent від Desktop, виключають заглушки й native browser, позначають статичну перевірку Amp і непідтверджений повний паритет.

## 3. Завершення Strict

- [x] 3.1 Отримати повний PASS
  Files: openspec/changes/verify-factory-portable-browser-parity/tasks.md
  Do: Кондуктор перед кожною спробою отримує незалежне рев’ю поточного коду без блокерів і виконує node scripts/factory-workflow.mjs verify verify-factory-portable-browser-parity --reviewed у межах чинного бюджету. Лише після повного PASS позначає цю задачу й виконує node scripts/factory-workflow.mjs resume verify-factory-portable-browser-parity.
  Done-when: Повний PASS зафіксовано до останньої позначки, resume показує human-pr. Без комітів, архівації чи публікації.
