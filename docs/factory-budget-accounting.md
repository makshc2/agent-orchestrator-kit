# Як Factory враховує повторні спроби й історію бюджету

Перевірка від 15 грудня 2026 року. У контрольному запуску суми за ролями збіглися з шістьма відповідями адаптера. Reviewer зміг повторити рев’ю після повного використання резерву. **Позитивну звірку на реальній історії ще не проведено.** Серед 25 завершених локальних запусків жоден не мав знімка `taskBudget`.

## Спроби й списання

Для поточного запуску джерелом витрат є `usage` адаптера. Команда `node bin/agent-orchestrator.js factory status NAME --json` показує кількість спроб та підтверджені суми в `agents.byRole`, загальні витрати в `agents.usage`. Для задач з автоматичним бюджетом баланс доступний у `taskBudget`.

У локальному тесті першу версію плану відхилено, а перше рев’ю повернуло код на виправлення. Кожна відповідь містила 10 токенів. Час першого виклику округлено з 9,25 до 10 мс.

| Роль | Номери викликів | Доступні токени перед викликами | Списано токенів | Час, мс |
|---|---|---|---|---|
| Architect | 1, 2 | 40, 30 | 20 | 10 + 20 |
| Implementer | 3, 5 | 20, 10 | 20 | 5 + 5 |
| Reviewer | 4, 6 | 30, 10 | 20 | 5 + 5 |

- Результат `run` і дані `statusReport`, які повертає CLI в JSON, показали по дві спроби на роль і загалом 60 токенів. Ціна `costMicros` лишилася `null`. Статус показав 50 мс, одне перепланування та одне виправлення коду. Повторний `run` залишив шість викликів і шість списань.
- В окремому сценарії перерваний Implementer мав одну спробу. У стані `uncertain` поле `agents.reserved` вказувало на Implementer. Підтверджено лише 10 токенів Architect. Залишки часу й токенів невідомі. Після `resume` та повторного `run` збереглися два виклики й одне списання.
- Окремо перевірено резерв Reviewer у 3 токени й 5 одиниць `costMicros` за загальних меж 20 і 30. Перший Reviewer витратив увесь резерв. Після виправлення другий отримав доступ до залишку 8 і 10. За п’ять викликів витрачено 15 і 25, з них обидва рев’ю сумарно витратили 6 і 10. Резерв захищає невитрачену частину від інших ролей. Повторне рев’ю все ще залежить від загальних та рольових меж. [Живий пілот](factory-budget-pilot.md) показав ризик перевитрати всередині виклику.

## Звідки береться новий бюджет

У двох тимчасових проєктах використано однакову історію трьох завершених задач Standard із трьома ролями Codex. Базу 80 токенів підняв запуск на 90. Запуск на 99 із суперечливим реєстром відхилено, запис без знімка відсіяно раніше. Дані реєстру звіряють суми адаптера, додаткового списання немає.

| Реєстр запуску на 90 | accepted | missing | unreliable | invalid | duplicate | Нова межа токенів |
|---|---|---|---|---|---|---|
| Узгоджений | 1 | 0 | 1 | 1 | 0 | 90 |
| Відсутній | 1 | 1 | 1 | 1 | 0 | 90 |

`missing` входить до `accepted`. В обох наборах максимум становив 90 токенів, 30 мс, 0 виправлень і 1 перевірку. Попередній розрахунок `triage` збігся зі знімком першого `intake`. Історичні файли після кожної команди залишилися побайтово незмінними.

Обидва набори тестів використовують локальні дані без викликів моделей. Запустіть їх із кореня репозиторію.

```sh
node --test --test-concurrency=2 test/factory-task-budget.test.js test/factory-agents.test.js
```

## Реальна локальна історія

На `4c47009` перед прийманням цієї задачі в локальному каталозі було 28 записів workflow. Із них 25 у фазі `human-pr`, один у `failed` і два в `proposal`. Знімків `taskBudget` було 0.

Виконано чотири перегляди `factory triage`. Для Standard і Strict окремо перевірено трійку `codex` і трійку `adapter`. У всіх чотирьох результатах `saved=false`, `invalid=28`, `accepted=missing=unreliable=duplicate=0`, `maximum=null`. Межі залишилися на рівні бази й стелі — 25 000 токенів, 90 000 мс, 0 виправлень, 1 перевірка. За однакових бази й стелі відсутність прийнятих даних видно саме з лічильників.

**Відбір завершився до читання реєстрів** `metrics.json` алгоритмом бюджету. Нуль у `unreliable` нічого не говорить про якість цих реєстрів. Для позитивної звірки потрібно повторити перегляд після реального `human-pr` зі знімком, відповідним профілем Codex, узгодженими списаннями, повним PASS і закритим реєстром. Зіставити суму адаптера з реєстром і перевірити, що запуск потрапив в `accepted` без збільшення `missing`.

### Як повторити перегляд

З кореня репозиторію в середовищі з Node.js і Python 3 виконайте наведений блок без одночасних записів Factory. Ім’я `budget-history-preview` має бути вільне. Вхідні файли тимчасові. Окремо від алгоритму відбору скрипт порівнює перелік файлів і SHA-256 до та після чотирьох команд. На момент вимірювання збіглися всі 169 звичайних JSON-файлів стану Factory та реєстрів активних і архівних змін. Кількість залежить від локальної історії та змінюється з кожним новим intake.

```sh
python3 - <<'PY'
from collections import Counter
from hashlib import sha256
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory
import json

root = Path('.agents/factory')
def hashes():
    files = [*root.rglob('*.json'), *Path('openspec/changes').rglob('metrics.json')]
    return {p: sha256(p.read_bytes()).digest() for p in files
            if not p.is_symlink() and p.is_file()}

before = hashes()
rows = [json.loads(p.read_text()) for p in (root / 'workflows').glob('*.json')]
print(len(rows), Counter(w['phase'] for w in rows), sum('taskBudget' in w for w in rows))
limits = dict(tokens=25000, timeMs=90000, repairs=0, verify=1)
with TemporaryDirectory() as tmp:
    path = Path(tmp) / 'ticket.json'
    for tier in ('Standard', 'Strict'):
        for label in ('codex', 'adapter'):
            roles = dict.fromkeys(('Architect', 'Implementer', 'Reviewer'), label)
            profile = dict(executors=roles, Standard=limits, Strict=limits)
            ticket = dict(description='Budget history preview', tier=tier, files=1,
                          quick=False, local=True, knownCheck=True, highRisk=False,
                          taskBudget={'profile': profile, 'global': limits})
            path.write_text(json.dumps(ticket))
            result = json.loads(check_output(['node', 'bin/agent-orchestrator.js',
                'factory', 'triage', 'budget-history-preview', str(path)]))
            budget = result['taskBudget']
            print(result['effective'], label, result['saved'], budget['history'], budget['limits'])
assert before == hashes()
print('Unchanged JSON files', len(before))
PY
```
