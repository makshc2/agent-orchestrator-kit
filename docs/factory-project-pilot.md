# Одна реальна задача з локальним пакетом Factory

**Пілот ще не проводили.** Після виправлень і повної перевірки kit узгодьте з користувачем один проєкт, одну задачу, критерій приймання, дозволені файли, передачу даних виконавцям і бюджет. Публікація пакета, PR та злиття до пілоту не входять.

## 1. Встановити перевірений пакет поза проєктом

Виконуйте блоки поетапно в окремій сесії Bash на Linux. Почніть у корені kit із залежностями, встановленими за lock-файлом. Збережіть ревізію, стан дерева й SHA-256 архівів. Сам номер версії не ідентифікує локальні виправлення.

```bash
set -euo pipefail
git rev-parse HEAD
git status --short
tmp=$(mktemp -d /tmp/factory-pilot.XXXXXXXX)
npm pack --ignore-scripts --pack-destination "$tmp" . ./node_modules/commander ./node_modules/picocolors
sha256sum "$tmp"/*.tgz
(cd "$tmp" && npm install --prefix "$tmp" --offline --ignore-scripts --no-save --no-package-lock \
  --no-audit --no-fund ./agent-orchestrator-kit-0.27.0.tgz ./commander-*.tgz ./picocolors-*.tgz)
cli=$(realpath "$tmp/node_modules/.bin/agent-orchestrator-kit")
test "$cli" = "$tmp/node_modules/agent-orchestrator-kit/bin/agent-orchestrator.js"
printf '%s\n' "$cli"
node "$cli" --version
```

Очікуйте `0.27.0`. Навіть у підказках CLI замінюйте `npx agent-orchestrator-kit` на `node "$cli"`. Маніфест і lock-файл проєкту лишаються без змін.

## 2. Перевірити проєкт і погодити межі

Підставте шлях до окремої чистої довіреної копії з налаштованими kit та OpenSpec, залежностями проєкту й вільною назвою зміни. Перегляньте інструкції, права, MCP, команди перевірки й виконувані файли в PATH. Вилучіть секрети з доступного контексту.

```bash
cd /absolute/path/to/pilot-copy
test "$(git rev-parse --show-toplevel)" = "$(pwd -P)"
git rev-parse HEAD
changes=$(git status --porcelain)
test -z "$changes"
test -x node_modules/.bin/openspec
node_modules/.bin/openspec validate --all --strict
command -v npx
command -v codex
codex --version
codex login status
set +e
```

Звірте `verifier.test_command` у `.agents/orchestrator.yaml` з реальною повною командою проєкту. Виконайте її на базовій ревізії, включно з обов’язковими lint і збіркою за правилами проєкту. Запишіть результат і повторіть `git status --porcelain`. За відсутньої або невдалої перевірки чи неочікуваних змін зупиніться.

Нижче умовний приклад Strict. До `triage` замініть опис, назву, обсяг, [маршрут ролей](factory-provider-routing.md) та [ліміти](factory-task-budget.md) на погоджені. Значення `executors` мають збігатися з `provider` кожної ролі. У Codex Architect та Implementer мають `workspace-write`, Reviewer — `read-only`. Потрібен дозвіл на кожну роль і окреме рев’ю плану.

```bash
name=validate-import-names
cat > "$tmp/request.json" <<'JSON'
{
  "description":"Відхилити порожню назву під час імпорту. Додати тест і зберегти приймання коректних назв.",
  "files":2, "quick":false, "local":true, "knownCheck":true, "highRisk":false, "tier":"Strict",
  "taskBudget":{
    "mode":"hard",
    "profile":{
      "executors":{"Architect":"codex","Implementer":"codex","Reviewer":"codex"},
      "Standard":{"tokens":80000,"timeMs":300000,"repairs":0,"verify":1},
      "Strict":{"tokens":180000,"timeMs":600000,"repairs":1,"verify":2}
    },
    "global":{"tokens":180000,"timeMs":600000,"repairs":1,"verify":2}
  }
}
JSON
cat > "$tmp/providers.json" <<'JSON'
{"Architect":{"provider":"codex"},"Implementer":{"provider":"codex"},"Reviewer":{"provider":"codex"}}
JSON
cat > "$tmp/limits.json" <<'JSON'
{"tokens":180000,"repairs":1,"reviewerReserve":{"tokens":40000}}
JSON
node "$cli" factory triage "$name" "$tmp/request.json"
```

