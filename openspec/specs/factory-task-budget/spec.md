## Purpose

Requirements for factory-task-budget, introduced by change add-factory-task-budget. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Профіль виконавців за режимом

Factory SHALL вмикати автоматичний розрахунок лише через `taskBudget` нового тікета Standard або Strict. Профіль MUST задавати виконавця кожної ролі й бази обох режимів. База визначається ефективним режимом.

#### Scenario: Підвищення оператором
- **WHEN** рекомендовано Standard з базою 80 токенів, а оператор вибрав Strict з базою 120
- **THEN** за відсутності історії, поправок та нижчої стелі результат дорівнює 120

#### Scenario: Область дії
- **WHEN** ефективний режим Quick і задано taskBudget
- **THEN** triage й intake відмовляють без запису
- **WHEN** taskBudget немає
- **THEN** зберігаються ручні межі, старі контрольні точки й початковий формат виводу без пошуку історії

### Requirement: Відбір завершених запусків

Factory SHALL самостійно добирати інші локальні завершені задачі того самого режиму та складу виконавців із узгодженими доказами плану, схвалення, перевірки й витрат. Неповні, суперечливі, повторні записи та символічні посилання MUST виключатися.

#### Scenario: Підтверджена історія
- **WHEN** наявні human-pr, agents.verify і повний PASS одного запуску зі спільними digest та startedAt, узгодженими знімками й лічильниками
- **THEN** вибірка враховує токени ролей, час їх викликів, виправлення коду й витрачені спроби workflow один раз навіть за невідомої ціни

#### Scenario: Хибна подібність
- **WHEN** відрізняється Reviewer, змінився режим, триває резервування, не збігаються суми ролей чи спроби або відсутній час
- **THEN** запис не впливає на жодну межу
- **WHEN** пара digest та startedAt повторюється під двома іменами
- **THEN** обидві копії виключено

### Requirement: Перевірка історичних меж

Для історичного verify Factory SHALL звірити відбиток знімка, виконавців і перетин з початковими лімітами того запуску. За збереженими витратами кожного виклику MUST перевірити черговість, додатний доступний залишок перед викликом, дотримання глобальних і рольових меж, резерву Reviewer, часу, лімітів виправлень та перевірок і збіг підсумків.

#### Scenario: Неможливе схвалення
- **WHEN** за дієвої межі 100 токенів ролі витратили 120 і usage показує 120
- **THEN** запуск виключено навіть за повного PASS
- **WHEN** змінено збережений перетин, перевищено час, рольову межу, резерв, ліміт виправлень чи спроб verify або ціна невідома за застосовної межі costMicros
- **THEN** кожна з цих ознак окремо виключає запуск

#### Scenario: Точне споживання
- **WHEN** фінальний Reviewer витрачає останні доступні токени та мілісекунди, ціна null без грошової межі й решта доказів узгоджена
- **THEN** запуск допущено до вибірки

### Requirement: Достовірність реєстрів

Наявний активний чи архівний `metrics.json` SHALL підтверджувати походження й токени відповідного запуску. Сумнівні реєстри MUST позначатися як ненадійні та виключати запуск. Відсутність реєстру MUST позначатися окремо. Реєстри лише читаються.

#### Scenario: Підтвердження без додавання
- **WHEN** у єдиному відповідному v2 закриті сесії адаптера Codex з унікальними потоками, підтвердженими sourceSessions, дають ті самі 90 токенів, що й spend та Factory
- **THEN** історія враховує 90 токенів
- **WHEN** реєстру немає, а три записи Factory узгоджені
- **THEN** запуск враховано з ознакою missing

#### Scenario: Ненадійні дані
- **WHEN** неможливо перевірити джерела, id повторено, присутня стара база Codex, непідтверджений облік Claude, неоднозначний архів або сума відрізняється
- **THEN** розрахунок позначає unreliable і застосовує базу, якщо решти вибірки немає

