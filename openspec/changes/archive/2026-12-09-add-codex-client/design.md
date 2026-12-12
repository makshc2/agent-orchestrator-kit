## Context

`syncCommands` in `bin/agent-orchestrator.js` copies `.agents/commands/opsx-*.md` to `.cursor/commands` and `.claude/commands/opsx` only. Codex loads skills from `.agents/skills` and shows them as `$name`. It does not load those command files, so `/opsx:*` never appears.

Cursor, Claude Code, and Amp already share `.agents/` plus per-client projections (command files, Amp `subagent-*` wrappers, `.mcp.json`, `.amp/settings.json`). This change adds Codex as a fourth projection. `pipeline.require_design_brief` is false in `templates/orchestrator.yaml`; there is no design brief.

Codex mechanisms used here are the ones in the current docs: skills under `.agents/skills/<name>/SKILL.md` with optional `agents/openai.yaml`; project agents in `.codex/agents/<name>.toml`; hooks in `.codex/hooks.json` with stdin field `hook_event_name`; MCP servers in `.codex/config.toml` `[mcp_servers]`.

## Goals / Non-Goals

**Goals:**

- One source for `/opsx:*` (the command file), projected to a Codex/Amp skill named `opsx-<id>`.
- Project-scoped Codex agents generated from `templates/.agents/subagents/*.md`.
- `codex` as a platform for restore, persist, archive, and `spendByPlatform`, with a read-only rollout adapter.
- Opt-in hooks and Memory MCP seeding that match the existing client install style.

**Non-Goals:**

- `~/.codex/prompts`, `~/.codex/agents`, or any global Codex config.
- A compatibility path for Codex releases that cannot select a custom agent by `name`.
- Editing Cursor, Claude, or Amp command files, the Amp spawn preamble, or their spend parsers.
- Removing `HARD STOP` from the CLI next-session prompt or from `templates/.agents/rules/session-handoff.mdc`.
- Bumping `metrics.json` past schema version 2.

## Decisions

### Skills, not custom prompts

Generate `.agents/skills/opsx-<id>/SKILL.md` on `init`, `update`, and `sync` (the same call sites as `generateAmpSubagentSkills`) and from `templates/scripts/sync-local-agent-skills.sh`. `name` is the filename stem (`opsx-quick`), not the command frontmatter `name: /opsx-quick`. The body is the command body, so Amp and Codex read one text. Do not add these directories under `templates/.agents/skills/`; they are generated, like Amp wrappers, and must stay out of `skills.kit`.

Alternative rejected: `~/.codex/prompts`. Codex deprecates that directory, it is global, and it is not in the consumer git repo.

### Keep opsx skills out of Cursor and Claude skill folders

`copyDir` / owned-sync / the shell `rsync` already skip `subagent-*` so Amp wrappers are not a second copy of native subagents. Apply the same skip to `opsx-*`. Command sync to `.cursor/commands` and `.claude/commands/opsx` stays as it is, so those IDEs keep `/opsx:*`.

### Owned sync gate

`TARGETS` in `bin/hooks/workflow/owned-sync.js:13` gains `codex`. `target === 'all'` (`owned-sync.js:25`) returns cursor, claude, amp, and codex. An unknown target (`owned-sync.js:24`) still returns only cursor, claude, and amp. `SYNC_TARGETS` in `bin/hooks/install.js:477` and the owned-sync policy error at `bin/hooks/install.js:567` accept the same set: `all`, `cursor`, `claude`, `amp`, `codex`.

`opsx-*` skills are shared files under `.agents/skills/`. Generate them on init, update, and every sync, including `sync --owned` for every target. The skill copy walk at `owned-sync.js:113` skips a first path segment that starts with `opsx-` or `subagent-`. Stale removal at `owned-sync.js:251` deletes the directory `.agents/skills/opsx-<id>/` when the command file is gone and the delivered `SKILL.md` digest is unchanged. That removal is not gated on a client. A locally edited `SKILL.md` stays and is a conflict. `wrapperHasExtras` (`owned-sync.js:181`) ignores `agents/openai.yaml` and still treats any other extra file as a reason to keep a stale `subagent-*` directory.

