## 1. Regression coverage

Only the conductor runs tests and probes, after plan approval and Factory start. Add these cases before implementation.

- [x] 1.1 Reproduce the missing Codex Browser environment
  Files: test/smoke.test.js
  Do: Add “Codex Browser forwards only Playwright names” to compare fresh setup and example against node, the single relative launcher and env_vars ordered PLAYWRIGHT_MCP_HEADLESS, PLAYWRIGHT_MCP_ISOLATED, PLAYWRIGHT_MCP_SANDBOX. Seed unrelated and Playwright values and check neither leaks. Cover exact old block upgrade between tables, repeat setup, --no-browser, untouched JSON clients and byte-preserved custom flags, comments, command and env.
  Done-when: “Codex Browser forwards only Playwright names” fails before the fix and passes after it in node --test test/smoke.test.js.

- [x] 1.2 Verify isolated profiles without a live server
  Files: test/browser_parity_test.py
  Do: Extend the generated-record fixtures with the three Codex env_vars names PLAYWRIGHT_MCP_HEADLESS, PLAYWRIGHT_MCP_ISOLATED, PLAYWRIGHT_MCP_SANDBOX. Round-trip the whole entry through a temporary profile. Reject missing, extra or altered names, env values, wrong launcher and extra profile servers. Mock Cursor enable before list-tools in a trusted Git project. Retain plain app-server and isolated retry assertions.
  Done-when: python3 -B test/browser_parity_test.py detects a dropped field before the fix and accepts the intact entry after it while rejecting tampering.

- [x] 1.3 Pin report bytes and installed CLI behavior
  Files: test/pr-report.test.js, test/factory-consumer-cli.test.js
  Do: Use deriveMetrics with all six statuses once and with no checks. Pin default Markdown and JSON bytes. Expect summarizeChecks to insert only “Checks: 1 passed, 2 failed, 3 unavailable” or the all-zero line and a blank line under Current checks. In the packed test compare hooks and Factory with and without --input, deriving totals from JSON checks. Keep malformed-input assertions. Require the single final run-help line “For new task budgets, calculated token and time targets are advisory by default. Explicit caps still apply.” and its absence in parent help. Check budget-check discovery, empty consumer JSON {status:"ineligible",tokens:null,difference:null}, no writes, invalid names, missing and extra arguments and unsupported flags.
  Done-when: Packed and renderer tests catch a missing or duplicated summary or footer, altered JSON, a changed hooks report and an unsafe budget-check invocation.

- [x] 1.4 Exercise budget diagnosis against triage
  Files: test/factory-task-budget.test.js
  Do: Use the history and ledger fixtures to compare factory budget-check NAME with triage for a comparable new task. Expect only {status,tokens,difference}, confirmed 90/0 for active or archived proof, missing 90/null when absent, both null for conflicting or disputed sources (unreliable), repeated digest plus startedAt (duplicate for both even with stale evidence), or invalid Factory data (ineligible). Include pending, legacy, stale plan, bad charges, raised limits, overrun, malformed private JSON and linked files and ancestors. Check redaction, byte-identical inputs, unchanged directories and triage counters and maxima.
  Done-when: The cases distinguish absent ledgers from rejected observations, reject linked proof and detect double counting or private output.

- [x] 1.5 Specify optional comparison measurements
  Files: test/adaptive-review.test.js
  Do: Pin original compare bytes. Add telemetry with snapshot, baseline, requirements, architecture and consolidation. Supply tokens and durationMs per row, costUsd only on consolidation, reviewer costs via reviews. Check output rows with costs and additional totals for the last three rows (10+20+5 tokens, 40+30+10 ms, 1+2+0.5 USD). Cover zero, independent nulls, unchanged decisions, repeated reviewers, stale snapshot, missing and extra fields, conflicting costs, negative, fractional counters, unsafe integers, nonfinite values and integer and cost sum overflow.
  Done-when: New assertions expect 35 tokens, 80 ms and 3.5 USD, unchanged legacy specialist cost of 3 and nonzero rejection with empty stdout on invalid inputs.

## 2. Browser configuration and free probe

