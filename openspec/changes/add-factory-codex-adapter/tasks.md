## 1. Codex adapter

- [x] 1.1 Validate requests and build role prompts
  Files: new file: scripts/factory-codex-adapter.mjs, new file: test/factory-codex-adapter.test.js
  Do: Validate the scripts/factory-agents.mjs stdin contract (factory-safe name, exact cwd/openspec/changes/NAME, Standard/Strict, supported role, nonblank identity, previous summary or null, remaining repairs and optional token/cost limits). Build fixed role prompts with JSON data and readKnowledge/renderKnowledge from bin/project-knowledge.js using change path and safe tasks.md Files paths, Reviewer mapped to Spec Reviewer. Architect writes only proposal/design/specs/tasks. Implementer follows approved plan, feedback and leaves last task pending. Reviewer reads tasks, delta specs and actual changes including untracked files, writes no files. No recursive dispatch.
  Done-when: node --test test/factory-codex-adapter.test.js covers all role prompts, scoped knowledge, bad inputs and inert ticket and feedback.

- [x] 1.2 Execute Codex and return measured replies
  Files: new file: scripts/factory-codex-adapter.mjs, new file: test/factory-codex-adapter.test.js
  Do: Invoke fresh codex exec in cwd with stdin prompt, no shell, --ephemeral --json --ignore-user-config, approvals never, Reviewer read-only and others workspace-write. Use temporary private --output-schema and --output-last-message files with cleanup. Limit runtime below 300s and bound output. Validate nonblank summary <=4096 and review verdict APPROVE or REQUEST CHANGES. Require successful JSONL thread.started and turn.completed, agent from thread ID, tokens safe input_tokens + output_tokens without adding cached tokens (absent usage null), costMicros null. Emit only conductor JSON. Reject malformed/failed runs nonzero with generic errors. Test fake codex via isolated PATH including runAgents with injected start, one repair and completed resume.
  Done-when: node --test test/factory-codex-adapter.test.js proves argv, distinct sessions, feedback, usage, timeout, output bounds, invalid verdict, process failure, redaction and no approval replay without provider access.

## 2. Live pilot

- [x] 2.1 Document and verify
  Files: docs/agent-factory-plan.md
  Do: Document opt-in absolute adapter path, CLI/login prerequisites, data sharing, trusted checkout, unknown costs and budgets, review and recovery in Ukrainian. Exercise one real read-only Reviewer invocation in an isolated temporary Git repo with synthetic tasks/spec and no project data using authenticated Codex if available. Record observed usage or concrete limitation in handoff. Obtain independent code review from a fresh read-only subagent before Strict verify.
  Done-when: With 2.1 pending node scripts/factory-workflow.mjs verify add-factory-codex-adapter --reviewed yields full PASS. After final tick resume shows human-pr without rerunning tests.
