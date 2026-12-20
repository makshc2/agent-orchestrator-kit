## Purpose

Requirements for controlled-learning-loop, introduced by change add-controlled-learning-loop. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Offline drafts
Standard and Strict Factory workflows SHALL collect local incidents automatically. Scan and decisions SHALL combine validated automatic and curated evidence. Two distinct changes sharing topic, role, path and normalized rule MUST yield one deterministic draft with rule, examples from two changes, reason, scope, expected benefit, source references and revision digest.

#### Scenario: One pattern across sources
- **WHEN** a review finding and a failed check share a group and a correction provides a third matching incident
- **THEN** one draft references all three regardless of input order

#### Scenario: Insufficient evidence
- **WHEN** one incident repeats or two incidents have different roles
- **THEN** neither group qualifies

#### Scenario: Quick isolation
- **WHEN** Quick finishes with malformed learning data and no maintainer access
- **THEN** it performs no learning reads, jobs or waits and retains its existing result

#### Scenario: Unsafe input
- **WHEN** scan encounters unsafe, oversized, symlinked or invalid learning or knowledge data
- **THEN** it fails without exposing raw values or modifying state

#### Scenario: Independent changes
- **WHEN** retries, multiple channels and two curated references describe a pattern in one change
- **THEN** each distinct curated reference remains auditable and the change counts once
- **AND** a matching second change qualifies the group with one displayed example from each change

#### Scenario: Retry after a later pass
- **WHEN** another run reports the same pattern for that change and a later verification passes
- **THEN** the initial confirmed automatic observation remains once while retained

### Requirement: Scoped collisions
Scan and approval SHALL compare equal or nested paths for the same role across pending peers, active advice and confirmed registry entries. Duplicate normalized text or different rules for the same topic MUST block approval. Different overlapping registry advice MUST require acknowledgement by entry id.

#### Scenario: Conflict resolved
- **WHEN** competing drafts disagree on one topic under overlapping scopes
- **THEN** each identifies the other and approval fails until one is rejected

#### Scenario: Registry changed
- **WHEN** a confirmed lesson duplicates a draft after scan
- **THEN** approval detects the duplicate and writes nothing

#### Scenario: Ambiguous lesson
- **WHEN** overlapping confirmed advice has different text and no topic
- **THEN** approval requires explicit acknowledgement while stale entries are ignored

### Requirement: Human decision authority
Only the isolated maintainer account SHALL decide on exact revisions in a protected project ledger. Workspace records, self-declared identities and agent-controlled paths MUST confer no authority. Missing isolation MUST leave only draft generation available.

#### Scenario: Agent tries to activate
- **WHEN** a workspace agent supplies a forged decision, alternate home or interactive input
- **THEN** authoritative active advice remains unchanged

#### Scenario: Candidate changed
- **WHEN** the maintainer approves an outdated digest
- **THEN** the command refuses and shows no new active revision

### Requirement: Durable advisory history
The ledger SHALL retain ordered immutable decision snapshots with actor, time, reason and revision. Listing MUST distinguish history from active advice. Only approval replaces active advice. Rejection closes a pending version and disabling retires the active version. Closed revisions MUST resist replay. Before disabling or replacing active advice the maintainer command MUST retire its rule binding. An absent projection permits the decision. Unsafe state or retirement failure MUST abort it.

#### Scenario: Revision lifecycle
- **WHEN** the maintainer approves v1, rejects v2 and disables v1 after removing the inputs
- **THEN** v1 remains active until disabled, all three decisions remain visible and a repeat approval of v1 fails

#### Scenario: Replacement
- **WHEN** the maintainer approves a new revision of an active draft
- **THEN** only the successor is active and both snapshots remain available without changing project knowledge or gates

#### Scenario: Unsafe projection or failed retirement
- **WHEN** disable or successor approval encounters an unsafe projection or cannot publish removal
- **THEN** the command fails without appending a decision or changing active advice

#### Scenario: Ledger failure after removal
- **WHEN** retirement succeeds but recording the decision fails
- **THEN** previous advice remains active without a binding and can be observed again

