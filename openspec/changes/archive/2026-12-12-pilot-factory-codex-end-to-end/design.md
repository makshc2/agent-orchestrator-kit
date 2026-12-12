## Context

In `readPlan`, the first unchecked match supplies the binding ID. A separate global replacement normalizes checked boxes before hashing. Both expressions currently require a literal space after the ID.

## Goals / Non-Goals

Keep selection and hashing consistent for horizontal tabs. Preserve the checkbox prefix, ID grammar, space behavior and drift checks. No shared parser or changes to other components.

## Decisions

Replace only the post-ID space in each expression with `[ \t]`. Retain the selection capture and the normalization lookahead so the replacement changes only the tick. General whitespace could match a newline. Trimming or rewriting separators would hide formatting edits.

## Risks / Trade-offs

The two expressions could diverge. Exercise both through the existing temporary fixture and injected commands. A mixed list exposes skipped binding, while a tab-only list exposes a failed start before a wording edit can be tested. After the fix, verify that wording and separator edits still invalidate the start.
