# PERF-01. Час повної перевірки Factory

**Штатна команда з двома процесами.** Медіана зменшилася з 299,39 до 266,96 с (−10,8%). Усі три фінальні запуски вклалися у 300 с. До змін один із трьох виходив за межу. В усіх 12 контрольних прогонах код виходу 0 без пропусків, скасувань і TODO. Прогони виконано послідовно на одному ноутбуці. Фонове навантаження різнилося, тож увесь виграш у часі не можна приписати кешу. Його вплив виміряно окремо нижче.

**Експеримент із чотирма процесами.** Медіана зменшилася з 197,44 до 192,83 с (−2,3%). Різниця менша за розкид базових вимірів. На фінальному знімку чотири процеси швидші за два на 27,8%, проте споживають близько 1 011 МіБ замість 671 МіБ за медіаною піків RSS. Зміна паралельності потребує окремого узгодження [специфікації](../openspec/specs/kit-verifier-test-command/spec.md).

**Повнота.** Зіставлення назв і кількості повторів у кожній парі TAP-звітів підтвердило збереження всіх 1 252 сценаріїв із додаванням одного тесту ізоляції. У smoke-тестах збережено всі попередні перевірки й додано три виклики `assert`. Їхня кількість у файлі зросла з 979 до 982.

### Покриття продуктового коду

| Етап | Рядки | Гілки | Функції | Успішно | Пропущено | Час, с |
|---|---:|---:|---:|---:|---:|---:|
| До | 95,08% | 85,44% | 97,27% | 1 252 / 1 252 | 0 | 330,11 |
| Після | 95,09% | 85,44% | 97,27% | 1 253 / 1 253 | 0 | 320,28 |

Сумарне покриття не зменшилося. Окремо в `bin/hooks/store.js` покриття гілок змінилося з 86,67% до 86,60%, а в `bin/hooks/workflow/jobs.js` з 80,00% до 81,01%. У цих файлах код не змінювали. Причину коливань на рівні окремих гілок ці два прогони не встановлюють. Збір покриття додає витрати часу, тому його виміри не включено в медіани штатної команди.

### Чому ще не досягнуто 180 секунд

Медіана `smoke.test.js` у профілях скоротилася з 73,86 до 67,33 с. Водночас `factory-consumer-cli.test.js` зріс з 61,43 до 69,25 с, а `factory-live-cli.test.js` залишився близько 61 с. Обидва файли працюють з окремими проєктами та процесами CLI. Їхній код не змінювався. Прямі запуски CLI у фінальних профілях сумарно займали 309–323 с за прогін. Ці інтервали частково перекриваються.

Виміри підтверджують локальне прискорення smoke-тестів. Вони не гарантують економію 32 секунд на кожному повному запуску. Для подальшого скорочення часу варто окремо профілювати підготовку упакованого споживача й серії викликів Factory. Вибір тестів за змінами та повторне використання достовірних результатів розглядаються в PERF-02 і PERF-03.

## Умови вимірювання

16 грудня 2026 року, Ubuntu 26.04.1 LTS, x64, Intel Core i7-1355U, 12 логічних процесорів, Node 22.23.4, Git 2.53.0. Вихідна ревізія `0749ee9352e3fc8c8c315f0cf181036dc41feead`. Обидві копії в tmpfs створено з одного локального клону з однаковими встановленими залежностями. SHA-256 `package-lock.json` починається з `950b38785a74`.

Відбитки змін відносно базової ревізії для контрольних прогонів — `7a3cbaac5bcaa84f` до і `a80d02ca86c1cd83` після. Наведено перші 16 символів SHA-256 від виводу `git diff --binary HEAD` та імен і вмісту нових файлів у лексикографічному порядку з нульовим байтом після кожного імені. Для кожної серії відбиток залишався незмінним. Звіти, план та робочі записи зберігалися окремо від контрольних копій.

До базового знімка додано два скрипти профілювання та їхній тест. У контрольних прогонах профайлер вимкнено. Однакові копії діагностичних скриптів для обох серій враховують також Node з `--import` і запуск через `sh -c`. Базові контрольні запуски містили ранню версію тесту профайлера. Додаткові приклади запусків із параметрами та через оболонку перевірено окремо й включено до фінальної серії. Результати звичайної команди, діагностики й покриття розглядаються окремо.

