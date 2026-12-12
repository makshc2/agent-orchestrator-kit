## Context

PR evidence describes a snapshot, while knowledge v1 stores curated confirmed or stale entries. Neither records candidate decisions. Keep both formats intact.

## Goals / Non-Goals

Produce reproducible proposals and a human-controlled list of active advice. Exclude automatic enforcement, semantic inference, background jobs and registry promotion.

## Decisions

1. Curate historical signals in optional openspec/learning.json. Use version 1 and incidents with source (change), ref (stable incident slug within change), kind (review/check/correction), topic, role, path, rule, example, reason and benefit. For checks include report fingerprint and failed check key, for reviews reference the finding, for corrections use the human edit reference. A person or agent transcribes safe summaries from existing artifacts. These are claims for review, never proof that current checks passed. Avoid mining logs or requiring new Quick output.
2. Group by topic, role, path and whitespace-normalized case-folded rule. Count distinct source/ref pairs, even across kinds. Sort by pair and take the first example, reason and benefit, retaining all references. Use SHA-256 over fixed-order JSON of the group key as identity and over the complete draft as revision. Explicit labels trade recall for predictable grouping.
3. Compare overlapping same-role scopes (equal or slash ancestor) against peers, active rules and confirmed knowledge. Equal normalized text is duplicate. Different text for one topic is conflict. Registry records lack topics, so flag differing overlapping entries for explicit human acknowledgement. Recheck at approval, excluding the target itself. Block duplicates and conflicts. Resolve peer conflicts by rejecting one draft first.
4. Run learning scan in the workspace. Transfer its data to a protected maintainer checkout with trusted installed CLI, isolated from agent write and execution access. There learning decide and learning list use an owner-only per-project ledger in a fixed, administrator-provisioned directory under /var/lib/agent-orchestrator, keyed by a project slug, outside the checkout. A TTY or actor flag alone cannot identify a human. The trust boundary is a separate maintainer account with no agent access. No workspace file, agent-local ledger or copied list is authoritative. No automatic consumer. This avoids a signing service and key management. Without isolation, support draft-only operation. No private keys needed.
5. Store each decision as an exclusive sequential JSON event containing full draft, digest, action, OS user, UTC time, rationale and acknowledgements. Serialize writers by exclusive lock, publish by atomic rename and reject malformed or inconsistent history. Recompute candidates from reviewed inputs before approve/reject. A changed digest requires a new decision. Approval supersedes the previous active revision atomically. Rejection preserves it. Disable targets the stored active digest even without current inputs. Terminal revisions stay closed. List shows history and effective state.

## Risks / Trade-offs

Manual transfer costs operator time. Require review of source references and protected copies of both inputs. Different labels can miss equivalent errors. Show all evidence references for correction. Back up the ledger separately. Rollback stops invoking learning and leaves existing workflows untouched.
