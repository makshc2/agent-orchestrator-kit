## Purpose

tiered-review — requirements merged from change lean-pipeline-v2.

## Requirements

### Requirement: Скриптовий Tier 1 перед LLM-review

Команда `npx agent-orchestrator-kit gate-check --review <name>` SHALL виконувати детерміновані перевірки: `openspec validate --strict --type change`, task-контракт-лінт, наявність секцій `Non-goals` і `Acceptance criteria` в proposal.md, наявність непорожніх ADDED/MODIFIED/REMOVED/RENAMED секцій у delta specs і перевірку заголовків delta проти main specs тим самим кодом, що й `archive --sync` (`planSpecSync`).

#### Scenario: Точна відповідність назв

- **WHEN** Tier 1 звіряє заголовки
- **THEN** Кожен заголовок `### Requirement:` у MODIFIED і REMOVED та кожен `FROM:` у RENAMED MUST байт-у-байт існувати в `openspec/specs/<capability>/spec.md`, а кожен заголовок ADDED і кожен `TO:` у RENAMED MUST NOT там існувати. Порівняння точне, без толерантності до регістру чи пробілів, бо archive відмовить за тих самих умов.

#### Scenario: Текст помилки синхронізації

- **WHEN** перевірка виявляє конфлікт
- **THEN** Кожен конфлікт SHALL потрапляти в `errors` тим самим рядком, який archive друкує як sync conflict (`<capability>: MODIFIED requirement not found in main spec: "<name>"`, `REMOVED requirement not found in main spec`, `ADDED requirement already exists in main spec`, `RENAMED requirement not found in main spec`, `RENAMED target already exists in main spec`).

#### Scenario: Повторна перевірка під час archive

- **WHEN** main spec відсутня або змінюється до archive
- **THEN** Capability без main spec приймає лише ADDED. Перевірка конфліктів в archive лишається чинною: main spec може змінитись між propose і archive. Команда `/opsx:review` MUST запускати Tier 1 до читання артефактів LLM-ом.

#### Scenario: Падіння Tier 1 завершує review без LLM-читання

- **GIVEN** change, що не проходить task-контракт-лінт або validate
- **WHEN** виконується `/opsx:review <name>`
- **THEN** у чат виводиться REQUEST CHANGES з помилками gate-check, `review.md` записується з `Verdict: REQUEST CHANGES`, phase-субагент не спавниться, артефакти LLM не читає

#### Scenario: Tier 1 OK передає скорочений чекліст у Tier 2

- **GIVEN** change, що проходить `gate-check --review`
- **WHEN** спавниться `spec-reviewer`
- **THEN** його чекліст містить лише LLM-перевірки (узгодженість артефактів, конфлікти з main specs, scope creep, самодостатність тасків) без пунктів, які вже покрив Tier 1

#### Scenario: MODIFIED-заголовок, відсутній у main spec, падає в Tier 1

- **GIVEN** delta `openspec/changes/<name>/specs/auth/spec.md` має `## MODIFIED Requirements` із заголовком `### Requirement: Old Requirement`, а `openspec/specs/auth/spec.md` містить лише `### Requirement: Old Req`
- **WHEN** виконується `gate-check --review <name> --json`
- **THEN** `pass` є `false`, exit code 1
- **AND** `errors` містить `auth: MODIFIED requirement not found in main spec: "Old Requirement"`
- **AND** той самий рядок для заголовка `old req` або `Old  Req` (регістр, подвійний пробіл) — без нормалізації

#### Scenario: RENAMED проходить Tier 1 і падає на відсутньому FROM

- **GIVEN** delta містить лише `## RENAMED Requirements` з `- FROM: \`### Requirement: Old Req\`` і `- TO: \`### Requirement: Renamed Req\``, а main spec має `Old Req` і не має `Renamed Req`
- **WHEN** виконується `gate-check --review <name> --json`
- **THEN** `pass` є `true` і `errors` не містить `no non-empty`
- **AND** якщо FROM відсутній у main spec — `errors` містить `auth: RENAMED requirement not found in main spec: "<from>"`
- **AND** якщо TO уже існує в main spec — `errors` містить `auth: RENAMED target already exists in main spec: "<to>"`

### Requirement: apply-notes.md при APPROVE

При вердикті APPROVE reviewer MUST записати `openspec/changes/<name>/apply-notes.md` (≤ 20 рядків): критичні констрейнти, підводні камені, що не чіпати, команди перевірки. Це єдиний додатковий файл, дозволений reviewer-у поруч із `review.md`.

#### Scenario: APPROVE створює дистилят для apply

- **GIVEN** review завершився APPROVE
- **WHEN** перевіряється директорія change
- **THEN** існують `review.md` (`Verdict: APPROVE`) і `apply-notes.md` з констрейнтами для виконавця

### Requirement: Вичерпний скан Tier 2 до вердикту

Після проходження `gate-check --review` `spec-reviewer` MUST завершити повний LLM-чекліст Tier 2 і повний скан артефактів change (proposal.md, design.md, tasks.md, усі delta specs, згадані main specs і шляхи репозиторію) **до** запису вердикту в `review.md`. Він MUST NOT зупинятись на першому blocking-знаходженні. Один пункт чекліста ✗ усе одно SHALL давати `Verdict: REQUEST CHANGES`, але файл MUST перелічити **кожне** blocking-знаходження цього проходу.

#### Scenario: Межі Required Before Apply

- **WHEN** рев’юер класифікує зауваження
- **THEN** Косметичні зауваження MUST NOT потрапляти в Required Before Apply. Наявні вимоги «Скриптовий Tier 1 перед LLM-review» і «apply-notes.md при APPROVE» лишаються чинними; сценарій «Падіння Tier 1 завершує review без LLM-читання» MUST NOT змінюватись.

#### Scenario: Один ✗ не обрізає решту blocking

