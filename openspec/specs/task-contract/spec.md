## Purpose

task-contract — requirements merged from change lean-pipeline-v2.

## Requirements

### Requirement: Машинно-перевірний формат тасків

Кожен таск у `tasks.md` change-у MUST містити індентовані поля `Files:`, `Do:`, `Done-when:`. Поле `Do:` MUST NOT містити неконкретних формулювань (наприклад «as needed», «if necessary», «update X» без деталей).

#### Scenario: Валідний таск проходить лінт

- **GIVEN** таск із заповненими `Files:`, `Do:` (конкретна зміна), `Done-when:` (перевірна умова)
- **WHEN** виконується `npx agent-orchestrator-kit gate-check --tasks <name>`
- **THEN** таск не породжує помилок у звіті

#### Scenario: Таск без контракту падає в strict-режимі

- **GIVEN** `pipeline.task_contract: strict` в `.agents/orchestrator.yaml` і таск без `Done-when:` або з «as needed» у `Do:`
- **WHEN** виконується `gate-check --tasks <name>`
- **THEN** exit code ≠ 0, звіт називає таск і відсутнє поле/заборонений патерн

#### Scenario: Warning-режим не блокує старі changes

- **GIVEN** `pipeline.task_contract: warn` (default) і таск без контрактних полів
- **WHEN** виконується `gate-check --tasks <name>`
- **THEN** exit code 0, звіт містить попередження щодо таска

#### Scenario: Неіснуючий Files-шлях падає в strict-режимі

- **GIVEN** `pipeline.task_contract: strict` і таск, у якого `Files:` містить неіснуючий шлях без префікса `new file:`
- **WHEN** виконується `gate-check --tasks <name>`
- **THEN** exit code ≠ 0, звіт називає таск і відсутній шлях

#### Scenario: Префікс new file дозволяє новий Files-шлях

- **GIVEN** `pipeline.task_contract: strict` і таск, у якого `Files:` містить `new file: <path>` для неіснуючого шляху
- **WHEN** виконується `gate-check --tasks <name>`
- **THEN** цей шлях не породжує помилки у звіті

### Requirement: Propose генерує контрактні таски

Шаблони propose (команда, skill, `openspec/config.yaml` rules) SHALL інструктувати архітектора писати кожен таск у контрактному форматі, самодостатнім для виконавця без читання design.md.

#### Scenario: Правила контракту в config template

- **GIVEN** проєкт після `init`
- **WHEN** читається `openspec/config.yaml` (або template kit-а)
- **THEN** rules.tasks містить вимоги Files/Do/Done-when і заборону неконкретних формулювань

### Requirement: Architect знає обов’язкові заголовки proposal і звітує Tier 1

Інструкція `templates/.agents/subagents/spec-architect.md` MUST вимагати в `proposal.md` англійські заголовки рівня 2 `## Non-goals` і `## Acceptance criteria`: з колонки 0, без перекладу і без bold-only міток. Ця вимога діє навіть тоді, коли шаблон схеми OpenSpec чи `openspec/config.yaml` їх не згадує, і для кожного spawn, зокрема з `/opsx:quick`.

#### Scenario: Самоперевірка архітектора

- **WHEN** architect працює в режимі propose
- **THEN** Коли architect заспавнений з `/opsx:propose` (перший propose, re-propose, structure-only re-propose), перед звітом він MUST:
- сам запустити `npx agent-orchestrator-kit gate-check --review <name>` (read-only);
- виправити в межах `openspec/changes/<name>/` усі помилки, які назвав gate-check;
- записати фінальний exit code у звіт рядком `**Gate:** gate-check --review exit <code>`.

#### Scenario: Скорочений обсяг quick

- **WHEN** architect працює в режимі quick
- **THEN** Коли architect заспавнений з `/opsx:quick`, він MUST зберегти легкий обсяг quick: короткий proposal з чотирма заголовками, таски в контрактному форматі і мінімальну delta з однією вимогою та одним `#### Scenario:`, бо `openspec validate --strict` відхиляє зміну без delta. Він MUST NOT запускати цей self-check і пише у звіт рядок `**Gate:** not run (/opsx:quick)`; Tier 1 для quick запускає conductor, коли review обов'язковий (вимога tiered-review «Quick проходить легке рев'ю, коли review обов'язковий»).

#### Scenario: Режим за замовчуванням

- **WHEN** промпт не називає батьківську команду
- **THEN** Правило вибору MUST бути вирішуваним без знання батьківської команди: spawn, чий промпт не згадує `/opsx:quick` чи quick-mode scope, architect MUST вважати spawn-ом з `/opsx:propose` і виконувати self-check.

