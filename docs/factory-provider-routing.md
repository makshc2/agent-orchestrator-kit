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

## Provider preferences

Run `npx agent-orchestrator-kit factory providers --json` for the user order and CLI status without a model call. The following settings apply across projects to new prompts.

| Command after `factory providers` | Selection |
| --- | --- |
| `codex` | Only Codex is allowed |
| `codex,claude` | Prefer Codex, allow Claude, skip Cursor entirely |
| `--reset` | Restore session detection and the built-in order |

The list lives in `$XDG_CONFIG_HOME/agent-orchestrator-kit/factory-providers.json` or `~/.config/agent-orchestrator-kit/factory-providers.json`. A role may explicitly select any permitted, authenticated CLI. Updating settings does not reroute existing tasks. The list does not configure the separate direct `factory run` command.

## Login checks

Before recommending a provider, `factory prompt` checks the login of each installed, allowed CLI. Only authenticated providers appear in automatic and guided choices. An explicit selection must be eligible. The preview exposes `providerStatus` with the safe status of each CLI. After confirmation Factory checks the selected routes again before creating the task, fetching design data or calling a model. A continuation checks the routes bound to the existing task before further model calls. Checks run in the project directory with the same environment as generation. They cannot establish quota or model availability.

| Route | Status command |
| --- | --- |
| Codex | `codex login status` |
| Claude | `claude --safe-mode auth status --json` |
| Cursor and grok-cursor | `cursor-agent status --format json` |

An `auth-blocked` response names the affected roles and the provider. Use the same terminal or IDE environment for sign-in. For Codex check which `CODEX_HOME` that environment uses. An unrecognized result, timeout, or missing executable stops the check. Factory discards status output. Remove `CODEX_API_KEY` and `CURSOR_API_KEY` overrides for their respective routes because login status cannot verify those overrides.

A custom `--adapter` or a trusted Grok route in a provider map must declare `// factory-auth-status-v1` on its first line. When invoked with `--factory-auth-status`, it must check access without generating content, print only `{"authenticated":true}` on success and exit zero. Return a nonzero exit on failure. The bundled Codex adapter uses the Codex CLI check directly.

## Routes

| Role entry | Local execution and permissions |
| --- | --- |
| `{"provider":"codex"}` | Bundled adapter calls `codex exec` in an ephemeral session. Reviewer uses the read-only sandbox. |
| `{"provider":"claude"}` | Use only in a trusted checkout. `claude -p` skips the workspace trust dialog. `--safe-mode` disables customizations while managed policies still apply. `--permission-prompts none` denies actions requiring approval. Sessions use `--no-session-persistence`. Reviewers and the three analysis slots use Read, Grep and Glob. Automatic planning, plan corrections and synthesis also use Write and Edit, with pre-approved edits limited to `proposal.md`, `design.md`, `tasks.md`, and `specs/*/spec.md` in that change. A denied tool call in a plan or synthesis call does not discard a measured reply: Factory still checks the plan files. The diagnostic keeps only the denied tool names. The prompt states the 500-character limit for requirement descriptions and forbids shell commands. |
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

Each provider call has a 30-minute timeout. Set `FACTORY_PROVIDER_TIMEOUT_MS` to a positive decimal integer up to `86400000` (24 hours) to change it. For example, `FACTORY_PROVIDER_TIMEOUT_MS=3600000` allows one hour per call. This applies to Quick, each parallel analysis slot, synthesis, implementation and review, including external adapters. Factory gives the built-in Codex adapter and analysis wrappers extra time to clean up after a timeout. The task's separate time budget still applies between calls.

If a call times out, check for running processes and inspect the workspace and provider usage before taking any manual action. Increasing the timeout cannot replay an uncertain call.

Use a limits JSON with a nonnegative `repairs` count. For example, `{"repairs":1,"tokens":500000,"reviewerReserve":{"tokens":50000}}` reserves 50,000 tokens for review. Factory checks usage between calls. A single call can exceed the balance.

Claude Code and Cursor must accept stdin and emit one successful JSON result with a session ID and a JSON answer inside the result string. Factory checks `usage.total_tokens` or `usage.totalTokens` against the available components. Without an explicit total it needs a complete breakdown with known cache overlap. Claude reports fresh input, cache reads, cache writes and output separately. Cache lifetime counts subdivide writes. When Cursor reports only components with unknown overlap, the total stays `null`. Factory never adds reasoning tokens to output a second time.

