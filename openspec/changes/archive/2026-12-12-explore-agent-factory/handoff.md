# Session Handoff

## Closed role
codebase-explorer

## Change
- name: explore-agent-factory

## Done
Compared factory workflow against existing roadmap, review, hooks and recovery.

## Decisions
Proposed only: pilot PR evidence and metrics, then human-approved rules. Evaluate extra reviewers offline.

## Blocked
none

## Next command
`/opsx:propose add-pr-evidence-report`

## Next role
spec-architect

## Attach
- `openspec/changes/explore-agent-factory/`

## Subagents to spawn


## Constraints


## Runtime
- runtime: local
- agent_id: none

## Prompt

```text
/opsx:propose add-pr-evidence-report

You are the conductor for the next role session of change `explore-agent-factory`.
Reply language: English (`project.agent_language: en`). Do not mix phases: the next role starts in a NEW chat after HARD STOP.

## Role
- Next role / phase subagent: `spec-architect`
- Amp: spawn isolated skill `subagent-<phase-specialist>` with fresh context — the specialist body never runs in Amp's main thread.
- Cursor / Claude: spawn `.cursor/agents/<name>.md` / `.claude/agents/<name>.md`.
- The parent is conductor-only: verify the report, do not do the specialist's work.

## Start
`npx agent-orchestrator-kit handoff explore-agent-factory --restore` is the canonical briefing (handoff.md, decisions.md, Attach). Read `openspec/changes/explore-agent-factory/handoff.md` only if restore failed. Only then spawn the phase specialist. Free-form "continue" / "next" with one active change = `Handoff.next_command`.

## Context (self-contained)
- Closed role: codebase-explorer
- Change: explore-agent-factory
- Done:
Compared factory workflow against existing roadmap, review, hooks and recovery.
- Blocked:
none
- Attach:
- `openspec/changes/explore-agent-factory/`
- Subagents for this session:
- `phase specialist`
- Constraints:
do not mix phases; do not write outside the role allowed paths
- status: in-progress

## Exit HARD STOP (you are NOT done until this succeeds)
Write `openspec/changes/explore-agent-factory/handoff.md` → `npx agent-orchestrator-kit handoff explore-agent-factory` (exit 0) → paste CLI stdout as one fenced block (first line `/opsx:…`, not shortened, no banner) → stop.
Full protocol: `.agents/rules/session-handoff.mdc`. OpenSpec files are the source of truth.
```