### Requirement: Походження внеску Codex

За наявності реєстру Factory SHALL допустити лише маршрут із трьома виконавцями codex та закриті сесії адаптера Codex зі звіреними потоками. Factory MUST відкинути стару базу сесії, повторні джерела або спірне авторство за всіма активними й архівними реєстрами проєкту навіть за однакових сум. Назовні передаються лише лічильники за причинами.

#### Scenario: Стара база
- **WHEN** суми однакові, але точка потоку в codexProgress має legacyBase
- **THEN** результат unreliable без ідентифікаторів
- **WHEN** інший реєстр зберігає для цієї сесії точку без sessionId чи ключ sourceTotals без позначки в sourceSessions
- **THEN** результат також unreliable

#### Scenario: Чужа ознака спірного авторства
- **WHEN** суми однакові, а інший архів згадує потік лише в codexOverlaps без дубля в sourceIds
- **THEN** запуск виключено як unreliable без розкриття джерела

#### Scenario: Несумісний маршрут
- **WHEN** поточний і завершений запуски мають Reviewer claude, а реєстр лише Codex зі збігом усіх сум
- **THEN** запуск виключено як unreliable

### Requirement: Розрахунок і поправки

Для tokens, timeMs, repairs та verify Factory SHALL обмежити максимум бази й прийнятих спостережень відповідною глобальною стелею, потім застосувати явні поправки в цих межах. Заданий вручну budget MUST додатково обмежувати verify. Дозволено лише безпечні додатні цілі значення лімітів, для repairs також нуль.

#### Scenario: Максимум і стеля
- **WHEN** у порядку полів вище база (80, 500, 1, 2), історія (120, 400, 3, 4), стелі (100, 700, 3, 5), budget 3 і поправки tokens 90 та repairs 0
- **THEN** рекомендація (100, 500, 3, 3), підсумок (90, 500, 0, 3)

#### Scenario: Відмова до запису
- **WHEN** вказано невідомий ключ, відсутню базу, дробовий час, нуль verify або поправку вище чинної стелі
- **THEN** обидві команди оцінки відхиляють вхід без запису

### Requirement: Перший intake фіксує розрахунок

Triage SHALL показати без запису базу, кількість і причини відбору, максимум, стелі, рекомендацію, поправки й результат. За тих самих даних перший intake MUST зберегти ідентичний розрахунок та межу verify. Повторна оцінка MUST зберегти початковий бюджет і витрати.

#### Scenario: Незалежність від triage
- **WHEN** intake повторено з новими фактами того самого режиму після витраченої спроби
- **THEN** знімок верхнього рівня workflow.taskBudget і лічильник attempts збережено попри оновлення triage

#### Scenario: Зміна після фіксації
- **WHEN** після intake змінилася історія й повторено intake з підвищенням режиму
- **THEN** оновлено triage та скасовано попередній допуск зі збереженням знімка й витрачених спроб
- **WHEN** подано інші параметри бюджету або новий taskBudget для ручного стану
- **THEN** команда відмовляє без зміни стану

### Requirement: Суворіші межі запуску

Для нових знімків Run SHALL за замовчуванням застосовувати розраховані токени й час як орієнтири. `taskBudget.mode: "hard"` SHALL застосовувати розрахований час та мінімум за токенами між знімком і `--limits` як межі. Знімки версії 1 MUST зберігати початкову поведінку. В обох режимах Run SHALL застосовувати мінімум виправлень, явні межі токенів, costMicros, межі ролей і резерв Reviewer. Після погодженого збільшення Run SHALL застосовувати записану нову загальну межу токенів.

#### Scenario: Розрахунок як орієнтир
- **WHEN** новий запуск без явної межі перевищує розраховані токени або час
- **THEN** Factory записує витрати й продовжує до наступної ролі
- **AND** статус і live watch показують перевищені орієнтири