#### Scenario: Формат звіту архітектора

- **WHEN** architect звітує про Tier 1
- **THEN** Report contract `spec-architect` SHALL містити рядок `**Gate:** gate-check --review exit <code>`. Запуск Tier 1 архітектором не є review власних артефактів і не замінює запуск pre-gate conductor-ом.

#### Scenario: Proposal без Acceptance criteria не виходить з architect мовчки

- **GIVEN** architect записав `proposal.md` із заголовком `## Non-goals`, але без `## Acceptance criteria`
- **WHEN** architect перед звітом запускає `npx agent-orchestrator-kit gate-check --review <name>`
- **THEN** gate-check повідомляє `proposal.md: missing "Acceptance criteria" section`
- **AND** architect додає заголовок `## Acceptance criteria` і повторює запуск
- **AND** звіт містить рядок `**Gate:** gate-check --review exit 0`

#### Scenario: Quick-режим не запускає self-check Tier 1

- **GIVEN** `spec-architect` заспавнений з `/opsx:quick` з легким обсягом (одна вимога в delta)
- **WHEN** architect завершує артефакти
- **THEN** інструкція `spec-architect.md` не вимагає від нього запускати `gate-check --review <name>` і виправляти артефакти під нього
- **AND** `proposal.md` усе одно має заголовки `## Non-goals` і `## Acceptance criteria`
- **AND** звіт містить рядок `**Gate:** not run (/opsx:quick)`

#### Scenario: Spawn без назви команди вважається propose

- **GIVEN** spawn-промпт `spec-architect` не згадує ні `/opsx:propose`, ні `/opsx:quick`, ні quick-mode scope
- **WHEN** architect завершує артефакти
- **THEN** інструкція `spec-architect.md` вимагає від нього запустити `npx agent-orchestrator-kit gate-check --review <name>` перед звітом
- **AND** звіт містить рядок `**Gate:** gate-check --review exit <code>`, а не `**Gate:** not run (/opsx:quick)`

#### Scenario: Перекладений заголовок не приймається

- **GIVEN** `proposal.md` має заголовок `## Критерії приймання (Acceptance criteria)` замість `## Acceptance criteria`
- **WHEN** architect запускає `gate-check --review <name>`
- **THEN** exit ≠ 0
- **AND** інструкція `spec-architect.md` вимагає точну англійську форму `## Acceptance criteria` з колонки 0

### Requirement: Якість Done-when у контракті тасків

Кожен `Done-when:` у `tasks.md` MUST перевіряти наявність нового стану, який приписує `Do:`, а не лише відсутність старого. Кількісна перевірка в `Done-when:` (`grep -c`, «рівно N рядків») MUST бути узгоджена з кодом або текстом, який приписує `Do:` того ж таску. `Do:` і `Done-when:` MUST NOT хардкодити мінливі значення репозиторію (поточний номер версії, дати, «верхній запис»); їх SHALL описувати як «поточне значення» плюс правило, що обчислюється на момент apply.

#### Scenario: Обов’язкові місця публікації правил

- **WHEN** kit поширює правила якості Done-when
- **THEN** Ці три правила SHALL бути в таких місцях:
- `templates/.agents/subagents/spec-architect.md`;
- блок Task contract у `templates/.agents/commands/opsx-propose.md` і `templates/.agents/skills/openspec-propose/SKILL.md`, з англійськими фразами «new state is present», «consistent with the code», «volatile repo values»;
- `rules.tasks` у `templates/openspec-config.yaml.example` і в копіях `profiles/mvp/openspec-config.yaml.example`, `profiles/vue3/openspec-config.yaml.example`.

#### Scenario: Межі автоматичного лінту

- **WHEN** CLI перевіряє контракти тасків
- **THEN** Правила лишаються текстовими інструкціями: `gate-check --tasks` і `gate-check --review` MUST NOT отримувати новий детермінований лінт якості Done-when.

#### Scenario: Кількісна перевірка узгоджена з Do

- **GIVEN** `Do:` таску приписує додати два рядки з підрядком X
- **WHEN** architect пише `Done-when:` для цього таску
- **THEN** `Done-when:` не вимагає «рівно 1 рядок» з X
- **AND** кількість у перевірці обчислена з baseline плюс те, що додає `Do:`, або перевірка є перевіркою наявності

#### Scenario: Мінлива версія описується правилом

- **GIVEN** таск має підняти номер версії в артефакті репозиторію
- **WHEN** architect пише `Do:` і `Done-when:`
- **THEN** вони описують значення як «поточне значення + 0.001», обчислене на момент apply, а не як літерал на кшталт `15.191`

#### Scenario: Перевірка лише відсутності старого значення недостатня

