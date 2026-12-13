## 1. Регресії

- [x] 1.1 Відтворити обидва дефекти CLI
  Files: test/smoke.test.js
  Do: Додати тести з префіксом parity MCP. Перевірити базовий Cursor після init, sync, update, memory-setup і прямого mcp-setup, відсутність копій сторонніх записів Claude, переносні приклади, відносні Cursor і Claude, абсолютні Amp Memory, Browser і вибраний VCS після міграції відносних аргументів та після перенесення в теку з пробілом і update. Перевірити незмінну Figma.
  Done-when: Тести parity MCP Cursor і parity MCP Amp падають до виправлення й проходять після нього через node --test --test-name-pattern="parity MCP" test/smoke.test.js.
- [x] 1.2 Перевірити повторний setup і конфлікти
  Files: test/smoke.test.js
  Do: У тестах parity MCP для трьох JSON без скидання файлів пройти GitHub → GitLab → без origin → --vcs github, повторити й порівняти байти. Перевірити --no-browser до й після додавання Browser, сторонні поля, однойменні сервери з іншою командою або додатковим env, пошкоджений JSON, попередження без виведення тестового секрету й успіх інших клієнтів.
  Done-when: Після виправлення parity MCP підтверджують один вибраний керований VCS або жодного, незмінні сторонні дані та ідемпотентність.
- [x] 1.3 Обмежити міграцію Memory точним зразком kit
  Files: test/smoke.test.js
  Do: У тесті parity MCP legacy Memory перед кожною з команд init, sync, update, memory-setup та прямим mcp-setup окремо підготувати записи memory у Claude, Amp і Cursor. Перевірити точний зразок `{"command":"npx","args":["-y","@modelcontextprotocol/server-memory"],"env":{"MEMORY_FILE_PATH":".cursor/memory.json"}}`, окремо приватний шлях, зайвий аргумент, додатковий ключ env зі значенням-маркером і додаткове поле сервера.
  Done-when: parity MCP legacy Memory падає до виправлення й проходить після нього. Лише точний зразок у Claude й Amp отримує відповідний launcher без env. Усі варіанти в Cursor та змінені зразки в Claude й Amp збережено з попередженням без приватного шляху та маркера.

## 2. Генерація

- [x] 2.1 Розділити JSON клієнтів та мігрувати шляхи Amp
  Files: bin/agent-orchestrator.js
  Do: У init, sync, update, memory-setup і mcp-setup забезпечити Memory окремо в .cursor/mcp.json та .mcp.json (mcpServers) і .amp/settings.json (amp.mcpServers). Створювати відсутні JSON з відповідних прикладів з memory і figma без VCS та Browser до опційного setup. Зберегти відносні шляхи Claude, Cursor, Figma й прикладів. У локальному Amp оновити всі наявні керовані Memory, Browser і VCS до абсолютних від projectDir. Керовані записи мають лише command node та args з єдиним scripts/<name>-mcp-launcher.cjs або в Amp абсолютним шляхом із таким закінченням. Зберігати інші поля й конфліктні записи. У Claude й Amp команди init, sync, update, memory-setup і mcp-setup мігрують на launcher лише такий старий запис memory без додаткових полів на обох рівнях — `{"command":"npx","args":["-y","@modelcontextprotocol/server-memory"],"env":{"MEMORY_FILE_PATH":".cursor/memory.json"}}`. Порядок ключів довільний. Інший шлях, аргументи чи додаткові поля, а також такий запис у Cursor є конфліктами. При конфлікті чи невалідному JSON попередити без значень, пропустити запис або файл і продовжити.
  Done-when: Базові тести parity MCP проходять, після перенесення update відновлює абсолютні аргументи наявних записів Amp.
- [x] 2.2 Узгодити Browser і VCS
  Files: bin/agent-orchestrator.js
  Do: У runMcpSetup для Cursor, Claude й Amp застосувати правила злиття та шляхів з 2.1 до Browser і результату resolveMcpSetupVcs. Прибрати лише невибрані керовані VCS, включно з обома за відсутності вибору. За --no-browser не додавати Browser і зберігати наявний. Залишити Codex TOML без змін у логіці.
  Done-when: Усі тести parity MCP і чинні тести mcp-setup проходять через node --test --test-name-pattern="parity MCP|mcp-setup" test/smoke.test.js.

## 3. Перевірка пакета

- [x] 3.1 Описати міграцію
  Files: README.md
  Do: Виправити описи шляхів Cursor та Claude, описати локальні абсолютні аргументи Amp, межі розпізнавання записів kit, повторний mcp-setup після перенесення чи зміни origin і потребу схвалення в клієнті.
  Done-when: Інструкція розрізняє обидва JSON Cursor і Claude, локальний Amp і переносні приклади.
- [x] 3.2 Повторити ізольовані проби встановленого пакета
  Files: docs/factory-client-parity.md
  Do: Оновити рецепт перевірки. Виконати npm pack у тимчасову теку й встановити архів в окремий prefix. Для GitHub і GitLab виконати встановленим CLI init --profile generic --ci none, update, sync, mcp-setup, status. Перевірити файли й запускати Cursor Agent, Claude, Amp та Codex з окремими чистими HOME без мережі, секретів і моделей, зі stdio-заглушками за шляхами з оригінальних конфігів. Брати згенерований .cursor/mcp.json, зберігати абсолютну адресу проєкту для Amp, перевірити Amp із кореня й підтеки. Зберегти попередні висновки як історичні.
  Done-when: Звіт містить SHA-256 архіву, версії, склад серверів, виявлення, схвалення та фактичні start, initialize, tools/list або конкретні блокери для кожного CLI й origin. Відсутність клієнта відокремлено від блокування входом.