Перед кожною спробою перевіряли завантаження, доступну пам’ять, місце на диску й відсутність іншого запущеного набору. Умови старту для цієї машини — навантаження за хвилину менше 6, від 3000 МіБ доступної пам’яті та 4 ГіБ місця у `/tmp`. Перед кожним запуском створювали новий порожній домашній каталог і каталог сесій. Зовнішній кеш компіляції Node вилучали з оточення, системний файловий кеш не очищали. Внутрішній кеш smoke-тестів у фінальній серії щоразу починався з порожнього каталогу. Мережеві проби провайдерів не потрібні.

Пробний запуск до додавання профайлера на 80 файлах із двома процесами пройшов 1 249 із 1 249 тестів за 331,35 с. Пік RSS становив 773 МіБ з кроком 250 мс. Успадковані змінні Codex було вилучено. У медіани цей запуск не входить через різні умови.

## Повторення

У кожному знімку з кореня проєкту виконати по черзі шість повних прогонів із N = 2, 4, 2, 4, 2, 4. Перевірити ресурси перед кожним. У поточній оболонці `N` задає кількість процесів. Для ізоляції використовувати підоболонку.

```bash
(
  export HOME="$(mktemp -d)"
  export CODEX_HOME="$HOME/.codex" XDG_CONFIG_HOME="$HOME/config" XDG_DATA_HOME="$HOME/data"
  mkdir -p "$CODEX_HOME/sessions"
  unset CODEX_SESSION_ID CODEX_THREAD_ID NODE_COMPILE_CACHE
  export DO_NOT_TRACK=1 OPENSPEC_TELEMETRY=0 npm_config_offline=true
  node --test --test-concurrency="$N" test/*.test.js
)
```

Час — від старту процесу Node до завершення за монотонним годинником. Для RSS з кроком 100 мс обійти дерево від PID процесу через `/proc/PID/task/PID/children`, скласти другі поля `/proc/PID/statm` для унікальних живих PID й помножити на розмір сторінки. У таблиці максимум цих сум у цілих МіБ. Спільні сторінки можуть обліковуватися кілька разів, а піки коротші за 100 мс можуть не потрапити у вибірку.

Для діагностики в такому самому середовищі виконати кожну команду окремо. Задати `OUT` як новий тимчасовий каталог поза деревом проєкту для кожної серії. Не змішувати різні ревізії або знімки в одній агрегації.

```bash
node scripts/profile-tests.js > "$OUT/1.json"
node scripts/profile-tests.js > "$OUT/2.json"
node scripts/profile-tests.js > "$OUT/3.json"
node scripts/profile-tests.js "$OUT/1.json" "$OUT/2.json" "$OUT/3.json" > "$OUT/summary.json"
node --test --experimental-test-coverage --test-coverage-include='bin/**/*.js' \
  --test-coverage-include='scripts/factory*.mjs' --test-coverage-include='scripts/cursor-spend-collect.cjs' \
  --test-concurrency=2 test/*.test.js
```

Профайлер використовує події `node:test` на Node 22.23.4. Він відокремлює тести від груп та файлів і перевіряє наявність кожного зразка. Вимірюються зовнішні виклики з тестових процесів. Внутрішні операції самого CLI не додаються повторно. Для складених команд оболонки наведено один спільний інтервал. Суми часу паралельних процесів можуть перевищити тривалість набору. Очікуваний ненульовий вихід CLI у негативному сценарії входить до статистики викликів і може супроводжуватися успішним тестом.

**Межі обліку фонових процесів.** Для асинхронного запуску профайлер вимірює час до події `close`. Якщо від’єднаний процес пережив тестовий процес, його повного інтервалу немає у звіті. Наприклад, для [фонової перевірки](../bin/hooks/workflow/worker.js) `hooks worker` зафіксовано 0, 1, 0 завершень до змін та 1, 1, 1 після. Кількість таких завершень не показує, скільки разів запускалися фонові процеси. Зміну цього лічильника не пов’язуємо з оптимізацією.

## Перевірка впливу Codex

Щоб відтворити етап ізоляції з фінальним кодом, вимкнути кеш через `NODE_DISABLE_COMPILE_CACHE=1`. Для семи сценаріїв у чистому тимчасовому середовищі задати `CODEX_THREAD_ID=perf-thread` і `CODEX_SESSION_ID=perf-session`. Порівняти порожній каталог `$CODEX_HOME/sessions` із 32 синтетичними файлами `rollout-perf-synthetic-N.jsonl`, де N від 0 до 31. Кожен містить один рядок `session_meta` для іншого проєкту та 1 024 рядки `event_msg` з полем `sample` із 952 літер a. Разом 33 492 748 байтів. Порядок запусків — порожній, наповнений, наповнений, порожній, порожній, наповнений.