- **GIVEN** change пройшов `gate-check --review` і в артефактах є щонайменше два незалежні blocking-дефекти (наприклад design-поведінка без вимоги в delta і таск, чий `Do:` не виконується без design.md)
- **WHEN** виконується Tier 2 `/opsx:review <name>`
- **THEN** `review.md` має `Verdict: REQUEST CHANGES`
- **AND** Required Before Apply містить обидва дефекти, а не лише перший знайдений
- **AND** кожен пункт чекліста Tier 2 позначений ✓ або ✗

#### Scenario: Косметика лишається поза Required Before Apply

- **GIVEN** Tier 2 знайшов один blocking і одну косметичну примітку
- **WHEN** записується `review.md` з `Verdict: REQUEST CHANGES`
- **THEN** Required Before Apply містить лише blocking
- **AND** косметика потрапляє в Findings як Minor або в Notes, не в Required Before Apply

### Requirement: Схема review.md на REQUEST CHANGES і повторному review

Після Tier 2 будь-який `review.md` з `Verdict: REQUEST CHANGES` і будь-який повторний Tier 2 review MUST містити секції з цими заголовками (англійські імена в шаблонах): `Checklist`, `Findings`, `Required Before Apply`, `Previous findings`. У Findings SHALL бути відра Blocker, Major, Minor (або еквівалентні іменовані відра); порожні відра дозволені. Checklist MUST перелічити кожен пункт чекліста Tier 2 з ✓ або ✗.

#### Scenario: Історія зауважень

- **WHEN** Tier 2 звітує про попередні знахідки
- **THEN** Заголовок `Previous findings` ALWAYS присутній після будь-якого Tier 2 проходу. Якщо попереднього `review.md` не було — тіло є літеральним рядком `none — first review cycle`. Якщо був — кожен попередній пункт Required Before Apply MUST з’явитись як `resolved` або `unresolved` з однорядковим evidence.

#### Scenario: Формат відмови Tier 1

- **WHEN** review завершується на Tier 1
- **THEN** Запис після падіння лише Tier 1 MUST містити рядок `**Source:** gate-check`, MUST перелічити помилки скрипта, MUST NOT мати секцію `## Checklist` і MUST NOT вимагати заповненого LLM-Checklist. Parent-запис цього T1 `review.md` є прийнятим винятком з вимоги pipeline-subagents «parent MUST NOT сама писати вердикт».

#### Scenario: T2 REQUEST CHANGES має всі обов'язкові секції

- **GIVEN** Tier 1 пройшов, перед спавном `review.md` не існував, і `spec-reviewer` ставить REQUEST CHANGES
- **WHEN** записується `openspec/changes/<name>/review.md`
- **THEN** файл містить заголовки Checklist, Findings, Required Before Apply і Previous findings
- **AND** Findings має відра Blocker, Major, Minor
- **AND** Checklist не порожній: кожен пункт T2 позначений ✓ або ✗
- **AND** тіло Previous findings є літеральним рядком `none — first review cycle`

#### Scenario: T1-only RC не вимагає LLM-Checklist

- **GIVEN** `gate-check --review` завершився з exit ≠ 0
- **WHEN** parent записує `review.md` з `Verdict: REQUEST CHANGES`, рядком `**Source:** gate-check` і без секції `## Checklist`
- **THEN** файл перелічує помилки скрипта
- **AND** phase-субагент не спавниться
- **AND** порожній LLM-Checklist не є порушенням цієї вимоги
- **AND** цей запис parent-а є прийнятим винятком з «parent MUST NOT сама писати вердикт»

### Requirement: Повнота повторного review і той самий клас дефекту

Пізніший `/opsx:review` після існуючого `review.md` MUST трактувати попередній punch list як вхід: прочитати існуючий `review.md` перед overwrite, перенести punch list у Previous findings і все одно виконати повний чекліст плюс скан того самого класу дефекту в усіх артефактах.

#### Scenario: Класи дефектів Tier 2

- **WHEN** рев’юер визначає межі повторного сканування
- **THEN** Клас дефекту для цього rescan — лише LLM-only, наприклад: інший таск, чий `Do:` не виконується без design.md; інша design-поведінка без вимоги в delta; інший drift proposal↔tasks; інший згаданий заголовок/шлях, якого немає. Класи Tier 1 (відсутня секція proposal, порожня підсекція delta, провал validate / task-contract) NEVER входять у same-class rescan Tier 2.

#### Scenario: Повнота confirmation review

- **WHEN** рев’юер підтверджує виправлення
- **THEN** Confirmation review після вичерпного propose MUST виконати ту саму повноту; він MUST NOT вважатись третім discovery-циклом, але MUST NOT зупинятись на першому новому leftover. Файл MUST NOT бути однопунктовим RC, який називає лише перший leftover і залишає інші знайдені blocking поза Required Before Apply.

#### Scenario: Re-review переносить попередній punch list

- **GIVEN** існуючий `review.md` з трьома пунктами Required Before Apply
- **WHEN** виконується наступний Tier 2 `/opsx:review <name>`
- **THEN** спеціаліст читає існуючий `review.md` перед overwrite
- **AND** нова секція Previous findings містить усі три пункти зі статусом `resolved` або `unresolved` і однорядковим evidence
- **AND** reviewer усе одно завершує повний чекліст до вердикту

#### Scenario: Confirmation не дробить leftover того самого класу

- **GIVEN** попередній RC назвав один таск, чий `Do:` не виконується без design.md, а після propose в `tasks.md` лишились ще два таски без конкретного `Do:`
- **WHEN** виконується confirmation `/opsx:review <name>`
- **THEN** якщо вердикт REQUEST CHANGES, Required Before Apply перелічує всі знайдені такі таски цього проходу
- **AND** файл MUST NOT містити лише перший leftover як єдиний blocking
- **AND** reviewer MUST NOT додавати в цей rescan класи Tier 1

### Requirement: Перевірка заголовків conductor-ом після Tier 2

Після звіту `spec-reviewer` conductor MUST перевірити `review.md` з `Verdict: REQUEST CHANGES`: наявні обов’язкові заголовки схеми і Checklist не порожній. Перед першим спавном conductor MUST зафіксувати, чи існував `review.md`, і передати цей факт плюс шлях до файла в spawn-промпт.

