## ADDED Requirements

### Requirement: Role limits and review reserve

The conductor SHALL bind optional cumulative roles and reviewerReserve limits for tokens and costMicros. It SHALL reject malformed or infeasible reserves before dispatch and send the minimum applicable positive role and global balance, protecting unspent reserve from all non-review calls. Exhausted applicable balances MUST prevent dispatch.

#### Scenario: Review spends part of its share

- **WHEN** a global token cap of 100 reserves 30 and Reviewer spends 10 after 50 other tokens
- **THEN** Implementer can receive at most 20 on repair and Reviewer may use the remaining global balance subject to its own cap

#### Scenario: Planning repair

- **WHEN** Architect spends its role balance and Tier 1 requests repair
- **THEN** no repair launches and the budget stop persists

### Requirement: Completion checks

The conductor MUST charge actual usage before accepting a result. Exceeding the dispatched allowance or reporting unknown usage for a capped dispatch meter SHALL persist a budget stop even on final approval. Exact consumption MAY finish a role.

#### Scenario: Final reply

- **WHEN** Reviewer approves with unknown capped cost
- **THEN** the conductor stops at budget without advancing to verification

#### Scenario: Exact allowance

- **WHEN** Implementer consumes exactly its own token cap with global review capacity left
- **THEN** Reviewer can still launch

### Requirement: Durable role report

New runs SHALL record attempts per role at reservation and aggregate valid usage by role across planning and code retries. Public checkpoint reports MUST show counts and totals without private context, preserve unknowns, distinguish uncertain calls, and keep legacy runs readable without fabricated breakdowns.

#### Scenario: Interrupted repair

- **WHEN** a repair launch fails without a valid reply
- **THEN** resume reports uncertainty and the attempt without automatic replay

#### Scenario: Unknown price

- **WHEN** valid replies omit a known price by returning null and only tokens are capped
- **THEN** token accounting continues and the affected cost totals remain null

## MODIFIED Requirements

### Requirement: Independent approval boundary
The conductor SHALL run Tier 1 after every valid Architect reply before applying completion checks. A green planning check MUST end the current invocation at independent specification review only when completion checks pass. Failed completion checks MUST persist a budget stop regardless of Tier 1 outcome. Code work SHALL remain subject to existing approved workflow start and plan identity checks on resume.

#### Scenario: Missing approval
- **WHEN** the operator resumes after green without an approved workflow start
- **THEN** no implementation agent runs

#### Scenario: Green plan with excess or unknown capped usage
- **WHEN** Architect exceeds the allowance or reports unknown usage on a capped meter and Tier 1 passes
- **THEN** the conductor persists budget instead of handing off to review and resume launches no agent
