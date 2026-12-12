## 1. Draft generation

- [x] 1.1 Validate curated incidents
  Files: bin/project-knowledge.js, new file: bin/learning.js, new file: test/learning.test.js
  Do: Reuse registry safety, role, path, slug and 64 KiB regular-file checks for optional openspec/learning.json v1 with incidents containing source/ref/topic slugs, role, path, kind (review/check/correction), safe 1–240 character rule/example/reason/benefit and for checks a report fingerprint and failed check key. Reject unknown fields, conflicting source/ref reuse and invalid knowledge.
  Done-when: node --test test/learning.test.js accepts all three kinds and verifies sanitized failures for unsafe text, symlinks, oversized files and invalid records.

- [x] 1.2 Group and compare drafts
  Files: new file: bin/learning.js, new file: test/learning.test.js
  Do: Group by topic, role, path and lowercased whitespace-collapsed rule, requiring two unique source/ref pairs. Sort by pair, take first example/reason/benefit, include scope and all references, SHA-256 hash fixed-order JSON key and full draft separately. Compare other pending and active rules and confirmed knowledge for same role and equal or slash-nested paths. Flag equal text as duplicate, same-topic disagreement as conflict and other registry overlaps for acknowledgement by id.
  Done-when: node --test test/learning.test.js proves order independence, one draft from two matches, replay deduplication, scope boundaries, conflict ids and stale exclusion.

## 2. Maintainer decisions

- [x] 2.1 Protect project history
  Files: new file: bin/learning-ledger.js, new file: test/learning-ledger.test.js
  Do: Require a real non-root maintainer uid matching a 0700 project slug directory under fixed root-owned /var/lib/agent-orchestrator with safe ancestors. Reject symlinks, unsafe permissions, uid mismatch and unsupported platforms. Ignore environment overrides. Serialize writes with exclusive lock and atomic rename to fresh numbered JSON events. Fail closed on malformed or discontinuous history.
  Done-when: node --test test/learning-ledger.test.js uses injected filesystem fixtures to verify authorized append, forged workspace and HOME rejection, lock contention and corrupted history refusal.

- [x] 2.2 Apply exact revision decisions
  Files: new file: bin/learning-ledger.js, new file: test/learning-ledger.test.js
  Do: Under lock regenerate pending drafts for approve/reject, excluding decided digests. Block approval on duplicates, conflicts or missing overlapping registry acknowledgements, excluding own previous revision. Allow disable only by stored active digest without inputs. Append full draft, digest, action, uid, UTC time, rationale and acknowledgements. Fold history so approval replaces same-key advice, rejection preserves it and disable closes it.
  Done-when: node --test test/learning-ledger.test.js proves stale digest and replay refusal, reject then peer approval, registry recheck, revision replacement, disable after input removal and complete ordered history.

## 3. Shared CLI

- [x] 3.1 Expose isolated commands
  Files: bin/agent-orchestrator.js, new file: test/learning-cli.test.js
  Do: Add learning scan for workspace drafts and optional --project <slug> for protected comparison with active and decided revisions. Require --project for learning list (history and active advice) and learning decide <approve|reject|disable> <digest> --reason <text> with repeatable --ack <id>. Load only on invocation. Keep Quick, report, restore, knowledge and gates unchanged.
  Done-when: node --test test/learning-cli.test.js verifies draft-only scan, unavailable ledger refusal, authorized listing via test fixtures and unchanged Quick completion with malformed learning input and no learning access.

- [x] 3.2 Document the operator workflow
  Files: README.md
  Do: Show a review, failed hooks report --json check and human correction as curated inputs. Document separate trusted installation and account, admin provisioning, reviewed data transfer, draft-only limits without isolation, all commands, conflict resolution, ledger backup and rollback by ceasing use.
  Done-when: README includes a reproducible two-incident scan and approval, rejection and disable examples with explicit authority boundaries.
