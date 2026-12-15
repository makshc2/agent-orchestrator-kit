## 1. Збір і перегляд

- [x] 1.1 Відтворити відмову в переліку реєстрів офлайн до виправлення
  Files: new file: test/ledger-directory-access.test.js
  Do: У дочірньому CLI з тимчасовими HOME і cwd без провайдерів через `--import` та `syncBuiltinESMExports` підмінити лише `readdirSync` з `withFileTypes: true` за точним шляхом `openspec/changes` або `openspec/changes/archive`. Для доступної цілі з EACCES на кожному каталозі та без відмови окремо перевірити код 0 і розбір усього stdout `metrics demo --collect --json` та `metrics demo --collect --summary-json`, чинні схеми й підтвердження лише в текстовому режимі. За відмови перевірити безпечний stderr з кодом, каталогом, порадою й окремою приміткою про неповну історію.
  У змішаній сесії перевірити внески Cursor й локального Amp, пропуск Claude й незмінність записів Codex у `sourceIds`, `sourceTotals`, `sourceSessions`, `byModel`, `codexProgress`, `codexOverlaps`. Перевірити окремий збір Codex, відмову лише Claude і лише Codex, два повтори після відновлення зі спільним і новим id Claude та лічильником 140 за архівної бази 100 й меншої локальної.
  За відмови лише в `warnAttribution` на корені перевірити перегляд без запису, по одній примітці цілі про розбіжність сум, перетин і старе джерело Codex у compact v2, відсутність останньої для v1.
  Done-when: Кондуктор запускає `node --test test/ledger-directory-access.test.js`. Регресії змішаного збору та `--collect --summary-json` падають до виправлення і проходять після нього. Повтори додають лише новий id Claude та 40 токенів Codex один раз, архів незмінний.

- [x] 1.2 Ізолювати відмову в кожному з трьох обходів
  Files: bin/codex-progress.js, bin/spend-collect.js, bin/agent-orchestrator.js
  Do: У `projectLedgers` фіксувати EACCES переліку активних чи архівних змін окремо для кожного обходу. ENOENT пропускати мовчки, інші помилки переліку передавати далі, обробку окремих файлів зберегти. Через масив `unreadable` → `claudeBlockedBy` пояснити `claude: skipped`. За неповного власного обходу `previousSnapshots` повернути з `attributeCodex` решту джерел до зміни прогресу, перетинів і внеску Codex, за успіху рахувати незалежно від Claude.
  У `warnAttribution` попередити про неповну історію. Якщо обхід через EACCES оминув ціль, перевірити сирий файл за відомим шляхом, зберегти діагностики рівно раз і відрізняти compact v2 від нормалізованого v1. Нові примітки лише у stderr з EACCES, відносним каталогом і наслідком без приватних шляхів, id чи тексту винятку. При пропуску радити відновити доступ і повторити `metrics NAME --collect`.
  У `bin/agent-orchestrator.js` змінити лише умову друку підтвердження іменованого дозбору на `!opts.json && !opts.summaryJson`.
  Done-when: Кондуктор підтвердив проходження тестів 1.1, зокрема чистий stdout обох форматів JSON, внесок 40 за успішного обходу Codex після відмови Claude та збереження внеску Claude у зворотному випадку.

## 2. Документація

- [x] 2.1 Уточнити межі відновлення обліку
  Files: docs/claude-spend-attribution.md, docs/agent-factory-plan.md, README.md
  Do: Оновити лише опис нечитного реєстру в «Після виправлення», ризик і наступний крок EACCES у плані та «Change metrics» у README. Розрізнити файл і перелік каталогу, незалежні рішення Claude та Codex, збереження Cursor й Amp та попередження про неповну історію.
  Done-when: Описи узгоджені з тестами. Після відновлення доступу рекомендовано `metrics NAME --collect` із застереженням про вікно останньої сесії та наявність джерел.

## 3. Перевірка Strict

- [x] 3.1 Пройти незалежне рев’ю й повну перевірку
  Files: openspec/changes/fix-ledger-directory-access/tasks.md
  Do: Кондуктор отримує незалежне схвалення коду перед кожним `npx agent-orchestrator-kit factory verify fix-ledger-directory-access --reviewed`. Залишити 3.1 відкритим до повного PASS у фазі `verified`, тоді відзначити його й виконати `npx agent-orchestrator-kit factory resume fix-ledger-directory-access`.
  Done-when: Після повного PASS і відмітки останнього пункту `resume` показує `human-pr`.