An explicit `costMicros` or Claude's `total_cost_usd` from the CLI envelope takes priority, including zero. Conflicting prices leave cost unknown. Without a reported price, Factory can estimate a call only with an exact local model rate and all required counters. It rounds up once to whole microdollars. Model-authored prices are ignored. An unknown capped metric stops the run at `budget`. Inspect usage before continuing manually. A valid review response without an accepted verdict still counts toward usage.

### When the Reviewer answer is unusable

With `--providers`, a completed call can have trustworthy usage even if its answer is malformed, has unexpected fields or lacks a usable `summary`. Factory records that usage once, rejects the verdict and stops. It cannot approve the work or request a repair from this answer.

- For `claude`, `cursor` and `grok-cursor`, the CLI must return a successful result envelope with a valid session ID, a result string and at least one known counter. A reported zero counts. A missing counter remains `null`. A refusal, invalid envelope or invalid supplied counter makes the usage untrustworthy.
- For a paired built-in Codex Reviewer, a successful CLI completion with validated input, output and optional cached input counters permits one estimate at the frozen rates even when the answer file is invalid. The adapter reports a null price and the conductor computes the estimate. A legacy total alone leaves cost unknown. Neither response can authorize a verdict or a repair.
- Direct Grok and the single `--adapter` mode retain their existing response protocol.

The plan check before implementation (the spec review) is the exception to "rejects the verdict and stops". Its answer is a recorded decision, so Factory asks once more for the same plan revision when the answer cannot be recorded: no usable summary, no `N.N | ✓ | reason` line for each task in order, or a verdict that contradicts the ✗ lines. Both calls are charged and counted. If the second answer fails too, the run stops at `planning-blocked` with the reason in `diagnostic`. It is never left `uncertain`. A checkpoint that older releases left `uncertain` after a charged spec review is converted on `prompt --continue NAME` (the checkpoint must belong to the installed kit build, see `blocked` below).

The code review is asked again the same way when the reviewer's answer is no verdict: no usable result, a result without `APPROVE` or `REQUEST CHANGES`, or an answer that cannot be parsed. That call is charged and counted, but it is not a review round: the checkpoint lists it in `reviewFailures` and every comparison between implementations and reviews leaves it out. Factory asks once more about the same code, reuses the passing local check result for that code instead of running the checks again, and tells the reviewer that the previous reply could not be accepted. If the second answer fails too, the run stops with the reason in `diagnostic`. The checkpoint rests at the review, nothing stays reserved, and `prompt --continue NAME` asks again. At most 3 calls per implementation round and 6 per task can fail this way. After that an unusable answer ends as an `uncertain` call, as before. A Codex phase schedule keeps the stop described above.

For example, suppose usage before review is 14 tokens and 18 costMicros. Cursor confirms 7 tokens and 9 costMicros but returns only the text `APPROVE` without a summary. Usage becomes 21 tokens and 27 costMicros. The Reviewer has one attempt and the event reports 7 tokens. Repeating the command cannot add another charge.

If the recorded spend exceeds a cap or a capped metric is unknown, `budget` takes precedence. Otherwise the run stays `uncertain` for manual inspection, including when the reported amount exactly matches the remaining allowance. If neither counter is trustworthy and the answer is unusable, expect `uncertain` and an unknown event. Check provider records before reconciling the cost. Do not replay the call.

### Diagnosing a failed launch

Check the immediate launch output. When available, `diagnostic` contains the provider, role, reason and exit code (null if unavailable). For parallel analysis it identifies the first failed slot with a diagnostic in slot order. The interactive prompt prints the category too. These hints come from local process errors and recognized CLI messages. They cannot establish billing or authorize a retry. Factory discards the raw error output and keeps the hints out of the checkpoint and usage ledger.

