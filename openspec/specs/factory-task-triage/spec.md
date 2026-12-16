## Purpose

Requirements for factory-task-triage, introduced by change add-factory-task-triage. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Детермінована рекомендація режиму
Модуль triage SHALL повертати рекомендований режим Quick, Standard або Strict лише з полів запиту `files`, `quick`, `local`, `knownCheck`, `highRisk`, `description`, `paths`, `risks`, `dependencies`, без читання диска, мережі, дочірніх процесів чи викликів моделі. Режим MUST дорівнювати найвищому режиму серед причин, а запит лише зі старими полями MUST давати той самий режим, що й правило intake до цієї зміни. Сигнали опису MUST враховувати всі підтримувані мови одночасно.

#### Scenario: Старий запит
- **WHEN** запит має `files: 2`, `quick`, `local`, `knownCheck` true, `highRisk` false і без нових полів
- **THEN** рекомендація Quick з єдиною причиною `quick-eligible`

#### Scenario: Високий ризик
- **WHEN** запит має `highRisk: true` і `files: 1`
- **THEN** рекомендація Strict, перша причина `high-risk-flag`

#### Scenario: Чутливий шлях
- **WHEN** запит Quick-придатний, але `paths` містить `bin/agent-orchestrator.js`
- **THEN** рекомендація Standard із причиною `sensitive-path:bin/`

#### Scenario: Широкий чутливий обсяг
- **WHEN** `files` дорівнює 6 і `paths` містить `scripts/x.mjs`
- **THEN** рекомендація Strict із причиною `wide-sensitive-scope`

#### Scenario: Оголошений ризик
- **WHEN** `risks` містить `Security` і `files` дорівнює 1
- **THEN** рекомендація Strict із причиною `risk-declared:security`, а ризик `perf` дає лише Standard із `risk-other:perf`

#### Scenario: Змішаний опис
- **WHEN** український опис містить також англійський відповідник того самого ризику
- **THEN** прямий triage повертає один risk-keyword для категорії й зберігає пороги режимів

### Requirement: Причини та використані сигнали у виводі
Вивід triage SHALL містити `recommended`, масив `reasons` з елементами `tier`, `code`, `detail` і об'єкт `signals`. Причини MUST йти за порядком Strict, Standard, Quick, у межах режиму за фіксованим порядком правил, а `recommended` MUST дорівнювати режиму першої причини. Вивід triage MUST NOT містити текст `description`, лише знайдені ключові слова.

#### Scenario: Порядок причин
- **WHEN** запит має `highRisk: true`, `files: 4`, `quick` і `local` true та `knownCheck: false`
- **THEN** коди причин дорівнюють `["high-risk-flag","files-over-quick-limit","no-known-check"]`

#### Scenario: Ключове слово в описі
- **WHEN** `description` містить «migration notes»
- **THEN** причина `risk-keyword:migration` має режим Standard, а `signals.keywords` дорівнює `["migration"]` без повного тексту опису

### Requirement: Невідомі дані позначаються, а не вгадуються
Triage MUST позначати відсутні `paths`, `risks`, `dependencies` значенням `"unknown"` у `signals` і назвою в масиві `unknown`, без причин із цих сигналів. Порожній масив від оператора MUST вважатися відомим і відрізнятися від відсутності. Невалідне нове поле MUST відхилятися з `Invalid triage field <name>`.

#### Scenario: Відсутні шляхи
- **WHEN** запит не має `paths`
- **THEN** `signals.paths` дорівнює `"unknown"`, а `unknown` містить `paths`

#### Scenario: Порожній список
- **WHEN** запит має `paths: []`
- **THEN** `signals.paths` дорівнює `[]`, а `unknown` не містить `paths`

#### Scenario: Невалідний шлях
- **WHEN** `paths` містить `../x`, абсолютний шлях або більше записів, ніж `files`
- **THEN** triage кидає помилку `Invalid triage field paths`

### Requirement: Рекомендація не послаблює правила workflow
Intake SHALL використовувати `triage` для режиму, MUST NOT знижувати режим наявного стану, змінювати бюджет чи ідентичність і MUST відхиляти поле `tier` оператора, нижче за рекомендацію, помилкою `Operator tier is below the triage recommendation`. Вибір оператора вище за рекомендацію SHALL прийматися і записуватися з `source` = `operator`.

#### Scenario: Оператор нижче рекомендації
- **WHEN** запит рекомендує Standard, а `tier` дорівнює Quick
- **THEN** intake кидає `Operator tier is below the triage recommendation` і не пише стан

