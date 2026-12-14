# Apply notes

- Limit implementation to the named test and report. Write invariance.sha256 first and never rewrite it; bin/ and existing metrics.json stay untouched.
- Never read the real ~/.codex. Use temp cwd, HOME and CODEX_HOME, synthetic prompts, a minimal child env without credentials.
- The mock lives in the test process: start codex with async spawn and stdin ignored. A sync spawn deadlocks the mock.
- Take request counts from the mock ledger, numbered at response send. Hold child responses in the interval control until the parent got wait_agent.
- Design figures come from single runs on codex-cli 0.177.4. Re-measure them. Pin the fork_context and component outcomes only after three consecutive live passes.
- Every live run goes through the proxy sink. The sink cannot see connections that bypass proxy variables, so never claim that no outbound attempt or connection happened. Run the test without codex, then with `CODEX_LIVE_PROBE=1`.
- State key migration as an open question: the stored base is the largest thread counter, not the parent's.
- Before checking 2.3, obtain independent code review and a strict full `npm test` pass. Record run status only in handoff.
