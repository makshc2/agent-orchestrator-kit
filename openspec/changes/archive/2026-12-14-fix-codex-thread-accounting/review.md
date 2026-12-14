Verdict: APPROVE

## Previous findings

1. resolved — Blocker, legacy key overwritten by a leftover or `metrics --collect` attach. Design decisions 4 and 5, requirement «Стара база сесії зберігається після переходу» and tasks 2.2/2.3 take the session legacy base as the largest of legacy points, legacy `sourceTotals` keys and sticky `legacyBase` of thread points. Test «legacy key attached by a collect keeps the session base» pins 100 → root 140 (credit 40) → child 130 (credit 30, not 130) → root 150 (credit 10, `legacyBase` kept).
2. resolved — Major, main spec conflict. `specs/codex-subagent-accounting/spec.md` modifies «Звірка з обліком Factory» and «Автономна перевірка компонування», and the proposal lists the capability.
3. resolved — Major, drop across the boundary. The transition base is max(counter, file peak) with credit from the last counter. Scenario «Спад потоку через межу переходу», task 2.1 (`peak`) and test «drop across the legacy boundary adds nothing» pin 100 → 90 → 140 as 0 and 40.
4. resolved — Major, untested «Стара й потокова точки поруч». Test «legacy and thread points share one ledger» requires the legacy point to stay deeply equal next to the thread point.

Minor notes of the first cycle: under-count wording, root-thread guard, «Компоненти приросту Codex», the +20 overlap variant, repeat step, version 2 assertion, zero-delta overlap, stored absolute counters, the existing session for backfill and the `payload.info.` path are all addressed. Main spec line 1498 keeps its old wording and stays true for rollouts without `payload.id`.

## Checklist

- ✓ Proposal, design, both deltas and tasks agree on the thread key, per-thread bases, the three-source legacy base, sticky `legacyBase`, the peak base, the root-thread guard and overlap only for a positive increment.
- ✓ No conflict with main specs. The three MODIFIED blocks added in this cycle keep every existing sentence and scenario of «Звірка з обліком Factory», «Автономна перевірка компонування» and «Компоненти приросту Codex».
- ✓ Migration rule reworked by hand: parent largest, child largest, new child after the last legacy snapshot, pre-existing small thread, base without timestamp, long-lived session across archives, overlapping windows, repeat collection, 100 → root 140 → child 130, legacy 100 → 90 → 140, zero-credit root later growing past L, key conversion in a ledger that also has a legacy point (T stays known by the tie rule). None double counts under append-only rollouts, truthful timestamps and independent counters. Legacy credits sum to L, the owner of L is never classified as new, the peak only raises a base.
- ✓ Deviations outside the assumptions (truncated rollout, recreated child rollout, inclusive parent counter, ambiguous platform rows, lost ledgers) and the six under-count cases are listed in the design and carried into task 3.2.
- ✓ Scope: no Claude adapter work, no rewrite of old ledgers, no model calls, no real `~/.codex`. Default test run stays independent of the codex binary. `REPLAY_6048A24` expectations stay verbatim.
- ✓ All sixteen cases of task 1.2 and the four of task 2.1 map to scenarios. Numbers recompute: 110031028, 10007010, 78352738, 78352838, 65, 20 (16/4), 45, 30 (25/5), 170, 190, 40/30/10 in the attach sequence.
- ✓ Every task is executable from Files/Do/Done-when.

## Task verdicts

1.1 | ✓ | Expectations match the fixtures. The legacy branch is kept verbatim.
1.2 | ✓ | Sixteen named cases with concrete counters, including the two sequences that broke in the first cycle.
2.1 | ✓ | Thread key, fallback, duplicate collapse and `peak` are specified with four tests.
2.2 | ✓ | Base lookup, the two transition branches, the stored point, sticky `legacyBase` and the overlap condition are explicit.
2.3 | ✓ | `sourceSessions` on both write paths and the save on a changed `codexProgress` are explicit.
3.1 | ✓ | Agrees with the modified `codex-subagent-accounting` scenario. Stops when the codex binary is missing.
3.2 | ✓ | Names the sections, the rule, the assumptions and the under-count wording.
3.3 | ✓ | Stays open until independent review and a full Strict PASS.

## Findings

### Blocker

None.

### Major

None.

### Minor

- The stored transition point combines `at` of the last event with the counters of the peak event when the peak is larger. It is harmless for overlap matching, because a later equal snapshot cannot have that `at`.
- Main spec line 1498 still says «the rollout `session_id` is present in the session `sourceIds`». It holds for the fixture without `payload.id`.

## Required Before Apply

None.
