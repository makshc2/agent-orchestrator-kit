## Why

Реалізація живого моніторингу вже є в дереві (коміт `490b039`). Зміна `add-factory-live-monitoring` вичерпала бюджет verify (2/2): перша спроба завершилась TIMEOUT на повному прогоні з одним тестовим процесом, друга — відхиленням `timeoutMs` 600000, бо ліміт hooks лишається 300000. Штатна команда тепер `node --test --test-concurrency=2 test/*.test.js` пройшла пробний запуск за 271 с (1003/1003). Ця зміна потрібна, щоб пройти свіжий Strict verify на вже зібраному коді.

## What Changes

- Код, тести, README і CLI не змінюються. Контракт лишається той, що затверджено в `openspec/changes/add-factory-live-monitoring/` (цикл 3, Verdict APPROVE).
- Дельта `factory-live-monitoring` фіксує той самий контракт, щоб factory verify мав перевірений план зі сценаріями, які вже покривають тести журналу.
- Вузький прогін трьох файлів тестів підтверджує, що зібраний код лишається зеленим. Повний набір не запускається вручну до factory verify.

## Capabilities

### New Capabilities

- `factory-live-monitoring`: той самий контракт журналу подій, показу `factory status`/`watch --live` і залишку бюджету, що в затвердженій зміні `add-factory-live-monitoring`. Головної спеки ще немає, тому вимоги додаються без зміни формулювань.

### Modified Capabilities

Немає. Вимоги `factory-operator-control` лишаються істинними: показ увімкнено лише опцією `--live`, а без неї вивід і коди завершення не змінюються.

## Impact

Жоден файл продукту ця зміна не редагує. Уже наявні й лишаються як є: `scripts/factory-live.mjs`, `scripts/factory-agents.mjs`, `scripts/factory-status.mjs`, `bin/agent-orchestrator.js`, `package.json`, `test/factory-live.test.js`, `test/factory-live-cli.test.js`, `test/factory-status.test.js`, `README.md`. `scripts/factory-codex-adapter.mjs` і `docs/agent-factory-plan.md` не входять у скоуп. Без мережі, моделей і нових залежностей.

## Non-goals

- Не підвищувати `timeoutMs` і не архівувати попередню зміну.
- Не змінювати реалізацію живого моніторингу і не додавати поведінки понад затверджений контракт.
- Не розщеплювати вхідні й вихідні токени Codex.
- Не чіпати `scripts/factory-codex-adapter.mjs`.
- Не ставити галочку в `docs/agent-factory-plan.md` про розщеплення токенів.

## Acceptance criteria

- Перелічені в Impact файли вже існують, і задачі цієї зміни їх не редагують.
- `node --test --test-concurrency=2 test/factory-live.test.js test/factory-live-cli.test.js test/factory-status.test.js` завершується кодом 0.
- Повний набір `node --test --test-concurrency=2 test/*.test.js` до factory verify вручну не запускається. Його виконує Strict verify. Потрібен поточний full PASS із fail 0, skipped 0 і тривалістю набору менш як 300 с. Чекбокс цієї задачі лишається відкритим до кінця verify.
- `scripts/factory-codex-adapter.mjs` не змінюється, і пункт плану в `docs/agent-factory-plan.md` про розщеплення токенів не позначається виконаним.
- `npx openspec validate add-factory-live-journal --strict --type change` і `npx agent-orchestrator-kit gate-check --review add-factory-live-journal` завершуються кодом 0.
