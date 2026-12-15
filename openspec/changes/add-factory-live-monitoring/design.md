## Context

`runAgents` (`scripts/factory-agents.mjs`) веде ролі Architect, Implementer, Reviewer. Перед кожним викликом адаптера `conduct` ставить фазу `uncertain` з `reserved` і збільшує `byRole[role].attempts`, зберігає контрольну точку `.agents/factory/agents/NAME.json`, викликає `dispatch` (`spawnSync`), після відповіді додає токени до `usage` і `byRole` і знову зберігає. Запис про виклик `.agents/factory/running/NAME.json` (`markRunning`) гарантує один живий виклик на NAME; його пишуть і `run`, і `verify` (поле `command`). `callInfo` дає доказ живого процесу, але не каже, яка саме команда його запустила. `factory status` і `watch` читають лише збережені файли.

Наслідки для моніторингу:

1. Під час `spawnSync` оркестратор не виконується. Подій «зсередини» виклику немає. `lastEventAt` під час виклику дорівнює моменту запуску виклику, а не активності агента. Це кажемо оператору прямо.
2. Токени відомі лише після виклику. До того їхній стан `pending`.
3. Адаптер Codex віддає одну суму токенів. Розклад вхід/вихід з'являється, лише якщо адаптер поверне необов'язкові `inputTokens` і `outputTokens`; Codex у цій зміні не змінюється.
4. `costMicros` Codex завжди `null`; за встановленого ліміту вартості залишок вартості `unknown`.

## Goals / Non-Goals

Goals: показати для кожного виклику роль, виконавця, фазу, поточну дію, тривалість, час останньої події, токени вхід/вихід/сума, залишок бюджету, без запису у `status`/`watch` і без приватного вмісту.

Non-Goals: див. proposal (дашборд, сервер, нові ролі, провайдер-роутинг, автобюджет, переривання, жорстка межа витрат, зміна адаптера Codex).

## Decisions

### D1. Окремий журнал, а не нові ключі контрольної точки

Журнал `.agents/factory/events/NAME.json` виведений (derived) і окремий від `agents/NAME.json`: він не змішує приватний стан рішень з даними показу, старіший kit його просто не бачить, а новий ключ у контрольній точці довелося б узгоджувати з її валідаторами й тестами. `run` журнал ніколи не читає для рішень, лише пише: пошкоджений журнал не може вплинути на бюджет, повтори чи коди завершення.

### D2. Формат: один JSON-знімок, переписуваний атомарно

Не JSONL: додавання в кінець не атомарне, обрив лишає напівстрічку. Знімок до 64 КіБ переписується за схемою `save`: тимчасовий файл `FILE.<uuid>` з `wx`, режим 0600, `rename`. Каталог `events/` створюється з режимом 0700 після `lstat`-перевірки, що `.agents`, `.agents/factory`, `events` і сам файл не є символічними посиланнями чи не-звичайними файлами; тоді запис пропускається без помилки. Обмеження: між `lstat` і `rename` лишається вікно (TOCTOU), як у наявних `save` і `linked()`; це не гарантія проти зловмисника з правом запису в проєкт, а захист від випадкових посилань.

Схема (усі ключі закриті, невідомий ключ робить файл нечитним):

```json
{
  "version": 1,
  "runId": "<id запису running/NAME.json>",
  "limits": { "repairs": 2, "tokens": 500000, "roles": {}, "reviewerReserve": {} },
  "calls": [
    {
      "seq": 1, "role": "Architect", "executor": "codex", "phase": "uncertain", "action": "waiting-result",
      "startedAt": 1765790000000, "lastEventAt": 1765790000000, "endedAt": null,
      "tokens": { "in": null, "out": null, "total": null, "state": "pending" }
    }
  ],
  "check": null,
  "final": null
}
```

