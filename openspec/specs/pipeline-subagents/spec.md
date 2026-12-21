## Purpose

Визначає, як батьківська рольова сесія OpenSpec (conductor) делегує роботу спеціалізованим субагентам, яка таблиця маршрутизації постачається в шаблони, яких субагентів kit надає для кожної фази, як субагент звітує, і як Amp skill-wrappers забезпечують ізоляцію.

## Requirements

### Requirement: Conductor must delegate specialist work

Делегування conductor-а SHALL бути диференційованим за фазою. Для `/opsx:propose` і `/opsx:review` батьківська сесія MUST запускати відповідного спеціаліста (`spec-architect`, `spec-reviewer`) і MUST NOT сама писати артефакти чи вердикт.

#### Scenario: Делегування реалізації
- **WHEN** conductor виконує apply
- **THEN** Для `/opsx:apply` батьківська сесія MAY писати код і тести сама, керуючись `tasks.md` і `apply-notes.md`; спавн `code-writer`/`test-writer` дозволений для паралельних незалежних тасків або на явний запит користувача; `design-implementer` лишається обов'язковим для тасків із design-brief/Figma сигналом.

#### Scenario: Архівація через CLI
- **WHEN** зміну готово архівувати
- **THEN** Для archive спавн phase-субагентів заборонений — фаза виконується CLI-командою `agent-orchestrator-kit archive`, за замовчуванням людиною з терміналу (або opt-in CI); `/opsx:archive` — fallback, у якому батьківська сесія лише викликає цю CLI-команду, показує stdout, а на exit ≠ 0 друкує відмову зі stderr і зупиняється.

#### Scenario: Apply пише код у батькові по готовому плану

- **WHEN** агент виконує `/opsx:apply <name>` після APPROVE і береться за таск із заповненим контрактом (Files/Do/Done-when)
- **THEN** він MAY реалізувати таск безпосередньо в батьківській сесії
- **AND** MUST зупинитись (STOP, gap у handoff.md, next `/opsx:propose <name>`) якщо таск вимагає інформації поза контрактом, apply-notes і згаданими артефактами — імпровізація заборонена

#### Scenario: Propose не пише артефакти в батькові

- **WHEN** агент виконує `/opsx:propose <name>`
- **THEN** він MUST заспавнити `spec-architect` для створення `proposal.md`, `design.md`, `tasks.md` і delta specs
- **AND** після звіту conductor MAY лише перевірити шляхи і звіт, прогнати `npx openspec status --change "<name>"`, `npx openspec validate <name> --strict --type change` і Tier 1 pre-gate `npx agent-orchestrator-kit gate-check --review <name>`, та один раз переспавнити `spec-architect` з повним списком помилок gate-check
- **AND** conductor MUST NOT сам виправляти proposal/design/specs/tasks за помилками gate-check; якщо після одного re-spawn exit усе ще ≠ 0, сесія закривається з `## Blocked` і next command `/opsx:propose <name>`

#### Scenario: Archive без субагентів

- **WHEN** агент виконує `/opsx:archive <name>` (fallback, коли термінал чи CI були недоступні)
- **THEN** він MUST викликати `npx agent-orchestrator-kit archive <name>` і показати stdout
- **AND** на exit ≠ 0 MUST надрукувати відмову зі stderr і зупинитись
- **AND** MUST NOT спавнити `spec-archiver` чи виконувати merge/move вручну

### Requirement: Exclusive routing table in always-apply and commands

Kit SHALL постачати таблицю маршрутизації «фаза × сигнал → субагент» в `templates/.agents/rules/agent-orchestration.mdc` (`alwaysApply: true`), у skill `agent-orchestration` і в кожній команді `templates/.agents/commands/opsx-*.md`. Кожен субагент MUST мати в `description` позитивний тригер (`ALWAYS use for` / `Use proactively`) і негативний (`Do NOT use for`). Виняток: для fallback/optional-субагентів (`session-handoff`, `spec-archiver`, `code-reviewer`) достатньо `Use ...` з умовою запуску.

#### Scenario: Init installs routing in always-apply rule

