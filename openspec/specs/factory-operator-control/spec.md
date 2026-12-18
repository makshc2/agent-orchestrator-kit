## Purpose

Requirements for factory-operator-control, introduced by change add-factory-cli. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Єдина функція стану оператора
Factory SHALL обчислювати стан оператора однією чистою функцією зі стану workflow, стану запуску ролей, наміру оператора та ознаки запису про виклик. Результат MUST мати поля `running` (`true`, `false` або `"unknown"`), `phase`, `finished`, `operatorAction` і булеве `required`. Функція MUST NOT читати чи писати файли й змінювати вхід.

#### Scenario: Відсутній стан
- **WHEN** для NAME немає жодного файла стану
- **THEN** результат має `running: false`, `phase: "none"`, `required: true`, а `operatorAction` дорівнює `npx agent-orchestrator-kit factory intake NAME FILE.json`

#### Scenario: Успішна перевірка з відкритими завданнями
- **WHEN** фаза workflow дорівнює `verified`
- **THEN** результат має `running: false`, `finished: "verify (passed)"` і дію «Complete the remaining tasks, then … factory resume NAME»

#### Scenario: Strict
- **WHEN** режим Strict, а фаза запуску ролей дорівнює `verify`
- **THEN** `operatorAction` закінчується на `verify NAME --reviewed`

### Requirement: Кожна збережена фаза має рядок у таблиці
Таблиці фаз SHALL містити рядок для кожної фази, яку можуть зберегти `scripts/factory-workflow.mjs` і `scripts/factory-agents.mjs`. Автоматичний тест MUST звіряти ключі таблиць і коди причин із вихідним кодом обох скриптів та перевіряти точний результат для кожної фази.

#### Scenario: Нова фаза без рядка
- **WHEN** у workflow з'являється виклик `finish('archived', …)`, а таблицю не оновлено
- **THEN** тест звірки фаз завершується помилкою

#### Scenario: Причини зупинки ролей
- **WHEN** фаза запуску ролей дорівнює `budget`, `blocked` або `planning-blocked`
- **THEN** `phase` дорівнює `agents:budget`, `agents:blocked` або `agents:planning-blocked`, `running` дорівнює `false`, `required` істинне

### Requirement: Дія називає наступну команду або кінцевий стан
Кожне значення `operatorAction` MUST називати буквальну наступну команду або прямо казати, що стан кінцевий чи запускати більше нічого. Команди SHALL мати форму встановленого CLI (`npx agent-orchestrator-kit …`), а у виводі прямих скриптів форму `node scripts/…` чи `node bin/agent-orchestrator.js …`. Кінцеві зупинки запуску ролей MUST називати ручне продовження.

#### Scenario: Після intake
- **WHEN** фаза workflow дорівнює `proposal`
- **THEN** дія дорівнює «/opsx:propose NAME, then /opsx:review NAME, then npx agent-orchestrator-kit factory start NAME»

#### Scenario: Причина inspect
- **WHEN** `resume` повертає `inspect` після перерваної перевірки
- **THEN** дія називає `factory report NAME` і `factory verify NAME`, а `status` для того самого стану з диска каже «… factory resume NAME states the exact reason»

#### Scenario: Вичерпаний бюджет
- **WHEN** фаза workflow дорівнює `exhausted`
- **THEN** дія починається з «Terminal: the verification budget is spent», називає `factory report NAME` і каже, що подальша робота потребує нової назви зміни й intake

#### Scenario: Кінцева зупинка ролей
- **WHEN** фаза запуску ролей дорівнює `planning-blocked`, а фаза workflow `proposal`
- **THEN** дія починається з «Terminal for the role run», називає `gate-check --review NAME` і ручне продовження з `/opsx:propose NAME`

#### Scenario: Прямий скрипт
- **WHEN** `node scripts/factory-workflow.mjs start NAME` відмовляє через утримання
- **THEN** повідомлення називає `node scripts/factory-workflow.mjs resume NAME`

### Requirement: Невідомий стан називається невідомим
Коли стан не читається, фаза не входить у таблицю або про виклик у польоті немає доказу, Factory MUST повертати `running: "unknown"` і дію перевірки. Factory MUST NOT подавати такий стан як зупинений чи запущений.

