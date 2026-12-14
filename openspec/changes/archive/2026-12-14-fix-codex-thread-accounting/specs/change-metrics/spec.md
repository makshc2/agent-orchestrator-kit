## MODIFIED Requirements

### Requirement: Codex rollout spend is one cumulative record
`collectCodex` SHALL read `rollout-*.jsonl` under `CODEX_HOME/sessions` when `CODEX_HOME` is set, otherwise under `HOME/.codex/sessions`. A file matches only when `session_meta.payload.cwd` equals the collect cwd. It SHALL emit one source per thread: id `payload.id` of the first `session_meta` row, group `session_id`, model the latest `turn_context.payload.model`, tokens from the last `token_count` event's `payload.info.total_token_usage`. Repeat `last_token_usage` snapshots MUST NOT be summed.

#### Scenario: Cumulative total is not the sum of snapshots
- **GIVEN** one matching rollout whose last `token_count` event has `total_token_usage.input_tokens` 100 and an earlier event repeats a snapshot
- **WHEN** collect runs
- **THEN** `inputTokens` is 100
- **AND** the repeated snapshot is not added a second time

#### Scenario: A different cwd is ignored
- **GIVEN** a rollout whose `session_meta.payload.cwd` is another directory
- **WHEN** collect runs
- **THEN** neither its thread id nor its `session_id` is in `sourceIds`

#### Scenario: Threads of one session are separate sources
- **GIVEN** two matching rollouts with `session_id` `S`, one with `payload.id` `S` and one with `payload.id` `C`
- **WHEN** collect runs
- **THEN** two sources are emitted with ids `S` and `C`
- **AND** both carry the group `S`

#### Scenario: A forked child keeps the id of its first metadata row
- **GIVEN** a rollout whose first `session_meta` row has `payload.id` `C` and whose second `session_meta` row has `payload.id` `S`
- **WHEN** collect runs
- **THEN** the source id is `C`

### Requirement: Codex rollout window and cumulative upgrade
A rollout enters the persist, archive, or leftover window only when the top-level `timestamp` of its last `token_count` event is inside that window. The kit MUST NOT add a third window. Source `at` SHALL be that timestamp. A missing timestamp excludes the file. A thread id with no stored base and no legacy `session_id` base SHALL record its full total. A stored thread id SHALL add only the growth of its own `totalTokens`. Cursor, Claude, and Amp dedup MUST stay unchanged.

#### Scenario: A token_count timestamp outside the window is excluded
- **GIVEN** a rollout whose cwd matches and whose last `token_count` `timestamp` is before the persist window
- **WHEN** collect runs for that window
- **THEN** that thread id is not in `sourceIds`

#### Scenario: A second persist adds only the growth
- **GIVEN** an earlier session has `sourceIds` containing thread id `S` and `sourceTotals` for `S` is 100
- **AND** the same rollout now has cumulative `total_tokens` 140 and its last `token_count` `timestamp` is inside the new persist window
- **WHEN** persist runs
- **THEN** the new session records 40 tokens of growth for `S`, not 140
- **AND** `sourceTotals` for `S` on the collecting session is 140
- **AND** `S` appears once in that session's `sourceIds`

#### Scenario: An unchanged cumulative total adds nothing
- **GIVEN** `sourceTotals` for `S` is already 140
- **AND** the rollout's last `token_count` total is still 140 and its timestamp is inside the window
- **WHEN** persist runs
- **THEN** the new session does not add tokens for `S`

#### Scenario: Another thread of the same session does not hide the growth
- **GIVEN** thread `S` has a stored base 100 and thread `C` of the same `session_id` has a stored base 40
- **AND** only the rollout of `C` has a new `token_count` event inside the window, with total 70
- **WHEN** persist runs
- **THEN** the new session records 30 tokens for `C`
- **AND** `sourceTotals` on that session is `{ C: 70 }`

### Requirement: Спільний приріст Codex між змінами