- **WHEN** виконується `agent-orchestrator-kit init`
- **THEN** `.agents/rules/agent-orchestration.mdc` містить таблицю з рядками для `session-handoff`, `codebase-explorer`, `spec-architect`, `spec-reviewer`, `code-writer`, `spec-archiver`

#### Scenario: Spec review is not code review

- **WHEN** фаза `/opsx:review`
- **THEN** таблиця призначає `spec-reviewer`, а не `code-reviewer`
- **AND** `description` у `code-reviewer` забороняє використовувати його як гейт proposal до apply

#### Scenario: Fallback and optional agents state a condition

- **WHEN** читаються `description` агентів `session-handoff`, `spec-archiver` і `code-reviewer`
- **THEN** кожен містить тригер `use` (регістр не важливий) з умовою запуску: fallback-умова або «on request or before a PR/MR»
- **AND** кожен містить застереження `Do NOT use`, а `ALWAYS use` не містить жоден

### Requirement: Stage subagents for every OpenSpec phase

Kit SHALL постачати в `templates/.agents/subagents/` агентів: `openspec-guide`, `setup-doctor`, `session-handoff`, `codebase-explorer`, `design-intake`, `spec-architect`, `spec-reviewer`, `design-implementer`, `code-writer`, `test-writer`, `code-reviewer`, `spec-archiver`. Нові агенти MUST синхронізуватись у `.cursor/agents/` і `.claude/agents/` так само, як існуючі.

#### Scenario: Init installs new stage subagents

- **WHEN** виконується `agent-orchestrator-kit init`
- **THEN** у проєкті існують `.agents/subagents/session-handoff.md`, `codebase-explorer.md`, `design-intake.md`, `spec-architect.md`, `spec-reviewer.md`, `spec-archiver.md`

#### Scenario: Sync copies them to Cursor and Claude

- **WHEN** виконується `agent-orchestrator-kit sync --target all`
- **THEN** ті самі файли існують у `.cursor/agents/` і `.claude/agents/`

### Requirement: Specialist report contract and checkbox ownership

Субагент імплементації (`code-writer`, `design-implementer`, `test-writer`) MUST повертати структурований звіт зі статусом `done` або `blocked` і списком файлів. Він MUST NOT позначати чекбокси в `tasks.md`. Conductor MUST ставити `[x]` лише після звіту `done` і перевірки, що файли існують.

#### Scenario: Code-writer does not check tasks.md

- **WHEN** `code-writer` завершує таску
- **THEN** його інструкція забороняє змінювати чекбокси `tasks.md`
- **AND** інструкція `/opsx:apply` вимагає, щоб checkbox ставив conductor

### Requirement: Amp wrappers spawn in isolation

Генератор Amp skill-wrapper (`subagent-<name>`) SHALL додавати преамбулу: батьківський Amp MUST виконувати цей skill як ізольований субагент зі свіжим контекстом і MUST NOT виконувати тіло в головному треді.

#### Scenario: Generated wrapper contains spawn preamble

- **WHEN** `init` або `sync` генерує `.agents/skills/subagent-spec-architect/SKILL.md`
- **THEN** файл містить інструкцію spawn isolated subagent / not in the main thread

### Requirement: spec-reviewer виконує вичерпний скан і схему review.md

Інструкція `templates/.agents/subagents/spec-reviewer.md` (джерело generated Amp wrapper) MUST вимагати: не зупинятись на першому blocking; завершити повний чекліст Tier 2 і повний скан артефактів до вердикту; на REQUEST CHANGES і на повторному review писати секції Checklist, Findings (Blocker / Major / Minor), Required Before Apply, Previous findings; косметику не класти в Required Before Apply. Заголовок `Previous findings` ALWAYS присутній після будь-якого Tier 2 проходу.

#### Scenario: Історія зауважень
- **WHEN** рев’юер готує Previous findings
- **THEN** Якщо попереднього `review.md` не було — тіло є літеральним рядком `none — first review cycle`. Якщо був — кожен попередній пункт Required Before Apply як `resolved` | `unresolved` плюс однорядкове evidence. Спеціаліст MUST прочитати існуючий `review.md` перед overwrite.