#### Scenario: Єдина повторна спроба

- **WHEN** conductor отримує неконформний файл
- **THEN** Якщо перевірка падає, conductor MUST один раз переспавнити `spec-reviewer` з причиною відхилення і списком обов’язкових заголовків. Якщо другий файл знову неконформний, conductor MUST закрити сесію з `## Blocked`, назвати відсутні заголовки і поставити next command `/opsx:review <name>`; відхилений файл не є прийнятим вердиктом.

#### Scenario: Межі редагування review.md

- **WHEN** conductor обробляє результат Tier 2
- **THEN** Conductor MUST NOT сам редагувати `review.md`. Ця перевірка застосовується після Tier 2, не до T1-запису від gate-check. На APPROVE conductor і далі перевіряє наявність `apply-notes.md` і MUST NOT переписувати файли спеціаліста.

#### Scenario: Порожній Checklist після T2 блокує сесію

- **GIVEN** `spec-reviewer` повернув `Status: done` і `review.md` з `Verdict: REQUEST CHANGES` без секції Checklist або з порожнім Checklist
- **WHEN** conductor перевіряє звіт
- **THEN** він один раз переспавнює `spec-reviewer` з причиною відхилення і списком обов’язкових заголовків
- **AND** вміст файлу лишається без правок conductor-а

#### Scenario: Другий неконформний RC веде в review, не в propose

- **GIVEN** conductor уже один раз відхилив T2 `review.md` за відсутніми заголовками і переспавнив `spec-reviewer`
- **AND** другий файл знову неконформний (немає обов’язкового заголовка або Checklist порожній)
- **WHEN** conductor закриває сесію
- **THEN** `handoff.md` має `## Blocked` із названими відсутніми заголовками
- **AND** next command є `/opsx:review <name>`
- **AND** відхилений файл не є прийнятим вердиктом, тож NEXT-AFTER-RC не застосовується

#### Scenario: T1 RC без LLM-Checklist не блокується цією перевіркою

- **GIVEN** parent записав `review.md` після падіння `gate-check --review` з рядком `**Source:** gate-check` і без `## Checklist`, без спавну `spec-reviewer`
- **WHEN** сесія йде в Session Exit
- **THEN** відсутність заповненого LLM-Checklist MUST NOT вважатись провалом parent heading check

### Requirement: Next command після REQUEST CHANGES є propose

Після прийнятого (schema-conforming) `Verdict: REQUEST CHANGES` (Tier 1 або Tier 2) Session Exit next command SHALL бути `/opsx:propose <name>`. NEXT-AFTER-RC застосовується лише до прийнятого RC; відхилений неконформний файл не є прийнятим вердиктом і MUST NOT мапитись на `/opsx:propose`.

#### Scenario: Маршрут після прийняття чи відхилення вердикту

- **WHEN** conductor обирає наступну команду залежно від вердикту
- **THEN** Після другого неконформного T2 файла next command SHALL бути `/opsx:review <name>`. Він MUST NOT бути негайним `/opsx:review <name>` після прийнятого RC. Після `Verdict: APPROVE` next command SHALL лишатись `/opsx:apply <name>`. Шаблони `/opsx:review` MUST NOT вказувати «потім знову `/opsx:review`» як next command після прийнятого RC.

#### Scenario: T2 RC веде в propose

- **GIVEN** прийнятий schema-conforming `review.md` містить `Verdict: REQUEST CHANGES` після Tier 2
- **WHEN** закривається review-сесія
- **THEN** `handoff.md` / pasted prompt починається з `/opsx:propose <name>`
- **AND** не починається з `/opsx:review <name>`

#### Scenario: APPROVE веде в apply

- **GIVEN** `review.md` містить `Verdict: APPROVE`
- **WHEN** закривається review-сесія
- **THEN** next command є `/opsx:apply <name>`

### Requirement: Метрика discovery loops не більше двох

Шаблони kit (`templates/.agents/skills/agent-orchestration/SKILL.md` і `templates/AGENTS.md`) SHALL описувати health-метрику: Spec review discovery loops ≤ 2 — опційний цикл Tier 1 structural RC плюс один семантичний RC Tier 2. У skill точна форма рядка — `Spec review discovery loops: ≤ 2` (з двокрапкою; smoke regex MUST збігатися саме з цією формою). Confirmation `/opsx:review` з очікуваним APPROVE після вичерпного propose MUST NOT рахуватись discovery loop.

#### Scenario: Формулювання цілі та анти-патерн

- **WHEN** шаблони описують цикли review
- **THEN** Текст MUST NOT лишати «Spec review loops: ≤ 1» як ціль. Анти-патерн one-finding review loop SHALL бути названий у цих шаблонах. Після Request Changes skill MUST містити фразу `run `/opsx:propose <name>` to fix the punch list`.

#### Scenario: Skill більше не цілить ≤ 1 discovery loop

- **WHEN** після apply читається `templates/.agents/skills/agent-orchestration/SKILL.md`
- **THEN** метрика містить «Spec review discovery loops: ≤ 2»
- **AND** текст пояснює, що confirmation APPROVE не є discovery loop
- **AND** рядок «Spec review loops: ≤ 1» відсутній
- **AND** файл містить «run `/opsx:propose <name>` to fix the punch list»

### Requirement: Propose проганяє Tier 1 до handoff на review

Команда `templates/.agents/commands/opsx-propose.md` і skill `templates/.agents/skills/openspec-propose/SKILL.md` MUST вимагати: після звіту `spec-architect` conductor сам запускає `npx agent-orchestrator-kit gate-check --review <name>` (Tier 1 pre-gate); рядок `**Gate:**` у звіті архітектора лише інформаційний і його не замінює, хоч би яке значення мав (зокрема `not run` чи відсутній рядок).

#### Scenario: Повторний запуск архітектора

- **WHEN** pre-gate повертає помилки
- **THEN** Якщо exit ≠ 0, conductor MUST один раз переспавнити `spec-architect` з повним списком помилок gate-check (targeted fix) і MUST запустити gate-check повторно. Якщо exit усе ще ≠ 0, conductor MUST закрити сесію з `## Blocked`, перелічити помилки gate-check, що лишились, і поставити next command `/opsx:propose <name>`.

