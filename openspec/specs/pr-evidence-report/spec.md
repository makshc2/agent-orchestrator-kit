## Purpose

Requirements for pr-evidence-report, introduced by change add-pr-evidence-report. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Local PR evidence export

The shared CLI SHALL render `hooks report --change <name>` as Markdown or version 1 JSON with `--json` for an active local change. Both formats MUST present the same deterministic snapshot, without running checks, writing state, contacting providers or changing gates.

#### Scenario: Failed verification can be reported
- **WHEN** the same failing change is exported twice
- **THEN** each export exits zero with consistent checks, reasons, scopes, links, findings, metrics and a stable report fingerprint
- **AND** raw commands, logs, environment values and absolute machine paths from evidence are excluded

#### Scenario: Invalid target
- **WHEN** the name escapes the active changes root or names no active change
- **THEN** the command fails with a diagnostic and no report

### Requirement: Freshness and scope

The report MUST classify each local change and worktree verification key independently, retaining its original outcome, full or narrowed scope and a safe reason. Only stable matching pre/post/current fingerprints and configured command identity SHALL allow PASS. The report fingerprint SHALL additionally cover the normalized report inputs.

#### Scenario: Changed inputs
- **WHEN** code changes without a commit, command configuration changes or a concurrent edit invalidates a run
- **THEN** the older execution is STALE even at the same HEAD and the previous pass cannot count toward coverage
- **AND** an execution marked `not-run` after a concurrent edit retains that original outcome and counts only as STALE

#### Scenario: Current checks
- **WHEN** fresh records show full success, narrowed success, failure, accepted pre-existing failure or timeout
- **THEN** results are PASS full, PASS narrowed, FAIL, FAIL with acceptance disclosed, and TIMEOUT respectively
- **AND** narrowed checks never establish a full pass

#### Scenario: Missing evidence
- **WHEN** a configured check lacks readable evidence or has a `not-run` record with no indication of input or command changes
- **THEN** its status is UNAVAILABLE with a reason
- **AND** a documented no-command skip is SKIPPED

### Requirement: Traceability and snapshot metrics

The report SHALL list each added or modified delta requirement, linked tasks and check keys. Optional `--input <file>` SHALL supply explicit links and structured findings. Metrics MUST count checks by status, open findings by severity and distinct requirements linked to current passing checks over the total. Missing review data MUST remain unknown.

#### Scenario: Partial mapping
- **WHEN** two requirements exist and only the first has two linked passes
- **THEN** the report shows 1/2 linked-pass coverage and identifies the unmapped requirement
- **AND** stale or failing links stay visible without credit

#### Scenario: Invalid input
- **WHEN** input has an unsupported version, incorrect change, duplicate finding ID, invalid fields or dangling references
- **THEN** export fails with a diagnostic and no partial report

### Requirement: Quick quality summary

Quick and standard apply SHALL label the existing Done section with execution mode, review outcome, build, lint, test status and scope using already observed results. The report MUST separate the latest session summary and its status counts by mode from current verified evidence. Legacy sessions without labels MUST remain unknown.

#### Scenario: Simple change
- **WHEN** a one-behaviour quick fix in 1–3 files completes in one session
- **THEN** minimal artifacts, strict validation, policy-dependent light review, ordinary apply checks and the single archive instruction remain intact
- **AND** the summary costs no further agent, test rerun, full export, fingerprint scan or mandatory file

#### Scenario: Scope exceeds quick
- **WHEN** work expands into an API change or broad refactor, or the light review remains blocked after its retry
- **THEN** quick records the blocker and directs the same change to full proposal without declaring success

#### Scenario: Historical summary
- **WHEN** a quick session reports a manual narrowed pass without local verification records
- **THEN** the summary counts it only as a quick narrowed result and current evidence remains unavailable

### Requirement: Відповідність звіту первинному доказу

PR-звіт SHALL лише читати звичайні первинні записи й застосовувати до кожного той самий критерій свіжого успіху, що й hooks verify. JSON для PASS MUST містити безпечний ідентифікатор конкретного доказу та його ключ зі збереженням обсягу.

#### Scenario: Спільна ідентичність
- **WHEN** дві сесії отримали один успіх і користувач читає звіт
- **THEN** обидва виклики та рядок PASS мають той самий ідентифікатор, а нове виконання під цим ключем отримує інший
- **AND** читання не запускає тести, не виправляє сховище і не додає latest чи проміжних рядків

#### Scenario: Непридатний успіх
- **WHEN** змінилися входи або команда, чи виявлено дрейф під час виконання
- **THEN** відповідний ключ має STALE зі збереженням початкового результату
- **AND** інші ключі оцінюються окремо

#### Scenario: Недостатні дані
- **WHEN** доказ успіху пошкоджений, застарілого формату, неповний або суперечить ідентичності виконання без відомого дрейфу входів
- **THEN** рядок має UNAVAILABLE з безпечною причиною і не дає покриття
- **AND** чинні невдачі, прийняті невдачі, тайм-аути й пропуски зберігають класифікації FAIL, FAIL з ознакою прийняття, TIMEOUT і SKIPPED
