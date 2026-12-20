# Spec Delta

## MODIFIED Requirements

### Requirement: Independent review observations
Factory SHALL read prefixed LEARNING_V1 findings from a validated, independently identified Reviewer requesting changes only after successful accounting and durable acceptance, and MUST hold them as candidates in the private task checkpoint. A candidate MUST NOT reach the learning cache or any prompt before the user answers. It MUST preserve existing verdicts, binding checks, limits, phases, charges and reservation handling.

#### Scenario: Accepted independent reply
- **WHEN** a Reviewer distinct from the Implementer returns REQUEST CHANGES with valid prefixed lines, ordinary prose and malformed lines within the allowance
- **THEN** only the distinct valid patterns are held as candidates once the final checkpoint has been saved
- **AND** the learning cache is not written

#### Scenario: Last repair
- **WHEN** an otherwise acceptable independent REQUEST CHANGES exhausts only repairs
- **THEN** collection retains its findings in both the legacy blocked and task-budget budget paths without dispatching another call

#### Scenario: Insufficient acceptance
- **WHEN** the reply is usageOnly, lacks a valid verdict or identity, reuses the Implementer identity, overflows accounting, violates a meter or remains uncertain
- **THEN** there is no candidate even when repairs are exhausted or charges were saved

#### Scenario: Compatible summary
- **WHEN** a legacy adapter returns prose alone or a reviewer approves
- **THEN** the existing response handling continues with no finding

#### Scenario: Bounded candidates
- **WHEN** more than five distinct valid findings arrive during one task
- **THEN** the first five are kept, later ones are ignored and no error is shown

## ADDED Requirements

### Requirement: End-of-task learning questions
When a task reaches human review with held candidates, Factory SHALL list up to five of them in the run result and in status. The conductor SHALL ask the user, for each, whether to add it to this project's learning file and whether it is likely to recur in other tasks of this project. Only two yes answers record a candidate.

#### Scenario: Both yes
- **WHEN** the user answers yes and yes for a candidate
- **THEN** `learning answer` writes one observation to the project's private learning cache and removes the candidate

#### Scenario: Any other answer
- **WHEN** either answer for a candidate is no
- **THEN** the candidate is dropped and nothing is written

#### Scenario: No answer yet
- **WHEN** the user has not answered
- **THEN** the candidates stay pending, are shown again by status, are never written and never block the task

#### Scenario: Invalid answer
- **WHEN** an answer names an unknown candidate, repeats one or adds a field
- **THEN** the command refuses it and changes nothing

#### Scenario: No authority
- **WHEN** an answer is recorded
- **THEN** it confers no decision rights and the two-changes threshold and the protected decision stay as they are

### Requirement: Project-local learning
Learning MUST stay inside the project. Factory SHALL write candidates and recorded observations only under the project's private `.agents/factory/` directories, never to a user-level, global or other project location. It MUST NOT put a raw finding, candidate, cache entry or draft into any role prompt. Only confirmed knowledge for the role and path, at most three compact entries, may appear.

#### Scenario: Isolation
- **WHEN** a task holds candidates and answers are recorded while the home and configuration directories are empty
- **THEN** those directories stay empty

#### Scenario: Prompts
- **WHEN** a prompt is built after candidates exist
- **THEN** it contains no candidate text

#### Scenario: Another project
- **WHEN** another project of the same user runs a task
- **THEN** it reads none of these candidates or observations