```bash
node --test --test-name-pattern='^(next persist collects hook|metrics --collect backfills|persist infers model from Amp|persist Claude fixture fills|persist prefers hook product|persist without pending uses|persist resolve chains)' test/smoke.test.js
```

| Етап | Каталог | Спроби, с | Медіана, с |
|---|---|---|---:|
| До | Порожній | 3,578 · 3,468 · 3,331 | 3,468 |
| До | Наповнений | 5,288 · 5,340 · 4,933 | 5,288 |
| Лише ізоляція | Порожній | 3,914 · 3,532 · 3,644 | 3,644 |
| Лише ізоляція | Наповнений | 3,529 · 3,630 · 3,574 | 3,574 |

Усі дванадцять запусків пройшли 7 із 7 тестів. До виправлення наповнений каталог додавав 1,82 с до медіани. Після ізоляції різниця становила −0,07 с у межах розкиду. Регресійний тест `Codex isolation` спочатку зафіксував два читання зовнішнього файлу через `readFileSync` та успадковані ID. Після виправлення читань немає. Перевірка лишає доступними явно задані фікстури.

## Вибір оптимізації

У вихідному профілі один запуск мав у середньому 412 викликів `handoff` і 238 викликів `init` у різних тестових файлах. Три профілі разом витратили 8,88 с на окремі `git init` і близько 155 с на `handoff`. Тому для найдовшого файлу `smoke.test.js` перевірили повторну компіляцію тих самих модулів CLI. Усі виклики CLI, аргументи, перевірки та операції Git збережено.

На знімку з ізоляцією Codex виконали `node --test test/smoke.test.js` у порядку вимкнено, увімкнено, увімкнено, вимкнено, вимкнено, увімкнено. Для вимкнення задали `NODE_DISABLE_COMPILE_CACHE=1`. Кожен із шести запусків пройшов 189 із 189 тестів без пропусків.

| Кеш компіляції CLI | Спроби, с | Медіана, с |
|---|---|---:|
| Вимкнений | 70,012 · 65,760 · 67,817 | 67,817 |
| Увімкнений | 59,102 · 58,868 · 59,609 | 59,102 |

Зменшення медіани становить 8,715 с (12,85%). Діапазони не перетинаються. Залишено окремий тимчасовий кеш лише для дочірніх процесів цього набору. Після запуску каталог видаляється. У режимі збору покриття кеш вимкнено. Коли Node не підтримує кеш компіляції, зберігається звичайний запуск. Файли тестів не розділяли, шаблони Git не копіювали.

## Контрольні запуски

| Етап | Процеси | Спроба | Час, с | Пік RSS, МіБ | Навантаження на старті | Код | Успішно / всього | Збої / скасування / пропуски / TODO |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| До | 2 | 1 | 307,145 | 625 | 0,86 | 0 | 1252 / 1252 | 0 / 0 / 0 / 0 |
| До | 4 | 1 | 226,327 | 993 | 5,86 | 0 | 1252 / 1252 | 0 / 0 / 0 / 0 |
| До | 2 | 2 | 299,393 | 682 | 5,94 | 0 | 1252 / 1252 | 0 / 0 / 0 / 0 |
| До | 4 | 2 | 197,436 | 1062 | 5,12 | 0 | 1252 / 1252 | 0 / 0 / 0 / 0 |
| До | 2 | 3 | 270,394 | 778 | 4,67 | 0 | 1252 / 1252 | 0 / 0 / 0 / 0 |
| До | 4 | 3 | 193,449 | 988 | 3,52 | 0 | 1252 / 1252 | 0 / 0 / 0 / 0 |
| Після | 2 | 1 | 267,996 | 654 | 2,23 | 0 | 1253 / 1253 | 0 / 0 / 0 / 0 |
| Після | 4 | 1 | 188,523 | 1147 | 4,33 | 0 | 1253 / 1253 | 0 / 0 / 0 / 0 |
| Після | 2 | 2 | 266,962 | 693 | 5,09 | 0 | 1253 / 1253 | 0 / 0 / 0 / 0 |
| Після | 4 | 2 | 192,830 | 1004 | 3,38 | 0 | 1253 / 1253 | 0 / 0 / 0 / 0 |
| Після | 2 | 3 | 265,529 | 671 | 4,48 | 0 | 1253 / 1253 | 0 / 0 / 0 / 0 |
| Після | 4 | 3 | 194,415 | 1011 | 3,50 | 0 | 1253 / 1253 | 0 / 0 / 0 / 0 |

