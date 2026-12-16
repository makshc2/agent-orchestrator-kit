## ADDED Requirements

### Requirement: Private read-only analysis operation
The Codex integration SHALL execute internal Strict analysis requests in fresh read-only sessions outside the ordinary role adapter contract. It MUST ask for a solution without plan writes or a review verdict.

#### Scenario: Isolated analysis
- **WHEN** a worker receives a validated internal analysis request
- **THEN** Codex runs read-only and receives no Architect writing instructions, peer proposals or review request

#### Scenario: Ordinary roles
- **WHEN** the external adapter receives a role request
- **THEN** Architect including synthesis and Implementer keep workspace-write, Reviewer keeps read-only and the existing error stdout rules apply

### Requirement: Usage for unusable Codex proposals
The private analysis operation SHALL preserve trustworthy completed-turn usage independently of proposal validity. It MUST NOT accept answer text as telemetry or forward an invalid proposal.

#### Scenario: Malformed proposal with telemetry
- **WHEN** a successful Codex turn reports five input and two output tokens for the approved model but the answer file is malformed
- **THEN** the worker records a failed analysis with seven tokens and the validated split for pricing, without proposal text or approval

#### Scenario: Untrusted telemetry
- **WHEN** the process fails or the completed turn or its model cannot be validated
- **THEN** no claimed meters from the proposal are credited and the result cannot enter synthesis