#### Scenario: Докази для наступної задачі
- **WHEN** запуск з taskBudget завершився передачею на verify
- **THEN** приватна контрольна точка агента містить відбиток знімка, фактичні мітки виконавців, початкові й дієві ліміти, послідовність ролей та їхні витрати за викликами без приватних текстів

#### Scenario: Перетин
- **WHEN** у hard режимі знімок дозволяє 100 токенів і 2 виправлення, файл дозволяє 150 і 1 та резервує 30 токенів
- **THEN** перший Architect отримує щонайбільше 70 токенів і залишок одного виправлення

#### Scenario: Відмова до виклику
- **WHEN** резерв більший за нову межу, виконавець не відповідає профілю, знімок пошкоджено чи змінено навіть обрізану межу файлу
- **THEN** наступна роль не резервується й не запускається

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Перед кожною резервацією MUST збігатися виконавці, знімок, початкові та дієві ліміти й чинна прив’язка маршруту.
### Requirement: Час ролей і спроби

Factory SHALL накопичувати тривалість викликів ролей у мілісекундах між запусками разом з обліком витрат. Кожну спробу MUST резервувати й враховувати один раз. Перепланування не витрачає виправлень коду.

#### Scenario: Пауза й повтори
- **WHEN** Architect витрачає 10 та 20 мс до паузи, після неї дві пари Implementer і Reviewer витрачають по 5 мс на кожен виклик
- **THEN** час 50 мс, кожна роль має дві спроби, planningRepairs і repairs дорівнюють одному незалежно від тривалості паузи, Tier 1 і verify

#### Scenario: Непевна відповідь
- **WHEN** після резервації виклик не повернув придатного результату
- **THEN** спроба збережена як uncertain без повтору чи підстановки нульових витрат

### Requirement: Зупинка ролей

За наявності обов'язкової межі вичерпання доступного залишку перед викликом, перевищення або невідомі обмежені витрати SHALL зберегти фазу budget без автоповтору. Точне споживання допускає завершення поточної ролі. Межі перевіряються між викликами.

#### Scenario: Остання відповідь
- **WHEN** Reviewer повертає APPROVE за перевищення обов'язкової межі часу чи невідомих токенів за обов'язкової межі
- **THEN** облік збережено до зупинки budget без переходу у verify
- **WHEN** Reviewer рівно вичерпав час без інших порушень і схвалив роботу
- **THEN** передано керування на verify

#### Scenario: Вичерпання
- **WHEN** для наступної ролі немає часу чи токенів або REQUEST CHANGES вимагає виправлення за нульового залишку
- **THEN** budget вимагає рішення оператора, повторні run та resume не додають викликів або ліміту

### Requirement: Явне збільшення токенів після зупинки

Run з `--raise-tokens TOTAL` SHALL підвищувати загальну межу токенів для задачі з `taskBudget` після відновлюваної зупинки `budget` із записаним результатом ролі. Межа SHALL бути не більшою за початкову глобальну стелю тікета. Для знімків версії 1 MUST також діяти початкова межа файлу `--limits`, якщо її задано. Factory MUST зберегти початковий intake, прив’язку виконавців, спроби, витрати та всі інші ліміти.

#### Scenario: Продовження з наявного плану
- **WHEN** нова межа покриває записані витрати та залишає додатний доступний бюджет ролям, а наявний план проходить Tier 1
- **THEN** Factory зберігає нову межу та переходить до review без виклику агента
- **AND** звичайний run після незалежного схвалення починає з Implementer із новим залишком
- **AND** витрати видимі у статусі, а запуск зі збільшеною межею не впливає на автоматичні рекомендації для інших задач

#### Scenario: Збільшення недоступне
- **WHEN** сума перевищує застосовну стелю, план змінився, інша обов’язкова межа вичерпана або результат виклику непевний
- **THEN** Factory не змінює контрольну точку ролей і не запускає агентів

