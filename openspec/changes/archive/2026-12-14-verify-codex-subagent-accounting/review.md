# Tier 2 review

**Verdict:** APPROVE

## Checklist

- ✓ Proposal, design, delta and tasks agree after the revision: five controls, one test file, one report, a checksum baseline, and a recommendation with the key migration left as an open question. No scope creep against Non-goals.
- ✓ No conflict with main specs. change-metrics keeps `session_meta.payload.session_id` as the Codex source id and forbids tests from reading the developer `~/.codex`. The change observes that behaviour in temp homes and only names the two requirements a later fix would modify.
- ✓ Every requirement and scenario maps to a task. The delta's six "not established" items are a subset of the seven in 2.2.
- ✓ Numbers recompute against the raw probe data and a scratch run of the 1.1 fixture on the current CLI: 31020, 110031028, 10031023, 70000012, 3003 → 7009, session components 100000000/22/25000000 and 10000000/7/2500000.
- ✓ The checksum command was dry-run into a scratch file from the repo root: exit 0, 102 entries (52 files under bin/ including the untracked `bin/codex-progress.js`, 50 metrics.json including four active changes), none from this change's own directory, and `sha256sum -c --quiet` on it exits 0.
- ✓ Holding child responses cannot deadlock: spawn_agent returns its agent_id before the child's first response (two-children probe, parent request 2 precedes child request 3), so the parent reaches its wait_agent request without the child. With n assigned at send, the three child requests fall between the wait_agent response and the parent's next request by construction.
- ✓ Default part spawns only node and stays deterministic without Codex. Live part is opt-in, bounded by a 60 s kill and a 10-request parent cap.
- ✓ Claims are limited: local CLI telemetry for the measured version and `codex exec`, sink sees only proxied attempts, four discriminating controls plus a baseline, no migration rule prescribed.

## Task verdicts

1.1 | ✓ | Baseline command works as written. Fixture totals and the stated component values reproduce on the current CLI.
1.2 | ✓ | Mock, sink, env, wire shapes and version comparison are specified. Each control has its own dirs and servers. The zero-children control is a baseline.
1.3 | ✓ | Interval is deterministic through the response hold and send-time numbering. Bounds of 10 and 3 requests keep subset sums unique.
1.4 | ✓ | Absolute CLI path, per-control cwd and CODEX_HOME, total = largest thread counter. Invariance is checked by content hashes.
2.1 | ✓ | Contents, tables, baseline label, subset-sum caveat and network wording are specified.
2.2 | ✓ | States that the stored base is the largest thread counter, explains the consequence of a plain key swap, and leaves migration open.
2.3 | ✓ | Explicit pass conditions, including the checksum command.

## Findings

### Blocker
None.

### Major
None.

### Minor

1. `sha256sum -c` detects edits and deletions of listed files, not files added under bin/ after the baseline. The post-apply code review should also look at `git status --porcelain bin`. `--quiet` is a GNU coreutils flag, which is fine on this Linux host.
2. Task 1.3 Done-when asks for exact comparison-result checks "for each" of the five controls, while 1.2 says the zero-children control only checks counter = ledger sum. Read 1.2 as governing: the baseline pins the equality, the four child controls pin the classifier result.
3. The baseline lists the metrics.json of four other active changes. A handoff or archive of any of them during apply makes the check fail. Design says to name the cause in handoff and not to regenerate the file. That is the correct reading and should be followed literally.
4. Proposal Impact names the test and the report but not `invariance.sha256`, which will be archived with the change. Cosmetic.

## Required Before Apply

None.

## Previous findings

Required Before Apply, cycle 1:

1. Task 2.2 transition claim — resolved. 2.2, design "Міграція ключа", the delta scenario and proposal acceptance now state that session_id holds the largest thread counter and leave the migration rule as an open question.
2. Task 1.3 interval race — resolved. The mock holds child responses until the parent's wait_agent response is sent and numbers requests at send. The delta scenario matches.
3. Tasks 1.4 and 2.3 invariance check — resolved. Content hashes in `invariance.sha256`, written first in 1.1 and verified in 1.1, 1.4 and 2.3. Dry run confirmed untracked files are covered.

Minor, cycle 1:

1. Missing component values in 1.1 — resolved. Values and the inequality are stated, with a rule for a differing re-measurement.
2. Zero-children control not discriminating — resolved. Baseline in design, delta, 1.2, 2.1 and 2.2. A wording leftover is Minor 2 above.
3. Subset-sum claim for output — resolved in design and 2.1.
4. Wire shapes absent — resolved in design, 1.2 and 1.3.
5. Relative handoff path and shared dirs — resolved in 1.2 and 1.4.
6. Requirement title "Мережева ізоляція" — resolved. Now "Проксі-пастка живих запусків".
7. Limits list and named change-metrics requirements — resolved in 2.2 and the delta.