| Етап | Процеси | Медіана, с | Діапазон, с | Медіана RSS, МіБ | Діапазон RSS, МіБ |
|---|---:|---:|---|---:|---|
| До | 2 | 299,39 | 270,39–307,14 | 682 | 625–778 |
| До | 4 | 197,44 | 193,45–226,33 | 993 | 988–1062 |
| Після | 2 | 266,96 | 265,53–268,00 | 671 | 654–693 |
| Після | 4 | 192,83 | 188,52–194,41 | 1011 | 1004–1147 |

## Профіль до оптимізації

Три повні запуски з двома процесами тривали 273,7 с, 268,2 с, 272,3 с. У кожному прогоні 81 файл, 1 245 окремих тестів і 7 груп. Кожен рядок рейтингу має три спостереження. Позиції файлів відповідають виміряному знімку.

| Файл | Медіана, с |
|---|---:|
| `test/smoke.test.js` | 73,86 |
| `test/factory-consumer-cli.test.js` | 61,43 |
| `test/factory-live-cli.test.js` | 61,03 |
| `test/spec-verify-conformance-report.test.js` | 21,57 |
| `test/archive-from-terminal.test.js` | 20,30 |

### 20 найповільніших тестів

| Файл у test/ і рядок | Назва | Медіана, с |
|---|---|---:|
| `factory-consumer-cli.test.js:11` | offline packed Factory operates in a separate consumer without kit sources | 61,374 |
| `factory-workflow.test.js:274` | reserved Standard and Strict failures group by real test case, retain the first declaration and respect path boundaries | 13,723 |
| `factory-status.test.js:686` | status, watch, pause, stop and run work from the command line and always end with the line | 6,634 |
| `archive-from-terminal.test.js:277` | gate0: reused names, absent or invalid metrics.json and empty markers never refuse | 5,737 |
| `hooks-workflow-worker.test.js:199` | timeout and a held lease fail closed, and owned sync reuses the worker lease | 5,675 |
| `rule-diff.test.js:190` | record limit counts raw records: 256 at threshold, 257 over keeps the first 256 | 4,813 |
| `hooks-workflow-integration.test.js:113` | profiles isolate sessions and enforced scope allows only the bound parent progress edit | 4,728 |
| `hooks-workflow-scope.test.js:261` | enforced scope allows implementer progress and denies children, other artifacts and escapes | 4,586 |
| `spec-verify-conformance-report.test.js:666` | comment: findings tolerate non-list, non-object entries, null fields and odd severity | 4,285 |
| `archive-from-terminal.test.js:315` | if-ready: skips with exit 0 and no mutation when archive_after_merge is false, a marker is set, or the change is not ready | 3,446 |
| `spec-preflight.test.js:71` | CLI gate reports a projected MODIFIED length finding even when delta validation passes | 3,367 |
| `hooks-workflow-verification-evidence.test.js:192` | only the bound private pipe receives a proof and the verifier inherits neither marker nor pipe | 3,290 |
| `learning-cli.test.js:227` | record-correction accepts only a literal bounded observation with a real Standard or Strict workflow | 3,208 |
| `claude-spend-attribution.test.js:392` | control 7: the first archive in time owns the rows, whatever the change names | 3,140 |
| `factory-spend-attribution.test.js:272` | busy writer prevents persist and archive before writes, retry completes both | 3,004 |
| `artifact-budget.test.js:176` | artifact_budget: strict turns the findings into errors (exit 1) and leaves a change within budget alone | 2,714 |
| `smoke.test.js:3745` | parity MCP legacy Memory migrates only the exact Claude and Amp fixture | 2,616 |
| `session-checkpoint.test.js:464` | old change without a checkpoint is unaffected | 2,533 |
| `hooks-workflow-contract.test.js:433` | outcome records keep identity, drop secrets, and stay bounded | 2,505 |
| `spec-verify-conformance-report.test.js:618` | comment: skipped and inconclusive verdicts are never shown as checked | 2,416 |

### Зовнішні операції

Сума за три профілі, зокрема очікувані відмови. Медіана обчислена за окремими викликами кожної категорії.

