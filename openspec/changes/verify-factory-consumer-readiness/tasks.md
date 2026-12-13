## 1. Offline consumer evidence

- [x] 1.1 Reproduce package delivery
  Files: new file: docs/factory-consumer-readiness.md
  Do: Write a Ukrainian runbook with exact commands. In a temporary root with isolated home, Git config and hooks, clone --no-local ../activity-watch at fa2bed3 and ../agent-factory-control-plane at a968b48 on local branches. Use synthetic GitLab and GitHub origins respectively for detection only. Pack this kit once, npm install its tarball offline for both clones and run the installed CLI update in each. Record prerequisites, version, package identity, executable resolution, working directories, outcomes and cleanup. Keep credentials and network out of the pilot.
  Done-when: Both bases have reproducible setup and sanitized installation and update results with explicit reasons for any blocked step.

- [x] 1.2 Exercise Git review enforcement
  Files: new file: docs/factory-consumer-readiness.md
  Do: In both disposable clones from 1.1 document initial wiring and connect the installed gate only in clone-local hooks. Give exact commands for actual Git commits with equivalent staged source edits in one synthetic change with required review missing, required review approved and disabled review missing. Capture exit codes, diagnostics and HEAD movement.
  Done-when: Both consumers show observed versus expected block, pass and pass with any deviation or blocker explained.

- [x] 1.3 Check clients and decisions
  Files: new file: docs/factory-consumer-readiness.md
  Do: In each offline clone document and run installed status, sync and status. Inspect skill artifacts and static VCS MCP selection and launchers for Cursor, Claude Code, Amp and Codex. Read a tracked decision from Git and check local evidence of Memory mirroring without contacting services. Include exact commands and redact private content.
  Done-when: Each consumer has before and after skill health, a client matrix, Git recovery results and explicit limits on live MCP and Memory evidence.

- [x] 1.4 Simulate handoff
  Files: new file: docs/factory-consumer-readiness.md
  Do: In each disposable clone replace the synthetic origin with its own temporary bare local remote. Document and run installed handoff and --cloud-check with persisted local then cloud runtime on dirty artifacts, then cloud after commit before push and after local upstream push. Verify upstream matches HEAD. Record commands, reasons and codes.
  Done-when: Both consumers compare results against local warning with zero exit without push, two cloud rejections and clean synchronized success, explaining deviations and blockers.

## 2. Decision and verification

- [x] 2.1 Assess installed Factory and Phase 4
  Files: new file: docs/factory-consumer-readiness.md, docs/pilot-factory-cross-project.md
  Do: Document exact offline inspections of packed files and installed entry points for start, verify, report and resume targeting each consumer root. Record unsupported operations without adapters or node_modules substitutions. Clean up disposable resources, check originals unchanged, link the guide from the prior pilot and recommend next steps against the roadmap phases 1–3, reserving Phase 4 for separate exploration and change.
  Done-when: The link resolves and the recommendation cites evidence and gaps for both consumers and all four operations.

- [x] 2.2 Verify the complete report
  Files: new file: docs/factory-consumer-readiness.md, docs/pilot-factory-cross-project.md
  Do: Obtain independent review of replay commands, evidence, isolation and redaction. Resolve findings, run npx --offline openspec validate verify-factory-consumer-readiness --strict and full Strict workflow verification for this change. Leave this task open until both review and checks pass.
  Done-when: Independent approval, successful strict validation and a full Strict PASS are recorded for the reviewed work before ticking this task.