#### Scenario: Повний перелік блокерів
- **WHEN** рев’юер знаходить блокер
- **THEN** Один ✗ SHALL давати REQUEST CHANGES з повним списком blocking цього проходу. Same-class rescan — лише LLM-only класи (інший таск, чий `Do:` не виконується без design.md; інша design-поведінка без вимоги в delta; інший drift proposal↔tasks; інший згаданий заголовок/шлях, якого немає). Класи Tier 1 NEVER входять у same-class rescan Tier 2.

#### Scenario: Шаблон spec-reviewer забороняє зупинку на першому blocking

- **WHEN** після apply читається `templates/.agents/subagents/spec-reviewer.md`
- **THEN** файл містить заборону зупинятись на першому blocking
- **AND** вимагає секції Checklist, Findings, Required Before Apply, Previous findings
- **AND** вимагає прочитати існуючий `review.md` перед overwrite
- **AND** вимагає повний скан proposal, design, tasks, delta specs і згаданих шляхів до запису вердикту

### Requirement: Parent вставляє чекліст Tier 2 у spawn spec-reviewer

Команда `/opsx:review` MUST передати ізольованому `spec-reviewer` повний чекліст Tier 2 у spawn-промпті, не покладатись на те, що субагент сам прочитає тіло `opsx-review.md`. Коли `.agents/orchestrator.yaml` має `project.stack: vue3`, промпт MUST містити пункти Vue 3 з того чекліста (`<script setup>` + Composition API, Pinia setup stores, Axios, конкретні шляхи `src/`, без стороннього UI-рефакторингу).

#### Scenario: Передумови делегування
- **WHEN** conductor перевіряє передумови Tier 2
- **THEN** Перед спавном conductor MUST зафіксувати, чи існував `review.md`, і передати цей факт плюс шлях до файла в spawn-промпт. Наявна вимога «спавнити spec-reviewer лише після проходження Tier 1» лишається чинною. Прийнятий виняток з вимоги main spec «parent MUST NOT сама писати вердикт»: коли `gate-check --review` падає, parent сам пише `review.md` з рядком `**Source:** gate-check` і без `## Checklist`, не спавнить `spec-reviewer`.

#### Scenario: Vue 3 пункти потрапляють в ізольований промпт

- **GIVEN** `project.stack: vue3` і Tier 1 пройшов
- **WHEN** conductor спавнить `spec-reviewer`
- **THEN** spawn-промпт містить повний чекліст Tier 2 включно з пунктами Vue 3
- **AND** spawn-промпт містить факт, чи існував `review.md`, і шлях до файла
- **AND** parent MUST NOT рев’ювати артефакти сам замість спеціаліста

#### Scenario: Не-vue3 стек не вимагає Vue пунктів у промпті

- **GIVEN** `project.stack` не є `vue3` і Tier 1 пройшов
- **WHEN** conductor спавнить `spec-reviewer`
- **THEN** spawn-промпт усе одно містить повний не-Vue чекліст Tier 2 (consistency, main specs, scope, task self-sufficiency)
- **AND** пункти Vue 3 MAY бути відсутні

### Requirement: Повторний propose після REQUEST CHANGES бере повний punch list

Інструкції `templates/.agents/commands/opsx-propose.md` і `templates/.agents/skills/openspec-propose/SKILL.md` MUST вимагати: якщо існує `review.md` з `Verdict: REQUEST CHANGES`, conductor MUST передати в spawn-промпт `spec-architect` шлях до `review.md`, вердикт і список Required Before Apply і MUST перевірити, що звіт закриває кожен пункт; parent MUST NOT сам редагувати proposal/design/specs/tasks.

#### Scenario: Повторне сканування
- **WHEN** архітектор отримав зауваження Tier 2
- **THEN** Інструкція `templates/.agents/subagents/spec-architect.md` MUST вимагати: architect MUST прочитати `review.md`, виправити кожен пункт Required Before Apply і повторно просканувати той самий клас дефекту в усіх артефактах change; MUST NOT зупинятись після виправлення лише перелічених рядків.

#### Scenario: Межі повторного сканування
- **WHEN** архітектор шукає аналогічні дефекти
- **THEN** Клас для propose-side rescan — ті самі LLM-only приклади, що й для Tier 2: інший таск, чий `Do:` не виконується без design.md; інша design-поведінка без вимоги в delta; інший drift proposal↔tasks; інший згаданий заголовок/шлях, якого немає. Класи Tier 1 NEVER входять у цей rescan.

