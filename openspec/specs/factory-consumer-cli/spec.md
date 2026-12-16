## Purpose

Requirements for factory-consumer-cli, introduced by change add-factory-consumer-cli. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Installed workflow commands
The npm package SHALL expose `npx agent-orchestrator-kit factory` with `intake NAME FILE`, `start NAME`, `verify NAME [--reviewed]`, `resume NAME` and `report NAME [--json] [--input FILE]`. Direct Factory scripts MUST remain compatible.

#### Scenario: Offline consumer
- **WHEN** a consumer without kit sources installs a packed kit and requests Factory help
- **THEN** all five operations are discoverable and runnable from that installation

#### Scenario: Invalid invocation
- **WHEN** an operator supplies an unsafe change name or an unsupported flag
- **THEN** the command fails nonzero without launching checks

### Requirement: Consumer execution context
Every operation SHALL use the exact invocation directory for project files, relative inputs, state, gates, checks and evidence. Nested kit invocations MUST use the installed package entrypoint throughout.

#### Scenario: Independent project
- **WHEN** a project has its own unrelated bin/agent-orchestrator.js
- **THEN** start, verify and resume use only the installed kit to gate, bind, verify and read current checks against that project

### Requirement: Private state
The installed workflow MUST keep private Factory records under the consumer's Git-ignored .agents/factory/ while preserving existing ignore rules.

#### Scenario: New consumer
- **WHEN** intake and start create checkpoints and run records
- **THEN** Git ignores both and the package directory remains unchanged

### Requirement: Workflow compatibility
The CLI SHALL preserve routing, review gates, bounded attempts, task completion and freshness rules, returning workflow JSON with actionable next steps and nonzero exit on failure.

#### Scenario: Routing and review
- **WHEN** intake selects Quick
- **THEN** the next action delegates to /opsx:quick
- **WHEN** Standard or Strict lacks an approved review
- **THEN** start fails
- **WHEN** a reviewed Strict run requests new verification without --reviewed
- **THEN** it fails before spending an attempt

#### Scenario: Retry
- **WHEN** verification fails with budget remaining and the operator resumes
- **THEN** the retry guidance includes the installed Factory verify command with the required review flag for Strict
- **AND** exhaustion prevents further launches

#### Scenario: Evidence changes
- **WHEN** all tasks are complete with current full passing evidence
- **THEN** resume offers human PR review
- **WHEN** a source edit invalidates that evidence
- **THEN** resume withdraws readiness without running tests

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

### Requirement: Factory run budget guidance

The packaged CLI SHALL append a single advisory footer to run help while preserving existing flags, argument validation, execution, budget enforcement and non-help output.

#### Scenario: Operator checks help
- **WHEN** the operator invokes `factory run --help` without a name, provider or limits
- **THEN** it exits zero and ends stdout with exactly one copy of "For new task budgets, calculated token and time targets are advisory by default. Explicit caps still apply."
- **AND** parent help and other commands omit the footer

### Requirement: Installed budget diagnosis

The installed CLI SHALL expose `factory budget-check NAME` in help and print a single read-only JSON diagnosis from the invocation directory. It MUST reject invalid names before project reads and preserve Factory usage diagnostics.

#### Scenario: Valid name in a new consumer
- **WHEN** the command runs without state
- **THEN** it exits zero with `{"status":"ineligible","tokens":null,"difference":null}`, creates no files and starts no checks, adapters or workflow

#### Scenario: Invalid invocation
- **WHEN** the name is unsafe or reserved, a parameter is missing or an extra flag or argument is supplied
- **THEN** the command exits nonzero with no JSON and the applicable invalid-name or usage line
