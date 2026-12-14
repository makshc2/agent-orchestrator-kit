## Why

Оператор Factory сьогодні не бачить відповіді на три питання: чи щось зараз виконується, яка фаза щойно завершилась і що саме він має зробити. Команди `factory intake/start/verify/resume` друкують JSON із полем `next`, але не кажуть, чи процес зупинено; запуск ролей живе окремим скриптом `scripts/factory-agents.mjs`, якого немає в пакеті; стану «verifying» чи «uncertain» не відрізнити від перерваного виклику, бо жоден процес не лишає запису про себе. Рішення користувача від 2026-12-14: Factory завжди явно повідомляє (а) працює щось чи все зупинено, (б) яка фаза завершилась і яка поточна, (в) яка дія потрібна від оператора або що дія не потрібна. Невідоме називається невідомим. План `docs/agent-factory-plan.md` (розділ 7, `add-factory-cli`) додатково вимагає єдиних команд `factory run`, `status`, `watch`, `report`, пояснення долі поточного виклику для `pause`, `resume`, `stop` і перевірки, що відновлення не дублює завершену роботу.

## What Changes

- Новий модуль `scripts/factory-status.mjs`. Чиста функція `operatorStatus(...)` відображає стан workflow, стан запуску ролей, намір оператора та ознаку запису про виклик у `{ running, phase, finished, operatorAction, required }`. `running` має три значення: `true`, `false`, `"unknown"`. Єдина функція `renderOperator(name, status)` будує рядок для людини. Таблиці `WORKFLOW_PHASES` і `AGENT_PHASES` перелічують усі фази, які скрипти можуть зберегти; тест звіряє їх із кодом.
- Кожна дія називає буквальну наступну команду або каже, що стан кінцевий: у формі встановленого CLI, а для прямих скриптів у формі `node scripts/…`. Причини `inspect` і `exhausted` команда передає кодом, який не пишеться у стан.
- Кожна команда, крім `report`, на кожному шляху завершення (успіх, відмова, невалідна назва, помилка використання) друкує рядок оператора: `status` і `watch` — на stdout, решта команд — останнім рядком stderr, а їхній JSON на stdout отримує поле `operator`. Те саме роблять прямі скрипти `factory-workflow.mjs` і `factory-agents.mjs`. Наявні поля JSON і коди завершення не змінюються.
- `factory status NAME [--json]`: читає стан і нічого не пише; код 0 також для невідомого стану.
- Запис про виклик `.agents/factory/running/NAME.json` (`pid`, `host`, `command`, `startedAt`, ідентичність процесу, після завершення `done: true`). `running: true` повертається лише з доказом: той самий хост, те саме завантаження системи й той самий час старту процесу з `/proc`. Без доказу, зокрема на системах без `/proc`, відповідь `"unknown"`. Незакритий запис із завершеним процесом теж дає `"unknown"`, бо процес адаптера чи перевірок міг лишитися.
- Чужий незакритий запис не перезаписується: `verify` і `run` відмовляють, не витративши спроби. Поки виклик доведено живий, `intake`, `start`, `verify` і `resume` нічого не змінюють і кажуть, коли повторити. `resume` закриває запис, який не доведено живий.
- `factory watch NAME [--interval S] [--timeout S]`: опитує той самий статус, друкує рядок при зміні й завершується, коли живого виклику не доведено. Токенів у реальному часі не показує.
- `factory run NAME --adapter FILE.mjs --limits FILE.json`: тонка обгортка над `runAgents`; `scripts/factory-agents.mjs` і `scripts/factory-status.mjs` входять у пакет. Підказка `next` для verify використовує встановлену команду.
- `factory pause NAME` і `factory stop NAME`: записують намір оператора в `.agents/factory/holds/NAME.json` і друкують, що станеться з поточним викликом. Поточний виклик не переривається, і команда не радить зупиняти його процес. Поки намір діє, `start`, `verify` і запуск ролей нічого не запускають, також між викликами ремонту плану. `factory resume NAME` знімає намір. `stop` не остаточний і відрізняється від `pause` лише міткою; це сказано в рядку.
- Запуск ролей отримує нову збережену фазу `planning`: утримання під час ремонту плану лишає контрольну точку, з якої ремонт продовжується, замість резервування `uncertain`. Утриманий запуск повертає фазу виводу `held` з кодом 1.
- Файл стану `workflows/NAME.json` не отримує нових ключів; старі файли стану читаються без змін.

## Non-goals

