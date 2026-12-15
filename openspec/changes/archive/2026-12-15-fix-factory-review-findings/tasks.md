## 1. Локальні регресії перед виправленням

- [x] 1.1 Відтворити три причини в бюджетах
  Files: test/factory-task-budget.test.js
  Do: Додати verify-counter для Strict з межею 1, прямими start/verify, потім workflow start/verify --reviewed того самого плану з локальними hooks. Перевірити resume з verified 1/2 та reservation 1, втрату доказів, human-pr після закриття задач і одну спробу в історії. Додати ledger-sources для 90 токенів із конфліктом платформи, суми чи ID та retries для 1/5 з контролями 1/0 і без поля.
  Done-when: verify-counter, ledger-sources і retries падають до виправлення і проходять після нього в node --test test/factory-task-budget.test.js.

- [x] 1.2 Відтворити помилку маршруту
  Files: test/factory-provider-routing.test.js
  Do: Додати codex-category з локальним Codex, кодом 0, валідною телеметрією та пошкодженим файлом відповіді. Перевірити категорію відповіді, uncertain, приватність, ручний крок і відсутність повтору. Перевірити категорію запуску за відсутнього CLI й ненульового коду іншого маршруту.
  Done-when: codex-category падає до виправлення і проходить після нього в node --test test/factory-provider-routing.test.js.

- [x] 1.3 Відтворити чотири причини в журналі
  Files: test/factory-live-cli.test.js, test/factory-live.test.js
  Do: Додати limit-binding для ручних 3/100, відмови з 1000 і залишку 97 у тексті й JSON, recheck для паузи в першому невдалому checkPlan та відкритого і потім закритого check після resume, future-clock для відкритих виклику і check за живого run з майбутніми позначками, dir-mode для каталогу 0755 та незмінної цілі посилання.
  Done-when: limit-binding, recheck, future-clock і dir-mode падають до виправлення і проходять після нього в node --test test/factory-live-cli.test.js test/factory-live.test.js.

## 2. Виправлення за модулями

- [x] 2.1 Розділити лічильники й перевірити історію
  Files: scripts/factory-task-budget.mjs
  Do: У checkBudget обмежити бюджетом workflow.attempts, вимагати списаної спроби для взаємовиключних абсолютних reservation >= 0 чи success > 0 з безпечними цілими включно з reservation + 1. Зберегти звірку номера Factory, плану та PASS. В observation перевіряти наявне retries за Factory.attempts мінус один, максимум за workflow.attempts. У confirmLedger звірити наявні sources з компактними ID, платформою Codex, сумами і походженням, відкидати неперевірні й дублікати як unreliable без запису чи витоку.
  Done-when: node --test test/factory-task-budget.test.js test/factory-workflow.test.js test/factory-status.test.js проходить, resume визнає збережений успіх без повтору і відхиляє застарілий.

- [x] 2.2 Передати категорію відповіді штатного Codex
  Files: scripts/factory-codex-adapter.mjs, scripts/factory-providers.mjs
  Do: Виділити код виходу для помилки обробки відповіді після успішного виконання Codex тільки з --defer-verdict. У dispatchProvider розпізнати його лише для штатного маршруту codex без помилки процесу і передати через чинну помилку відповіді поза catch запуску. Зберегти облік валідного summary без verdict і приватність діагностик.
  Done-when: node --test test/factory-provider-routing.test.js test/factory-providers.test.js test/factory-codex-adapter.test.js проходить, пошкоджений JSON і відсутній CLI дають різні категорії.

- [x] 2.3 Захистити прив’язку й показ журналу
  Files: scripts/factory-agents.mjs, scripts/factory-live.mjs
  Do: Запускати журнал після перевірки прив’язки з ручними лімітами та taskBudget. Обгорнути обидва planningFeedback у checkOpen і checkClosed через finally. За startedAt чи lastEventAt відкритої події після now показувати unknown без очікування й тривалості. До атомарного запису 0600 забезпечити режим 0700 справжнього events через дескриптор без переходу за посиланнями, за невдачі пропустити запис без зміни запуску.
  Done-when: node --test test/factory-live-cli.test.js test/factory-live.test.js test/factory-agents.test.js проходить, відмова лишає попередній журнал, повторний check видимий і права цілі посилання збережені.

## 3. Приймання Strict

- [x] 3.1 Підтвердити повний PASS
  Files: openspec/changes/fix-factory-review-findings/tasks.md
  Do: Лишити 3.1 відкритою. Перед кожною перевіркою отримати незалежне рев’ю коду без блокерів, виконати npx agent-orchestrator-kit factory verify fix-factory-review-findings --reviewed. Лише після актуального повного PASS закрити 3.1 і виконати npx agent-orchestrator-kit factory resume fix-factory-review-findings.
  Done-when: Factory підтверджує повний PASS до останньої позначки, після неї resume повертає human-pr без повторної перевірки.
