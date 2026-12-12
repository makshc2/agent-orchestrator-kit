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

### Requirement: Automatic Tier 1 planning checks
For new Standard and Strict runs the conductor SHALL run the local Node gate-check --review NAME after each valid Architect reply and automatically allow at most two additional Architect launches for actionable failures within budget.

#### Scenario: Recheck a repaired plan
- **WHEN** two checks fail with usable findings and the third passes
- **THEN** three Architect calls and three real checks precede the independent review pause

#### Scenario: Exhaustion
- **WHEN** the third check fails
- **THEN** planning stops without entering review or implementation

### Requirement: Private and complete planning feedback
The conductor MUST pass every actionable error from the latest failed check together as inert previous data within 4096 characters, exclude unrelated warnings and keep raw logs out of CLI output and persisted state. It MUST stop when reliable complete feedback is unavailable.

#### Scenario: Multiple errors
- **WHEN** the gate reports task and proposal errors alongside informational warnings
- **THEN** the next Architect receives both errors without warnings or earlier feedback

#### Scenario: Unusable result
- **WHEN** the gate cannot run, times out, returns inconsistent or empty failure data or exceeds capture or feedback bounds
- **THEN** the conductor blocks privately without dispatching a partial repair or advancing to review

### Requirement: Planning accounting and restart safety
The conductor SHALL charge all valid planning replies to shared token and cost totals, enforce existing caps before dispatch and persist a separate planning repair count without consuming code repairs. It MUST preserve existing checkpoints and prevent automatic replay.

#### Scenario: Budget stop
- **WHEN** an initial or repair reply reaches a cap or makes a capped total unknown and Tier 1 fails
- **THEN** usage includes that reply and no further launch occurs

#### Scenario: Independent allowances
- **WHEN** planning succeeds after two retries
- **THEN** the saved planning repair count is two and the full configured code repair allowance remains

#### Scenario: Resume
- **WHEN** an interrupted reservation, terminal planning stop or legacy checkpoint without a planning counter is loaded
- **THEN** the recorded phase and binding protections apply without rerunning Architect

### Requirement: Independent approval boundary
A green planning check MUST end the current invocation at independent specification review. Code work SHALL remain subject to existing approved workflow start and plan identity checks on resume.

#### Scenario: Missing approval
- **WHEN** the operator resumes after green without an approved workflow start
- **THEN** no implementation agent runs
