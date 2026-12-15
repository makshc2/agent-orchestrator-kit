# Підготовка одного проєктного пілоту

- Після Factory start спершу додати регресійні тести. Перевірки та живі проби виконує лише кондуктор.
- 1.1, 2.1. Мігрувати лише точний старий блок Browser. Перевірити також окрему `[mcp_servers.browser.env]` і зберегти весь власний запис. У Codex додати тільки три впорядковані назви з 2.1 без значень. Залишити JSON та `--no-browser` без змін.
- 1.2, 2.2. Перевірити повний запис і launcher до запуску. У Codex зберегти звичайний app-server, у Cursor Agent дозволити Browser перед list-tools.
- 3.1. Перенести з чернеток лише кінцевий рядок run help і підсумок Factory Markdown. Зберегти чинні `--raise-tokens`, hooks, JSON і деталізацію.
- 3.2. Спершу validName, далі перевірені локальні шляхи й дублікати, потім observation і реєстри. Triage виключає поточне ім’я. Лише confirmed і missing показують токени. Не змінювати дані й не виводити сирі помилки.
- 1.5, 4.1. Для нескінченності подати сирий JSON із `1e309`, окремо перевірити переповнення суми. Зберегти попередні байти compare, ціну спеціалістів та рішення. У additional врахувати зведення і поширювати null окремо за полями.
- `node --test test/smoke.test.js test/pr-report.test.js test/factory-consumer-cli.test.js test/factory-task-budget.test.js test/adaptive-review.test.js`
- `python3 -B test/browser_parity_test.py`, потім `python3 -B scripts/verify-browser-parity.py`. Єдиний повтор без sandbox допустимий тільки після явної помилки sandbox браузера всередині офлайн-bwrap.
- 5.1. Після безкоштовних перевірок щонайбільше один короткий запит на кожний допущений CLI. На хості зберегти sandbox. Лише перевірений Browser, тимчасовий профіль і loopback, без копій облікових даних. Небезпечні шляхи пропустити.
- Додати знеособлені докази або блокери, невідомі витрати залишити null. Зберегти попередні результати. Реальна зовнішня задача, випуск, коміт і архів залишаються поза зміною.
- Перед кожною спробою Strict отримати незалежне рев’ю поточного diff. З відкритим 6.1 виконати `node scripts/factory-workflow.mjs verify prepare-factory-project-pilot --reviewed` у межах бюджету.
- Тільки після актуального повного PASS закрити 6.1 і виконати `node scripts/factory-workflow.mjs resume prepare-factory-project-pilot` до human-pr.
