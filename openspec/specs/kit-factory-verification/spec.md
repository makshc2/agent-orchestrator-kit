## Purpose

Requirements for kit-factory-verification, introduced by change improve-factory-verification. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Reviewed factory start
The kit Standard workflow SHALL require successful Tier 1 and review schema gates plus APPROVE before implementation. Verification MUST require a matching reviewed start for the same active change and ignore task completion ticks when matching the plan.

#### Scenario: Rejected plan
- **WHEN** the review is missing, malformed or requests changes
- **THEN** start fails and creates no run

#### Scenario: Edited scope
- **WHEN** a task description changes after approval and start
- **THEN** verification refuses that run until a fresh reviewed start

### Requirement: Explicit test evidence
Explicit factory verification MUST invoke the configured repository test suite through the existing verification hook and read the current report. Only a successful verifier and current full PASS evidence SHALL permit completion.

#### Scenario: Red test
- **WHEN** the suite fails
- **THEN** verification returns nonzero and reports the failed check

#### Scenario: Green test
- **WHEN** the suite succeeds or a current full success is reused
- **THEN** the workflow exposes the full PASS check and returns zero

### Requirement: Local run measurement
The workflow SHALL record elapsed milliseconds since start, retry count and an optional cumulative nonnegative human intervention count locally, without copying raw logs or session credentials.

#### Scenario: Repeat attempt
- **WHEN** a second verification completes with no supplied human count
- **THEN** retries equal one and human interventions are unknown

### Requirement: Factory verdict consistency
Factory start and verification SHALL honor the schema gate's APPROVE grammar after both review gates succeed. Missing, ambiguous and negative verdicts MUST fail.

#### Scenario: Markdown approval
- **WHEN** both gates pass with a single **Verdict:** APPROVE
- **THEN** the approval qualifies for start and verification

#### Scenario: Negative verdict
- **WHEN** both gates pass with REQUEST CHANGES
- **THEN** factory refuses the plan

### Requirement: Final plan consistency
After collecting evidence factory verification SHALL compare the normalized plan with the started digest before returning success. Changed or unreadable inputs MUST fail the attempt, retaining the original run and accounting for that attempt.

#### Scenario: Drift during binding
- **WHEN** task wording changes during binding and the report returns a full PASS
- **THEN** verification fails and records the unsuccessful attempt

#### Scenario: Tick only
- **WHEN** only a task completion mark changes during a passing verification
- **THEN** the normalized plan still matches

### Requirement: Tab-separated task titles
The factory SHALL accept a space or horizontal tab immediately after an existing two-part numeric task ID for first pending task selection and checked-box normalization. It SHALL ignore only completion ticks (`x` or `X`) in matching task lines and retain all other formatting and wording in the digest.

#### Scenario: First pending title follows a tab
- **WHEN** pending task 1.1 has a tab before its title and pending task 1.2 has a space
- **THEN** verification binds task 1.1

#### Scenario: Completion alone preserves the reviewed plan
- **WHEN** only the checkbox of a tab-separated task changes from unchecked to checked
- **THEN** the reviewed digest remains unchanged

#### Scenario: Edited task invalidates the start
- **WHEN** a tab-separated title changes or its separator changes to a space after start
- **THEN** verification rejects the plan before binding

### Requirement: Вибір тестів під час розробки

Factory SHALL на запит affected перевіряти змінені файли й усіх їхніх прямих та транзитивних споживачів за сукупністю індексованих, неіндексованих і нових неігнорованих змін робочого дерева. Кожний вибраний тестовий файл MUST входити до команди один раз.

#### Scenario: Локальна правка
- **WHEN** змінено лише відомий тест A без споживачів у модулі з тестами A і B
- **THEN** affected запускає тільки A

#### Scenario: Спільна залежність
- **WHEN** індексована зміна бібліотеки впливає на A прямо і на B через інший компонент, а B також змінено поза індексом
- **THEN** affected запускає A і B по одному разу та виключає незалежний тест C

#### Scenario: Новий відомий файл
- **WHEN** новий неігнорований файл із відомим покриттям додає тест C до вибірки A
- **THEN** affected включає A і C

### Requirement: Перевірка модулів після реалізації

Factory SHALL на запит module після реалізації або виправлення запускати всі тести кожного модуля, якого стосується зміна чи її залежні споживачі.

#### Scenario: Розширення вибірки
- **WHEN** affected визначає A з модуля A/B і C з модуля C/D
- **THEN** module запускає A, B, C і D без тестів незалежного модуля E

### Requirement: Повна перевірка за невідомого впливу

Factory MUST виконувати штатну повну команду для affected і module, коли хоча б один вплив невідомий, дані неповні, вибірка порожня або безпечно звузити команду неможливо.

#### Scenario: Невідомий файл
- **WHEN** серед відомих правок є один невідомий новий файл
- **THEN** кожна проміжна дія запускає штатну повну команду без параметрів звуження

#### Scenario: Ненадійний знімок
- **WHEN** Git повертає помилку, змінився HEAD або з карти зник тест
- **THEN** Factory вибирає повний набір

#### Scenario: Інша команда
- **WHEN** проєкт задає іншу непорожню команду перевірки
- **THEN** Factory передає керування повній штатній перевірці без зміни команди

### Requirement: Межа проміжних доказів

Проміжні дії MUST вимагати відповідного схваленого start, прив’язаної сесії й актуального успішного звіту. Factory SHALL позначати підмножину як narrowed і залишати завершення виключно за фінальною дією verify з актуальним full PASS.

#### Scenario: План не відповідає старту
- **WHEN** після start змінено опис завдання
- **THEN** обидві проміжні дії відмовляють до запуску тестів