- [x] 2.1 Limit Codex forwarding to explicit Playwright settings
  Files: bin/agent-orchestrator.js, templates/.agents/codex.config.toml.example
  Do: Append env_vars listing PLAYWRIGHT_MCP_HEADLESS, PLAYWRIGHT_MCP_ISOLATED and PLAYWRIGHT_MCP_SANDBOX in order to the Browser example and Codex renderer only. Keep node and scripts/browser-mcp-launcher.cjs. In upsertCodexMcpServer migrate only the exact former generated Browser block before the launcher shortcut. Leave custom tables including extra flags, alternate commands, comments and own environment untouched. Preserve neighbors, JSON clients and --no-browser. Never write values, defaults or permissions.
  Done-when: The conductor confirms the new smoke cases pass, repeated setup is stable and custom Browser entries remain byte-identical.

- [x] 2.2 Validate and transfer the whole installed entry
  Files: scripts/verify-browser-parity.py, test/browser_parity_test.py
  Do: In verify check the exact Codex record including ordered env_vars PLAYWRIGHT_MCP_HEADLESS, PLAYWRIGHT_MCP_ISOLATED, PLAYWRIGHT_MCP_SANDBOX, retaining every other client check. Copy the full verified Browser entry into each disposable profile and reparse for equality before use. Keep launcher verification, plain codex app-server without -c or model turn, and Cursor Agent enable browser before list-tools in a trusted temporary Git project. For demonstrated Cursor runtime or output drift, first add a sanitized failing fixture and adapt only the affected probe logic. Keep offline isolation, restricted mounts and the single bwrap-only retry after explicit browser sandbox failure.
  Done-when: The conductor confirms python3 -B test/browser_parity_test.py passes, with complete records enforced and client operation order covered.

## 3. Installed Factory commands

- [x] 3.1 Explain run budgets and summarize resolved checks
  Files: bin/agent-orchestrator.js, bin/hooks/workflow/pr-report.js
  Do: Use Commander addHelpText('after', ...) on run only for “For new task budgets, calculated token and time targets are advisory by default. Explicit caps still apply.” Preserve all handlers and current --raise-tokens. Pass summarizeChecks only from factory report through printEvidence to renderMarkdown, default false. After the Current checks heading and blank line insert “Checks: N passed, N failed, N unavailable” and a blank line using checksByStatus PASS, FAIL + TIMEOUT, SKIPPED + STALE + UNAVAILABLE. Preserve both detail branches, hooks and JSON.
  Done-when: Renderer and packed tests show the exact footer and mixed and empty summaries, byte-identical JSON and unchanged hooks output.

- [x] 3.2 Diagnose history for one named run
  Files: scripts/factory-task-budget.mjs, bin/agent-orchestrator.js
  Do: Add factory budget-check NAME with Commander excess-argument rejection and validName before project reads. Use normal invalid-name and usage lines. Share collectHistory's checked candidate scan, observation and ledgerIndex/confirmLedger with a read-only helper. Include the requested name for diagnosis using its sealed tier and executors. Keep triage's current-name exclusion and all existing validation and accounting. Duplicate digest plus startedAt takes precedence, absent or invalid observations are ineligible, failed ledger proof is unreliable. Emit one JSON {status,tokens,difference} with exit zero for valid names. Only confirmed and missing expose total tokens, only confirmed has difference 0, all other numbers null. Skip workflow, writes, symlinks, raw errors and identifiers.
  Done-when: The conductor confirms node --test test/factory-task-budget.test.js test/pr-report.test.js test/factory-consumer-cli.test.js passes, including all five diagnoses and unchanged selection.

## 4. Manual review experiment

- [x] 4.1 Measure additional effort on the exact snapshot
  Files: scripts/adaptive-review.mjs
  Do: Accept optional closed telemetry in compare with current snapshot and baseline, requirements, architecture rows of {tokens,durationMs} plus consolidation {tokens,durationMs,costUsd}. Source each reviewer cost from reviews. Accept null per measurement, otherwise nonnegative safe integers for counters and finite nonnegative costs. Return telemetry with snapshot, four complete rows including costs and additional summing requirements + architecture + consolidation per field. Any null operand gives that field null. Reject stale or malformed input, unsafe integer sums and nonfinite known costs before output. Preserve plan, legacy output, independence, reconciliation and decisions.
  Done-when: The conductor confirms node --test test/adaptive-review.test.js passes and inputs without telemetry retain original output bytes.

