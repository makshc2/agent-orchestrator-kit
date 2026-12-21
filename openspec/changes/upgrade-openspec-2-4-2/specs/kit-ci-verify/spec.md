## REMOVED Requirements

### Requirement: CI використовує Node 20 на ubuntu-latest
**Reason**: OpenSpec 2.4.2 requires Node.js >=22.20.0.
**Migration**: Use the compatible runner below.

## ADDED Requirements

### Requirement: CI uses a compatible Node.js runner

Job `verify` SHALL run on ubuntu-latest with Node.js >=22.20.0.

#### Scenario: Середовище runner

- **WHEN** job `verify` starts
- **THEN** actions/setup-node provides a compatible Node.js version on ubuntu-latest

### Requirement: Reproducible OpenSpec baseline

The kit SHALL pin @fission-ai/openspec to 2.4.2 in devDependencies and the npm lockfile and validate all live specs and changes in strict mode.

#### Scenario: Clean checkout

- **WHEN** a contributor runs npm ci on a supported runtime
- **THEN** the local OpenSpec CLI reports 2.4.2
- **AND** `npx openspec validate --all --strict` passes on the migrated repository
