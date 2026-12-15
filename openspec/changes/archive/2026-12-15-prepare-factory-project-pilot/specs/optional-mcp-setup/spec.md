## ADDED Requirements

### Requirement: Codex Browser environment forwarding

The Codex Browser example and generated entry SHALL use node and the existing relative launcher with `env_vars` listing only `PLAYWRIGHT_MCP_HEADLESS`, `PLAYWRIGHT_MCP_ISOLATED`, `PLAYWRIGHT_MCP_SANDBOX` in that order. Only operator-supplied values can be forwarded. Setup MUST write no values or permissions and leave other clients' Browser entries unchanged.

#### Scenario: New setup with environment variables present
- **WHEN** the operator has set a Playwright variable and an unrelated secret and runs `mcp-setup`
- **THEN** the Codex table contains just command, args and the fixed names, without values, arbitrary variable names or a sandbox override
- **AND** JSON Browser entries still use only command and args

### Requirement: Preserve operator Browser settings

Setup SHALL upgrade the exact old generated Codex Browser table once, preserve customized tables byte for byte and respect `--no-browser`.

#### Scenario: Existing generated block
- **WHEN** the original bare Browser header, node command and single launcher argument are present between other tables
- **THEN** setup adds the list once, preserves surrounding content and a second run leaves the file identical

#### Scenario: Operator owns the block
- **WHEN** the entry has a comment, extra flag, custom executable, different arguments or its own environment settings
- **THEN** setup retains it without appending another Browser entry
- **WHEN** Browser setup is skipped
- **THEN** no Browser entry is added or migrated
