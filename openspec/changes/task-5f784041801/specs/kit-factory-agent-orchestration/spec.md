## MODIFIED Requirements

### Requirement: Automatic Tier 1 planning checks
For new Standard and Strict runs the conductor SHALL run the local Node gate-check --review NAME after each valid plan-writing Architect reply and automatically allow at most two additional Architect launches for actionable failures within budget. Private read-only analyses MUST NOT count as Architect replies or repairs.

#### Scenario: Recheck a repaired plan
- **WHEN** two checks fail with usable findings and the third passes
- **THEN** three Architect calls and three real checks precede the independent review pause

#### Scenario: Exhaustion
- **WHEN** the third check fails
- **THEN** planning stops without entering review or implementation

#### Scenario: Synthesis and repair
- **WHEN** three private analyses precede a synthesis whose plan needs one repair
- **THEN** the first Tier 1 check follows synthesis and the second follows the repair without repeating analysis

### Requirement: Independent approval boundary
The conductor SHALL run Tier 1 after every valid plan-writing Architect reply, including synthesis and repairs, before applying completion checks. Only a green check with passing completion checks SHALL end the invocation at independent specification review. Failed completion checks MUST persist a budget stop regardless of Tier 1 outcome. Code work SHALL remain subject to existing approved workflow start and plan identity checks on resume.

#### Scenario: Missing approval
- **WHEN** the operator resumes after green without an approved workflow start
- **THEN** no implementation agent runs

#### Scenario: Green plan with excess or unknown capped usage
- **WHEN** Architect exceeds the allowance or reports unknown usage on a capped meter and Tier 1 passes
- **THEN** the conductor persists budget instead of handing off to review and resume launches no agent

#### Scenario: Analysis alone
- **WHEN** the three read-only sessions finish before a valid synthesis reply
- **THEN** none triggers Tier 1, plan approval or implementation
