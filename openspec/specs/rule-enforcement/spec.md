## Purpose

Requirements for rule-enforcement, introduced by change add-rule-enforcement. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Protected observation
Only the isolated learning maintainer SHALL bind an active approved digest to one registered versioned check under its approved path. Binding MUST begin in observe with a complete sample measuring eligible files and new findings. No instruction text or workspace configuration may supply executable behavior.

#### Scenario: Initial sample
- **WHEN** the maintainer observes an active digest against a base with one eligible file and two new findings
- **THEN** the binding records observe, one file and two findings without blocking

#### Scenario: Invalid attempt
- **WHEN** an unauthorized user, inactive revision, unknown checker, empty sample, incomplete sample or second binding is supplied
- **THEN** observation fails without modifying bindings or executing supplied instructions

### Requirement: Separate enforcement decision
Only a separate maintainer decision on an active observed digest and its exact check id SHALL promote that pair to enforce.

#### Scenario: Premature enforcement
- **WHEN** approval alone, a different check id or an agent request is offered for promotion
- **THEN** promotion fails and no new blocking rule exists

#### Scenario: Promotion
- **WHEN** the maintainer promotes the measured pair
- **THEN** subsequent checks enforce that pair and preserve its sample counts

### Requirement: Retirement
Learning disable or approval of a same-key successor MUST retire the previous digest's binding before the decision takes effect. Unrelated bindings SHALL remain unchanged.

#### Scenario: Disable
- **WHEN** the maintainer disables an enforced revision
- **THEN** the next run permits the previously blocked change absent other blockers

#### Scenario: Replacement
- **WHEN** a bound revision is superseded
- **THEN** neither revision can block until the successor has its own observation and promotion

#### Scenario: Failed retirement
- **WHEN** a required projection removal cannot be published
- **THEN** the learning decision fails and the prior advice remains active

### Requirement: Scoped deterministic findings
Checks SHALL use exact or descendant candidate paths independent of caller role. trailing-space-v1 MUST flag added lines ending in space or tab. private-import-v1 MUST flag newly introduced distinct static single-line import specifiers with a private segment across touched JS files, comparing whole files per path.

#### Scenario: Local edits
- **WHEN** a staged edit adds one offending line beside an old violation and an unstaged fix
- **THEN** only the new staged violation counts, ignoring CRLF terminators

#### Scenario: Architectural edits
- **WHEN** a file moves an old private import and adds a different private import
- **THEN** only the new specifier counts

#### Scenario: Boundaries
- **WHEN** a change includes deleted files, binary files, symlinks, sibling prefixes and a detected rename within scope
- **THEN** only new findings relative to the renamed file's old content qualify

### Requirement: Read-only manual checks
The CLI SHALL evaluate the current protected project projection against HEAD to index or explicit base commit to HEAD. Text and JSON MUST report per-binding mode, digest, check, eligible file count, new finding count and outcome without source text. Only new enforced findings SHALL produce a blocking result. Gaps MUST be distinguishable from a clean run.

#### Scenario: Mixed modes
- **WHEN** two observed findings and one enforced finding are evaluated
- **THEN** both counts appear and exit is 1, while observation alone exits 0

#### Scenario: Invalid inputs
- **WHEN** the only projection is forged in a checkout, malformed or inaccessible, or the base is unavailable
- **THEN** checks report unavailable with exit 0 and disclose no raw input

#### Scenario: No bindings
- **WHEN** the valid projection is empty
- **THEN** checks report skipped and exit 0

### Requirement: Shared integrations
The opt-in Git pre-commit script after successful review and kit CI SHALL invoke the manual evaluator when configured for a project. Unconfigured consumers MUST retain their prior behavior.

#### Scenario: Matched snapshots
- **WHEN** the staged candidate and CI commit contain the same new enforced finding against the same baseline
- **THEN** both integrations block just as manual checks do

#### Scenario: Existing failure
- **WHEN** staged review fails or an existing CI check fails
- **THEN** rule checks cannot convert the failure to success

#### Scenario: Visible integration gaps
- **WHEN** the configured hook or CI lacks the projection, or CI receives a missing or all-zero base
- **THEN** the integration displays unavailable with a safe reason and exits 0 absent confirmed enforced findings

#### Scenario: Hostile configuration
- **WHEN** a project or event base contains shell syntax or option-like input
- **THEN** integrations pass each value as a single quoted argument via environment variables and the evaluator rejects it without executing or echoing it

### Requirement: Eligible samples
Each check SHALL count touched regular text candidates within scope, including renames and edits with no added lines. private-import-v1 MUST restrict eligibility to case-sensitive .js paths. A NUL in the first 8000 bytes marks binary content. Deleted, binary and nonregular candidates MUST be ignored. Opt-in trailing-space-v2 SHALL use trailing-space-v1 counting except that final paths ending in .md, .mdc or .markdown (case insensitive) MUST be excluded from eligibility and findings.

#### Scenario: Different sample sizes
- **WHEN** a change touches a text README and a .js file with no new violations
- **THEN** trailing-space-v1 counts two files and private-import-v1 counts one
- **AND** a README-only change skips the import check and cannot initialize its observation

#### Scenario: Mixed paths
- **WHEN** guide.MD and guide.md.js each add a line ending in a tab
- **THEN** v2 counts one file and one finding while existing v1 bindings still count two files and two findings

#### Scenario: Documentation only
- **WHEN** only a.mdc and b.Markdown change
- **THEN** v2 skips with zero eligible files and cannot initialize observation

### Requirement: Bounded evaluation
Each Git call MUST stay within 8 KiB of argv, five seconds and 1 MiB per output stream. Evaluation SHALL process up to 256 change records and 16 MiB of combined blob data per run. Limit overflow, missing or invalid commits, unmerged entries, malformed output, timeout or failed reads MUST produce visible unavailable reasons. Only complete comparisons may contribute counts.

#### Scenario: Partial evaluation
- **WHEN** one file is unreadable or exceeds a limit
- **THEN** complete independent comparisons within budget still count and the affected sample cannot initialize observation

### Requirement: Findings alongside gaps
All entry points SHALL retain confirmed findings and report gaps separately. Any confirmed enforced finding MUST block with exit 1 even alongside unavailable inputs. Checks without enforced findings MUST exit 0.

#### Scenario: Mixed result
- **WHEN** one file yields an enforced finding and another file or binding is unavailable
- **THEN** CLI, hook and CI display blocked and the unavailable reason and exit 1
- **AND** observing instead reports the finding and gap with exit 0
