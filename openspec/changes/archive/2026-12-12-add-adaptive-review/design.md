## Context

R13–R14 caution against imposing expensive repeated reads and multiple writers. Keep the experiment offline.

## Goals / Non-Goals

Recommend depth and compare evidence. No workflow mutation or model calls by the CLI.

## Decisions

Use explicit Git commits in a disposable repository so unrelated worktree edits never contaminate the pilot. Bind the comparison to both commit IDs and the supplied requirements bytes. The operator transcribes distinct reviewers' findings with shared issue IDs after independent reads and supplies adjudication, mandatory test status and budget state. Report JSON only. Treat missing evidence as unknown.

## Risks / Trade-offs

Operator judgments and independence are attested, not authenticated. File and requirement thresholds are hypotheses. A single change cannot validate adoption.
