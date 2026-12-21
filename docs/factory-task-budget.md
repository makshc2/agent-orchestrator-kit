# Automatic task budgets

Use `taskBudget` in a Standard or Strict ticket to set targets for tokens and active role time, and caps for implementation repairs and verification attempts. New tickets default to advisory token and time targets. Set `"mode": "hard"` in `taskBudget` to enforce both calculated targets. Existing budget snapshots retain their policy. Omit `taskBudget` to use manual limits. Quick uses its existing verification flow.

## Preview before intake

Save this example as `ticket.json`. Replace the illustrative numbers with your team's policy. Keep the ticket and limits under operator control. The global ceilings are supplied by this trusted ticket.

```json
{
  "ticket": "KIT-42",
  "description": "Add the missing export to the installed package",
  "files": 2,
  "local": true,
  "quick": false,
  "knownCheck": true,
  "highRisk": false,
  "budget": 3,
  "taskBudget": {
    "profile": {
      "executors": {
        "Architect": "adapter",
        "Implementer": "adapter",
        "Reviewer": "adapter"
      },
      "Standard": { "tokens": 80000, "timeMs": 300000, "repairs": 1, "verify": 2 },
      "Strict": { "tokens": 180000, "timeMs": 600000, "repairs": 2, "verify": 3 }
    },
    "global": { "tokens": 250000, "timeMs": 900000, "repairs": 3, "verify": 4 },
    "override": { "tokens": 90000 }
  }
}
```

```sh
npx agent-orchestrator-kit factory triage add-export ticket.json
# Adjust the ticket, preview again and then accept the calculation.
npx agent-orchestrator-kit factory intake add-export ticket.json
```

The effective tier selects the base. For each dimension, Factory takes the larger of the base and the largest eligible observation, clips it to the global ceiling and applies any explicit override within that ceiling. The optional top-level `budget` further caps `verify`. All limits are positive safe integers except `repairs`, which may be zero. Omit `override` entirely to accept the recommendation.

For example, with a base of 80,000 tokens, a historical maximum of 120,000 and a global ceiling of 100,000, the recommendation is 100,000. An override of 90,000 sets the final limit to 90,000. An override of 100,001 is rejected.

Triage reads local history without writing state. Intake calculates again and freezes the targets and policy. Read `taskBudget.base`, `history`, `ceilings`, `recommended`, `override` and `limits` in the JSON response. Repeating intake may omit the original budget parameters or repeat them unchanged. Escalating the tier clears the previous plan approval and preserves the allocation and attempts.

## Start and monitor

Only `factory run --help` ends with “For new task budgets, calculated token and time targets are advisory by default. Explicit caps still apply.”

For the example above, use a trusted local module and a `limits.json` containing `{"repairs":2,"tokens":100000,"reviewerReserve":{"tokens":20000}}`. The hard token cap is 100,000 even though the advisory target is 90,000. Before Reviewer spends any tokens, the other roles can use up to 80,000 combined. The unused part of the reserve stays protected across calls.

```sh
npx agent-orchestrator-kit factory run add-export --adapter ./trusted.mjs --limits limits.json
npx agent-orchestrator-kit factory status add-export --json --live
npx agent-orchestrator-kit factory watch add-export --live
```

For the bundled Codex adapter use three `codex` labels. For [per-role routing](factory-provider-routing.md), set each label before intake to the corresponding map entry's provider, for example `codex`, `claude` and `grok-cursor`. Then use `npx agent-orchestrator-kit factory run add-export --providers providers.json --limits limits.json`. The executor labels define the historical comparison group. Route files and models are also bound to a particular run.

A prompt-flow ticket (`factory prompt`) gets these targets from the file count: the expected total of the whole run, with every role, every round and cached tokens counted. They are fitted to finished Strict runs on Claude (4 files: about 1.0M tokens in 3.5 minutes; 20 files: about 12M tokens in 30 minutes) and are an orientation, not a promise: a task may take half of it or twice as much. Tokens: 110,000 × files^1.5, at least 300,000 for Standard and 700,000 for Strict. Time: 90 seconds per file, at least 3 minutes for Standard and 5 minutes for Strict. Both are rounded to 10,000. The USD forecast keeps its own, smaller reference pass over the files and is not derived from this target. Runs that exceeded their advisory target are not used as history for later targets.