`.codex/agents/<name>.toml` is staged only when the active set contains `codex` (`all` or `codex`). Removal of those toml entries runs only then. `sync --owned --target cursor` does not delete `.codex/agents`.

`status` does not pass `opsx-*` through `skillHealthState` (`bin/agent-orchestrator.js:4160`); those names are not in `skills.kit`. After the subagent wrapper line (`bin/agent-orchestrator.js:4215`) it prints `opsx skills: ok (<ok>/<total>)` when every generated skill matches its command, or `opsx skills: opsx-quick stale/missing (<ok>/<total> ok)` listing the drifted names. Exit stays 0.

### Explicit invocation for generated skills

Codex builds the skills list from name, path, and description, capped at about 2% of the context window or 8000 characters, and it shortens descriptions first. Write `.agents/skills/<name>/agents/openai.yaml` with `policy.allow_implicit_invocation: false` for every `opsx-*` and `subagent-*` skill. Leave other kit skills implicit. One sentence means the parsed frontmatter `description` contains no period followed by whitespace and a letter (`/\. [A-Za-zА-Яа-яІіЇїЄєҐґ]/`). Join existing sentences by replacing that `. ` with `; `. Do not otherwise rewrite the words. That keeps `ALWAYS use for` / `Use`, `Do NOT use`, `code-reviewer`'s `Use on request or before a PR/MR` and `Do NOT use for`, and `session-handoff`'s `FALLBACK ONLY`, so `openspec/specs/pipeline-subagents/spec.md:33` and `:270` stay satisfied without a pipeline-subagents delta. `CRITICAL` and `MUST NOT` stay out of those descriptions. They remain in skill bodies, the Amp wrapper preamble, the CLI prompt, and `session-handoff.mdc`.

### Agents are toml projections

`.codex/agents/<name>.toml` sets `name`, `description`, and `developer_instructions`. `developer_instructions` is a generated rendering of the subagent body: imperative steps, no shouted `CRITICAL` / `MUST NOT`, and without `AMP_SPAWN_PREAMBLE` (that preamble is for the Amp skill wrapper). Do not write `sandbox_mode`, `approval_policy`, or `mcp_servers`; Codex ignores them in an agent file, so a read-only role keeps "do not edit files" in the instructions. Set `model_reasoning_effort` only when the source frontmatter has that key. Do not invent a per-role model.

Shared `AGENTS.md`, rules, and opsx command bodies stay the single copy used by Cursor, Claude, and Amp. The CLI prompt and `session-handoff.mdc` keep the literal `HARD STOP` exit text. A full strip of that phrase would contradict the session-handoff spec and `test/fix-next-session-prompt.test.js`.

Alternative rejected: a hand-maintained `templates/.codex/` tree of prompts. It would drift from the subagent sources.

### Version floor

Support only Codex releases in which `spawn_agent` selects a project agent by the toml `name` (openai/codex issue 15250, fixed by PR 33572, after 0.144.5). Document that floor in the README at apply time from the Codex changelog. Do not add a prompt-only fallback for older CLIs.

### Platform detection

Add `codex` to `VALID_PLATFORMS` in `bin/agent-orchestrator.js` and `bin/session-client.js`. `--platform` and `AOK_PLATFORM` stay first and still reject unknown values. There is no session env var analogous to `AMP_CURRENT_THREAD`.

`detectSessionClient` order stays: Amp env, Cursor env, Claude env, then parent comm, then disk hints. A parent comm of `codex` (or a name that starts with `codex`) returns `codex-parent` before the Amp `session.json` fallback, matching how an `amp` parent wins. If nothing else matched, use the newest `rollout-*.jsonl` under `~/.codex/sessions` whose mtime or `session_meta.payload.timestamp` is within the same 2h window as `AMP_TTY_MAX_AGE_MS`, and whose `session_meta.payload.cwd` equals the project cwd. `threadId` is `payload.session_id` when that file is chosen, otherwise null. A set `CODEX_HOME` is only a storage root (`CODEX_HOME/sessions`, else `~/.codex/sessions`). It MUST NOT by itself mark the session as Codex.

