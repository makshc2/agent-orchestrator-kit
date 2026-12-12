## MODIFIED Requirements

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
