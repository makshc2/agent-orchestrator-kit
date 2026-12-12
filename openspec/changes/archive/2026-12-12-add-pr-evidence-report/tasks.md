## 1. Collect evidence

- [x] 1.1 Keep quick inexpensive and label both paths
  Files: templates/.agents/commands/opsx-quick.md, templates/.agents/commands/opsx-apply.md, templates/.agents/skills/openspec-apply-change/SKILL.md, test/opsx-quick.test.js
  Do: Append one Done line like `quality: quick review=APPROVE build=PASS lint=PASS tests=PASS scope=narrowed` using observed results only (full mode for ordinary apply). Use actual verdict or not-required/unknown, PASS/FAIL/TIMEOUT/STALE/SKIPPED/UNAVAILABLE and full/narrowed/unknown scope. Keep tests line, minimal artifacts, strict validation, policy review, normal checks and green exit. Route API expansion, broad refactors or unresolved review after retry to blocked full proposal.
  Done-when: `node --test test/opsx-quick.test.js` checks both review policies, escalation, existing archive line and summary without extra agents, reruns, export or scans.

- [x] 1.2 Read scoped verification data
  Files: bin/hooks/store.js, bin/hooks/workflow/evidence.js, new file: bin/hooks/workflow/pr-report.js, new file: test/pr-report.test.js
  Do: Add a read-only listing of primary verification-evidence keys for one project/worktree/change, avoiding creation, pruning and backup promotion. Reuse verifier configuration parsing and fingerprint options. Flag unreadable records and missing data.
  Done-when: `node --test test/pr-report.test.js` confirms worktree isolation, corrupt primary detection and unchanged filesystem with absent or populated state.

- [x] 1.3 Classify current checks
  Files: new file: bin/hooks/workflow/pr-report.js, new file: test/pr-report.test.js
  Do: Recompute fingerprint once. Preserve original outcome and scope per key. Missing or corrupt evidence gives UNAVAILABLE. A documented no-command skip gives SKIPPED. For executions, check for drift first. An unstable run or a mismatch between available pre/post/current fingerprints or base commands gives STALE even for `not-run`. Without drift, `not-run` gives UNAVAILABLE. Fresh timeout gives TIMEOUT, failure including accepted gives FAIL with acceptance disclosed, full/narrowed success gives PASS for that scope only.
  Done-when: `node --test test/pr-report.test.js` covers six statuses, dirty edits at same HEAD, config drift, accepted failure and narrowed success without full credit. Assert that `not-run` with `unstable: true` and differing pre/post fingerprints counts only as STALE and retains its original `not-run` outcome, while `not-run` without evidence of drift counts only as UNAVAILABLE.

## 2. Build and export the snapshot

- [x] 2.1 Validate traceability and review data
  Files: new file: bin/hooks/workflow/pr-report.js, new file: test/pr-report.test.js
  Do: Index ADDED/MODIFIED delta headings as capability#heading and task checkbox IDs. Accept optional JSON {version:1,change,links:[{requirement,task,check}],findings:[{id,severity,state,summary}]} with nonempty strings, severity critical/high/medium/low and state open/resolved. Reject malformed fields, wrong version/change, duplicate IDs and unknown references.
  Done-when: `node --test test/pr-report.test.js` demonstrates linked and unlinked requirements, unknown review when absent and rejection of each invalid input class.

- [x] 2.2 Derive distinct metrics and fingerprint
  Files: new file: bin/hooks/workflow/pr-report.js, new file: test/pr-report.test.js
  Do: Count checks by status, open findings by severity and distinct requirements with linked current passes over total (null ratio for zero). Separately parse the latest handoff Done quality line into quick/full status counts or unknown for missing/invalid markers. SHA-256 the stable sorted v1 snapshot including current input digest, scoped outcomes, summary, requirements, task IDs, links and findings.
  Done-when: `node --test test/pr-report.test.js` shows two passes on one of two requirements give 1/2, manual quick results add no current passes, and external finding edits change only report identity and review data.

- [x] 2.3 Expose the portable report
  Files: bin/agent-orchestrator.js, new file: bin/hooks/workflow/pr-report.js, new file: test/pr-report.test.js
  Do: Register `hooks report --change <name> [--input <file>] [--json]` for active local changes only. Render escaped Markdown or version 1 JSON to stdout from the same allowlisted snapshot including safe reasons and gaps. Exclude raw commands, logs, environment and local absolute paths. Exit zero on completed reports including failures, nonzero with stderr only on invalid input or target.
  Done-when: `node --test test/pr-report.test.js` exercises both formats, traversal rejection, redaction, deterministic repeats, no writes, network or test execution and unchanged completion gates.

- [x] 2.4 Document the reviewer workflow
  Files: README.md, docs/agent-hooks.md
  Do: Show Markdown and JSON exports, a valid external v1 links/findings example with public-safe summaries, six statuses and how to distinguish historical quick/full summaries from current checks. Explain that manual evidence may be unavailable and quick needs no export.
  Done-when: Both documents show the command and scope limitations, and `npm test` passes with quick and report regressions.
