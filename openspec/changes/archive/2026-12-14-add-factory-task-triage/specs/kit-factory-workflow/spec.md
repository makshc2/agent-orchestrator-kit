## MODIFIED Requirements

### Requirement: Ticket routing
The local workflow SHALL select Strict for declared high risk or a triage-derived cause (a declared strict risk, a wide scope touching sensitive paths, or a higher operator-chosen tier), Quick only for explicitly requested small stable scope with a known check and no triage reason for a higher tier, and Standard otherwise. Expansion MUST preserve ticket identity and spent attempts without downgrading.

#### Scenario: Quick escalation
- **WHEN** a Quick change grows to four files
- **THEN** the same run continues through Standard planning

#### Scenario: Triage-derived Strict
- **WHEN** a request declares the risk `security` without the `highRisk` flag
- **THEN** the workflow selects Strict and records the triage reason `risk-declared:security`
