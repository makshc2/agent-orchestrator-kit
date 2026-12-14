# Apply notes

- Change the pinned expectations first (1.1, 1.2) and confirm they fail on the current code.
- Use only synthetic rollouts in temp dirs with isolated HOME and CODEX_HOME. No model calls, no real ~/.codex.
- Thread key is `payload.id` of the first `session_meta` row. A forked child has a second row with the parent id.
- Session legacy base L is the largest of legacy points, legacy `sourceTotals` keys (no `sourceSessions` entry) and `legacyBase` of thread points with that `sessionId`. Its time is known only when a legacy point with `at` gives the maximum; on a tie prefer that point.
- Full credit only for a non-root thread (id differs from `sessionId`) started after that time. Otherwise credit max(0, counter − L) with null components in the contribution.
- The transition point stores absolute counters: base is max(counter, `peak.totalTokens`), credit always comes from the last counter. Save it even with delta 0.
- `legacyBase` is sticky: every later point of that thread copies it. Do not drop it when a legacy key gets a `sourceSessions` entry.
- Key the ledger progress map by (has `sessionId`, id). A legacy point with the same id string must stay byte-identical.
- Call `markOverlap` only when the matched base point has delta above 0.
- Amp deferral stays before `attributeCodex`: no ids, totals, `sourceSessions` or progress are written.
- Never rewrite archived ledgers. Keep metrics version 2, add fields only. Do not touch `existingSourceTotals`, `compactCollectedDelta`, the lock, or the Cursor, Claude and Amp paths.
- Keep REPLAY_6048A24 expectations verbatim and the live probe behind CODEX_LIVE_PROBE=1. Stop on 3.1 if the codex binary does not run.
- Leave 3.3 open until independent code review and a full Strict PASS. Run results go only to handoff.
- Verify: `node --test test/codex-thread-accounting.test.js test/codex-subagent-accounting.test.js test/spec-reviewer-tokens.test.js test/factory-spend-attribution.test.js test/spend-collect.test.js`, then `npm test` and `npx openspec validate fix-codex-thread-accounting --strict`.
