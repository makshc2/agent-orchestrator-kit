# Spec Review

**Change:** add-project-knowledge-registry
**Date:** 2026-12-12
**Verdict:** APPROVE

## Checklist

- ✓ Proposal, design and tasks agree on manual Git curation, explicit lookup and optional restore advice.
- ✓ Delta requirements cover the versioned file, whole-file rejection, path and role matching, bounded output, lookup and restore fallback.
- ✓ Existing requirements remain compatible. The recovery section ends at DETAILS, the metrics start is unchanged, and Quick has no extra invocation.
- ✓ Scope respects all Non-goals. No collection, approval automation, enforcement or model invocation is introduced.
- ✓ All five tasks are actionable from their contracts. The CLI already exports the canonical role tokens and helpers.
- ✓ Vue 3 checks are inapplicable to this Node CLI.

## Findings (Blocker / Major / Minor)

### Blocker
none

### Major
none

### Minor
Commander can echo invalid arguments before an action runs. The shared role normalizer also feeds session metrics. Both cases fit the existing CLI task contracts.

## Required Before Apply

None.

## Task verdicts

1.1 | ✓ | The schema, bounded read, unsafe inputs and whole-file rejection are specified with negative tests.
1.2 | ✓ | The task gives the matching boundary, sort and deduplication order, limit and output fields.
2.1 | ✓ | The CLI contract specifies repeatable paths, empty results, fixed errors, exit codes and read-only verification.
2.2 | ✓ | Next role aliases, first unchecked task scope, fallback and existing restore regression suites are explicit.
2.3 | ✓ | The archived example source exists, and both sample queries and the Quick comparison have clear checks.

## Fix During Apply

- 2.1 Cover parser errors before the action callback. Pass an unknown option containing a sentinel and assert fixed stderr, empty stdout and a nonzero exit for knowledge alone.
- 2.2 Keep additional alias handling local to knowledge selection. Verify a hyphenated Next role selects the expected advice while pending.role retains its baseline value.

## Previous findings

none — first review cycle
