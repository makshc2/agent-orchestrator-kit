## 1. Installed workflow

- [x] 1.1 Reproduce missing package delivery offline
  Files: new file: test/factory-consumer-cli.test.js
  Do: Add a packed consumer test that installs a real npm pack tarball offline using local runtime dependencies in an isolated temporary prefix and runs factory --help from a separate Git project without kit sources.
  Done-when: The packed consumer test fails before implementation and passes after, listing intake, start, verify, resume and report.

- [x] 1.2 Bind project and package paths throughout Factory
  Files: scripts/factory.mjs, scripts/factory-workflow.mjs, test/factory.test.js, test/factory-workflow.test.js
  Do: Thread consumer cwd into intake file resolution, state, task reads, default factory execution and freshness. Invoke gates, bind, verify and both report paths via the absolute package CLI with that cwd. Preserve direct script defaults, callback injection and existing review, routing, retry and freshness logic.
  Done-when: node --test test/factory.test.js test/factory-workflow.test.js passes including coverage of a separate project root.

- [x] 1.3 Deliver installed commands and private state protection
  Files: package.json, bin/agent-orchestrator.js, scripts/factory-workflow.mjs
  Do: Ship scripts/factory.mjs and scripts/factory-workflow.mjs. Register factory intake NAME FILE, start NAME, verify NAME [--reviewed] and resume NAME using workflow with process.cwd(). Preserve JSON and failure codes, reject extra arguments, render executable npx agent-orchestrator-kit factory next commands while retaining opsx and human actions. Include .agents/factory/ in consumer ignore setup and ensure exclusion before private writes without clobbering rules or polluting stdout.
  Done-when: Offline packed intake emits parseable JSON and git check-ignore confirms its checkpoint is ignored.

- [x] 1.4 Expose read-only evidence
  Files: bin/agent-orchestrator.js
  Do: Share hooks report implementation with factory report NAME [--json] [--input FILE] using consumer cwd, matching validation, rendering and exit status without workflow setup or state writes.
  Done-when: The packed consumer test passes and both report commands return identical JSON for the same active change before intake.

## 2. Verification and delivery

- [x] 2.1 Exercise installed behavior offline
  Files: new file: test/factory-consumer-cli.test.js
  Do: Extend the packed fixture with a decoy consumer binary and deterministic check counter. Cover invalid arguments, Quick routing, rejected start, Standard success, Strict acknowledgement, retry guidance and exhaustion, ignored records, completed tasks, stale resume without reruns, unchanged package tree and hooks report parity for Markdown, JSON and valid and invalid relative input.
  Done-when: node --test test/factory-consumer-cli.test.js passes offline with freshness withdrawn after a source edit and no decoy invocation.

- [x] 2.2 Document consumer operation and record two packed trials
  Files: README.md, docs/factory-consumer-readiness.md
  Do: Document setup, intake JSON, all commands, review, pending tasks, ignored state and recovery. Run the local tarball offline from disposable clones of ../activity-watch at fa2bed3 and ../agent-factory-control-plane at a968b48. Reuse change materials from ~/orca/workspaces/activity-watch/fix-invalid-retry-after-dates and ~/orca/workspaces/agent-factory-control-plane/add-compact-session-metrics in copies only. Exercise all five operations without adapters, compare baseline checks and record reproducible steps, package identity, cwd, exit codes, evidence and limitations. Leave originals unchanged.
  Done-when: Both trials have recorded outcomes distinguishing baseline differences from delivery failures and the README gives a runnable installed sequence.

- [x] 2.3 Close Strict verification
  Files: openspec/changes/add-factory-consumer-cli/tasks.md
  Do: Keep this task pending through independent implementation review, resolve findings, run npm test, npx openspec validate add-factory-consumer-cli --strict and the full configured Strict checks. Mark complete only after review and verification succeed.
  Done-when: Independent approval and passing full Strict results are recorded before the final tick.
