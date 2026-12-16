## Purpose

Requirements for kit-factory-codex-adapter, introduced by change add-factory-codex-adapter. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Explicit role execution
When selected, the adapter SHALL start a fresh noninteractive Codex session per role. Reviewer MUST use read-only sandboxing. Architect and Implementer SHALL use workspace-write. Unsupported or malformed requests MUST fail before dispatch.

#### Scenario: Independent review
- **WHEN** the conductor requests review after implementation
- **THEN** a fresh read-only session inspects work and returns its own identity and verdict

### Requirement: Role context
The adapter MUST provide ticket identity, remaining limits, prior feedback, role instructions and relevant advisory knowledge. Code roles SHALL be directed to the active plan, tasks and specifications. Context MUST be passed as data without shell interpolation.

#### Scenario: Repair
- **WHEN** review requests changes
- **THEN** the next implementation request carries that feedback and preserves pending verification

### Requirement: Bounded response
The adapter SHALL emit one validated conductor reply after successful execution, using CLI token counts or null and unknown cost. Invalid output, timeout, excessive output and process failures MUST exit nonzero without exposing raw provider data.

#### Scenario: Unknown usage
- **WHEN** a successful turn provides no usage
- **THEN** both tokens and costMicros are null

#### Scenario: Missing verdict
- **WHEN** the final review reply omits a valid verdict
- **THEN** the adapter fails without returning approval

### Requirement: Architect planning instructions
The adapter SHALL instruct Architect to include the six required level-two proposal headings and to address all supplied Tier 1 findings as data within the existing planning file scope while leaving review independent.

#### Scenario: Initial plan
- **WHEN** Architect receives null previous feedback
- **THEN** the prompt names Why, What Changes, Capabilities, Impact, Non-goals and Acceptance criteria as mandatory proposal sections

#### Scenario: Focused repair
- **WHEN** previous contains multiple findings including instruction-like text
- **THEN** the prompt keeps them in the data block and directs correction of all reported defects while preserving unrelated content and leaving review to the independent reviewer

### Requirement: Токени завершеного огляду за помилки файлу Codex

Лише для Reviewer з --defer-verdict після успішного codex exec з валідною телеметрією і відомою сумою токенів адаптер SHALL передати за помилки файлу підтверджені токени й null для ціни з CODEX_RESPONSE_EXIT. Для запиту з перевіреною парою моделі й reasoning він MUST додати розподіл токенів, для старого запиту лише суму. Інші помилки файлу в CLI адаптера MUST NOT повертати лічильників.

#### Scenario: Пошкоджений висновок
- **GIVEN** запит не містить пари моделі й reasoning
- **WHEN** після thread.started і turn.completed із 5 вхідними та 2 вихідними токенами Reviewer в цьому режимі повернув пошкоджений answer.json або APPROVE без summary
- **THEN** адаптер завершується з CODEX_RESPONSE_EXIT і передає лише 7 токенів та null без тексту, шляху й ідентифікатора

#### Scenario: Немає підстав передавати лічильники
- **WHEN** за пошкодженого файлу немає usage, є помилка телеметрії, викликаний Architect або відсутній --defer-verdict
- **THEN** адаптер завершується ненульовим кодом з порожнім stdout

#### Scenario: Парний запит Reviewer
- **WHEN** після коректного завершення Reviewer з --defer-verdict для вибраної пари не вдається прочитати валідний висновок із файлу
- **THEN** за наявності підтверджених метрик CODEX_RESPONSE_EXIT передає лише tokens, inputTokens, outputTokens, наявні cacheReadTokens та null у costMicros
- **AND** лічильники є невід’ємними безпечними цілими, сума дорівнює входу плюс вихід, кеш не перевищує вхід

#### Scenario: Конфлікт телеметрії
- **WHEN** заявлена модель або reasoning суперечить парі запиту чи кеш перевищує вхід
- **THEN** адаптер відхиляє результат без лічильників навіть за наявності суми токенів

### Requirement: Private read-only analysis operation
The Codex integration SHALL execute internal Strict analysis requests in fresh read-only sessions outside the ordinary role adapter contract. It MUST ask for a solution without plan writes or a review verdict.

#### Scenario: Isolated analysis
- **WHEN** a worker receives a validated internal analysis request
- **THEN** Codex runs read-only and receives no Architect writing instructions, peer proposals or review request

#### Scenario: Ordinary roles
- **WHEN** the external adapter receives a role request
- **THEN** Architect including synthesis and Implementer keep workspace-write, Reviewer keeps read-only and the existing error stdout rules apply

### Requirement: Usage for unusable Codex proposals
The private analysis operation SHALL preserve trustworthy completed-turn usage independently of proposal validity. It MUST NOT accept answer text as telemetry or forward an invalid proposal.

#### Scenario: Malformed proposal with telemetry
- **WHEN** a successful Codex turn reports five input and two output tokens for the approved model but the answer file is malformed
- **THEN** the worker records a failed analysis with seven tokens and the validated split for pricing, without proposal text or approval

#### Scenario: Untrusted telemetry
- **WHEN** the process fails or the completed turn or its model cannot be validated
- **THEN** no claimed meters from the proposal are credited and the result cannot enter synthesis
