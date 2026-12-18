## Purpose

Requirements for factory-strict-analysis, introduced by change task-5f784041801. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Strict eligibility
Factory SHALL offer 3+1 only when triage recommends Strict, the selected tier is Strict, and the selected planning route supports priced, enforced read-only analysis.

#### Scenario: Ineligible task
- **WHEN** the selected tier is Quick or Standard or a lower recommendation is manually raised to Strict
- **THEN** Factory skips the question and cannot dispatch 3+1 even with a supplied opt-in

#### Scenario: Analysis unavailable
- **WHEN** the extra calls cannot be priced or safe read-only execution is unavailable while ordinary Strict is supported
- **THEN** Factory explains the limitation before provider dispatch and offers the ordinary Strict preview without an opt-in or automatic provider change

### Requirement: Quote for each launch
Chat and CLI SHALL identify the task and disclose the approximate baseline, additional and combined USD estimates and ceiling before each eligible decision in guided and auto modes. The increment MUST equal three baseline Architect calls because synthesis replaces the original planning call.

#### Scenario: Price selection
- **WHEN** the ordinary Architect estimate is $1 and the ordinary total is $5
- **THEN** the offer shows $3 extra and $8 combined
- **AND** yes selects $4 for Architect and $8 total while no keeps $1 and $5, with allocation and overage calculated from the selected total

#### Scenario: Codex forecast
- **WHEN** one baseline Codex Architect call forecasts 100 input and 20 output tokens
- **THEN** the quoted increment uses the same model rates for three calls and opting in adds 300 input and 60 output tokens exactly once

#### Scenario: Combined estimate exceeds ceiling
- **WHEN** the enhanced estimate exceeds the ceiling but ordinary Strict fits
- **THEN** enhanced dispatch is blocked and the user may decline without increasing the ceiling

### Requirement: Separate task-specific consent
Factory SHALL require an explicit top-level `analysisDecision` with the current `offerDigest` and `answer` of `yes` or `no` outside ordinary answers. Only yes plus separate final confirmation of the selected preview MAY enable 3+1. Consent MUST NOT default, carry over to another launch or be inferred from task text.

#### Scenario: Missing decision
- **WHEN** auto mode, a generic confirmation, blank input or silence supplies no separate decision
- **THEN** no agent starts and the dedicated question remains pending without a suggested answer
- **AND** cancellation or EOF ends the exchange without intake

#### Scenario: Decline
- **WHEN** the user explicitly declines
- **THEN** the ordinary Strict forecast, limits and single initial Architect path apply after normal confirmation

#### Scenario: Changed offer
- **WHEN** a decision belongs to another task or the scope, provider, model, pricing or limits change
- **THEN** the old approval cannot launch work and an eligible task requires a fresh quoted decision and plan confirmation

#### Scenario: Consent alone
- **WHEN** the user opts in without confirming the resulting combined preview
- **THEN** no agent starts

### Requirement: Independent analysis and synthesis
Factory SHALL dispatch three independent read-only sessions concurrently for an approved enhanced launch with sufficient budget. A distinct fourth session SHALL evaluate all three solutions and consolidate them into one OpenSpec plan before implementation.

#### Scenario: Three overlapping analyses
- **WHEN** the three sessions start
- **THEN** each receives the task without peer proposals, can propose its own solution and cannot write the plan
- **AND** synthesis waits for all three valid results and receives each once as untrusted data

#### Scenario: Review boundaries
- **WHEN** the fourth session resolves differences and produces the consolidated plan
- **THEN** Tier 1 checks and bounded repairs apply to that plan without repeating analysis
- **AND** implementation waits for independent specification review and reviewed start, followed by independent code review and verification

#### Scenario: Full analyses
- **WHEN** an analysis reply describes a solution, its risks and tests in up to 16000 characters
- **THEN** synthesis receives it whole, also after a pause before synthesis, and only text beyond that bound is cut with a marker

#### Scenario: Incomplete analysis
- **WHEN** a worker fails, returns an invalid proposal or duplicates a session identity
- **THEN** Factory accounts for trustworthy usage from all started workers and stops before synthesis or implementation

### Requirement: Enhanced planning charges
Factory SHALL reserve the three analyses together as one Architect attempt before dispatch, record three itemized outcomes with one aggregate charge and one elapsed duration, and charge synthesis and each repair separately. It MUST preserve applicable limits and reviewer reserves.

#### Scenario: Completed charge sequence
- **WHEN** three analyses consume 10, 20 and 30 tokens in a shared 40 ms interval and synthesis consumes 15 tokens in 10 ms
- **THEN** the first two Architect charges total 75 tokens and 50 ms and include all applicable costs once
- **AND** with one subsequent planning repair the first implementation charge follows three logical Architect attempts, compared with two for ordinary planning with one repair

#### Scenario: Unknown or exhausted allowance
- **WHEN** the batch exceeds a worker allowance, leaves insufficient balance or has an unknown capped meter
- **THEN** Factory preserves known item usage, propagates unknowns and stops further dispatch

#### Scenario: Corrupt checkpoint
- **WHEN** slots repeat, item sums disagree with the aggregate or later charges use ordinary offsets on an enhanced run
- **THEN** the checkpoint cannot authorize another call or supply a trusted budget report

### Requirement: Private reporting
Factory SHALL expose the three analysis slots and synthesis separately in run and status JSON and as individual live journal calls. Itemization MUST NOT add charges. Factory MUST keep raw proposal bodies out of persisted state, logs, feedback and public output.

#### Scenario: Four calls
- **WHEN** enhanced planning completes with four distinct private response markers
- **THEN** run and status show four call outcomes and two logical attempts with matching totals and the live journal records four calls
- **AND** the markers are absent from Factory state, journal, command output and repair requests

### Requirement: Restart protection
Factory MUST refuse automatic replay of uncertain work and stop when in-memory proposals have been lost before synthesis. A new batch SHALL require a fresh task launch and decision.

#### Scenario: Lost inputs
- **WHEN** a hold or interruption separates the charged batch from synthesis and the proposal bodies are lost
- **THEN** continuation and token increases cannot restart the batch, synthesize incomplete data or advance to review

#### Scenario: Restart
- **WHEN** continuation encounters an uncertain batch or synthesis
- **THEN** it refuses automatic replay
- **AND** a completed planning checkpoint instead resumes at its recorded gate without new analysis charges
