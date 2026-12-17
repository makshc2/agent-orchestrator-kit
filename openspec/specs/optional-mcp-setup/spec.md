## Purpose

Provide secure optional MCP setup, VCS-aware configuration, cross-IDE parity, and static MCP health reporting.

## Requirements

### Requirement: Optional MCP ставляться патерном Figma-launcher-а

Kit SHALL постачати stdio launcher-и `scripts/github-mcp-launcher.cjs`, `scripts/gitlab-mcp-launcher.cjs` і `scripts/browser-mcp-launcher.cjs` за наявним патерном Figma: gitignored env-файл (`.agents/github.local.env`, `.agents/gitlab.local.env`) + committed `.example` + launcher, що читає токен локально і передає його лише через process env. Setup- і status-команди MUST NOT друкувати значення токенів. Committed файли (examples, launcher-и) MUST NOT містити реальних токенів.

#### Scenario: Launcher без токена падає з підказкою

- **GIVEN** `.agents/github.local.env` відсутній або токен порожній
- **WHEN** IDE запускає `scripts/github-mcp-launcher.cjs`
- **THEN** launcher завершується non-zero зі зрозумілим повідомленням, куди покласти токен
- **AND** значення токена ніде не друкується

#### Scenario: Секрети не потрапляють у git

- **WHEN** виконується `mcp-setup` або `update`
- **THEN** `.gitignore` містить `.agents/github.local.env` і `.agents/gitlab.local.env`
- **AND** committed конфіги містять лише виклики launcher-ів без секретів

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Browser MCP SHALL працювати без токена і без env-файлу.
### Requirement: VCS MCP визначається з git remote origin

`mcp-setup` SHALL визначати VCS-хост із `git remote get-url origin` (підтримуючи https- і ssh-форми URL): hostname `github.com` → встановлюється лише GitHub MCP; hostname `gitlab.com` або hostname, що містить `gitlab` → встановлюється лише GitLab MCP з base URL, взятим з remote hostname; відсутність remote або нерозпізнаний хост → жоден VCS MCP не встановлюється. Прапорець `--ci` MUST NOT впливати на детекцію. Явний override MUST бути доступний через `mcp-setup --vcs <github|gitlab>`.

#### Scenario: GitHub origin

- **GIVEN** `git remote get-url origin` повертає URL з hostname `github.com`
- **WHEN** виконується `mcp-setup`
- **THEN** у живі конфіги додається лише запис `github`
- **AND** GitLab-токен не вимагається

#### Scenario: Self-hosted GitLab origin

- **GIVEN** origin вказує на self-hosted GitLab (hostname містить `gitlab`, не `gitlab.com`)
- **WHEN** виконується `mcp-setup`
- **THEN** додається лише запис `gitlab`
- **AND** `GITLAB_API_URL` у `.agents/gitlab.local.env` формується з hostname remote, а не хардкодом `gitlab.com`
- **AND** GitHub-токен не вимагається

#### Scenario: Немає remote — VCS MCP пропускається

- **GIVEN** репозиторій без remote origin або з нерозпізнаним хостом
- **WHEN** виконується `mcp-setup`
- **THEN** жоден VCS MCP не встановлюється
- **AND** `status` показує пропуск, а не GitHub за замовчуванням

#### Scenario: --ci не перевизначає детекцію

- **GIVEN** origin на self-hosted GitLab
- **WHEN** kit було ініціалізовано з `--ci github`
- **THEN** `mcp-setup` усе одно ставить GitLab MCP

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

### Requirement: MCP-health видимий у status

`npx agent-orchestrator-kit status` SHALL друкувати секцію MCP-health: для кожного інструмента з `mcp.baseline` і `mcp.optional` конфігурації оркестратора — стан на основі локальних перевірок (launcher існує; env-файл існує і токен непорожній, де застосовно; запис присутній у `.mcp.json` та/або `.amp/settings.json`). Перевірка MUST бути статичною (без мережевих запитів) і MUST NOT друкувати значення токенів. Недетектований для цього репо VCS MCP SHALL показуватись як пропущений, а не як помилка.

#### Scenario: Health для налаштованого інструмента

