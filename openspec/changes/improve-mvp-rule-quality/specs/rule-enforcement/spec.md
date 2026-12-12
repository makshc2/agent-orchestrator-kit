## MODIFIED Requirements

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