- Примусове переривання поточного виклику. Команди Factory синхронні, адаптер запускається через `spawnSync`; вбивство батьківського процесу лишає адаптер працювати без записаного результату. `pause` і `stop` лише записують намір і пояснюють наслідки. Справжнє переривання відкладено до `add-factory-live-monitoring`.
- Токени, тривалість, остання подія та поточна дія агента в реальному часі (`add-factory-live-monitoring`). `watch` показує лише збережені контрольні точки.
- Доказ живого процесу без `/proc` (macOS, Windows): там `running` для живого виклику дорівнює `"unknown"`, а `watch` завершується одразу.
- Вибір виконавця за назвою (`add-factory-provider-routing`): `run` приймає шлях до адаптера оператора; `scripts/factory-codex-adapter.mjs` у пакет не додається.
- Обчислення бюджету токенів, часу та виправлень (`add-factory-task-budget`): файл лімітів оператор пише сам.
- Прапорець `factory run --timeout`: діє наявне типове значення 300 с.
- Остаточний `stop`, який вимагав би нового intake (рішення оператора: `stop` дорівнює `pause`, крім мітки).
- Рядок оператора у `factory report`: звіт не читає стан workflow, його stdout і stderr лишаються побайтово тими самими, також для помилок використання.
- Команди `pause` і `stop` у прямому скрипті `scripts/factory-workflow.mjs`: скрипти лише поважають записаний намір.
- Зміни в `docs/agent-factory-plan.md`, CHANGELOG і версії пакета.

## Acceptance criteria

- `node --test test/factory-status.test.js` проходить 14 тестів. Таблиця фікстур має 58 рядків і покриває: відсутній стан; кожну фазу workflow (`quick`, `proposal`, `apply`, `retry`, `verifying`, `verified`, `human-pr`, `inspect`, `exhausted`, `failed`); кожну фазу запуску ролей (`uncertain` для трьох ролей і без ролі, `planning`, `review`, `Implementer`, `Reviewer`, `budget`, `blocked`, `planning-blocked`, `verify`); п'ять кодів причин; Strict із `--reviewed`; форму команд прямого скрипта; `pause` і `stop`; незакритий запис поза викликом у польоті (мертвий pid, інший хост, нечитний запис під утриманням); нечитний файл, невідому фазу, стан ролей без workflow.
- Кожна дія в таблиці містить буквальну команду (`npx agent-orchestrator-kit …`, `node scripts/…`, `node bin/…`), шлях `.agents/factory/` або слова «nothing left to run»; тест перевіряє це регулярним виразом для всіх 58 рядків.
- Для `verifying` результат залежить від ознаки запису: `alive` дає `running: true`, `required: false` і pid у дії; `gone` дає `running: false` і `finished: "verify (interrupted, attempt spent)"`; `orphaned`, `unproven` і відсутній запис дають `running: "unknown"`.
- Тест звіряє ключі `WORKFLOW_PHASES` з усіма `finish('...')` і `state.phase = '...'` у `scripts/factory-workflow.mjs`, коди причин із четвертим аргументом `finish`, а ключі `AGENT_PHASES` зі списком `const phases = [...]` у `scripts/factory-agents.mjs`.
- `node bin/agent-orchestrator.js factory status demo` у порожньому каталозі друкує рядок `Factory demo: STOPPED (nothing is running) | phase: none | finished: nothing yet | action required: npx agent-orchestrator-kit factory intake demo FILE.json`, код 0, stderr порожній, каталог лишається порожнім.
- Успішний `factory intake` друкує на stdout один рядок JSON із полем `operator`, а на stderr рівно `operator.line` і перенос рядка. Перші сім ключів JSON лишаються `tier`, `reason`, `attempts`, `budget`, `phase`, `next`, `failed`.
- Відмови закінчуються рядком оператора: `factory run demo --adapter missing.mjs --limits missing.json` без intake друкує JSON з `phase: "blocked"` і `operator`, а stderr дорівнює `operator.line`; `factory status ../x`, `watch ../x`, `pause ../x`, `start ../x`, `run ../x …` закінчуються рядком `Factory (invalid name): UNKNOWN …`; `factory verify demo extra` закінчується рядком `Factory (command not run): UNKNOWN …`; `factory report demo --other` такого рядка не має.
- `node scripts/factory-workflow.mjs resume NAME` без intake друкує `Run intake first` і рядок з дією `node scripts/factory-workflow.mjs intake NAME FILE.json`; `node scripts/factory-agents.mjs run NAME …` без intake друкує JSON з `operator` і той самий рядок на stderr.
- Після `factory pause demo` або `factory stop demo` команди `start` і `verify` завершуються кодом 1 з повідомленням `Operator pause is active; npx agent-orchestrator-kit factory resume demo lifts it` (відповідно `stop`), файл `workflows/demo.json` побайтово той самий, перевірки не запускались. `factory resume demo` знімає намір; наступний `verify` витрачає рівно одну спробу.
- Намір, записаний під час виклику Implementer, дає тому завершитись: Reviewer не запускається, вивід має `phase: "held"`, `byRole.Implementer.attempts` дорівнює 1; після `resume` повторний запуск викликає Reviewer один раз і не повторює Implementer.
- Намір, записаний під час першого виклику Architect при червоній перевірці плану, зупиняє цикл: викликів Architect 1, збережена фаза `planning` без поля `reserved` і без тексту зауважень. Після `resume` запуск продовжує ремонт (усього не більше трьох викликів Architect), а при зеленій перевірці повертає `review` без нового виклику.
- При доведено живому чужому виклику `resume`, `start`, `verify`, `intake` кидають `A Factory call for demo is running (pid N). Factory cannot interrupt it; it will finish and record its own result. Nothing was changed. Retry when npx agent-orchestrator-kit factory watch demo ends`; файл стану й запис побайтово ті самі, утримання не знято. Другий `runAgents` кидає те саме й не викликає адаптер.
- Незакритий запис з іншого хоста зупиняє `verify` до резервування спроби (файл стану побайтово той самий); `resume` закриває його (`done: true`, `closedBy: "resume"`).
- Запис із живим pid, але іншою ідентичністю процесу дає ознаку `orphaned`, а без ідентичності `unproven`; у жодному з випадків `running` не дорівнює `true`.
- `factory watch demo --interval 0.1` при доведено живому процесі друкує рівно два рядки (`RUNNING`, потім `UNKNOWN` з попередженням про процес перевірок) і завершується кодом 0; з `--timeout 0.3` завершується кодом 1.
- `node --test test/factory-consumer-cli.test.js` проходить: довідка з tarball містить `status`, `watch`, `run`, `pause`, `stop`; `factory run demo --adapter ../adapter.mjs --limits ../limits.json` повертає `phase: "review"` з `operator.phase: "agents:review"`; відмова через відсутній адаптер має `operator`; каталог пакета не змінюється; `holds/` і `running/` ігноруються Git.
- Вивід `operator`, `status --json` і рядок не містять `identity`, тексту тікета чи `previous` (перевірка рядком `PRIVATE`).
- Наявні тести `test/factory-workflow.test.js`, `test/factory-agents.test.js`, `test/factory.test.js`, `test/factory-codex-adapter.test.js` проходять без зміни очікувань.
- Незакритий запис у фазі, що не є викликом у польоті (фаза ролей `review`, pid уже не існує або запис з іншого хоста): `factory status NAME` друкує `Factory NAME: UNKNOWN …` з дією «An unclosed Factory call record (pid N) blocks run and verify for NAME … npx agent-orchestrator-kit factory resume NAME closes the stale record and names the next step»; `factory run NAME …` завершується кодом 1, поле `next` його JSON дорівнює тексту відмови «An unclosed Factory call record exists for NAME … resume NAME closes the stale record», stderr дорівнює тому самому рядку, файл запису не змінено; після `factory resume NAME` запис має `done: true`, `closedBy: "resume"`, а рядок стає `STOPPED` з дією `/opsx:review NAME, then …`.
- Функція закриття закриває лише власний запис (поле `id`); залишений файл замка `running/NAME.json.lock` вважається незакритим записом, блокує `markRunning` і знімається `resume`; запис за символічним посиланням не вважається закритим, а `closeStale` відмовляє.
- Кожен із 62 мутантів із tasks.md 4.1 робить `node --test test/factory-status.test.js` червоним.
- `openspec validate add-factory-cli --strict` і `openspec validate --all --strict` проходять; `npm pack --dry-run` перелічує `scripts/factory-status.mjs` і `scripts/factory-agents.mjs`.

