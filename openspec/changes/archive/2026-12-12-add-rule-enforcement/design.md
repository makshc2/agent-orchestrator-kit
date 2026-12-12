## Context

The private learning ledger requires a separate maintainer uid. Readers cannot open it. The opt-in Git hook already runs a staged review gate. Quick and that gate have independent contracts.

## Goals / Non-Goals

Measure a registered check on one approved revision, then enable it deliberately. Support line and file scopes. Exclude arbitrary scripts, learned patterns, full dependency analysis and autonomous promotion.

## Decisions

1. Share a small v1 projection instead of granting ledger access. Admin provisions /var/lib/agent-orchestrator-rules/<project> (same root-owned safe ancestor rules as learning, project owned by the non-root ledger maintainer, 0755). Its rules.json is a regular single-link 0644 file owned by that uid, max 64 KiB. Validate every component, reject links, unsafe modes and unknown fields. Store project and bindings (digest, approved path, registered versioned id, mode, initial observation counts). Role describes the authoring context. Checks apply to every edit under that path regardless of caller role.
2. Serialize mutations under the learning project lock. `rules observe <digest> --project <slug> --check <id> --base <sha>` requires active advice and runs a complete in-scope sample against HEAD in a trusted maintainer clone. Atomically publish observation and counts on success. `rules enforce <digest> --project <slug> --check <id>` requires that exact observed pair still active. One binding per digest. Refuse rebinding. Readers report per-run statistics without writing shared counters.
3. Remove affected bindings before committing learning disable or same-key replacement, preserving other bindings. Missing projection is normal. Abort on unsafe state or write failure. A failed ledger write after removal leaves advice unbound, safely recoverable by observing again. Readers use a fresh snapshot each invocation.
4. Use static JS functions. trailing-space-v1 detects ASCII space/tab at end of added text lines (ignore CR in CRLF). private-import-v1 compares each touched JS file's distinct static one-line import specifiers containing a path segment named private. Compare whole files so moving an existing import is harmless. Avoid dynamic imports of checker code and running project tools.
5. Compare immutable Git trees via bounded argv calls (no external diff, textconv or shell). Use HEAD to index for staged checks, empty tree on unborn branch, explicit full base commit to HEAD elsewhere. Follow Git-detected renames within scope. Treat entry into scope as creation. Ignore deleted files and non-regular/binary blobs. Use raw NUL-delimited change records and object ids, with 8 KiB argv, 5 s and 1 MiB per output stream per Git call. Process the first 256 records and at most 16 MiB of blob pairs total. Any truncation, invalid base, malformed record, unmerged index, timeout or read failure is a gap. Continue independent reads and retain complete pairs. Count touched regular text candidates (only .js for imports), even without added lines. Gaps are visible even when confirmed findings take precedence. Only confirmed enforced findings yield exit 1.
6. Chain the opt-in staged check after successful review using AOK_RULE_PROJECT. Leave verify on ubuntu-latest and its steps untouched. A separate rules job needs successful verify and a configured repository variable. Use a disposable self-hosted Linux VM labeled aok-rules. Before registration, infrastructure read-only bind mounts only the live project directory at its canonical path, preserving numeric ownership and atomic replacements. No ledger, secrets, elevated privileges or persistent credentials. Run the full checkout CLI using PR base or push before SHA. Pass values through quoted environment variables. Both integrations forward output and status including unavailable on missing mount or zero SHA.

## Risks / Trade-offs

- A projection reveals paths and counts to readers. Provision only for suitable projects. Trusted CLI and host configuration are operational prerequisites. A modified checkout or bypassed local hook cannot provide tamper resistance.
- File detection covers a narrow syntax. Version IDs freeze semantics. Broader detection requires another registration and observation.
- Without a matching runner the job queues. A modified checkout can change the evaluator, so CI is advisory against such edits. Offline copies can go stale and are unsupported.

## Migration Plan

Existing projects stay idle. Provision readers, sync the managed script, observe, inspect counts and opt into enforcement. Disable through learning and remove integration settings to roll back. Retire bindings before downgrading the ledger writer.

## Open Questions

None for the file-scoped pilot.