## 5. Evidence and pilot instructions

- [x] 5.1 Record a separate Browser follow-up under the user's limit
  Files: docs/factory-browser-parity.md
  Do: Conductor only. After synthetic checks run python3 -B scripts/verify-browser-parity.py in its offline bwrap flow. Only there may an explicit browser sandbox error trigger one isolated sandbox-off retry. After free checks verify access separately for Codex, Cursor Agent and Claude Code. Outside the checkout use only the verified Browser entry and launcher, a fresh trusted temporary Git project and profile, existing authentication, normal host sandbox and a disposable loopback page. Enable Cursor Browser before listing tools. Send at most one short request per available authorized CLI, no other channel, retries, login, credential copies, Amp installation or real settings changes. Skip unsafe paths and clean up. Append a Ukrainian report retaining past evidence, versions, hashes, steps, attempts, time, tokens, actual cost, nulls for unknowns and sanitized blockers with causes only when proven.
  Done-when: The report separates free and model evidence and records every skip. Only an exact hidden marker absent from URL and prompt plus verified Browser call and matching browser page request proves reading. Partial proof leaves parity open.

- [x] 5.2 Explain the shipped changes
  Files: README.md, docs/factory-task-budget.md, docs/factory-budget-accounting.md
  Do: Document the run footer, grouped Markdown counts, unchanged hooks and JSON, and budget-check as a read-only JSON exception to operator output. Explain its five outcomes, privacy, acceptance, unique plan, matching closed Codex ledger, zero difference only for confirmed and missing versus disputed records. Retain historical observations. Show explicit hard caps, Reviewer reserve, between-call limits and null usage or cost. Explain mcp-setup migration, manual custom-table merge of the three Playwright names, restart and no host sandbox relaxation.
  Done-when: An installed operator can interpret confirmed, missing, unreliable, duplicate and ineligible and configure Browser from the packaged README and budget guide without relying on repository-only files.

- [x] 5.3 Provide a manual comparison example
  Files: docs/adaptive-review-pilot/README.md
  Do: Preserve historical results. Add a manual opt-in example tied to the plan snapshot showing reviews with costs and telemetry with snapshot, baseline, requirements, architecture and consolidation. Explain tokens, cumulative durationMs, costUsd, independent nulls, overflow rejection and additional totals for specialists plus consolidation excluding baseline. Keep the original decisions and review process.
  Done-when: A reader can reproduce the example with the local compare script and distinguish cumulative effort, elapsed time and unknown cost.

- [x] 5.4 Prepare the next real project trial
  Files: new file: docs/factory-project-pilot.md, docs/agent-factory-plan.md
  Do: Write a short Ukrainian procedure with local npm pack into a temporary directory, hash, local installation and resolved CLI in a separate clean trusted project. Cover one authorized task, project checks, triage, intake, approved role route, explicit hard caps and Reviewer reserve, monitoring, independent Strict review, verify before final task, resume, report and budget-check. Describe stops for uncertain calls, exhausted limits and failing checks. Give a redacted example comparing expected and observed results, unknown usage or cost, optional manual review, cleanup and decision criteria. Link it from the plan, retain earlier findings, add current Browser gaps and replace immediate release prep with fixes, future trial, user assessment, then release decision.
  Done-when: The linked guide supports one future unpublished trial, distinguishes illustrative data from observations and leaves both trial and release pending.

## 6. Strict verification

- [x] 6.1 Verify before closing the last task
  Files: openspec/changes/prepare-factory-project-pilot/tasks.md
  Do: Conductor only. Keep this box open. Obtain independent code review of the current diff before each Strict attempt, resolve findings and run node scripts/factory-workflow.mjs verify prepare-factory-project-pilot --reviewed within the recorded budget. Only after a fresh full PASS check this box and run node scripts/factory-workflow.mjs resume prepare-factory-project-pilot. Leave release, external trial, commit and archive untouched.
  Done-when: A current reviewed full PASS permits this final checkbox and the subsequent resume reports human-pr.
