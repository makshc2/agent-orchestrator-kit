## MODIFIED Requirements

### Requirement: Read-only report
Factory report SHALL зберігати знімок, перевірку входу й код виходу hooks report без запису та вимоги стану. Без збереженої мови Markdown відрізняється лише підсумком перевірок. Зі збереженою мовою Factory MUST також локалізувати власну прозу. Вивід hooks та JSON обох команд лишаються побайтово незмінними.

#### Scenario: Standalone report
- **GIVEN** мову задачі не збережено
- **WHEN** an active change has no intake or evidence
- **THEN** both commands export the same snapshot without launching checks
- **AND** malformed input fails with no partial output

#### Scenario: Output compatibility
- **GIVEN** мову задачі не збережено
- **WHEN** both commands export the same snapshot with or without valid `--input`
- **THEN** their JSON bytes are identical including the final newline
- **AND** removing the summary line and its following blank line from Factory Markdown yields the unchanged hooks Markdown including all detailed sections

### Requirement: Factory current checks summary
Factory Markdown MUST починати розділ поточних перевірок одним рядком підсумку мовою задачі. Типово це `Checks: N passed, N failed, N unavailable` під `## Current checks`. Кожна поточна перевірка враховується раз. PASS означає успіх, FAIL і TIMEOUT означають невдачу, SKIPPED, STALE і UNAVAILABLE означають недоступність.

#### Scenario: Mixed checks
- **GIVEN** мову задачі не збережено
- **WHEN** the current checks contain one each of PASS, FAIL, TIMEOUT, SKIPPED, STALE and UNAVAILABLE
- **THEN** the line reads `Checks: 1 passed, 2 failed, 3 unavailable` before the unchanged six-row table
- **AND** the detailed check counts and historical session summary remain intact

#### Scenario: Empty checks
- **GIVEN** мову задачі не збережено
- **WHEN** the resolved checks array is empty
- **THEN** the line reads `Checks: 0 passed, 0 failed, 0 unavailable` before the existing message `_No verification checks are configured or recorded._`

#### Scenario: Збережено українську
- **WHEN** звіт задачі uk має PASS і TIMEOUT
- **THEN** український підсумок містить чисельності 1, 1, 0, таблиця зберігає статуси, JSON збігається з hooks
