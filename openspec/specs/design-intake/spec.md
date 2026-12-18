## Purpose

Optional design-intake phase: capture UI design into a durable brief so apply sessions do not depend on live Figma MCP.

## Requirements

### Requirement: Команда design-intake у шаблонах

Kit SHALL постачати команду-шаблон `templates/.agents/commands/opsx-design.md`, яка визначає роль Design Intake: одноразовий захват дизайну з будь-якого джерела у durable-артефакт зміни. Порядок джерел і правила захоплення лежать у спеціалісті `templates/.agents/subagents/design-intake.md`, який команда лише викликає і не повторює.

#### Scenario: Init встановлює команду

- **WHEN** виконується `agent-orchestrator-kit init` з будь-яким профілем
- **THEN** у проєкті створюється `.agents/commands/opsx-design.md`

#### Scenario: Дозволені шляхи запису

- **WHEN** агент виконує сесію `/opsx:design <name>`
- **THEN** команда дозволяє запис лише в `openspec/changes/<name>/design-brief.md` та `openspec/changes/<name>/assets/`
- **AND** команда забороняє редагування `src/` і будь-яких інших файлів

#### Scenario: Fallback ladder джерел

- **WHEN** агент читає спеціаліста `design-intake.md`
- **THEN** він документує порядок джерел: Figma MCP (одним проходом) → експортовані зображення → скріншоти → фото
- **AND** інструктує зберігати захоплений контекст у brief негайно, без повторних запитів до Figma під час apply
- **AND** команда `opsx-design.md` не містить цього порядку, а лише спавнить спеціаліста

### Requirement: Структура design brief

Спеціаліст design-intake (`templates/.agents/subagents/design-intake.md`) SHALL визначати структуру `design-brief.md` з секціями: Source (метадані джерела: file key, node ids, дата захвату), Structure (ієрархія layout), Tokens (кольори, типографіка, spacing), Reference images (перелік файлів у `assets/`), Constraints, Confidence notes. Команда `opsx-design.md` MUST NOT повторювати цей шаблон.

#### Scenario: Шаблон brief у спеціалісті

- **WHEN** агент створює `design-brief.md` за `design-intake.md`
- **THEN** файл містить щонайменше секції Source, Structure, Tokens, Reference images, Constraints

#### Scenario: Позначки впевненості для растрових джерел

- **WHEN** джерелом є скріншот або фото
- **THEN** виведені (не виміряні) значення у brief позначаються маркером впевненості
- **AND** правило маркерів лежить у `design-intake.md`, а не в команді

### Requirement: Роль design_intake у конфігурації

Шаблон `templates/orchestrator.yaml` та всі профілі (`generic`, `vue3`, `node`, `mvp`) SHALL містити роль `design_intake` з командою `/opsx:design` і режимом `brief-only`, а секція `pipeline` SHALL містити прапорець `require_design_brief` зі значенням за замовчуванням `false`. Ключ `roles.*.model_hint` не читає жоден код kit-а, тому шаблон і профілі MUST NOT містити його для жодної ролі.

#### Scenario: Роль у всіх профілях

- **WHEN** виконується init з профілем `generic`, `vue3`, `node` або `mvp`
- **THEN** `.agents/orchestrator.yaml` містить роль `design_intake` і `pipeline.require_design_brief: false`

#### Scenario: Шаблон без model_hint

- **WHEN** читається `templates/orchestrator.yaml` або будь-який `profiles/*/orchestrator.yaml`
- **THEN** файл не містить рядка `model_hint`
- **AND** роль `design_intake` і далі має `command: /opsx:design` і `mode: brief-only`

### Requirement: Brief-гейт у gate-check

Команда CLI `gate-check` SHALL, коли `pipeline.require_design_brief: true` і git diff торкається `src/`, вимагати наявності `design-brief.md` в активній зміні, з opt-out через рядок `Design: none` у `proposal.md` зміни.

#### Scenario: Brief відсутній — гейт падає

- **WHEN** `require_design_brief: true`, diff торкається `src/`, активна зміна не має `design-brief.md` і proposal не містить `Design: none`
- **THEN** `gate-check` завершується з non-zero exit code
- **AND** виводить підказку запустити `/opsx:design <name>`

#### Scenario: Brief присутній — гейт проходить

- **WHEN** `require_design_brief: true`, diff торкається `src/`, у зміні існує `design-brief.md`
- **THEN** brief-гейт проходить

#### Scenario: Не-UI зміна з opt-out

- **WHEN** `require_design_brief: true`, diff торкається `src/`, `design-brief.md` відсутній, але `proposal.md` містить рядок `Design: none`
- **THEN** brief-гейт проходить

#### Scenario: Прапорець вимкнено

- **WHEN** `require_design_brief: false` або відсутній
- **THEN** gate-check не перевіряє наявність brief

### Requirement: Видимість brief у status

Команда CLI `status` SHALL показувати для кожної активної зміни наявність design brief.

#### Scenario: Рядок brief у виводі

