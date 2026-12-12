## 1. Local registry

- [x] 1.1 Validate curated project records
  Files: new file: bin/project-knowledge.js, new file: test/project-knowledge.test.js
  Do: Read optional openspec/knowledge.json under the project root with a 64 KiB cap plus one probe byte, rejecting symlinked file or parent and nonregular files. Validate the whole closed {version:1,entries:[]} schema with unique id and source change slugs (lowercase kebab up to 64), kind decision/lesson/example, status confirmed/stale, nonempty canonical roles and paths arrays and trimmed text of 1–240 characters. Reject controls, absolute/home paths, URLs, emails, private-key headers, Bearer tokens, sk-/ghp_ credentials and password/secret/token assignments even in stale entries. Require slash-separated [A-Za-z0-9_-][A-Za-z0-9._-]* path segments.
  Done-when: node --test test/project-knowledge.test.js accepts all three kinds and absent file, rejects mixed unsafe content, duplicates by id, bad schema, symlinks, traversal, malformed and oversized files with no raw diagnostics.

- [x] 1.2 Select and render bounded advice
  Files: new file: bin/project-knowledge.js, new file: test/project-knowledge.test.js
  Do: Filter confirmed records by role and any exact or slash-descendant query path, case-sensitive. Sort by ASCII id, deduplicate trimmed whitespace-collapsed text, limit to three and render an advisory section using one JSON object per line with only id, kind, source and text. Return empty output for no matches.
  Done-when: node --test test/project-knowledge.test.js proves stable ordering after shuffling, duplicate suppression before limiting and exclusion of stale, wrong-role and adjacent module entries.

## 2. Shared CLI

- [x] 2.1 Expose manual lookup
  Files: bin/agent-orchestrator.js, new file: test/project-knowledge.test.js
  Do: Register and document in help knowledge --role <canonical-name> --path <relative-path> with repeatable paths. Use canonical role tokens and the registry path validator before loading. Emit selected advice or empty stdout on missing file or no match with exit zero. Give only fixed stderr diagnostics and nonzero exit for bad arguments or invalid registry. Avoid writes, model calls, checks and network.
  Done-when: node --test test/project-knowledge.test.js runs the CLI without a change, matches the second path once, verifies unchanged files and covers invalid arguments and secret-free errors.

- [x] 2.2 Enrich successful restore
  Files: bin/agent-orchestrator.js, new file: test/project-knowledge.test.js
  Do: Append the same advice on successful handoff restore using canonicalRole on Next role (also map spec-architect, spec-reviewer and code-writer) and the first unchecked tasks.md item’s comma-separated Files, stripping new file: per path. Silently skip unknown roles, missing or invalid scope, absent or invalid registry and empty results. Preserve existing output, metrics, recovery and Quick behavior.
  Done-when: node --test test/project-knowledge.test.js test/restore-recovery-briefing.test.js test/opsx-quick.test.js passes a fresh-process restore from a later change, checks new-file matching, ignores completed tasks and compares fallback output and exit with baseline.

- [x] 2.3 Document curation and pilot
  Files: README.md
  Do: Show a complete openspec/knowledge.json example sourced from add-pr-evidence-report, matching and unrelated CLI queries, restore selection, manual review for privacy, marking stale and removal. Describe comparing identical Quick tasks with and without the file using elapsed time, model calls and available token counts.
  Done-when: The example yields one matching lesson and empty unrelated output in a temporary project, and npm test passes.