Для одного проєкту Factory SHALL рахувати кожен потік Codex від найбільшого вже записаного total цього потоку серед активних і архівних змін за всіма шляхами збору, включно з паралельними CLI зі спільним блокуванням. Автономний Cursor hook поза цією гарантією. Перший знімок потоку в сесії без старої бази дає повний внесок. Повтор чи спад MUST NOT зменшувати базу або додавати витрати.

#### Scenario: Перехід між процесами

- **WHEN** A записує 100, B в іншому процесі збирає 140 і потім знову 140
- **THEN** внески становлять 100, 40, 0, перша сесія B має sourceTotals 140 і byModel на 40, остання лишається unreported

#### Scenario: Спад після архівації

- **WHEN** A перенесено в archive з Codex sourceTotals 100 без компонентів, а B бачить rollout без payload.id із 90 і потім 140
- **THEN** B додає лише 40 зі значеннями невідомих компонентів null, файл A незмінний

#### Scenario: Незалежні джерела

- **WHEN** новий Codex id вперше має 140, хоча інше джерело вже має 100
- **THEN** новий id додає 140

#### Scenario: Перехід між змінами з потоками

- **WHEN** A записує батька S на 100 і дитину C на 40, а B в іншому процесі бачить S на 100 та C на 70 і потім повторює збір
- **THEN** B додає 30 лише для C із sourceTotals { C: 70 }, повтор лишається unreported, разом у журналах 170

#### Scenario: Спад потоку через межу переходу

- **WHEN** стара база S дорівнює 100, rollout потоку S з payload.id містить подію 100 та пізнішу подію 90, а далі лічильник зростає до 140
- **THEN** перший збір нічого не додає й записує базу 100, другий додає 40

### Requirement: Невизначене авторство спільної події Codex

Коли різні зміни збирають одну останню подію потоку Codex з однаковими id потоку, timestamp і total, Factory SHALL зберігати ознаку невідомого власника за зміною та роллю й повідомляти про неї при зборі повтору та читанні metrics обох змін через stderr. Прийнята точка з нульовим приростом MUST NOT давати такої ознаки. Читання MUST NOT змінювати файли чи формат stdout.

#### Scenario: Паралельні читачі

- **WHEN** після 100 дві зміни одночасно збирають той самий знімок 140
- **THEN** незалежно від порядку разом додано 40, diagnostics обох змін вказують спільний приріст 40 та невідомі зміну і роль

#### Scenario: Інший час повтору

- **WHEN** інша зміна бачить такий самий total з новим timestamp
- **THEN** немає нового внеску або нового попередження про спільну подію

#### Scenario: Спільна подія одного з потоків

- **WHEN** A зарахувала приріст 30 дитини C сесії S, а B збирає ту саму подію C разом із власним приростом 20 батька S
- **THEN** B додає лише 20, її codexOverlaps містить один запис з id C, sessionId S та приростом 30

#### Scenario: Нульова точка переходу

- **WHEN** A записала для потоку точку переходу з нульовим приростом, а B збирає ту саму подію цього потоку
- **THEN** B нічого не додає, не записує codexOverlaps і не попереджає про спільний приріст

### Requirement: Компоненти приросту Codex

Для додатного приросту Factory SHALL окремо віднімати input, output та cached input, зберігати відомі нулі й повертати null для відсутньої чи спадної пари окремого компонента. База іншого або невідомого потоку вважається відсутньою парою. Оцінку USD SHALL обчислювати з доступних компонентів приросту за чинними тарифами, без пропорційного масштабування та без запису в billed USD.

#### Scenario: Незмінний вихід

- **WHEN** input/output/cache змінюються з 80/20/10 на 120/20/40
- **THEN** внесок сесії та моделі становить 40/0/30, оцінка враховує 30 кешованих і 10 звичайних вхідних токенів

#### Scenario: Повтор дозбору

