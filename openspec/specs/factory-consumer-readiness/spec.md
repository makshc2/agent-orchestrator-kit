## Purpose

Requirements for factory-consumer-readiness, introduced by change verify-factory-consumer-readiness. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Reproducible installed pilot
The runbook SHALL give exact offline commands and sanitized observations for a packed npm installation and kit update in disposable independent clones of both pinned consumers.

#### Scenario: Replaying the pilot
- **WHEN** an operator follows the guide from the two documented bases
- **THEN** the guide identifies the package, resolved CLI, consumer root, install and update outcomes and cleanup steps without touching original hooks or consumers, loading credentials or contacting services

#### Scenario: A prerequisite fails
- **WHEN** an operation cannot run
- **THEN** the report identifies the blocker and dependent checks and preserves independent observations

### Requirement: Commit gate evidence
The report SHALL distinguish initial hook wiring from observed commit behavior under controlled review settings in each clone.

#### Scenario: Equivalent staged source edits
- **WHEN** Git attempts commits with mandatory review missing, mandatory review approved and review disabled without approval
- **THEN** the report compares exit codes and HEAD movement with expected rejection, acceptance and acceptance and identifies the reason for rejection

### Requirement: Client configuration evidence
The report SHALL show skill health before and after sync and static MCP configuration by consumer and client.

#### Scenario: Offline clients
- **WHEN** the operator inspects Cursor, Claude Code, Amp and Codex
- **THEN** the matrix identifies skill artifacts, origin-based GitHub or GitLab selection and launcher availability while leaving live service behavior unverified

### Requirement: Decision recovery
The report SHALL distinguish Git recovery of decisions from Memory mirroring in each consumer.

#### Scenario: No live mirror
- **WHEN** a tracked decision is read from a commit
- **THEN** the report records recovery separately from any available mirror evidence and explicitly identifies gaps

### Requirement: Runtime evidence
The report SHALL compare local handoff with a cloud simulation using only a temporary local bare remote for each consumer.

#### Scenario: Runtime and branch state
- **WHEN** the operator checks dirty local, dirty cloud, committed unpublished cloud and synchronized clean cloud artifacts
- **THEN** recorded runtime, diagnostics and exit codes are compared with expected local warning and success, two cloud failures and cloud success with upstream matching HEAD

### Requirement: Phase 4 recommendation
The report SHALL relate the two projects' phase evidence and installed Factory delivery limits to the roadmap decision.

#### Scenario: Incomplete delivery
- **WHEN** installed start, verification, reporting or resume cannot target the consumer root
- **THEN** the report identifies affected operations and remaining prerequisites without substituting a source adapter or authorizing Phase 4

### Requirement: Single-project pilot before a release decision

The kit SHALL document how to try one authorized real task in a separate project with a local unpublished tarball. The plan MUST order preparation, the future trial, user assessment and only then a release decision. The procedure MUST distinguish actual evidence, examples, unknowns and blockers.

#### Scenario: Preparing a trial
- **WHEN** an operator follows the guide
- **THEN** they can identify the local package and installed CLI, check the trusted project and verification command, preview limits, reserve Reviewer capacity, follow the approved route and capture sanitized verification, spend, comparison and recovery evidence

#### Scenario: Incomplete evidence
- **WHEN** a call is uncertain, a cap is exhausted, a check fails or cost or parity evidence is absent
- **THEN** the guide specifies safe stops or explicit gaps, explains between-call enforcement and unknown usage or costs, and leaves evaluation to the user
- **AND** preparation alone claims no completed real trial or release authorization
