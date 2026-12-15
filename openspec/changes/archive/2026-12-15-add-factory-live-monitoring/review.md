# Tier 2 review

Verdict: APPROVE

Третій цикл. Tier 1 пройдено: `npx openspec validate add-factory-live-monitoring --strict --type change` і `npx agent-orchestrator-kit gate-check --review add-factory-live-monitoring` («Tier 1 review passed», код 0). Повний `npm test` не запускався. Усі 3 Major циклу 2 закрито; нових Blocker/Major немає, лише Minor-рекомендації. Крім цього файла і `apply-notes.md`, репозиторій не змінювано.

## Checklist

- ✓ Порядок і досяжність Done-when. 1.1 → 2.1 (тести `1.1(1)`, `1.1(2)`) → 2.2 (`1.1(1..3)`) → 2.3 (усі сім) → 3.1 → 3.2 (`1.2(1|5|7a|8|10)`) → 4.1 (усі `1.2`) → 5.1 → 6.1. Кожен тест у точці своєї задачі викликає лише вже наявні експорти (`import * as live`: відсутній експорт валить лише свій тест). `1.2(2)`, `(3)` без `--live`, `(4)`, `(6)`, `(7b)`, `(9)` потребують CLI і віднесені до 4.1; `(7a)` перевіряє файл без CLI.
- ✓ `--test-name-pattern`: на Node v24.24.0 перевірено `^1\.1\((1|2)\)` — запускає `1.1(1)` і `1.1(2)`, не чіпає `1.1(10)`; `7a` у `1.2(7a)` теж коректне.
- ✓ Імпорти без циклів: `factory-live.mjs` без залежностей; `allowance` не експортується й не імпортується, `budgetView` перевіряється літералами; `liveView` отримує `call` параметром, тож не імпортує `factory-status.mjs`; `AGENT_PHASES` (`scripts/factory-status.mjs:58`) експортується; `callInfo` (`:256`), `statusReport`, `operatorFor` експортуються для 4.1.
- ✓ Узгодженість з кодом: `markRunning` має `mark.id` (`factory-status.mjs:311-335`); `dispatch` повертає відповідь без вирізання `inputTokens`/`outputTokens` (`factory-agents.mjs:117-129`); `held` повертається всередині `conduct` після `limitsFrom`, тож `start` відбувається до нього, а `finish(output.phase)` у `runAgents` покриває всі `return` (`:231-350`); `catch` адаптера з прапором `recorded` зберігає `reported`; `planningFeedback` після `callClosed`.
- ✓ Тест `test/factory-status.test.js:938-940`: єдина правка — елемент у списку копійованих модулів; `factory-live.mjs` без залежностей працює в тимчасовій теці; `package.json` `files` у 3.1 до першого імпорту, `npm pack --dry-run` у Done-when 3.1 достяжний після 2.1.
- ✓ Приватність: писар без текстових параметрів, закриті переліки в читачі, `executor` з таблиці; `PRIVATE` і `sk-abc123-adapter.mjs` перевіряються в 1.1(6) і 1.2(2).
- ✓ Чесність `unknown`/`awaiting data`: таблиця D6 (запис від `verify`, мертвий pid, чужий `runId`, відсутність `/proc`) відображена у специфікації, 1.1(5), 1.2(6); жорсткої межі витрат не обіцяно (Non-goals, D5, D9, 5.1).
- ✓ Покриття вимог: усі 8 вимог і сценарії мають задачу й тест; proposal ↔ design ↔ tasks без дрейфу (Закрита схема — події `calls[]` і верхні поля, виправлено); Non-goals не порушено (Codex і `docs/agent-factory-plan.md` не чіпаються); конфліктів з `factory-operator-control` немає (`--live` лише за опцією).
- ✓ Обсяг: 2 нові тести, 1 новий модуль, точкові правки `factory-agents.mjs`, `bin/agent-orchestrator.js`, `factory-status.mjs` (властивість `id`), `package.json`, README; без залежностей і мережі.

## Findings

### Blocker

none

### Major

none

### Minor (рекомендації, не блокують)

