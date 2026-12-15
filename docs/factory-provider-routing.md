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

## Limits and recovery

Use a limits JSON with a nonnegative `repairs` count. For example, `{"repairs":1,"tokens":500000,"reviewerReserve":{"tokens":50000}}` reserves 50,000 tokens for review. Factory checks usage between calls. A single call can exceed the balance.

Claude Code and Cursor must accept stdin and emit one successful JSON result with a session ID and a JSON answer inside the result string. Factory reads only explicit `usage.total_tokens` and `costMicros`. The total in the local test fixture is synthetic. Cursor may return only input, output and cache fields. In that case the total is `null`. An unknown capped metric stops the run at `budget`. Inspect usage before continuing manually. A valid review response without an accepted verdict still counts toward usage.

- **blocked** — Check access, the map, adapter files, limits and checkpoint. Restore the original paths and contents before retrying a resumable step. The binding includes the map and adapter code. It does not pin external CLI installations or PATH. For a reviewer identity collision or exhausted repairs, inspect the work manually.
- **uncertain** — Inspect the reserved role, running processes, OpenSpec files and worktree changes. Reconcile any provider usage manually. Factory keeps the reservation and will not repeat the call or switch providers. Use the manual step from `factory status NAME`.
- **verify** — Check the independent review and follow the verification command shown by Factory.

The repository tests use local CLI doubles and an offline packed consumer. They check routing, output parsing, session separation and accounting. They cannot establish access to a real provider or guarantee a particular model's behavior.
