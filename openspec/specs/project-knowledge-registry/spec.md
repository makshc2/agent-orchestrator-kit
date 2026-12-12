## Purpose

Requirements for project-knowledge-registry, introduced by change add-project-knowledge-registry. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Curated project records

The reader SHALL accept only optional project-root `openspec/knowledge.json` containing exactly version 1 and an entries array. Each entry MUST contain only a unique id and source (both lowercase kebab slugs up to 64 characters), kind (decision, lesson, example), status (confirmed, stale), nonempty roles and paths arrays of canonical role names and relative scopes, and text (1–240 trimmed single-line characters).

#### Scenario: Source outlives archive
- **WHEN** the project curates a lesson with source `add-pr-evidence-report` after that change was archived
- **THEN** it remains eligible without opening the original change or reading any other project

#### Scenario: Ambiguous or unsupported data
- **WHEN** two records share an id or a record lacks a source, has an unknown field or uses an unsupported role
- **THEN** the whole registry is invalid

### Requirement: Safe local input

The reader MUST reject malformed, unreadable, nonregular or over-64-KiB files and symlinked file or parent. Reject unsafe data before output, including controls, absolute or home paths, URLs, emails, private-key headers, Bearer tokens, sk-/ghp_ credentials and password, secret or token assignments. Scopes and query paths require slash-separated [A-Za-z0-9_-][A-Za-z0-9._-]* segments.

#### Scenario: Mixed file
- **WHEN** a valid entry accompanies a stale record with a bearer credential, home path or email
- **THEN** no entry, raw error, offending value or local path is printed by the registry

#### Scenario: Path escape
- **WHEN** a query includes traversal, a drive path or a backslash, or the file is a symlink outside the project
- **THEN** lookup fails without reading the target

### Requirement: Relevant bounded selection

Selection SHALL retain only confirmed entries matching both the role and at least one path by case-sensitive equality or descendant boundary. Sort by ASCII id, keep the first per whitespace-collapsed trimmed text, then take at most three. Render each as a single JSON-quoted advisory record with id, kind, source and text only. Entries MUST never be executed or change workflow decisions.

#### Scenario: Independent modules
- **WHEN** Implementer requests bin/hooks/report.js
- **THEN** an Implementer lesson scoped to bin/hooks matches while bin/hook, src, stale entries and Architect-only lessons do not

#### Scenario: Stable small result
- **WHEN** five eligible entries include two copies with different whitespace
- **THEN** only the first three distinct lessons in id order appear regardless of file order

### Requirement: Explicit lookup

The shared CLI SHALL provide `knowledge --role <canonical-name> --path <relative-path>` with repeatable paths. Return zero with the selected advisory section or empty stdout for no matches or absent registry. Invalid arguments or registry MUST return nonzero with only a fixed diagnostic on stderr. Lookup MUST work without an active change, writes, network, model calls or verification.

#### Scenario: Fresh process
- **WHEN** a new client looks up a reviewed example with two paths and only the second matches
- **THEN** the example appears once with its source and no project file changes

### Requirement: Optional restore enrichment

Successful handoff restore SHALL append the same selection for the canonicalized Next role (including spec-architect, spec-reviewer and code-writer aliases) and comma-separated Files of the first unchecked task, stripping a leading `new file:` per path. Missing or invalid scope, unknown role, absent or invalid registry or no matches SHALL silently skip enrichment. Existing briefing, recovery, exit status, memory and metrics semantics MUST remain intact. Quick requires no extra step.

#### Scenario: New change benefits
- **WHEN** a later change restores Implementer with a completed task in src followed by an unchecked task creating bin/hooks/report.js
- **THEN** the briefing contains the earlier matching hooks lesson and no src-only lesson

#### Scenario: No usable context
- **WHEN** restore has no open task or the registry is malformed
- **THEN** output and exit status match restore without a registry
