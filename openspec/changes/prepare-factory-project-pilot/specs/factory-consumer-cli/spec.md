## MODIFIED Requirements

### Requirement: Read-only report
Factory report SHALL match `hooks report --change NAME` in snapshot, optional input validation and exit behavior without requiring workflow state or writing files. Factory Markdown SHALL differ only by the current checks summary. Hooks output and both commands’ `--json` output MUST remain byte-for-byte unchanged for the same snapshot.

#### Scenario: Standalone report
- **WHEN** an active change has no intake or evidence
- **THEN** both commands export the same snapshot without launching checks
- **AND** malformed input fails with no partial output

#### Scenario: Output compatibility
- **WHEN** both commands export the same snapshot with or without valid `--input`
- **THEN** their JSON bytes are identical including the final newline
- **AND** removing the summary line and its following blank line from Factory Markdown yields the unchanged hooks Markdown including all detailed sections

## ADDED Requirements

### Requirement: Factory current checks summary
Markdown from `factory report <name>` SHALL show exactly one line `Checks: N passed, N failed, N unavailable` as the first paragraph under `## Current checks`. It MUST count each resolved current check once by status, grouping PASS as passed, FAIL and TIMEOUT as failed, and SKIPPED, STALE and UNAVAILABLE as unavailable.

#### Scenario: Mixed checks
- **WHEN** the current checks contain one each of PASS, FAIL, TIMEOUT, SKIPPED, STALE and UNAVAILABLE
- **THEN** the line reads `Checks: 1 passed, 2 failed, 3 unavailable` before the unchanged six-row table
- **AND** the detailed check counts and historical session summary remain intact

#### Scenario: Empty checks
- **WHEN** the resolved checks array is empty
- **THEN** the line reads `Checks: 0 passed, 0 failed, 0 unavailable` before the existing message `_No verification checks are configured or recorded._`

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