- **WHEN** виконується `agent-orchestrator-kit status` за наявності активних змін
- **THEN** для кожної зміни виводиться рядок `brief: yes` або `brief: no` поряд з tasks і review

### Requirement: Документація фази design-intake

Шаблони документації (`templates/AGENTS.md`, `templates/CLAUDE.md`, `templates/.agents/rules/agent-orchestration.mdc`, `templates/.agents/rules/openspec-workflow.mdc`, скіл `agent-orchestration`) та `README.md` kit SHALL описувати опційну фазу design, роль, гейт і формат маркера `Design: none`.

#### Scenario: Pipeline-діаграма з опційною фазою

- **WHEN** рендериться `templates/AGENTS.md`
- **THEN** pipeline показує опційну фазу design між explore і propose
- **AND** таблиця ролей містить рядок Design Intake з командою `/opsx:design`

#### Scenario: Правила згадують команду

- **WHEN** init встановлює `.agents/rules/`
- **THEN** `agent-orchestration.mdc` містить `/opsx:design` у списку Role Commands
- **AND** `openspec-workflow.mdc` містить мапінг `/opsx:design` → команда `opsx-design`

### Requirement: Автоматичне визначення джерела дизайну у Factory

`factory prompt` SHALL розпізнавати посилання на виділення Figma та описи візуальних задач українською й англійською у режимах auto та guided. Для задач із дизайном Factory SHALL показувати джерело, ролі та прогноз з урахуванням дизайну на рівні Standard або Strict. До підтвердження плану Factory MUST NOT робити мережеві запити до Figma, записувати бриф або викликати модель.

#### Scenario: Кілька фреймів в одному описі

- **WHEN** користувач надає посилання на мобільний і десктопний варіанти, зокрема дублікати
- **THEN** план показує унікальні виділення з їхніми ідентифікаторами
- **AND** зміна вибраного фрейму вимагає нового підтвердження

#### Scenario: Для верстки бракує джерела

- **WHEN** користувач просить зверстати сторінку без посилання або надає посилання на файл без виділення
- **THEN** Factory ставить запитання `designSource` про посилання на фрейм, локальне зображення, наявний стиль проєкту або відсутність дизайну
- **AND** вибір `none` зберігає звичайний маршрут без отримання дизайну

### Requirement: Одноразове отримання макета для Factory

Після підтвердження Factory SHALL зібрати локальний бриф і матеріали до першого виклику моделі. Токен Figma MUST NOT потрапляти в чат, збережений план, бриф, журнали чи запити до сховища зображень.

#### Scenario: Успішне отримання макета

- **WHEN** доступні вибрані фрейми та їхні PNG
- **THEN** Factory зберігає `design-brief.md` і `assets/` у каталозі зміни разом з даними про шари, стилі, компоненти та доступні зображення
- **AND** бриф містить попередження про відсутні додаткові матеріали
- **AND** планування, реалізація та рев’ю використовують ті самі локальні файли без повторного отримання з Figma

#### Scenario: Відсутній обов’язковий фрейм

- **WHEN** немає доступу, даних вибраного вузла або PNG фрейму
- **THEN** Factory повертає `design-blocked` до виклику агентів
- **AND** користувач може виправити доступ або замінити джерело та підтвердити оновлений план

#### Scenario: Зміна матеріалів між етапами

- **WHEN** після планування вміст брифу або локальних матеріалів змінився
- **THEN** Factory зупиняє продовження до відновлення узгоджених матеріалів

### Requirement: Агент дизайну у Factory

Після збереження брифу Factory SHALL зробити один виклик агента дизайну лише для читання на маршруті Architect і додати його рішення до брифу до фіксації дизайну. Агент MUST NOT записувати файли, відкривати Figma чи використовувати MCP. Його збій, пропуск чи непридатна відповідь MUST NOT зупиняти запуск. Вартість виклику SHALL зменшувати стелю запуску й бути видимою в результаті та `factory status`.

#### Scenario: Агент доповнює еталон

- **WHEN** підтверджено задачу з еталоном Figma або зображенням
- **THEN** бриф містить розділ `## Design decisions` зі станами, брейкпоінтами, темною темою та доступністю, а виведені значення позначено `inferred`
- **AND** зафіксований дизайн містить цей розділ, тож змінений бриф блокує продовження

#### Scenario: Без еталона агент проєктує сам

- **WHEN** джерелом є наявний стиль проєкту
- **THEN** агент проєктує екран за компонентами й токенами проєкту, а попередження про відсутній зразок не показується

#### Scenario: Збій агента не зупиняє запуск

- **WHEN** виклик не вдався, його пропущено через стелю нижче $0,50 чи відсутність режиму читання, або відповідь порожня чи містить токен
- **THEN** `design.warnings` називає фіксовану причину, а бриф залишається як зібрано
- **AND** запуск стартує

#### Scenario: Вартість знімається зі стелі

- **WHEN** виклик завершено з відомою вартістю
- **THEN** стеля запуску зменшується на цю вартість, але не нижче половини
- **AND** результат і `factory status` показують токени, вартість і знятий розмір