#### Scenario: Умова передачі на рев’ю

- **WHEN** conductor формує підказку для наступної сесії
- **THEN** Handoff на `/opsx:review <name>` без exit 0 MUST NOT відбуватись: рядок Prompt у розділі **Output** обох файлів і перший рядок промпта в Session Exit команди MUST пропонувати `/opsx:review <name>` лише після exit 0, а інакше — `## Blocked` і `/opsx:propose <name>`.

#### Scenario: Однаковий pre-gate для всіх режимів propose

- **WHEN** conductor повторює propose
- **THEN** Правило SHALL діяти однаково для першого propose, re-propose після Tier 2 REQUEST CHANGES і structure-only re-propose після T1-only REQUEST CHANGES (рядок `**Source:** gate-check` без `## Checklist`). Conductor MUST NOT сам виправляти proposal/design/specs/tasks за помилками gate-check.

#### Scenario: Маршрут після невдалого pre-gate

- **WHEN** guide маршрутизує заблоковану зміну
- **THEN** Стан «є `proposal.md`, немає `review.md`, gate-check exit ≠ 0» після `## Blocked` MUST маршрутизуватись на `/opsx:propose <name>` і в `openspec-guide` (MODIFIED-вимога pipeline-subagents «openspec-guide маршрутизує REQUEST CHANGES на propose»).

#### Scenario: Незалежність перевірок quick та review

- **WHEN** команда запускає власну перевірку Tier 1
- **THEN** `/opsx:quick` не має окремої propose-сесії і цей pre-gate не отримує; свій Tier 1 він запускає за вимогою «Quick проходить легке рев'ю, коли review обов'язковий». Pre-gate є адитивним: вимога «Скриптовий Tier 1 перед LLM-review» лишається чинною, і `/opsx:review` MUST і далі сам запускати Tier 1 до читання артефактів LLM-ом; вимога «Метрика discovery loops не більше двох» і рядок `Spec review discovery loops: ≤ 2` не змінюються; логіка, regex і вивід `gate-check --review` не змінюються.

#### Scenario: Відсутня Acceptance criteria виправляється в тій самій propose-сесії

- **GIVEN** `spec-architect` повернув `Status: done`, а `proposal.md` не має заголовка `## Acceptance criteria`
- **WHEN** conductor запускає `npx agent-orchestrator-kit gate-check --review <name>`
- **THEN** exit ≠ 0, і conductor один раз переспавнює `spec-architect` з повним списком помилок gate-check
- **AND** після виправлення повторний `gate-check --review <name>` дає exit 0
- **AND** next command сесії є `/opsx:review <name>`

#### Scenario: Повторний провал pre-gate закриває propose як Blocked

- **GIVEN** conductor уже один раз переспавнив `spec-architect` з помилками gate-check
- **AND** повторний `gate-check --review <name>` знову дає exit ≠ 0
- **WHEN** conductor закриває сесію
- **THEN** `handoff.md` має `## Blocked` з помилками gate-check, що лишились
- **AND** next command є `/opsx:propose <name>`, а не `/opsx:review <name>`
- **AND** підсумок сесії за розділом **Output** не пропонує `Run /opsx:review <name> in a fresh session` і не каже, що pre-gate пройдено
- **AND** conductor не редагував proposal/design/specs/tasks сам
- **AND** `openspec-guide`, викликаний для цього change до нового propose, теж називає next command `/opsx:propose <name>`

#### Scenario: Pre-gate діє і для structure-only re-propose

- **GIVEN** `review.md` з `Verdict: REQUEST CHANGES`, рядком `**Source:** gate-check` і без `## Checklist`
- **WHEN** виконується `/opsx:propose <name>` і `spec-architect` виправив лише помилки gate-check
- **THEN** conductor усе одно запускає `gate-check --review <name>` до handoff
- **AND** handoff на `/opsx:review <name>` відбувається лише при exit 0

#### Scenario: Review і далі запускає Tier 1 сам

- **GIVEN** propose завершився з `gate-check --review <name>` exit 0
- **WHEN** виконується наступний `/opsx:review <name>`
- **THEN** review MUST знову запустити `gate-check --review <name>` до спавну `spec-reviewer`
- **AND** рядок `Spec review discovery loops: ≤ 2` у `templates/.agents/skills/agent-orchestration/SKILL.md` не змінений

### Requirement: Шаблонні умови виходу Architect включають Tier 1 pre-gate

Шаблони kit, що описують умови виходу propose, MUST називати `gate-check --review` як pre-gate перед handoff на review.

#### Scenario: Покриття шаблонів та README

- **WHEN** перевіряють точки виходу propose
- **THEN** вимога діє в усіх наведених місцях
- розділ `### propose → review` у `templates/.agents/skills/agent-orchestration/SKILL.md`: команда `npx agent-orchestrator-kit gate-check --review <name>` з вимогою exit 0, один re-spawn `spec-architect` і вихід `## Blocked` з `/opsx:propose <name>`;
- Orchestration Checklist того ж skill;
- абзац «Quality gates:» у `templates/AGENTS.md`;
- речення про двоярусний review у `templates/CLAUDE.md`;
- рядок CLI ↔ Cursor для `/opsx:propose` у `templates/.agents/skills/openspec-howto/SKILL.md`;
- блок **Exit gate:** розділу Role 2 Architect у `README.md`.

#### Scenario: Перевірка конкретного розділу skill

- **WHEN** smoke-тест перевіряє шаблони
- **THEN** `templates/AGENTS.md` MUST лишатись коротшим за 4000 символів. `test/smoke.test.js` SHALL асертити `gate-check --review` у `opsx-propose.md`, у `openspec-propose/SKILL.md` і у зрізі skill між `### propose → review` та `### review → apply`. Для skill потрібен саме зріз: whole-file match хибно-позитивний через рядок маршрутизації `/opsx:review`.