- **GIVEN** таск замінює застарілу дату `LAST_UPDATED`
- **WHEN** architect пише `Done-when:`
- **THEN** перевірка вимагає наявності нового значення, обчисленого за правилом на момент apply
- **AND** `Done-when:`, який проходить на незміненому дереві, не відповідає цій вимозі

#### Scenario: Без нового лінту

- **GIVEN** change, чий `Done-when:` порушує ці правила, але має поля `Files:`, `Do:`, `Done-when:`
- **WHEN** виконується `npx agent-orchestrator-kit gate-check --tasks <name>`
- **THEN** звіт лінта такий самий, як до цього change (правила застосовує architect, не лінт)

### Requirement: Стек-нейтральний openspec config template для node і generic

Kit SHALL постачати `templates/openspec-config.yaml.example` — стек-нейтральний fallback, який `resolveTemplate` бере, коли профіль не має власного `openspec-config.yaml.example` (`node`, `generic`). Файл MUST містити:
- плейсхолдери `{{PROJECT_NAME}}` і `{{LANG}}`;
- `rules.proposal` з вимогою точних заголовків `## Non-goals` і `## Acceptance criteria`;
- `rules.tasks` з контрактом Files/Do/Done-when, забороною неконкретних формулювань і трьома правилами якості Done-when.

#### Scenario: Екранування правил у YAML

- **WHEN** OpenSpec читає шаблон YAML
- **THEN** Файл MUST NOT містити Vue/Pinia-специфіки. Кожен пункт списків під `rules:` MUST бути YAML-рядком у подвійних лапках: неекранований `: ` робить пункт map-ом, і OpenSpec відкидає весь список rules артефакта з попередженням `must be an array of strings`; неекранований ` #` YAML мовчки обрізає як коментар.

#### Scenario: Створення прикладу і захист конфігурації

- **WHEN** користувач обирає профіль node або generic
- **THEN** `init --profile node` і `init --profile generic` SHALL створювати `openspec/config.yaml.example` із заміненими плейсхолдерами, коли `openspec/config.yaml` відсутній. Наявний `openspec/config.yaml` MUST NOT змінюватись під час `init` без `--force` і під час `update`.

#### Scenario: Перезапис із --force

- **WHEN** користувач примусово оновлює конфігурацію
- **THEN** `init --force --profile node|generic` тепер перезаписує наявний `openspec/config.yaml` цим template, як `init --force` уже робить для `vue3` / `mvp`; розділ `## Update` у `README.md` і запис у `CHANGELOG.md` `[Unreleased]` MUST про це попереджати і MUST NOT стверджувати без застереження, що наявний config не змінюється. Автоміграції немає: README і CHANGELOG описують ручне додавання правила. Профілі `vue3` і `mvp` і далі беруть власні файли.

#### Scenario: Node init ставить config example з Acceptance criteria

- **GIVEN** порожня директорія без `openspec/config.yaml`
- **WHEN** виконується `init --profile node --name NodeApp --lang uk`
- **THEN** існує `openspec/config.yaml.example`, що містить `Non-goals`, `Acceptance criteria` і `NodeApp`
- **AND** файл не містить незамінених `{{`

#### Scenario: Generic init ставить той самий fallback

- **GIVEN** порожня директорія без `openspec/config.yaml`
- **WHEN** виконується `init --profile generic`
- **THEN** існує `openspec/config.yaml.example` з `Acceptance criteria` і rules.tasks Files/Do/Done-when
- **AND** файл не містить `Vue` чи `Pinia`

#### Scenario: Rules доходять до openspec instructions

- **GIVEN** `templates/openspec-config.yaml.example`, скопійований як `openspec/config.yaml` у тимчасовий проєкт зі створеним change
- **WHEN** виконується `npx openspec instructions proposal --change <name> --json`
- **THEN** JSON має масив `rules`, що містить `## Acceptance criteria`
- **AND** stderr не містить `must be an array of strings`

#### Scenario: Наявний config.yaml не чіпається

- **GIVEN** проєкт з наявним `openspec/config.yaml`
- **WHEN** виконується `init --profile node` без `--force` або `update`
- **THEN** `openspec/config.yaml` лишається байт-у-байт незмінним
- **AND** розділ `## Update` у `README.md` пояснює, як вручну додати правило в подвійних лапках

#### Scenario: Release note не приховує перезапис при --force

- **GIVEN** `CHANGELOG.md` після apply цього change
- **WHEN** читається секція `[Unreleased]`
- **THEN** запис про config template каже, що `update` і `init` без `--force` не чіпають наявний `openspec/config.yaml`
- **AND** попереджає, що `init --force --profile node|generic` перезаписує його template-ом

