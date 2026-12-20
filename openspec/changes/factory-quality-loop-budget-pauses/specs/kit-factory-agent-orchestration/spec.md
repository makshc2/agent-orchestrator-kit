# Spec Delta

## MODIFIED Requirements

### Requirement: Completion checks
The conductor MUST charge actual usage before accepting a result. Exceeding the dispatched allowance or reporting unknown usage for a capped dispatch meter SHALL persist a budget stop even on final approval. Exact consumption MAY finish a role. Exception: a final Reviewer approval in a new automatic prompt task is accepted when its cost overran the USD ceiling or is unknown, and verification follows; an unknown cost under a Codex phase schedule keeps the stop.

#### Scenario: Final reply
- **WHEN** Reviewer approves with unknown capped cost
- **THEN** the conductor stops at budget without advancing to verification

#### Scenario: Exact allowance
- **WHEN** Implementer consumes exactly its own token cap with global review capacity left
- **THEN** Reviewer can still launch

#### Scenario: Approving overrun in a new automatic task
- **WHEN** the independent Reviewer of a new automatic prompt task approves and the reply costs more than the remaining ceiling
- **THEN** the reply is charged in full, the approval is accepted and no pause is made
- **AND** verification runs without a model call and the result and status show the spent amount above the ceiling with a remaining balance of 0

#### Scenario: Approving reply without cost in a new automatic task
- **WHEN** the independent Reviewer of a new automatic prompt task approves and the reply reports no cost
- **THEN** the approval is accepted and no pause report and no operator action is produced
- **AND** the result and status show the spent amount as unknown and the task goes on to verification and human review

#### Scenario: Approving reply without cost under a Codex schedule
- **WHEN** the same reply arrives in a task that uses a Codex phase schedule
- **THEN** the terminal budget stop applies and the approval is not accepted

#### Scenario: Reply that is not an approval
- **WHEN** the Reviewer of a new automatic prompt task requests changes and the reply overran the ceiling or has no cost
- **THEN** the pause of the factory-task-budget capability applies and no further call is made

### Requirement: Bounded repair and usage
The conductor SHALL pass requested changes back to Implementer then seek fresh review within a repair allowance: fixed for a direct run and for a task started by an earlier release, bounded only by the budget for a new automatic prompt task. It MUST total reported tokens and cost, preserve unknowns and stop dispatch when a configured limit is reached or cannot be evaluated.

#### Scenario: Repair
- **WHEN** Reviewer requests changes and one repair remains
- **THEN** run Implementer with feedback and run Reviewer again before handoff

#### Scenario: Unknown capped usage
- **WHEN** an adapter returns unknown usage for a capped dimension
- **THEN** stop before another dispatch and expose the unknown total

#### Scenario: Automatic prompt task
- **WHEN** the Reviewer of a new automatic prompt task requests changes after more rounds than the forecast and the ceiling still covers the next round
- **THEN** the conductor runs Implementer and Reviewer again and no count of rounds stops the task

## ADDED Requirements

### Requirement: Budget-only automatic cycle
A new automatic prompt task SHALL have no fixed count of repairs, completion passes, plan repairs, retries after an unusable review reply or failed full verifications, and its USD ceiling is its only spending limit. The repairs and verify answers MUST only size the forecast. This replaces the fixed allowances of earlier requirements for such tasks. The stops named in the other requirements remain.

#### Scenario: Rounds beyond the forecast
- **WHEN** the forecast is one repair and the Reviewer asks for changes in five consecutive rounds whose price fits the ceiling
- **THEN** all five repair rounds run and the task ends only by approval, a pause or a no-progress stop

#### Scenario: Plan repairs
- **WHEN** plan checks or plan reviews ask for changes more than six times and the plan changes each time
- **THEN** the Architect revises the plan again while the ceiling holds

#### Scenario: Forecast only
- **WHEN** the user answers repairs 0 or 3 and verify 2 for a new Standard or Strict task
- **THEN** the preview and the status present the repairs number as a forecast of at least one round and the verify number as a forecast, and neither value stops a later round

#### Scenario: Projection
- **WHEN** the Codex retry projection is computed for a budget-only task
- **THEN** it prices the forecast repair rounds and two plan corrections and is never shown or used as a limit

