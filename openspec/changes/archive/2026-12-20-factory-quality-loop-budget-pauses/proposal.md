# Proposal

## Why

The automatic Factory cycle (`factory prompt`) stops on numbers the user never chose: at most 10 repairs, two completion passes, six plan repairs, six unusable review replies, and a terminal stop when the next round does not fit the ceiling. The user wants the reverse. A task should get exactly as many review and repair rounds as it needs to be done well, and the USD budget the user sets should be the only spending limit: no fixed count of repairs, completion passes, plan repairs, unusable-reply retries or failed full verifications. A few stops stay and are listed in the non-goals. When the budget runs out the task should pause and ask for a higher ceiling, or run with no ceiling at all. Each review should list everything at once so the next review can approve. The project should learn from review findings, only inside the project, and only after the user says a finding is worth keeping. The numbers are in `scripts/factory-retries.mjs` (lines 27-37, 65-81) and the terminal reserve stop is in `scripts/factory-agents.mjs` (lines 249-253). The verification attempts are counted by `scripts/factory-workflow.mjs` (lines 359-366) against the forecast `verify` answer.

## What Changes

- **BREAKING (new automatic tasks only):** repairs, completion passes, plan repairs, retries after an unusable review reply and full-verification attempts no longer have a fixed count. The `verify` answer becomes a forecast like `repairs`. The `repairs` answer becomes a forecast that sizes the estimate. Direct `factory run` and tasks started by an earlier release keep their fixed allowances and stops.
- Loop protection replaces counts: stop as `stalled`, without another paid call, when the Implementer resubmits code that was already rejected when an Architect repair leaves the plan unchanged or when three consecutive failed full verifications report the same failing checks. A second unusable review reply for the same code revision stops the task as blocked with the reply reason, and each continue asks once more as one new paid attempt. A second unusable plan review reply for the same plan revision keeps its existing stop in `planning-blocked`, and a continue without a plan change makes no call (`Check plan revision`).
- Repeated failed full verification no longer ends in `exhausted` by attempt count. The workflow keeps counting attempts but a budget-only task does not stop at the forecast. Each failed verification is repaired through the paid Implementer and Reviewer rounds, so the ceiling pause bounds the spending, and a new no-progress guard stops the task as `stalled`, without a paid call, when three consecutive failed verifications report the same failing checks.
- The ceiling becomes a resumable pause. When the next round does not fit, or a reply that is not a final approval overran the ceiling, the task pauses with its findings and resume point. A final Reviewer approval that overran the ceiling or has no cost is the one exception: it is already paid and verification calls no model, so it is accepted and the task goes on to verification (a modified `Completion checks` requirement). The result and status then show spent above the ceiling with remaining 0, or an unknown spent total. The pause shows spent, ceiling, remaining, the price of one round, a rough estimate of what is still needed, a suggested ceiling and the exact command.
- New `factory prompt --continue NAME --raise-ceiling USD|unlimited` records the raise and continues from the saved point in the same command. It can be repeated after each new pause.
- New `unlimited` ceiling for one task, as a user default (`factory ceiling unlimited`) or as a raise. It has no spending stop. Notices appear once each at $25, $50 and $100 of cumulative spend and never pause the task.
- An unknown or unmeasurable cost of a call that is not a final approval pauses the task and asks the user. It continues after `--unmeasured-cost USD`, stored as an operator estimate. Under a Codex phase schedule or the Strict analysis stage it stays a terminal budget stop.
- The preview shows a recommended ceiling: the forecast with two more repair rounds.
- Each code review lists every finding of its round, most serious first. The Implementer addresses every finding in one pass and runs the focused tests before the next review. The handoff passes whole findings and omits `LEARNING_V1` bookkeeping lines.
- Learning stays inside the project. Reusable review findings are held as candidates in the private task checkpoint instead of going straight to the learning cache. At human review the conductor asks, for each one, whether to add it to the project's learning file and whether it is likely to recur in other tasks of this project. Only two yes answers record a candidate (the two questions are an interpretation of the user's wording, see the design's open questions). The two-changes threshold, the protected decision and the compact knowledge injection do not change.
- The conductor template and the docs describe the pause, the raise, `unlimited`, the budget-only loop and the learning questions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `kit-factory-agent-orchestration`: "Bounded repair and usage" gains the budget-only case (failed full verification included), and "Completion checks" gains the budget-only exception for a final approval that overran the ceiling or has no cost. New requirements for the budget-only automatic cycle, the verification without an attempt count, the no-progress stop and complete findings with one-pass repair.
- `factory-task-budget`: new requirements for the resumable ceiling pause and its report, the explicit raise, the unlimited ceiling, spend notices, the unmeasured-cost pause and the recommended ceiling.
- `controlled-learning-loop`: "Independent review observations" holds findings as candidates. New requirements for the end-of-task questions and project-local learning.

## Impact