Звірте `effective`, причини та `taskBudget.limits`. Типово розраховані токени й час рекомендаційні. Тут `hard` обмежує сумарний час викликів і токени, а `--limits` захищає невитрачений резерв Reviewer. Межі діють **між викликами**. Один виклик може перевищити залишок навіть із резервом. Для Codex із доларовим лімітом Factory застосовує [оцінку за токенами](factory-provider-routing.md#codex-token-estimates). Без даних про використання наступний виклик не стартує. Якщо потрібна гарантована стеля всередині виклику або точна ціна, спершу підтвердьте таку можливість у провайдера.

## 3. Виконати й перевірити

1. Виконайте `node "$cli" factory intake "$name" "$tmp/request.json"`. Звірте зафіксований бюджет із прогнозом та перевірте `git check-ignore .agents/factory/`. Перегляньте можливу зміну `.gitignore`.
2. Запустіть `node "$cli" factory run "$name" --providers "$tmp/providers.json" --limits "$tmp/limits.json"`. Стежте за роллю, спробами й залишком через `node "$cli" factory status "$name" --live --json` та `node "$cli" factory watch "$name" --live` в іншому терміналі з тим самим коренем, `cli` та `name`.
3. У фазі `review` після Architect проведіть незалежне `/opsx:review <назва>`. Лише після `APPROVE` у `review.md` та підготовки `apply-notes.md` повторіть ту саму команду `run`. Вона перевірить `start`, запустить Implementer і Reviewer. Перевірте фактичний diff, включно з новими файлами. Залиште останнє завдання відкритим.
4. У фазі `verify` перед **кожною** спробою Strict отримайте незалежне рев’ю поточного коду й усуньте блокери. Виконайте `node "$cli" factory verify "$name" --reviewed`. Прапорець лише підтверджує проведене рев’ю. Перегляньте `node "$cli" factory report "$name"`. Потрібні фаза `verified`, актуальний `full` PASS і PASS усіх інших перевірок.
5. Лише тоді позначте останнє завдання в `tasks.md` виконаним. Виконайте `node "$cli" factory resume "$name"` і перевірте `human-pr`. Збережіть знеособлений підсумок `node "$cli" factory report "$name" --json` та `node "$cli" factory budget-check "$name"`.

**Коли зупинитися**

- За `uncertain` або невідомого стану звірте процеси, дерево, журнал і списання провайдера. Не повторюйте виклик і не видаляйте резервування.
- За `budget`, `exhausted`, невідомої витрати з лімітом чи зміни обсягу зупиніться для рішення користувача. Поки виклик триває, `node "$cli" factory pause "$name"` затримає наступний запуск.
- За збою перевірки збережіть звіт і відкрите завдання. Після завершення процесу `resume` звіряє докази без повтору тестів і знімає паузу. Повторна перевірка можлива лише після виправлення й нового рев’ю в межах залишку.

## 4. Передати результат користувачу

**Знеособлений приклад із вигаданими числами.** У фактичному звіті вкажіть також версії, хеші, маршрут, час від початку до завершення, втручання, зупинки та спосіб відновлення. Приватні шляхи, ідентифікатори сесій, запити й сирі журнали вилучіть.

| Очікування | Умовне спостереження |
|---|---|
| Порожню назву відхилено, коректну прийнято | Обидва тести пройшли, незалежне рев’ю схвалено, повний PASS за 1 з 2 спроб, `human-pr` |
| До 180 000 токенів і 600 с роботи ролей | Architect 30 000, Implementer 60 000, Reviewer 25 000. Разом 115 000 за 210 с. Фактична ціна — `null`. Токени окремого рев’ю плану — `null` |
| Незалежна звірка суми | `{"status":"missing","tokens":115000,"difference":null}`. Реєстр відсутній. Лише `confirmed` дає різницю 0 |

Невідоме використання чи ціну позначайте `null`. Окремо зафіксуйте прогалини [Browser MCP](factory-browser-parity.md). За окремим дозволом порівняйте [ручні рев’ю](adaptive-review-pilot/README.md) одного знімка й витрати на зведення.

Збережіть погоджений результат і потрібні докази до видалення тимчасового пакета й одноразової копії. Не видаляйте нез’ясовані записи. Користувач оцінює виконання вимог, перевірки, витрати, втручання та прогалини. За блокерів поверніться до виправлень. Рішення про реліз користувач ухвалює окремо після оцінки.
