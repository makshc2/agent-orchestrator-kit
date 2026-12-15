## 1. Локальні регресії до змін коду

- [x] 1.1 Відтворити reply-usage у маршрутизаторі й Factory
  Files: test/factory-provider-routing.test.js, test/factory-providers.test.js, test/factory-task-budget.test.js
  Do: На локальних CLI додати reply-usage для Reviewer cursor з текстом APPROVE (14/18 → 21/27, одна спроба 7/9, reported з endedAt), claude і grok-cursor без summary, із порожнім summary чи зайвим полем, codex із пошкодженим answer.json (7/null). Перевірити приватність, відсутність схвалення та виправлень, uncertain з резервом і ручним кроком при точному залишку, budget за перевищення або невідомої обмеженої метрики, нульову ціну без токенів (absent).
    Для відмов, хибної оболонки, сесії, лічильника, permission_denials та непридатного тексту без метрик перевірити unknown без списання. У pilot задати Reviewer cursor у карті й профілі з локальним cursor-agent, REQUEST CHANGES без summary. Звірити один запис Reviewer з часом у taskBudget.charges, незмінні стан агентів і кількість викликів після resume та run, включно з відновленням зарезервованого стану після списання.
  Done-when: `node --test --test-name-pattern=reply-usage test/factory-{providers,provider-routing,task-budget}.test.js` відтворює падіння reply-usage через втрачені витрати до виправлення та проходить після нього.

- [x] 1.2 Відтворити втрату токенів у штатному адаптері
  Files: test/factory-codex-adapter.test.js
  Do: Додати codex-review-usage з fakeCli для Reviewer --defer-verdict, пошкодженого JSON та APPROVE без summary. За валідної телеметрії очікувати CODEX_RESPONSE_EXIT і лише JSON з tokens та costMicros null. За відсутнього usage, хибної телеметрії, іншої ролі або без прапорця перевірити помилку з порожнім stdout та відсутність приватних даних.
  Done-when: `node --test --test-name-pattern=codex-review-usage test/factory-codex-adapter.test.js` показує падіння codex-review-usage до виправлення через порожній stdout та проходить після нього.

## 2. Незалежні зміни після відтворення

- [x] 2.1 Зберегти телеметрію Codex
  Files: scripts/factory-codex-adapter.mjs
  Do: Лише для Reviewer --defer-verdict після успіху codex exec та telemetry з відомими токенами при помилці читання чи валідації answer.json передати через CodexResponseError у stdout тільки JSON {tokens, costMicros:null}. Зберегти CODEX_RESPONSE_EXIT, захист файлів, очищення, чинну гілку валідного summary без вердикту та порожній stdout за решти помилок.
  Done-when: `node --test test/factory-codex-adapter.test.js` проходить, включно з codex-review-usage та звичайним викликом без прапорця.

- [x] 2.2 Передати підтверджені метрики до єдиного обліку
  Files: scripts/factory-providers.mjs, scripts/factory-agents.mjs
  Do: Лише для Reviewer --providers створювати внутрішній {usageOnly:true,tokens,costMicros} за наявності відомого лічильника. Для claude, cursor, grok-cursor перевірити успіх процесу, чинну оболонку з рядком result, session_id і обидві метрики до розбору внутрішнього JSON. Використати цей шлях лише за помилки JSON, закритої схеми або summary. Для штатного codex визнавати лише CODEX_RESPONSE_EXIT із точним JSON {tokens, costMicros:null} і невід’ємним безпечним цілим tokens.
    Не приймати ознаку з вхідних даних. Для такого результату пропустити хешування агента, зберегти чинний облік часу, charges, usage, byRole і callClosed до перевірок лімітів, потім зупинитися за пріоритетом budget або з помилкою відповіді в uncertain до advance. Зберегти резервування до запуску, невідомі метрики, приватність, обробку валідних вердиктів і відмов, прямий Grok та --adapter.
  Done-when: `node --test test/factory-{providers,provider-routing,task-budget,agents}.test.js` проходить разом із 2.1, включно з reply-usage і перевірками повторного запуску.

- [x] 2.3 Описати дії оператора
  Files: README.md, docs/factory-provider-routing.md
  Do: Англійською у Per-role providers та посібнику пояснити облік Reviewer через --providers для claude, cursor, grok-cursor і штатного codex за пошкодженого тексту. Навести приклад 7/9 без summary, різницю між частковими та недостовірними даними, пріоритет budget і ручну перевірку uncertain без повтору. Зазначити межі для Grok direct та --adapter.
  Done-when: README посилається на посібник, обидва пояснюють одноразове списання без схвалення, посібник містить приклад і обидві зупинки.

## 3. Приймання Strict

- [x] 3.1 Підтвердити повну перевірку й відновити процес
  Files: openspec/changes/fix-factory-reviewer-usage/tasks.md
  Do: Після незалежного рев’ю коду перед кожною спробою виконати `npx agent-orchestrator-kit factory verify fix-factory-reviewer-usage --reviewed` з цією позначкою відкритою. Лише після full PASS і фази verified відзначити її та виконати `npx agent-orchestrator-kit factory resume fix-factory-reviewer-usage`.
  Done-when: Є full PASS до останньої позначки, resume повертає human-pr.
