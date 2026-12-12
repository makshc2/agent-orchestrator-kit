## Why

A lesson learned while building the evidence report can help a later change in the same module. Today a new session has to know which old change to search, and loading every archived discussion would waste context.

## What Changes

- Let maintainers curate project decisions, lessons and examples in one optional, versioned file.
- Surface a small set of confirmed entries for the next role and relevant paths during restore. Provide a local lookup when the role or paths are known only later.
- Reject unsafe input and suppress duplicates before displaying any knowledge.

## Capabilities

### New Capabilities

- `project-knowledge-registry` governs the portable record format, validation, matching and optional briefing section.

### Modified Capabilities

None. Existing session restore outputs and side effects remain required.

## Impact

The shared Node CLI gains a read-only lookup and optional restore enrichment across clients. Add tests and a README example. No service, migration, package dependency or automatic write is required.

## Non-goals

Automated learning, approval workflows, policy enforcement, model calls, scanning transcripts and changing Quick completion belong outside this change.

## Acceptance criteria

- A fresh session finds a confirmed lesson from an earlier change. A different module or role receives none.
- Stale, duplicate, private and malformed input cannot inject extra context or block restore.
- A project without a registry retains existing behavior. Quick requires no extra call.
