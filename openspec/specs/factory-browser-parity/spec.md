## Purpose

Requirements for factory-browser-parity, introduced by change verify-factory-portable-browser-parity. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Ізоляція безкоштовної проби

Ручна проба Linux MUST працювати в одноразовому bwrap без зовнішньої мережі, справжнього HOME, приватних даних, авторизації та викликів моделей. Кожен CLI отримує чистий профіль і дозвіл лише на Browser.

#### Scenario: Ізоляція недоступна або час вичерпано
- **WHEN** bwrap не стартує, бракує локальної залежності або минув тайм-аут
- **THEN** проба фіксує блокер без завантажень чи запуску на хості та прибирає свої процеси й тимчасові дані, як і за успіху

### Requirement: Походження Browser

Проба MUST звірити launcher встановленого kit із шаблоном архіву та перевірити ключі, команду й аргументи Browser після setup для чотирьох клієнтів. У живу пробу допускається лише незмінений перевірений запис відповідного CLI.

#### Scenario: Перевірка шляхів
- **WHEN** чистий проєкт отримав конфігурації
- **THEN** очікується `node` з єдиним шляхом до `scripts/browser-mcp-launcher.cjs`, абсолютним для Amp, відносним для решти
- **AND** невідповідність блокує залежні запуски

### Requirement: Прямий доказ читання

Проба MUST перевірити справжній Playwright MCP через stdio launcher-а, відкрити лише випадкову loopback-адресу й підтвердити читання за незалежним випадковим маркером у відповіді на `browser_snapshot`.

#### Scenario: Отримано відповідь
- **WHEN** після ініціалізації, переліку інструментів і навігації отримано знімок
- **THEN** успіх потребує правильної відповіді без помилки саме на цей запит із точним маркером зі сторінки
- **AND** проба викликає `browser_close` і фіксує його результат окремо

#### Scenario: Відмова sandbox
- **WHEN** штатний запуск явно заблокований sandbox браузера
- **THEN** дозволено один окремо позначений повтор з `PLAYWRIGHT_MCP_SANDBOX=false` лише в ізольованому bwrap, за інших помилок повтор заборонений

### Requirement: Рівні доказів CLI

Проба MUST окремо встановлювати виявлення, дозвіл, підключення, перелік інструментів та читання для кожного CLI. За доступності штатного виклику без моделі вона перевіряє маркер через цей клієнт без зміни сервера.

#### Scenario: Без моделі доступний лише список
- **WHEN** Claude Code показує `Connected`, Cursor Agent або Codex повертає інструменти Browser
- **THEN** зараховано лише підтверджені етапи, читання через CLI залишається непідтвердженим незалежно від прямого stdio

### Requirement: Окремі запити агентам

Після безкоштовних перевірок кондуктор MUST окремо перевірити доступність агентів. Лише він може виконати до трьох окремих спроб на кожний доступний CLI з чинною авторизацією. Кожна спроба MUST обмежитися одним коротким запитом відкрити локальну адресу й назвати прихований маркер через portable Browser.

#### Scenario: Агент відповів правильно
- **WHEN** відповідь збігається з новим маркером, відсутнім у запиті та URL
- **THEN** успіх зараховано лише за доказу фактичного виклику перевіреного Browser для цієї сторінки, без іншого каналу

#### Scenario: Подальші спроби недоступні
- **WHEN** клієнт відсутній, доступ заблоковано, потрібен вхід або вичерпано бюджет
- **THEN** кондуктор фіксує причину й припиняє спроби для цього клієнта без зміни глобальних дозволів та розкриття даних входу

### Requirement: Висновок пілоту

Україномовний звіт MUST навести версії, SHA-256 архіву, повторювані кроки, рівні доказів, невдачі й пропуски. Результат пілоту та виконання вимоги чотирьох клієнтів оцінюються окремо.

#### Scenario: Підтверджено частину шляхів
- **WHEN** Amp перевірено лише статично, а Cursor Agent перевірено окремо від Desktop
- **THEN** повний паритет залишається непідтвердженим, заглушки й native browser не зараховуються
- **AND** для платного етапу зазначено кількість спроб, обмеження, час, токени й вартість на клієнт, невідомі значення позначено `null`

### Requirement: Verified Browser profiles

The free probe SHALL validate the complete generated record for each client, including the exact Codex Playwright list, and verify the unchanged Browser-only entry and launcher in each disposable profile. It MUST use no MCP configuration override.

#### Scenario: Missing or altered field
- **WHEN** generation or copying drops a Codex name, adds an environment value, changes the launcher or introduces an extra server into the test profile
- **THEN** the probe blocks the affected path before trusting any tools or page read

#### Scenario: Free client operations
- **WHEN** the isolated probe starts Codex or Cursor Agent
- **THEN** Codex uses plain `app-server` without a model turn, and Cursor Agent enables Browser before listing tools in its own trusted temporary Git project
- **AND** a sandbox-off retry occurs only once after an explicit browser sandbox failure inside offline bwrap, never on the host

### Requirement: Authorized Browser follow-up for project preparation

For the project preparation follow-up, only the conductor MAY make model requests. It MUST first perform the free checks and limit each available, already authorized Codex, Cursor Agent or Claude Code CLI to one short request outside the checkout using only the verified Browser, an isolated temporary profile, a disposable loopback page and normal host sandbox settings.

#### Scenario: Proof of reading
- **WHEN** a request names a fresh loopback URL and omits the independent random marker
- **THEN** success requires the exact marker, evidence of the verified Browser call for that URL, the matching browser page request and no alternative channel
- **AND** discovery, an intended call or a correct guess alone cannot establish success

#### Scenario: Missing proof or access
- **WHEN** access, authorization, isolation or trustworthy Browser evidence is unavailable
- **THEN** skip or stop that client without retries, installing Amp, login, copying credentials or changing real settings
- **AND** clean up after every outcome and append a sanitized Ukrainian account of versions, package hash, steps, evidence, attempts, time, tokens, cost and blockers without replacing earlier results
- **AND** use null for unknown measurements, state a specific cause only when proven and leave unsupported parity claims open