| Reason | What to check |
|---|---|
| `WORKSPACE_TRUST` | Open `cursor-agent` interactively in the exact working directory and inspect the project before deciding whether to trust it. Trust in a different checkout may not apply. |
| `AUTH`, `ACCESS_DENIED`, `MODEL_ACCESS` | Check the active account, organization policy and model access. For Claude use `claude --safe-mode auth status`. |
| `PERMISSION_DENIED` | Check the role's required actions and the allowed tools. For Claude, a denied call in an analysis slot, the planning call, the implementation or either review does not discard the reply or its cost: a review keeps its verdict. Cursor still rejects a reply with denied calls. `deniedTools` lists the tool names. To let a role read a file or folder outside the project, write its full path in the task (see [Files outside the project](#files-outside-the-project)). |
| `BILLING`, `RATE_LIMIT` | Check the provider account and quota. |
| `CLI_ARGUMENTS`, `ENOENT`, `EACCES` | Check the CLI version, executable, working directory and PATH. |
| `NETWORK`, `ETIMEDOUT`, `SIGNAL`, `ENOBUFS` | Check connectivity, process limits, timeout and output size. |
| `TEXT_BEFORE_JSON` | The result contains text before a summary object. Cursor can join progress updates and the final answer. Factory requests silent tool use and rejects mixed output. |
| `PROCESS_FAILED`, `PROVIDER_ERROR`, `INVALID_RESPONSE` | No specific cause was recognized. Inspect local CLI logs and the response contract. |

### Implementer permissions

Claude runs in safe mode without answering prompts, so permissions come only from Factory. The Implementer gets `--permission-mode acceptEdits` (edits inside the project) and `Bash`, with `git commit|push|reset|clean|stash|rebase|checkout|restore`, `sudo` and `rm -rf` denied: commits and history stay with you. A denied call did not run, and the reply is still kept and checked from the files. The Reviewer reads only (`Read,Grep,Glob`).

A Claude reply may open with a sentence or put the summary JSON in a code fence: Factory reads the summary object when it closes the text and holds nothing but `summary`. Cursor replies stay strict, because Cursor streams progress text into the same field. If a paid Claude implementation ends without any usable summary object, Factory keeps the call's tokens and cost, records the summary as missing and goes on to the checks and the code review: the result is judged from the files, not from the closing message. A call with no accounting at all still ends at `uncertain`.

### Files outside the project

Claude refuses reads outside the project when nobody can answer a prompt. A task can name such files: write the full path (`/home/me/Downloads/spec.pdf` or `~/Downloads/spec.pdf`) in the task text. For every Claude call of that task Factory then adds `--allowedTools Read(//path)`, so those files, and nothing else outside the project, become readable.

- A file allows that file only. A folder allows everything below it (`Read(//dir/**)`), so write a folder only if the whole tree may be read.
- The path must exist and is resolved through links first. Paths with spaces, commas or glob characters are skipped. At most 12 paths count.
- Never allowed, even when named: system folders (`/etc`, `/proc`, `/sys`, `/dev`, `/boot`, `/root`, `/run`), `/`, your home folder or a parent of it, secret folders (`.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.docker`, `.config/gcloud|gh|op`, keyrings) and secret file names (`id_*`, `*.pem`, `*.key`, `.env*`, `.npmrc`, `credentials*` and similar).
- Cursor, Grok and Codex keep their own sandbox rules. Writing outside the project is never granted.

### Failure log

Factory appends every failed or unusable call to `.agents/factory/failures/NAME.jsonl` (directory mode `0700`, file `0600`, 256 KiB cap, never followed through a link). A row has the time, role, slot, attempt, reason category, whether a retry follows, exit code, denied tool names, token and cost counters and a short excerpt (at most 1,500 characters) of what the provider printed or answered. The excerpt is the only place where provider output is kept. Factory never prints it, and `factory status NAME --json` shows the latest rows under `failures` without it. The file can hold fragments of the plan or of the reviewer's text, so treat it as private and delete it with the task. Writing the log never changes the outcome of a run.

### Recovery by phase

- **blocked** — Check access, the map, adapter files, limits and checkpoint. Restore the original paths and contents before retrying a resumable step. The binding includes the map, your own adapter files and the kit release (the version in its `package.json`), not the bytes of the kit's files. A fix inside one release does not end a running task. Installing a different release does, so finish or stop an unfinished task before running `update` to a new version. New automatic prompts also pin the selected CLI executable identities. For a reviewer identity collision or exhausted repairs, inspect the work manually.
- **uncertain** — Inspect the reserved role, running processes, OpenSpec files and worktree changes. Reconcile any provider usage manually. Factory keeps the reservation and will not repeat the call or switch providers. Use the manual step from `factory status NAME`.
- **verify** — Check the independent review and follow the verification command shown by Factory.

The repository tests use local CLI doubles and an offline packed consumer. They check routing, output parsing, session separation and accounting. They cannot establish access to a real provider or guarantee a particular model's behavior.