#### Scenario: Earlier tasks and direct runs
- **WHEN** a task started by an earlier release or a direct run continues
- **THEN** its stored fixed allowances and its stops apply unchanged
- **AND** the review and repair wording, the whole-line handoff and the holding of review findings as candidates apply to it as to every run, and the findings of a direct run stay in its checkpoint, shown by status, until `learning answer` records or drops them

### Requirement: Verification without an attempt count
A new automatic prompt task SHALL NOT end as `exhausted` because its full verification attempts reached the `verify` forecast. A failed full verification MUST go back through the paid Implementer and Reviewer rounds, which the USD ceiling pauses or bounds, and an approved result MUST verify again. Direct runs and tasks started by an earlier release keep their numeric attempts and the `exhausted` stop.

#### Scenario: Attempts beyond the forecast
- **WHEN** the verify forecast is 2 and the full verification of a new automatic task fails a third time with a different failing check
- **THEN** the Implementer repairs again, the Reviewer approves and verification runs again, and the task never ends as exhausted

#### Scenario: Ceiling still bounds the loop
- **WHEN** a failed verification needs a repair round that does not fit the ceiling
- **THEN** the task pauses before the Implementer call as the factory-task-budget capability requires

#### Scenario: Earlier task
- **WHEN** a direct run or a task from an earlier release has used its verify attempts
- **THEN** it ends as exhausted as before and its workflow state is unchanged

### Requirement: No-progress stop
The conductor SHALL stop an automatic task that repeats work instead of improving it, as `stalled` and without a paid call: code already rejected with the same open tasks, an Architect repair that leaves the plan unchanged, or three consecutive failed full verifications with the same failing checks. Unusable review replies stop as the scenarios below state.

#### Scenario: Rejected code resubmitted
- **WHEN** the Implementer returns code identical to a revision the Reviewer already rejected, with the same open tasks
- **THEN** the task stops as stalled without another review call

#### Scenario: Plan unchanged
- **WHEN** an Architect repair leaves proposal, design, specs and tasks identical to the revision that was sent back
- **THEN** the task stops in planning-blocked as stalled without a plan review call

#### Scenario: Same verification failure
- **WHEN** three consecutive full verifications of a new automatic task fail with the same failing checks, with repaired code in between
- **THEN** the task stops as stalled without another paid call and keeps the failure text for the operator
- **AND** a different failing check in between restarts the count

#### Scenario: Unusable replies
- **WHEN** a code review reply for the same code revision is unusable twice
- **THEN** the task stops as blocked with that reply reason and the checkpoint rests at the Reviewer
- **AND** an earlier unusable reply for another revision does not count and each continue makes one new Reviewer call

#### Scenario: Unusable plan review
- **WHEN** a plan review reply for the same plan revision is unusable twice
- **THEN** the task stops in planning-blocked with that reply reason
- **AND** a continue without a plan change makes no further plan review call and returns the blocked result 'Check plan revision'

#### Scenario: Manual continuation
- **WHEN** the operator edits the work and continues a stalled task
- **THEN** the guard compares against the new revision, the verification failure count starts again and the next round is allowed

### Requirement: Complete findings and one-pass repair
Each code review SHALL list all findings of its round, most serious first and merged by cause, within the reply limit. The Implementer SHALL address every finding in one pass and run the focused tests before the next review. The conductor MUST hand findings over whole, never cut inside one, and say how many did not fit.

#### Scenario: Review instructions
- **WHEN** a Reviewer prompt is built for a code review
- **THEN** it requires every finding of the round in one reply and no finding held back for a later round

#### Scenario: Repair instructions
- **WHEN** an Implementer prompt is built
- **THEN** it requires addressing each finding, running the focused tests and naming any finding left unfixed

#### Scenario: Findings that do not fit
- **WHEN** the findings and the context exceed the 4096 character handoff limit
- **THEN** whole lines are kept in order and a closing line counts the omitted ones

#### Scenario: Bookkeeping lines
- **WHEN** a review summary contains LEARNING_V1 lines
- **THEN** the Implementer handoff omits them
