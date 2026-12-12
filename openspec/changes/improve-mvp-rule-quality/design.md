## Context
The pilot measures historical diffs. Existing projections authorize versioned behavior.

## Goals / Non-Goals
Reduce ambiguous Markdown signals while preserving code checks. Ledger lessons remain advice.

## Decisions
Filter candidates by final path suffix before reusing v1 counting. Derive projection IDs from the closed check registry so both paths agree. Keep v1 bindings untouched. Compare on identical candidates with the current registry for knowledge lookup.

## Risks / Trade-offs
Excluding entire Markdown files also skips genuine mistakes. Retain v1 for strict projects. Upgrade all readers before binding v2 because older readers reject unknown checks.
