## 1. Вибір тестів

- [x] 1.1 Побудувати карту залежностей і два режими вибору.
  Files: new file: bin/affected-tests.js, new file: test/affected-tests.test.js
  Do: Описати модулі, тести й зворотні зв’язки scripts/factory*.mjs і test/factory*.test.js, включно з викликами через CLI та тестами за межами шаблону. Для affected обійти граф із захистом від циклів, включити змінені тести та тести всіх споживачів. Для module розгорнути всі зачеплені модулі. Перевірити інвентар карти на диску, відсортувати унікальні шляхи. За неповного покриття хоча б одного шляху, порожньої або повної вибірки повернути full.
  Done-when: node --test test/affected-tests.test.js підтверджує точну локальну вибірку, прямий і транзитивний вплив, цикл, два модулі, невідомий шлях разом із відомим, розбіжність інвентарю та споживачів factory-triage.mjs (scripts/factory-workflow.mjs:9 і scripts/factory-prompt-plan.mjs:9).

- [x] 1.2 Зібрати фактичні зміни без модифікації робочого дерева.
  Files: new file: bin/affected-tests.js, scripts/factory.mjs, new file: test/affected-tests.test.js
  Do: При новому start зафіксувати HEAD і зберігати його при оновленні стану. Об’єднати git diff --name-only -z --no-renames HEAD, такий самий diff з --cached і git ls-files --others --exclude-standard -z. Врахувати правки до start. Виключити тільки службові файли поточного плану з переліку scripts/factory.mjs:67–75 без активів. За помилки Git, неповних NUL-записів, некоректного UTF-8, відсутнього чи зміненого HEAD, видалення, недоступного шляху, посилання або порожнього списку повернути full. Дозволити фінальний verify для старого стану.
  Done-when: У тимчасовому Git-репозиторії тести підтверджують об’єднання staged, unstaged і untracked, збереження попередніх правок, обробку перейменування, невідомого файлу, зміни HEAD, старого стану та збою Git.

## 2. Проміжні дії Factory

- [x] 2.1 Додати ізольоване виконання перевірки в пам’яті.
  Files: bin/hooks/workflow/evidence.js, new file: test/affected-tests.test.js
  Do: Додати внутрішній параметр transient = false до runVerification. При true залишити перевірку прив’язки, спільний lease, тайм-аут, команду, pre/post fingerprint та повернення record. Пропустити читання кешу, persist для ключа і latest, recordOutcome і proof.send у всіх гілках, включно з порожньою командою. Не додавати прапорця hooks CLI. При false зберегти штатний hooks verify, кеш, докази, облік і публікацію результатів для локальних сповіщень. Порівняти readOutcomes з bin/hooks/workflow/outcomes.js до та після проміжних запусків.
  Done-when: На малій команді в тимчасовому проєкті тести показують повторне використання звичайного PASS, реальне виконання transient навіть за збігу ключа, незмінні збережені записи і latest після проміжного виконання та відсутність запису при порожній команді. Звичайний запуск додає результат перевірки до workflow-outcomes. Черга не змінюється після transient для підмножини, резервного full, помилки й пропуску.

- [x] 2.2 Підключити affected і module в локальному скрипті.
  Files: scripts/factory.mjs, new file: bin/affected-tests.js, new file: test/affected-tests.test.js
  Do: Додати асинхронний шлях лише для явних локальних команд affected і module з назвою зміни, перевіркою імені, обох gates, APPROVE, дайджесту start і відкритого завдання, зберегти синхронні start і verify. Через scopeIds та bindSession прив’язати нову сесію implementer. Лише для бази node --test --test-concurrency=2 test/*.test.js з readVerifierConfig і непорожніх Files замінити глоб звичайними файлами підмножини з карти за шаблоном ^test/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.test\.js$. Не додавати автоматичних запусків після запису файлів чи під час completion. Для обох обсягів викликати той самий захищений runVerification під спільним lease з transient: true без запису workflow-outcomes, для підмножини задати narrowCommand і reason з етапом, для full, іншої бази чи небезпечного шляху пропустити обидва параметри. Передати лише отриманий record як запис {key, ok: true, value: record} у classifyChecks з bin/hooks/workflow/pr-report.js, зі свіжими fingerprint і readVerifierConfig за зразком buildReport (рядки 246–257). Вимагати ok, код 0, відповідність команди й обсягу, PASS і незмінний план після запуску. Повернути тільки етап, обсяг та успіх, ненульовий код за невдачі без повтору. Не змінювати стан Factory, навчання чи перевірку всіх ключів фінального звіту.
  Done-when: Тести перевіряють вибір команди обох дій, повний запуск за невизначеності, відмову без start, за дрейфу плану, помилки hook, відсутнього чи застарілого результату та відмову фінального verify за одного narrowed PASS або full PASS разом зі STALE.

- [x] 2.3 Перевірити обидві послідовності з реальними доказами.
  Files: new file: test/affected-tests.test.js
  Do: У тимчасовому Git-проєкті з малими test/*.test.js, штатною командою kit, ігнорованим .agents/factory/ і двома завданнями з різними Files використати workflow із scripts/factory-workflow.mjs для Standard, обидві проміжні дії, справжні hooks і звіт buildReport або hooks report. Для вибору задати тестову карту з модулем A/B і незалежним C, де зміна A дає affected A та module A і B. У виконанні команд підмінити лише gates. Для запуску дочірніх тестів прибрати NODE_TEST_CONTEXT у фікстурі. Не запускати вкладений агентний конвеєр чи весь набір kit. Після affected змінити відомий файл, позначити перше завдання виконаним, пройти module з іншими Files і фінальний verify. Далі з відкритим другим завданням додати невідомий файл, пройти проміжний full для тих самих Files, перевірити старий STALE, викликати resume та окремий verify. Перевірити звіт між кроками й облік фінальних спроб.
  Done-when: node --test --test-concurrency=2 test/affected-tests.test.js test/factory.test.js проходить. У першій послідовності обидві підмножини успішні й відсутні у збереженому звіті, verify дає full PASS. У другій resume не дає verified чи human-pr, окремий verify відновлює full PASS. Лише фінальні verify збільшують attempts і відповідно оновлюють retries.

## 3. Робочий процес

- [x] 3.1 Показати послідовність перевірок у довідці для батьківського чату.
  Files: scripts/factory.mjs, new file: test/affected-tests.test.js
  Do: Додати node scripts/factory.mjs --help з прикладами node scripts/factory.mjs affected <name> під час розробки після схваленого start і module <name> після реалізації та виправлень. Описати межі карти, вплив незакомічених правок, резервний full, тимчасовість результатів і обов’язковий фінальний node bin/agent-orchestrator.js factory verify <name> для Standard у батьківському чаті поза викликами ролей. Залишити останнє завдання відкритим до перевірки.
  Done-when: Тест довідки підтверджує код 0 без запуску перевірок і приклади обох проміжних команд та окремого фінального verify з актуальним full PASS і успіхом усіх перевірок.
