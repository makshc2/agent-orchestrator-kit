## MODIFIED Requirements

### Requirement: Full verification requires explicit invocation

Write events SHALL only invalidate full verification evidence and schedule explicitly configured scoped checks or owned synchronization. Only explicit hooks verify and explicit local Factory affected or module invocations MAY run verifier.test_command. Factory intermediate runs MUST use the same protected runner in transient mode, including full fallback. Completion refresh MUST hash inputs without running tests.

#### Scenario: Isolated edit
- **WHEN** one edit occurs with a full verifier.test_command configured and workflow policies enabled
- **THEN** no full-suite job or test process is started, even after the debounce expires
- **AND** a later explicit hooks verify executes that command under the shared lease

#### Scenario: Explicit local Factory check
- **WHEN** a developer explicitly requests affected or module after a reviewed start
- **THEN** the bound session uses the shared verification runner and worktree lease in transient mode for the selected subset or the configured full command when impact is uncertain

#### Scenario: Completion refresh
- **WHEN** completion refreshes stale evidence after an edit
- **THEN** it hashes inputs without invoking affected, module or the full suite

### Requirement: Workflow producers persist outcomes for local consumers

Scope, ordinary verification, completion, checks and sync SHALL persist bounded outcomes with identity for notifications. Transient local Factory affected and module MUST leave workflow-outcomes unchanged even on full fallback. End-event and worker consumers MUST use this transport without relying on prior-policy results. Audit metadata SHALL survive the existing sanitizer through allowed fields and bounded messages, with no raw output, commands or secrets.

#### Scenario: Real producer and consumer
- **WHEN** a checks worker fails and a scope tool.before is denied, followed by an end event
- **THEN** the consumer reads their worktree workflow-outcomes records, routes only matching identity and emits deduplicated sanitized local notices
- **AND** a worker finishing after the end event invokes the same guarded drain without requiring another event

#### Scenario: Metadata survives sanitization
- **WHEN** stale evidence, narrowed verification, recursion suppression or a sync conflict is reported
- **THEN** status, digest, durationMs, code, message and identity fields retain those meanings without introducing unsupported audit keys

#### Scenario: Modified Amp generation
- **WHEN** owned generation encounters a modified Amp wrapper or stale directory containing one
- **THEN** staging and ownership checks preserve it as a conflict before any generator overwrite or directory deletion

#### Scenario: Intermediate results stay local to the caller
- **WHEN** an explicit transient affected or module check runs a subset, falls back to full or returns a failure or skip
- **THEN** the caller receives its result and the worktree workflow-outcomes queue remains unchanged

#### Scenario: Ordinary verification notifications
- **WHEN** an ordinary hooks verify executes a configured command
- **THEN** it persists the bounded verification outcome for the existing local notification consumers