- **GIVEN** figma-токен налаштовано і launcher встановлено
- **WHEN** виконується `status`
- **THEN** рядок `figma` показує стан ok/configured без значення токена

#### Scenario: Health для пропущеного VCS

- **GIVEN** origin на `github.com`
- **WHEN** виконується `status`
- **THEN** рядок `gitlab` показує skipped (не відповідає origin), а не failure

### Requirement: Browser MCP is a portable stdio server
Browser MCP SHALL be a portable stdio server that starts in Cursor, Claude Code, Amp, and Codex. A Cursor-native IDE browser MUST NOT satisfy this requirement.

#### Scenario: Native Cursor browser does not count
- **WHEN** Browser MCP readiness is judged and only the Cursor IDE browser is present
- **THEN** the requirement is not met
- **AND** it is met when that same stdio launcher starts in Claude Code, Amp, and Codex

### Requirement: Optional MCP names stay in the orchestrator template
`templates/orchestrator.yaml` key `mcp.optional` SHALL contain `figma`, `github`, `gitlab`, and `browser`.

#### Scenario: The template lists the optional servers
- **WHEN** `templates/orchestrator.yaml` is read
- **THEN** `mcp.optional` contains `figma`, `github`, `gitlab`, and `browser`

### Requirement: Codex config.toml receives the Memory MCP launcher
`sync`, `update`, and `memory-setup` SHALL upsert `[mcp_servers.memory]` in `.codex/config.toml` with command `node` and args `scripts/memory-mcp-launcher.cjs`. A missing file SHALL be created with that table. Every other existing table SHALL be kept. A `memory` table that already runs `memory-mcp-launcher.cjs` SHALL be left unchanged. A `memory` table that does not run that launcher SHALL be replaced. The file MUST NOT contain a token or `MEMORY_FILE_PATH`.

#### Scenario: An existing agents table survives memory seeding
- **GIVEN** `.codex/config.toml` contains an `[agents]` table and no memory server
- **WHEN** `sync` or `memory-setup` runs
- **THEN** `[agents]` is still present with the same keys
- **AND** `[mcp_servers.memory]` uses `node` and `scripts/memory-mcp-launcher.cjs`
- **AND** the file does not contain `MEMORY_FILE_PATH`

#### Scenario: A launcher entry is not rewritten
- **GIVEN** `[mcp_servers.memory]` already points at `scripts/memory-mcp-launcher.cjs`
- **WHEN** `memory-setup` runs again
- **THEN** that table is unchanged

#### Scenario: A non-launcher memory table is replaced
- **GIVEN** `.codex/config.toml` has `[mcp_servers.memory]` with a different command and an `[agents]` table
- **WHEN** `memory-setup` runs
- **THEN** `[mcp_servers.memory]` uses `node` and `scripts/memory-mcp-launcher.cjs`
- **AND** `[agents]` is unchanged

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

### Requirement: Codex Browser environment forwarding

The Codex Browser example and generated entry SHALL use node and the existing relative launcher with `env_vars` listing only `PLAYWRIGHT_MCP_HEADLESS`, `PLAYWRIGHT_MCP_ISOLATED`, `PLAYWRIGHT_MCP_SANDBOX` in that order. Only operator-supplied values can be forwarded. Setup MUST write no values or permissions and leave other clients' Browser entries unchanged.

#### Scenario: New setup with environment variables present
- **WHEN** the operator has set a Playwright variable and an unrelated secret and runs `mcp-setup`
- **THEN** the Codex table contains just command, args and the fixed names, without values, arbitrary variable names or a sandbox override
- **AND** JSON Browser entries still use only command and args

### Requirement: Preserve operator Browser settings

Setup SHALL upgrade the exact old generated Codex Browser table once, preserve customized tables byte for byte and respect `--no-browser`.

#### Scenario: Existing generated block
- **WHEN** the original bare Browser header, node command and single launcher argument are present between other tables
- **THEN** setup adds the list once, preserves surrounding content and a second run leaves the file identical

#### Scenario: Operator owns the block
- **WHEN** the entry has a comment, extra flag, custom executable, different arguments or its own environment settings
- **THEN** setup retains it without appending another Browser entry
- **WHEN** Browser setup is skipped
- **THEN** no Browser entry is added or migrated