#### Scenario: Skill називає pre-gate в умовах виходу Architect

- **GIVEN** kit після apply цього change
- **WHEN** читається зріз `templates/.agents/skills/agent-orchestration/SKILL.md` від `### propose → review` до `### review → apply`
- **THEN** зріз містить `gate-check --review` і `## Blocked`
- **AND** рядок `Spec review discovery loops: ≤ 2` поза зрізом не змінений

#### Scenario: AGENTS.md і CLAUDE.md згадують pre-gate propose

- **WHEN** читаються `templates/AGENTS.md` і `templates/CLAUDE.md`
- **THEN** кожен містить речення, що propose запускає `gate-check --review` як pre-gate і передає на review лише при exit 0
- **AND** `templates/AGENTS.md` коротший за 4000 символів

### Requirement: Tier 1 попереджає про бюджет розміру артефактів

Команда `gate-check --review <name>` SHALL міряти в байтах `proposal.md`, `design.md`, `tasks.md` і всі delta specs change (інші файли change не рахуються) і SHALL повідомляти про перевищення двох стартових порогів: `tasks.md` більше 60 000 B і сума цих файлів більше 150 000 B (порівняння строге `>`). Кожне повідомлення MUST містити виміряне значення, ліміт і пораду розбити change на зрізи, кожен у бюджет.

#### Scenario: Режими бюджету артефактів

- **WHEN** зміна перевищує бюджет
- **THEN** Режим задає `pipeline.artifact_budget: warn|strict|off` у `.agents/orchestrator.yaml` (відсутнє або невідоме значення — `warn`): `warn` SHALL друкувати повідомлення як warnings без зміни exit code, `strict` SHALL додавати їх до `errors` (exit 1), `off` SHALL не міряти і не друкувати нічого.

#### Scenario: Розпізнавання ключа конфігурації

- **WHEN** CLI читає конфігурацію бюджету
- **THEN** CLI MUST читати цей ключ тим самим рядковим reader-ом, що й решту `pipeline.*` (як `pipeline.archive_after_merge`): лише як прямий дочірній ключ top-level блоку `pipeline:`; рядки-коментарі і той самий ключ під іншою секцією MUST NOT впливати на результат; файл без блоку `pipeline:` читається попереднім regex-fallback-ом (перше входження ключа); невалідне значення, відсутній ключ і відсутній файл дають `warn`.

#### Scenario: Значення за замовчуванням і формат JSON

- **WHEN** перевіряють інтерфейс бюджетів
- **THEN** Шаблон `templates/orchestrator.yaml` SHALL містити `artifact_budget: warn` у блоці `pipeline:`. Формат `gate-check --review --json` MUST лишатись `{pass, errors}`.

#### Scenario: warn попереджає про завеликий change

- **GIVEN** change із `tasks.md` 102 718 B і сумою 203 753 B, ключ `pipeline.artifact_budget` не задано
- **WHEN** виконується `gate-check --review <name>`
- **THEN** вивід містить `artifact budget: tasks.md is 102718 B (limit 60000 B)` і `artifact budget: proposal+design+tasks+delta specs total 203753 B (limit 150000 B)` разом із порадою розбити change на зрізи
- **AND** exit code 0

#### Scenario: Спрацьовує лише сума

- **GIVEN** change із `tasks.md` 22 799 B і сумою 189 427 B
- **WHEN** виконується `gate-check --review <name>`
- **THEN** вивід містить лише повідомлення про суму (`total 189427 B (limit 150000 B)`), повідомлення про `tasks.md` немає, exit code 0

#### Scenario: Change у межах бюджету мовчить

- **GIVEN** change із сумою 116 395 B (`tasks.md` 40 679 B) або 32 407 B, або із `tasks.md` рівно 60 000 B і сумою рівно 150 000 B
- **WHEN** виконується `gate-check --review <name>`
- **THEN** вивід не містить `artifact budget`

#### Scenario: Ключ читається як решта pipeline.*

- **GIVEN** `.agents/orchestrator.yaml` має у `pipeline:` рядок `# artifact_budget: off` перед `artifact_budget: strict`, а під `roles.verifier:` — `artifact_budget: off`
- **WHEN** CLI читає конфігурацію
- **THEN** режим бюджету дорівнює `strict`
- **AND** файл без блоку `pipeline:` з `artifact_budget: off` на верхньому рівні дає `off`, а значення `loud`, відсутній ключ чи відсутній файл дають `warn`

#### Scenario: strict дає помилки, off нічого

- **GIVEN** `pipeline.artifact_budget: strict` і change із сумою 203 753 B
- **WHEN** виконується `gate-check --review <name> --json`
- **THEN** `pass` є `false`, exit code 1, а `errors` містить обидва повідомлення про бюджет
- **AND** за `pipeline.artifact_budget: off` той самий change не дає жодного повідомлення про бюджет і exit code 0

### Requirement: review.md schema gate

Команда `gate-check --review-md <name>` SHALL детерміновано перевіряти `openspec/changes/<name>/review.md` за схемою `/opsx:review` і завершуватись exit 1 з переліком помилок, інакше exit 0; з `--json` SHALL друкувати `{pass, errors[]}`.

#### Scenario: Єдиний вердикт і виняток Tier 1

- **WHEN** гейт перевіряє вердикт і джерело
- **THEN** Перевірки: файл існує; у ньому рівно один рядок `Verdict:` (та сама регулярка, що в `parseReviewVerdict`; другий збіг є помилкою) зі значенням, що починається з APPROVE або REQUEST CHANGES (без урахування регістру, суфікс на кшталт `✓` дозволений); для Tier 1 запису (рядок точно `**Source:** gate-check` і немає заголовка Checklist) вердикт MUST бути REQUEST CHANGES, інших перевірок немає.

#### Scenario: Заголовки та додаткові файли Tier 2