#### Scenario: Лише структурні зауваження
- **WHEN** відмова надійшла від Tier 1
- **THEN** Виняток: якщо `review.md` містить рядок `**Source:** gate-check` і немає `## Checklist` (немає семантичного T2 списку), structure-only propose дозволений і MAY виправляти лише помилки gate-check. Контракт тасків Files/Do/Done-when лишається чинним; ця вимога сама не змінює спеку `task-contract` — правила якості Done-when і обов’язкових заголовків proposal задають окремі вимоги `task-contract`.

#### Scenario: T2 punch list не можна закрити частковим фіксом

- **GIVEN** `review.md` з `Verdict: REQUEST CHANGES` після Tier 2 і трьома пунктами Required Before Apply одного LLM-only класу
- **WHEN** виконується `/opsx:propose <name>`
- **THEN** spawn-промпт `spec-architect` містить шлях, вердикт і список Required Before Apply
- **AND** інструкція architect вимагає виправити всі три пункти
- **AND** вимагає rescan того самого LLM-only класу в proposal, design, tasks і delta specs
- **AND** забороняє завершитись після «виправив перелічене, other semantics unchanged» без цього rescan
- **AND** parent MUST NOT сам редагувати proposal/design/specs/tasks

#### Scenario: T1-only RC дозволяє structure-only propose

- **GIVEN** `review.md` з `Verdict: REQUEST CHANGES`, рядком `**Source:** gate-check` і без секції `## Checklist`
- **WHEN** виконується `/opsx:propose <name>`
- **THEN** інструкція дозволяє виправити лише перелічені структурні помилки gate-check
- **AND** MUST NOT вимагати семантичний same-class rescan на цьому проході

### Requirement: openspec-guide маршрутизує REQUEST CHANGES на propose

Субагент `templates/.agents/subagents/openspec-guide.md` MUST визначати next command так:
- Якщо є `proposal.md` без `review.md`, маршрут залежить від Tier 1.
- `review.md` містить `Verdict: REQUEST CHANGES` → `/opsx:propose <name>`;
- `review.md` містить `Verdict: APPROVE` і в `tasks.md` є незакриті `- [ ]` → `/opsx:apply <name>`.

#### Scenario: Перехід до apply
- **WHEN** guide визначає маршрут після вердикту
- **THEN** Інструкція MUST NOT мапити будь-який non-APPROVE `review.md` знову на `/opsx:review`. У кроці 4 файла змінюється лише пункт «`proposal.md` exists but no `review.md`»; пункт з `Verdict: APPROVE` і незакритими `- [ ]` у `tasks.md` лишається єдиною гілкою, що веде на `/opsx:apply <name>`.

#### Scenario: Перевірка перед першим review
- **WHEN** є `proposal.md` без `review.md`, зокрема після закриття сесії з `## Blocked`
- **THEN** guide запускає read-only Tier 1 `npx agent-orchestrator-kit gate-check --review <name>`
- **AND** exit 0 веде на `/opsx:review <name>`, exit ≠ 0 — на `/opsx:propose <name>` з цитатою помилок gate-check

#### Scenario: GUIDE більше не відправляє RC на повторний review

- **GIVEN** активна зміна з `review.md`, що містить `Verdict: REQUEST CHANGES`, і незакриті таски
- **WHEN** викликається `openspec-guide` для next command
- **THEN** точна наступна команда є `/opsx:propose <name>`
- **AND** відповідь MUST NOT рекомендувати `/opsx:review <name>` як next command

#### Scenario: Відсутній review.md лишається review

- **GIVEN** є `proposal.md` і немає `review.md`
- **AND** `npx agent-orchestrator-kit gate-check --review <name>` дає exit 0
- **WHEN** викликається `openspec-guide` для next command
- **THEN** точна наступна команда є `/opsx:review <name>`

#### Scenario: Провалений propose pre-gate без review.md веде на propose