#### Scenario: Продовження після реалізації або рев’ю
- **WHEN** завершений Implementer або Reviewer має прийняту відповідь, а оператор збільшив токени в межах дозволеного
- **THEN** Factory відновлює наступну фазу на тому самому погодженому плані без повторного виклику завершеної ролі

### Requirement: Спроби перевірки

Workflow SHALL застосовувати збережену межу verify через чинні резервування й exhausted, не послаблюючи Strict та перевірку актуальності доказів.

#### Scenario: Остання спроба Strict
- **WHEN** за межі 1 пропущено --reviewed
- **THEN** спробу не списано
- **WHEN** єдина дозволена спроба неуспішна
- **THEN** повторний verify повертає exhausted без нового виконання
- **WHEN** остання дозволена спроба успішна з актуальними доказами
- **THEN** resume визнає її без повтору

### Requirement: Безпечний показ

Status у JSON SHALL показувати межі, витрати й залишки чотирьох вимірів зі стану. Показ live MUST враховувати дієві межі й очікування відповіді. Нові поля, пояснення та помилки MUST приховувати приватні дані. Із назв моделей status і live MAY показувати лише перевірений за каталогом вибір Codex для фази зі збереженого плану.

#### Scenario: Деталізація виклику
- **WHEN** виконавець повернув узгоджені вхідні та вихідні токени, а для Codex також відоме кешоване введення
- **THEN** live показує розподіл, а кешована частина відображається окремо й не додається до загальної суми

#### Scenario: Встановлений CLI
- **WHEN** офлайн-споживач читає status і watch з --live під час виклику
- **THEN** видно попередній залишок з позначкою очікування, після відповіді видно актуальний залишок без подвійного списання
- **AND** нові дані не містять приватних текстів, шляхів, назв інших задач, джерел, ідентифікаторів сесій чи моделей поза перевіреним вибором Codex для фази

#### Scenario: Підроблена назва
- **WHEN** збережене поле вибору містить довільний рядок або суперечить затвердженому плану
- **THEN** status і watch з --live не показують цей рядок і не підставляють поточні налаштування

### Requirement: Окремі лічильники перевірки

Workflow SHALL списувати власні спроби в межах бюджету, зберігаючи абсолютні номери Factory для резервування і підтвердження успіху. Різні відліки MUST дозволяти відновлення за чинними доказами того самого плану без додаткової спроби.

#### Scenario: Пряма перевірка перед Strict
- **WHEN** після intake з межею 1 відбулася пряма перевірка, потім workflow виконав start і verify --reviewed того самого плану з повним PASS
- **THEN** збережені attempts=1 і success=2 дозволяють resume у verified, після закриття задач у human-pr, а історія враховує одну спробу

#### Scenario: Перерване підтвердження
- **WHEN** збережено attempts=1, reservation=1 та актуальний повний PASS Factory номер 2 того самого запуску
- **THEN** resume визнає success=2 без повтору
- **WHEN** номер не збігається чи докази застаріли за вичерпаного бюджету
- **THEN** workflow не підтверджує успіх і не запускає перевірку

### Requirement: Узгоджені джерела сесії

Наявні sources у сесії v2 SHALL підтверджувати ті самі унікальні джерела Codex і суми за кожним джерелом, що й компактні поля. Суперечність чи неможливість звірки MUST виключати запуск як unreliable.

#### Scenario: Конфлікт представлень
- **WHEN** компактні дані підтверджують 90 токенів, а sources вказує іншу платформу чи 1000 токенів за тим самим або іншим ID
- **THEN** запуск не потрапляє до вибірки, реєстр лишається незмінним і вивід не розкриває ID

### Requirement: Достовірність кількості повторів

Історичний запис Factory з полем retries SHALL містити невід’ємне ціле значення attempts мінус один у відліку Factory. Відсутність поля MUST зберігати сумісність із раніше допустимими записами.

