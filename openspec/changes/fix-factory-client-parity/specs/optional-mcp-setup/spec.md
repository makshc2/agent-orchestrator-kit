## MODIFIED Requirements

### Requirement: Паритет Cursor, Claude Code, Amp Code і Codex

Записи `github`, `gitlab` і `browser` SHALL бути в `.agents/mcp.json.example`, `.agents/amp.settings.json.example` і `.agents/codex.config.toml.example` з відносними `scripts/<tool>-mcp-launcher.cjs`. `mcp-setup` SHALL оновлювати `.cursor/mcp.json`, `.mcp.json`, `.amp/settings.json` і `.codex/config.toml`, додаючи Browser за замовчуванням і лише вибраний VCS. Невибраний VCS MUST NOT потрапляти в живий конфіг із прикладу.

#### Scenario: Examples синхронні для чотирьох клієнтів

- **WHEN** виконується `update` або `mcp-setup`
- **THEN** `.agents/mcp.json.example` і `.agents/amp.settings.json.example` містять записи `memory`, `figma`, `github`, `gitlab`, `browser` з однаковими launcher-шляхами
- **AND** `.agents/codex.config.toml.example` містить ті самі п’ять серверів у `[mcp_servers.<name>]` з тими самими launcher-шляхами

#### Scenario: Живий конфіг отримує лише релевантний VCS

- **GIVEN** origin на `github.com` і відсутній `.mcp.json`
- **WHEN** виконується `mcp-setup`
- **THEN** створений `.mcp.json` містить `github` і `browser`, але не містить `gitlab`
- **AND** `.amp/settings.json` оновлюється за тим самим правилом
- **AND** `.codex/config.toml` містить `[mcp_servers.github]` і `[mcp_servers.browser]` і не містить `[mcp_servers.gitlab]`

#### Scenario: Окремий конфіг Cursor

- **WHEN** запускають `mcp-setup` з GitLab origin у проєкті без конфігів
- **THEN** обидва файли `.cursor/mcp.json` та `.mcp.json` містять у `mcpServers` memory, figma, browser, gitlab із відносними launcher-шляхами без github

## ADDED Requirements

### Requirement: Базова конфігурація Cursor

CLI SHALL забезпечувати Memory у `.cursor/mcp.json` під час `init`, `sync`, `update`, `memory-setup` і `mcp-setup`, створюючи файл зі спільного прикладу незалежно від Claude.

#### Scenario: Перехід із кореневого файла

- **WHEN** виконують `sync` за наявності лише Claude JSON зі стороннім сервером
- **THEN** Cursor отримує memory і figma без Browser, VCS та стороннього сервера
- **AND** сервер Claude збережено

### Requirement: Абсолютні шляхи Amp

`init`, `sync`, `update`, `memory-setup` і `mcp-setup` SHALL забезпечувати Memory та актуалізувати керовані memory, browser, github і gitlab в `amp.mcpServers` локального `.amp/settings.json` через `node` з єдиним абсолютним аргументом до launcher-а поточного проєкту.

#### Scenario: Міграція і перенесення

- **WHEN** після старого setup з відносними аргументами виконують `mcp-setup`, переносять проєкт і виконують `update`
- **THEN** після кожної команди всі три активні керовані записи посилаються на відповідні файли в поточному корені навіть за наявності пробілів у шляху

### Requirement: Повторний вибір VCS у JSON

`mcp-setup` SHALL залишати в JSON Cursor, Claude й Amp лише керований VCS за поточним origin або `--vcs`. Повтор з однаковими параметрами MUST давати ідентичний результат.

#### Scenario: Зміна origin без очищення файлів

- **WHEN** послідовно запускають setup для GitHub, GitLab, без origin та з `--vcs github`
- **THEN** керовані VCS послідовно дорівнюють github, gitlab, порожньому набору й github
- **AND** повтор останньої команди зберігає байти трьох JSON

#### Scenario: Пропуск Browser

- **WHEN** виконують `mcp-setup --no-browser`
- **THEN** наявний Browser зберігається, відсутній не додається

### Requirement: Захист локальних JSON

Злиття CLI MUST зберігати сторонні поля й сервери трьох JSON навіть при конфлікті імен та попереджати про конфлікт або невалідний файл без друку значень. Виняток для старого Memory SHALL обмежуватися точним зразком kit у Claude й Amp.

#### Scenario: Перехід зі старого Memory

- **GIVEN** memory дорівнює `{"command":"npx","args":["-y","@modelcontextprotocol/server-memory"],"env":{"MEMORY_FILE_PATH":".cursor/memory.json"}}` без інших полів, незалежно від порядку ключів
- **WHEN** виконують init, sync, update, memory-setup або безпосередньо mcp-setup
- **THEN** Claude й Amp отримують launcher без env із відповідно відносним і абсолютним шляхом
- **AND** у Cursor цей запис зберігається з попередженням без значень

#### Scenario: Приватний граф або змінений запис

- **WHEN** будь-яка з п’яти команд обробляє старий запис з іншим шляхом, зміненими аргументами, додатковим полем сервера чи ключем env
- **THEN** CLI зберігає запис цілком і попереджає без значень

#### Scenario: Нестандартні записи

- **WHEN** setup знаходить VCS із додатковим env та Browser з іншою командою
- **THEN** обидва записи й інші налаштування збережено, попередження не містить значень env

#### Scenario: Пошкоджений Cursor JSON

- **WHEN** `mcp-setup` зустрічає невалідний JSON Cursor
- **THEN** файл залишається без змін, CLI називає його у попередженні й обробляє решту клієнтів