- **GIVEN** є `proposal.md` і немає `review.md`, бо propose-сесія закрилась з `## Blocked` після одного re-spawn `spec-architect`
- **AND** `npx agent-orchestrator-kit gate-check --review <name>` дає exit ≠ 0
- **WHEN** викликається `openspec-guide` для next command
- **THEN** точна наступна команда є `/opsx:propose <name>`
- **AND** відповідь цитує помилки gate-check
- **AND** MUST NOT рекомендувати `/opsx:review <name>` як next command

#### Scenario: APPROVE з відкритими тасками лишається apply

- **GIVEN** `review.md` містить `Verdict: APPROVE` і `tasks.md` має хоча б один `- [ ]`
- **WHEN** викликається `openspec-guide` для next command
- **THEN** точна наступна команда є `/opsx:apply <name>`

### Requirement: Conductor не дублює розвідку спеціаліста

У `/opsx:propose` parent-conductor MUST NOT досліджувати репозиторій (grep/cat/sed по `bin/`, `src/`, специфікаціях чи чужих changes) ні до, ні після спавну `spec-architect`: розвідка належить спеціалісту.

#### Scenario: Вхідні дані й ліміт викликів
- **WHEN** conductor готує spawn
- **THEN** Conductor SHALL читати лише decision brief (за шляхом), `status` кіта і `handoff --restore`, а на re-propose, коли існує `review.md` з `Verdict: REQUEST CHANGES` (Tier 1 чи Tier 2), ще й цей `review.md`; SHALL заспавнити `spec-architect` щонайбільше за 5 викликів інструментів, включно з цим читанням, і SHALL передати в spawn-prompt шлях до brief (або дослівний опис користувача, якщо brief-файлу немає) і назву change, а на re-propose ще й шлях до `review.md`, його вердикт і список Required Before Apply, а не вставлений зміст чи дайджест власної розвідки.

#### Scenario: Перевірка звіту
- **WHEN** спеціаліст завершив propose
- **THEN** Після звіту conductor SHALL зробити щонайбільше 3 виклики (один shell-виклик: `openspec status`, перелік заявлених шляхів артефактів і `gate-check --review <name>`; потім persist сесії) і за зеленого гейта MUST NOT перечитувати артефакти; червоний гейт додає лише один re-spawn і один повторний `gate-check --review`. Попередження `artifact budget` conductor MUST передати користувачу в підсумку.

#### Scenario: Контроль виправлень
- **WHEN** архітектор звітує після повторного propose
- **THEN** Ця вимога доповнює «Conductor must delegate specialist work» і «Повторний propose після REQUEST CHANGES бере повний punch list» і не змінює їх: на re-propose conductor і далі MUST перевірити за звітом, що кожен пункт закрито, і MUST NOT сам редагувати proposal/design/specs/tasks.

#### Scenario: Зелений гейт без перечитування

- **GIVEN** `/opsx:propose <name>` і decision brief у git-tracked файлі
- **WHEN** conductor виконує сесію
- **THEN** він читає brief за шляхом, `status` і `handoff --restore` та спавнить `spec-architect` щонайбільше за 5 викликів, передаючи шлях до brief і назву change
- **AND** після звіту робить щонайбільше 3 виклики і за `gate-check --review` exit 0 не читає артефакти

#### Scenario: Червоний гейт дає один re-spawn

- **GIVEN** `gate-check --review <name>` після звіту architect-а завершився з exit ≠ 0
- **WHEN** conductor реагує
- **THEN** він один раз переспавнює `spec-architect` з повним списком помилок і запускає `gate-check --review` повторно
- **AND** не досліджує репозиторій сам

#### Scenario: Попередження бюджету доходить до користувача

- **GIVEN** `gate-check --review <name>` завершився з exit 0 і вивів рядок `artifact budget`
- **WHEN** conductor пише підсумок
- **THEN** підсумок дослівно передає це попередження і радить розбити change на зрізи в бюджет
- **AND** next command лишається `/opsx:review <name>`

#### Scenario: Re-propose читає review.md у межах бюджету

