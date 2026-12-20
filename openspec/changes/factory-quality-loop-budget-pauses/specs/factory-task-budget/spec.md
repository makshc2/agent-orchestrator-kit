# Spec Delta

## ADDED Requirements

### Requirement: Resumable ceiling pause
When the next paid call does not fit the USD ceiling, or a reply other than a final approval has overrun it, Factory SHALL pause a new automatic prompt task instead of ending it. The pause MUST keep the checkpoint, the pending findings and the exact resume point, make no call, and be repeatable any number of times. Login failures, holds, changed bindings and uncertain calls keep their own stops.

#### Scenario: Unaffordable round
- **WHEN** the Reviewer requests changes and the remaining ceiling is below the price of one fix and re-review round
- **THEN** the task pauses in phase budget before the Implementer call and the findings stay saved

#### Scenario: Failed verification
- **WHEN** full verification fails and the remaining ceiling is below the price of one fix and re-review round
- **THEN** the task pauses in phase budget before the Implementer call with the failure text kept

#### Scenario: Overrun reply
- **WHEN** a call whose reply is not a final approval costs more than the remaining ceiling
- **THEN** its reply is recorded and used, the next step is saved as the resume point and no further call is made

#### Scenario: Plan stage
- **WHEN** the ceiling is reached between plan repairs or plan reviews
- **THEN** the pause keeps the pending findings and resumes at the same plan step

#### Scenario: Earlier task
- **WHEN** a task started by an earlier release stops at its ceiling
- **THEN** it keeps its terminal budget stop and no pause is created

#### Scenario: Safety stops
- **WHEN** a login fails, a hold is set, a binding changes or a call outcome is uncertain
- **THEN** the existing stop applies and a ceiling raise cannot lift it

### Requirement: Pause report
A pause SHALL report, in the task language, the amount spent, the ceiling, the remaining balance, the price of one round, a rough estimate of what is still needed, a suggested ceiling with the recommended raise and the exact command that continues the task. The report MUST appear in the run result and in status and MUST mark an operator decision as required.

#### Scenario: Known round price
- **WHEN** the last Implementer and Reviewer charges are recorded
- **THEN** one round is their sum, the rough need is two rounds and the suggested ceiling is spent plus that need, rounded up to a whole dollar and above the current ceiling

#### Scenario: No price basis
- **WHEN** no round price is known
- **THEN** the report says so and suggests doubling the ceiling

#### Scenario: Restored chat
- **WHEN** the chat is restored while the task is paused
- **THEN** status returns the same report so the question can be asked again

### Requirement: Explicit ceiling raise
`factory prompt --continue NAME --raise-ceiling USD|unlimited` SHALL raise the ceiling of a paused task only, to an amount above the amount spent and above the current ceiling. It MUST record the raise in the checkpoint without changing the approved original limits and continue from the saved resume point in the same command without repeating a paid call.

#### Scenario: Raise and continue
- **WHEN** the user approves a suggested ceiling
- **THEN** one command records the raise and the loop continues from the saved step

#### Scenario: Repeated pauses
- **WHEN** the raised ceiling is reached again
- **THEN** the task pauses again and each raise needs its own approval

#### Scenario: Refused raise
- **WHEN** the task is not paused, is held, has an unknown spend, or the amount is not above the current ceiling or does not exceed the amount spent
- **THEN** the command changes nothing and says why with a refusal code

#### Scenario: Raise too small
- **WHEN** the raised ceiling still leaves less than one round
- **THEN** the raise is recorded and the task pauses again without a call, with updated numbers

#### Scenario: Replay
- **WHEN** a checkpoint with raises is loaded
- **THEN** every raise is checked against the recorded charges and an inconsistent checkpoint is refused

### Requirement: Unlimited ceiling
The user SHALL be able to choose `unlimited` as the ceiling of one task, as the user default with `factory ceiling unlimited`, or as a raise. An unlimited task MUST have no spending stop and no forecast pause; an unknown cost still pauses it. The preview MUST say that no limit applies and that notices appear at $25, $50 and $100.

#### Scenario: Task without a ceiling
- **WHEN** the answer is `ceilingUsd` `unlimited`
- **THEN** the preview and the status show no ceiling and no remaining balance and the task never pauses for spending

#### Scenario: User default
- **WHEN** `factory ceiling unlimited` runs
- **THEN** new tasks default to unlimited until `factory ceiling` sets a number again

#### Scenario: Raise to unlimited
- **WHEN** a paused task is raised to unlimited
- **THEN** it continues and a task that is already unlimited refuses another raise

#### Scenario: Loop protection stays
- **WHEN** an unlimited task resubmits rejected code
- **THEN** the no-progress stop applies as for a capped task

### Requirement: Cumulative spend notices
Factory SHALL notify once each time the cumulative spend of an unlimited task first reaches $25, $50 and $100. A notice MUST appear in the progress stream, the run result and status, MUST be saved so that it is never repeated, and MUST NOT pause or stop the task.

#### Scenario: Threshold crossed
- **WHEN** the spend of an unlimited task goes from $24 to $27
- **THEN** one notice for $25 is shown and the task continues

#### Scenario: No repeat
- **WHEN** the task is continued after a notice
- **THEN** the same threshold is not announced again

#### Scenario: Capped task
- **WHEN** a task has a numeric ceiling
- **THEN** no spend notice is produced

### Requirement: Unmeasured cost pause
When the cost of a call other than a final approval is unknown or cannot be measured, Factory SHALL pause a capped or unlimited task before another call and ask the operator. The task MUST continue only after the operator states the approximate USD cost of that call. It is stored as an operator estimate and shown as one.

#### Scenario: Unreported price
- **WHEN** a reply that is not a final approval has no cost
- **THEN** the task pauses with the reason unknown-cost and the report names the `--unmeasured-cost` option

#### Scenario: Operator estimate
- **WHEN** the operator states 0.80 for that call
- **THEN** the spend includes 0.80 for it, status marks the total as including an operator estimate and the task continues

#### Scenario: Unsupported schedule
- **WHEN** the task uses a Codex phase schedule or the Strict three-way analysis
- **THEN** the stop stays a terminal budget stop, also for a final approval, and the message says why

### Requirement: Recommended ceiling in the preview
The preview SHALL show a recommended ceiling beside the forecast: the forecast with two more repair rounds, rounded up to a whole dollar. It MUST NOT block the launch, change the confirmed ceiling or act as a limit.

#### Scenario: Recommendation shown
- **WHEN** a Standard task is previewed
- **THEN** the preview shows the forecast, the confirmed ceiling and the recommended ceiling in USD

#### Scenario: Below the recommendation
- **WHEN** the user confirms a ceiling below the recommendation
- **THEN** the task starts and may pause later
