## Why

Локальний workflow (`scripts/factory-workflow.mjs`, команда `factory intake`) обирає режим лише з п'яти прапорців оператора: `highRisk` дає Strict, `quick` + `local` + `knownCheck` + `files <= 3` дає Quick, решта Standard. Режим не пояснено: у виводі лише рядок `reason` (`high-risk`, `small-local-known-check`, `standard-scope`). Реальні сигнали складності (які шляхи зачеплено, чи є залежності, чи згадано ризик в описі) ніде не враховуються. Тому задача, що чіпає `bin/` або `scripts/` на три файли, проходить як Quick, а оператор до запуску не бачить, чому система рекомендує саме цей режим. План `docs/agent-factory-plan.md` (Phase 4, `add-factory-task-triage`) вимагає до запуску показувати рекомендований режим із причинами, дозволяти оператору уточнити оцінку і повторювати оцінку при зростанні обсягу. Старт Phase 4 затверджено 2026-12-14, ця зміна йде першою, бо вона локальна й не залежить від обліку токенів.

## What Changes

- Новий модуль `scripts/factory-triage.mjs` з чистою функцією `triage(request)` без введення-виведення, мережі, моделей і дочірніх процесів. Вона читає наявні поля запиту (`files`, `quick`, `local`, `knownCheck`, `highRisk`, `description`) і нові необов'язкові: `paths` (торкані шляхи), `risks` (оголошені ризики), `dependencies` (оголошені залежності), `tier` (вибір оператора). Результат: `recommended` (Quick, Standard або Strict), впорядкований список `reasons` (`tier`, `code`, `detail`), використані `signals` та список `unknown` для сигналів, яких оператор не надав.
- Правила детерміновані, пороги й словники названо константами: `QUICK_MAX_FILES = 3`, `WIDE_FILES = 6`, `SENSITIVE_PREFIXES`, `STRICT_RISKS`, `DESCRIPTION_KEYWORDS`. Запит лише зі старими полями дає той самий режим, що й сьогодні.
- `intake` викликає `triage`, записує результат у стан як необов'язковий ключ `triage` (стара форма стану лишається чинною) і повертає його у виводі. Режим = вибір оператора, якщо він заданий і не нижчий за рекомендацію, інакше рекомендація.
- Нова дія `triage NAME FILE.json` (також `factory triage NAME FILE.json`): показує рекомендацію до запуску і нічого не пише на диск.
- Повторна оцінка: кожен повторний `intake` перераховує оцінку з новими фактами. Якщо режим зростає, діє наявне правило (повернення до планування, скасування допуску). Якщо не зростає, оновлюється лише блок `triage` (рекомендація, сигнали, `revision` лише при зміні), а `tier`, `budget`, `identity`, `attempts` не змінюються; старий стан без `triage` не змінюється. Додатково вивід workflow містить попередження `retriage`, коли у `tasks.md` більше різних шляхів у рядках `Files:` (без шляхів під `openspec/changes/`), ніж `triage.signals.files`; повторний intake з оновленими фактами його гасить. Це лише підказка.
- Правила, що лишаються: режим після intake не знижується, бюджет і ідентичність незмінні, `highRisk` має пріоритет, оператор не може вибрати режим нижчий за рекомендацію.

## Non-goals

- Обчислення бюджету токенів, часу, виправлень (`add-factory-task-budget`): бюджет лишається цілим числом спроб verify, незмінним.
- Єдиний інтерфейс `factory run/status/watch/report` (`add-factory-cli`): додається лише одна підкоманда `factory triage`.
- Моніторинг у реальному часі (`add-factory-live-monitoring`) та вибір виконавця (`add-factory-provider-routing`).
- Оцінка за історією подібних запусків, метриками чи моделлю: у цій версії лише детерміновані правила та фікстури.
- Автоматичне зниження режиму, автоматичне заповнення `paths`, `risks`, `dependencies` з диска, Git чи мережі.
- Автоматичне підвищення режиму з `tasks.md`: `retriage` лише попереджає, рішення за оператором.

