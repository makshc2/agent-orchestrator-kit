## 1. Локальні вимірювання

- [x] 1.1 Перевірити контрольний журнал і спільний rollout
  Files: new file: test/factory-spend-attribution.test.js
  Do: У node:test створи тимчасові cwd, HOME, CODEX_HOME з прибиранням і чистим оточенням. Без мережі, моделей, Amp, приватних даних і архівів програй через persist CLI `handoff <name> --platform codex` без `--collect` синтетичний rollout Codex з одним session_id і послідовними token_count у вікнах збору. Для однієї зміни перевір внески 100, 40, 0 за лічильниками 100 → 140 → 140. Окремо програй A → B → B у спільному cwd з незалежними журналами. Додатково дай обом змінам з різними ролями зібрати те саме зростання у вікнах, що перекриваються. Зафіксуй перевірками точні виміряні внески, ролі, sourceTotals, сесії, byModel, spend і spendByModel за кроками та різницю кінцевої суми журналів з незалежним еталоном 140. Розрізняй null у сесії та нульовий приріст журналу. Невідомого власника познач окремо.
  Done-when: node --test test/factory-spend-attribution.test.js проходить для контролю, двох журналів та перетину вікон і перевіряє єдиний еталонний приріст 40 та нульовий повтор.

- [x] 1.2 Виміряти пізню подію й повтор
  Files: new file: test/factory-spend-attribution.test.js
  Do: У тому самому ізольованому наборі після закриття сесії зі 100 токенами допиши у вікні leftover знімок 140 того самого rollout. Двічі виконай реальний attachLeftoverSources і recomputeMetricsAggregates з bin/agent-orchestrator.js без зміни даних між викликами. Перевір точні виміряні значення ролі, токенів сесії, byModel, spend і spendByModel до події та після кожного виклику, зістав прирости з 40 і 0. Збережи розбіжності як спостереження без змін робочого коду.
  Done-when: node --test test/factory-spend-attribution.test.js проходить і перевіряє всі три стани пізнього збору.

## 2. Висновок

- [x] 2.1 Опублікувати відтворюваний звіт
  Files: new file: docs/factory-spend-attribution.md
  Do: Українською наведи команду node --test test/factory-spend-attribution.test.js, умови й таблицю результатів контролю, A → B → B, перетину вікон та пізнього повтору. Зістав за кроками роль, сесію, byModel, spend і суму spendByModel, відокрем фактичні внески від еталона 100 + 40 + 0. Поясни можливість підсумовування, невідомого власника при перетині та межі доказів щодо архівів. Лише для звіту зістав окремо spend.totalTokens і суму spendByModel[].totalTokens у відстежуваних Git metrics.json п’яти архівів openspec/changes/archive/2026-12-13-* (add-factory-consumer-cli, fix-factory-client-parity, verify-cursor-desktop-mcp, verify-factory-client-parity, verify-factory-consumer-readiness). Наведи спосіб звірки. Не читай приватних логів, не публікуй ідентифікаторів сесій чи джерел, не змінюй архівів. Можливі виправлення залиш окремій зміні.
  Done-when: Повтор команди зі звіту підтверджує кожен синтетичний рядок таблиці, окремо звірено п’ять архівних пар підсумків, звіт містить висновок про придатність сум за змінами й ролями.

- [x] 2.2 Підтвердити повну перевірку Factory
  Files: openspec/changes/verify-factory-spend-attribution/handoff.md, openspec/changes/verify-factory-spend-attribution/tasks.md
  Do: Кондуктор залишає 2.2 відкритим до завершення незалежного рев’ю та повної Strict-перевірки. Після схвалення окремо виконай npm test і запиши результат у handoff.md під `## Done`. За успіху запусти `node scripts/factory-workflow.mjs verify verify-factory-spend-attribution --reviewed` зі штатною командою `node --test --test-concurrency=1 test/*.test.js`. Після повного PASS запиши результат там само, познач лише 2.2 і виконай `node scripts/factory-workflow.mjs resume verify-factory-spend-attribution`. Залиш apply-notes.md незмінним.
  Done-when: У розділі Done є обидва успішні результати, resume підтверджує чинний повний PASS і стан human-pr.