- **WHEN** гейт перевіряє секції Tier 2
- **THEN** Для Tier 2 MUST бути заголовок `Previous findings`; для REQUEST CHANGES MUST бути непорожні `Checklist`, `Findings` з відрами Blocker, Major, Minor і `Required Before Apply`; для APPROVE MUST існувати `apply-notes.md` не довший за 20 рядків. Заголовки порівнюються без урахування регістру і рівня, відро Findings може бути й рядком `**Blocker**`, додаткові секції дозволені й не перевіряються.

#### Scenario: Невалідна назва або відсутній каталог

- **WHEN** гейт не може знайти зміну
- **THEN** Ім'я, що не є безпечним ім'ям change, і відсутній `openspec/changes/<name>/` SHALL давати exit 1 з помилкою `invalid change name: <name>` або `change not found: <name>`.

#### Scenario: Відхилення звіту за результатом скрипта

- **WHEN** conductor звіряє звіт із файлом
- **THEN** Після звіту `spec-reviewer` команда `/opsx:review` MUST звірити `Verdict:` у `review.md` з вердиктом зі звіту і запустити цей режим замість ручної перевірки заголовків: exit ≠ 0 відхиляє файл (conductor MUST NOT його переписувати), далі один re-spawn зі списком помилок скрипта і списком обов'язкових заголовків, а після другої відмови `## Blocked` і next command `/opsx:review <name>`; T1-запис parent-а не перевіряється.

#### Scenario: Валідний приклад APPROVE

- **WHEN** автор формує зразок для спеціаліста
- **THEN** `spec-reviewer` MUST записувати `review.md` так, щоб цей режим проходив; приклад APPROVE `review.md` в `opsx-review.md` MUST містити розділ `Previous findings` (літерал `none — first review cycle`), щоб скопійований зразок проходив. Наявна вимога «Перевірка заголовків conductor-ом після Tier 2» лишається чинною: скрипт є способом цієї перевірки.

#### Scenario: Конформні Tier 2 і Tier 1 файли проходять

- **GIVEN** `review.md` у форматі R4 (`Verdict: APPROVE`, `## Checklist summary`, `## Previous findings`) з `apply-notes.md` на 20 рядків, або RC у форматі pregate із зайвою секцією, або T1-запис з `**Source:** gate-check` без Checklist
- **WHEN** виконується `gate-check --review-md <name>`
- **THEN** `pass` є `true` і exit code 0

#### Scenario: Приклад APPROVE у шаблоні проходить скрипт

- **GIVEN** блок-приклад APPROVE `review.md` з `opsx-review.md` і `apply-notes.md` на 3 рядки
- **WHEN** виконується `gate-check --review-md <name>`
- **THEN** `pass` є `true` і exit code 0

#### Scenario: Синтетичні порушення падають

- **GIVEN** `review.md` без рядка `Verdict:`, або з двома такими рядками, або RC без `Required Before Apply`, або Tier 2 без `Previous findings`, або APPROVE без `apply-notes.md` чи з 21 рядком
- **WHEN** виконується `gate-check --review-md <name> --json`
- **THEN** `pass` є `false`, exit code 1, а `errors` називає відповідне порушення

#### Scenario: Архівні review.md

- **GIVEN** `review.md` усіх архівних changes
- **WHEN** контракт-тест застосовує `checkReviewMd` до кожного
- **THEN** проходять усі, крім changes з явного списку в тесті (вони передують схемі `Previous findings`)
- **AND** помилки цих changes стосуються лише `Previous findings` або `apply-notes.md`

#### Scenario: Небезпечне ім'я і відсутній change

- **GIVEN** ім'я `../x` або ім'я неіснуючого change
- **WHEN** виконується `gate-check --review-md <name> --json`
- **THEN** `pass` є `false`, exit code 1, а `errors` містить `invalid change name: ../x` або `change not found: <name>`

#### Scenario: Conductor запускає скрипт після Tier 2

- **GIVEN** `spec-reviewer` повернув `Status: done`, а `review.md` з `Verdict: REQUEST CHANGES` не має `Required Before Apply`
- **WHEN** conductor запускає `gate-check --review-md <name>`
- **THEN** exit code 1, conductor один раз переспавнює `spec-reviewer` зі списком помилок скрипта і списком обов'язкових заголовків та не редагує файл
- **AND** якщо другий файл знову не проходить скрипт, сесія закривається з `## Blocked` і next command `/opsx:review <name>`

### Requirement: Quick проходить легке рев'ю, коли review обов'язковий

Команда `templates/.agents/commands/opsx-quick.md` MUST читати `pipeline.require_spec_review` (відсутній файл чи ключ означає `true`). Якщо значення `false`, quick MUST NOT запускати review.

#### Scenario: Послідовність команд quick

- **WHEN** quick потребує review
- **THEN** Якщо `true`, quick MUST у тій самій сесії між validate і apply:
- запустити `npx agent-orchestrator-kit gate-check --review <name>`; за exit ≠ 0 один раз переспавнити `spec-architect` з усіма помилками і повторити запуск;
- заспавнити `spec-reviewer` у quick-режимі, тобто згадати `/opsx:quick` у spawn-промпті;
- запустити `npx agent-orchestrator-kit gate-check --review-md <name>`, який має завершитись з exit 0.

#### Scenario: Ліміт повторних спроб quick

- **WHEN** перевірка quick виявляє проблеми
- **THEN** Parent MUST NOT пропускати цей крок і MUST NOT сам писати `review.md`. REQUEST CHANGES дає один повторний цикл architect → reviewer. Якщо після нього лишається REQUEST CHANGES або Tier 1 і далі падає, сесія MUST закриватись з `## Blocked` і next command `/opsx:propose <name>`.

#### Scenario: Критерії вердикту quick

- **WHEN** спеціаліст отримує завдання quick
- **THEN** Інструкція `templates/.agents/subagents/spec-reviewer.md` MUST описувати quick-режим:
- той самий LLM-only checklist і ті самі правила читання;
- REQUEST CHANGES лише за Blocker: таск не виконується з Files/Do/Done-when, конфлікт із main spec, delta суперечить таскам;
- Major і Minor ідуть в `apply-notes.md` і `**Risks:**`;
- рядок `**Mode:** quick` під вердиктом;
- схема `review.md` і правило `apply-notes.md` (не більше 20 рядків) не змінюються.