- `runId`: `id` запису `running/NAME.json`, який відкрив цей `run` (D3).
- `role`: `Architect` | `Implementer` | `Reviewer`.
- `phase`: збережена фаза запуску ролей на момент запису (`uncertain`, `planning`, `review`, `Implementer`, `Reviewer`, `budget`, `blocked`, `planning-blocked`, `verify`).
- `action` виклику: `waiting-result`, `result-recorded`, `result-unknown`. Вільного тексту немає.
- `startedAt`, `lastEventAt`, `endedAt`: цілі мілісекунди; `endedAt` `null`, доки виклик не закрито.
- `tokens.state`: `pending` (результат не записано), `reported` (адаптер віддав суму), `absent` (адаптер завершився без токенів), `unknown` (результат не записано через збій адаптера). Для `reported` обов'язкове `total`; `in` і `out` або обидва числа з `in + out === total`, або обидва `null` (розклад не повідомлено).
- `check`: `null` або `{ "action": "plan-check", "startedAt", "lastEventAt", "endedAt" }` для локальної перевірки плану Tier 1 після виклику Architect (до 90 с). Це окремий запис, не стан виклику: виклик на цей час уже закрито зі `reported`.
- `final`: `null` або `{ "phase": <фаза виводу `runAgents`: `held`, `budget`, `review`, `verify`, `blocked`, `planning-blocked`, `uncertain`, `planning`>, "at": ms }`.
- `executor`: фіксована таблиця за базовим ім'ям файла адаптера: `factory-codex-adapter` дає `codex`, будь-що інше `adapter`. Довільне ім'я файла (яке може бути приватним чи схожим на секрет) не потрапляє у журнал.
- `limits`: копія валідованого об'єкта лімітів запуску (числа; без `costMicros: null`-полів). Шлях до файла лімітів не пишеться.
- Поля `agent`/ідентичності агента немає: жодна вимога його не потребує, а хеш короткої ідентичності можна відновити перебором.
- Закритість схеми: вимога в специфікації стосується події виклику (`calls[]`) і верхніх полів `version`, `runId`, `limits`, `check`, `final`; будь-який інший ключ чи значення поза переліком робить файл нечитним.
- `calls` обмежено 64 останніми записами. Журнал належить одному запуску: новий `run` створює файл заново (D3).

### D3. Один писар, прив'язка до запису про виклик, застарілий журнал

`markRunning` гарантує, що для NAME існує один писар (другий `run` відхиляє наявний запис про виклик до першої події). Додатковий захист «чужий runId — пропустити запис» **не** вводиться: після краху (SIGKILL під час `spawnSync`) у файлі лишається незакритий виклик іншого `runId`, і таке правило вимкнуло б моніторинг назавжди. Новий `run` завжди замінює файл повністю, також застарілий чи нечитний (журнал похідний). Не замінюється лише файл за символічним посиланням чи не-звичайний файл.

`runId` береться з запису про виклик: `markRunning` повертає закривальну функцію з додатковою властивістю `id` (id запису; поведінка й формат запису не змінюються). `runAgents` передає його в `conduct`.

Читач `readLive` додатково читає (лише `lstat` + `readFileSync`) `running/NAME.json` і вважає журнал належним живому виклику, лише коли `record.id === journal.runId`, `record.command === 'run'` і `callInfo.state === 'alive'`. Так `factory verify`, що відкрив власний запис для того ж NAME, не робить мертвий виклик адаптера «працюючим».

### D4. Точки запису

Єдиний об'єкт `journal = openJournal(cwd, name, runId)` створюється в `runAgents` (де відомий `end.id` запису про виклик) і передається в `conduct` опцією `journal`, бо його використовують і `conduct` (виклики), і `runAgents` (`finish`). Методи best-effort (помилка не виходить назовні):

1. `start(limits, executor)`: на початку `conduct` після валідації лімітів: новий порожній журнал.
2. `callOpen(role, phase)`: після `save(file, run)` із `phase: 'uncertain'` і перед `dispatch`: виклик `waiting-result`, `pending`.
3. `callClosed({ total, in, out })`: одразу після `save(file, run)`, який іде безпосередньо за `account(...)` результату, і перед `planningFeedback`: `result-recorded`, `endedAt`. `total` = `reply.tokens`; `null` дає `absent`. `in`/`out` беруться з необов'язкових `reply.inputTokens`/`reply.outputTokens` і зберігаються лише коли обидва числа та `in + out === total`; інакше обидва `null` (розклад не повідомлено). Codex цих полів не повертає. Прапор `recorded = true` ставиться тут.
4. `callUnknown()`: у `catch` адаптера лише якщо `recorded` ще `false`: `result-unknown`, `unknown`. Якщо результат уже збережено, а кидає пізніший крок (`advance` з `Missing verdict`, `loadRun`), журнал лишає `reported`: токени справді в контрольній точці.
5. `checkOpen()`/`checkClosed()`: навколо `planningFeedback` для Architect (`check`).
6. `finish(phase)`: в одному місці, у `runAgents` після повернення з `conduct` (тож усі `return` у циклі: `overflow`, `blocked` при `start`, `held`, `handoff`, покриті однією точкою). `held` (`result('held', …)` при утриманні оператора) отримує `final.phase: 'held'`; якщо утримання настало до першого виклику, `calls` порожній, незакритих викликів немає. Якщо `conduct` кинув виняток, `finish` не викликається: лишається незакритий виклик, який читач покаже як `unknown`.