| Категорія | Кількість | Ненульовий код або помилка | Разом, с | Медіана, мс |
|---|---:|---:|---:|---:|
| `cli:handoff` | 1236 | 33 | 154,592 | 107,8 |
| `cli:gate-check` | 276 | 129 | 122,883 | 130,4 |
| `cli:archive` | 183 | 39 | 109,162 | 517,4 |
| `cli:init` | 714 | 0 | 103,401 | 142,0 |
| `git:other` | 18303 | 498 | 81,707 | 4,3 |
| `cli:factory run` | 72 | 48 | 62,754 | 128,8 |
| `cli:factory verify` | 39 | 30 | 58,733 | 1966,5 |
| `cli:factory prompt` | 105 | 12 | 53,819 | 119,6 |
| `cli:factory start` | 27 | 15 | 27,041 | 1508,6 |
| `cli:metrics` | 237 | 6 | 26,933 | 110,5 |
| `cli:checkpoint` | 174 | 30 | 20,768 | 115,2 |
| `cli:factory status` | 147 | 6 | 14,393 | 94,7 |
| `cli:factory watch` | 21 | 9 | 13,889 | 109,5 |
| `cli:sync` | 105 | 3 | 13,522 | 121,1 |
| `cli:hooks verify` | 45 | 3 | 13,464 | 293,4 |
| `cli:mcp-setup` | 120 | 0 | 11,776 | 95,2 |
| `cli:factory intake` | 90 | 9 | 10,583 | 115,6 |
| `cli:update` | 72 | 0 | 10,351 | 130,0 |
| `cli:hooks report` | 69 | 18 | 9,838 | 148,0 |
| `cli:learning record-correction` | 90 | 75 | 9,711 | 101,2 |
| `git:init` | 1263 | 0 | 8,877 | 6,9 |
| `cli:factory resume` | 66 | 21 | 8,705 | 119,9 |
| `cli:rules check` | 57 | 33 | 6,658 | 111,1 |
| `cli:status` | 63 | 0 | 6,533 | 97,0 |
| `git:add` | 777 | 0 | 6,319 | 6,2 |
| `compound:git:add+git:first-commit` | 96 | 0 | 6,003 | 62,4 |
| `git:first-commit` | 516 | 0 | 5,874 | 10,9 |
| `cli:hooks bind` | 36 | 0 | 5,826 | 157,1 |
| `cli:learning scan` | 54 | 39 | 5,679 | 101,8 |
| `cli:factory report` | 39 | 9 | 5,670 | 154,9 |
| `cli:knowledge` | 54 | 27 | 5,411 | 94,9 |
| `cli:hooks status` | 12 | 0 | 4,330 | 347,9 |
| `cli:factory budget-check` | 36 | 15 | 3,659 | 91,8 |
| `cli:factory pause` | 33 | 21 | 3,496 | 106,9 |
| `git:commit` | 246 | 0 | 2,543 | 10,3 |
| `cli:hooks snapshot` | 18 | 3 | 2,458 | 131,1 |
| `cli:factory ceiling` | 24 | 15 | 1,981 | 81,2 |
| `cli:memory-setup` | 21 | 0 | 1,805 | 83,6 |
| `cli:hooks-setup` | 15 | 3 | 1,753 | 114,0 |
| `cli:hooks enable` | 12 | 0 | 1,596 | 133,2 |
| `cli:learning list` | 15 | 15 | 1,452 | 96,7 |
| `cli:hooks disable` | 12 | 0 | 1,358 | 111,4 |
| `cli:hooks complete` | 9 | 6 | 1,315 | 125,3 |
| `cli:figma-setup` | 12 | 0 | 1,200 | 98,0 |
| `compound:git:add+git:commit` | 45 | 0 | 1,172 | 26,7 |
| `cli:learning export` | 9 | 0 | 0,988 | 101,7 |
| `cli:factory stop` | 9 | 3 | 0,937 | 108,1 |
| `cli:figma-status` | 6 | 3 | 0,673 | 113,2 |
| `cli:learning decide` | 6 | 6 | 0,544 | 90,6 |
| `cli:factory` | 3 | 0 | 0,450 | 152,2 |
| `cli:rules observe` | 3 | 3 | 0,333 | 117,5 |
| `cli:other` | 3 | 0 | 0,311 | 100,3 |
| `cli:factory triage` | 3 | 0 | 0,268 | 89,5 |
| `cli:hooks worker` | 1 | 0 | 0,199 | 199,2 |
| `compound:git:init+git:add+git:first-commit` | 3 | 0 | 0,191 | 63,6 |
| `compound:git:other+other` | 6 | 0 | 0,032 | 5,3 |

