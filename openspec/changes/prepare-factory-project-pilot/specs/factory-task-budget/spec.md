## ADDED Requirements

### Requirement: Named history diagnosis

A diagnosis SHALL apply existing historical selection to the named run's own tier and sealed executor profile, checking duplicate identities first, Factory evidence second and ledger attribution last. It MUST preserve triage exclusions, limits, counters and maxima. Only confirmed and missing records qualify for history.

#### Scenario: Usable observation
- **WHEN** a unique completed run has consistent workflow, agent and full passing verification evidence for 90 tokens and a matching closed Codex ledger
- **THEN** diagnosis returns `{"status":"confirmed","tokens":90,"difference":0}`
- **WHEN** the matching ledger is absent and the same run still qualifies
- **THEN** diagnosis returns `{"status":"missing","tokens":90,"difference":null}` and triage for a comparable new task counts it once

#### Scenario: Duplicate identity
- **WHEN** two candidate workflows share digest and startedAt even if another check would reject one
- **THEN** both return duplicate and neither contributes to history

#### Scenario: Unusable observations
- **WHEN** the workflow is absent, incomplete, malformed, missing its budget snapshot or accompanied by stale evidence, inconsistent charges, a token raise or an overrun
- **THEN** the outcome is ineligible
- **WHEN** valid observations have contradictory, ambiguous, unreadable or disputed ledger evidence
- **THEN** the outcome is unreliable even if total tokens match

### Requirement: Private history diagnostics

Budget diagnosis SHALL read only validated local history and ledger paths without following symlinks or changing files. Valid-name results MUST contain only status, tokens and difference. Excluded records MUST return null for both numeric fields. Errors MUST hide private data.

#### Scenario: Untrusted files
- **WHEN** a state file, ledger or parent is linked, or malformed evidence embeds private text
- **THEN** the target is never followed, no private content, path, identifier or launch details appear and the project remains byte-identical
- **AND** an unsafe workflow path yields ineligible and an unsafe matching ledger yields unreliable