#### Scenario: Неможливий повтор
- **WHEN** решта доказів узгоджена, Factory має attempts=1 і retries=5
- **THEN** запис виключено як invalid
- **WHEN** retries дорівнює 0 чи поле відсутнє
- **THEN** запис враховано один раз

### Requirement: Звірка спроб у публічному звіті

Перевірка обліку SHALL зіставляти результат run і JSON status зі спробами та підтвердженими витратами тестового адаптера після повторів і переривання.

#### Scenario: Перепланування та виправлення коду
- **WHEN** Architect запускається двічі, потім Implementer і Reviewer проходять два цикли по 10 токенів за виклик із невідомою ціною, останньому Reviewer доступні рівно 10 токенів
- **THEN** run і status показують по дві спроби та 20 токенів кожної ролі, усього 60, costMicros усюди null
- **AND** за тривалостей 10, 20, 5, 5, 5, 5 мс status показує 50 мс, по одному виправленню коду й плану, а повтор run зберігає шість викликів і шість списань

#### Scenario: Перерваний Implementer
- **WHEN** після 10 токенів Architect запущений Implementer не дає відповіді
- **THEN** обидва результати показують uncertain, спробу Implementer й суму лише за Architect, status показує невідомий залишок токенів і часу
- **AND** після resume і повторного run залишаються два виклики й одне списання

### Requirement: Перевірка повністю використаного резерву

Тест SHALL перевіряти доступність другого Reviewer після того, як перший витратив увесь резерв за обома лічильниками за достатнього загального залишку й без окремих меж ролей.

#### Scenario: Повторне рев’ю після виправлення
- **WHEN** загальні межі становлять 20 токенів і 30 costMicros, резерв 3 і 5, кожен виклик витрачає 3 і 5 та перший Reviewer просить виправлення
- **THEN** після чотирьох викликів другий Reviewer отримує 8 і 10, обидва рев’ю сумарно витрачають 6 і 10 і процес переходить до verify

### Requirement: Контроль джерел нового бюджету

Ізольований тест SHALL зіставляти triage і перший intake на тій самій змішаній історії, перевіряючи незмінність історичних даних.

#### Scenario: Різна якість доказів
- **WHEN** за бази 80 токенів є підтверджений реєстром Codex запуск на 90, більший із суперечливим реєстром та старий без знімка
- **THEN** обидва розрахунки дають 90 токенів за достатньої стелі, accepted, unreliable й invalid дорівнюють 1, missing та duplicate дорівнюють 0

#### Scenario: Відсутній реєстр
- **WHEN** у такому самому наборі для першого запуску немає реєстру
- **THEN** лише missing зростає до 1, максимум та межі зберігаються, файли історії в обох наборах залишаються побайтово незмінними

### Requirement: Межі висновків із локальної історії

Звіт SHALL окремо фіксувати знеособлені результати відтворюваного локального triage без запису та контрольні приклади.

#### Scenario: Жодного придатного знімка
- **WHEN** усі записи відкинуто до перевірки реєстрів для Standard та Strict з трійками codex та adapter
- **THEN** звіт показує причини, порожній максимум, базові межі та перевірку незмінності файлів, а план і звіт залишають позитивну звірку реального реєстру відкритою

### Requirement: Named history diagnosis

A diagnosis SHALL apply existing historical selection to the named run's own tier and sealed executor profile, checking duplicate identities first, Factory evidence second and ledger attribution last. It MUST preserve triage exclusions, limits, counters and maxima. Only confirmed and missing records qualify for history.

#### Scenario: Usable observation
- **WHEN** a unique completed run has consistent workflow, agent and full passing verification evidence for 90 tokens and a matching closed Codex ledger
- **THEN** diagnosis returns `{"status":"confirmed","tokens":90,"difference":0}`
- **WHEN** the matching ledger is absent and the same run still qualifies
- **THEN** diagnosis returns `{"status":"missing","tokens":90,"difference":null}` and triage for a comparable new task counts it once

