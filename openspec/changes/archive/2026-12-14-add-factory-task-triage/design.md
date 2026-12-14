## Context

`intake(input, prior)` у `scripts/factory-workflow.mjs` валідує запит, будує ідентичність (`ticket:` або `description:`) і обирає режим: `highRisk` → Strict; `quick && local && knownCheck && files <= 3` → Quick; інакше Standard. Якщо `prior` існує й новий режим не вищий за `prior.tier`, повертається `prior` без змін. Зростання режиму повертає `finish('proposal' | 'quick', ...)` і не переносить `run`, `reservation`, `success` (допуск скасовано), але зберігає `attempts` і `budget`. Бюджет та ідентичність змінювати не можна. Стан лежить у `.agents/factory/workflows/NAME.json` (режим 0600), записується лише через `finish()` і `save()`. Команда `factory` у `bin/agent-orchestrator.js` викликає `workflow(args, {...})` і друкує JSON.

Що відомо про вхід: оператор дає лише п'ять прапорців, `files` та опис або `ticket`. Шляхів, ризиків і залежностей запит не має. Немає й місця, де видно рекомендацію до запуску: `intake` одразу створює стан.

## Goals / Non-Goals

Goals: рекомендація Quick, Standard або Strict з упорядкованими причинами та переліком використаних сигналів; невідомі дані позначено, а не вгадано; запис у стан без поломки старих файлів; перегляд до запуску без запису; повторна оцінка при зростанні обсягу; жодних моделей, мережі, дочірніх процесів.

Non-Goals: бюджет (`add-factory-task-budget`), єдиний CLI (`add-factory-cli`), моніторинг, маршрутизація виконавців, оцінка за історією, автоматичне виведення сигналів із диска чи Git.

## Decisions

**1. Окремий чистий модуль `scripts/factory-triage.mjs`.** `triage(request)` не читає файлів і не пише. Гірший випадок: логіка оцінки у `factory-workflow.mjs` змішується зі станом, і тест рекомендації вимагає фікстури стану. Окремий модуль тестується таблицею входів і виходів. Експорти: `triage`, `tiers`, константи порогів. Єдиний імпорт у модулі: жодного (лише чисті вирази), тож статична перевірка «лише `node:`» тривіальна.

**2. Сигнали й правила (єдине джерело, порядок фіксований).** Причина — `{ tier, code, detail }`; `tier` означає мінімальний режим, який ця причина вимагає. Причини генеруються в порядку Strict, Standard, Quick, тож додаткового сортування немає. `recommended = reasons[0].tier`.

| Режим | `code` | Умова |
|---|---|---|
| Strict | `high-risk-flag` | `highRisk === true` |
| Strict | `risk-declared:<term>` | запис `risks` (trim, нижній регістр) входить до `STRICT_RISKS` |
| Strict | `wide-sensitive-scope` | `files >= WIDE_FILES` і є хоча б один чутливий шлях |
| Standard | `files-over-quick-limit` | `files > QUICK_MAX_FILES` |
| Standard | `quick-not-requested` | `quick === false` |
| Standard | `not-local` | `local === false` |
| Standard | `no-known-check` | `knownCheck === false` |
| Standard | `sensitive-path:<prefix>` | один запис на кожен збіглий префікс із `SENSITIVE_PREFIXES` |
| Standard | `risk-other:<term>` | запис `risks`, якого немає в `STRICT_RISKS` |
| Standard | `risk-keyword:<k>` | `description` (нижній регістр) містить `k` з `DESCRIPTION_KEYWORDS` |
| Standard | `dependencies-declared` | `dependencies` непорожній |
| Quick | `quick-eligible` | жодної причини вище |

