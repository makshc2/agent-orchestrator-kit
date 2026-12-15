## MODIFIED Requirements

### Requirement: Приватність і сумісність стану
Вивід `operator`, `status --json` і рядок MUST NOT містити ідентичність тікета, опис чи підсумки агентів. Factory MUST NOT додавати ключі до стану workflow, крім одного ключа верхнього рівня `taskBudget` для явного вибору автобюджету під час першого intake. Старі стани MUST читатися без змін. Каталоги `holds/` і `running/` MUST NOT бути символічними посиланнями.

#### Scenario: Приватний тікет
- **WHEN** ідентичність і підсумок агента містять рядок `PRIVATE`
- **THEN** жоден вивід `operator` і `status --json` цього рядка не містить

#### Scenario: Ключі стану
- **GIVEN** тікет без taskBudget
- **WHEN** зміна проходить intake, start, verify і resume
- **THEN** ключі файла стану дорівнюють `attempts`, `budget`, `identity`, `phase`, `reason`, `run`, `success`, `tier`, `triage`

#### Scenario: Символічне посилання
- **WHEN** `.agents/factory/running` є символічним посиланням
- **THEN** запис про виклик не створюється, команда відмовляє, цільовий каталог лишається порожнім

#### Scenario: Закритий запис за посиланням
- **WHEN** `.agents/factory/running` є символічним посиланням, а в цільовому каталозі лежить закритий запис
- **THEN** стан виклику незакритий і недоведений, `closeStale` відмовляє, файл у цільовому каталозі не змінено

#### Scenario: Ключі стану з автоматичним бюджетом
- **WHEN** зміна з taskBudget проходить intake, start, verify і resume до human-pr
- **THEN** ключі файла стану дорівнюють `attempts`, `budget`, `identity`, `phase`, `reason`, `run`, `success`, `taskBudget`, `tier`, `triage`
- **AND** operator і status --json не містять приватного знімка
