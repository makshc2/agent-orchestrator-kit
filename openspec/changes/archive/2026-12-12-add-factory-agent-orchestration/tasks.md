## 1. Local agent conductor

- [x] 1.1 Dispatch a trusted adapter and checkpoint planning
  Files: new file: scripts/factory-agents.mjs, new file: test/factory-agents.test.js
  Do: Add node scripts/factory-agents.mjs run NAME ABSOLUTE_ADAPTER.mjs LIMITS.json for existing Standard/Strict proposal intake (factory-safe names). Limits: repairs nonnegative safe integer, optional positive safe integers tokens and costMicros. Launch Architect via process.execPath argv without shell in repo cwd with timeout/output bounds, JSON stdin {name,tier,identity,role,changeDir,previous,remaining}, stdout {agent,summary,tokens,costMicros} with bounded nonblank strings and nonnegative safe integer or null usage. Atomically persist private ignored .agents/factory/agents/NAME.json before and after each launch. Bind name, intake identity/tier, adapter path+bytes and limits. Pause for /opsx:review. Refuse uncertain launches (timeout, failure, invalid reply or interrupted reservation) and changed bindings without replay. Print safe JSON phase, usage and next action only.
  Done-when: node --test test/factory-agents.test.js exercises a real temporary Node adapter, Quick rejection, invalid replies, identity drift, inert ticket text and interrupted launch without replay.

- [x] 1.2 Continue through review and bounded repair
  Files: new file: scripts/factory-agents.mjs, new file: test/factory-agents.test.js
  Do: Repeat run after plan approval. Before each code role use existing workflow start requiring apply, bind workflow run digest and startedAt, reject drift. Launch Implementer and fresh Reviewer via 1.1 with previous summary, require distinct implementer/reviewer agent IDs and Reviewer verdict APPROVE or REQUEST CHANGES. Feed changes back and repeat within repairs. Sum tokens and costMicros independently (null sticky), reject overflow, stop dispatch at configured cap or unknown capped total. Persist every transition. Exit nonzero on blocks. APPROVE ends at explicit workflow verify guidance (Strict requires operator --reviewed). Repeated approval handoff never launches agents. Use injected workflow in isolated tests.
  Done-when: node --test test/factory-agents.test.js proves failed gates, plan drift, feedback delivery, independent identity, repair exhaustion, unknown and capped usage, exact totals and completed resume.

## 2. Live pilot

- [x] 2.1 Demonstrate and document the local contract
  Files: docs/agent-factory-plan.md
  Do: Document CLI, JSON protocol, trusted local adapter duties, one operator, review pause, uncertainty recovery, usage and manual verification limits in Ukrainian. Exercise isolated real subprocess adapters with one repair and completed resume via the integration tests. Record results in handoff, distinguishing fixtures from live reviewers. Obtain independent code review from a fresh read-only subagent on this change before Strict verify. Do not launch external providers.
  Done-when: With 2.1 pending run node scripts/factory-workflow.mjs verify add-factory-agent-orchestration --reviewed for the configured full suite. After final tick resume must report human-pr without another test launch.
