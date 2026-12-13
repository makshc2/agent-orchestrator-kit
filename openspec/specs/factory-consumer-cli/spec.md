## Purpose

Requirements for factory-consumer-cli, introduced by change add-factory-consumer-cli. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Installed workflow commands
The npm package SHALL expose `npx agent-orchestrator-kit factory` with `intake NAME FILE`, `start NAME`, `verify NAME [--reviewed]`, `resume NAME` and `report NAME [--json] [--input FILE]`. Direct Factory scripts MUST remain compatible.

#### Scenario: Offline consumer
- **WHEN** a consumer without kit sources installs a packed kit and requests Factory help
- **THEN** all five operations are discoverable and runnable from that installation

#### Scenario: Invalid invocation
- **WHEN** an operator supplies an unsafe change name or an unsupported flag
- **THEN** the command fails nonzero without launching checks

### Requirement: Consumer execution context
Every operation SHALL use the exact invocation directory for project files, relative inputs, state, gates, checks and evidence. Nested kit invocations MUST use the installed package entrypoint throughout.

#### Scenario: Independent project
- **WHEN** a project has its own unrelated bin/agent-orchestrator.js
- **THEN** start, verify and resume use only the installed kit to gate, bind, verify and read current checks against that project

### Requirement: Private state
The installed workflow MUST keep private Factory records under the consumer's Git-ignored .agents/factory/ while preserving existing ignore rules.

#### Scenario: New consumer
- **WHEN** intake and start create checkpoints and run records
- **THEN** Git ignores both and the package directory remains unchanged

### Requirement: Workflow compatibility
The CLI SHALL preserve routing, review gates, bounded attempts, task completion and freshness rules, returning workflow JSON with actionable next steps and nonzero exit on failure.

#### Scenario: Routing and review
- **WHEN** intake selects Quick
- **THEN** the next action delegates to /opsx:quick
- **WHEN** Standard or Strict lacks an approved review
- **THEN** start fails
- **WHEN** a reviewed Strict run requests new verification without --reviewed
- **THEN** it fails before spending an attempt

#### Scenario: Retry
- **WHEN** verification fails with budget remaining and the operator resumes
- **THEN** the retry guidance includes the installed Factory verify command with the required review flag for Strict
- **AND** exhaustion prevents further launches

#### Scenario: Evidence changes
- **WHEN** all tasks are complete with current full passing evidence
- **THEN** resume offers human PR review
- **WHEN** a source edit invalidates that evidence
- **THEN** resume withdraws readiness without running tests

### Requirement: Read-only report
Factory report SHALL match hooks report --change NAME in Markdown, JSON, optional input validation and exit behavior without requiring workflow state or writing files.

#### Scenario: Standalone report
- **WHEN** an active change has no intake or evidence
- **THEN** both commands export the same snapshot without launching checks
- **AND** malformed input fails with no partial output