- **WHEN** пізня подія 120/20 двічі оброблена для закритої сесії з 80/20
- **THEN** сесія й модель разом з початковим внеском показують 120/20, підсумок зміни дорівнює 140

#### Scenario: Внесок переходу зі старої бази

- **WHEN** стара точка S має 80/20 і total 100, а потік S без власної бази показує 120/20 і total 140
- **THEN** внесок має total 40 і компоненти null, точка потоку зберігає 120/20, наступний приріст до 128/22 дає 8/2

### Requirement: Пріоритет Amp при змішаному зборі

Factory SHALL просувати базу Codex лише разом із записаним внеском byModel або як нульову базу переходу потоку зі старої бази. Якщо свіжі підсумки Amp usage мають пріоритет або таблиця Amp замінює byModel, CLI MUST відкласти вхідний Codex без запису його id, sourceTotals, sourceSessions чи прогресу.

#### Scenario: Окремий повтор після Amp

- **WHEN** змішаний збір отримав пріоритетні Amp usage та новий Codex S на 100, далі окремий Codex persist двічі бачить S у вікні
- **THEN** перша сесія зберігає підсумки й моделі Amp, наступні додають 100 і 0 відповідно

#### Scenario: Відкладені потоки

- **WHEN** змішаний збір із пріоритетними Amp usage бачить батька S на 100 і дитину C на 40, далі окремий Codex persist двічі бачить обидва потоки
- **THEN** після змішаного збору журнал не має codexProgress і ключів S чи C, наступні сесії додають 140 і 0

## ADDED Requirements

### Requirement: Потоки однієї сесії Codex додаються

Factory SHALL зараховувати додатний приріст кожного потоку Codex окремо й додавати внески потоків однієї сесії. Компоненти сесії та рядків byModel SHALL бути сумами приростів окремих потоків і MUST NOT обчислюватися як різниця лічильників різних потоків. Сесія metrics SHALL зберігати session_id кожного потокового джерела в полі sourceSessions.

#### Scenario: Три потоки

- **WHEN** потоки shared, child-a і child-b однієї сесії мають вхід/вихід/кеш/total 31000/20/7750/31020, 10000000/3/2500000/10000003 і 100000000/5/25000000/100000005
- **THEN** сесія має 110031000/28/27507750/110031028, sourceTotals містить три окремі лічильники, sourceSessions вказує shared для кожного

#### Scenario: Росте лише дитина

- **WHEN** після збору батька 100 і дитини 40 у другому вікні подію має лише дитина з лічильником 70 і входом/виходом 55/15 проти 30/10
- **THEN** нова сесія має 30 з компонентами 25/5, підсумок зміни 170

#### Scenario: Ростуть батько і дитина

- **WHEN** після 100 і 40 батько має 120, дитина 70
- **THEN** нова сесія має 50, наступний повтор збору нічого не додає

#### Scenario: Розгалужена дитина

- **WHEN** батько має 7000/7/1750/7007, а розгалужена дитина з другим рядком метаданих батька має 10000000/3/2500000/10000003
- **THEN** сесія має 10007000/10/2501750/10007010

### Requirement: Перехід зі старої бази session_id

Для потоку без власної бази в сесії зі старою базою L Factory SHALL зарахувати повний лічильник, лише якщо потік не кореневий і створений пізніше часу останнього старого знімка. Інакше внесок MUST дорівнювати max(0, лічильник − L) з компонентами null, а базою потоку SHALL стати більше з лічильника та найбільшого total його rollout, навіть за нульового внеску. Stderr SHALL назвати потік, L, лічильник і внесок.

#### Scenario: Найбільший потік батьківський

- **WHEN** стара точка S має 100, батько S показує 140, дитина C1, створена до старого знімка, показує 50, дитина C2, створена після нього, показує 25
- **THEN** внески становлять 40 без компонентів, 0 і 25, разом 65, точки S і C1 мають legacyBase 100