#### Scenario: Нечитний файл
- **WHEN** `.agents/factory/workflows/NAME.json` містить невалідний JSON
- **THEN** результат має `running: "unknown"`, `phase: "unknown"`, `finished: null`, а рядок починається з `Factory NAME: UNKNOWN`

#### Scenario: Виклик у польоті без запису
- **WHEN** фаза workflow дорівнює `verifying`, а запису про виклик немає
- **THEN** `running` дорівнює `"unknown"`, а дія радить зачекати, якщо команда працює в іншому терміналі, інакше виконати `resume`

#### Scenario: Успадкований ключ
- **WHEN** фаза у файлі стану дорівнює `constructor`
- **THEN** результат має `phase: "unknown"`

### Requirement: Запис про виклик і доказ живого процесу
`verify` до резервування спроби й запуск ролей на весь цикл SHALL вести приватний запис `.agents/factory/running/NAME.json` з `pid`, `host`, `command`, `startedAt` та ідентичністю процесу й закривати його полем `done: true` при будь-якому завершенні. `running: true` MUST повертатись лише для незакритого запису цього хоста, ідентичність якого збігається з живим процесом.

#### Scenario: Перевірка триває
- **WHEN** статус читають під час виконання перевірок `verify` на системі з `/proc`
- **THEN** результат має `running: true`, `phase: "verifying"`, `required: false`, а дія називає pid і `factory watch NAME`

#### Scenario: Повторно використаний pid
- **WHEN** незакритий запис містить pid живого процесу з іншою ідентичністю
- **THEN** ознака запису дорівнює `orphaned`, а `running` не дорівнює `true`

#### Scenario: Живий процес без доказу
- **WHEN** запис не має ідентичності процесу (система без `/proc`), а pid живий
- **THEN** `running` дорівнює `"unknown"` у будь-якій фазі

#### Scenario: Інший хост
- **WHEN** запис містить інше ім'я хоста
- **THEN** ознака запису дорівнює `unknown`

### Requirement: Завершений батьківський процес не означає зупинку
Для виклику в польоті з незакритим записом, процес якого вже не існує, Factory MUST повертати `running: "unknown"` і попереджати, що процес адаптера чи перевірок може ще працювати. Стан «зупинено, виклик перервано» SHALL повертатись лише після закриття запису.

#### Scenario: Осиротілий запис
- **WHEN** фаза дорівнює `verifying`, запис не закрито, а його процес завершився
- **THEN** рядок починається з `Factory NAME: UNKNOWN` і містить «its check process may still be running»

#### Scenario: Закритий запис
- **WHEN** виклик перевірок завершився винятком після резервування спроби
- **THEN** статус має `running: false`, `finished: "verify (interrupted, attempt spent)"`, а лічильник спроб дорівнює 1

### Requirement: Чужий незакритий запис не перезаписується
`verify` і запуск ролей MUST відмовляти без резервування спроби й без зміни файлів, якщо для NAME існує незакритий запис іншого процесу. Запис SHALL закривати лише процес, що його створив, або `resume` за умов вимоги про застарілий запис.

#### Scenario: Другий запуск ролей
- **WHEN** перший `factory run NAME` доведено живий і оператор запускає другий
- **THEN** другий повертає `phase: "blocked"` з рядком `RUNNING`, поле `next` називає pid живого виклику, адаптер не викликається, файл запису побайтово той самий

#### Scenario: Запис з іншого хоста
- **WHEN** незакритий запис має інше ім'я хоста і оператор запускає `verify`
- **THEN** команда відмовляє з текстом «An unclosed Factory call record exists», файл стану побайтово той самий, перевірки не запускались

### Requirement: Незакритий запис поза викликом у польоті
Якщо для NAME існує запис про виклик, який не закрито й не доведено живий, статус MUST мати `running: "unknown"` у кожній фазі й ніколи не казати, що нічого не виконується. Дія SHALL називати буквальну команду `resume NAME`, яка закриває запис, і умову: жодна команда Factory для NAME не виконується. Відмова запуску ролей через такий запис MUST містити текст причини в полі `next` і той самий рядок оператора.

