## Why

Factory sees review findings, test failures and explicit corrections while a project is in progress. Today someone has to transcribe those incidents to discover repeated mistakes. A retry can also look like independent evidence. Maintainers need concrete examples from different changes and a trustworthy way to decide what advice to keep.

## What Changes

- During Standard and Strict work, collect safe structured findings from independent Reviewer responses, confirmed failures of identifiable test cases and explicit user corrections, including in resumed chats.
- Combine local observations with existing curated v1 incidents. Require two distinct changes per pattern. Automatically present one unseen suggestion with linked examples, revision and warnings in Factory and chat.
- Support offline inspection and reviewed transfer to the isolated maintainer. Check the complete transferred set and the exact target revision before a decision. Honor existing decisions and bindings across snapshot versions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `controlled-learning-loop` gains automatic project collection, independent occurrence counting, draft delivery and protected reconstruction of reviewed evidence.

## Impact

The change affects Factory's existing role prompts, verification handoff, workflow results, learning CLI and ledger readers, checkout and installed chat instructions, documentation and tests. A private bounded cache lives under the ignored Factory directory. Public verification reports, curated files and existing ledger entries stay unchanged.

## Non-goals

No conversation mining, arbitrary log collection, generic suite-failure rules, cross-project aggregation, extra model calls, adapter binding exceptions or Quick learning. No automatic approvals, registry edits, binding, promotion or gate changes.

## Acceptance criteria

- Two changes with the same pattern yield one deterministic suggestion. Retries, mixed channels in one change, unrelated tests from the same command and unconfirmed failures cannot qualify.
- New and resumed conversations accept only explicit corrections with known scope. Chat and CLI expose matching evidence and warnings. Scan remains available after announcement.
- Missing or unsafe learning state preserves Factory outcomes and protects private values. Reports retain their bytes and verification retains its PASS criteria.
- The isolated maintainer can reproduce and decide a reviewed revision. Removing a conflicting peer, replaying an old decision or exceeding ledger capacity cannot retire a binding or append an event.
- Offline tests and documentation cover collection, retention, recovery, version compatibility and the approval boundary.
