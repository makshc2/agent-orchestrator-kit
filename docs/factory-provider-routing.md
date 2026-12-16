# Choose a Factory provider for each role

After Standard or Strict intake, save a trusted JSON file such as `providers.json` outside the change directory. Specify all three roles. The example sends planning to Codex, implementation to Claude Code and review to Grok through Cursor.

```json
{
  "Architect": { "provider": "codex" },
  "Implementer": { "provider": "claude" },
  "Reviewer": { "provider": "grok-cursor", "model": "grok-4.7-medium" }
}
```

Before running, check the working directory, project configuration, PATH, credentials and access to each chosen model. Factory sends the ticket, role instructions, OpenSpec path, previous feedback and remaining limits to the selected executors. Keep secrets out of the ticket and map. A provider can read project files and may retain data under its own policies.

```sh
npx agent-orchestrator-kit factory run NAME --providers providers.json --limits limits.json
npx agent-orchestrator-kit factory status NAME --live
```

Use the same files when continuing. The first run writes a plan and stops for independent specification review. Follow the operator line after review. Each role starts in a fresh process in the same checkout. The approved OpenSpec files carry context across providers. Factory checks the plan before code work and blocks approval if the Reviewer returns the Implementer's session ID. Separate IDs alone cannot establish independence.

## Routes

| Role entry | Local execution and permissions |
| --- | --- |
| `{"provider":"codex"}` | Bundled adapter calls `codex exec` in an ephemeral session. Reviewer uses the read-only sandbox. |
| `{"provider":"claude"}` | Use only in a trusted checkout. `claude -p` skips the workspace trust dialog. `--safe-mode` disables customizations while managed policies still apply. `--permission-prompts none` denies actions requiring approval, so a write may fail. Sessions use `--no-session-persistence`. Reviewer tools are limited to Read, Grep and Glob. |
| `{"provider":"cursor"}` | Runs `cursor-agent -p` with its configured model. Reviewer uses `--mode ask`. |
| `{"provider":"grok-cursor","model":"grok-4.7-medium"}` | Runs Cursor Agent with the explicit `--model` value. Check `cursor-agent --list-models` for a supported ID starting with `grok-`. The example is account-dependent. |
| `{"provider":"grok","adapter":"./trusted-grok.mjs"}` | Direct route. Supply your own trusted Node adapter, resolved relative to the map or by absolute path. This runs local code with your privileges. The adapter owns direct authentication, isolation and read-only review. |

The direct Grok adapter uses the same protocol as `--adapter`. Read a single JSON request from stdin with `name`, `tier`, `identity`, `role`, `changeDir`, `previous` and `remaining`. Write one JSON object to stdout with a fresh session ID in `agent`, a short `summary`, and nonnegative integer totals or explicit `null` for `tokens` and `costMicros`. Include `verdict` for Reviewer, either `APPROVE` or `REQUEST CHANGES`. Send no logs to stdout. To use one trusted module for every role, keep the existing `--adapter FILE.mjs` command instead of supplying a map.

## Codex token estimates

Factory selects a model and reasoning effort after assigning each provider. An identified Codex session can give Codex priority in automatic setup. New built-in Codex calls, including direct `factory run` and token-only runs, use the following policy. Other providers and custom adapters keep their own settings.

| Phase | Effort | Family order |
| --- | --- | --- |
| One-file Quick | low | Luna, Terra, Sol, Astra |
| Multi-file Quick or ordinary Standard planning and implementation | medium | Terra, Sol, Astra, Luna |
| Standard plan corrections, code fixes, reviews and repeated reviews | high | Sol, Astra, Terra |
| Strict analysis slots 1 to 3 | high | Sol, Astra, Terra |
| Other Strict phases, high risk or sensitive paths, including synthesis | high | Astra, Sol, Terra |

Strict and sensitive work take precedence over file count and ordinary Standard defaults. Within a family, policy v1 tries these exact IDs in order.

| Family | IDs |
| --- | --- |
| Luna | `gpt-6-luna`, `gpt-5.6-luna` |
| Terra | `gpt-6.1-terra` |
| Sol | `gpt-6.2-sol`, `gpt-6.1-sol`, `gpt-6-sol` |
| Astra | `gpt-6.3-astra`, `gpt-6.2-astra`, `gpt-6-astra` |

Factory checks `$CODEX_HOME/models_cache.json` (default `~/.codex/models_cache.json`) offline. A candidate must have a listed slug, a supported effort in `supported_reasoning_levels`, no explicit exclusion from API use and an exact local price. Hidden models are skipped. An unusable catalog blocks selection. When the file is absent, Factory uses its bundled supported pairs and warns that account access is unverified. For a new catalog version, verify the visible IDs and their effort levels, update the versioned policy in `scripts/factory-phase-models.mjs`, check the independent rates in `bin/openai-cost-estimate.js` and run the offline selection and routing tests. Keep readers for frozen policies.

