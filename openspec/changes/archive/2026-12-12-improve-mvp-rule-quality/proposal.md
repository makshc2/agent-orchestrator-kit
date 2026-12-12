## Why
The pilot found 23 trailing whitespace hits in Markdown where line breaks can be intentional. It also reproduced two ledger regressions with no scoped knowledge for implementers.

## What Changes
- Add opt-in trailing-space-v2 with Markdown exclusions.
- Record both ledger lessons and compare checks on identical historical inputs.

## Capabilities
### New Capabilities
None.

### Modified Capabilities
- `rule-enforcement` adds a second version of the local whitespace check.

## Impact
The check registry, projection validation, repository knowledge, tests, pilot and docs change. No new dependency.

## Non-goals
No automatic migration, promotion, Markdown parsing or new ledger policy.

## Acceptance criteria
V1 retains its counts. V2 omits Markdown from findings and eligible files and detects code violations. Scoped knowledge recalls both lessons. A reproducible comparison separates replay results from live task measurements.