## Acceptance criteria

- `node --test test/factory-triage.test.js` проходить і містить таблицю з десяти фікстур: запит лише зі старими полями дає Quick з `unknown` = `["paths","risks","dependencies"]`; шлях `bin/agent-orchestrator.js` дає Standard із причиною `sensitive-path:bin/`; `files: 6` разом зі шляхом `scripts/x.mjs` дає Strict із `wide-sensitive-scope`; `risks: ["security"]` дає Strict із `risk-declared:security`; `highRisk: true` дає Strict, першою причиною є `high-risk-flag`.
- Порядок причин: усі Strict, потім усі Standard, потім Quick; рекомендація дорівнює режиму першої причини. Тест перевіряє точний масив `code`.
- Невідомі дані не вгадуються: без `paths` у `signals.paths` рядок `"unknown"`, а не порожній масив, і сигнал немає в `reasons`.
- `node --test test/factory-workflow.test.js` проходить: старі тести без змін очікувань; новий тест перевіряє запис `triage` у стані, незмінність старого стану без ключа `triage`, відмову `Operator tier is below the triage recommendation`, відсутність опису у виводі та в об'єкті `triage` (у стані опис є лише в наявному полі `identity`), оновлення блоку `triage` без зміни режиму, гасіння `retriage` повторним intake.
- `node scripts/factory-workflow.mjs triage NAME FILE.json` друкує JSON із `recommended`, `reasons`, `signals`, `unknown`, `current`, `wouldRaise`, `saved: false`; після виклику `.agents/factory/workflows/NAME.json` не створено й не змінено (порівняння `sha256sum` до і після).
- Повторний intake з `files` 3 → 4 піднімає Quick до Standard зі збереженням бюджету та витрачених спроб; повтор із меншими фактами лишає `tier`, `budget`, `identity`, `attempts` ті самі (режим не знижується), а блок `triage` показує нову рекомендацію.
- `resume` для зміни, у `tasks.md` якої 5 різних шляхів у рядках `Files:` при заявленому `files: 3`, повертає поле `retriage`; при 3 шляхах поле відсутнє; вивід без `triage` у стані (старий стан) не має поля `retriage`; шлях під `openspec/changes/` у `Files:` не враховується.
- Тест статичної перевірки: `scripts/factory-triage.mjs` не містить імпортів, окрім вбудованих `node:`, і слів `fetch(`, `child_process`, `spawn`, `exec`.
- Мутаційна перевірка у тимчасовій копії: кожен із мутантів T1–T9 з tasks.md 4.1 робить хоча б один тест червоним.
- `node bin/agent-orchestrator.js factory triage --help` друкує опис підкоманди; `npm pack --dry-run` перелічує `scripts/factory-triage.mjs`.
- `openspec validate add-factory-task-triage --strict` і `openspec validate --all --strict` проходять.

## Capabilities

### New Capabilities

- `factory-task-triage` — детермінована рекомендація режиму з причинами та невідомими даними, запис у стан, перегляд до запуску, перевірка оператором і повторна оцінка при зростанні обсягу.

### Modified Capabilities

- `kit-factory-workflow` — вимога `Ticket routing`: Strict також для причин triage (оголошений суворий ризик, широкий чутливий обсяг, вищий режим оператора), Quick лише без причин triage для вищого режиму. Наявний сценарій `Quick escalation` лишається істинним.

## Impact

`scripts/factory-triage.mjs` (новий), `openspec/specs/kit-factory-workflow/spec.md` (через delta), `scripts/factory-workflow.mjs`, `bin/agent-orchestrator.js` (одна підкоманда), `package.json` (поле `files`), `README.md` (розділ Local Factory workflow), `test/factory-triage.test.js` (новий), `test/factory-workflow.test.js`. Файли стану `.agents/factory/workflows/*.json` лишаються читними: ключ `triage` необов'язковий. Без мережі, моделей і нових залежностей.