#### Scenario: Мертвий pid у фазі review
- **WHEN** фаза ролей дорівнює `review`, запис не закрито, а його процес уже не існує
- **THEN** `factory status NAME` друкує `Factory NAME: UNKNOWN` з дією «An unclosed Factory call record (pid N) blocks run and verify for NAME» і командою `npx agent-orchestrator-kit factory resume NAME`

#### Scenario: Відмова run називає вихід
- **WHEN** у тому самому стані оператор виконує `factory run NAME`
- **THEN** код дорівнює 1, поле `next` містить «An unclosed Factory call record exists for NAME» і команду `resume NAME`, stderr дорівнює рядку з `factory status NAME`, файл запису не змінено

#### Scenario: Запис з іншого хоста
- **WHEN** незакритий запис має інше ім'я хоста, а фаза ролей дорівнює `review`
- **THEN** статус і відмова `run` такі самі, як для мертвого pid

#### Scenario: Resume виводить з циклу
- **WHEN** оператор виконує `factory resume NAME` у цьому стані
- **THEN** запис отримує `done: true` і `closedBy: "resume"`, а рядок стає `STOPPED` з дією `/opsx:review NAME, then …`

### Requirement: Відкриття запису атомарне, закриття лише власне
Перевірка незакритого запису та створення нового MUST виконуватись одним кроком під винятковим замком, щоб два одночасні запуски не пройшли обидва. Функція закриття SHALL закривати лише запис, створений тим самим викликом. Залишений замок MUST вважатись незакритим недоведеним записом і зніматись командою `resume`.

#### Scenario: Залишений замок
- **WHEN** існує файл замка `running/NAME.json.lock`, а запис закрито
- **THEN** статус має `running: "unknown"`, `markRunning` відмовляє без зміни запису, а `resume` знімає замок

#### Scenario: Пізніший запис
- **WHEN** перший виклик закривається після того, як для NAME відкрито новий запис
- **THEN** новий запис лишається незакритим

### Requirement: Команди не змінюють стан під час живого виклику
Поки виклик для NAME доведено живий, `intake`, `start`, `verify` і `resume` MUST відмовляти без зміни стану, запису про виклик і наміру оператора. Повідомлення SHALL казати, що Factory не може перервати виклик, що він завершиться й запише результат сам, і коли повторити команду.

#### Scenario: Resume під час перевірки
- **WHEN** перевірки `verify` доведено тривають, діє `pause` і оператор виконує `resume`
- **THEN** команда завершується кодом 1 з текстом «A Factory call for NAME is running (pid N). Factory cannot interrupt it; … Retry when … factory watch NAME ends», фаза лишається `verifying`, утримання не знято

#### Scenario: Перегляд дозволено
- **WHEN** під час живого виклику виконують `triage` або `status`
- **THEN** команда працює, а `operator.running` дорівнює `true`

### Requirement: Resume закриває застарілий запис
`factory resume NAME` SHALL закривати незакритий запис про виклик, який не доведено живий, і далі діяти за наявними правилами відновлення. Дія для стану `unknown` з таким записом MUST називати цю команду й умову: жодна команда Factory для NAME не працює.

#### Scenario: Після збою
- **WHEN** запис осиротів у фазі `verifying` і оператор виконує `resume`
- **THEN** запис отримує `done: true` і `closedBy: "resume"`, вивід має `phase: "inspect"` і `operator.running: false`

#### Scenario: Живий виклик не закривається
- **WHEN** запис доведено живий
- **THEN** `resume` відмовляє, а запис лишається незакритим

### Requirement: Рядок оператора на кожному шляху завершення
Команди `intake`, `triage`, `start`, `verify`, `resume`, `run`, `pause`, `stop` у CLI та прямі скрипти `factory-workflow.mjs` і `factory-agents.mjs` SHALL завершувати stderr рядком оператора при успіху й при відмові. JSON на stdout, коли він є, MUST містити поле `operator` з п'ятьма полями та `line`. Наявні поля JSON, їхній порядок і коди завершення MUST лишатися без змін.

