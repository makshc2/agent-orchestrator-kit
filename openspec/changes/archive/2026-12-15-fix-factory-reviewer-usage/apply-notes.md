# Вказівки для реалізації

- За рішенням користувача з `decisions.md` підтверджені витрати Reviewer списуються один раз навіть без `summary`.
- Спочатку відтворіть обидва збої з локальними CLI. Підміняйте PATH лише на час тесту.
- Для claude, cursor і grok-cursor перевірте оболонку, сесію й обидві метрики до розбору тексту. Нуль відомий, відсутність означає null. Хибний лічильник виключає обидва.
- Для Codex дозволено лише Reviewer з `--defer-verdict`, успішний CLI, повну перевірку JSONL і відомі токени. Збережіть `CODEX_RESPONSE_EXIT`, закритий JSON без тексту й очищення файлів.
- Створюйте `usageOnly` всередині маршрутизатора. Не переносьте поля з відповіді та не хешуйте відсутній ідентифікатор.
- Збережіть час, charges та підсумки під резервуванням. Закрийте подію до перевірки лімітів, збережіть `recorded` для захисту від `callUnknown`.
- Перевищення або невідома обмежена метрика дають `budget`. Інакше лишіть `uncertain` з ручною перевіркою без переходу до `advance`.
- Не змінюйте інші ролі, прямий Grok, `--adapter`, прив’язку запуску, схеми чи історичні записи.

## Перевірка

- `node --test --test-name-pattern=reply-usage test/factory-{providers,provider-routing,task-budget}.test.js`
- `node --test --test-name-pattern=codex-review-usage test/factory-codex-adapter.test.js`
- `node --test test/factory-{codex-adapter,providers,provider-routing,task-budget,agents}.test.js`
- Після незалежного рев’ю перед кожною спробою виконайте `npx agent-orchestrator-kit factory verify fix-factory-reviewer-usage --reviewed` з відкритою 3.1.
- Лише після full PASS і `verified` закрийте 3.1 та виконайте `npx agent-orchestrator-kit factory resume fix-factory-reviewer-usage`. Очікується `human-pr`.
