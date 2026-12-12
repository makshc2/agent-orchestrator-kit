## ADDED Requirements

### Requirement: Tab-separated task titles
The factory SHALL accept a space or horizontal tab immediately after an existing two-part numeric task ID for first pending task selection and checked-box normalization. It SHALL ignore only completion ticks (`x` or `X`) in matching task lines and retain all other formatting and wording in the digest.

#### Scenario: First pending title follows a tab
- **WHEN** pending task 1.1 has a tab before its title and pending task 1.2 has a space
- **THEN** verification binds task 1.1

#### Scenario: Completion alone preserves the reviewed plan
- **WHEN** only the checkbox of a tab-separated task changes from unchecked to checked
- **THEN** the reviewed digest remains unchanged

#### Scenario: Edited task invalidates the start
- **WHEN** a tab-separated title changes or its separator changes to a space after start
- **THEN** verification rejects the plan before binding
