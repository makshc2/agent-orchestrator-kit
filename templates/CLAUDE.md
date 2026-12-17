# {{PROJECT_NAME}} — Claude Code Context

> agent-orchestrator-kit v{{KIT_VERSION}} | OpenSpec pipeline

For new plain-language implementation tasks, follow `.agents/commands/factory-prompt.md` in chat. Skip questions, continuations, explicit commands and delegated roles.

In ongoing or restored Standard/Strict chats, only the parent follows `.agents/commands/factory-prompt.md#ongoing-corrections` for direct user corrections (`npx agent-orchestrator-kit learning record-correction`) and returned suggestions. Skip Quick and delegated roles. Never restart intake or infer approval.

See `AGENTS.md` and `.agents/rules/` for routing, HARD STOP, and CLI (`npx` only). Config: `.agents/orchestrator.yaml`.

```
/opsx:explore · /opsx:design · /opsx:propose · /opsx:review · /opsx:apply · /opsx:archive
```

Lean delegation: explore/design/propose/review spawn a mandatory specialist; apply is parent-driven from `tasks.md` + `apply-notes.md` (subagents optional for independent tasks); archive runs from a terminal or opted-in CI as `npx agent-orchestrator-kit archive <name> --sync` (`/opsx:archive` is the fallback) — no subagent. Review is two-tiered: `gate-check --review` (deterministic) before `spec-reviewer`; propose runs the same `gate-check --review` as a pre-gate and hands off to review only on exit 0; `gate-check --tasks` lints the Files/Do/Done-when task contract.

Session Start/Exit are parent-driven (canonical: `.agents/rules/session-handoff.mdc`): restore with `npx agent-orchestrator-kit handoff --restore`; exit — write `handoff.md`, run `npx agent-orchestrator-kit handoff <name>` (exit 0; optional `--collect`), paste the CLI prompt (after a green apply: the single archive line, for a terminal). `session-handoff` subagent is a fallback only. Do not start the next phase in this chat.

One active change. No `src/` in explore/design/review. After apply: build/lint. Skills: `.claude/skills/` (synced from `.agents/skills/`).

Cursor, Claude Code, Amp, and Codex run this kit, and Codex sees `$opsx-*` skills and project agents in `.codex/agents`.