- **GIVEN** `/opsx:propose <name>` і `review.md` з `Verdict: REQUEST CHANGES` та списком Required Before Apply
- **WHEN** conductor виконує сесію
- **THEN** він читає `review.md` у межах тих самих 5 викликів до спавну і передає `spec-architect` шлях до `review.md`, вердикт і список Required Before Apply разом зі шляхом до brief і назвою change
- **AND** після звіту перевіряє, що кожен пункт закрито, не редагує proposal/design/specs/tasks сам і за зеленого гейта не перечитує артефакти

#### Scenario: Brief-файлу немає

- **GIVEN** `/opsx:propose` отримав лише опис від користувача
- **WHEN** conductor спавнить `spec-architect`
- **THEN** він передає опис дослівно, а розвідку виконує `spec-architect`

### Requirement: Спеціалісти читають вузько

`spec-architect` SHALL читати main specs за заголовками вимог (`grep -n '^### Requirement:'`) і лише ті вимоги, яких торкається delta або з якими вона може конфліктувати, а не цілий великий spec.

#### Scenario: Читання для Tier 2
- **WHEN** рев’юер визначає область перевірки
- **THEN** `spec-reviewer` SHALL читати повністю main spec кожної capability, якої торкається delta (`openspec/specs/<capability>/spec.md`), а решту main specs відбирати за заголовками вимог і читати кожну вимогу, з якою delta може конфліктувати; у разі сумніву він SHALL прочитати вимогу, бо конфлікт із main spec, пропущений у рев'ю, далі не ловить жоден гейт.

#### Scenario: Діапазони та повторні читання
- **WHEN** спеціаліст збирає контекст
- **THEN** Для обох спеціалістів: інші файли репозиторію понад 20 KB SHALL читатись діапазонами (якір ± 40 рядків); файли самого change (`openspec/changes/<name>/`: усі артефакти і наявний `review.md`) SHALL читатись повністю, один раз, бо цього вимагають вичерпний скан Tier 2 і повторний propose; спеціаліст MUST NOT перечитувати файл, уже прочитаний у сесії, і SHALL об'єднувати незалежні читання в один виклик. Виняток для `spec-reviewer`: він MAY перечитати файл, коли його текст уже не в контексті або знахідка залежить від точного формулювання.

#### Scenario: Перевищення бюджету
- **WHEN** gate-check повідомляє про artifact budget
- **THEN** `spec-architect` MUST NOT приховувати повідомлення `artifact budget`: у режимі `warn` він SHALL перелічити його в `**Risks:**` із пропозицією нарізки на зрізи, у режимі `strict` SHALL повернути `**Status:** blocked` з тією ж пропозицією в `**Risks:**` (єдиний виняток із кроку 6 інструкції architect: виправляти кожну помилку gate-check).

#### Scenario: Architect читає main spec за заголовками

- **GIVEN** delta торкається однієї вимоги великого main spec
- **WHEN** `spec-architect` готує артефакти
- **THEN** він отримує перелік заголовків вимог через grep і читає лише ту вимогу та суміжні, а не весь файл
- **AND** не читає вдруге файл, який уже читав у цій сесії

#### Scenario: Артефакти change не обрізаються діапазонами

- **GIVEN** `tasks.md` change понад 20 KB і наявний `review.md`
- **WHEN** `spec-reviewer` виконує скан перед вердиктом
- **THEN** він читає `tasks.md` і `review.md` повністю, по одному разу, а не діапазонами навколо якоря

#### Scenario: Reviewer читає main spec зачепленої capability повністю

- **GIVEN** delta change лежить у `specs/tiered-review/spec.md`, а `openspec/specs/tiered-review/spec.md` понад 20 KB
- **WHEN** `spec-reviewer` перевіряє конфлікти з main specs
- **THEN** він читає `openspec/specs/tiered-review/spec.md` повністю, а не лише вимоги, відібрані за заголовками
- **AND** решту main specs відбирає за заголовками вимог і читає кожну вимогу, з якою delta може конфліктувати, а в разі сумніву читає її

#### Scenario: Reviewer перечитує файл заради точного формулювання

- **GIVEN** знахідка `spec-reviewer` залежить від точного формулювання вимоги або текст файла вже не в його контексті
- **WHEN** він записує знахідку в `review.md`
- **THEN** він перечитує потрібний файл і цитує його за прочитаним, а не з пам'яті; заборона повторного читання на цей випадок не поширюється

