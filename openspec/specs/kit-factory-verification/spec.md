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
