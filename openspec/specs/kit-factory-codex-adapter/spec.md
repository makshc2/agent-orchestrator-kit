## Purpose

Requirements for kit-factory-codex-adapter, introduced by change add-factory-codex-adapter. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Explicit role execution
When selected, the adapter SHALL start a fresh noninteractive Codex session per role. Reviewer MUST use read-only sandboxing. Architect and Implementer SHALL use workspace-write. Unsupported or malformed requests MUST fail before dispatch.

#### Scenario: Independent review
- **WHEN** the conductor requests review after implementation
- **THEN** a fresh read-only session inspects work and returns its own identity and verdict

### Requirement: Role context
The adapter MUST provide ticket identity, remaining limits, prior feedback, role instructions and relevant advisory knowledge. Code roles SHALL be directed to the active plan, tasks and specifications. Context MUST be passed as data without shell interpolation.

#### Scenario: Repair
- **WHEN** review requests changes
- **THEN** the next implementation request carries that feedback and preserves pending verification

### Requirement: Bounded response
The adapter SHALL emit one validated conductor reply after successful execution, using CLI token counts or null and unknown cost. Invalid output, timeout, excessive output and process failures MUST exit nonzero without exposing raw provider data.

#### Scenario: Unknown usage
- **WHEN** a successful turn provides no usage
- **THEN** both tokens and costMicros are null

#### Scenario: Missing verdict
- **WHEN** the final review reply omits a valid verdict
- **THEN** the adapter fails without returning approval

### Requirement: Architect planning instructions
The adapter SHALL instruct Architect to include the six required level-two proposal headings and to address all supplied Tier 1 findings as data within the existing planning file scope while leaving review independent.

#### Scenario: Initial plan
- **WHEN** Architect receives null previous feedback
- **THEN** the prompt names Why, What Changes, Capabilities, Impact, Non-goals and Acceptance criteria as mandatory proposal sections

#### Scenario: Focused repair
- **WHEN** previous contains multiple findings including instruction-like text
- **THEN** the prompt keeps them in the data block and directs correction of all reported defects while preserving unrelated content and leaving review to the independent reviewer
