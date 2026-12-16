## ADDED Requirements

### Requirement: Незалежна прив’язка джерел Claude і Cursor

Для нових джерел Claude й Cursor локальний збирач SHALL передавати записувачу v2 підтверджений ключ сесії з рядка CLI. Записувач SHALL зберігати компактний sourceBindings[id] із platform і fingerprint поряд із sourceIds та sourceTotals без масиву sources. Відбиток MUST бути SHA-256 UTF-8 ключа після trim, у малому hex. Списання Factory, час, сума, назва файлу чи фільтр MUST NOT бути джерелом ключа.

#### Scenario: Від рядка до закритої сесії
- **WHEN** збирач читає Claude JSONL із message.id і sessionId або Cursor hook з id і conversationId, відповідність ключа session_id оболонки підтверджена
- **THEN** записувач ставить під ідентифікатором джерела платформу й відбиток sessionId для Claude або conversationId для Cursor
- **AND** роль закритої сесії походить із канонічної Closed role, окрема мапа sourceSessions зберігає значення session_id потоків Codex

#### Scenario: Дозбір та рівні лічильники
- **WHEN** дозбір Cursor через CLI чи hook повторює id або отримує більшу накопичену суму того самого id
- **THEN** прив’язка збережена, компактна сума Cursor оновлюється без дубля, різні розмови з однаковими лічильниками не зливаються
- **WHEN** збирач знову бачить уже записаний message.id Claude навіть із більшою сумою
- **THEN** жодна зміна не отримує повторного внеску чи приросту, усі поля попереднього запису лишаються незмінними

#### Scenario: Немає доказу
- **WHEN** для нового джерела ключ відсутній, його відповідність не доведена чи виявлено суперечливі ключі
- **THEN** немає придатної для підтвердження прив’язки, старі записи не доповнюються припущеннями

### Requirement: Виняток для компактної прив’язки v2

Для нових підтверджених джерел Claude й Cursor при записі та дозборі CLI чи hook це правило SHALL мати пріоритет над обмеженнями переліку компактних полів у «Джерело spend», «Cursor spend hook» та «Leftover після amp-usage» лише для додавання sourceBindings. Прапорцеві суми, правила фіксації сум і окрема мапа sourceSessions Codex MUST зберігатися. Масив sources MUST NOT записуватися.

#### Scenario: Дозбір за фіксованих сум
- **WHEN** для сесії зі spendSource flag надходить нове підтверджене джерело Claude або Cursor
- **THEN** разом із sourceIds, sourceTotals і byModel зберігається sourceBindings для нового id, суми сесії й spendSource залишаються незмінними, sources відсутній