## Профіль після оптимізації

Три повні запуски з двома процесами тривали 279,8 с, 279,1 с, 268,1 с. У кожному прогоні 81 файл, 1 246 окремих тестів і 7 груп. Кожен рядок рейтингу має три спостереження. Позиції файлів відповідають виміряному знімку.

| Файл | Медіана, с |
|---|---:|
| `test/factory-consumer-cli.test.js` | 69,25 |
| `test/smoke.test.js` | 67,33 |
| `test/factory-live-cli.test.js` | 61,14 |
| `test/spec-verify-conformance-report.test.js` | 21,27 |
| `test/archive-from-terminal.test.js` | 20,63 |

### 20 найповільніших тестів

| Файл у test/ і рядок | Назва | Медіана, с |
|---|---|---:|
| `factory-consumer-cli.test.js:11` | offline packed Factory operates in a separate consumer without kit sources | 69,163 |
| `factory-workflow.test.js:274` | reserved Standard and Strict failures group by real test case, retain the first declaration and respect path boundaries | 14,244 |
| `factory-status.test.js:686` | status, watch, pause, stop and run work from the command line and always end with the line | 6,791 |
| `archive-from-terminal.test.js:277` | gate0: reused names, absent or invalid metrics.json and empty markers never refuse | 5,828 |
| `hooks-workflow-worker.test.js:199` | timeout and a held lease fail closed, and owned sync reuses the worker lease | 5,662 |
| `hooks-workflow-integration.test.js:113` | profiles isolate sessions and enforced scope allows only the bound parent progress edit | 4,869 |
| `rule-diff.test.js:190` | record limit counts raw records: 256 at threshold, 257 over keeps the first 256 | 4,811 |
| `hooks-workflow-scope.test.js:261` | enforced scope allows implementer progress and denies children, other artifacts and escapes | 4,787 |
| `spec-verify-conformance-report.test.js:666` | comment: findings tolerate non-list, non-object entries, null fields and odd severity | 4,170 |
| `archive-from-terminal.test.js:315` | if-ready: skips with exit 0 and no mutation when archive_after_merge is false, a marker is set, or the change is not ready | 3,499 |
| `spec-preflight.test.js:71` | CLI gate reports a projected MODIFIED length finding even when delta validation passes | 3,326 |
| `hooks-workflow-verification-evidence.test.js:192` | only the bound private pipe receives a proof and the verifier inherits neither marker nor pipe | 3,306 |
| `claude-spend-attribution.test.js:392` | control 7: the first archive in time owns the rows, whatever the change names | 3,292 |
| `factory-spend-attribution.test.js:272` | busy writer prevents persist and archive before writes, retry completes both | 2,956 |
| `learning-cli.test.js:227` | record-correction accepts only a literal bounded observation with a real Standard or Strict workflow | 2,868 |
| `artifact-budget.test.js:176` | artifact_budget: strict turns the findings into errors (exit 1) and leaves a change within budget alone | 2,772 |
| `factory-agents.test.js:636` | real offline Tier 1 returns both missing headings and checks the corrected plan | 2,608 |
| `hooks-workflow-contract.test.js:433` | outcome records keep identity, drop secrets, and stay bounded | 2,477 |
| `smoke.test.js:3721` | parity MCP legacy Memory migrates only the exact Claude and Amp fixture | 2,412 |
| `spec-verify-conformance-report.test.js:618` | comment: skipped and inconclusive verdicts are never shown as checked | 2,394 |

### Зовнішні операції

Сума за три профілі, зокрема очікувані відмови. Медіана обчислена за окремими викликами кожної категорії.