#### Scenario: Успішний intake
- **WHEN** `factory intake NAME FILE` обирає Standard
- **THEN** stdout є одним рядком JSON, перші сім ключів якого `tier`, `reason`, `attempts`, `budget`, `phase`, `next`, `failed`, а stderr дорівнює `operator.line` з переносом рядка

#### Scenario: Відмова workflow
- **WHEN** `factory start NAME` завершується помилкою
- **THEN** stderr містить повідомлення про помилку, а останнім рядком рядок оператора зі стану на диску

#### Scenario: Відмова запуску ролей
- **WHEN** `factory run NAME` не може стартувати через відсутній адаптер
- **THEN** JSON має `phase: "blocked"` і поле `operator`, stderr дорівнює `operator.line`, код дорівнює 1

#### Scenario: Прямий скрипт
- **WHEN** `node scripts/factory-workflow.mjs resume NAME` виконано без intake
- **THEN** stderr дорівнює «Run intake first» і рядку оператора з дією `node scripts/factory-workflow.mjs intake NAME FILE.json`

### Requirement: Рядок для невалідної назви та помилки використання
Для небезпечної назви зміни команда MUST завершуватись кодом 1 з рядком `Factory (invalid name): UNKNOWN …`, що називає правило назви. Для помилки використання команди групи `factory`, крім `report`, CLI SHALL додавати рядок `Factory (command not run): UNKNOWN …`. Вивід `report` та інших груп команд MUST лишатися без змін.

#### Scenario: Небезпечна назва
- **WHEN** виконано `factory status ../x`
- **THEN** код дорівнює 1, останній рядок stderr починається з `Factory (invalid name): UNKNOWN`, файли поза проєктом не читаються

#### Scenario: Зайвий аргумент
- **WHEN** виконано `factory verify demo extra`
- **THEN** код дорівнює 1, а останній рядок stderr каже «This command was not run: correct the usage shown above»

#### Scenario: Звіт без змін
- **WHEN** виконано `factory report demo --other`
- **THEN** stderr не містить рядка `Factory (`

### Requirement: Перевірка проєкту до підтвердження
На кожному кроці `factory prompt` до підтвердження Factory SHALL лише читати проєкт і повертати `project-blocked` мовою задачі, коли назва вже зайнята задачею Factory чи зміною OpenSpec (`NAME_TAKEN` з вільною назвою в `suggestedName`), Git відстежує `.agents/factory/` (`STATE_TRACKED` з командою виправлення в `next`) або команда запущена поза Git (`NO_GIT`). У `--json` відповідь MUST бути одним об’єктом JSON у stdout. Перевірка перед першим записом MUST лишатися.

#### Scenario: Зайнята назва
- **WHEN** для назви вже є каталог `.agents/factory/prompts/NAME`
- **THEN** перший крок повертає `project-blocked` з `NAME_TAKEN` і `suggestedName` `NAME-2`, без підтвердження й без записаних файлів

#### Scenario: Стан під Git
- **WHEN** Git відстежує файли `.agents/factory/`
- **THEN** `factory prompt --json` друкує об’єкт `project-blocked` мовою задачі, `next` прибирає стан із Git окремим комітом, і жодна модель не викликається

#### Scenario: Назва зайнята після прев’ю
- **WHEN** зміна з тією самою назвою з’являється між прев’ю та підтвердженням
- **THEN** підтвердження повертає `project-blocked` з наступною вільною назвою й нічого не створює

### Requirement: Команда status лише читає
`factory status NAME [--json]` SHALL друкувати рядок оператора, а з `--json` об'єкт з `name`, `workflow`, `agents`, `hold` і `operator`. Команда MUST NOT створювати чи змінювати файли й каталоги та MUST завершуватись кодом 0 для будь-якого прочитаного стану, також невідомого.

#### Scenario: Порожній проєкт
- **WHEN** `factory status demo` виконано в каталозі без `.agents/`
- **THEN** stdout містить `Factory demo: STOPPED (nothing is running) | phase: none`, код дорівнює 0, каталог лишається порожнім