#### Scenario: Бюджет у strict блокує architect

- **GIVEN** `pipeline.artifact_budget: strict` і `gate-check --review` повертає помилку `artifact budget`
- **WHEN** `spec-architect` складає звіт
- **THEN** `**Status:**` є `blocked`, а `**Risks:**` містить пропозицію розбити change на зрізи

### Requirement: Specialists own their artifact build steps

`spec-architect.md` SHALL contain the artifact build loop (`openspec new change`, `openspec status --change <name> --json`, `openspec instructions <id> --change <name> --json`, write to `resolvedOutputPath`) and `design-intake.md` SHALL contain the source ladder, capture rules, `design-brief.md` template and confidence markers. `opsx-propose.md`, `openspec-propose/SKILL.md` and `opsx-design.md` MUST point to the specialist instead of repeating those steps.

#### Scenario: Propose command has no build loop

- **WHEN** `opsx-propose.md` and `openspec-propose/SKILL.md` are read
- **THEN** neither contains `openspec instructions` nor "Delegate steps 3–5", and `spec-architect.md` contains `openspec instructions`

#### Scenario: Quick branch is preserved

- **WHEN** `spec-architect.md` is read after the move
- **THEN** it still contains the line `**Gate:** not run (/opsx:quick)` and the quick-mode scope

#### Scenario: Design command has no capture steps

- **WHEN** `opsx-design.md` and `design-intake.md` are read
- **THEN** `design-intake.md` contains the source ladder with the `figma-fetch` guidance and the `Confidence notes` section of the brief template
- **AND** `opsx-design.md` contains neither and still spawns `design-intake`

### Requirement: code-reviewer runs on request or before a PR on a non-empty diff

The `code-reviewer` description SHALL say it is used on request or before a PR/MR and keep its `Do NOT use for` clause. Its first step MUST run `git diff HEAD --stat -- <pipeline.src_glob>` (staged and unstaged), `git diff --stat <target-branch>...HEAD -- <pipeline.src_glob>` (commits) and list untracked source files; when all are empty it returns `Status: blocked` with `no implementation diff`. Its input MUST be `apply-notes.md` and `tasks.md`, not the proposal, design and every spec.

#### Scenario: No diff

- **WHEN** `code-reviewer` is spawned and every source diff probe is empty
- **THEN** it returns `Status: blocked` with `no implementation diff` and reviews nothing

#### Scenario: Staged changes count as a diff

- **WHEN** `code-reviewer` is spawned and the only source change is staged and not committed
- **THEN** `git diff HEAD --stat` lists it, so the reviewer does not return `no implementation diff`

### Requirement: Quick command has no time-box

`opsx-quick.md` SHALL keep its Guardrails (build/lint and test step, OpenSpec artifacts always written, one prompt only at final exit) and MUST NOT contain a time limit such as "Max ~3 hours"; the scope limit is the existing "1–3 files, clear scope, one behaviour".

#### Scenario: Guardrails after the edit

- **WHEN** `opsx-quick.md` Guardrails are read
- **THEN** they contain "emit exactly one only at final exit" and contain no "hours"

### Requirement: Writers explicitly load stack tech skills before authoring

The code-writer and test-writer prompts MUST require reading `project.stack` from `.agents/orchestrator.yaml` and loading applicable tech-skill files with the Read tool before writing code or tests, unless their full current contents have a verified delivery receipt in that same agent/context epoch. The instructions MUST state that skill rules take precedence over model defaults.

#### Scenario: Vue 3 implementation task

- **WHEN** code-writer handles a task for `stack: vue3`
- **THEN** its prompt requires `.agents/skills/javascript-core/SKILL.md` and `.agents/skills/vue-core/SKILL.md` for every task
- **AND** it explicitly names `.agents/skills/vue-pinia/SKILL.md` for stores and store usage, `.agents/skills/vue-axios/SKILL.md` for HTTP modules and interceptors, `.agents/skills/vue-router/SKILL.md` for routes and guards, `.agents/skills/vue-composables/SKILL.md` for composables, and `.agents/skills/vite/SKILL.md` for Vite configuration, plugins, environment variables, and builds
- **AND** it requires reading uncertain scope matches and points to the skills' `references/*.md` for deeper topics