Логіка вибору ролей, лімітів, повторів і значення `next` не змінюються.

### D5. Залишок бюджету

`budgetView(limits, run, role)` повертає для кожного лічильника (`tokens`, `costMicros`) і `repairs`: `cap`, `used`, `remaining`, `state`:

- глобально: `remaining = cap - run.usage[k]`;
- за роллю: `roles[role][k] - byRole[role][k]`;
- резерв Reviewer: для не-Reviewer зменшує доступне на `max(0, reserve - byRole.Reviewer[k])`, точно як `allowance`;
- стан: `unlimited` (ліміту немає), `ok`, `exhausted` (≤ 0), `unknown` (потрібне використання `null`, наприклад `costMicros` Codex).

Поки виклик `pending`, показується `remaining before this call` і мітка `call spend pending`. Показати «залишилось N» без цієї мітки було б неправдою: виклик може перевищити залишок (пілот: 1 161 779 токенів за ліміту 500 000). Жорсткої межі це не створює. Арифметика повторює `allowance` без імпорту його: `allowance` не експортується, а імпорт з `factory-agents.mjs` у `factory-live.mjs` створив би цикл. Тест перевіряє `budgetView` літеральними очікуваними числами (ліміт 1000, використано 400, резерв 300: Implementer 300, Reviewer 600; ліміт ролі; `unknown`; `exhausted`; `unlimited`). `usage` і `byRole` читаються з контрольної точки під час показу, ліміти беруться з журналу. Без журналу залишок не обчислюється.

### D6. Чесність: що показувати, коли доказу немає

| Умова | Показ |
|---|---|
| Виклик не закритий, `runId` збігається з id запису, команда `run`, `callInfo` `alive` | `running`, тривалість `now - startedAt` |
| Виклик не закритий і хоча б одна з цих умов не виконана (включно із записом від `verify`) | `unknown (no live proof)`, тривалість `unknown`, абсолютний `lastEventAt` UTC з `(stale)` |
| `check` не закрито, умови як для `running` | `plan-check running`; інакше `unknown (no live proof)` |
| `startedAt > now` | тривалість `unknown` |
| `tokens.state === 'pending'`, виклик доведено живий | `awaiting data` |
| `tokens.state === 'pending'`, живого доказу немає | `unknown (no live proof)` (дані вже можуть не прийти) |
| `tokens.state === 'absent'` | `not reported by executor` |
| `tokens.state === 'unknown'` | `unknown (result not recorded)` |
| `reported`, розклад `null` | `total N`, вхід/вихід `not reported` |
| журнал відсутній | `monitoring: no data` |
| журнал нечитний, завеликий, хибна схема, посилання | `monitoring: unknown (journal unreadable)` |
| `agents/NAME.json` нечитна | токени з журналу, залишок `unknown` |
| платформа без `/proc` (`callInfo` дає `unproven`) | `running` ніколи, лише `unknown`: це чесно |

Тривалість для незакритих викликів обчислює читач, а не зберігає файл. Для закритих: `endedAt - startedAt`.

### D7. Редагування приватного вмісту

Писар приймає лише закриту структуру: роль, дію й фазу з переліків, числа, `executor` з фіксованої таблиці. Він не має параметрів для тексту підсумку, `previous`, ідентичності, `changeDir` чи шляху. Читач перевіряє ті самі переліки, тож підроблений файл із довільним рядком нечитний, а його вміст не друкується. Тест кладе `PRIVATE` в ідентичність, підсумок, `previous`, назву тікета й абсолютний шлях адаптера, а ім'я адаптера схоже на секрет (`sk-abc123-adapter.mjs`), і перевіряє журнал, текстовий вивід і JSON `--live`.

### D8. Показ без запису і форма `live`

