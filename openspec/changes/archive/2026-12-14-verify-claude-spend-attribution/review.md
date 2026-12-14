# Tier 2 review

**Verdict:** APPROVE

## Checklist

- ✓ Proposal, design, tasks and delta agree after the third revision: eight controls plus 5b, one test file, one report, a checksum baseline with a file-count check, seven mutants listed identically in design, tasks and the delta. No scope creep against Non-goals (no bin/ edits, no ledger edits, no real ~/.claude or ~/.codex, no fix).
- ✓ No conflict with main specs; the change adds one capability and modifies none. The new delta scenario "Відновлений id із більшим usage" matches task 1.3 (5b) and design.
- ✓ Control 5b re-run by me on the real CLI in a scratch dir outside the repo (clock shim, `npx` shim): first session [m1] 1111, second session [] total null, spendSource unreported. With mutant m1 on a temp copy of `bin/` (single exact line removed): second session [m1] 8884 (8880/4/8000/800), the numbers in the task.
- ✓ Failure lists of the seven mutants measured on temp copies of `bin/` against my scratch controls 1, 2, 3a, 3b, 4, 5, 5b, 6, 7, 8a-8d (every edit was applied only if the search text occurred exactly once in the named file):
  - m1 changes only 5b (and nothing else): no longer an equivalent mutant.
  - m2 changes control 1 (13327 [m3,m4]); m2e changes control 1 (6665 [m2,m3]).
  - m3 changes control 5 (77727 = 68840 + 8887, both handoffs).
  - m4 changes 1, 3a (q empty), 3b, 4, 6, 7 and 8a/8c/8d.
  - m5 changes 6, 7 (all five Archivers 25541) and 8d, 4.
  - m6 changes 3b, the second handoff of 5, 5b and 6, and not control 7 (fresh ledgers), as the task states. Repeat `--collect` of 8b: the CLI prints `collect: 3 new source(s)` instead of `0`, but the ledger is unchanged (7776 both ways); see Minor 1.
  - No equivalent mutant remains among the seven.
- ✓ No regression: controls 1, 2, 3a, 3b, 4, 6, 7 (x, y, z 7776, w 6665, v empty), 8a-8d and 5 (68840, per-id totals, 8887) reproduce on the unmutated CLI, as in cycle 2. Heading greps still give 4 and 3; `bin/` still has 52 files and `git status --porcelain bin` is empty; checksum dry run exits 0.
- ✓ Task 1.3 is now self-consistent: six ids, 68840/68820/20/62000/6200 for the full set, 67729 for the set without m7, weights of the smaller m2 (w2), m7 and the id-less row (w1) stated.
- ✓ design.md describes the second filter in `collectSpend` (id in `existing` passes only with a larger stored total) and names 5b as the only control that separates it from the first one.
- ✓ Limits remain honest: provider billing, other Claude Code versions, subagent attribution, the producing host and historical message times are unestablished; backfill is shown, leftover sweep only "possible"; the cause is a conjunction of per-ledger `existing` and the `[pending − 120 s, now]` window.

## Task verdicts

1.1 | ✓ | Shims, helpers and controls 1-2 executable offline; numbers reproduce.
1.2 | ✓ | 3a, 3b, 4 reproduce.
1.3 | ✓ | Controls 5 and 5b reproduce; 5b is the only control that kills m1.
1.4 | ✓ | Controls 6 and 7 reproduce, including w, v and the 10:00 row.
1.5 | ✓ | 8a-8d reproduce, each on its own ledger. Minor 1 on how the repeat-collect figure is read.
1.6 | ✓ | Verified against the five ledgers in cycle 1; unchanged.
2.1 | ✓ | Seven exact, unique edits; each is killed by the named controls (list in Checklist).
2.2 | ✓ | Heading grep returns 4.
2.3 | ✓ | Heading grep returns 3; conjunction wording specified.
2.4 | ✓ | File-count, `git status` and checksum checks executable.

## Findings

### Blocker

None.

### Major

None.

### Minor

1. In task 1.5 (8b) and 2.1 (m6) "повторний `--collect` додає 0 / 3" is visible only in the CLI line `collect: N new source(s) on last session` (0 on the real CLI, 3 with m6), not in the ledger, which stays 7776 either way. The test should read that line from stdout; if it checks only the ledger, m6 is still killed by 3b, the second handoff of 5, 5b and 6.
2. m4 and m5 also change controls beyond the ones listed (the lists are minimums), which is harmless.
3. The unmutated `grow`/5b numbers depend on the first handoff having `--started-at` 10:00:00.000 and the repeat the same value; the task states it, keep it.

## Required Before Apply

None.

## Previous findings

Required Before Apply, cycle 2:

1. Equivalent mutant m1 and wrong failure lists — resolved. Control 5b added to task 1.3 and as a delta scenario, 5b kills m1 (second session [m1] 8884) and nothing else changes for m1; the m1 and m6 lists in 2.1 now match my measurements (m6: 3b, 5 second handoff, 5b, 6; not 7); design describes the second `collectSpend` filter.

Minor, cycle 2: 1 (67729 vs six ids) resolved in 1.3; 2 (weight of smaller m2) resolved; 3 (five vs seven mutants in design) resolved; 4 (duplicate bullet) resolved; 5 (m2, m2e, m4 depend on control 1 rows) resolved in 2.1 and design.

Cycle 1 Required Before Apply items 1-6 stay resolved (controls 6, 7, 8a-8d, 5, 3b and mutant anchors reproduce again in this cycle).
