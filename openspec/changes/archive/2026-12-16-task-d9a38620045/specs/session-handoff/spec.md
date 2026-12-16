## MODIFIED Requirements

### Requirement: Next-session prompt follows agent_language
Тіло промпта MUST використовувати ефективну project.agent_language з .agents/orchestrator.yaml, яку лише для поточної задачі перекриває перевірена мова Factory. За коду крім en англійське тіло заборонено. Команди, ключі Memory й шляхи незмінні. Субагент береться лише з backtick у Subagents to spawn або Next role чи карти Explorer→explorer, Architect→spec-architect, Spec Reviewer→spec-reviewer, Implementer й Archiver→порожньо. Для невідомого імені вживати `<phase-specialist>`.

#### Scenario: Ukrainian project gets Ukrainian prompt body

- **GIVEN** немає мовного перекриття Factory
- **WHEN** `.agents/orchestrator.yaml` має `project.agent_language: uk`
- **AND** агент виводить промпт наступної сесії
- **THEN** інструктивне тіло (починаю сесію, запусти restore, conductor, HARD STOP) написане українською
- **AND** перший рядок лишається `/opsx:<command> <name>`

#### Scenario: English project keeps English body

- **GIVEN** немає мовного перекриття Factory
- **WHEN** `project.agent_language` є `en` або відсутній
- **THEN** тіло промпта MAY бути англійською; команда `/opsx:` не змінюється

#### Scenario: Apply exit does not start archive in the same chat

- **GIVEN** усі таски `[x]`, канонічна Closed role `Implementer` і порожня секція `## Blocked`
- **WHEN** apply-сесія закривається через `handoff <name>`
- **THEN** CLI друкує замість next-role промпта один рядок `npx agent-orchestrator-kit archive <name> --sync` (його запускають у терміналі після merge)
- **AND** інструкція забороняє запускати archive (CLI чи `/opsx:archive`) у цьому ж apply-чаті

#### Scenario: Вільний текст Next role не стає ім'ям субагента

- **WHEN** `## Next role` містить `Implementer — відновити verification після усунення baseline lint` без backtick
- **THEN** промпт не містить `subagent-baseline` і `.cursor/agents/baseline.md`
- **AND** рядок субагента фази містить `<phase-specialist>` або порожнє ім'я

#### Scenario: Backtick-ім'я і карта ролей працюють

- **WHEN** `## Next role` містить `Architect (spawn \`spec-architect\`)`
- **THEN** промпт містить `subagent-spec-architect`
- **WHEN** `## Next role` містить лише `Spec Reviewer`
- **THEN** промпт містить `subagent-spec-reviewer`

#### Scenario: Відновлення іншою мовою
- **WHEN** задача Factory має pl у проєкті uk
- **THEN** restore навіть без повного handoff, секція Prompt і stdout використовують польську зі збереженням лімітів, протоколу батьківського агента й винятку archive
- **AND** мова інших задач і конфігурація не змінюються

## ADDED Requirements

### Requirement: Область дії мовного перекриття Factory
У Handoff file template, CLI persist is the durable Memory writer і Next-session prompt follows the parent-driven protocol значення project.agent_language MUST означати ефективну мову поточного NAME. Буквальні приклади прози Prompt та stdout обов’язкові лише для відповідної ефективної мови. Для restore без перекриття зберігаються чинні рядки, з перекриттям локалізується проза до обмеження розміру.

#### Scenario: Польський промпт у проєкті uk
- **WHEN** persist для pl записує Prompt і друкує stdout
- **THEN** обидва тексти містять польську рольову інструкцію замість обов’язкового лише для uk «Ти — conductor»
- **AND** незмінні /opsx:, команди, шляхи, імена ролей, conductor, HARD STOP, Closed role, Change, Done, Blocked, Attach, Subagents for this session, Constraints і формальні заголовки

#### Scenario: Неповний restore з багатобайтовими даними й понад десятьма рішеннями
- **WHEN** Factory виконує restore з перекриттям ja
- **THEN** пояснення, питання й тексти про пропуски японські, буквальні older entries і more omitted потрібні лише для en або без перекриття
- **AND** незмінні attach:, decisions: none, Memory entities: N, Memory JSON empty or missing, UNPERSISTED SESSION, RECOVERY BRIEFING, FACTS, UNKNOWN, CONTRADICTIONS, GAPS, QUESTIONS FOR THE USER, - none, DETAILS:, [DETAILS] і джерела у дужках
- **AND** після локалізації бриф обмежено 40 рядками, 4096 байтами UTF-8 і 200 символами на рядок без розриву символів, hooks без каталогу працюють як раніше