#### Scenario: Зелена підмножина
- **WHEN** affected або module успішно виконав підмножину
- **THEN** доказ має обсяг narrowed і причину етапу, а фінальний verify відхиляє звіт лише з цим доказом

#### Scenario: Зелений повний проміжний прогін
- **WHEN** проміжна дія отримала full PASS через невідомий вплив
- **THEN** фінальна спроба не зарахована і для завершення потрібен окремий verify

#### Scenario: Невдала перевірка
- **WHEN** hook завершується помилкою або звіт містить FAIL, TIMEOUT, SKIPPED, STALE чи не містить очікуваного PASS
- **THEN** проміжна дія повертає ненульовий код без зарахування завершення

### Requirement: Ізоляція проміжних результатів

Factory MUST оцінювати лише доказ поточного проміжного виклику в пам’яті, включно з резервним full. Такий виклик SHALL залишати без змін збережені докази, фінальні спроби та їх результати. Для фінального звіту зберігається незалежна класифікація кожного ключа й обов’язковий PASS усіх перевірок.

#### Scenario: Наступне завдання після правки
- **GIVEN** affected успішно виконав підмножину для першого завдання
- **WHEN** розробник змінює відомий файл, позначає це завдання виконаним і запускає module для наступного завдання з іншими Files
- **THEN** актуальний module проходить, а подальший успішний verify дає full PASS без застарілих ключів від проміжних дій

#### Scenario: Стара фінальна спроба
- **GIVEN** verify пройшов з відкритим завданням
- **WHEN** розробник додає невідомий файл, проходить проміжний full з тими самими Files і викликає resume
- **THEN** попередній фінальний доказ залишається STALE і resume не переходить у verified чи human-pr
- **AND** лише окремий успішний verify зараховує наступну фінальну спробу та дозволяє завершення

#### Scenario: Несвіжий очікуваний доказ
- **WHEN** входи змінено під час проміжного запуску або до оцінки його результату
- **THEN** проміжна дія відхиляє застарілий результат навіть за наявності іншого успішного доказу

#### Scenario: Інший застарілий ключ у фінальному звіті
- **WHEN** фінальний звіт містить актуальний full PASS та інший збережений ключ зі статусом STALE
- **THEN** Factory відхиляє завершення і зберігає обидві класифікації

### Requirement: Довідка про проміжні перевірки

Скрипт Factory SHALL показувати порядок запуску проміжних і фінальної перевірок у довідці.

#### Scenario: Перегляд довідки
- **WHEN** користувач запускає node scripts/factory.mjs --help
- **THEN** команда завершується успішно, показує приклади affected, module і обов’язкового фінального verify та не запускає перевірок

### Requirement: Ідентичність фінальної перевірки

Явний фінальний verify MUST через hooks отримати свіжий звичайний full PASS саме для запитаного обсягу, знайти єдиний відповідний ключ та ідентифікатор доказу у звіті тієї самої зміни, вимагати PASS усіх перевірок і збіг схваленого плану зі start.

#### Scenario: Повторне використання успіху агента
- **WHEN** прив’язаний агент уже отримав актуальний звичайний full PASS з тими самими Files, командами й входами, а решта звіту успішна
- **THEN** явний verify зараховує одну фінальну спробу без повторного тестового процесу та без нового приватного доказу

#### Scenario: Лише частковий успіх
- **WHEN** доступний тільки свіжий звичайний narrowed PASS
- **THEN** фінальний verify запитує виконання повної команди
- **AND** за відсутності відповідного full PASS завершення відхиляється навіть за успішного коду виходу hook

#### Scenario: Підміна результату
- **WHEN** звіт містить інший full PASS, дубль очікуваного ключа, інший ідентифікатор запуску або додатковий STALE, FAIL, SKIPPED, TIMEOUT чи UNAVAILABLE
- **THEN** без однозначного очікуваного full PASS і PASS кожного рядка спроба неуспішна

### Requirement: Незалежність тимчасових перевірок від повторного використання

Affected і module MUST виконувати перевірку лише для поточного виклику без читання або поповнення кешу успіхів, зокрема при резервному full. Обидва етапи MUST повторно звіряти план, завдання, команду та вибір тестів перед прийняттям результату.

#### Scenario: Однакові запити на проміжному етапі
- **WHEN** повторюють affected або module за незмінних входів чи виконують резервний full за наявності звичайного full PASS
- **THEN** кожний проміжний запит з командою виконує власний процес і зберігає без змін первинні докази, latest, outcomes, приватні докази та фінальні спроби

#### Scenario: Зміна вибору
- **WHEN** під час перевірки змінюється набір тестів, вибір переходить між full та narrowed або змінюється активне завдання
- **THEN** проміжний успіх відхиляється

#### Scenario: Лише резервний full
- **WHEN** після правки проміжний етап проходить повний набір через невідомий вплив
- **THEN** попередній фінальний доказ залишається застарілим і для завершення потрібен окремий verify з актуальним звичайним full PASS

### Requirement: Актуальність збереженої фінальної спроби

Factory SHALL повторно перевіряти зв’язок успішної спроби з поточним повним доказом, PASS усіх ключів та нормалізованим планом під час resume без запуску тестів.

#### Scenario: Збережена або перервана спроба
- **WHEN** resume відновлює успішну чи зарезервовану спробу, а її доказ відсутній, замінений, застарілий, належить іншій спробі або план змінився
- **THEN** Factory не переходить до verified або human-pr і не витрачає нової спроби

#### Scenario: Завершені завдання
- **WHEN** номер спроби, план, поточний доказ та решта перевірок узгоджені й позначено останнє завдання
- **THEN** resume дозволяє перехід до людського рев’ю без повторного запуску
