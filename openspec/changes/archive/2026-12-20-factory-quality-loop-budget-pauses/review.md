# Spec Review

**Change:** factory-quality-loop-budget-pauses
**Date:** 2026-12-19
**Verdict:** APPROVE

Tier 1 passed before this review and was not repeated. This is review cycle 4. The prior review.md (REQUEST CHANGES, cycle 3) was read first. Read in full: proposal, design, tasks, apply-notes and the verification delta of `kit-factory-agent-orchestration`; the other deltas and main specs were read in cycle 3 and are unchanged since (mtime 11:06 to 12:17, before the cycle-3 review at 12:21 apart from the edits named below). Code anchor `scripts/factory-agents.mjs:776-777` re-checked at HEAD. Project stack is not vue3, so no Vue items apply.

## Checklist summary

- ✓ Proposal ↔ design ↔ tasks: Non-goal 1, AC8, D15, the requirement "Verification without an attempt count" and tasks 1.6, 2.3 agree. D15 now says "without a diagnostic the guard stores nothing", matching task 1.6.
- ✓ Delta specs cover the design: D15 maps to the verification requirement (three scenarios) and the no-progress scenarios; no design behaviour is left without a requirement.
- ✓ Main specs: no hard conflict. The unconditional "Спроби перевірки" and "Остання спроба Strict" are now in the D14 list and in the "Workflow follow-up" of tasks.md as the post-archive rewording edit.
- ✓ Scope: no task goes beyond the Non-goals; verify attempts are in scope by the user decision.
- ✓ Task self-sufficiency: task 1.6 `verify-same` now says the Implementer writes different code each round (a comment line in `hello.cjs` keyed to the `implement` count) so the code guard does not stop first, and states exactly two paid repair rounds after the first failed verification, then `stalled` after the third failed verification. The sequence is executable: failure 1, repair, failure 2 (repeats 2), repair, failure 3 (repeats 3), stop.

## Notes

- Minor: the size budget is tight (tasks.md 58,961 bytes against 60 KB). Any later edit must be net-neutral.
- Minor: a failure with no diagnostic has no verification guard; this is recorded in design Risks and in apply-notes.md.
- Threshold of three identical signatures stays confirmed from cycle 3 (smallest value that does not punish one legitimate repeat).

## Previous findings

- Required Before Apply 1 (task 1.6 `verify-same`: different code each round, expected paid calls): resolved. tasks.md line 34 now states the varying comment line keyed to the `implement` count, the reason (code guard), and "exactly two repair rounds (two paid Implementer calls after the first failed verification)".
- Cycle-3 Minor 1 ("Спроби перевірки" and "Остання спроба Strict" in the rewording list): resolved in design D14 and in tasks.md "Workflow follow-up".
- Cycle-3 Minor 2 (D15 versus task 1.6 on the diagnostic-less fallback, plus a Risks line): resolved. D15 and task 1.6 both say the guard stores nothing; the Risks line "A failure without a diagnostic has no verification guard" exists.
- Cycle-3 Minor 3 (anchor drift): resolved. D15 cites `scripts/factory-agents.mjs:776-777`, which matches HEAD.
- Cycle-3 Minor 4 (size budget): resolved. tasks.md is 58,961 bytes, under 60 KB.
- Rescan of the same LLM-only defect classes (a task whose Do needs design.md, a design behaviour with no delta requirement, proposal ↔ tasks drift, a referenced heading or path that does not exist): none found.