#### Scenario: Duplicate identity
- **WHEN** two candidate workflows share digest and startedAt even if another check would reject one
- **THEN** both return duplicate and neither contributes to history

#### Scenario: Unusable observations
- **WHEN** the workflow is absent, incomplete, malformed, missing its budget snapshot or accompanied by stale evidence, inconsistent charges, a token raise or an overrun
- **THEN** the outcome is ineligible
- **WHEN** valid observations have contradictory, ambiguous, unreadable or disputed ledger evidence
- **THEN** the outcome is unreliable even if total tokens match

### Requirement: Private history diagnostics

Budget diagnosis SHALL read only validated local history and ledger paths without following symlinks or changing files. Valid-name results MUST contain only status, tokens and difference. Excluded records MUST return null for both numeric fields. Errors MUST hide private data.

#### Scenario: Untrusted files
- **WHEN** a state file, ledger or parent is linked, or malformed evidence embeds private text
- **THEN** the target is never followed, no private content, path, identifier or launch details appear and the project remains byte-identical
- **AND** an unsafe workflow path yields ineligible and an unsafe matching ledger yields unreliable

### Requirement: Resumable ceiling pause
When the next paid call does not fit the USD ceiling, or a reply other than a final approval has overrun it, Factory SHALL pause a new automatic prompt task instead of ending it. The pause MUST keep the checkpoint, the pending findings and the exact resume point, make no call, and be repeatable any number of times. Login failures, holds, changed bindings and uncertain calls keep their own stops.

#### Scenario: Unaffordable round
- **WHEN** the Reviewer requests changes and the remaining ceiling is below the price of one fix and re-review round
- **THEN** the task pauses in phase budget before the Implementer call and the findings stay saved

#### Scenario: Failed verification
- **WHEN** full verification fails and the remaining ceiling is below the price of one fix and re-review round
- **THEN** the task pauses in phase budget before the Implementer call with the failure text kept

#### Scenario: Overrun reply
- **WHEN** a call whose reply is not a final approval costs more than the remaining ceiling
- **THEN** its reply is recorded and used, the next step is saved as the resume point and no further call is made

#### Scenario: Plan stage
- **WHEN** the ceiling is reached between plan repairs or plan reviews
- **THEN** the pause keeps the pending findings and resumes at the same plan step

#### Scenario: Earlier task
- **WHEN** a task started by an earlier release stops at its ceiling
- **THEN** it keeps its terminal budget stop and no pause is created

#### Scenario: Safety stops
- **WHEN** a login fails, a hold is set, a binding changes or a call outcome is uncertain
- **THEN** the existing stop applies and a ceiling raise cannot lift it

### Requirement: Pause report
A pause SHALL report, in the task language, the amount spent, the ceiling, the remaining balance, the price of one round, a rough estimate of what is still needed, a suggested ceiling with the recommended raise and the exact command that continues the task. The report MUST appear in the run result and in status and MUST mark an operator decision as required.

#### Scenario: Known round price
- **WHEN** the last Implementer and Reviewer charges are recorded
- **THEN** one round is their sum, the rough need is two rounds and the suggested ceiling is spent plus that need, rounded up to a whole dollar and above the current ceiling

#### Scenario: No price basis
- **WHEN** no round price is known
- **THEN** the report says so and suggests doubling the ceiling

#### Scenario: Restored chat
- **WHEN** the chat is restored while the task is paused
- **THEN** status returns the same report so the question can be asked again

### Requirement: Explicit ceiling raise
`factory prompt --continue NAME --raise-ceiling USD|unlimited` SHALL raise the ceiling of a paused task only, to an amount above the amount spent and above the current ceiling. It MUST record the raise in the checkpoint without changing the approved original limits and continue from the saved resume point in the same command without repeating a paid call.