### Requirement: Shared finding contract
Reviewer findings and user corrections MUST use the same closed object of topic, role, path, rule, example, reason and benefit. Factory SHALL validate the target and derive change, kind and reference locally. It MUST keep the existing provider contracts and never dispatch extra model calls to collect evidence.

#### Scenario: Safe targets
- **WHEN** a finding targets Reviewer with a valid project-relative path
- **THEN** its target becomes Spec Reviewer and the local change and group determine the reference

#### Scenario: Bounded input
- **WHEN** a JSON payload exceeds 4096 UTF-8 bytes, lacks any field, adds a service field, uses an unknown role or invalid scope, or includes unsafe or oversized text
- **THEN** collection rejects it without reproducing its contents

### Requirement: Independent review observations
Factory SHALL read prefixed LEARNING_V1 findings from a validated, independently identified Reviewer requesting changes only after successful accounting and durable acceptance, and MUST hold them as candidates in the private task checkpoint. A candidate MUST NOT reach the learning cache or any prompt before the user answers. It MUST preserve existing verdicts, binding checks, limits, phases, charges and reservation handling.

#### Scenario: Accepted independent reply
- **WHEN** a Reviewer distinct from the Implementer returns REQUEST CHANGES with valid prefixed lines, ordinary prose and malformed lines within the allowance
- **THEN** only the distinct valid patterns are held as candidates once the final checkpoint has been saved
- **AND** the learning cache is not written

#### Scenario: Last repair
- **WHEN** an otherwise acceptable independent REQUEST CHANGES exhausts only repairs
- **THEN** collection retains its findings in both the legacy blocked and task-budget budget paths without dispatching another call

#### Scenario: Insufficient acceptance
- **WHEN** the reply is usageOnly, lacks a valid verdict or identity, reuses the Implementer identity, overflows accounting, violates a meter or remains uncertain
- **THEN** there is no candidate even when repairs are exhausted or charges were saved

#### Scenario: Compatible summary
- **WHEN** a legacy adapter returns prose alone or a reviewer approves
- **THEN** the existing response handling continues with no finding

#### Scenario: Bounded candidates
- **WHEN** more than five distinct valid findings arrive during one task
- **THEN** the first five are kept, later ones are ignored and no error is shown

### Requirement: Explicit corrections during ongoing work
The parent chat conductor SHALL submit only a user's explicit correction to a known Standard or Strict workflow using learning record-correction and literal JSON stdin. The route MUST be available on continuation and restoration without repeating intake. Recording MUST confer no decision rights.

#### Scenario: Restored task
- **WHEN** the user explicitly corrects work in a restored known Standard or Strict task in this checkout or an installed profile
- **THEN** the conductor submits one safe correction using the local CLI without editing files by hand or beginning another task

#### Scenario: Unknown scope
- **WHEN** a direct correction has an ambiguous change, target role or path
- **THEN** the conductor clarifies the missing scope before recording anything

#### Scenario: Excluded feedback
- **WHEN** a message is a question, quote, incidental discussion, agent response or Quick follow-up
- **THEN** no correction is submitted

#### Scenario: Forged authority
- **WHEN** a correction supplies extra records, service fields, decision instructions or an invalid workflow
- **THEN** it grants no privileges and invalid input is refused without a cache update

### Requirement: Identifiable test failures
Factory SHALL group automatic check incidents only by a specific failed case in a verified project test file. The identity MUST be stable across runs and independent of command, input hash, ordinal, source line and task file list. Unsupported, ambiguous and unscoped failures MUST contribute no observation.

#### Scenario: Same suite, different tests
- **WHEN** two changes fail different Node TAP 13 assertions under the same command, including different titles in the same file or the same title in different files
- **THEN** the failures do not corroborate each other

#### Scenario: Recurring assertion
- **WHEN** the same uniquely named assertion in the same test file fails across two changes at different lines and input fingerprints
- **THEN** one Implementer suggestion identifies that test file, case and both references
- **AND** confirmed advice for its parent path participates in collision checks while a similarly prefixed sibling does not

