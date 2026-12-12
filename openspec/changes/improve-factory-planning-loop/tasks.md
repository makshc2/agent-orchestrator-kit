## 1. Planning loop

- [x] 1.1 Cover automatic planning and fixture compatibility
  Files: test/factory-agents.test.js, test/factory-codex-adapter.test.js
  Do: Supply controlled green gate results in existing isolated runAgents fixtures. Add a temporary offline project using the real local gate and installed OpenSpec with a fake Architect that omits Non-goals and Acceptance criteria then fixes both from previous. Assert the default path rechecks and pauses for independent review.
  Done-when: The real gate regression fails before implementation and passes afterward with two Architect calls, both missing headings reported together and no code launch.

- [x] 1.2 Check plans and construct private feedback
  Files: scripts/factory-agents.mjs
  Do: Default to process.execPath with module-relative bin/agent-orchestrator.js gate-check --review NAME --json in run cwd without shell, with offline dependencies, timeout and 64 KiB stream bounds. Validate exit, pass and errors together. Join all actionable errors in order into inert previous within 4096 characters. Ignore warnings and block on unavailable, unsafe, inconsistent or oversized results. Keep streams and diagnostics out of CLI and checkpoints.
  Done-when: A mixed report yields all errors only, and invalid or excessive output yields a private stop without partial feedback.

- [x] 1.3 Persist bounded planning progress
  Files: scripts/factory-agents.mjs
  Do: Gate every valid Architect reply after saving shared usage under reservation. Retry automatically with latest in-memory feedback twice at most. Validate and reserve planningRepairs from zero through two independently of repairs. Preserve legacy phases with absent counter, binding, caps, null totals and uncertain launch handling. Persist terminal planning stops separately from code blocks. Break on green for review and retain approved workflow start and plan checks on resume.
  Done-when: Three failed attempts stop durably, each reply counts once, and green preserves all code repairs and requires independent review before implementation.

## 2. Adapter and verification

- [x] 2.1 Specify initial and repair prompts
  Files: scripts/factory-codex-adapter.mjs, test/factory-codex-adapter.test.js
  Do: Require exact level-two Why, What Changes, Capabilities, Impact, Non-goals and Acceptance criteria headings. Direct Architect to fix every reported defect only within allowed planning files, preserve unaffected content and leave review independent. Test null and instruction-like previous data without changing the request schema.
  Done-when: Prompt tests verify all headings, focused repair instructions and inert feedback.

- [x] 2.2 Verify failure boundaries offline
  Files: test/factory-agents.test.js, test/factory-codex-adapter.test.js
  Do: Cover successive different failures with warnings, third failure, unavailable gate, timeout, malformed and oversized feedback, private output and state, token and cost limits including unknowns, separate repair counts, interruption, repeated runs, legacy checkpoints and denied workflow start. Run only the two focused offline test files with fake providers.
  Done-when: node --test test/factory-agents.test.js test/factory-codex-adapter.test.js passes including the real local gate regression and no-replay assertions.

- [x] 2.3 Document operator usage
  Files: docs/agent-factory-plan.md
  Do: Document local prerequisites, automatic checks, two planning repairs, shared limits, private failure handling, checkpoint compatibility, inspection after interruption and the independent review and approved resume sequence.
  Done-when: The guide shows the run and resume commands and distinguishes review, budget, blocked planning and uncertain outcomes.

- [x] 2.4 Operator only — complete final verification
  Files: openspec/changes/improve-factory-planning-loop/tasks.md
  Do: Leave this task open during implementation. The operator runs the full repository suite and verifies independent approval and workflow handoff before marking it complete.
  Done-when: The operator confirms the full suite passes and code work remains gated by approved workflow start.