#### Scenario: Оператор вище рекомендації
- **WHEN** запит рекомендує Standard, а `tier` дорівнює Strict
- **THEN** стан має `tier` Strict, `reason` `operator-tier` і `triage.source` `operator`

#### Scenario: Режим не знижується
- **WHEN** стан Standard отримує intake із фактами, що рекомендують Quick
- **THEN** стан лишається Standard без змін, а бюджет і витрачені спроби ті самі

### Requirement: Запис оцінки у стан сумісний зі старими файлами
Стан SHALL зберігати необов'язковий ключ `triage` з `recommended`, `effective`, `source`, `reasons`, `signals`, `unknown`, `revision`; цей об'єкт MUST NOT містити тексту `description` (наявне поле `identity` з описом не змінюється). Стан без ключа `triage` MUST читатися як раніше, а intake без зростання режиму MUST NOT додавати йому ключ `triage` чи змінювати `tier`, `budget`, `identity`, `attempts`. Вивід workflow SHALL містити `triage`, лише коли ключ є в стані.

#### Scenario: Перший intake
- **WHEN** intake створює стан для запиту з `paths` і лише `description` (без `ticket`)
- **THEN** файл стану має `triage.revision` 1 і `triage.signals.paths`; текст опису є в стані лише в полі `identity`, а `triage` та вивід команди його не містять

#### Scenario: Старий стан
- **WHEN** існує стан без ключа `triage` і intake не підвищує режим
- **THEN** збережений стан не має ключа `triage`, а `tier`, `budget`, `identity`, `attempts` ті самі; вивід не має поля `triage`

#### Scenario: Підвищення
- **WHEN** intake підвищує режим старого стану
- **THEN** новий стан має `triage.revision` 1, збережені `attempts` і `budget`, а допуск (`run`) скасовано

### Requirement: Перегляд рекомендації до запуску без запису
Дія `triage NAME FILE.json` SHALL повертати `recommended`, `reasons`, `signals`, `unknown`, `effective`, `current`, `wouldRaise` і `saved: false`, MUST застосовувати ту саму валідацію, що й intake, і MUST NOT створювати чи змінювати файли стану та каталоги.

#### Scenario: Перегляд для нової зміни
- **WHEN** стану для NAME немає
- **THEN** вивід має `current: null`, `wouldRaise: false`, `saved: false`, а `.agents/factory/workflows/NAME.json` не існує

#### Scenario: Перегляд зростання
- **WHEN** стан Quick існує, а запит має `files: 4`
- **THEN** `effective` дорівнює Standard, `current` дорівнює Quick, `wouldRaise` істинне, файл стану незмінний за `sha256sum`

### Requirement: Повторна оцінка при зростанні обсягу
Повторний intake SHALL оновлювати збережений блок `triage` новою оцінкою, навіть коли режим не зростає, і MUST NOT змінювати `tier`, `budget`, `identity`, `attempts`. Вивід MUST додавати `retriage`, коли `tasks.md` має більше різних шляхів у рядках `Files:` (без шляхів під `openspec/changes/`), ніж `triage.signals.files`. Попередження не змінює стан, фазу, `next` чи `failed`.

#### Scenario: Обсяг зріс
- **WHEN** стан має `triage.signals.files` 3, а `tasks.md` має 5 різних шляхів у рядках `Files:`
- **THEN** вивід resume містить `retriage`, а `phase` і `next` ті самі, що без попередження

#### Scenario: Повторний intake гасить попередження
- **WHEN** стан Standard має `triage.signals.files` 3, `tasks.md` має 5 шляхів, а intake повторено з `files: 5` без зміни режиму
- **THEN** стан має `triage.signals.files` 5 і більший `triage.revision`, `tier`, `budget`, `identity`, `attempts` ті самі, а наступний resume не має `retriage`

#### Scenario: Менші факти
- **WHEN** intake повторено з меншими фактами, що рекомендують нижчий режим
- **THEN** `tier` лишається попереднім, а блок `triage` показує нову рекомендацію й `effective` дорівнює `tier` стану

#### Scenario: Ідентичні факти
- **WHEN** intake повторено з тими самими фактами
- **THEN** `triage` і його `revision` не змінюються

#### Scenario: Власні артефакти зміни
- **WHEN** рядок `Files:` містить шлях під `openspec/changes/`
- **THEN** цей шлях не враховується в порівнянні з `triage.signals.files`

#### Scenario: Обсяг у межах
- **WHEN** `tasks.md` має 3 різні шляхи при `files` 3
- **THEN** поля `retriage` у виводі немає

#### Scenario: Старий стан
- **WHEN** стан не має ключа `triage`
- **THEN** поля `retriage` у виводі немає, навіть якщо `tasks.md` має багато шляхів
