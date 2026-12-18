## Purpose

Requirements for kit-factory-workflow, introduced by change add-factory-workflow. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Ticket routing
The local workflow SHALL select Strict for declared high risk or a triage-derived cause (a declared strict risk, a wide scope touching sensitive paths, or a higher operator-chosen tier), Quick only for explicitly requested small stable scope with a known check and no triage reason for a higher tier, and Standard otherwise. Expansion MUST preserve ticket identity and spent attempts without downgrading.

#### Scenario: Quick escalation
- **WHEN** a Quick change grows to four files
- **THEN** the same run continues through Standard planning

#### Scenario: Triage-derived Strict
- **WHEN** a request declares the risk `security` without the `highRisk` flag
- **THEN** the workflow selects Strict and records the triage reason `risk-declared:security`

### Requirement: Reviewed progression
The workflow MUST describe the next semantic action and use factory start and verify for Standard and Strict. Strict SHALL additionally require explicit independent review acknowledgement. Quick SHALL delegate to existing Quick. Only current full successful evidence and completed tasks SHALL permit a human PR handoff. No external actions are allowed.

#### Scenario: Quick success
- **WHEN** Quick finishes all tasks with current full PASS evidence
- **THEN** the workflow directs the operator to human PR review without rerunning tests

#### Scenario: Failed verification
- **WHEN** a reviewed Standard run fails verification
- **THEN** no PR handoff is offered

### Requirement: Bounded recovery
The workflow MUST persist local checkpoints, reserve verification attempts before execution and refuse additional launches beyond budget. Resume SHALL check freshness without repeating completed operations or launching tests.

#### Scenario: Interrupted execution
- **WHEN** the process stops after reserving an attempt
- **THEN** resume reconciles matching successful evidence or directs the operator to inspect the incomplete run

#### Scenario: Stale completion
- **WHEN** a completed run loses current evidence
- **THEN** resume withdraws PR readiness

#### Scenario: Finished run read after a commit or from another shell
- **WHEN** a completed run waiting for human review is read or resumed after its files were staged or committed, or from another terminal or toolchain, and the approved plan and the project file content are unchanged
- **THEN** status and resume keep it ready for human review
