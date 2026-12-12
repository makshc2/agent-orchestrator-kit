## Purpose

Requirements for controlled-learning-loop, introduced by change add-controlled-learning-loop. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Offline drafts
Only explicit learning scan or decision commands SHALL process curated review, failed-check and human-correction incidents. Two distinct change/reference pairs sharing topic, role, path and normalized rule MUST yield one deterministic draft with rule, example, reason, scope, expected benefit, source references and revision digest.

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