- Code: `scripts/factory-retries.mjs`, `scripts/factory-agents.mjs`, `scripts/factory-workflow.mjs`, `scripts/factory-task-budget.mjs`, `scripts/factory-cycle.mjs`, `scripts/factory-usd.mjs`, `scripts/factory-prompt.mjs`, `scripts/factory-prompt-plan.mjs`, `scripts/factory-phase-models.mjs`, `scripts/factory-projection.mjs`, `scripts/factory-status.mjs`, `scripts/factory-live.mjs`, `scripts/factory-design-agent.mjs`, `scripts/factory-agent-messages.mjs`, `scripts/factory-codex-adapter.mjs`, the message catalogs (`factory-messages`, `factory-status-messages`, `factory-cli-messages`), `bin/factory-learning.js`, `bin/agent-orchestrator.js` and the new `scripts/factory-ceiling.mjs`.
- Checkpoint format: new optional fields on the private run checkpoint (`ceilingRaises`, `operatorCosts`, `spendNotices`, `planStall`, `verifyStall`, `learningCandidates`, the `budgetOnly` policy). Old checkpoints stay readable and keep their fixed allowances and stops.
- Instructions, docs and tests: `templates/.agents/commands/factory-prompt.md`, `docs/factory-prompt-intake.md`, `docs/factory-task-budget.md`, `docs/reference.md`, `README.md`, `bin/affected-tests.js`, `package.json` (`files`) and the Factory tests.
- Open changes: `add-factory-provider-budget-accounting`, `task-021ec639794` and `task-9811c1149d0` are untouched. The ordering dependency on `task-021ec639794` is in design.md.

## Non-goals

- No change to the fixed allowances and stops of direct `factory run` and of tasks from earlier releases, to the `--adaptive` path for earlier tasks, or to the stops that stay for new tasks: no-progress `stalled`, the ceiling stop in the Strict three-way analysis stage, login, hold, binding and uncertain-call stops, and an unknown cost under a Codex phase schedule. Direct runs and tasks from earlier releases keep their numeric `verify` attempts and `exhausted`. Review wording, the handoff cut and the holding of review findings apply to every run.
- No mid-call spending stop: the price of a call is known only after it ends, so the guard stays between calls.
- No change to the protected learning decision, the maintainer ledger, the two-changes threshold or the compact `knowledge.json` injection.
- No cross-project learning and no user-level learning store.
- No automatic raise of a ceiling. Every raise is an explicit user answer.
- No change to how automatic test-failure incidents are recorded.

## Acceptance criteria

1. A new automatic task whose Reviewer asks for changes in five consecutive rounds, with a forecast of one repair and a ceiling that covers every round, runs all five rounds and ends only by approval, a pause or a no-progress stop.
2. A task whose next fix and re-review round does not fit the ceiling, or whose non-approving reply overran it, pauses in phase `budget` with the findings kept. A final approval that overran the ceiling is accepted and goes to verification without a pause. `--raise-ceiling` continues from the same step without repeating a paid call. A second pause and a second raise work the same way.
3. The pause report holds spent, ceiling, remaining, round price, rough need, suggested ceiling, recommended raise and the continue command, in the task language, in the run result and in `factory status NAME --json`.
4. With `unlimited` the task never pauses for spending and each of $25, $50 and $100 is announced once. An unknown cost of a call that is not a final approval pauses a capped or unlimited task and `--unmeasured-cost USD` continues it; a final approval without a cost is accepted and its spent total shows as unknown; under a Codex phase schedule an unknown cost stays a terminal budget stop.
5. Resubmitting rejected code or leaving the plan unchanged after a repair stops the task as `stalled` without another paid call. A second unusable review reply for the same code or plan revision stops it as blocked with the reply reason (a plan review stops in `planning-blocked` and stays stopped until the plan changes); after a code stop each continue makes one new paid Reviewer call.
6. The code Reviewer prompt requires every finding of the round and the Implementer prompt requires fixing each finding and running the focused tests, in all eight languages. The Implementer handoff omits `LEARNING_V1` lines.
7. Review findings are held as candidates and never written to the learning cache, a prompt or any location outside the project's `.agents/factory/` before the user answers. `learning answer` records only two yes answers.
8. A new automatic task whose full verification fails five times with a different failing check each time, and whose ceiling covers every round, runs all five repairs and verifications and never ends as `exhausted`. Three consecutive failed verifications with the same failing checks stop it as `stalled` without a paid call, and a continue after a hand edit reviews the new code. Direct runs and tasks from earlier releases still end as `exhausted` at their `verify` attempts.
9. Fixed allowances and stops of tasks from earlier releases and of direct runs do not change (review wording, the handoff and learning collection apply to every run, and the findings of a direct run are kept until `learning answer`), `openspec validate factory-quality-loop-budget-pauses --strict` is green, the targeted Factory tests pass and the full `npm test` passes.
