## Purpose

Requirements for kit-factory-agent-orchestration, introduced by change add-factory-agent-orchestration. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Role execution
After Standard or Strict intake the conductor SHALL run a trusted local adapter in separate processes for Architect, Implementer and Reviewer. It MUST pass structured role context, require the existing reviewed workflow start before code work and stop at an explicit verification handoff. Reviewer identity MUST differ from the implementer's.

#### Scenario: Plan review
- **WHEN** Architect completes
- **THEN** pause for existing independent specification review before continuing

#### Scenario: Blocked start
- **WHEN** the plan cannot pass workflow start
- **THEN** no implementation agent runs

### Requirement: Bounded repair and usage
The conductor SHALL pass requested changes back to Implementer then seek fresh review within a fixed repair allowance. It MUST total reported tokens and cost, preserve unknowns and stop dispatch when a configured limit is reached or cannot be evaluated.

#### Scenario: Repair
- **WHEN** Reviewer requests changes and one repair remains
- **THEN** run Implementer with feedback and run Reviewer again before handoff

#### Scenario: Unknown capped usage
- **WHEN** an adapter returns unknown usage for a capped dimension
- **THEN** stop before another dispatch and expose the unknown total

### Requirement: Restart safety
The conductor SHALL checkpoint each launch before execution, retain completed progress and refuse automatic replay of uncertain work or continuation under changed run identity.

#### Scenario: Ambiguous completion
- **WHEN** a launch may have executed without a valid stored result
- **THEN** require inspection without repeating the operation

#### Scenario: Completed run
- **WHEN** the operator resumes an approved run
- **THEN** report its recorded verification handoff without relaunching agents