`factory status NAME --live [--json]` і `factory watch NAME --live` викликають `readLive` (`lstat` + `readFileSync` + `JSON.parse`, нічого не створюють). Без `--live` код шляху не торкається журналу. `status --live` друкує рядок оператора, потім рядки `Live …`; з `--json` до наявного об'єкта (`name`, `workflow`, `agents`, `hold`, `operator` не змінюються) додається ключ `live` = `data` з `liveView`:

```json
{
  "state": "ok | absent | unreadable",
  "running": true,
  "call": { "role": "Implementer", "executor": "codex", "phase": "uncertain", "action": "waiting-result",
            "startedAt": 0, "lastEventAt": 0, "endedAt": null, "durationMs": null, "sinceLastEventMs": null,
            "tokens": { "in": null, "out": null, "total": null, "state": "pending" } },
  "check": null,
  "final": null,
  "budget": { "tokens": { "cap": 0, "used": 0, "remaining": 0, "state": "ok" },
              "costMicros": { "cap": null, "used": null, "remaining": null, "state": "unlimited" },
              "repairs": { "cap": 2, "used": 0, "remaining": 2 } }
}
```

`running` має значення `true`, `false` або `"unknown"` за таблицею D6; `call`, `check`, `final`, `budget` дорівнюють `null`, коли даних немає (`state: absent` і `unreadable` дають лише `state`). У `live` немає шляхів, ідентичності, `runId`. `watch --live` друкує живі рядки при зміні кортежу (роль, дія, стан токенів, числа токенів, залишок, `running`, наявність `check`) незалежно від того, змінився чи ні рядок оператора; зміна лише тривалості нових рядків не породжує. Умова завершення `watch` і код виходу не змінюються.

Приклад рядка:

`Live demo: Implementer | executor: codex | phase: uncertain | action: waiting-result | duration: 3m12s | last event: 3m12s ago | tokens in/out/total: awaiting data | budget tokens: 380000 left before this call (call spend pending)`

### D9. Що не обіцяємо

Немає серцебиття агента, прогресу всередині виклику, переривання, жорсткої межі витрат. `last event` — остання подія Factory, не активність моделі: під час виклику він збігається з тривалістю, бо остання подія — запуск виклику. Без `/proc` `running` недосяжне. `readLive` і `callInfo` читають запис про виклик окремо, тож між ними можливе вікно: показ може запізнитись на мить завершення.

### D10. Існуючі тести

Модуль `factory-live.mjs` імпортується статично з `factory-agents.mjs`, тож тест `test/factory-status.test.js` («a direct role run that throws…», рядки 938-940) копіює фіксований список модулів у тимчасову теку й без нового файла впаде з `ERR_MODULE_NOT_FOUND`. Рішення: у цьому списку додається один рядок `'scripts/factory-live.mjs'`. Жодні очікування чи перевірки не змінюються. Це єдина допустима правка наявних тестів; вона видима, і пропущений у пакеті модуль не вимикає моніторинг мовчки. Тому твердження «існуючі тести без правок» у цій зміні звучить так: жоден наявний тест не змінює очікувань, змінюється лише список копійованих модулів. `package.json` `files` отримує `scripts/factory-live.mjs` раніше за першу задачу з імпортом, бо `test/factory-consumer-cli.test.js` пакує tarball.

## Рішення за відкритими питаннями

1. Розклад вхід/вихід Codex: окрема зміна (потребує правки `deepEqual` у `test/factory-codex-adapter.test.js`). Тут показується сума; `inputTokens`/`outputTokens` у відповіді адаптера підтримуються як необов'язкові. Пункт плану виконано частково.
2. `--live` лише за опцією.
3. Мітка виконавця з фіксованої таблиці за ім'ям файла (`codex` або `adapter`); `add-factory-provider-routing` пізніше замінить джерело.
4. Історії кількох запусків немає: журнал лише останнього запуску.
5. Очищення журналу при archive не робиться: файл локальний, `.agents/factory/` в `.gitignore`.

## Risks / Trade-offs

- Оператор може прочитати `last event` як активність агента. Пом'якшення: README і текст рядка.
- Вхід/вихід токенів для Codex не показується (суму лише). Пункт плану не позначається виконаним.
- Крах між `save` контрольної точки і `callOpen` лишає виклик без запису в журналі: читач покаже попередній стан або `no data`; контрольна точка `uncertain` лишається джерелом істини.
- Дрейф словника фаз: тест звіряє перелік `phase` журналу з `AGENT_PHASES`.
- Додаткові `renameSync` на подію: 5–8 на виклик, мізерно проти виклику моделі.