### Spend

Schema version stays 2. `defaultSpendByPlatform` and the by-platform table gain a `codex` key with the same nullable fields. Legacy files gain the key on the next merge.

`collectCodex` reads rollout JSONL from a temp `HOME` in tests. Record shape, confirmed from the rollout files Codex writes:

- `type: session_meta` → `payload.cwd`, `payload.session_id`
- `type: turn_context` → `payload.model`
- `type: event_msg` and `payload.type: token_count` → `payload.info.last_token_usage` (that turn) and `payload.info.total_token_usage` (cumulative)

One source per file, including `rollout-*.jsonl` nested under the sessions directory. Id is `session_id`. Tokens come from the last `token_count` event's `total_token_usage`, which equals the sum of distinct per-turn `last_token_usage` values. Do not sum every snapshot: a repeated event can repeat `last_token_usage` while `total_token_usage` stays still. `totalTokens` is `total_token_usage.total_tokens` when that value is a finite number, otherwise `input_tokens` plus `output_tokens`. Map `cached_input_tokens` to `cacheReadTokens` and `output_tokens` to `outputTokens`. Do not add `reasoning_output_tokens` on top of `output_tokens`; on current rollouts reasoning is already inside `output_tokens`. `source` is `codex-rollout`. Set source `at` to the top-level `timestamp` of that same last `token_count` event. Missing directory: no rows, a note, exit 0. No network and no new npm package.

There is no Codex-only window. A file is inside the active window only when that `timestamp` passes `inWindow` (`bin/spend-collect.js:117`): not before `windowStart` and not after `windowEnd`. A missing timestamp excludes the file. Persist passes `collectWindowStart` (`bin/agent-orchestrator.js:2060`) through now from `metricsRecordSessionEnd` (`bin/agent-orchestrator.js:2894`). Archive passes the same helper through now from `metricsFinalizeArchive` (`bin/agent-orchestrator.js:2965`). Leftover passes `session.endedAt` through `leftoverEnd` from `attachLeftoverSources` (`bin/agent-orchestrator.js:2499`). File mtime stays a detection signal only.

Dedup uses the shared filter at `bin/spend-collect.js:927`. A new `session_id` records the full cumulative total. An id already in any session `sourceIds` (`existingSourceIdSet`, `bin/agent-orchestrator.js:2167`) is dropped when `totalTokens` is not greater than `existingSourceTotals[id]` (`bin/agent-orchestrator.js:2157`). When it is greater, add only the growth: scale `inputTokens`, `outputTokens`, `totalTokens`, `cacheReadTokens`, and `costUsdEstimated` by `(next - previous) / next`, the ratio in `compactCollectedDelta` (`bin/agent-orchestrator.js:2249`). Use `existingSourceTotals[id]` as `previous` when the collecting session has no entry. Store the new cumulative total in that session's `sourceTotals[id]` and keep the id once in its `sourceIds`. Do not add the previous cumulative total again. Do not change that ratio for cursor, claude, or amp sources.

`bin/openai-cost-estimate.js` holds a static per-million table (input, cached input, output) and a fallback, same style as `bin/claude-cost-estimate.js`. Codex `input_tokens` includes `cached_input_tokens`. Uncached tokens are `max(0, inputTokens - cacheReadTokens)`. Charge uncached tokens at the input rate, cached tokens at the cached rate, and `outputTokens` at the output rate. Do not charge the full input total at the input rate as well. Results go to `costUsdEstimated` only. `costUsd` stays null when the rollout has no billed amount.

