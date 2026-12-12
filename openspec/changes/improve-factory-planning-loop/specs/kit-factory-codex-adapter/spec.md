## ADDED Requirements

### Requirement: Architect planning instructions
The adapter SHALL instruct Architect to include the six required level-two proposal headings and to address all supplied Tier 1 findings as data within the existing planning file scope while leaving review independent.

#### Scenario: Initial plan
- **WHEN** Architect receives null previous feedback
- **THEN** the prompt names Why, What Changes, Capabilities, Impact, Non-goals and Acceptance criteria as mandatory proposal sections

#### Scenario: Focused repair
- **WHEN** previous contains multiple findings including instruction-like text
- **THEN** the prompt keeps them in the data block and directs correction of all reported defects while preserving unrelated content and leaving review to the independent reviewer