#### Scenario: Невідомий стан
- **WHEN** файл стану нечитний
- **THEN** рядок починається з `Factory demo: UNKNOWN`, код дорівнює 0

### Requirement: Команда watch опитує статус
`factory watch NAME [--interval S] [--timeout S]` SHALL опитувати той самий статус, друкувати рядок при кожній його зміні й завершуватись кодом 0, щойно `running` не дорівнює `true`. Після спливу `--timeout` при живому виклику команда MUST завершитись кодом 1. Команда MUST NOT писати файли.

#### Scenario: Процес виклику завершився
- **WHEN** процес із запису доведено живий на старті й зникає під час спостереження, не закривши запис
- **THEN** stdout має рівно два рядки: перший з `RUNNING`, другий з `UNKNOWN` і попередженням про процес перевірок, код дорівнює 0

#### Scenario: Тайм-аут
- **WHEN** процес живий довше за `--timeout 0.3`
- **THEN** команда завершується кодом 1

#### Scenario: Невалідний інтервал
- **WHEN** `--interval` дорівнює 0
- **THEN** команда завершується кодом 1 без опитування

### Requirement: Запуск ролей зі встановленого пакета
Пакет SHALL надавати `factory run NAME --adapter FILE.mjs --limits FILE.json`, що виконує наявний запуск ролей у каталозі виклику зі збереженням його правил резервування, лімітів і прив'язки. Підказка для перевірки MUST називати встановлену команду `factory verify`. Код завершення MUST бути 0 лише для фаз `review` і `verify`.

#### Scenario: Планування зі споживача
- **WHEN** споживач без вихідних кодів kit після intake Standard запускає `factory run demo` з локальним адаптером
- **THEN** вивід має `phase: "review"`, `operator.phase: "agents:review"`, а каталог пакета не змінюється

#### Scenario: Без intake
- **WHEN** стану workflow для NAME немає
- **THEN** вивід має `phase: "blocked"`, код дорівнює 1, а `.agents/` не створено

### Requirement: Намір оператора pause і stop
`factory pause NAME` і `factory stop NAME` SHALL записувати намір у `.agents/factory/holds/NAME.json` і повертати `hold`, текст `inFlight` про долю поточного виклику та `operator`. Команди MUST NOT переривати поточний виклик і MUST NOT радити зупинити його процес. `pause` і `stop` відрізняються лише міткою; це MUST бути сказано в `inFlight` і в дії оператора.

#### Scenario: Нічого не виконується
- **WHEN** `factory stop demo` виконано у фазі `apply`
- **THEN** `inFlight` починається з «No Factory call is in flight», а дія дорівнює «Operator stop is active (pause and stop differ only in this label): … factory resume demo lifts it»

#### Scenario: Виклик триває
- **WHEN** `factory pause demo` виконано під час доведено живого виклику
- **THEN** `inFlight` каже, що Factory не може перервати виклик і що ручна зупинка процесу лишить адаптер чи перевірки працювати без записаного результату; `operator.running` дорівнює `true`

#### Scenario: Без intake
- **WHEN** стану workflow для NAME немає
- **THEN** команда завершується кодом 1 з рядком оператора, а `.agents/factory/` не створено

### Requirement: Утримання блокує нові запуски
Поки намір оператора діє, `start`, `verify` і запуск ролей MUST NOT запускати перевірки чи виклики ролей і резервувати спроби; це стосується й викликів Architect у циклі ремонту плану. Виклик, що вже триває, SHALL завершитись і зберегти результат. Утриманий запуск ролей MUST повертати фазу виводу `held` і код 1. `intake` і `triage` лишаються доступними.

#### Scenario: Відмова verify
- **WHEN** діє `pause` і оператор запускає `verify`
- **THEN** команда повідомляє `Operator pause is active; … resume NAME lifts it`, файл стану побайтово той самий, перевірки не запускались

#### Scenario: Намір під час виклику Implementer
- **WHEN** намір записано, поки працює Implementer
- **THEN** Implementer завершується з одним записаним викликом, Reviewer не запускається, вивід має `phase: "held"`, а збережена фаза дорівнює `Reviewer`

