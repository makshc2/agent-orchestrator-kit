# Session Handoff

## Closed role
Implementer

## Change
- name: add-codex-client
- status: ready to archive
- tasks: 8/8
- review: approve
- last_role: Implementer

## Done
All eight tasks are checked. Codex is a fourth client: parent or fresh rollout detection, `opsx-*` skills kept out of Cursor and Claude copies, `.codex/agents/*.toml`, one rollout spend record with Codex-only growth, an opt-in hook adapter that names `AOK_HOOK_CLIENT=codex`, and `.codex/config.toml` seeded from the same MCP launchers. README, the CLI help, and the AGENTS/CLAUDE templates name Codex. The version floor is 0.145.0, the first changelog release after 0.144.5 that contains PR 33572; 0.144.6 does not. The kit has no lint or build script. `node --test` on the task 6.1 files passed 356/356. `npx openspec validate add-codex-client --strict --type change` and `npx openspec validate --all --strict` both exited 0.

## Decisions
- Codex version floor: 0.145.0 is the first changelog release after 0.144.5 that contains PR 33572; 0.144.6 does not.
- Codex parent detection: a Codex parent binds the newest matching rollout with no 2h cap; the 2h window applies only to the unmatched codex-rollout fallback.
- Codex spend growth: a new persist session with empty sourceTotals uses existingSourceTotals for the previous cumulative total, and cacheReadTokens is scaled only for the codex platform.

## Blocked
none

## Next command
`npx agent-orchestrator-kit archive add-codex-client --sync`

## Next role
none

## Attach
- `openspec/changes/add-codex-client/tasks.md`
- `openspec/changes/add-codex-client/apply-notes.md`
- `openspec/changes/add-codex-client/proposal.md`
- `openspec/changes/add-codex-client/design.md`
- `openspec/changes/add-codex-client/specs/codex-client/spec.md`
- `openspec/changes/add-codex-client/decisions.md`

## Subagents to spawn
none

## Constraints
- language: en
- Archive is a terminal or CI command. Do not spawn `spec-archiver` unless that CLI fails.
- Do not split this change.
- Keep Cursor, Claude Code, and Amp behavior unchanged.

## Runtime
- runtime: local
- agent_id: none

## Prompt

```text
npx agent-orchestrator-kit archive add-codex-client --sync
```
