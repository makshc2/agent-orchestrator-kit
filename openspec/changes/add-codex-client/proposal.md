## Why

In consumer projects OpenAI Codex lists only `.agents/skills/*` as `$name` and never sees `/opsx:*`, because `syncCommands` copies commands only to `.cursor/commands` and `.claude/commands/opsx`. Codex (GPT models) needs to be a fourth client beside Cursor, Claude Code, and Amp, using the same kit sources.

## What Changes

- Generate `/opsx:*` as repo skills `.agents/skills/opsx-<id>/SKILL.md` from `templates/.agents/commands/opsx-*.md`, and keep those skills out of the Cursor and Claude skill copies.
- Mark `opsx-*` and `subagent-*` explicit-only, and shorten kit skill descriptions to one sentence by joining clauses with `; `, keeping each subagent `Do NOT use` clause plus the `code-reviewer` and `FALLBACK ONLY` literals.
- Generate project `.codex/agents/<name>.toml` from `templates/.agents/subagents/*.md`, with a GPT rendering only for `developer_instructions`.
- Accept `codex` as a session platform, collect one cumulative Codex rollout record inside the existing persist, archive, and leftover windows, upgrade a repeated `session_id` by growth only, and add a `codex` bucket to `spendByPlatform`.
- Install an opt-in Codex hook adapter and seed Memory MCP (and the same `mcp-setup` servers) into `.codex/config.toml`.
- Treat Cursor, Claude Code, and Amp command, skill, and spend behavior as unchanged.
- Design: none

## Capabilities

### New Capabilities

- `codex-client`: repo skills for `/opsx:*`, explicit-only skill policy, Codex agent files, the version floor, the derived GPT instructions, and the Codex hook install.

### Modified Capabilities

- `change-metrics`: `codex` is a valid platform and a `spendByPlatform` key; persist/archive collect a fourth read-only adapter; OpenAI estimates are `costUsdEstimated` only.
- `agentic-factory-roadmap`: the parity principle covers Cursor, Claude Code, Amp Code, and Codex.
- `optional-mcp-setup`: MCP seeding writes the same servers into `.codex/config.toml` `[mcp_servers]`.
- `lean-archive`: `--platform codex` is not an invalid platform.

## Impact

- CLI and sync: `bin/agent-orchestrator.js` (`syncCommands`, `sync`, `generateAmpSubagentSkills`, `VALID_PLATFORMS`, `resolvePlatform`, `defaultSpendByPlatform`), `bin/session-client.js`, `templates/scripts/sync-local-agent-skills.sh`.
- Spend: `bin/spend-collect.js` and a new `bin/openai-cost-estimate.js`.
- Hooks: `bin/hooks/install.js`, `bin/hooks/workflow/owned-sync.js`, `bin/hooks/adapters/codex.js`, `templates/scripts/agent-hook-launcher.cjs`.
- Templates and docs: `templates/.agents/commands/`, `templates/.agents/subagents/`, `templates/.agents/skills/`, `templates/AGENTS.md`, `README.md`.
- Tests that enumerate clients (`test/smoke.test.js`, `test/spend-collect.test.js`, `test/session-client.test.js`, `test/hooks-*.test.js`, `test/instruction-text-consistency.test.js`, `test/fix-next-session-prompt.test.js`) are extended, not weakened.
- No new npm dependencies. Metrics schema stays version 2 and gains the `codex` key on the next write.

## Non-goals

- `~/.codex/prompts` (deprecated, global, not in git) and user-level `~/.codex/agents`.
- A legacy fallback for Codex releases that cannot select a custom agent by `name` (the bug fixed after 0.144.5).
- Changing Cursor, Claude Code, or Amp `/opsx:*` command files, Amp wrapper preamble, or their spend adapters.
- Deleting the `HARD STOP` strings the session-handoff spec and the current prompt tests require in the CLI prompt and the shared handoff rule.
- Phase 4 platform work (external orchestration runtimes, a control-plane API, dashboards).
- Putting tokens or other secrets in `.codex/config.toml`.

## Acceptance criteria

- After `init` or `sync`, `.agents/skills/opsx-quick/SKILL.md` exists with `name: opsx-quick`, and `.cursor/skills/opsx-quick/` and `.claude/skills/opsx-quick/` do not.
- `.codex/agents/spec-architect.toml` has `name`, `description`, and `developer_instructions`, and does not set `sandbox_mode`, `approval_policy`, or `mcp_servers`.
- `handoff --restore` with a parent process named `codex` records `pending.platform` `codex` and `clientSource` `codex-parent` even when a fresh Amp `session.json` exists. `CODEX_HOME` only relocates the sessions directory and does not by itself select `codex`. `--platform codex` and `AOK_PLATFORM=codex` override detection. `--platform foo` still fails before any archive move.
- A fixture rollout JSONL fills `spendByPlatform.codex` with `source` `codex-rollout`, `cacheReadTokens` from `cached_input_tokens`, and `costUsdEstimated` from the static OpenAI table; `costUsd` stays null when the file has no billed cost.
- Opt-in hook enable for `codex` writes `.codex/hooks.json` whose command sets `AOK_HOOK_CLIENT=codex`.
- `sync` upserts `[mcp_servers.memory]` in `.codex/config.toml` pointing at `node scripts/memory-mcp-launcher.cjs` and does not rewrite other tables.
- Subagent descriptions are one sentence and still contain `Do NOT use`. `code-reviewer` still contains `Use on request or before a PR/MR` and `Do NOT use for`. `session-handoff` still contains `FALLBACK ONLY`.
- A second persist of the same Codex `session_id` adds only the token growth over `sourceTotals`, and a resolved `codex` client does not attach Claude or Cursor rows unless `--collect` is set.
- `npx openspec validate add-codex-client --strict --type change` and `npx openspec validate --all --strict` pass, and the extended client tests pass.