#### Scenario: Сумісність quick зі стандартними перевірками

- **WHEN** quick проходить гейт CI та archive
- **THEN** Такий `review.md` є справжнім Tier 2 записом, тому CI-гейт і archive Gate 1 приймають quick-зміну без жодних обходів. Логіка `gate-check` не змінюється.

#### Scenario: Quick у профілі з обов'язковим review пише справжній review.md

- **GIVEN** `.agents/orchestrator.yaml` з `require_spec_review: true` і зміна, створена `/opsx:quick`
- **WHEN** `gate-check --review <name>` завершився з exit 0 і `spec-reviewer` у quick-режимі повернув APPROVE
- **THEN** `review.md` містить рівно один рядок `Verdict: APPROVE`, рядок `**Mode:** quick` і заголовок `Previous findings`
- **AND** `gate-check --review-md <name>` завершується з exit 0
- **AND** apply виконується в тій самій сесії без промпта наступної сесії

#### Scenario: Quick у профілі mvp не запускає review

- **GIVEN** `require_spec_review: false`
- **WHEN** виконується `/opsx:quick <name>`
- **THEN** інструкція не вимагає ні `gate-check --review`, ні spawn `spec-reviewer`

### Requirement: Покроковий вердикт Task verdicts

`spec-reviewer` і `/opsx:review` MUST писати в `review.md` блок `## Task verdicts`: один рядок на таск `<id> | ✓/✗ | причина`, і список УСІХ blockers за один прохід. Авторство блока обов'язкове; скрипт `gate-check --review-md` MUST NOT його вимагати (старі файли лишаються валідними).

#### Scenario: RC містить Task verdicts

- **GIVEN** Tier 2 знайшов blocker у таску 2.1 і не знайшов у 2.2
- **WHEN** `spec-reviewer` пише `review.md`
- **THEN** файл містить `## Task verdicts` з рядками `2.1 | ✗ | <причина>` і `2.2 | ✓ | <причина>`

#### Scenario: Файл без Task verdicts проходить скрипт

- **GIVEN** `review.md` у форматі до цього change без блока `Task verdicts`
- **WHEN** виконується `gate-check --review-md <name>`
- **THEN** `pass` є `true`, якщо решта схеми дотримана

### Requirement: Порядок повторного review

Повторне review MUST спершу перевірити кожен Previous finding (`resolved`/`unresolved` з evidence), потім виконати повний наявний чекліст Tier 2 і додатково скан тих самих LLM-only класів дефекту. Нових класів чекліста немає. Обмеження «той самий клас» стосується лише додаткового скану, не виключає решту пунктів чекліста і не охоплює класи Tier 1.

#### Scenario: Повний чекліст зберігається

- **GIVEN** попередній finding був про самодостатність таску, а виправлення створило конфлікт із main spec
- **WHEN** виконується повторне review
- **THEN** спершу фіксуються статуси Previous findings
- **AND** пункт чекліста про конфлікти з main specs виконується так само повно, як у першому review

### Requirement: Визначення blocker

`Required Before Apply` SHALL містити лише blockers: таск неможливо виконати; суперечність main specs чи Non-goals; суттєва суперечність між proposal, design, tasks і delta specs; поведінка design без покриття в delta чи tasks. Major і Minor, які виконавець apply виправляє в межах однозначного затвердженого контракту Files/Do/Done-when, MUST іти в необов'язкову секцію `## Fix During Apply`.

#### Scenario: Суперечність таску і delta є blocker

- **GIVEN** таск виконуваний, але приписує поведінку, протилежну його delta requirement
- **WHEN** `spec-reviewer` пише вердикт
- **THEN** це пункт `Required Before Apply`, вердикт REQUEST CHANGES, навіть якщо main specs і Non-goals не зачеплено

#### Scenario: Відсутнє покриття design є blocker

- **GIVEN** `design.md` описує поведінку, якої немає ні в delta specs, ні в tasks
- **WHEN** `spec-reviewer` пише вердикт
- **THEN** це blocker у `Required Before Apply`

#### Scenario: Виконуваний Minor іде у Fix During Apply

- **GIVEN** Minor виправляється в межах Files/Do/Done-when одного таску без вибору між варіантами
- **WHEN** `spec-reviewer` пише вердикт
- **THEN** пункт іде в `## Fix During Apply`, а не в `Required Before Apply`

### Requirement: APPROVE з Fix During Apply

Без blockers вердикт APPROVE, а пункти `## Fix During Apply` коротко дублюються в `apply-notes.md` (≤ 20 рядків). Виконавець apply MUST виправити кожен пункт під час таску, якого він стосується; пункт, що потребує рішення поза Files/Do/Done-when, іде в наявний escape valve (next command `/opsx:propose <name>`).

#### Scenario: Лише Fix During Apply дає APPROVE

- **GIVEN** Tier 2 знайшов один Minor, який виконавець може виправити, і жодного blocker
- **WHEN** `spec-reviewer` пише вердикт
- **THEN** `Verdict: APPROVE`, `review.md` має `## Fix During Apply`, а `apply-notes.md` коротко повторює пункт
- **AND** next command є `/opsx:apply <name>`

#### Scenario: Невиправний пункт іде в escape valve

- **GIVEN** `apply-notes.md` і `review.md` мають пункт Fix During Apply, який потребує рішення поза Files/Do/Done-when
- **WHEN** виконавець apply не може його виправити
- **THEN** він зупиняється за escape valve з next command `/opsx:propose <name>`

### Requirement: checkReviewMd і секція Fix During Apply

`checkReviewMd` SHALL вважати секцію `Fix During Apply` необов'язковою: без неї помилки немає. Якщо секція є (будь-який вердикт Tier 2), вона MUST бути непорожньою, інакше помилка `review.md: "Fix During Apply" section is empty`. Решта перевірок і Tier 1 запис лишаються без змін.

#### Scenario: Непорожня і порожня секція

