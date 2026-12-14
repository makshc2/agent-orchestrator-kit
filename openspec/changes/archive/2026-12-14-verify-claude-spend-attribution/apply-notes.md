# Apply notes

- Write invariance.sha256 first (task 1.1 command) and never rewrite it; bin/ and every existing metrics.json stay untouched. Also check the bin/ file count, `git status --porcelain bin`, then `sha256sum -c --quiet`.
- Never read the real ~/.claude or ~/.codex. Run the CLI only with cwd in a temp project and a temp HOME, never in the repo. The test spawns only node; the CLI itself spawns sh, env and the node `npx` shim, so PATH = shim dir : dirname(process.execPath) : /usr/bin:/bin.
- CLAUDE_ATTRIBUTION_CLI overrides the CLI path and exists only for the mutation sweep on a temp copy of bin/ (+ package.json, node_modules symlink). Delete the copy afterwards.
- Expected numbers in tasks come from scratch runs on the current CLI. Re-measure; if they differ, pin the measured values and name the difference in handoff. Never write a failing test.
- If a control shows double counting, say so in the test name (e.g. serial archives within 120 s).
- Leftover-sweep trap: rows in [previous endedAt, pending) go to the previous session, not the Archiver (controls 6, 3b, 8a, 8d). Write rows after the first handoff where the task says so.
- Control 5b is the only control that kills mutant m1 (collectSpend filters existing ids a second time). Keep it, and keep control 1's boundary rows (m2, m2e, m4 depend on them).
- Repeat `--collect` "adds 0 / 3" is the stdout line `collect: N new source(s)`, not a ledger change; assert it there.
- Archive rows carry no timestamps: the report must not claim windows of historical sessions; separate local telemetry from provider billing.
- Mention the Codex thread key only where a control shows the analogy; otherwise say it does not apply.
- Before checking 2.4, get independent code review and a full Strict PASS. Record run status only in handoff.
