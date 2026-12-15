## ADDED Requirements

### Requirement: Verified Browser profiles

The free probe SHALL validate the complete generated record for each client, including the exact Codex Playwright list, and verify the unchanged Browser-only entry and launcher in each disposable profile. It MUST use no MCP configuration override.

#### Scenario: Missing or altered field
- **WHEN** generation or copying drops a Codex name, adds an environment value, changes the launcher or introduces an extra server into the test profile
- **THEN** the probe blocks the affected path before trusting any tools or page read

#### Scenario: Free client operations
- **WHEN** the isolated probe starts Codex or Cursor Agent
- **THEN** Codex uses plain `app-server` without a model turn, and Cursor Agent enables Browser before listing tools in its own trusted temporary Git project
- **AND** a sandbox-off retry occurs only once after an explicit browser sandbox failure inside offline bwrap, never on the host

### Requirement: Authorized Browser follow-up for project preparation

For the project preparation follow-up, only the conductor MAY make model requests. It MUST first perform the free checks and limit each available, already authorized Codex, Cursor Agent or Claude Code CLI to one short request outside the checkout using only the verified Browser, an isolated temporary profile, a disposable loopback page and normal host sandbox settings.

#### Scenario: Proof of reading
- **WHEN** a request names a fresh loopback URL and omits the independent random marker
- **THEN** success requires the exact marker, evidence of the verified Browser call for that URL, the matching browser page request and no alternative channel
- **AND** discovery, an intended call or a correct guess alone cannot establish success

#### Scenario: Missing proof or access
- **WHEN** access, authorization, isolation or trustworthy Browser evidence is unavailable
- **THEN** skip or stop that client without retries, installing Amp, login, copying credentials or changing real settings
- **AND** clean up after every outcome and append a sanitized Ukrainian account of versions, package hash, steps, evidence, attempts, time, tokens, cost and blockers without replacing earlier results
- **AND** use null for unknown measurements, state a specific cause only when proven and leave unsupported parity claims open
