## Purpose

Requirements for factory-phase-models, introduced by change select-factory-phase-models. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Deterministic supported selection

Factory SHALL choose a priced, supported Codex model and reasoning level for every applicable phase of a new built-in Codex run using complexity, role and repair context.

#### Scenario: Complexity and role affect selection
- **WHEN** a catalog with all preferred profiles serves simple Quick, ordinary Standard implementation and elevated Strict planning
- **THEN** repeated identical inputs yield the same choices, with low, medium and high reasoning respectively and a cheaper Quick model than Strict planning
- **AND** Standard fixes, planning corrections and independent reviews use high reasoning

#### Scenario: Complexity within a tier
- **WHEN** a Quick task grows from one file to multiple files while remaining eligible for Quick
- **THEN** its low reasoning rises to medium
- **AND** high risk or a sensitive path takes precedence over file count and raises reasoning to high

#### Scenario: Different local Codex profiles
- **WHEN** a listed and priced Luna, Terra, Sol and Astra support the required efforts
- **THEN** simple Quick prefers Luna, ordinary implementation prefers Terra, Strict analyses prefer Sol and difficult planning, synthesis, implementation and review prefer Astra
- **AND** if the preferred version is absent, hidden or lacks the requested effort, the first eligible alternative in policy order is selected at that effort and explained before consent

#### Scenario: Catalog availability
- **WHEN** no local model catalog exists
- **THEN** documented bundled pairs with exact rates can be quoted with an account-access warning
- **AND** an existing empty or invalid catalog cannot authorize a selection and preview invokes no provider

#### Scenario: No qualified pair
- **WHEN** all candidates for a required phase lack verified rates or support for its effort
- **THEN** Factory identifies the blocked phase before reservation and launches no agent

### Requirement: Visible phase choices

Factory SHALL show phase, model, reasoning and a concise explanation for each applicable Codex selection in preview and status, distinguishing forecasts from incurred estimates.

#### Scenario: Enhanced planning and repairs
- **WHEN** a user accepts Strict 3+1 and later inspects status after a repair
- **THEN** the three indexed analyses, synthesis, planning corrections, implementation, fixes, review and re-review retain the previewed choices
- **AND** unused allowances do not appear as incurred charges

#### Scenario: Safe reporting
- **WHEN** several models contribute to the run
- **THEN** live and status summaries identify individual models without exposing prompts, proposals, session identifiers or raw telemetry in the breakdown

#### Scenario: Packaged chat consent
- **WHEN** the installed chat instructions guide a Strict offer, including in automatic mode
- **THEN** both alternatives disclose phase choices, reasons, token volumes, rates, allowances and the total difference including any change in synthesis price
- **AND** a separate yes or no precedes the selected preview with its phase details and a later explicit launch confirmation

#### Scenario: Installed live transitions
- **WHEN** a Quick or agent call changes from pending to charged with no other live change
- **THEN** installed status text and JSON, status --live and watch --live reflect that phase transition
- **AND** Quick works from its own record without an agent checkpoint, event journal or task budget

### Requirement: Phase forecast

Factory SHALL price each expected occurrence at its selected rates without cache discounts and use the resulting forecast for budget comparison.

#### Scenario: Alternative planning paths
- **WHEN** analysis and synthesis have different rates
- **THEN** ordinary Strict includes one initial Architect and enhanced Strict replaces it with three individually priced analyses and one synthesis
- **AND** each alternative counts its correction, fix and re-review allowances once and the displayed increment equals the difference between totals

#### Scenario: Role shares and repair occurrences
- **WHEN** a Codex forecast uses a 101-token target with two planning corrections and one allowed fix and re-review
- **THEN** rounding 25%, 55% and 20% up yields initial volumes of 26, 56 and 21 with each full analysis and synthesis using 26
- **AND** rounding each quarter of an initial volume up gives 7 per correction, 14 per fix and 6 per re-review
- **AND** every occurrence rounds its own 15% output share up and uses the remainder as input, so each correction has 2 output and 5 input tokens

#### Scenario: Cost rounding boundary
- **WHEN** the four enhanced planning occurrences cost 2001, 2002, 2003 and 2004 microdollars after individual upward rounding and each of two corrections costs 500 microdollars
- **THEN** the Architect subtotal of 9010 microdollars rounds up once to one cent
- **AND** the sum of the individually rounded role subtotals determines the displayed forecast and ceiling comparison