## Capabilities

### New Capabilities

- `factory-operator-control`: статус оператора (працює чи зупинено, фаза, потрібна дія) на кожному шляху завершення кожної команди Factory, команди `status`, `watch`, `run`, `pause`, `stop`, запис про виклик із доказом живого процесу, захист живого виклику та намір оператора.

### Modified Capabilities

Немає. Вимоги `kit-factory-workflow`, `factory-consumer-cli`, `factory-task-triage` і `kit-factory-agent-orchestration` лишаються істинними: наявні поля виводу, коди завершення, правила режиму, бюджету, ідентичності та спроб не змінюються. Нова збережена фаза `planning` запуску ролей не є ні перерваним резервуванням, ні кінцевою зупинкою планування, тому сценарій `Resume` вимоги `Planning accounting and restart safety` лишається істинним; межа у два додаткові виклики Architect зберігається.

## Impact

Вісім файлів репозиторію: `scripts/factory-status.mjs` (новий), `test/factory-status.test.js` (новий), `scripts/factory-workflow.mjs`, `scripts/factory-agents.mjs`, `bin/agent-orchestrator.js` (група `factory`, один імпорт і спільна конфігурація виводу помилок commander), `package.json` (поле `files`), `README.md` (розділ Local Factory workflow), `test/factory-consumer-cli.test.js`. Нові приватні каталоги `.agents/factory/holds/` і `.agents/factory/running/` покриває наявне правило ігнорування `.agents/factory/`. Файл стану запуску ролей може мати нову фазу `planning`; старіший kit такий файл відхилить як невалідну контрольну точку. Без мережі, моделей і нових залежностей. Готовий вміст двох нових файлів лежить у `openspec/changes/add-factory-cli/assets/`.