Compare the ordinary and enhanced schedules in `offer.phasePlans`. The difference includes three independent analyses and the cost of synthesis in place of ordinary planning. Only the selected schedule appears in `preview.phasePlan.rows`. Each row shows a model, effort, reason, rates, forecast per occurrence and maximum occurrences. Allowances include up to two plan corrections, fixes and repeated reviews. Each allowance uses a quarter of its role’s initial volume. The forecast rounds each volume and output share up to whole tokens, sums the per-call estimates by role and rounds each role up to cents once. It excludes cache discounts.

A changed schedule needs new consent before launch. Selection freezes at approval or direct launch. Each Codex call receives `--model` and a TOML-quoted `-c model_reasoning_effort` override. Continuations use the approved pairs and rates even when the catalog changes. Conflicting CLI model or effort telemetry leaves the call unpriced and stops progress. A legacy checkpoint keeps its original model behavior and hash inputs. Status remains inspectable after an upgrade, but a changed bound router, adapter or analysis coordinator prevents continuation. Resume with the original installation and unchanged files.

Factory uses [standard short-context API rates](https://developers.openai.com/api/docs/pricing/). The [CLI completion event](https://learn.chatgpt.com/docs/non-interactive-mode) includes cached tokens in the input total. Factory subtracts cached input before applying the regular input rate. It prices cached input and output separately, then rounds up once per call to a whole microdollar. Missing cache counts receive no discount. A missing input or output count cannot establish a price.

Factory counts this estimate against the existing balance, including repeat calls. `codexEstimate.phases` shows the forecast and actual estimated charges for each phase. `codexEstimate.byModel` totals the same calls by model. `usd.codexEstimatedUsd` is already part of `usd.spentUsd`. These values can differ from your bill or subscription usage. New uncapped and token-only built-in runs also record the estimate. A monetary limit applies only when configured. A custom adapter with the same filename does not qualify for built-in pricing.

## Limits and recovery

Use a limits JSON with a nonnegative `repairs` count. For example, `{"repairs":1,"tokens":500000,"reviewerReserve":{"tokens":50000}}` reserves 50,000 tokens for review. Factory checks usage between calls. A single call can exceed the balance.

Claude Code and Cursor must accept stdin and emit one successful JSON result with a session ID and a JSON answer inside the result string. Factory checks `usage.total_tokens` or `usage.totalTokens` against the available components. Without an explicit total it needs a complete breakdown with known cache overlap. Claude reports fresh input, cache reads, cache writes and output separately. Cache lifetime counts subdivide writes. When Cursor reports only components with unknown overlap, the total stays `null`. Factory never adds reasoning tokens to output a second time.

An explicit `costMicros` or Claude's `total_cost_usd` from the CLI envelope takes priority, including zero. Conflicting prices leave cost unknown. Without a reported price, Factory can estimate a call only with an exact local model rate and all required counters. It rounds up once to whole microdollars. Model-authored prices are ignored. An unknown capped metric stops the run at `budget`. Inspect usage before continuing manually. A valid review response without an accepted verdict still counts toward usage.

### When the Reviewer answer is unusable

With `--providers`, a completed call can have trustworthy usage even if its answer is malformed, has unexpected fields or lacks a usable `summary`. Factory records that usage once, rejects the verdict and stops. It cannot approve the work or request a repair from this answer.

- For `claude`, `cursor` and `grok-cursor`, the CLI must return a successful result envelope with a valid session ID, a result string and at least one known counter. A reported zero counts. A missing counter remains `null`. A refusal, invalid envelope or invalid supplied counter makes the usage untrustworthy.
- For a paired built-in Codex Reviewer, a successful CLI completion with validated input, output and optional cached input counters permits one estimate at the frozen rates even when the answer file is invalid. The adapter reports a null price and the conductor computes the estimate. A legacy total alone leaves cost unknown. Neither response can authorize a verdict or a repair.
- Direct Grok and the single `--adapter` mode retain their existing response protocol.

For example, suppose usage before review is 14 tokens and 18 costMicros. Cursor confirms 7 tokens and 9 costMicros but returns only the text `APPROVE` without a summary. Usage becomes 21 tokens and 27 costMicros. The Reviewer has one attempt and the event reports 7 tokens. Repeating the command cannot add another charge.

If the recorded spend exceeds a cap or a capped metric is unknown, `budget` takes precedence. Otherwise the run stays `uncertain` for manual inspection, including when the reported amount exactly matches the remaining allowance. If neither counter is trustworthy and the answer is unusable, expect `uncertain` and an unknown event. Check provider records before reconciling the cost. Do not replay the call.

### Recovery by phase

- **blocked** — Check access, the map, adapter files, limits and checkpoint. Restore the original paths and contents before retrying a resumable step. The binding includes the map and adapter code. It does not pin external CLI installations or PATH. For a reviewer identity collision or exhausted repairs, inspect the work manually.
- **uncertain** — Inspect the reserved role, running processes, OpenSpec files and worktree changes. Reconcile any provider usage manually. Factory keeps the reservation and will not repeat the call or switch providers. Use the manual step from `factory status NAME`.
- **verify** — Check the independent review and follow the verification command shown by Factory.

The repository tests use local CLI doubles and an offline packed consumer. They check routing, output parsing, session separation and accounting. They cannot establish access to a real provider or guarantee a particular model's behavior.