Resolved-client selection stays the existing `platforms` array. Persist sets it at `bin/agent-orchestrator.js:2889` and archive at `bin/agent-orchestrator.js:2961`: undefined when `--collect` is set, `[platform]` when the platform is set, and `[]` otherwise. `collectSpend` runs a name only when it is in `PLATFORMS` (`bin/spend-collect.js:868`). `platforms: ['codex']` runs only `collectCodex`. `--collect` leaves `platforms` undefined and runs all four adapters. Leftover selection is `leftoverCollectPlatforms` (`bin/agent-orchestrator.js:2460`): add `codex` beside `amp`, `cursor`, and `claude`, so `last.platform === 'codex'` returns `['codex']` and does not read the Cursor hook file. A null platform still does not run all four adapters. Cursor, Claude, and Amp adapter code paths stay.

### Hooks

`HOOK_CLIENTS` gains `codex`. The installed command is `AOK_HOOK_CLIENT=codex node scripts/agent-hook-launcher.cjs`. `templates/scripts/agent-hook-launcher.cjs` maps any payload that has `hook_event_name` to `claude` when that env var is absent, and Codex uses the same field name. Do not change that fallback. Register the events both clients document and the Claude adapter already maps: `SessionStart`, `SubagentStart`, `SubagentStop`, `PreToolUse`, `PostToolUse`, `PreCompact`, `PostCompact`, `SessionEnd`. The adapter marks a capability supported only when a fixture verifies it. Hooks stay opt-in; Codex still requires the user to trust the project and review the hook (`/hooks`).

### MCP

Upsert `[mcp_servers.memory]` in `.codex/config.toml` from the same `memoryServerConfig()` object used for `.mcp.json` (`command = "node"`, `args = ["scripts/memory-mcp-launcher.cjs"]`). Create the file when missing. If the file exists, add or replace only that table when it is not already the launcher, and leave every other table byte-stable aside from that table. `mcp-setup` writes the same detected VCS server and `browser` into `[mcp_servers.<name>]`. No tokens in the file. Ship `templates/.agents/codex.config.toml.example` next to the JSON examples.

## Risks / Trade-offs

- [A fresh rollout whose cwd matches can label a plain terminal session as Codex] → only after Amp, Cursor, and Claude miss, and only inside the 2h window.
- [Summing `last_token_usage` double-counts snapshot repeats] → persist `total_token_usage` from the last `token_count` event.
- [Adding `reasoning_output_tokens` to `output_tokens` double-counts] → store `output_tokens` as `outputTokens`.
- [Long MODIFIED descriptions stay over 500 characters] → the edits keep every existing scenario; OpenSpec 1.4.1 reports that length as INFO. New requirements stay within 500 characters.
- [`.codex/hooks.json` does nothing until the user trusts it] → document the trust step; install remains explicit opt-in.
- [Skill-list budget is still tight] → `opsx-*` and `subagent-*` are explicit-only and descriptions are one semicolon-joined sentence that still contains the pipeline-subagents trigger clauses.
- [README still says three clients in places that name an example of Amp plus Cursor plus Claude] → `README.md:961` and `README.md:1293` stay as that billed-plus-estimated example. The client-list lines in task 5.2 change to four.
- [Five delta specs and more than eight tasks] → slice proposal is in the architect report; this change stays one change because the explore decision locked a single `add-codex-client` scope.

## Migration Plan

- Consumers get the new files on `update` or `sync`. No manual prompt install.
- Existing `metrics.json` files gain `spendByPlatform.codex` on the next write. Version stays 2. Cursor, Claude, and Amp numbers are not recomputed just to add the key.
- Rollback is reverting the kit version. Generated `opsx-*` skills and `.codex/agents/*.toml` are regenerated by sync; removing the generator and re-syncing deletes stale `opsx-*` skills the way stale Amp wrappers are deleted.

## Open Questions

- The exact minimum Codex version string is the first release after 0.144.5 that contains PR 33572. Record that string in the README during apply; do not guess it in this design.
- The numeric OpenAI rates are the published per-million table copied into `bin/openai-cost-estimate.js` during apply. The spec checks the table against itself (cached rate vs input rate, uncached = input minus cached, fallback `costSource`), not a hard-coded price.
- Parity scenario titles that still say three IDEs are renamed in the `agentic-factory-roadmap` and `optional-mcp-setup` deltas to four clients. The scenario steps stay.