#### Scenario: Намір під час ремонту плану
- **WHEN** намір записано під час першого виклику Architect, а перевірка Tier 1 плану не пройшла
- **THEN** другий виклик Architect не запускається, лічильник викликів Architect дорівнює 1

#### Scenario: Намір до першого виклику
- **WHEN** намір діє до першого запуску ролей
- **THEN** адаптер не викликається жодного разу, вивід має `phase: "held"`

### Requirement: Утриманий ремонт плану продовжується
Коли утримання зупиняє цикл ремонту плану, запуск ролей SHALL зберігати контрольну точку з фазою `planning` без резервування й без тексту зауважень. Після зняття утримання повторний запуск MUST знову виконати локальну перевірку плану й продовжити в межах двох додаткових викликів Architect; зелена перевірка веде до `review` без нового виклику.

#### Scenario: Продовження ремонту
- **WHEN** утримання знято, а перевірка плану досі не проходить
- **THEN** наступний запуск викликає Architect зі свіжими зауваженнями, а всього додаткових викликів не більше двох

#### Scenario: План виправлено вручну
- **WHEN** утримання знято, а перевірка плану проходить
- **THEN** запуск повертає `phase: "review"` без нового виклику Architect

#### Scenario: Підроблена контрольна точка
- **WHEN** контрольна точка `planning` має лічильник ремонтів 2
- **THEN** запуск відмовляє з «Invalid planning checkpoint»

### Requirement: Resume знімає утримання без повторів
`factory resume NAME` SHALL знімати намір оператора, коли команда дійшла до результату, і далі діяти за наявними правилами відновлення. Після зняття Factory MUST NOT повторювати завершені виклики ролей чи перевірки та MUST NOT змінювати режим, бюджет, ідентичність і лічильник спроб.

#### Scenario: Продовження перевірки
- **WHEN** після `pause` у фазі `apply` оператор виконує `resume`, а потім `verify`
- **THEN** `resume` повертає `phase: "apply"` з `attempts: 0`, а `verify` витрачає рівно одну спробу

#### Scenario: Продовження ролей
- **WHEN** утримання знято після завершеного виклику Implementer і запуск ролей повторено
- **THEN** Reviewer викликається один раз, а `byRole.Implementer.attempts` лишається 1

### Requirement: Приватність і сумісність стану
Вивід `operator`, `status --json` і рядок MUST NOT містити ідентичність тікета, опис чи підсумки агентів. Factory MUST NOT додавати ключі до стану workflow, крім одного ключа верхнього рівня `taskBudget` для явного вибору автобюджету під час першого intake. Старі стани MUST читатися без змін. Каталоги `holds/` і `running/` MUST NOT бути символічними посиланнями.

#### Scenario: Приватний тікет
- **WHEN** ідентичність і підсумок агента містять рядок `PRIVATE`
- **THEN** жоден вивід `operator` і `status --json` цього рядка не містить

#### Scenario: Ключі стану
- **GIVEN** тікет без taskBudget
- **WHEN** зміна проходить intake, start, verify і resume
- **THEN** ключі файла стану дорівнюють `attempts`, `budget`, `identity`, `phase`, `reason`, `run`, `success`, `tier`, `triage`

#### Scenario: Символічне посилання
- **WHEN** `.agents/factory/running` є символічним посиланням
- **THEN** запис про виклик не створюється, команда відмовляє, цільовий каталог лишається порожнім

#### Scenario: Закритий запис за посиланням
- **WHEN** `.agents/factory/running` є символічним посиланням, а в цільовому каталозі лежить закритий запис
- **THEN** стан виклику незакритий і недоведений, `closeStale` відмовляє, файл у цільовому каталозі не змінено

#### Scenario: Ключі стану з автоматичним бюджетом
- **WHEN** зміна з taskBudget проходить intake, start, verify і resume до human-pr
- **THEN** ключі файла стану дорівнюють `attempts`, `budget`, `identity`, `phase`, `reason`, `run`, `success`, `taskBudget`, `tier`, `triage`
- **AND** operator і status --json не містять приватного знімка