#### Scenario: No reliable case
- **WHEN** a suite exits nonzero without a complete supported assertion, or the title is ambiguous, the path escapes the project or the test file is linked
- **THEN** no check observation is created from the exit, command or task scope

### Requirement: Private verification evidence
Factory MUST collect a test failure only from a freshly completed full verification of the same change, session, check, configured command, stable inputs, reviewed plan, started run and reserved next attempt. Private proof SHALL leave public reports, fingerprints, PASS logic, charging and exit codes unchanged.

#### Scenario: Red test in a successful hook
- **WHEN** the bound hook exits zero after a real nonzero test exit and its private proof matches the current full FAIL with outcome failed and the exact reserved run
- **THEN** the failed workflow retains one safe observation per identified case with its report fingerprint

#### Scenario: Mismatched evidence
- **WHEN** the session, check key, command, pre/post/current digest, plan, change, run start or absolute reserved attempt differs or is missing
- **THEN** the workflow records no check incident

#### Scenario: No fresh execution
- **WHEN** the verifier fails to spawn, signals, times out, skips, reuses evidence, narrows scope, accepts a pre-existing failure, interrupts or has stale or unavailable evidence
- **THEN** no incident is collected and resume cannot invent one from prior status

#### Scenario: Public compatibility
- **WHEN** the same snapshot is rendered with or without private collection
- **THEN** both hooks and Factory reports preserve their existing JSON bytes, Markdown and report fingerprint
- **AND** normal CLI calls do not write private proof to an inherited descriptor

### Requirement: Bounded project evidence
Factory SHALL keep at most 128 sanitized automatic observations and 128 notification digests within 64 KiB in an isolated Git-ignored private directory. All writers MUST serialize updates atomically and avoid exposing raw replies, commands, test output or session identifiers. Collection failures MUST preserve workflow results.

#### Scenario: Independent files and identifiers
- **WHEN** a change named learning starts and two safe 100-character names share their first 64 characters
- **THEN** the run file and cache coexist and the long names count as separate sources

#### Scenario: Unsafe or unavailable storage
- **WHEN** any writer encounters tracked or unignored destinations, linked or unsafe paths, malformed data, a busy lock or unavailable storage
- **THEN** it refuses the unsafe update without disclosing values, disturbing existing data or changing Factory results

#### Scenario: Concurrent and isolated writes
- **WHEN** writers record independent changes concurrently and another project has the same names
- **THEN** successful updates survive together within retention limits and projects remain separate

#### Scenario: Capacity reached
- **WHEN** new observations or marks would exceed count or byte limits
- **THEN** oldest entries are evicted within bounds without editing curated files or protected history

### Requirement: One automatic suggestion
Factory SHALL expose at most one unseen revision per outer Standard or Strict result, ordered by key, in CLI JSON, human output and chat. It MUST show rule, reason, two linked examples, references, benefit, role, path, digest and warnings. Workspace suggestions MUST state that decision status is unchecked.

#### Scenario: Multiple eligible patterns
- **WHEN** several patterns qualify together during nested workflow calls
- **THEN** the outer result alone announces and marks the first revision and the next result can present the next unseen revision

#### Scenario: Retry after presentation
- **WHEN** an announced digest remains in notification history and no other draft qualifies
- **THEN** resume emits no suggestion and explicit scan still permits inspection

#### Scenario: Competing advice
- **WHEN** a hidden peer or confirmed knowledge overlaps the selected suggestion
- **THEN** it identifies applicable blockers and required acknowledgements even when the competing draft is not displayed

### Requirement: Historical decision compatibility
The ledger MUST validate original snapshots by their original format and new snapshots by strict reconstruction binding all references and linked examples. Protected scan and decisions SHALL exclude exact decided revisions and new revisions whose original-format projection was already decided.

#### Scenario: Historical pair from one change
- **WHEN** a historical snapshot relies on two references in one change
- **THEN** its history remains valid and those references alone cannot form a new draft

