## ADDED Requirements

### Requirement: Optional rules job
Kit CI SHALL keep verify on ubuntu-latest with its existing steps and add a separate rules job requiring successful verify and a nonempty repository variable AOK_RULE_PROJECT. The job MUST run the checkout CLI with full history on an isolated disposable self-hosted Linux runner labeled aok-rules with a read-only project directory provided by infrastructure. CI results are advisory against changes to the evaluator itself.

#### Scenario: Configured job
- **WHEN** verify succeeds after npm ci, strict validation and npm test with a project configured
- **THEN** rules compares the PR base or push before SHA to checkout HEAD using the live projection at /var/lib/agent-orchestrator-rules/<project>/rules.json
- **AND** a missing mount produces visible unavailable output and exit 0

#### Scenario: Job skipped
- **WHEN** verify fails or the repository variable is empty
- **THEN** rules does not run and verify retains its result