| Категорія | Кількість | Ненульовий код або помилка | Разом, с | Медіана, мс |
|---|---:|---:|---:|---:|
| `cli:handoff` | 1239 | 33 | 157,752 | 110,7 |
| `cli:gate-check` | 276 | 129 | 127,033 | 138,9 |
| `cli:archive` | 183 | 39 | 108,937 | 526,7 |
| `cli:init` | 717 | 0 | 97,808 | 130,9 |
| `git:other` | 18303 | 498 | 82,340 | 4,4 |
| `cli:factory run` | 72 | 48 | 70,746 | 146,1 |
| `cli:factory verify` | 39 | 30 | 62,968 | 2074,5 |
| `cli:factory prompt` | 105 | 12 | 62,226 | 137,5 |
| `cli:factory start` | 27 | 15 | 30,540 | 1630,5 |
| `cli:metrics` | 246 | 6 | 27,270 | 106,8 |
| `cli:checkpoint` | 174 | 30 | 21,554 | 119,6 |
| `cli:factory status` | 147 | 6 | 16,239 | 103,7 |
| `cli:factory watch` | 21 | 9 | 14,136 | 121,0 |
| `cli:hooks verify` | 45 | 3 | 13,673 | 292,8 |
| `cli:sync` | 105 | 3 | 12,522 | 106,1 |
| `cli:factory intake` | 90 | 9 | 12,413 | 133,2 |
| `cli:mcp-setup` | 120 | 0 | 11,052 | 89,1 |
| `cli:hooks report` | 69 | 18 | 10,093 | 146,7 |
| `cli:factory resume` | 66 | 21 | 9,913 | 127,6 |
| `cli:update` | 72 | 0 | 9,746 | 121,2 |
| `cli:learning record-correction` | 90 | 75 | 9,009 | 92,4 |
| `git:init` | 1263 | 0 | 8,880 | 7,0 |
| `cli:hooks bind` | 36 | 0 | 6,376 | 162,1 |
| `git:add` | 777 | 0 | 6,277 | 6,1 |
| `cli:rules check` | 57 | 33 | 6,269 | 103,1 |
| `compound:git:add+git:first-commit` | 96 | 0 | 6,237 | 65,1 |
| `cli:status` | 63 | 0 | 6,220 | 90,3 |
| `cli:factory report` | 39 | 9 | 6,029 | 152,6 |
| `git:first-commit` | 516 | 0 | 5,935 | 10,9 |
| `cli:learning scan` | 54 | 39 | 5,825 | 103,6 |
| `cli:knowledge` | 54 | 27 | 5,561 | 98,5 |
| `cli:hooks status` | 12 | 0 | 4,317 | 359,4 |
| `cli:factory budget-check` | 36 | 15 | 4,030 | 108,7 |
| `cli:factory pause` | 33 | 21 | 3,816 | 114,2 |
| `cli:hooks snapshot` | 18 | 3 | 2,625 | 143,9 |
| `git:commit` | 246 | 0 | 2,527 | 10,1 |
| `cli:factory ceiling` | 24 | 15 | 2,237 | 84,7 |
| `cli:memory-setup` | 21 | 0 | 1,749 | 79,2 |
| `cli:learning list` | 15 | 15 | 1,580 | 97,2 |
| `cli:hooks enable` | 12 | 0 | 1,575 | 130,2 |
| `cli:hooks-setup` | 15 | 3 | 1,493 | 98,1 |
| `cli:hooks disable` | 12 | 0 | 1,470 | 116,7 |
| `cli:hooks complete` | 9 | 6 | 1,341 | 145,2 |
| `compound:git:add+git:commit` | 45 | 0 | 1,183 | 26,6 |
| `cli:figma-setup` | 12 | 0 | 1,096 | 85,7 |
| `cli:factory stop` | 9 | 3 | 1,029 | 109,9 |
| `cli:learning export` | 9 | 0 | 0,922 | 96,5 |
| `cli:learning decide` | 6 | 6 | 0,645 | 105,0 |
| `cli:hooks worker` | 3 | 0 | 0,641 | 211,5 |
| `cli:figma-status` | 6 | 3 | 0,479 | 79,6 |
| `cli:factory` | 3 | 0 | 0,377 | 121,3 |
| `cli:other` | 3 | 0 | 0,341 | 100,7 |
| `cli:rules observe` | 3 | 3 | 0,321 | 104,1 |
| `cli:factory triage` | 3 | 0 | 0,306 | 93,9 |
| `compound:git:init+git:add+git:first-commit` | 3 | 0 | 0,213 | 73,1 |
| `compound:git:other+other` | 6 | 0 | 0,035 | 5,9 |

## Додаток від 18 грудня 2026: очікування під час розробки Factory

Окрема спроба скоротити очікування. Це поодинокі прогони однієї машини без трьох повторів, тому цифри показують порядок величини, а не медіану.

| Команда | До, с | Після, с |
|---|---:|---:|
| `npm test` (Node запускає 11 процесів) | 396 (1 430 тестів) | 228 (1 428 тестів) |
| `node --test test/factory-*.test.js` | 319 (445 тестів) | 96 (443 тести) |

