## ADDED Requirements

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
