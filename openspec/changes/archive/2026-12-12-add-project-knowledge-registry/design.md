## Context

Restore already presents Done, Attach, recent decisions and Memory counts. The evidence pilot showed that a cached result can be reused. Registry lookup must leave that evidence alone. A maintainer could record the lesson that report readers should avoid store recovery writes.

## Goals / Non-Goals

Make a reviewed observation discoverable in another change and bound its context cost. Keep collection, approval automation, rule execution and Quick orchestration outside this feature.

## Decisions

- Use optional, Git-reviewed `openspec/knowledge.json` with a closed v1 envelope. A single small file makes review and rollback straightforward. Searching historical transcripts would expose unreviewed content. A human assigns confirmed or stale status. The source is a change slug that survives archival, never a path to open.
- Use a pure local reader and selector shared by CLI lookup and restore. Validate the complete file before emitting anything. Refuse symlink components under the project root and cap reads at 64 KiB plus a probe byte. Fixed error codes avoid echoing input. Treat output as quoted data with an advisory label.
- Use canonical role names and literal directory boundaries. Scope automatic restore to the first unchecked task to avoid bringing every module into a session. A separate lookup covers cases where the next task or role differs. Lexical ID ordering is stable across clients.
- Add the section only to an already successful briefing. Existing attachment, recovery and metrics logic stays intact. Quick has no mandatory lookup or new write.

## Risks / Trade-offs

- Pattern checks catch defined secret forms only. Maintainers must inspect text before committing. A single invalid record suppresses the file, so explicit lookup reports validation errors.
- Human freshness labels can drift. Mark obsolete entries stale in Git and review them when changing a contract.
- Live token costs remain unknown. Compare identical Quick tasks with the file absent and present before broad rollout, recording model calls, elapsed time and available token counts.

## Migration Plan

Ship with no registry. A project opts in by adding the documented file and removes it to disable enrichment. Existing Memory data requires no conversion.