### Requirement: Fix changes start with a failing regression test

For a change whose name starts with `fix-` or whose brief describes a bug fix, the architect SHALL make the first implementation task a regression test that fails on the unfixed code, with a `Done-when:` that names the test and states it fails before the fix and passes after. The rule stays a text instruction; no lint enforces it.

#### Scenario: Bug that a test can reproduce
- **GIVEN** a change named `fix-cursor-leftover-window`
- **WHEN** the architect writes `tasks.md`
- **THEN** task 1.1 adds a test whose `Done-when:` says it fails before the fix and passes after

#### Scenario: Bug without an automated reproduction
- **GIVEN** a fix change that no automated test can reproduce
- **WHEN** the architect writes the artifacts
- **THEN** `design.md` states why, and the first task records the manual reproduction steps

#### Scenario: Guideline is carried by the shipped texts
- **WHEN** the kit templates are read
- **THEN** `spec-architect.md`, `opsx-propose.md`, the propose skill and `templates/openspec-config.yaml.example` each contain the guideline
- **AND** `gate-check --tasks` and `gate-check --review` report exactly as before for the same inputs

### Requirement: Самоперевірка architect перед звітом

Перед звітом `spec-architect` MUST виконати чекліст: (a) після будь-якої правки `Do:` перечитати `Done-when:` цього й залежних тасків; (b) кожне твердження «X існує / відсутнє / на рядку N» про код перевірити читанням файлу і записати `path:line` поруч у артефакті; (c) кожну grep-умову `Done-when:` прогнати проти поточного коду, очікуваний результат MUST бути досяжним. Звіт MUST мати рядок `**Self-check:** done | not applicable`. Нового детермінованого лінту немає.

#### Scenario: Звіт має рядок Self-check

- **GIVEN** `spec-architect` завершив change з твердженнями про код і grep-умовами
- **WHEN** він повертає звіт за контрактом
- **THEN** звіт містить рядок `**Self-check:** done`
- **AND** `spec-architect.md`, `opsx-propose.md` і `openspec-propose/SKILL.md` мають ці три пункти

#### Scenario: Читання для верифікації дозволене

- **GIVEN** правило «Read narrowly» у `spec-architect.md`
- **WHEN** architect перевіряє твердження про код у `src/` або `bin/`
- **THEN** він читає потрібні діапазони рядків і не порушує правила

### Requirement: Підказка розміру change

Якщо change має понад 8 тасків або 4 і більше delta specs, `spec-architect` SHALL запропонувати розбиття на два changes і написати це в `**Risks:**`. Підказка MUST NOT блокувати propose і MUST NOT додавати помилку в `gate-check`.

#### Scenario: Дев'ять тасків дають пропозицію розбиття

- **GIVEN** `tasks.md` має дев'ять тасків
- **WHEN** architect формує звіт
- **THEN** `**Risks:**` пропонує розбиття на два changes
- **AND** `**Status:**` лишається `done`, якщо gate-check має exit 0

### Requirement: Поведінкові умови Done-when і приклади

Done-when SHALL віддавати перевагу поведінковим умовам (запуск тесту, спостережувана поведінка); `grep` дозволений лише для нечислової наявності чи відсутності; «рівно N» і «exactly N» заборонені, якщо таск не пояснює, чому точне число гарантоване. Кожне з чотирьох місць правила (architect, Task contract у propose і SKILL, `rules.tasks` у трьох конфіг-шаблонах) MUST мати пару прикладів good/bad з англійськими словами «behavioral», «exactly N».

#### Scenario: Поведінкова перевірка замість числового grep

- **GIVEN** `Do:` таску обгортає всі три присвоєння функцією `applyOverlay`
- **WHEN** architect пише `Done-when:`
- **THEN** `Done-when:` є запуском тесту або іншою поведінковою умовою, а не «рівно два входження `applyOverlay`»
- **AND** якщо `grep` лишився, він перевіряє нечислову наявність чи відсутність

#### Scenario: Приклади good/bad в усіх конфіг-шаблонах

- **GIVEN** `templates/openspec-config.yaml.example`, `profiles/mvp/openspec-config.yaml.example` і `profiles/vue3/openspec-config.yaml.example`
- **WHEN** читається `rules.tasks` кожного файла
- **THEN** кожен містить правило «behavioral», заборону «exactly N» і пару прикладів bad (`Do:` обгортає всі три присвоєння, `Done-when:` вимагає рівно двох збігів) та good (тест, що перевіряє всі три)
- **AND** профілі `mvp` і `vue3` містять також правила new state is present, consistent with the code і volatile repo values
