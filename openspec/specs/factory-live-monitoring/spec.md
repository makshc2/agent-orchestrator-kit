## Purpose

Requirements for factory-live-monitoring, introduced by change add-factory-live-journal. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Приватний атомарний журнал подій
Запуск ролей SHALL вести журнал `.agents/factory/events/NAME.json`: режим 0600, атомарний запис через тимчасовий файл і `rename`, без запису через символічні посилання. Збій запису журналу MUST NOT змінювати вивід, коди завершення чи контрольну точку запуску.

#### Scenario: Запис і права
- **WHEN** `runAgents` виконує виклик Architect із тестовим адаптером
- **THEN** файл `events/NAME.json` існує з режимом 0600, каталог `events` має режим 0700, тимчасових файлів не лишається

#### Scenario: Посилання вимикає журнал
- **WHEN** `.agents/factory/events` є символічним посиланням на інший каталог
- **THEN** цільовий каталог лишається порожнім, а вивід `runAgents` і код завершення збігаються з запуском без журналу

### Requirement: Закрита схема події без приватного вмісту
Запис виклику SHALL містити лише `seq`, роль, виконавця з фіксованої таблиці, фазу, дію, `startedAt`, `lastEventAt`, `endedAt` і токени зі станом; верх журналу лише `version`, `runId`, `limits`, `check`, `final`. Журнал і вивід MUST NOT містити промптів, підсумків, ідентичності тікета, `previous`, шляхів, імені файла адаптера й секретів; інший ключ чи значення поза переліком робить журнал нечитним.

#### Scenario: Приватні рядки
- **WHEN** ідентичність тікета, підсумок агента, `previous` і абсолютний шлях адаптера містять `PRIVATE`, а файл адаптера названо `sk-abc123-adapter.mjs`
- **THEN** ні файл журналу, ні текстовий вивід, ні JSON `status --live` не містять `PRIVATE`, `sk-abc123` чи абсолютного шляху, а виконавець дорівнює `adapter`

#### Scenario: Хибна схема
- **WHEN** у журнал вручну додано ключ `summary`
- **THEN** читач повертає стан нечитного журналу й не друкує жодного значення з файла

### Requirement: Токени очікуються, доки виклик не завершено
Для виклику без записаного результату `tokens.state` SHALL бути `pending`, а показ MUST містити `awaiting data` замість нулів. Після відповіді адаптера стан MUST бути `reported` із сумою або `absent`, якщо токенів немає; вхід і вихід MUST показуватись лише коли адаптер їх повернув. Збій після збереженого результату MUST NOT перетворювати `reported` на `unknown`.

#### Scenario: Виклик у польоті
- **WHEN** адаптер ще не завершив виклик, а `factory status NAME --live` запущено
- **THEN** рядок містить роль, дію `waiting-result` і `awaiting data`, без чисел токенів

#### Scenario: Сума без розкладу
- **WHEN** адаптер повертає `tokens: 9` без `inputTokens` і `outputTokens`
- **THEN** показ містить `total 9`, а вхід і вихід позначено `not reported`

#### Scenario: Відповідь Reviewer без вердикту
- **WHEN** адаптер Reviewer повертає суму токенів, але без `verdict`, і `runAgents` завершується відмовою
- **THEN** виклик у журналі має `tokens.state: reported` із тією самою сумою, що й `byRole.Reviewer.tokens`, і не `unknown`

### Requirement: Залишок бюджету з лімітів і контрольної точки
Показ SHALL обчислювати залишок токенів, вартості й виправлень так само, як `allowance`: глобальний ліміт, ліміт ролі, резерв Reviewer. Лічильник із невідомим використанням MUST мати стан `unknown`, вичерпаний `exhausted`, а залишок під час виклику MUST мати мітку, що витрати виклику очікуємо.

#### Scenario: Ліміт і резерв
- **WHEN** ліміт токенів 1000, використано 400, резерв Reviewer 300 за нульового використання Reviewer
- **THEN** залишок для Implementer дорівнює 300, для Reviewer 600

#### Scenario: Вартість невідома
- **WHEN** задано ліміт `costMicros`, а адаптер повертає `costMicros: null`
- **THEN** залишок вартості має стан `unknown`, а не число

### Requirement: Журнал належить запису про виклик
Показ SHALL позначати виклик чи перевірку плану без `endedAt` як `running` лише коли `runId` журналу дорівнює `id` запису `running/NAME.json`, команда запису `run`, а `callInfo` доводить живий процес. В іншому разі показ тривалості й токенів незакритого виклику MUST бути `unknown (no live proof)` без `awaiting data` і без тривалості, що росте; зсув годинника, застарілі події й запис від `verify` MUST NOT давати `running`.

#### Scenario: Крах після запуску
- **WHEN** журнал має незакритий виклик, а запис про виклик вказує на неіснуючий pid
- **THEN** показ містить `unknown (no live proof)` і не містить `running`

#### Scenario: Запис від чужої команди
- **WHEN** журнал від `run` має незакритий виклик, а живий запис `running/NAME.json` створено командою `verify` з іншим `id`
- **THEN** показ містить `unknown (no live proof)`, а `live.running` дорівнює `"unknown"`

### Requirement: Перевірка плану показується окремо від виклику
Виклик Architect SHALL бути закритий зі станом токенів `reported` або `absent` до початку локальної перевірки плану Tier 1. Перевірка MUST записуватись окремим полем `check` із `startedAt`, `lastEventAt`, `endedAt`, а не станом виклику.

#### Scenario: Перевірка плану триває
- **WHEN** `status --live` виконано під час `planningFeedback` із живим записом `run`
- **THEN** показ містить `plan-check running`, а виклик Architect має `endedAt` і токени `reported`

### Requirement: Новий запуск замінює застарілий журнал
Кожен запуск `runAgents` SHALL створювати журнал заново з власним `runId`, також коли наявний файл застарілий після краху чи нечитний. Запис MUST NOT пропускатися через чужий `runId`; лише символічне посилання чи не-звичайний файл на шляху журналу вимикає запис.

#### Scenario: Журнал після краху
- **WHEN** у `events/NAME.json` лежить незакритий виклик іншого `runId`, а новий `run` стартує після `factory resume`
- **THEN** після запуску файл має новий `runId` і нові виклики, без старих

#### Scenario: Нечитний файл
- **WHEN** `events/NAME.json` містить обірваний JSON
- **THEN** `status --live` друкує `monitoring: unknown (journal unreadable)` з кодом 0, а наступний `run` замінює файл валідним

### Requirement: Показ лише читає й вмикається опцією
`factory status NAME --live` і `factory watch NAME --live` SHALL лише читати файли й додавати до виводу рядки `Live …` (для `status --json` ключ `live` зі схеми design D8). Без `--live` вивід, JSON і коди завершення MUST лишатися побайтово незмінними. Нечитний чи відсутній журнал MUST давати `monitoring: unknown` або `no data` і код 0.

#### Scenario: Без запису
- **WHEN** `status --live` виконано в каталозі з журналом, знімок дерева файлів зроблено до і після
- **THEN** дерева, вмісти та mtime збігаються, код дорівнює 0

#### Scenario: Без опції вивід не змінюється
- **WHEN** `status NAME` і `status NAME --json` виконано до і після створення файла журналу в тому ж проєкті
- **THEN** обидва виводи збігаються побайтово
