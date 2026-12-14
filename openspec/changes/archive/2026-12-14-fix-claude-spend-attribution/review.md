Verdict: APPROVE

## Checklist

- ✓ Proposal, design, both deltas, tasks and apply-notes agree: one project-wide Claude id set built in `runCollectSpend`, applied in `collectClaude` after the existing, cwd and window checks, first writer owns the row, a grown id goes to nobody, an unreadable sibling ledger stops Claude for that run, a non-ENOENT walk error goes to the existing try/catch, windows and old ledgers untouched. Note strings are identical everywhere. Proposal Capabilities mention the added modifications.
- ✓ MODIFIED blocks diffed against `openspec/specs/claude-spend-attribution/spec.md` (script diff per requirement). Changes are only the intended ones: «Перетин вікон» (requirement sentence and both THEN lines), «Послідовні архіви» (THEN), «Відновлений id» (THEN), «Мутаційна перевірка» (WHEN/THEN), «Незмінність наявних файлів» (scoping sentence). No scenario or sentence is lost. The two main-spec contradictions from cycle 1 are gone; the remaining `existing` mentions in the main spec (lines 38, 53, 99) are exactly the ones now modified. No other main spec states per-change Claude dedup as a rule; the change-metrics dedup sentence («поточного metrics.json») is supplemented by the ADDED requirements, not contradicted.
- ✓ Prototype rebuilt in a scratch copy from the revised tasks (2.1 loop text without `rows(...)` and without catch-all, 2.2, 2.3 with `wantsClaude`). All numbers from cycle 1 reproduce: 3a a [m1] 1111 / b empty; 4 a [m1] 1111 / b [m2] 2222; 7 x [m1,m2,m3] 7776, rest empty in both orders; 8e `collect: 2` and 3333; leftover, grown id (file byte-identical), old era (c [m3] 4443), broken sibling plus repair (`collect: 1`), lock wait. Controls 1, 2, 3b, 5, 5b, 6, 8a-8d and both archived-ledger tests green. Spend-collect unit test green.
- ✓ (g) and (h) written as in the tasks: both pass on the unfixed `bin/` and on the prototype. The corrected lock Done-when is true (measured last cycle: unfixed code fails at `emptySession(b)`; the lock assertion is only exercised by N12).
- ✓ Mutants, each applied alone to a temp copy, anchors counted: N1, N2, N3, N4, N5, N6, N8, N12 and old м1, м2, м2e, м4, м5, м6 all exit 1. Every anchor occurs exactly once in the post-2.1/2.2/2.3 files (`for (const session of ledger.sessions) {` once; `if (error.code !== 'ENOENT') {` exists only after 2.1; `if (claudeBlockedBy.length > 0) {` once). м1 is killed by exactly one test, the own-ledger test (g). N7 run for real (insert before the `const existingSourceTotals` line, tree with `bin/` and `test/`): «Claude project ids skip only Claude rows» fails; other failures in that tree are artefacts of the missing `scripts/` and `openspec/` and are now noted in apply-notes.
- ✓ Non-ENOENT walk error: I made `openspec/changes/archive` mode 000 in a stand. Baseline collects m1; prototype exits 0, prints `metrics: collect: adapters failed: EACCES ...`, session empty, nothing collected on any platform that runs the set. Acceptable: fail-closed, exit 0, no other change to the command, consistent with the unreadable-ledger decision. Cursor/Amp-only sessions no longer read ledgers (h passes). `--platform foo` is rejected upstream, so `wantsClaude` cannot diverge from `run()` in `collectSpend`. Nothing else new can make handoff or archive fail: no new exit codes, lock unchanged, 10 ms cost over the real archive.
- ✓ Compatibility, other platforms and lock analysis from cycle 1 unchanged: no new ledger fields, no write to existing ledgers, `projectLedgers` without the parameter unchanged for Codex, final `collectSpend` filter untouched. `gate-check --review` exit 0, `openspec validate --strict` valid.
- ✓ Scope against Non-goals holds; task 3.3 now edits README only, `docs/factory-spend-attribution.md` stays untouched.

### Task verdicts

| Task | Verdict | Note |
|---|---|---|
| 1.1 | ✓ | Expectations recompute; red set on unfixed code is exactly 3a, 4, 7, 7. |
| 1.2 | ✓ | Cases (a)-(h) and the unit test run as written; red/green claims verified including the two that pass before the fix. |
| 2.1 | ✓ | Loop text pinned, anchor unique, no catch-all. |
| 2.2 | ✓ | |
| 2.3 | ✓ | `grep -c projectSourceIds` is 2. |
| 2.4 | ✓ | |
| 3.1 | ✓ | Anchors unique, kills as listed; N7 recipe works (noise noted). |
| 3.2 | ✓ | Escape hatch and lost-grace disclosure are specified. |
| 3.3 | ✓ | README phrase exists once. |
| 4.1 | ✓ | |

## Findings

### Blocker

None.

### Major

None.

### Minor

- The walk-error behaviour (no platform collects on EACCES and similar) has no delta requirement and no test; it is documented only in design and apply-notes. A chmod-based test is possible for a non-root user but optional.
- The N7 recipe in 3.1 yields unrelated failures from the incomplete temp tree; judge it by the named test (added to apply-notes).
- Ids stored only in legacy `sessions[].sources[]` rows are not read; listed in task 3.2 as residual risk, none exist in this repo.
- The change-metrics main sentence «Dedup: … поточного metrics.json» is now incomplete for Claude; the ADDED requirements cover it, a MODIFIED block would be tidier.
- `docs/claude-spend-attribution.md` task 3.2 must re-measure the mutant fail sets; the sets above are mine, expect small naming differences.

## Required Before Apply

None.

## Previous findings

1. resolved — Blocker, main-spec contradiction. MODIFIED «Повтори рядків між файлами» and «Звіт і межі висновку» are present and diff clean against the main spec; both scenarios now match the code and the м1 outcome.
2. resolved — Major 1, «Власний реєстр мовчить» untested. Test (g) added in 1.2; м1 is killed by it alone (measured), and design, tasks, ADDED requirement and apply-notes say so.
3. resolved — Major 2, lock-test Done-when. Now states that the test fails at `emptySession(b)` on unfixed code and that N12 checks the lock; matches my measurement. Case (f) creates `openspec/changes/a`.
4. resolved — Major 3, N4 anchor. 2.1 pins `for (const session of ledger.sessions) {`, Done-when counts it, 3.1 uses that anchor; unique and N4 dies on 4 and both 7.
5. resolved — Minor, escape hatch and lost 120 s: stated in design item 1 and task 3.2. Minor, Cursor-only noise: `wantsClaude` and test (h). Minor, catch-all: removed. Minor, design/task identifier drift: design table now uses the task anchors. Minor, Codex-titled doc: task 3.3 is README only.