#### Scenario: Previously decided evidence
- **WHEN** an approved, rejected, replaced or disabled original revision projects from the current evidence
- **THEN** it stays closed under the new format and repeated approval leaves the active advice and any binding intact

#### Scenario: New successor
- **WHEN** an independent new source changes the projection of an active original revision
- **THEN** the successor is eligible for fresh review and only a successful explicit approval replaces the active revision

#### Scenario: Altered examples
- **WHEN** a displayed second example changes on a new-format draft or a historical snapshot is malformed
- **THEN** the old approval digest cannot authorize the change and malformed history is refused

### Requirement: Reviewed evidence transfer
Protected approval and rejection involving automatic observations MUST bind the target digest and a separate complete evidence fingerprint from a protected scan. Only the isolated maintainer SHALL decide. Workspace exports and chat MUST confer no authority. Approval MUST repeat current collision, acknowledgement and replay checks.

#### Scenario: Separate checkouts
- **WHEN** the maintainer reviews the exported observations and performs a protected scan with matching curated inputs
- **THEN** the target digest matches Factory and the scan supplies a distinct fingerprint covering the full evidence set

#### Scenario: Missing conflicting neighbor
- **WHEN** group B conflicts with group A at protected scan and B is removed from the transfer before a decision on A without changing A's digest
- **THEN** the reviewed fingerprint no longer matches and no decision or binding change occurs

#### Scenario: Authority and current state
- **WHEN** a transfer supplies its own authority, omits the separately reviewed fingerprint or approval encounters a new duplicate, conflict, closed revision or missing acknowledgement
- **THEN** no approval or retirement occurs

#### Scenario: Existing commands
- **WHEN** a workspace has no protected access or a maintainer uses only curated v1 data
- **THEN** draft-only scan still works independently and curated-only protected commands retain their established syntax

### Requirement: Readable decision events
Before any binding retirement or append, the maintainer command SHALL verify that the complete serialized event fits the ledger reader's limit. Automatic processing MUST never approve, reject, disable, bind, promote or edit rules.

#### Scenario: Event expansion
- **WHEN** valid inputs produce a formatted event exceeding 256 KiB including UTF-8 encoding and final newline
- **THEN** the decision is refused before retiring any binding or modifying history

### Requirement: End-of-task learning questions
When a task reaches human review with held candidates, Factory SHALL list up to five of them in the run result and in status. The conductor SHALL ask the user, for each, whether to add it to this project's learning file and whether it is likely to recur in other tasks of this project. Only two yes answers record a candidate.

#### Scenario: Both yes
- **WHEN** the user answers yes and yes for a candidate
- **THEN** `learning answer` writes one observation to the project's private learning cache and removes the candidate

#### Scenario: Any other answer
- **WHEN** either answer for a candidate is no
- **THEN** the candidate is dropped and nothing is written

#### Scenario: No answer yet
- **WHEN** the user has not answered
- **THEN** the candidates stay pending, are shown again by status, are never written and never block the task

#### Scenario: Invalid answer
- **WHEN** an answer names an unknown candidate, repeats one or adds a field
- **THEN** the command refuses it and changes nothing

#### Scenario: No authority
- **WHEN** an answer is recorded
- **THEN** it confers no decision rights and the two-changes threshold and the protected decision stay as they are

### Requirement: Project-local learning
Learning MUST stay inside the project. Factory SHALL write candidates and recorded observations only under the project's private `.agents/factory/` directories, never to a user-level, global or other project location. It MUST NOT put a raw finding, candidate, cache entry or draft into any role prompt. Only confirmed knowledge for the role and path, at most three compact entries, may appear.

#### Scenario: Isolation
- **WHEN** a task holds candidates and answers are recorded while the home and configuration directories are empty
- **THEN** those directories stay empty

#### Scenario: Prompts
- **WHEN** a prompt is built after candidates exist
- **THEN** it contains no candidate text

#### Scenario: Another project
- **WHEN** another project of the same user runs a task
- **THEN** it reads none of these candidates or observations
