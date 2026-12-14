# Tier 2 review

Verdict: APPROVE

Third cycle, focused pass on the revised assets, delta spec, design, proposal and tasks.md. Tier 1 (`node bin/agent-orchestrator.js gate-check --review add-factory-cli`) passes and `openspec validate add-factory-cli --strict` reports the change valid. I replayed tasks.md literally in a fresh scratch copy and reproduced the remaining blocker scenario end to end. The repository was not changed.

## Checklist

- ✓ Replay. Every anchor in 1.2, 2.2, 2.3 and 2.4 occurs exactly once. Red/green is as claimed: 1.1 red with `ERR_MODULE_NOT_FOUND`; 2.1 gives 4 of 14; 2.2 gives 8; 2.3 gives 13; 2.4 gives 14 of 14; 3.1 turns the tarball test green. The replay touches exactly 8 repo files.
- ✓ Counts agree across proposal, design, tasks and assets: 22 exports, 14 tests, 58 fixture rows, 62 mutants. No stale 55 or 49 is left. tasks.md is 50.8 KB, under the 60 KB budget.
- ✓ Full suite: `node --test --test-concurrency=1 test/*.test.js` gives 976 of 976. Existing Factory tests pass unedited.
- ✓ Mutants: the sweep from 4.1 prints `62 mutants, 0 problems`.
- ✓ Stale record at a phase that is not in flight (the previous blocker), through the CLI at role-run phase `review`, for a dead pid and for a record from another host:
  - `status` prints `UNKNOWN … An unclosed Factory call record (pid N) blocks run and verify for demo … factory resume demo closes the stale record and names the next step`, exit 0.
  - `run` exits 1 with `phase: "blocked"`, the refusal text with the `resume` command in `next`, and stderr equal to the status line; the record is byte-identical and the adapter is not called.
  - `resume` closes the record (`done: true`, `closedBy: "resume"`); status becomes `STOPPED … /opsx:review demo, then … factory run demo …`.
- ✓ Lock. Twelve processes starting at the same instant, five rounds: exactly one wins and eleven are refused each round, no lock file is left. A leftover lock, with a closed record or with no record, gives `UNKNOWN` with the `resume` command, blocks `run`, and `resume` removes it. The lock is released when the check under it refuses.
- ✓ Own-record close. The closer leaves a later record, a record without `id` and a missing record untouched, and closes its own. `closeStale` does not close a proven live record.
- ✓ `runAgents` catch. Only errors marked `refusal: true` are shown; their text holds the change name, a pid and commands, no ticket or agent text (checked with `PRIVATE` in ticket and summary). Other errors are rethrown and the CLI prints the generic blocked output as before.
- ✓ Wording fixes are in: `status` and `watch` are described as printing on stdout; invalid name and usage error both say `UNKNOWN`.
- ✓ Main specs and Non-goals: unchanged from the second cycle; no scenario of the four Factory specs becomes false.

## Findings

### Blocker

none

### Major

none

### Minor

1. Symlinked `running/` is a dead end in the line. Status advises `factory resume NAME`; `resume` refuses with `Factory state paths must not be symbolic links` and repeats the same advice; `run` prints the generic blocked output. The refusal names the cause but not the path, and the line never says to remove the link. This needs a hand-made link inside `.agents/factory/`.
2. `resume` run in the instant between another command's lock and its record write removes that lock. It needs a third simultaneous start to matter.
3. A second simultaneous start is refused with the "unclosed record … resume closes the stale record" text, although the first start is simply in progress. On a host with `/proc` the following `resume` is refused with the live-call text, so nothing is damaged.
4. Without `/proc` the live-call guard does not protect `resume`, and `watch` exits at once. This is a stated Non-goal; the line says the process cannot be proven.
5. After a hold and a green recheck the Implementer receives `Planning check passed after an operator hold` as `previous`, not an Architect summary.

## Required Before Apply

none

## Previous findings

- Cycle 2, Blocker 1 (a stale call record outside an in-flight phase looped the operator; `run` never named the way out): resolved. Reproduced through the CLI for a dead pid and for another host; status, the refused `run` and its line all name `factory resume NAME`, and `resume` ends the loop. New requirement, three fixture rows and a CLI test cover it; mutants M21–M24, M30 and M31 are killed.
- Cycle 2, Minor 1 (closer rewrote any record): resolved by the record `id`.
- Cycle 2, Minor 2 (check and write in two steps): resolved by the exclusive lock; verified with twelve simultaneous starts.
- Cycle 2, Minor 3 (stderr wording in proposal and README): resolved.
- Cycle 2, Minor 4 (invalid name said `STOPPED`): resolved; both lines say `UNKNOWN`.
- Cycle 2, Minor 6 (`closeStale` and `callInfo` skipped the symlink check): resolved; the leftover is Minor 1 above.
- Cycle 2, Minor 7 (task 4.1 `Files:`): resolved.
- Cycle 2, Minor 5 and 8: unchanged, kept as Minor 5 and 4 above.
- Cycle 1, Blockers 1–4 and Majors 1–3: resolved in cycle 2 and still resolved; the suite, the sweep and the replay cover them.