1. Done-when 1.1 каже «кожен з тестів падає (файл завантажується)», але до 2.1 модуля `factory-live.mjs` немає, тож статичний `import * as live` дає `ERR_MODULE_NOT_FOUND` на весь файл (так і пише proposal Acceptance). Спостережний критерій — ненульовий код `node --test test/factory-live.test.js`; дужку «(файл завантажується)» ігнорувати або замінити на `ERR_MODULE_NOT_FOUND`.
2. `liveView({ live, run, call, now })`: форма `call` (рядок стану `alive|gone|unproven` чи об'єкт `callInfo`) не зафіксована в 2.3. Зафіксувати в тесті 1.1(5) (першому) і триматись її в 2.3/4.1; `D8` описує лише вихід.
3. 2.1: Done-when `grep -c "writeFileSync(" … = 1` припускає запис тимчасового файла саме через `writeFileSync` з `flag: 'wx'`; якщо реалізатор використає `openSync`/`writeSync`, лічильник дасть 0. Писати через `writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })`.
4. 1.2(2), (4), (9): CLI `factory run` перевіряє `git check-ignore .agents/factory/` (`prepareFactoryStore`), а фікстура `test/factory-agents.test.js` викликає `runAgents` напряму без git. Для CLI-тестів потрібні `git init` і `.gitignore` з `.agents/factory/` (зразок — `project()` у `test/factory-status.test.js`, лише читати). Адаптер, що чекає файл-сигнал у `spawn`-дочірньому `run`, мусить чекати синхронно (опитування файла в циклі зі сном).
5. 1.2(5) (символічне посилання на `events`) проходить тривіально й до 3.2 (журналу ще немає), тож не є «червоним» контролем; це прийнятно, але як регрес-захист доречно додати перевірку, що цільовий каталог лишився порожнім і після 3.2.
6. 3.1 Done-when: «одна змінена чи додана лінія» — додавання елемента в наявний рядок масиву дає один видалений і один доданий рядок у `git diff --stat`; рахувати як одну правку списку.
7. Ренейм `planningFeedback` на ході `planning` (відновлення `run` з `phase: 'planning'`, `factory-agents.mjs:272-274`) не огортається `checkOpen/checkClosed` у 3.2 (лише після виклику Architect). Це узгоджено з D4.5, але `plan-check running` у такому запуску не показуватиметься; можна додати речення в README 5.1.
8. Дублікати з циклу 2, що лишаються рекомендаціями: `last event` дорівнює тривалості під час виклику і TOCTOU між `readLive` і `callInfo` вже описані в D9/5.1; `final.phase` перевіряється окремим переліком (1.1(1)); одним об'єктом `journal` володіє `runAgents` (3.2) — враховано.

## Required Before Apply

none

## Previous findings

Cycle 1: REQUEST CHANGES, 3 Blocker і 6 Major — усі закриті в циклі 2:
- Blocker 1 (тест копіює фіксований список модулів) — resolved; Blocker 2 (чужий `runId` вимикав журнал після краху) — resolved; Blocker 3 (незакритий виклик міг показатись `running` через запис `verify`) — resolved.
- Major 1 (`catch` затирав збережений результат), Major 2 (закриття виклику і `plan-check`), Major 3 (`files` після імпорту), Major 4 (`grep -c`), Major 5 (форма `live`), Major 6 (еталон 1.2(3)) — resolved.

Cycle 2: REQUEST CHANGES, 3 Major і 7 Minor:
- Major 1 (тест не може імпортувати `allowance`) — resolved: 1.1(4) і D5 порівнюють `budgetView` з літералами, `allowance` не експортується (3.2, proposal Acceptance).
- Major 2 (тест-файл не завантажується до 2.3, немає імен тестів) — resolved: `import * as live`, префікси `1.1(n)`/`1.2(n)`, Done-when 2.1/2.2/3.2 через `--test-name-pattern` (перевірено на Node 24).
- Major 3 (Done-when 3.2 вимагав `--live`) — resolved: (7) розділено на `1.2(7a)` (файл, у 3.2) і `1.2(7b)` (CLI, у 4.1); `1.2(9)` віднесено до 4.1.
- Minor 1 (`spawnSync` блокує `status` у тому ж процесі) — resolved: `1.2(2)` запускає `run` через асинхронний `spawn`; Minor 2 (токени `pending` без доказу) — resolved: D6 дає `unknown (no live proof)`; Minor 3 (вимога «закрита схема») — resolved; Minor 4 (де створюється `journal`, «другий `save`») — resolved у 3.2/D4; Minor 5 (форма `callClosed`) — resolved: `{ total, in, out }` і тест 1.1(1); Minor 6 (`final.phase` `held`) — resolved; Minor 7 (`last event` і TOCTOU у README) — resolved у 5.1/D9.
- Повторне сканування того самого класу (LLM-only): інших задач із `Do:`, нездійсненним без design.md (2.3 посилається на D6/D8 — прийнятно, структури наведено в design і дублюються тестом 1.1(5)), поведінки design без вимоги, дрейфу proposal↔tasks чи неіснуючих шляхів/заголовків не виявлено; нових Major від виправлень циклу 2 немає.