#### Scenario: Only enhanced pricing fails
- **WHEN** ordinary Strict remains quotable but one optional analysis or synthesis cannot be priced and a previous enhanced approval is supplied
- **THEN** Factory explains why 3+1 is unavailable, discards stale consent, returns ordinary Strict for fresh confirmation and launches nothing

#### Scenario: Ceiling
- **WHEN** the selected forecast exceeds the ceiling by one cent
- **THEN** Factory presents the over-budget state without launching
- **AND** equality alone does not block confirmation

### Requirement: Approval integrity

Factory SHALL bind the available schedules to analysis consent and the chosen schedule including rates to confirmation and persisted execution state.

#### Scenario: Stale approval
- **WHEN** a phase effort or rate changes before acceptance even though the displayed total stays equal
- **THEN** affected offer and confirmation tokens cannot authorize execution

#### Scenario: Resume after defaults change
- **WHEN** an approved run resumes or legally retries with unchanged execution bindings after session, local catalog, configuration or pricing changes
- **THEN** it uses the saved phase pair and rates without reselecting

#### Scenario: Damaged checkpoint
- **WHEN** a versioned plan is removed, altered, duplicated or inconsistent with the approved route or charges
- **THEN** Factory rejects continuation before dispatch without falling back to legacy defaults

#### Scenario: Interrupted reservation
- **WHEN** Quick or enhanced analysis is interrupted with an outstanding reservation
- **THEN** inspection and resume do not replay the call or silently restart synthesis

### Requirement: Effective Codex arguments

Factory SHALL pass the frozen model and reasoning explicitly to each corresponding built-in Codex invocation while preserving role restrictions.

#### Scenario: Captured command arguments
- **WHEN** fake Codex handles Quick, ordinary Architect, analysis slots, synthesis, planning repair, implementation, a fix, review and re-review across test runs
- **THEN** each invocation receives exactly its phase model and reasoning override and analysis and review remain read-only

#### Scenario: Direct token-only launch
- **WHEN** a fresh direct run selects built-in Codex without a dollar limit
- **THEN** it freezes the selection at launch and passes both arguments on every call

#### Scenario: Conflicting identity
- **WHEN** telemetry explicitly contradicts the selected model or effort
- **THEN** Factory rejects the result without pricing the disputed usage or retrying automatically and preserves the existing incomplete-batch stop for analysis

### Requirement: Per-call cost attribution

Factory SHALL compute Codex estimates from validated usage and frozen rates once per call and reconcile model and role totals with existing budget accounting.

#### Scenario: Cached batch and synthesis
- **WHEN** three analyses and synthesis report valid usage with cached input
- **THEN** each call charges uncached input, cached input and output at the appropriate rates rounded up once to microdollars
- **AND** the batch consumes one Architect attempt and synthesis another without duplicating batch costs

#### Scenario: Incomplete or failed response
- **WHEN** one call lacks trustworthy usage and another returns malformed review text with valid usage
- **THEN** the known charge remains accounted for, the incomplete total stays unknown and no new allocation is unlocked

#### Scenario: Completed deferred review without usable text
- **WHEN** a paired deferred Reviewer returns a damaged answer file with a verified input, cache and output split
- **THEN** Factory charges the frozen-rate estimate once and records uncertain unless a budget stop takes precedence
- **AND** a repeat inspection or continuation cannot accept the verdict, charge again or start a repair

#### Scenario: Exhaustion
- **WHEN** a completed call consumes the last available microdollar of the hard cap
- **THEN** the charge is retained and no further paid call starts

### Requirement: Compatible routing

Factory SHALL preserve legacy checkpoint behavior and all non-Codex provider contracts.

#### Scenario: Existing runs
- **WHEN** a valid pre-change priced or unpriced checkpoint resumes with its original execution binding intact
- **THEN** its original binding, pricing behavior and request format remain valid without adding a phase plan

#### Scenario: Upgrade changes a bound executable
- **WHEN** a legacy checkpoint binds a router, bundled or direct adapter, or enhanced coordinator whose bytes have since changed
- **THEN** status can still inspect the saved state and continuation blocks before any dispatch without rewriting the binding or adding selections

#### Scenario: Mixed providers
- **WHEN** only Implementer uses Codex
- **THEN** only implementation and its fixes receive Codex settings and other roles retain their provider arguments and pricing rules
