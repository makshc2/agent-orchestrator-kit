# Automatic task budgets

Use `taskBudget` in a Standard or Strict ticket to allocate tokens, active role time, implementation repairs and verification attempts. Omit it to keep manual limits. Quick uses its existing verification flow.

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

Triage reads local history without writing state. Intake calculates again and freezes the result. Read `taskBudget.base`, `history`, `ceilings`, `recommended`, `override` and `limits` in the JSON response. Repeating intake may omit the original budget parameters or repeat them unchanged. Escalating the tier clears the previous plan approval and preserves the allocation and attempts. Changing the profile, enabling it later or resetting spent attempts is unsupported.

## Start and monitor

For the example above, use a trusted local module and an explicit `limits.json`, for example `{"tokens":100000,"repairs":2,"reviewerReserve":{"tokens":20000}}`.

```sh
npx agent-orchestrator-kit factory run add-export --adapter ./trusted.mjs --limits limits.json
npx agent-orchestrator-kit factory status add-export --json --live
npx agent-orchestrator-kit factory watch add-export --live
```

For the bundled Codex adapter use three `codex` labels. For [per-role routing](factory-provider-routing.md), set each label before intake to the corresponding map entry's provider, for example `codex`, `claude` and `grok-cursor`. Then use `npx agent-orchestrator-kit factory run add-export --providers providers.json --limits limits.json`. The executor labels define the historical comparison group. Route files and models are also bound to a particular run.

The stricter token and repair limits win. Cost limits, role caps and the Reviewer reserve still apply. The reserve must fit both the original and resulting caps. Status shows provisional limits before the first run. During a proven call, `pending` identifies the balance before that call. The live role allowance can be smaller than the task balance because of the reserve or role cap. Time covers role calls rounded up to milliseconds, including retries. Pauses, local plan checks and verification do not consume role time. Verification attempts are reserved separately.

**One call can exceed the remaining budget.** Factory checks between calls. Missing cost stays unknown. An unknown capped amount, overspend or insufficient allowance stops further launches. Exact consumption can finish the current role. At `budget`, inspect status, completed work and provider records before deciding whether to continue manually. At `uncertain`, reconcile the reserved call first. Never delete the checkpoint to retry. Neither repeating run nor resuming replenishes the allocation. Exhausted verification attempts require a new change and intake.

## Which history counts

Only other completed local runs of the same effective tier and executor labels can qualify. Factory checks the workflow, agent and verification records together, including full PASS, plan identity, attempts and each charge against its original allowance. It excludes duplicate plan runs and invalid or incomplete records. Older runs without detailed evidence cannot increase a recommendation.

An absent OpenSpec ledger (`missing`) is allowed when the three Factory records suffice. A present active or archived `metrics.json` must independently confirm the same token total from closed Codex adapter sessions with traceable, unique threads. Legacy session bases, overlap claims, ambiguous or unreadable ledgers and unsupported attribution such as Claude sessions make the sample unreliable. Ledger totals are never added to role usage. History exposes counts and maxima only. With no eligible history, the profile supplies the base.
