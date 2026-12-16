## 1. Безпечний запуск
- [x] 1.1 Перевірити авторизацію до створення задачі
  Files: scripts/factory-auth.mjs, scripts/factory-prompt.mjs, scripts/factory-providers.mjs, scripts/factory-agents.mjs, package.json
  Do: Після згоди перевірити вибрані CLI в поточному середовищі. За невизначеного результату зупинитися до виклику моделей.
  Done-when: Офлайн-тести доводять відсутність витрат і витоку відповідей CLI за відмови.
- [x] 1.2 Узгодити таймаути процесів
  Files: scripts/factory-timeout.mjs, scripts/factory-codex-adapter.mjs, scripts/factory-analysis.mjs, scripts/factory-providers.mjs
  Do: Встановити спільний налаштовуваний ліміт для вкладених викликів і повертати діагностику без автоматичного повтору.
  Done-when: Тест з повільним локальним процесом підтверджує завершення та причину таймауту.
- [x] 1.3 Відхиляти неповний план
  Files: bin/agent-orchestrator.js
  Do: Перевірити обов’язкові артефакти і непорожній список задач під час gate-check --review.
  Done-when: План без tasks.md або без задач не проходить перевірку.
## 2. Автоматичний цикл
- [x] 2.1 Оцінити і врахувати незалежне рев’ю плану
  Files: scripts/factory-phase-models.mjs, scripts/factory-prompt-plan.mjs, scripts/factory-task-budget.mjs
  Do: Додати перше та повторні рев’ю специфікації до нових кошторисів і перевірити чергування викликів, зберігши старі запуски.
  Done-when: Прогнози й облік відповідають викликам Standard та Strict 3+1.
- [x] 2.2 Реалізувати перехід до фінального рев’ю
  Files: scripts/factory-agents.mjs, scripts/factory-cycle.mjs, scripts/factory-codex-adapter.mjs, scripts/factory-workflow.mjs, scripts/factory-status.mjs
  Do: Провести незалежне рев’ю плану та коду, контрольовані виправлення, схвалений старт, повну перевірку й завершення останньої задачі за актуальними доказами.
  Done-when: Після одного підтвердження успішна задача переходить до human-pr. Застарілі докази та вичерпані ліміти блокують перехід.
- [x] 2.3 Перевірити сумісність і оновити інструкції
  Files: test/factory-prompt.test.js, templates/.agents/commands/factory-prompt.md, docs/factory-prompt-intake.md
  Do: Перевірити цикл на локальних замінниках провайдерів, перевірити пакет та описати нову поведінку.
  Done-when: Тести проходять, пакет містить усі нові модулі й документація відповідає CLI.

## 3. Доопрацювання після перевірки на реальному проєкті
- [x] 3.1 Врахувати доступність провайдерів до рекомендації
  Files: scripts/factory-auth.mjs, scripts/factory-prompt-plan.mjs, scripts/factory-prompt.mjs, test/factory-prompt.test.js
  Do: Перевірити вхід і безпечно виключити недоступних виконавців.
  Done-when: Недоступний явний вибір зупиняє запит без підміни ролі.
- [x] 3.2 Додати глобальний пріоритет
  Files: bin/agent-orchestrator.js, scripts/factory-auth.mjs, docs/factory-provider-routing.md
  Do: Додати команди читання, запису і скидання списку.
  Done-when: Вимкнені клієнти відсутні у виборі нових задач.
- [x] 3.3 Скоротити контекст передачі роботи
  Files: scripts/factory-cycle.mjs, scripts/factory-agents.mjs
  Do: Передавати номери, шляхи та стислий підсумок, зберігаючи незалежність рев’ю.
  Done-when: Виконавець бачить незавершену роботу та попередні результати.
- [x] 3.4 Повертати незавершені пункти виконавцеві
  Files: scripts/factory-agents.mjs, scripts/factory-status.mjs, scripts/factory-phase-models.mjs, scripts/factory-task-budget.mjs, test/factory-cycle.test.js, test/factory-prompt.test.js
  Do: Використати обмежений резерв виправлень перед рев’ю коду.
  Done-when: Тести перевіряють продовження попередньої задачі та вичерпання спроб.

## 4. Адаптивні спроби та перевірки
- [x] 4.1 Розділити завершення роботи й виправлення
  Files: scripts/factory-retries.mjs, scripts/factory-agents.mjs, scripts/factory-task-budget.mjs, scripts/factory-phase-models.mjs, scripts/factory-status.mjs, scripts/factory-usd.mjs, scripts/factory-prompt-plan.mjs
  Do: Рахувати окремі ліміти, зберігати ціни й перевіряти кошти на наступне виправлення з рев’ю.
  Done-when: Лічильники правильно відображають завершення та виправлення після пропущених рев’ю.
- [x] 4.2 Виконати перевірки в робочому середовищі
  Files: scripts/factory-retries.mjs, scripts/factory-cycle.mjs, scripts/factory-live.mjs, test/factory-cycle.test.js
  Do: Виконувати погоджені команди до рев’ю, передавати докази й зупиняти повторення без прогресу.
  Done-when: Тести відтворюють невдалу перевірку, виправлення і зупинку незміненої версії.
- [x] 4.3 Продовжити попередній автоматичний запуск
  Files: bin/agent-orchestrator.js, scripts/factory-prompt.mjs, scripts/factory-agents.mjs, test/factory-prompt.test.js
  Do: Явне адаптивне продовження після відмови зберігає всі виклики, облікові дані витрат, моделі й ставки.
  Done-when: Відмовлено за зміненої стелі, дійсне продовження проходить до фінальної передачі без повторного планування.
