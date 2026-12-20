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

### Requirement: Restart safety
The conductor SHALL checkpoint each launch before execution, retain completed progress and refuse automatic replay of uncertain work or continuation under changed run identity.

#### Scenario: Ambiguous completion
- **WHEN** a launch may have executed without a valid stored result
- **THEN** require inspection without repeating the operation

#### Scenario: Completed run
- **WHEN** the operator resumes an approved run
- **THEN** report its recorded verification handoff without relaunching agents

### Requirement: Automatic Tier 1 planning checks
For new Standard and Strict runs the conductor SHALL run the local Node gate-check --review NAME after each valid plan-writing Architect reply. Within budget it SHALL send the plan back to the Architect after each actionable failure and after each independent plan review that requests changes: at most six times in the automatic prompt cycle and at most twice in a direct run. Private read-only analyses MUST NOT count as Architect replies or repairs.

#### Scenario: Recheck a repaired plan
- **WHEN** two checks fail with usable findings and the third passes
- **THEN** three Architect calls and three real checks precede the independent review pause

#### Scenario: Revision after review
- **WHEN** in the automatic cycle three independent plan reviews in a row request changes and the fourth approves
- **THEN** the Architect revises the plan after each of the three and the run goes on to implementation without stopping

#### Scenario: Exhaustion
- **WHEN** the check after the last allowed repair fails
- **THEN** planning stops without entering review or implementation

#### Scenario: Synthesis and repair
- **WHEN** three private analyses precede a synthesis whose plan needs one repair
- **THEN** the first Tier 1 check follows synthesis and the second follows the repair without repeating analysis

### Requirement: Private and complete planning feedback
The conductor MUST pass every actionable error from the latest failed check, including each OpenSpec validation issue with its file, as inert previous data within 4096 characters, exclude unrelated warnings and keep raw logs out of CLI output and persisted state. Findings that do not fit MUST be counted, not cut, and are reported by the check after the repair. It MUST stop when the check result cannot be trusted.

#### Scenario: Multiple errors
- **WHEN** the gate reports task and proposal errors alongside informational warnings
- **THEN** the next Architect receives both errors without warnings or earlier feedback

#### Scenario: Validation details
- **WHEN** strict OpenSpec validation fails because a MODIFIED requirement drops scenarios of the main spec
- **THEN** the next Architect receives a line naming the delta file, the requirement and each dropped scenario

#### Scenario: Long report
- **WHEN** the findings together exceed 4096 characters
- **THEN** the Architect receives whole findings in order and the number of findings left out

#### Scenario: Unusable result
- **WHEN** the gate cannot run, times out, returns inconsistent or empty failure data or exceeds capture bounds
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

#### Scenario: Plan fixed by hand
- **WHEN** a plan that failed its check after the last repair is fixed by hand and the run is continued
- **THEN** the check runs again without a model call, a passing plan goes on to its independent review under the same ceiling and a failing plan stays stopped without charges

#### Scenario: Plan edited after its check
- **WHEN** plan files change after their last passing check, during a pause or during the plan review
- **THEN** the conductor checks them again before the review, reviews a passing plan as edited and returns a failing plan to the Architect while a repair is left

#### Scenario: Code edited during review
- **WHEN** the code changes while it is reviewed and the plan is unchanged
- **THEN** that review counts as a failed review and the current code is checked and reviewed once more in the same round

### Requirement: Independent approval boundary
The conductor SHALL run Tier 1 after every valid plan-writing Architect reply, including synthesis and repairs, before applying completion checks. Only a green check with passing completion checks SHALL end the invocation at independent specification review. Failed completion checks MUST persist a budget stop regardless of Tier 1 outcome. Code work SHALL remain subject to existing approved workflow start and plan identity checks on resume.

#### Scenario: Missing approval
- **WHEN** the operator resumes after green without an approved workflow start
- **THEN** no implementation agent runs

#### Scenario: Green plan with excess or unknown capped usage
- **WHEN** Architect exceeds the allowance or reports unknown usage on a capped meter and Tier 1 passes
- **THEN** the conductor persists budget instead of handing off to review and resume launches no agent

#### Scenario: Analysis alone
- **WHEN** the three read-only sessions finish before a valid synthesis reply
- **THEN** none triggers Tier 1, plan approval or implementation

### Requirement: Role limits and review reserve

The conductor SHALL bind optional cumulative roles and reviewerReserve limits for tokens and costMicros. It SHALL reject malformed or infeasible reserves before dispatch and send the minimum applicable positive role and global balance, protecting unspent reserve from all non-review calls. Exhausted applicable balances MUST prevent dispatch.

#### Scenario: Review spends part of its share

- **WHEN** a global token cap of 100 reserves 30 and Reviewer spends 10 after 50 other tokens
- **THEN** Implementer can receive at most 20 on repair and Reviewer may use the remaining global balance subject to its own cap

#### Scenario: Planning repair

- **WHEN** Architect spends its role balance and Tier 1 requests repair
- **THEN** no repair launches and the budget stop persists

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

### Requirement: Durable role report

New runs SHALL record attempts per role at reservation and aggregate valid usage by role across planning and code retries. Public checkpoint reports MUST show counts and totals without private context, preserve unknowns, distinguish uncertain calls, and keep legacy runs readable without fabricated breakdowns.

#### Scenario: Interrupted repair

- **WHEN** a repair launch fails without a valid reply
- **THEN** resume reports uncertainty and the attempt without automatic replay

#### Scenario: Unknown price

- **WHEN** valid replies omit a known price by returning null and only tokens are capped
- **THEN** token accounting continues and the affected cost totals remain null

### Requirement: Unchecked work report

An Implementer or code Reviewer reply MAY list work that could not be checked as `NOT_TESTED_V1` lines. Factory SHALL keep at most eight sanitized, unique items and show them with the finished task, in its result, message and `factory status`, as information, then ask whether the person checks them or wants the agent's steps done. These items MUST NOT stop, fail or change a task, and Factory MUST NOT run them itself.

#### Scenario: Items shown once

- **WHEN** the Implementer lists a browser check and the approving Reviewer lists a login check, one of them twice in other letter case
- **THEN** the finished result lists each item once and asks whether the person checks them or wants the steps done

#### Scenario: Never a gate

- **WHEN** a task finished with listed items is resumed
- **THEN** it stays ready for human review and no further call is made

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
