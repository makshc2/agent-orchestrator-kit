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

For the example above, use a trusted local module and a `limits.json` containing `{"repairs":2}`. Add `"tokens":100000` for an explicit hard token limit and optionally reserve part of it with `"reviewerReserve":{"tokens":20000}`.

```sh
npx agent-orchestrator-kit factory run add-export --adapter ./trusted.mjs --limits limits.json
npx agent-orchestrator-kit factory status add-export --json --live
npx agent-orchestrator-kit factory watch add-export --live
```

For the bundled Codex adapter use three `codex` labels. For [per-role routing](factory-provider-routing.md), set each label before intake to the corresponding map entry's provider, for example `codex`, `claude` and `grok-cursor`. Then use `npx agent-orchestrator-kit factory run add-export --providers providers.json --limits limits.json`. The executor labels define the historical comparison group. Route files and models are also bound to a particular run.

In advisory mode, exceeding the calculated target appears in `taskBudget.exceeded` and in the live status or watch output. Factory continues to the next role. Explicit token, cost and role caps from `--limits` remain enforced. In hard mode, the stricter token cap wins and the calculated time cap is also enforced. Both modes enforce repair and verification attempt caps and any configured Reviewer reserve.

During a proven call, `pending` identifies the balance before that call. Time covers role calls rounded up to milliseconds, including retries. Pauses, local plan checks and verification do not consume role time. The live view shows input, output and cached input tokens when reported. Cached Codex input is part of input and is counted once. These are call totals.

**One call can exceed the remaining budget.** Factory checks between calls. Missing cost stays unknown. An unknown capped amount, overspend or insufficient allowance stops further launches. Exact consumption can finish the current role. At `budget`, inspect status, completed work and provider records before deciding whether to continue manually. At `uncertain`, reconcile the reserved call first. Never delete the checkpoint to retry. Neither repeating run nor resuming replenishes the allocation. Exhausted verification attempts require a new change and intake.

## Increase a hard token limit

If a task with `taskBudget` stops at a hard token limit and has a recorded result to continue from, specify a new **total** token cap. Keep the original provider map or adapter and limits file.

```sh
npx agent-orchestrator-kit factory run NAME --providers providers.json --limits limits.json --raise-tokens 180000
```

The total must fit the ticket's original global token ceiling. Version 1 snapshots also enforce the original `--limits` token cap. The total must cover recorded usage and leave enough allowance for any next role, including its applicable reserve. Unknown usage and other hard limits can still prevent recovery.

The increase checks the existing plan and records the new total without starting an agent. It preserves intake, usage, attempt counts and the next phase. For a plan awaiting approval, run independent `/opsx:review NAME` before repeating `factory run` without the flag. For an accepted implementation, the next run starts Reviewer. For an accepted final review, proceed to `factory verify`. An uncertain call still requires manual reconciliation.

## Which history counts

Only other completed local runs of the same effective tier and executor labels can qualify. Factory checks the workflow, agent and verification records together, including full PASS, plan identity, attempts and each charge against its original allowance. It excludes duplicate plan runs and invalid or incomplete records. Older runs without detailed evidence cannot increase a recommendation.

Runs with a token increase or a recorded token/time overrun are excluded from automatic budget history. Their usage remains available in status and the checkpoint.

An absent OpenSpec ledger (`missing`) is allowed when the three Factory records suffice. A present active or archived `metrics.json` must independently confirm the same token total from closed Codex adapter sessions with traceable, unique threads. Legacy session bases, overlap claims, ambiguous or unreadable ledgers and unsupported attribution such as Claude sessions make the sample unreliable. Ledger totals are never added to role usage. History exposes counts and maxima only. With no eligible history, the profile supplies the base.