Профіль із двома процесами показав, що `factory-cycle.test.js` один займав 318 с із 1 023 с сумарного часу файлів. Файл виконується в одному процесі, тож паралельність його не скорочувала. Одинадцять процесів на цій машині дають лише близько чотирикратного прискорення, тому визначає сумарний обсяг роботи, а не кількість процесів. Один наскрізний сценарій циклу запускає близько 114 процесів Node, серед них десять `npm exec` через `npx openspec`, кожен приблизно 0,4 с.

Що змінено:

- `factory-cycle.test.js` розділено на п'ять тематичних файлів зі спільною фікстурою `test/fixtures/factory-cycle-project.js`, щоб раннер виконував їх паралельно. Два сценарії об'єднано з сусідніми без втрати перевірок: заборонене читання файлу тепер входить у перший сценарій, а відмова після зміни прив'язаного файлу продовжує сценарій двох непридатних відповідей спец-рецензента. Нові файли внесено в карту `bin/affected-tests.js` через список `cycleTests`.
- Фікстури, що вже підключають локальний `openspec`, ставлять `test/fixtures/fast-npx.js` замість справжнього `npx`. Один сценарій скоротився з 17,4 до 12,4 с. Фікстури, де перевіряють саме розв'язання `npx`, залишилися зі справжнім.
- `factory-consumer-cli.test.js` лишив те, що може зламати лише упакований tarball: встановлення, довідку, посилання README, звіти, повний цикл і незмінність встановлених файлів. Strict-аналіз, Figma, фази Codex і два цикли навчання, які перевіряють профільні набори (`factory-prompt`, `factory-agents`, `factory-design`, `factory-live-cli`, `factory-learning`), прибрано. Натомість кожен відносний імпорт кожного модуля пакета перевіряється на наявність у tarball. Час файлу за профілем із двома процесами впав зі 104,7 до 45,5 с.
- `factory-live-cli.test.js` тримав процес ще близько 40 с після останнього тесту через два невідмінені таймери `sleep` у `Promise.race`. Тепер таймери не утримують процес, файл виконується за 21 с замість 61 с.

## Додаток від 18 грудня 2026: публікація в npm

`npm publish` запускав `prepublishOnly`, тобто весь `npm test` (від 4 до 9 хвилин). Так само вчинявали `npm publish --dry-run` і `npm run release:check`. Після тестів `npm publish` зупиняється на одноразовому паролі, і кожна повторна спроба знову запускала увесь набір на тих самих файлах. Один випуск проганяв набір три-чотири рази.

Тепер `prepublishOnly` і `release:check` викликають `scripts/release-gate.mjs` (напряму: `npm run release:gate`). Зелений повний прогін залишає доказ у `.git/agent-orchestrator-kit-suite-proof.json`: SHA-256 від кожного файлу, який Git не ігнорує (вміст, біт виконання, ціль символьного посилання), від `node_modules/.package-lock.json`, а також версія Node, платформа й архітектура. Якщо хеш збігається, набір не запускається вдруге. Будь-яка правка, новий чи видалений файл, підняття версії, перевстановлення залежностей або інша версія Node змінюють хеш, і набір виконується знову. Невдалий прогін, перерваний прогін і прогін, під час якого змінилися файли, доказу не залишають. `npm test` не змінився (його викликає і CI), а `npm run release:gate -- --force` примушує запустити набір попри доказ. Поза репозиторієм Git доказ не зберігається, тож набір виконується щоразу. Точка входу порівнює реальні шляхи файлів, бо воріта, які пропустили себе через символьне посилання на каталог, завершилися б кодом 0 і виглядали б як успіх. Поведінку закріплює `test/release-gate.test.js` (9 тестів, зокрема запуск командного рядка через символьне посилання з підставленим `npm`).

| Виклик | Час, с |
|---|---:|
| Перший `npm run release:gate` після зміни файлів (повний набір з 1 436 тестів, два прогони) | 235,7 і 239,7 |
| Повторний `npm run release:gate` | 0,2 |
| `npm run release:check` (воріта і `npm pack --dry-run`) | 0,8 |
| `npm publish --dry-run` | 1,3 |

Це поодинокі прогони однієї машини. Хеш 1 310 файлів рахується близько 60 мс. Воріта не зменшують кількість тестів, а прибирають повтори: перший прогін після будь-якої правки, зокрема після підняття версії, триває весь набір.

Звичайний порядок випуску: піднятий номер версії, `npm run release:check` (набір виконується один раз), коміт і тег (вони не змінюють файлів), `npm publish` (набір пропущено), далі одноразовий пароль і всі повторні спроби теж без набору.