#### Scenario: Raise and continue
- **WHEN** the user approves a suggested ceiling
- **THEN** one command records the raise and the loop continues from the saved step

#### Scenario: Repeated pauses
- **WHEN** the raised ceiling is reached again
- **THEN** the task pauses again and each raise needs its own approval

#### Scenario: Refused raise
- **WHEN** the task is not paused, is held, has an unknown spend, or the amount is not above the current ceiling or does not exceed the amount spent
- **THEN** the command changes nothing and says why with a refusal code

#### Scenario: Raise too small
- **WHEN** the raised ceiling still leaves less than one round
- **THEN** the raise is recorded and the task pauses again without a call, with updated numbers

#### Scenario: Replay
- **WHEN** a checkpoint with raises is loaded
- **THEN** every raise is checked against the recorded charges and an inconsistent checkpoint is refused

### Requirement: Unlimited ceiling
The user SHALL be able to choose `unlimited` as the ceiling of one task, as the user default with `factory ceiling unlimited`, or as a raise. An unlimited task MUST have no spending stop and no forecast pause; an unknown cost still pauses it. The preview MUST say that no limit applies and that notices appear at $25, $50 and $100.

#### Scenario: Task without a ceiling
- **WHEN** the answer is `ceilingUsd` `unlimited`
- **THEN** the preview and the status show no ceiling and no remaining balance and the task never pauses for spending

#### Scenario: User default
- **WHEN** `factory ceiling unlimited` runs
- **THEN** new tasks default to unlimited until `factory ceiling` sets a number again

#### Scenario: Raise to unlimited
- **WHEN** a paused task is raised to unlimited
- **THEN** it continues and a task that is already unlimited refuses another raise

#### Scenario: Loop protection stays
- **WHEN** an unlimited task resubmits rejected code
- **THEN** the no-progress stop applies as for a capped task

### Requirement: Cumulative spend notices
Factory SHALL notify once each time the cumulative spend of an unlimited task first reaches $25, $50 and $100. A notice MUST appear in the progress stream, the run result and status, MUST be saved so that it is never repeated, and MUST NOT pause or stop the task.

#### Scenario: Threshold crossed
- **WHEN** the spend of an unlimited task goes from $24 to $27
- **THEN** one notice for $25 is shown and the task continues

#### Scenario: No repeat
- **WHEN** the task is continued after a notice
- **THEN** the same threshold is not announced again

#### Scenario: Capped task
- **WHEN** a task has a numeric ceiling
- **THEN** no spend notice is produced

### Requirement: Unmeasured cost pause
When the cost of a call other than a final approval is unknown or cannot be measured, Factory SHALL pause a capped or unlimited task before another call and ask the operator. The task MUST continue only after the operator states the approximate USD cost of that call. It is stored as an operator estimate and shown as one.

#### Scenario: Unreported price
- **WHEN** a reply that is not a final approval has no cost
- **THEN** the task pauses with the reason unknown-cost and the report names the `--unmeasured-cost` option

#### Scenario: Operator estimate
- **WHEN** the operator states 0.80 for that call
- **THEN** the spend includes 0.80 for it, status marks the total as including an operator estimate and the task continues

#### Scenario: Unsupported schedule
- **WHEN** the task uses a Codex phase schedule or the Strict three-way analysis
- **THEN** the stop stays a terminal budget stop, also for a final approval, and the message says why

### Requirement: Recommended ceiling in the preview
The preview SHALL show a recommended ceiling beside the forecast: the forecast with two more repair rounds, rounded up to a whole dollar. It MUST NOT block the launch, change the confirmed ceiling or act as a limit.

#### Scenario: Recommendation shown
- **WHEN** a Standard task is previewed
- **THEN** the preview shows the forecast, the confirmed ceiling and the recommended ceiling in USD

#### Scenario: Below the recommendation
- **WHEN** the user confirms a ceiling below the recommendation
- **THEN** the task starts and may pause later