In advisory mode, exceeding the calculated target appears in `taskBudget.exceeded` and in the live status or watch output. Factory continues to the next role. Explicit token, cost and role caps from `--limits` remain enforced. In hard mode, the stricter token cap wins and the calculated time cap is also enforced. Both modes enforce repair and verification attempt caps and any configured Reviewer reserve.

During a proven call, `pending` identifies the balance before that call. Time covers role calls rounded up to milliseconds, including retries. Pauses, local plan checks and verification do not consume role time. The live view shows input, output and cached input tokens when reported. Cached Codex input is part of input and is counted once. These are call totals.

**One call can exceed the remaining budget.** Factory checks between calls. Factory can [price a built-in Codex call from its token counts](factory-provider-routing.md#codex-token-estimates) when a USD cap is set. Other missing usage or cost stays `null`. An unknown capped amount, overspend or insufficient allowance stops further launches. Exact consumption can finish the current role. At `budget`, inspect status, completed work and provider records before deciding whether to continue manually. At `uncertain`, reconcile the reserved call first. Never delete the checkpoint to retry. Neither repeating run nor resuming replenishes the allocation. Exhausted verification attempts require a new change and intake. For a new automatic prompt task the verify answer is a forecast: its failed full verifications are repaired until approval, a pause or a stalled stop, and three identical failed verifications in a row stop it as `stalled`.

## Codex projections

Check `preview.codexProjection` before approval and `codexProjection` on the final prompt result. Amounts are estimated USD millionths. In mixed routes they cover only Codex. This synthetic example shows a $5 ceiling and prices the forecast repair rounds: a new automatic task has no repair count, so `retryMicros` covers the forecast rounds, not a maximum.

```json
{"spentMicros":0,"baseMicros":800000,"retryMicros":6000000,"baseRisk":false,"retryRisk":true}
```

`baseMicros` includes recorded spending plus the calls still needed on a successful path. `retryMicros` also includes the remaining rounds of planning, repair, completion and review. They overlap. Do not add them. A risk flag means the corresponding amount strictly exceeds the ceiling. Unknown values are `null`. The original quote, confirmation and admission limits stay in force.

With at least three compatible observations per phase, model and effort, Factory averages fresh input, cached input and output separately and applies the selected rates. Without enough history it uses a full call with no cache discount for retries. During a run the projection uses the higher of the estimate and the most recent matching call cost. For example, a synthetic 14-call run can reach $2.85 even with a much lower starting allocation. These estimates do not measure subscription billing.

## Increase a hard token limit

If a task with `taskBudget` stops at a hard token limit and has a recorded result to continue from, specify a new **total** token cap. Keep the original provider map or adapter and limits file.

```sh
npx agent-orchestrator-kit factory run NAME --providers providers.json --limits limits.json --raise-tokens 180000
```

The total must fit the ticket's original global token ceiling. Version 1 snapshots also enforce the original `--limits` token cap. The total must cover recorded usage and leave enough allowance for any next role, including its applicable reserve. Unknown usage and other hard limits can still prevent recovery.

The increase checks the existing plan and records the new total without starting an agent. It preserves intake, usage, attempt counts and the next phase. For a plan awaiting approval, run independent `/opsx:review NAME` before repeating `factory run` without the flag. For an accepted implementation, the next run starts Reviewer. For an accepted final review, proceed to `factory verify`. An uncertain call still requires manual reconciliation.

## Raise the USD ceiling of a paused task

A new automatic prompt task does not end at its USD ceiling. Before the next paid call it pauses when the balance is exhausted, when the cost of a call is unknown or when the next round does not fit the balance. A final approval is never paused: it is already paid and verification calls no model. Nothing runs during a pause. The run result and `factory status NAME --json` (`agents.ceilingPause`) show the reason (`ceiling`, `forecast` or `unknown-cost`), the spend, the ceiling, the balance, the price of one round, the rough need for two rounds, the suggested ceiling and the recommended raise.

```sh
npx agent-orchestrator-kit factory prompt --continue NAME --json --raise-ceiling 17
npx agent-orchestrator-kit factory prompt --continue NAME --json --raise-ceiling unlimited
npx agent-orchestrator-kit factory prompt --continue NAME --json --unmeasured-cost 0.80
```

A raise sets a new ceiling for this task above the current ceiling and the spend, and continues the same step in the same command. The confirmed limits and the binding stay as they were. With `unlimited` the task has no ceiling and Factory announces once each when the spend reaches $25, $50 and $100. For `unknown-cost`, `--unmeasured-cost` records the operator's estimate of that call. The total then includes the estimate and status marks it with `includesOperatorEstimate`. The call record keeps its unknown cost. When that call is the latest for its role, Factory uses the estimate to price the next round. If the next round has no price yet, Factory suggests doubling the ceiling or going up to the next whole dollar above the spend, whichever is higher. A refusal returns a `refusal` code and changes nothing.

`npx agent-orchestrator-kit factory ceiling unlimited` writes the user-level file `~/.config/agent-orchestrator-kit/factory-ceiling.json` (or the same path under `$XDG_CONFIG_HOME`). Kit versions without this change also read that file and reject `unlimited` with the invalid-amount error, so use it only when every installed kit is this version or newer. `unlimited` as the answer for one task does not touch that file.

Factory remembers rejected plan revisions. Returning to any of them stops the task before another paid review. Three consecutive identical local check failures also stop the task, even when only comments change between attempts. A different failure starts a new count. After a manual fix, `factory prompt --continue NAME --json` reruns local checks before review.

For in-depth Strict planning, `factory prompt` shows a per-analyst target in `offer.analysisTargetUsd` and `preview.analysisTargetUsd`. Each analyst receives one quarter of the initial forecast. Factory accounts for all three replies together before starting synthesis. A slot that exceeds its target reports the difference in `overTargetMicros`. Synthesis requires three valid independent replies, known costs and a positive remaining balance. Reaching the shared ceiling ends the analysis stage with `ANALYSIS_CEILING`. Direct runs retain their numeric per-slot caps.

A raise lifts none of the stops that stay: a no-progress stop (`stalled`, which includes three identical failed full verifications), the ceiling stop inside the Strict analysis stage, login, hold, binding and uncertain-call stops, and an unknown cost under a Codex phase schedule. Direct runs and tasks from earlier releases keep their numeric limits and still end as `exhausted` at their verify attempts.

## Which history counts

Only other completed local runs (`human-pr`) of the same effective tier and executor labels can qualify. Factory checks the workflow, agent and verification records together, including full PASS, plan identity, attempts and each charge against its original allowance. It excludes duplicate plan runs and invalid or incomplete records. Older runs without a `taskBudget` snapshot cannot increase a recommendation.

Runs with a token increase or a recorded token/time overrun are excluded from automatic budget history. Their usage remains available in status and the checkpoint.

An absent OpenSpec ledger (`missing`) is allowed when the three Factory records suffice. A present active or archived `metrics.json` must independently confirm the same token total from closed adapter sessions. New budget snapshots use version 3. Each call needs a unique group of sources matching the provider, session fingerprint, role and token count. The ledger uses Architect, Implementer and Spec Reviewer for the three roles. Claude and Cursor use fingerprints of their JSONL or hook session keys. Codex uses thread IDs with separate session and progress records. This works across providers in the same run. Older v1 and v2 snapshots retain the all-Codex ledger check.

Legacy session bases, overlap claims, missing bindings, ambiguous ownership and unreadable ledgers make the sample unreliable. Ledger totals are never added to role usage. History exposes counts and maxima only. With no eligible history, the profile supplies the base.

## Check one run

Run `npx agent-orchestrator-kit factory budget-check NAME` in the project root. It checks the named run against the tier and executors saved at intake. For a valid name it exits zero and prints one JSON object, even without state. It skips symbolic links, writes nothing, starts no checks or agents and prints no operator line, paths, identifiers or raw errors.

For example, a run with 90 tokens and matching proof returns `{"status":"confirmed","tokens":90,"difference":0}`.

| Status | Reason | tokens | difference |
| --- | --- | --- | --- |
| `duplicate` | Two workflows share a plan digest and start time. Both are excluded even if one has stale evidence. | `null` | `null` |
| `ineligible` | Factory evidence is absent, linked or invalid, the run is unfinished, or a token increase or overrun was recorded. | `null` | `null` |
| `unreliable` | Ledger proof fails, including linked files or disputed sources even when totals match. | `null` | `null` |
| `missing` | Factory evidence qualifies and the ledger is absent. | Role total | `null` |
| `confirmed` | A matching ledger independently confirms the run across all roles. | Role total | `0` |

Factory checks duplicates first, then Factory evidence, then ledgers across the project. To see the effect on recommendations, run `factory triage` for a **different** name with the same tier and executors. Triage excludes its own name. It counts both `confirmed` and `missing` in `accepted`, tracks `missing` separately and counts ineligible candidates as `invalid`.