- **GIVEN** конформний RC з непорожньою секцією `## Fix During Apply`, і той самий файл із порожньою секцією
- **WHEN** виконується `gate-check --review-md <name> --json`
- **THEN** перший дає `pass: true`, другий `pass: false` з помилкою про порожню секцію

### Requirement: Ключ review_fast_fix

Ключ `pipeline.review_fast_fix` SHALL читатись як `reviewFastFix`: `true` лише для точного скаляра `on`, і в секції `pipeline:`, і в legacy-читачі для конфігів без неї. Відсутній ключ, `off` і будь-яке інше значення (`maybe`, `onion`) дають `false`. Кожен `orchestrator.yaml` у `templates/` і `profiles/` MUST мати `review_fast_fix: off`.

#### Scenario: Типово вимкнено

- **GIVEN** `orchestrator.yaml` без ключа, з `review_fast_fix: off` або `review_fast_fix: maybe`
- **WHEN** CLI читає конфігурацію
- **THEN** `reviewFastFix` є `false`, а кожен `orchestrator.yaml` у `templates/` і `profiles/` містить `review_fast_fix: off`

#### Scenario: Legacy-читач вимагає точного значення

- **GIVEN** конфіг без блока `pipeline:` із `review_fast_fix: onion`, і окремо з `review_fast_fix: on`
- **WHEN** CLI читає конфігурацію
- **THEN** перший дає `reviewFastFix: false`, другий `true`

### Requirement: Придатність до fast-fix

Fast-fix SHALL бути доступним лише при `reviewFastFix` true і прийнятому Tier 2 RC (конформний за `gate-check --review-md`, з секцією Checklist), чий `Required Before Apply` стосується 1–2 тасків і не потребує змін `design.md` чи delta specs. Tier 1 запис (`**Source:** gate-check`, без Checklist) MUST NOT бути придатним. Conductor передає умову в spawn-prompt; architect повертає `**Fast-fix:** eligible (tasks: <ids>) | ineligible (<reason>)`.

#### Scenario: Tier 1 запис непридатний

- **GIVEN** `review_fast_fix: on` і `review.md` із `**Source:** gate-check` без Checklist
- **WHEN** conductor вирішує, чи вмикати fast-fix
- **THEN** fast-fix не вмикається, діє звичайний re-propose
- **AND** переписаний на APPROVE такий запис відхиляє `gate-check --review-md` (чинна поведінка схеми)

#### Scenario: Непридатний випадок іде звичайним шляхом

- **GIVEN** `review_fast_fix: on`, прийнятий Tier 2 RC, чий blocker потребує зміни `design.md`
- **WHEN** architect оцінює придатність
- **THEN** він виконує звичайний re-propose і повертає `**Fast-fix:** ineligible (<reason>)`
- **AND** next command є `/opsx:review <name>` у новій сесії

### Requirement: Межі architect у fast-fix

У fast-fix architect SHALL змінювати лише `tasks.md` і `apply-notes.md`. Це виняток із правила, що `apply-notes.md` пише reviewer: файл створюється або оновлюється, ≤ 20 рядків (критичні обмеження, пастки, що не чіпати, команди перевірки, виправлені таски). Architect MUST запустити `gate-check --review <name>` і повернути її exit code в `**Gate:**`.

#### Scenario: Перший цикл RC без apply-notes

- **GIVEN** прийнятий Tier 2 RC без `apply-notes.md`, придатний до fast-fix
- **WHEN** architect завершує fast-fix
- **THEN** `apply-notes.md` існує, має ≤ 20 рядків, а `git` показує зміни лише в `tasks.md` і `apply-notes.md`

### Requirement: Підтвердження і запис fast-fix

Після `gate-check --review` exit 0 conductor MUST запитати явне підтвердження користувача. Лише після «так» він замінює значення єдиного рядка `Verdict:` на `APPROVE (fast-fix, approved by user)` і додає `## Fast-fix`: дата, id виправлених тасків, `gate-check --review exit 0`, примітка «Tier 2 пропущено». Потім `gate-check --review-md <name>` MUST мати exit 0, інакше conductor відновлює початковий файл.

#### Scenario: Fast-fix проходить існуючі гейти

- **GIVEN** `review_fast_fix: on`, прийнятий Tier 2 RC з одним локальним blocker, виправлений `tasks.md`, оновлений `apply-notes.md`, `gate-check --review` exit 0 і підтвердження користувача
- **WHEN** conductor записує `Verdict: APPROVE (fast-fix, approved by user)` та `## Fast-fix`
- **THEN** `gate-check --review-md <name>` має exit 0 і `parseReviewVerdict` повертає значення, що починається з APPROVE
- **AND** запис є прийнятим винятком із «parent MUST NOT сама писати вердикт»

#### Scenario: Відмова користувача лишає RC

- **GIVEN** `gate-check --review` exit 0 після fast-fix, але користувач не підтверджує
- **WHEN** conductor завершує сесію
- **THEN** `review.md` лишається REQUEST CHANGES без змін, next command `/opsx:review <name>` у новій сесії

#### Scenario: Збій перевірки після запису

- **GIVEN** після переписування Verdict `gate-check --review-md <name>` має exit ≠ 0
- **WHEN** conductor обробляє результат
- **THEN** він відновлює початковий `review.md` і закриває сесію з next command `/opsx:review <name>`

### Requirement: Маршрут після fast-fix і незмінні гейти

Після успішного fast-fix next command SHALL бути `/opsx:apply <name>` у новій сесії, а `fast-fix` MUST бути записано в Decisions handoff. Читач вердикту, гейти apply/archive і запис Tier 1 MUST NOT змінюватись; при `review_fast_fix: off` поведінка `/opsx:propose` і RC → propose → review лишається без змін.

#### Scenario: Вимкнений fast-fix зберігає маршрут

- **GIVEN** `review_fast_fix: off` і review.md із Verdict REQUEST CHANGES
- **WHEN** завершується `/opsx:propose <name>` з `gate-check --review` exit 0
- **THEN** next command є `/opsx:review <name>`, а `review.md` conductor не змінює