#### Scenario: Зростання після переходу

- **WHEN** після попереднього сценарію S зростає до 150, а C1 до 60
- **THEN** внески становлять 10 і 10 з відомими компонентами

#### Scenario: Найбільший потік дочірній

- **WHEN** стара точка S на 100 походить від дитини C, батько S показує 45, C повторює 100, а далі вони зростають до 60 і 130
- **THEN** перший збір нічого не додає й записує бази 45 і 100, другий додає 15 і 30, повторного обліку 100 немає

#### Scenario: Час старого знімка невідомий

- **WHEN** стара база S на 100 є лише в sourceTotals без часу, батько показує 140, нова дитина 25
- **THEN** внески становлять 40 і 0, дитина отримує базу 25

#### Scenario: Кореневий потік не вважається новим

- **WHEN** стара точка S має 100 з часом T, а перший рядок метаданих кореневого потоку S має пізніший час і лічильник 140
- **THEN** внесок становить 40, а не 140

#### Scenario: Нульова база після дозбору

- **WHEN** metrics --collect уперше бачить потік 45 у сесії зі старою базою 100, а наступний persist бачить 60
- **THEN** дозбір зберігає точку потоку без внеску, persist додає 15

### Requirement: Стара база сесії зберігається після переходу

Точка потоку, що пройшов перехід, SHALL зберігати legacyBase у кожному наступному записі цього потоку. Стара база сесії SHALL бути найбільшим значенням серед старих точок, старих ключів sourceTotals і legacyBase потокових точок із цим sessionId. Позначення ключа в sourceSessions MUST NOT зменшувати стару базу сесії.

#### Scenario: Старий ключ оновлено дозбором

- **WHEN** остання сесія має лише старий sourceTotals { S: 100 }, що походить від дитини C, дозбір приєднує до неї кореневий потік S на 140, а пізніший збір бачить C на 130
- **THEN** дозбір додає 40 і позначає S у sourceSessions, C додає 30, а не 130

#### Scenario: Наступний запис потоку

- **WHEN** після переходу з legacyBase 100 потік S зростає зі 140 до 150 у тій самій або іншій зміні
- **THEN** нова точка S має delta 10 і legacyBase 100

### Requirement: Rollout Codex без ідентифікатора потоку

Rollout без непорожнього payload.id у першому session_meta SHALL мати ключ session_id і рахуватися від найбільшої бази цього ключа серед старих і потокових записів. Rollout без session_id MUST лишатися поза збором. Кілька файлів з однаковим ключем в одному зборі SHALL давати одне джерело з найбільшим total і примітку про дублікат у stderr.

#### Scenario: Старий вигляд rollout

- **WHEN** rollout має лише session_id L1, стара база L1 дорівнює 100, а лічильник 140
- **THEN** внесок становить 40, sourceTotals має ключ L1, sourceSessions не має запису для L1

#### Scenario: Дублікат потоку

- **WHEN** два файли мають payload.id C з лічильниками 40 і 70
- **THEN** зараховано 70 один раз, stderr містить примітку про дублікат потоку C

### Requirement: Старі записи Codex не переписуються

Потоковий облік SHALL лишати версію metrics 2 і лише додавати поля: sessionId та legacyBase у точках codexProgress, sessionId у codexOverlaps, sourceSessions у сесії. Factory MUST NOT змінювати або перераховувати архівні журнали та старі точки codexProgress без sessionId, зокрема в журналі поточної зміни.

#### Scenario: Архів незмінний

- **WHEN** зміна B переходить зі старої бази, записаної в архівному журналі A
- **THEN** файл A побайтно незмінний, журнал B має поле version зі значенням 2

#### Scenario: Стара й потокова точки поруч

- **WHEN** журнал зміни має стару точку з id S, а новий збір записує батьківський потік S
- **THEN** codexProgress містить обидві точки, стара без sessionId збережена дослівно