Константи: `QUICK_MAX_FILES = 3` (як зараз), `WIDE_FILES = 6` (план рекомендував Strict для п'яти файлів за двох вимог; шість відповідає запиту цієї зміни), `SENSITIVE_PREFIXES = ['bin/', 'scripts/', 'templates/', 'profiles/', 'openspec/specs/', '.github/', 'package.json']` (префікс із `/` збігається за `startsWith`, `package.json` лише за рівністю), `STRICT_RISKS = ['security', 'secrets', 'credentials', 'migration', 'data-loss', 'release', 'publish', 'breaking-change']`, `DESCRIPTION_KEYWORDS = ['security', 'secret', 'credential', 'migration', 'delete', 'breaking', 'release', 'publish', 'безпек', 'секрет', 'міграці', 'видален', 'публікац', 'реліз']`. Збіг ключового слова в описі є підказкою, а не вироком: він піднімає лише до Standard, бо підрядок дає хибні спрацювання. Гірший випадок для Strict з опису: будь-яке слово «release» у тексті зробило б Strict. Тому Strict дають лише явні поля.

**3. Сумісність зі старими запитами.** Для запиту лише зі старими полями й описом без ключових слів: `highRisk` → Strict, умови Quick виконано → Quick, інакше Standard. Це та сама функція, що й зараз, тож жоден наявний тест не змінює очікувань. Єдина поведінкова різниця: опис із ключовим словом із `DESCRIPTION_KEYWORDS` тепер не дає Quick, і це та рекомендація, заради якої зміна існує.

**4. Невідоме не вгадується.** Якщо `paths`, `risks` або `dependencies` відсутні, у `signals` стоїть рядок `"unknown"`, ім'я потрапляє в `unknown`, причин із цих сигналів немає. Якщо `description` відсутній (лише `ticket`), `signals.keywords = "unknown"` і `unknown` містить `description`. Порожній масив `[]` означає «оператор заявив, що їх немає» і відрізняється від відсутності. Гірший випадок: тихо вважати відсутні шляхи порожніми і рекомендувати Quick там, де чутливі шляхи просто не вказано. Quick зі старими полями лишається для сумісності, але `unknown` перелічує прогалини у виводі.

**5. Вибір оператора може лише підвищувати.** Необов'язкове поле `tier`: якщо воно нижче за `recommended`, `intake` кидає `Operator tier is below the triage recommendation`. Оператор уточнює оцінку двома способами: виправляє факти (кількість файлів, шляхи, ризики) і запускає intake знову, або піднімає режим. Гірший випадок: дозволити знизити режим, і `highRisk` перестане мати пріоритет. Ця заборона переносить на `tier` правило «режим не знижується». Невідоме значення `tier` дає `Invalid tier`.

**6. Запис у стан.** Новий необов'язковий ключ `triage` у стані: `{ recommended, effective, source, reasons, signals, unknown, revision }`, де `source` = `operator`, якщо `tier` задано, інакше `recommended`, а `revision` збільшується на 1 при кожному записі нової оцінки (перший запис дає 1; для старого стану без `triage` перший запис дає 1). Об'єкт `triage` не містить опису: у `signals` лише знайдені ключові слова. Опис без `ticket` вже лежить у наявному незмінному полі `identity` (`description:<текст>`), цю поведінку не чіпаємо. Стан без `triage` читається як раніше й не мігрується: коли режим не зростає, `intake` не додає йому ключ `triage` і не змінює `tier`, `budget`, `identity`, `attempts`. Файл усе одно перезаписується через `finish()`/`save()` у канонічному вигляді (`JSON.stringify(state, null, 2) + '\n'`), тому гарантія стосується вмісту полів, а не байтів. `reason` для сумісності лишається полем стану: `high-risk` для `highRisk`, `operator-tier`, коли вибір оператора вищий за рекомендацію, `triage-strict` для інших причин Strict, `small-local-known-check` для Quick, `standard-scope` для Standard. `finish()` додає `triage` до виводу лише коли ключ є в стані.

**7. Перегляд до запуску без запису.** Дія `triage NAME FILE.json` викликає ту саму валідацію та оцінку, що й `intake` (спільна функція `assess(input, prior)`), але не викликає `prepareStore`, `save`, `mkdirSync`. Вивід: `{ recommended, reasons, signals, unknown, effective, current, wouldRaise, saved: false }`, де `current` — `prior.tier` або `null`, `wouldRaise` істинне, коли `prior` існує й `effective` вищий за `prior.tier`. Підкоманда `factory triage <name> <file>` у `bin/` лише передає аргументи в `runWorkflow('triage', ...)`.

**8. Повторна оцінка при зростанні обсягу.** Тригер двоскладовий. (а) Явний: кожен повторний `intake` перераховує оцінку. Зростання режиму йде наявним шляхом (скасування допуску, фаза `proposal`, збереження `attempts` і `budget`). Якщо режим не зростає, а в стані вже є `triage`, `intake` змінює на місці лише цей блок і повертає той самий об'єкт `prior`: `recommended`, `signals`, `reasons`, `unknown`, `source` оновлюються, `effective` дорівнює `tier` стану, `revision` збільшується лише коли блок без `revision` відрізняється від попереднього (`JSON.stringify`). Ідентичні факти не міняють нічого, тож наявний тест `assert.deepEqual(intake(), first)` лишається істинним. Менші факти не знижують `tier`, але блок показує нову рекомендацію. Стан без `triage` лишається без нього. Так повторний intake гасить `retriage`: `signals.files` оновлюється навіть без зростання режиму. (б) Пасивний сигнал: `finish()` порівнює кількість різних шляхів у рядках `Files:` файла `openspec/changes/NAME/tasks.md` із `state.triage.signals.files`. Рядок `Files:` ділиться за комою, кожен запис обрізається, префікс `new file:` (без урахування регістру) і зворотні лапки прибираються. Шляхи під `openspec/changes/` (власні артефакти зміни) не враховуються. Якщо різних шляхів більше за заявлені `files`, вивід містить `retriage: "Task files exceed declared scope; repeat intake with updated facts"`. Це лише попередження: воно не змінює стан, `phase`, `next` і `failed`. Стан без `triage` або відсутній `tasks.md` не дають попередження. Гірший випадок: автоматично підвищувати режим з розбору `tasks.md`: це читання довільного тексту, яке мовчки скасувало б допуск. Рішення про підвищення лишається в оператора.

**9. Локальність.** Модуль не імпортує нічого, не викликає `fetch`, `spawn`, `exec`, не читає файлів. Тест читає текст модуля й перевіряє відсутність цих слів та імпортів, окрім `node:`.

**10. Валідація нових полів.** `paths`, `risks`, `dependencies`: масив до 50 непорожніх рядків довжиною до 200, інакше `Invalid triage field <name>`. Шлях нормалізується: обрізати, прибрати початкове `./`; абсолютний шлях, сегмент `..` і зворотна коса риска дають `Invalid triage field paths`; дублікати прибираються. Кількість унікальних шляхів не може перевищувати `files`, інакше `Invalid triage field paths`. Наявна валідація у `intake` виконується першою й не змінюється.

## Risks / Trade-offs

- Оцінка залежить від того, що оператор вказав. Без `paths` і `risks` Quick лишається можливим. Прогалини видно в `unknown`, а не приховано.
- Підрядкові ключові слова дають хибні спрацювання, наприклад «release notes». Наслідок лише Standard, оператор виправляє, прибравши слово з опису або ж лишивши Standard.
- Дві нові причини Strict (`risk-declared`, `wide-sensitive-scope`) і вибір оператора виходять за буквальне «declared high risk» у `Ticket routing`, тому ця зміна містить MODIFIED-дельту цієї вимоги з повним старим текстом і старим сценарієм `Quick escalation` (він лишається істинним).
- Попередження `retriage` залежить від формату `Files:` у `tasks.md`. Інший формат дасть менше шляхів і не спрацює, це безпечний бік. Хибні спрацювання можливі (пояснення в дужках після шляху рахується частиною запису); тому це лише підказка, яку README описує як таку. Власні артефакти під `openspec/changes/` виключено, щоб `tasks.md`, який згадує сам себе, не попереджав завжди.

## Migration

Файлів стану не мігруємо. Запити без нових полів працюють як раніше. Відкат: прибрати виклик `triage` з `intake` і модуль; ключ `triage` у вже записаних станах ігнорується старим кодом, бо він читає лише відомі поля.