#### Scenario: Vue 3 test task

- **WHEN** test-writer handles tests for `stack: vue3`
- **THEN** step 4 requires reading `.agents/skills/vue-testing/SKILL.md` and `.agents/skills/javascript-core/SKILL.md` before the existing AAA test-writing instructions

#### Scenario: Verified context delivery avoids duplicate reads

- **GIVEN** the agent context contains a complete applicable skill and a receipt for its current digest and epoch
- **WHEN** the writer starts authoring
- **THEN** this loading obligation is satisfied without another identical Read call
- **AND** absent, stale, partial, queued, or unsupported delivery retains the mandatory Read fallback

### Requirement: Tech-skill loading supports other stacks and missing files

Both writer prompts MUST make the Vue skill list conditional on `stack: vue3`, select equivalent installed skills from `.agents/skills/` for other stacks, and instruct the writer to report unavailable skill files as missing and continue without blocking.

#### Scenario: Generic or Node consumer

- **WHEN** either writer runs in a generic or Node consumer
- **THEN** its prompt directs it to equivalent installed implementation or testing skills for that stack
- **AND** the Vue 3 list is not an unconditional dependency

#### Scenario: A skill file is unavailable

- **WHEN** a relevant skill file is missing for either writer
- **THEN** its prompt requires a missing entry in the Skills report and continued work

### Requirement: Writer reports audit tech-skill reads

Code-writer and test-writer report contracts MUST include `**Skills:** read (paths), injected (paths), or missing (paths)` immediately after `Status:`. Existing generation MUST preserve the loading instructions and audit field in native IDE agents and Amp wrappers across all supported profiles.

#### Scenario: Report contract exposes loaded or missing paths

- **WHEN** either source writer prompt's report contract is read
- **THEN** its Skills field immediately follows Status and requests read paths, injected paths, or missing entries

#### Scenario: Profile generation preserves the writer contract

- **WHEN** the local kit initializes, updates, and synchronizes consumers for generic, mvp, node, and vue3
- **THEN** generated Claude and Cursor writer agents and Amp writer skill wrappers contain the source prompts' mandatory loading instructions and Skills field

#### Scenario: Audit does not infer compliance

- **WHEN** a hook submits full skill content with a current receipt
- **THEN** the writer reports injected rather than read and the receipt identifies submitted delivery when acknowledgment is unavailable
- **AND** incomplete reads, overflow, or unsupported delivery are disclosed as gaps, not fabricated read/injected entries

### Requirement: Parent apply instruction covers hook skill delivery states

The `/opsx:apply` command and `openspec-apply-change` skill SHALL carry one byte-identical parent skill-loading block covering: hooks disabled or identity unavailable (mandatory manual Read of resolved paths), hooks enabled (bind change/role/task/session, injected content only with a current same-context receipt), and platforms without context-capable events (manual Read fallback). `/opsx:quick` SHALL inherit it by referencing `/opsx:apply`.

#### Scenario: Twins carry identical parent guidance

- **WHEN** `opsx-apply.md` and `openspec-apply-change/SKILL.md` are compared
- **THEN** the parent skill-loading block is byte-identical in both and names the manual Read, bind-then-receipt, and unsupported-platform fallback states

#### Scenario: Hooks disabled or identity unavailable parent

- **WHEN** the parent starts apply with hooks disabled or without a session identifier
- **THEN** the instruction mandates manual Read of the resolved skill paths and never claims injection

#### Scenario: Hooks enabled parent binds before implementing

- **GIVEN** hooks are enabled and the native session identifier is known
- **WHEN** the parent reads the instruction
- **THEN** it binds change/role/task/session before implementing and accepts injected content only with a current same-context receipt

#### Scenario: Unsupported platform parent

- **GIVEN** hooks are enabled on a client whose current event cannot inject context
- **WHEN** the parent reads the instruction
- **THEN** it uses the manual Read fallback instead of waiting for a queued delivery

#### Scenario: Quick inherits the apply guidance

- **WHEN** `/opsx:quick` reaches its apply step
- **THEN** it follows `/opsx:apply` and applies the same parent skill-loading block without separate hook wording
