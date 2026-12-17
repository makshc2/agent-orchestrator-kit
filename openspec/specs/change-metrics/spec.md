## Purpose

change-metrics — requirements merged from change fix-metrics-model-and-spend.

## Requirements

### Requirement: Файл metrics.json є git-tracked журналом change-у

Kit SHALL писати `openspec/changes/<name>/metrics.json` (після archive — у `openspec/changes/archive/YYYY-MM-DD-<name>/metrics.json`) зі схемою версії `2`: `version`, `change`, `createdAt`, `updatedAt`, `archivedAt` (`null` до фіналізації), `spend` (`inputTokens`, `outputTokens`, `totalTokens`, `costUsd`, `costUsdEstimated`), `spendByPlatform` (ключі `cursor`, `claude`, `amp`, `codex` → `inputTokens`, `outputTokens`, `totalTokens`, `costUsd`, `costUsdEstimated`, `ampCredits`, `source`),

#### Scenario: Restore створює валідний скелет

- **GIVEN** активна зміна без `metrics.json`
- **WHEN** виконується `npx agent-orchestrator-kit handoff <name> --restore` без `--no-metrics`
- **THEN** файл `openspec/changes/<name>/metrics.json` існує
- **AND** містить `version: 2`, `change: <name>`, `sessions: []`, `pending` з `startedAt`, `archivedAt: null`
- **AND** містить ключі `spendByPlatform` і `spendByModel`
- **AND** `spend` містить ключ `costUsdEstimated` зі значенням `null`

#### Scenario: Пошкоджений JSON не валить persist

- **GIVEN** `metrics.json` містить невалідний JSON
- **WHEN** виконується persist без `--no-metrics`
- **THEN** команда завершується з exit 0
- **AND** файл перезаписаний валідним об'єктом схеми версії `2` із новою сесією

#### Scenario: Legacy файл без spendByPlatform лишається читабельним

- **GIVEN** `metrics.json` без полів `spendByPlatform` і `spendByModel`
- **WHEN** виконується persist без `--no-metrics`
- **THEN** файл після запису містить `spendByPlatform` з ключами `cursor`, `claude`, `amp`, `codex`
- **AND** exit code 0

#### Scenario: Legacy сесія без spendSource читається як unreported

- **GIVEN** `metrics.json` із записом сесії без поля `spendSource`
- **WHEN** виконується `metrics <name>`
- **THEN** ця сесія трактується як `unreported`
- **AND** exit code 0

#### Scenario: Legacy файл без costUsdEstimated лишається читабельним

- **GIVEN** `metrics.json` без поля `costUsdEstimated` на `spend`, платформах і сесіях
- **WHEN** виконується persist без `--no-metrics`
- **THEN** файл після запису містить `spend.costUsdEstimated` (число або `null`)
- **AND** `spendByPlatform.cursor` містить ключ `costUsdEstimated`
- **AND** exit code 0

#### Scenario: v1 файл мігрує на першому записі

- **GIVEN** `metrics.json` `version: 1` з `sessions[0].sources` із 4 записів з чотирма різними id і двома моделями
- **AND** новий persist не має додаткових numeric contributions
- **WHEN** виконується persist без `--no-metrics`
- **THEN** файл має `version: 2`
- **AND** `sessions[0].sourceIds.length` дорівнює `4`
- **AND** `sessions[0].byModel.length` дорівнює `2`, а обидва рядки разом містять суму токенів цих 4 записів
- **AND** `sessions[0]` не має ключа `sources`
- **AND** `spend.totalTokens` не змінився

#### Scenario: metrics --migrate переписує архівний файл

- **GIVEN** `openspec/changes/archive/2026-09-07-x/metrics.json` `version: 1`
- **WHEN** виконується `metrics x --json`
- **THEN** stdout містить `version: 2` і `sourceIds`
- **AND** файл на диску не змінився
- **WHEN** виконується `metrics x --migrate`
- **THEN** файл на диску має `version: 2` і ті самі session numeric fields, `spend`, `totals`, `spendByPlatform`, `spendByModel` і `phases`
- **AND** schema-only `--migrate` не запускає recompute
#### Scenario: Legacy three-key spendByPlatform gains codex

- **GIVEN** `spendByPlatform` has only `cursor`, `claude`, and `amp`, and `cursor.totalTokens` is `12`
- **WHEN** persist runs without `--no-metrics`
- **THEN** the written object also has `codex`
- **AND** `spendByPlatform.cursor.totalTokens` is still `12`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `spendByModel` (масив `{ model, platform, inputTokens, outputTokens, totalTokens, costUsd, costUsdEstimated, ampCredits }`), `totals` (`sessions`, `durationMs`, `leadTimeMs`, `cloudSessions`), `phases` (ключ фази → `sessions`, `durationMs`, `startedAt`, `endedAt`, `leadTimeMs`, spend-поля включно з `costUsd` і `costUsdEstimated`, `agents`, `models`), `sessions` (масив записів), `pending` (`{ startedAt, role, platform, threadId, clientSource }` або `null`). Запис сесії SHALL містити `spendSource` (непорожній рядок), `ampCredits` (число або `null`), `costUsdEstimated` (число або `null`), `threadId` (Amp thread id, Cursor `conversationId`, або `null`), `sourceIds` (масив рядків id зібраних подій: Cursor `id`, Claude `message.id`, Amp `<thread>:<n>`, Codex `session_id`; порожній, коли клієнт невідомий і немає `--collect`), `sourceTotals` (об'єкт `{ [id]: totalTokens }` для upgrade кумулятивних Cursor-рядків того самого id), `byModel` (масив `{ model, platform, inputTokens, outputTokens, totalTokens, costUsd, costUsdEstimated, costSource? }` — per-model агрегат цієї сесії) і опційно `models` (масив id), коли моделей більше однієї. Optional `byModel[].costSource`, when present, MUST be one of `api-estimate`, `api-estimate-fallback`, or `amp-usage`; absence means no applicable provenance. `costUsd` SHALL містити лише billed / self-report / Amp usage `Cost: $N`. `costUsdEstimated` SHALL містити лише оцінений USD і MUST NOT дублювати billed `costUsd`. Запис сесії MUST NOT містити масив per-message `sources`; per-message об'єкти живуть лише в пам'яті адаптера під час collect. Файл change-у з 8 сесій SHALL лишатись близько 1k рядків незалежно від кількості повідомлень. Файл MUST бути git-tracked (не в gitignored cache). Пошкоджений або відсутній JSON SHALL замінюватись default-об'єктом з тими самими ключами, без падіння CLI. Відсутні нові поля в legacy-файлі SHALL мержитись з default (`spendByPlatform` з чотирма ключами (`cursor`, `claude`, `amp`, `codex`) і `null`-полями включно з `costUsdEstimated`, `spendByModel: []`, `sourceIds: []`, `sourceTotals: {}`, `byModel: []`, `spendSource: "unreported"`, `ampCredits: null`, `costUsdEstimated: null` на `spend` і сесіях). Legacy v1-файл із `sessions[].sources` SHALL нормалізуватись при читанні шляхом representation-only conversion: `sourceIds` = унікальні `sources[].id`, `sourceTotals` = `id → totalTokens`, `byModel` = агрегат `sources` за `platform` + `model`; після нормалізації ключ `sources` MUST бути відсутній. Schema-only migration MUST preserve every existing session numeric field and every existing top-level aggregate, including `spend`, `totals`, `spendByPlatform`, `spendByModel`, and `phases`; it MUST NOT recompute or invent consumer numbers. Derived fields without a legacy value SHALL remain null-honest. `metrics <name>` і `metrics <name> --json` SHALL читати v1 і v2 без запису на диск; `metrics <name> --migrate` SHALL переписати файл (включно з архівним) у v2 з цією exact numeric invariance і MUST NOT запускати recompute. Наступний звичайний persist/archive write після conversion SHALL додати свою сесію або contributions і перерахувати агрегати за звичайними правилами запису.
### Requirement: Restore записує старт сесії, persist — її закриття

`handoff --restore` SHALL записувати `pending` (`startedAt` = зараз, `role` з next role handoff-файлу, якщо він є, `platform`, `threadId`, `clientSource` з детекту клієнта). `handoff <name>` SHALL додавати елемент у `sessions` з: `startedAt` з `--started-at` або `pending.startedAt` або `endedAt` останньої закритої сесії або `createdAt` файла (MUST NOT бути раніше за `createdAt`; earliest event MUST NOT ставати `startedAt`); `endedAt` = зараз; `durationMs` = різниця, коли обидва кінці відомі,

#### Scenario: Restore + persist закриває одну сесію

- **GIVEN** `handoff.md` with Closed role `Architect` and next role `spec-reviewer`
- **AND** collect returned no transient source records with a model
- **WHEN** `handoff <name> --restore` runs, then `handoff <name> --model claude-opus-5 --input-tokens 12000 --output-tokens 3000 --cost-usd 0.42`
- **THEN** `pending` є `null`
- **AND** `sessions` має один запис з `role: Architect`, `phase: spec`, `model: claude-opus-5`, `totalTokens: 15000`, `costUsd: 0.42`
- **AND** `phases.spec.agents` містить `Architect`
- **AND** `phases.spec.models` містить `claude-opus-5`

#### Scenario: Два persist без restore лишаються двома сесіями

- **GIVEN** немає `pending`
- **WHEN** виконуються два persist підряд без `--restore`
- **THEN** `sessions.length` дорівнює `2`
- **AND** записи не злиті в один

#### Scenario: Persist без restore починається з last.endedAt

- **GIVEN** `metrics.json` має 6 сесій, остання `endedAt` T, `pending: null`, немає `--started-at`
- **AND** persist runs with `--platform amp`
- **AND** у `AMP_DATA_DIR/threads` є 74 треди цього cwd з usage за три місяці до T
- **WHEN** виконується persist
- **THEN** `sessions[6].startedAt` дорівнює T
- **AND** `sessions[6].sourceIds` не містить id з `at` < T
- **AND** stderr містить `persist without restore`
- **AND** exit code 0

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** інакше `null`; `role` = канонічний токен Closed role (див. «Канонічна Closed role у metrics.json»); `phase` = `phaseForRole` канонічного токена; `runtime` і `agentId` з runtime-ланцюжка; `tasks` зі знімка progress; `model` за вимогою «Модель сесії»; `platform`, токени, `costUsd`, `ampCredits` і `spendSource` з ланцюжка прапорець → transient sources → `null`; `sourceIds` / `sourceTotals` / `byModel` з collect клієнта, зафіксованого на restore (або всі адаптери при `--collect`; порожні коли клієнт невідомий і немає `--collect`). Перед collect поточної сесії persist SHALL виконати leftover-backfill останньої вже закритої сесії (див. «Вікно collect»). Після запису `pending` MUST стати `null`. Агрегати (`phases`, `totals`, `spend`, `spendByPlatform`, `spendByModel`) SHALL перераховуватись на кожному записі.
- **AND** Порядок persist MUST бути: leftover попередньої сесії → collect і записати сесію в `metrics.json` → надрукувати попередження в stderr → надрукувати next-thread prompt у stdout. Prompt MUST лишатись єдиним вмістом stdout. Два послідовні persist MUST лишатись двома записами сесій і MUST NOT зливатись в один.
- **AND** Persist без `pending` і без `--started-at` SHALL надрукувати в stderr попередження `metrics: persist without restore — window starts at <last.endedAt>` і MUST NOT відкривати нижню межу collect.
### Requirement: Restore фіксує клієнта сесії, persist йде його флоу

`handoff --restore` SHALL визначити клієнта сесії і записати його в `pending`: `platform` (`cursor` | `claude` | `amp` | `codex` | `null`), `threadId` (Amp thread id, або Cursor `conversationId`, або `null`), `clientSource` (непорожній рядок джерела). Резолв клієнта: `--platform` / `AOK_PLATFORM` → `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` → `CURSOR_AGENT` / `CURSOR_CONVERSATION_ID` → Claude Code env → батьківський процес `codex` (`clientSource: codex-parent`;

#### Scenario: Amp restore + persist без Amp env збирає thread

- **GIVEN** `handoff --restore` з `AMP_CURRENT_THREAD=T-lock` записав `pending.platform: amp` і `pending.threadId: T-lock`
- **AND** після restore з’явився matching Amp usage у вікні
- **WHEN** виконується persist без `AMP_*` і без `--collect`
- **THEN** `sessions[0].platform` дорівнює `amp`
- **AND** `sessions[0].sourceIds` містить id usage цього thread, а `byModel` містить його модель і токени

#### Scenario: Amp parent без tty бере id з threads list

- **GIVEN** батьківський процес є `amp`
- **AND** stdin є `/dev/null`
- **AND** `session.json` `lastThreadId` є іншим тредом
- **AND** `amp threads list` першим рядком дає поточний thread id
- **WHEN** виконується `handoff --restore`
- **THEN** `pending.platform` дорівнює `amp`
- **AND** `pending.threadId` дорівнює id з `amp threads list`
- **AND** `pending.threadId` не дорівнює `session.json` `lastThreadId`

#### Scenario: Restore без env бере свіжий lastThreadId

- **GIVEN** немає `AMP_*`, `CURSOR_*`, Claude env і батько не є `amp`
- **AND** немає usable tty
- **AND** `session.json` має `lastThreadId: T-lock` і свіжий `updatedAt` або mtime (≤ 2h)
- **WHEN** виконується `handoff --restore`
- **THEN** `pending.platform` дорівнює `amp`
- **AND** `pending.threadId` дорівнює `T-lock`
- **AND** `pending.clientSource` містить `amp-session-last`

#### Scenario: Persist після amp-session-last збирає цей thread без --collect

- **GIVEN** restore записав `pending.platform: amp`, `pending.threadId: T-lock`, `clientSource` з `amp-session-last`
- **AND** Amp usage цього thread є у вікні persist
- **WHEN** виконується persist без `AMP_*` і без `--collect`
- **THEN** `sessions[0].threadId` дорівнює `T-lock`
- **AND** `sessions[0].sourceIds` містить id usage `T-lock`, а `sourceTotals` і `byModel` містять його compact data

#### Scenario: Cursor restore не підхоплює Amp disk threads

- **GIVEN** `handoff --restore` з `CURSOR_AGENT=1` записав `pending.platform: cursor`
- **AND** у `AMP_DATA_DIR/threads` є matching usage цього cwd
- **WHEN** виконується persist без `--collect`
- **THEN** `sessions[0].platform` дорівнює `cursor`
- **AND** `sessions[0].sourceIds` не містить id Amp usage і `sessions[0].byModel` не має внеску Amp

#### Scenario: Persist без restore на порожньому файлі починається з createdAt

- **GIVEN** немає `pending` і немає `--started-at`
- **AND** файл має `createdAt` C і collect не повернув transient source records
- **WHEN** виконується persist без `--no-metrics`
- **THEN** `sessions[0].startedAt` дорівнює C
- **AND** `sessions[0].durationMs` є різницею між `endedAt` і C
- **AND** команда завершується з exit 0

#### Scenario: Persist без restore не ставить startedAt з earliest source.at

- **GIVEN** немає `pending` і немає `--started-at`
- **AND** остання закрита сесія має `endedAt: 2026-08-31T16:15:00.000Z`
- **AND** collect повернув transient source records з `at: 2026-08-31T16:10:00.000Z` і `at: 2026-08-31T16:16:00.000Z`
- **WHEN** виконується persist без `--no-metrics`
- **THEN** нова сесія має `startedAt: 2026-08-31T16:15:00.000Z`
- **AND** earliest source `at` не використано як старт

#### Scenario: Сесія записана до друку промпта

- **GIVEN** persist завершився exit 0
- **WHEN** порівнюються stdout і `metrics.json`
- **THEN** `metrics.json` містить нову сесію
- **AND** stdout містить лише next-thread prompt без метрик

#### Scenario: Cursor persist без pending записує threadId з env

- **GIVEN** `pending: null` і `CURSOR_CONVERSATION_ID=c39e1057`
- **AND** hook-файл має рядки `conversationId c39e1057` і `conversationId 0d5285a1` у вікні
- **WHEN** виконується persist без `--collect`
- **THEN** `sessions[0].threadId` дорівнює `c39e1057`
- **AND** `sourceIds` містить лише рядки `c39e1057`

#### Scenario: Persist Amp без thread id не сканує локальні threads

- **GIVEN** `pending: null`, немає `AMP_*` env і `--amp-thread`, persist запускається з `--platform amp`
- **AND** `AMP_DATA_DIR/threads` має matching треди цього cwd
- **WHEN** виконується persist
- **THEN** `sessions[n].sourceIds` порожній
- **AND** `listRecentAmpThreadIds` не викликається
- **AND** stderr містить note про пропущений Amp collect без thread id
#### Scenario: Resolved codex collects only the Codex adapter

- **GIVEN** `pending.platform` is `codex` and a matching rollout's last `token_count` `timestamp` is inside the persist window
- **AND** a Claude JSONL fixture for the same cwd is also in range
- **WHEN** persist runs without `--collect`
- **THEN** `spendByPlatform.codex.source` is `codex-rollout`
- **AND** the Claude message id is not in `sessions[0].sourceIds`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `threadId` = `session_id` свіжого rollout цього cwd, інакше `null`) → батьківський процес `amp` і/або свіжий `~/.local/share/amp/session.json` `lastThreadByTerminal[tty]` (вікно свіжості ≤ 2h; `/dev/null` і pipe MUST NOT рахуватись як tty) → якщо env і Amp parent не перемогли, свіжий `session.json` `lastThreadId` (те саме вікно ≤ 2h; свіжість з кореневого `updatedAt`, інакше mtime файла) з `clientSource: amp-session-last` → якщо `lastThreadId` порожній, але `session.json` існує і свіжий — перший id `amp threads list` з `clientSource: amp-session-list` → якщо досі `null`, найновіший `~/.codex/sessions/**/rollout-*.jsonl` не старший за 2h із `session_meta.payload.cwd` = cwd (`clientSource: codex-rollout`, `threadId` = `payload.session_id`) → `null`. `CODEX_HOME` лише переносить каталог sessions і сам MUST NOT обирати platform `codex`. Якщо батько є `amp` і tty немає, `pending.threadId` SHALL братися з першого id `amp threads list` (`clientSource: amp-threads-list`), MUST NOT з `session.json` `lastThreadId`. Для cursor непорожній `CURSOR_CONVERSATION_ID` SHALL стати `pending.threadId`; на persist без `pending` той самий env SHALL стати `session.threadId` (id, використаний як фільтр collect, MUST бути записаний у сесію). Amp env MUST перемагати Cursor env. `agentMode` (`low`/`medium`/`high`/`ultra`) MUST NOT ставати `session.model`.
- **AND** `handoff <name>` SHALL резолвити `session.platform` так: `--platform` → `AOK_PLATFORM` → `pending.platform` → host env → transient sources. Коли резолвлений клієнт є `amp` / `cursor` / `claude` / `codex`, persist SHALL зібрати spend лише цього клієнта навіть без `--collect`. Amp-флоу: `amp threads export <pending.threadId>` (бінар `AOK_AMP_BIN` або `amp`; fail-open) плюс локальні `threads/*.json` **лише цього thread id**. Persist і archive MUST NOT викликати `listRecentAmpThreadIds`; без thread id (`pending.threadId`, `--amp-thread`, `AMP_CURRENT_THREAD` / `AMP_THREAD_ID`) Amp-флоу MUST пропустити локальні `threads/*.json` з note у stderr. Cost треда, чий id уже є `threadId` попередньої сесії, MUST NOT додаватись до нової сесії. Cursor-флоу: hook-файл з фільтром conversationId. Claude-флоу: `~/.claude/projects`. `--collect` SHALL як і раніше запускати всі чотири адаптери. Відсутній Amp CLI MUST NOT валити persist.
### Requirement: Модель сесії — LLM product id з sources, flag або env, інакше null

`session.model` і `phases.*.models` MUST зберігати ідентифікатор LLM-продукту, не Closed role, не ім'я субагента і не family-ярлик, коли адаптер уже дав product id. Sources у цій вимозі — transient chat records, не persisted session key. Резолв SHALL відбуватись до compaction: primary модель з transient зібраних chat-подій (модель з найбільшим `totalTokens` серед подій з непорожнім `model`; при рівності — стабільний порядок platform, потім id; для Amp — лише `usage.model` export-повідомлень,

#### Scenario: Product id з transient sources перемагає --model family

- **GIVEN** `--model cursor-grok-4.6`
- **AND** transient sources містять `model: cursor-grok-4.6-low` з `totalTokens: 1000`
- **WHEN** виконується persist
- **THEN** `session.model` дорівнює `cursor-grok-4.6-low`
- **AND** `phases` цієї сесії містить `cursor-grok-4.6-low`
- **AND** `spendByModel` не містить окремого рядка `cursor-grok-4.6`

#### Scenario: Flag --model beats AOK_MODEL when transient sources have no model

- **GIVEN** `AOK_MODEL=gpt-5.6-sol`
- **AND** transient sources are empty or have no `model` field
- **WHEN** persist runs with `--model cursor-grok-4.6`
- **THEN** `session.model` equals `cursor-grok-4.6`

#### Scenario: Legacy ## Metrics model is ignored

- **GIVEN** `AOK_MODEL=gpt-5.6-sol` and a legacy `## Metrics` section with `model: claude-opus-5` in `handoff.md`
- **AND** transient sources have no model
- **WHEN** persist runs without `--model`
- **THEN** `session.model` equals `gpt-5.6-sol`

#### Scenario: Env AOK_MODEL без прапорця коли transient sources без model

- **GIVEN** `AOK_MODEL=gpt-5.6-sol` і немає `--model`
- **AND** transient sources без model
- **WHEN** виконується persist без `--no-metrics`
- **THEN** `session.model` дорівнює `gpt-5.6-sol`

#### Scenario: Відсутня модель — null, warning, exit 0

- **GIVEN** немає `--model`, немає `AOK_MODEL` і немає transient sources з model
- **WHEN** виконується persist без `--no-metrics`
- **THEN** `session.model` є `null`
- **AND** stderr містить попередження про відсутню модель
- **AND** exit code 0

#### Scenario: Primary model з transient sources за totalTokens

- **GIVEN** collect повернув два transient sources: `claude-opus-4-7` з `totalTokens: 9000` і `gpt-5.6-sol` з `totalTokens: 1000`
- **AND** `--model cursor-grok-4.6`
- **WHEN** виконується persist
- **THEN** `session.model` дорівнює `claude-opus-4-7`
- **AND** `session.models` містить обидва id

#### Scenario: Amp модель чату перемагає helper-модель з usage

- **GIVEN** export має 26 повідомлень `usage.model: gpt-6-astra`
- **AND** usage-таблиця Models має `GPT-5.6 Sol` з більшою сумою токенів, ніж `GPT-6 Astra`
- **WHEN** виконується persist
- **THEN** `session.model` дорівнює `gpt-6-astra`
- **AND** `session.byModel` містить рядок `GPT-5.6 Sol`
- **AND** `session.models` містить обидва

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** не display-імена helper-моделей з usage-таблиці) → якщо жоден transient source не має `model`: непорожній `--model` → непорожній env `AOK_MODEL` → `null`. `--model` / `AOK_MODEL` MUST NOT перемагати непорожній transient `source.model`. Family на кшталт `cursor-grok-4.6` MUST NOT з’являтись у `session.model`, `phases.*.models` чи `spendByModel`, коли transient sources мають product id (`cursor-grok-4.6-xhigh-fast`, `cursor-grok-4.6-low`). Amp Models rows у persisted `byModel` MAY містити display/helper models, але MUST NOT override chat product id, уже визначений з export. `session.models` SHALL містити унікальні `model` з `session.byModel`, коли рядків більше одного. Рядок зберігається як у usage-записі (без вигаданої таксономії). Порожнє значення і `unknown` трактуються як відсутнє. Відсутня модель MUST NOT робити persist або archive non-zero. Якщо сесія записується з `model: null`, CLI SHALL попередити в stderr. CLI MUST NOT викликати Cursor SDK, Claude `/cost` чи Amp billing API, щоб дізнатись модель.
### Requirement: Три read-only адаптери без мережі і без нових npm-залежностей

Collect усіх чотирьох адаптерів (claude, amp, cursor і codex) в одному проході запускається за явним `--collect` (на `handoff <name>`, `archive`) або командою `metrics --collect`. Persist і archive без `--collect` SHALL збирати лише locked/resolved клієнта (див. «Restore фіксує клієнта сесії» та «Archive завжди фіналізує metrics.json»). Модуль SHALL жити в `bin/spend-collect.js` і бути імпортованим з `bin/agent-orchestrator.js`. Адаптери MUST бути read-only і offline: без API-ключів, без HTTP,

#### Scenario: Claude jsonl фікстура заповнює platform claude

- **GIVEN** tmp `HOME` з `~/.claude/projects/<cwd-encoded>/session.jsonl`, де cwd-encoded замінює `/` і `.` у переданому `cwd` на `-`, а assistant-рядок має `message.id`, `message.model: "claude-opus-4-7"`, `message.usage.input_tokens`, `output_tokens`, поле `cwd` рівне цьому `cwd` і поле `timestamp` у вікні
- **WHEN** виконується persist з `--collect`
- **THEN** `spendByPlatform.claude.source` дорівнює `claude-jsonl`
- **AND** `sessions[0].sourceIds` містить цей `message.id`, а `sessions[0].byModel` має рядок з `platform: "claude"` і його токенами
- **AND** `costUsd` є числом лише якщо запис мав `total_cost_usd`, інакше `null`

#### Scenario: Amp thread фікстура зберігає credits окремо від USD

- **GIVEN** tmp `AMP_DATA_DIR` з thread JSON, де assistant usage має `model`, `inputTokens`, `outputTokens`, `timestamp` у вікні, і `env.initial.trees` містить `uri` з `file://` + cwd collect
- **AND** `ledger.jsonl` відсутній
- **WHEN** виконується persist з `--collect`
- **THEN** `spendByPlatform.amp.source` дорівнює `amp-thread`
- **AND** `spendByPlatform.amp.ampCredits` є `null` і не записується як `costUsd`
- **AND** `spend.costUsd` не включає Amp credits

#### Scenario: Amp thread без trees і без cwd-сигналу пропускається

- **GIVEN** tmp `AMP_DATA_DIR` з thread JSON без `env.initial.trees` і без cwd / `AMP_CURRENT_THREAD` / згадки шляху репо
- **WHEN** виконується persist з `--collect`
- **THEN** `sessions[0].sourceIds` не містить id usage цього thread і `sessions[0].byModel` не має його внеску

#### Scenario: Amp thread без trees входить за cwd або поточним thread

- **GIVEN** tmp `AMP_DATA_DIR` з thread JSON без `trees`, але з `env.initial.cwd` рівним collect cwd, або `AMP_CURRENT_THREAD` рівним `thread.id`
- **WHEN** виконується collect
- **THEN** transient collect result містить usage цього thread у `sources` з `platform: "amp"`

#### Scenario: Cursor без hook-файла повертає порожньо

- **GIVEN** у `<cwd>/.agents/spend/` немає `cursor-usage.jsonl`
- **WHEN** виконується persist з `--collect`
- **THEN** `spendByPlatform.cursor` не отримує внеску від адаптера
- **AND** persist exit 0
- **AND** токени не оцінені з довжини тексту

#### Scenario: Cursor hook-файл заповнює platform cursor

- **GIVEN** `<cwd>/.agents/spend/cursor-usage.jsonl` з записом `{ id: "g-1", model, inputTokens, outputTokens, at }` у вікні
- **WHEN** виконується persist з `--collect`
- **THEN** `spendByPlatform.cursor.source` дорівнює `cursor-hook`
- **AND** `sessions[0].sourceIds` містить `g-1`, `sourceTotals["g-1"]` містить його total, а `byModel` має рядок `platform: "cursor"`
- **AND** повторні записи того самого `id` злиті в один з найбільшим `totalTokens`

#### Scenario: Claude streamed-рядки одного message.id рахуються один раз

- **GIVEN** jsonl з 15 assistant-рядками на 6 унікальних `message.id` з однаковим usage у вікні
- **WHEN** виконується collect claude
- **THEN** `sourceIds.length` дорівнює `6`
- **AND** `inputTokens` дорівнює сумі 6 унікальних (359148), не 906419

#### Scenario: Claude subagent-транскрипт входить у сесію

- **GIVEN** `<projectDir>/<sid>.jsonl` з 10 msg і `<projectDir>/<sid>/subagents/agent-a.jsonl` з 15 msg, усі `cwd` = cwd і у вікні
- **WHEN** виконується collect claude
- **THEN** `sourceIds.length` дорівнює `25`

#### Scenario: Claude cwd у підпапці проєкту входить, чужий проєкт — ні

- **GIVEN** рядок з `cwd = <cwd>/openspec/changes/x` і рядок з `cwd = /other/project`, обидва у вікні
- **WHEN** виконується collect claude
- **THEN** перший входить у `sourceIds`
- **AND** другий відсутній

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** без Cursor SDK, без Amp billing API, без парсера Claude `/cost` як залежності. Нових npm-залежностей (`better-sqlite3`, `sql.js`, `ccusage`) MUST NOT з'являтись. Тести MUST підміняти `HOME` / `AMP_DATA_DIR` / `XDG_CONFIG_HOME` на tmp і MUST NOT читати реальний `~/.claude` розробника в CI.
- **AND** Адаптер **claude** SHALL читати `~/.claude/projects/<cwd-encoded>/*.jsonl`, де cwd-encoded будується з аргумента `collectSpend({ cwd })` (якщо `cwd` опущено — `process.cwd()`) заміною кожного `/` і кожного `.` на `-`. Парсити assistant-рядки з `message.usage` і `message.model`, рахувати `cache_*` у `inputTokens`, якщо поля є, брати billed `costUsd` лише з `total_cost_usd` (або аналога) на записі, інакше `null`, фільтрувати вікно за полем рядка `timestamp`, і ставити `source: "claude-jsonl"`. Project matching SHALL accept `row.cwd === cwd` or `row.cwd` starting with `cwd + sep` and reject missing `row.cwd`. Static versioned Anthropic prices SHALL be used only for `costUsdEstimated`; live price lookup MUST NOT be used.
- **AND** Адаптер **amp** SHALL читати `~/.local/share/amp/threads/*.json` з override `AMP_DATA_DIR` або `$XDG_DATA_HOME/amp`. Проєктний match порівнює `collectSpend` `cwd` (або `process.cwd()`, якщо аргумент опущено) після strip `file://` і нормалізації trailing slash. Якщо `env.initial.trees` непорожній — thread входить лише коли хоча б один `trees[].uri` дорівнює cwd; чужий trees MUST відкидатись навіть якщо JSON згадує cwd. Якщо `trees` відсутній або порожній, thread SHALL все одно входити, коли є інший консервативний сигнал того самого репо: `env.initial.cwd` / `env.cwd` / `thread.cwd` / `meta.cwd` (лише якщо поле реально є), `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` дорівнює `thread.id` або basename файла, або точний cwd / `file://`+cwd є в JSON thread. Thread без trees і без цих сигналів MUST пропускатись. MUST NOT вигадувати `cwd` / `meta.cwd`. `inputTokens` SHALL бути `usage.totalInputTokens`, якщо поле є, інакше `usage.inputTokens` плюс `cacheCreationInputTokens` і `cacheReadInputTokens`, якщо вони є. Також брати `usage.model` / `usage.outputTokens` / `usage.timestamp`. Оскільки `messageId` є thread-локальним лічильником, `source.id` MUST бути `<thread.id || basename файла>:<messageId|toMessageId>` — голий `messageId` колізує між threads. `ledger.jsonl` MAY бути відсутнім; без іменованої форми запису адаптер MUST NOT вимагати реальних `ampCredits` (відсутній ledger → `ampCredits: null`). Зберігати токени і `ampCredits` окремо, ставити `source: "amp-thread"` і MUST NOT конвертувати credits у USD.
- **AND** Адаптер **cursor** SHALL НЕ брати usage з `agent-transcripts/*.jsonl` і MUST NOT читати `state.vscdb`, cookies чи server CSV (локальні бази Cursor не містять token usage). Він SHALL читати `<cwd>/.agents/spend/cursor-usage.jsonl` — файл, який пише опційний hook `scripts/cursor-spend-hook.cjs` з payload подій `stop` / `subagentStop` / `afterAgentResponse`. Кожен рядок: `{ id, event, conversationId, model, modelId, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, at }`, де `inputTokens` уже включає cache-токени за семантикою Cursor. Фільтр вікна — за полем `at`; dedup — за `id` (`generation_id`); якщо той самий `id` зустрічається кілька разів, адаптер SHALL взяти запис з найбільшим `totalTokens`. Рядки без жодного token-поля MUST пропускатись. Якщо файла немає — порожньо + note. `source: "cursor-hook"`. MUST NOT оцінювати з `text.length`. Адаптер **codex** входить у той самий прохід; формат rollout задають вимоги «Codex rollout spend is one cumulative record», «Codex token fields map into the spend record» і «Codex rollout window and cumulative upgrade».
- **AND** Claude-адаптер SHALL читати `<projectDir>/*.jsonl`, `<projectDir>/*/subagents/*.jsonl` і `<projectDir>/agent-*.jsonl` (транскрипти субагентів Claude Code). Рядки з однаковим `message.id` в одному проході MUST зливатись в одну подію (лишити запис із найбільшим `totalTokens`; `at` — найраніший). Cwd-match SHALL бути префіксним: `row.cwd === cwd` або `row.cwd` починається з `cwd + sep`; рядок без `cwd` MUST NOT включатись.
### Requirement: Вікно collect, cwd-match і dedup

For Claude project matching, a transient collector row SHALL match only when `row.cwd === cwd` or `row.cwd` starts with `cwd + sep`; a missing `row.cwd` MUST be excluded. When both `--started-at` and `pending.startedAt` exist, `--started-at` SHALL win and the 120-second grace SHALL be anchored to that selected start.

Є рівно два вікна. Третього вікна MUST NOT бути.

**Persist цієї сесії.** CLI SHALL select start as `--started-at` → `pending.startedAt` → `last.endedAt` → `metrics.createdAt`.

#### Scenario: Подія до last session.endedAt не потрапляє в нову сесію

- **GIVEN** уже є сесія з `endedAt` пізнішим за timestamp usage-події в фікстурі
- **WHEN** виконується наступний persist з `--collect`
- **THEN** id цієї події відсутній у `sourceIds` нової сесії

#### Scenario: Пізня подія після попереднього persist не потрапляє в наступну сесію

- **GIVEN** попередня сесія A уже закрита
- **AND** usage-подія має `id: late-a`, timestamp = `endedAt_A + 20s` і раніше за `pending.startedAt` сесії B
- **WHEN** виконується persist B з `--collect`
- **THEN** `late-a` відсутній у `sessions[B].sourceIds`
- **AND** leftover (той самий persist або `sessionEnd`) додає `late-a` до `sessions[A].sourceIds` і його total до `sourceTotals`
- **AND** `sessions[A].inputTokens` дорівнює сумі compact `byModel` / `sourceTotals` усіх її contributions, не лише першої

#### Scenario: Leftover resync після двох sources

- **GIVEN** сесія A має `spendSource: self-report`, null-числа і compact поля для однієї transient source-події на 954984 токенів
- **AND** leftover transient collect додає другу source-подію на 508064 токени та мержить її id/total/model у compact поля
- **WHEN** leftover завершується
- **THEN** `sessions[A].inputTokens` дорівнює `1463048`
- **AND** `sessions[A].spendSource` дорівнює `adapter`

#### Scenario: Повторний collect не дублює source.id

- **GIVEN** `metrics.json` уже містить `sessions[0].sourceIds` з id `msg-1`
- **WHEN** наступний persist з `--collect` знову бачить ту саму подію
- **THEN** новий запис сесії не містить повторного `msg-1`

#### Scenario: Чужа cwd відкидається

- **GIVEN** claude jsonl рядок з `cwd`, що не дорівнює аргументу `collectSpend({ cwd })`
- **WHEN** виконується persist з `--collect`
- **THEN** id цієї події відсутній у persisted `sourceIds`

#### Scenario: Пізній hook після порожнього archive collect причіплюється leftover

- **GIVEN** archive finalize записав Archiver з `sourceIds: []`, `sourceTotals: {}` і `byModel: []`
- **AND** hook-рядок з’явився +35s після `Archiver.endedAt` і `at <= endedAt + 120s`
- **WHEN** виконується leftover (`sessionEnd` або hook post-append)
- **THEN** id цього рядка є в `Archiver.sourceIds`, а його total/model — у `sourceTotals` / `byModel`

#### Scenario: Leftover сесії без threadId обмежений 120s

- **GIVEN** закрита Claude-сесія `endedAt` E з `threadId: null`
- **AND** наступний `pending.startedAt` = E + 17m
- **AND** jsonl має рядки на E + 30s і E + 6m у cwd
- **WHEN** виконується leftover наступного persist
- **THEN** рядок E + 30s причеплено
- **AND** рядок E + 6m відсутній у сесії

#### Scenario: Pre-restore grace бере status/restore-ходи без дубля

- **GIVEN** `pending.startedAt` P з `platform: cursor`, `threadId: conv-new`, і закрита сесія з `endedAt` P − 3m, `platform: cursor`, `threadId: conv-old`
- **AND** Cursor-подія id `a`, `conversationId: conv-new`, на P − 40s ще не причеплена, а подія id `b`, `conversationId: conv-old`, на P − 100s уже є в `sourceIds` попередньої сесії
- **WHEN** виконується persist
- **THEN** `a` є в `sourceIds` нової сесії
- **AND** `b` є лише в попередній сесії

#### Scenario: Cursor upgrade того самого id через sourceTotals

- **GIVEN** сесія має `sourceIds: ["g-1"]`, `sourceTotals: { "g-1": 1000 }`
- **AND** hook-файл має рядок `g-1` з `totalTokens: 1500` у leftover-вікні
- **WHEN** виконується leftover
- **THEN** `sourceTotals["g-1"]` дорівнює `1500`
- **AND** `sourceIds` містить `g-1` рівно один раз
- **AND** session totals перераховані

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** The collect lower bound SHALL be selected start minus 120 seconds when it came from `--started-at` or `pending.startedAt`, otherwise selected start itself. Нижня межа MUST завжди існувати. Подія, вже причеплена leftover-ом попередньої сесії, MUST NOT дублюватись. `startedAt` сесії MUST NOT братись з earliest події.
- **AND** **Leftover останньої закритої сесії.** Persist (перед collect поточної), archive (перед collect Archiver), Cursor `sessionEnd` і Cursor hook після успішного append `stop` / `afterAgentResponse` SHALL причіплювати до **останньої вже закритої** сесії події, яких ще немає за `source.id`, з `at >= last.endedAt`. `leftoverEnd` SHALL бути `pending.startedAt`, коли наступний `pending` існує і `last.threadId` непорожній (навіть якщо це пізніше за 120s), і ця pending-межа є виключною (`at < leftoverEnd`). Для сесії з `threadId: null` leftoverEnd SHALL бути `min(pending.startedAt, last.endedAt + 120s)`; pending-межа лишається виключною, а grace-cap `last.endedAt + 120s` — інклюзивним. Без наступного pending leftoverEnd SHALL бути `last.endedAt + 120s` інклюзивно. Подія після `last.endedAt`, яка лежить у цьому leftover-вікні до наступного pending/cap, MUST належати останній закритій сесії і MUST NOT входити в persist нової сесії.
- **AND** Leftover без `--collect` MUST бути scoped до `last.platform` і Amp leftover MUST різатись за thread id. If fresh Amp usage supplies Input/Output totals, session totals SHALL equal those totals and `byModel` SHALL be replaced by the fresh Models table. Otherwise, absent an explicit numeric flag override, totals and `byModel` SHALL be rebuilt from all transient collected events when available, or from compact stored `sourceTotals` / `byModel`; persisted per-event `sources` MUST NOT be required or restored. Explicit numeric overrides MUST remain honored; the Cursor hook script `scripts/cursor-spend-collect.cjs` (`sessionEnd` and post-append leftover) additionally keeps the session totals when `spendSource` is `flag`, or when spend numbers exist and `spendSource` is nonempty and neither `adapter` nor `unreported`; its compact `sourceIds`, `sourceTotals` and `byModel` still grow. Existing billed `session.costUsd` MUST be preserved unless fresh Cost is supplied. A matching late row MUST attach even when initial collect persisted `sourceIds: []`.
- **AND** Подія MUST входити лише якщо її timestamp у відповідному вікні: Claude — поле рядка `timestamp`; Amp — `usage.timestamp`; Cursor — поле `at` hook-запису. Проєктний match порівнює з аргументом `collectSpend({ cwd })` (якщо опущено — `process.cwd()`). Claude transient row входить лише коли `row.cwd === cwd` або `row.cwd` починається з `cwd + sep`; рядок без `cwd` MUST бути виключений. Amp: thread з непорожнім `trees` входить лише за збігом `trees[].uri`; без `trees` — за cwd-полями, `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` або точною згадкою cwd у JSON; MUST NOT вигадувати `meta.cwd`. Cursor: файл `<root>/.agents/spend/cursor-usage.jsonl` читається для **кожного** резолвленого кореня leftover (див. «Спільний multi-root resolveBaseDir»); додатково діє фільтр conversationId на persist **і** на sessionEnd/hook leftover. Dedup: пропустити id, яке вже є в будь-якому `session.sourceIds` поточного `metrics.json`; виняток — Cursor-рядок того самого id з більшим `totalTokens` за `sourceTotals[id]`, який SHALL оновити `sourceTotals`, session totals і `byModel` без додавання id.
### Requirement: Опційна платформа сесії — flag/env/host/sources/null

`session.platform` SHALL бути `cursor`, `claude`, `amp`, `codex` або `null`. Резолв: `--platform` → env `AOK_PLATFORM` → host env (Amp: `AMP_CURRENT_THREAD` / `AMP_THREAD_ID`; Cursor: `CURSOR_AGENT` / `CURSOR_CONVERSATION_ID`; Claude Code: `CLAUDECODE` / `CLAUDE_CODE` / `CLAUDE_CODE_ENTRYPOINT`) → Codex: батьківський процес `codex`, або якщо жоден клієнт не визначено — найновіший `~/.codex/sessions/**/rollout-*.jsonl` (≤ 2h) з `session_meta.payload.cwd` = cwd проєкту;

#### Scenario: --platform записує cursor

- **WHEN** виконується persist з `--platform cursor`
- **THEN** `sessions[0].platform` дорівнює `cursor`
- **AND** exit code 0

#### Scenario: Невалідний --platform падає

- **WHEN** виконується persist з `--platform foo`
- **THEN** exit code ≠ 0
- **AND** сесія не дописується як успішний persist-запис із `platform: foo`

#### Scenario: AOK_PLATFORM beats host env

- **GIVEN** `CURSOR_AGENT=1` and `AOK_PLATFORM=amp`
- **WHEN** persist runs without `--platform`
- **THEN** `sessions[0].platform` equals `amp`

#### Scenario: Host env виставляє платформу коли немає flag

- **GIVEN** немає `--platform` / `AOK_PLATFORM`
- **AND** `CURSOR_AGENT=1` (або `CLAUDECODE=1`, або `AMP_CURRENT_THREAD` непорожній)
- **WHEN** виконується persist без `--no-metrics`
- **THEN** `sessions[0].platform` є `cursor` (або `claude` / `amp` відповідно)
- **AND** exit code 0
#### Scenario: --platform codex records codex

- **WHEN** persist runs with `--platform codex`
- **THEN** `sessions[0].platform` is `codex`
- **AND** the exit code is 0

#### Scenario: Parent process codex wins over a fresh Amp session file

- **GIVEN** the parent comm is `codex`, Amp/Cursor/Claude env vars are unset, and a fresh Amp `session.json` has `lastThreadId`
- **WHEN** `handoff --restore` runs
- **THEN** `pending.platform` is `codex`
- **AND** `pending.clientSource` is `codex-parent`
- **AND** `pending.platform` is not `amp`

#### Scenario: Freshest matching rollout detects codex

- **GIVEN** no Amp, Cursor, or Claude signal and the parent is neither `codex` nor `amp`
- **AND** the newest `~/.codex/sessions/**/rollout-*.jsonl` is younger than 2h and `session_meta.payload.cwd` equals the project cwd
- **WHEN** `handoff --restore` runs
- **THEN** `pending.platform` is `codex` and `pending.clientSource` is `codex-rollout`
- **AND** `pending.threadId` equals `session_meta.payload.session_id`

#### Scenario: Stale or other-cwd rollout is not codex

- **GIVEN** the only rollout is older than 2h, or its `session_meta.payload.cwd` is a different directory
- **AND** no Amp, Cursor, or Claude signal is present
- **WHEN** `handoff --restore` runs
- **THEN** `pending.platform` is null

#### Scenario: AOK_PLATFORM codex beats a Cursor host env

- **GIVEN** `CURSOR_AGENT=1` and `AOK_PLATFORM=codex`
- **WHEN** persist runs without `--platform`
- **THEN** `sessions[0].platform` is `codex`

#### Scenario: CODEX_HOME alone is not a Codex session

- **GIVEN** `CODEX_HOME` is set, no parent process is `codex`, and no rollout `session_meta.payload.cwd` matches the project
- **AND** no Amp, Cursor, or Claude signal is present
- **WHEN** `handoff --restore` runs
- **THEN** `pending.platform` is null

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `CODEX_HOME` лише корінь sessions і сам не обирає platform → primary platform з transient adapter sources при `--collect` → `null`. Transient adapter sources MAY існувати в пам'яті під час collect, але MUST NOT записуватись як `session.sources`; persisted v2-сесія SHALL зберігати їхні ідентифікатори в `sourceIds`, compact totals у `sourceTotals`, а модельні суми в `byModel`. Невалідний `--platform` (не з чотирьох значень (`cursor`, `claude`, `amp`, `codex`)) MUST завершувати persist/archive з non-zero. Невалідний непорожній `AOK_PLATFORM` SHALL давати `null` і warning, не fail (без fallback на host). `--platform` MUST перемагати `AOK_PLATFORM`, а `AOK_PLATFORM` MUST перемагати host env.
### Requirement: Агрегати перераховуються на кожному записі

Кожен виклик, що реально зберігає `metrics.json` (persist, archive finalize, leftover backfill), SHALL перераховувати `phases`, `totals`, `spend`, `spendByPlatform` і `spendByModel` з authoritative session-level полів компактного масиву `sessions` та `session.byModel`; schema-only конвертація першого v1→v2 write і `metrics <name> --migrate` є винятком і MUST точно зберігати наявні числові session-level і top-level поля без recompute або numeric backfill. `totals.durationMs`

#### Scenario: Дві сесії однієї фази агрегуються

- **GIVEN** уже є сесія `phase: spec`, `model: claude-fable-5`, `role: Architect`
- **WHEN** persist додає другу сесію `phase: spec`, `model: claude-opus-5`, `role: Architect`
- **THEN** `phases.spec.sessions` дорівнює `2`
- **AND** `phases.spec.agents` дорівнює `["Architect"]`
- **AND** `phases.spec.models` містить обидва id моделей

#### Scenario: spendByPlatform з самозвіту без модельних рядків

- **GIVEN** сесія з `platform: cursor`, `totalTokens: 1200`, `costUsd: 0.30` і `byModel: []`
- **WHEN** агрегати перераховуються
- **THEN** `spendByPlatform.cursor.totalTokens` дорівнює `1200`
- **AND** `spendByPlatform.cursor.costUsd` дорівнює `0.30`
- **AND** `spendByPlatform.cursor.source` дорівнює `none`

#### Scenario: Дві платформи на одному change складаються

- **GIVEN** сесія `platform: cursor` з `totalTokens: 1000` і сесія `platform: amp` з `totalTokens: 500` і `ampCredits: 12`
- **WHEN** агрегати перераховуються
- **THEN** `spendByPlatform.cursor.totalTokens` дорівнює `1000`
- **AND** `spendByPlatform.amp.totalTokens` дорівнює `500`
- **AND** `spendByPlatform.amp.ampCredits` дорівнює `12`
- **AND** `spend.totalTokens` дорівнює `1500`

#### Scenario: byModel непорожній — модельна карта без family duplication

- **GIVEN** сесія з `--model` / `session.model: cursor-grok-4.6`, authoritative `session.totalTokens: 1102062` і `byModel` з `cursor-grok-4.6-low` на 49412 та іншою моделлю на 1052650
- **WHEN** агрегати перераховуються
- **THEN** `spendByModel` містить `cursor-grok-4.6-low` і не містить рядка `cursor-grok-4.6`
- **AND** phase spend цієї фази дорівнює authoritative session total `1102062`

#### Scenario: Session totals і byModel не подвоюються

- **GIVEN** сесія з `totalTokens: 1000`, `platform: claude` і `byModel`, сума якого теж `1000`
- **WHEN** агрегати перераховуються
- **THEN** `spendByPlatform.claude.totalTokens` дорівнює `1000`

#### Scenario: Amp Cost один раз у rollup незалежно від model rows

- **GIVEN** сесія `phase: apply`, `platform: amp`, `session.costUsd: 12.69`
- **AND** `sourceIds` має щонайменше три id, а `byModel` не містить скопійованого thread-level Cost
- **WHEN** агрегати перераховуються (persist або leftover rewrite)
- **THEN** `spend.costUsd` дорівнює `12.69`
- **AND** `spendByPlatform.amp.costUsd` дорівнює `12.69`
- **AND** `phases.apply.costUsd` дорівнює `12.69`
- **AND** жодне з цих полів не дорівнює `38.07`

#### Scenario: Три Amp-сесії з Cost складаються у rollup

- **GIVEN** три сесії `platform: amp` з `session.costUsd` `4.42`, `8.81` і `12.69`
- **AND** у кожної `sourceIds` непорожні і thread-level Cost не скопійовано в `byModel`
- **WHEN** агрегати перераховуються (persist, leftover rewrite або `recompute`)
- **THEN** `spend.costUsd` дорівнює `25.92`
- **AND** `spendByPlatform.amp.costUsd` дорівнює `25.92`
- **AND** жодне з цих полів не дорівнює лише `4.42` і не дорівнює лише `12.69`

#### Scenario: costUsdEstimated агрегується окремо від billed

- **GIVEN** сесія cursor з `costUsd: null`, `costUsdEstimated: 1.25` і сесія claude з `costUsd: 0.42`, `costUsdEstimated: null`
- **WHEN** агрегати перераховуються
- **THEN** `spend.costUsd` дорівнює `0.42`
- **AND** `spend.costUsdEstimated` дорівнює `1.25`
- **AND** `spendByPlatform.cursor.costUsdEstimated` дорівнює `1.25`
- **AND** `spendByPlatform.claude.costUsd` дорівнює `0.42`

#### Scenario: Сума estimate округлюється до 4 знаків

- **GIVEN** три session/byModel внески `costUsdEstimated` `2.3911`, `2.8153` і `1.355`
- **WHEN** агрегати перераховуються
- **THEN** `spend.costUsdEstimated` дорівнює `6.5614`
- **AND** значення не містить хвоста `00000001`

#### Scenario: Фази не клонують totals.leadTimeMs

- **GIVEN** сесії `phase: spec` і `phase: review` з різними `startedAt` / `endedAt` / `durationMs` і розривом між ними
- **WHEN** агрегати перераховуються
- **THEN** `phases.spec.startedAt` і `phases.review.startedAt` різні
- **AND** `phases.spec.durationMs` не дорівнює `totals.leadTimeMs`
- **AND** `totals.leadTimeMs` є earliest→latest по всіх сесіях

#### Scenario: Карти з byModel, Cost один раз

- **GIVEN** сесія amp з `byModel` `[gpt-6-astra 866k / 3.10, GPT-5.6 Sol 466k / 0.87]`, `session.costUsd 3.96`, `inputTokens 1320187`
- **WHEN** агрегати перераховуються
- **THEN** `spendByModel` має два рядки з цими токенами і `costUsd` 3.10 / 0.87
- **AND** `spend.costUsd` і `spendByPlatform.amp.costUsd` дорівнюють `3.96`
- **AND** `spendByPlatform.amp.inputTokens` дорівнює `1320187`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** — сума `session.durationMs` (null-honest). `totals.leadTimeMs` — різниця між найранішим `startedAt` і найпізнішим `endedAt` **по всіх сесіях**, або `null`. `totals.cloudSessions` — кількість сесій з `runtime: cloud`. `phases.<phase>.startedAt` / `endedAt` / `leadTimeMs` — лише сесії цієї фази (див. «Межі фази — з сесій цієї фази, не клон totals»). `phases.<phase>.durationMs` — сума `session.durationMs` фази, не `totals.leadTimeMs` і не phase lead. `phases.<phase>.agents` — унікальні канонічні ролі; `phases.<phase>.models` — унікальні непорожні product id з `session.model` і `session.models` після резолву «Модель сесії». `spend`, `spendByPlatform` і `phases` SHALL брати session-level токени, billed spend, estimate, platform і phase; ці session-level spend-поля є authoritative після flag/self-report або fresh usage resync. `spend.costUsd` SHALL підсумовувати лише billed / self-report / Amp usage USD (не Amp credits і не оцінки). `spend.costUsdEstimated` SHALL підсумовувати оцінки без подвійного рахунку. Обидва поля MUST лишатись окремими, округленими r4 сумами; Amp credits MUST NOT входити в жодне USD-поле.
- **AND** Коли `session.byModel.length > 0`, token-поля, `costUsd`, `costUsdEstimated` і provenance `spendByModel` SHALL наповнюватись **лише з `byModel`**; `session.model` MUST NOT додаватись другим внеском. `spend`, `spendByPlatform` і `phases` SHALL додавати відповідні session-level поля один раз на сесію через null-honest накопичення, навіть якщо агрегат уже містить попередню сесію. Thread-level Amp `Cost` MUST лишатись тільки в `session.costUsd`: його MUST NOT копіювати в модельні рядки або множити на кількість моделей / source ids. `byModel[].costUsd` MAY містити лише billed model cost, який сама fresh usage Models table віддала для цієї моделі, з optional `costSource: "amp-usage"`. Коли `byModel` порожній, `spendByModel` SHALL використати session-level поля один раз під `session.model`; це єдиний session fallback. Бакет без внеску MUST лишатись null-honest із `source: "none"`. `spendByPlatform.*.ampCredits` SHALL лишатись окремим полем і MUST NOT входити в жодну суму USD.
- **AND** Кожне записане поле `costUsdEstimated`, яке є сумою (`spend`, `spendByPlatform.*`, `spendByModel[]`, `phases.*`, session-level після суми `byModel`), SHALL зберігатись як `Math.round(x * 10000) / 10000`. `null` лишається `null`.
### Requirement: Команда metrics показує ролі, моделі, платформи окремо

CLI SHALL надавати `npx agent-orchestrator-kit metrics [name] [--json]`. Без `--json` людський вивід MUST містити підсумок (`sessions`, work time, lead time, tokens, cost) і таблицю фаз з колонками `roles` (Closed role з `phases.*.agents`) і `models` (LLM id з `phases.*.models`). Колонка `models` MUST NOT друкувати Closed role замість моделей. Вивід MUST містити таблицю **by platform** (cursor / claude / amp / codex з токенами, `costUsd`, `costUsdEstimated`, `ampCredits`,

#### Scenario: Людська таблиця розрізняє roles і models

- **GIVEN** `metrics.json` із сесією `role: Architect`, `model: claude-opus-5`, `phase: spec`
- **WHEN** виконується `npx agent-orchestrator-kit metrics <name>` без `--json`
- **THEN** stdout містить заголовок колонки `models`
- **AND** рядок фази `spec` містить `claude-opus-5` у колонці моделей
- **AND** `Architect` не надрукований як значення колонки `models`

#### Scenario: Таблиці by platform і by model без unified bill

- **GIVEN** `spendByPlatform.claude.costUsd` є `1.5`, `spendByPlatform.amp.ampCredits` є `20`, `spendByPlatform.cursor.costUsd` є `null`
- **WHEN** виконується `metrics <name>` без `--json`
- **THEN** stdout містить окремі таблиці platform і model
- **AND** stdout не містить одного total $, що є сумою `1.5 + 20`

#### Scenario: Рядок cost показує billed і estimate без credits

- **GIVEN** `spend.costUsd` є `1.30`, `spend.costUsdEstimated` є `8.98`, `spendByPlatform.amp.ampCredits` є `20`
- **WHEN** виконується `metrics <name>` без `--json`
- **THEN** stdout містить `$1.30 billed + ~$8.98 est.`
- **AND** stdout не містить суми credits і USD як одного total

#### Scenario: Вивід показує unreported сесії

- **GIVEN** дві сесії з `spendSource: "unreported"` і одна з `self-report`
- **WHEN** виконується `metrics <name>`
- **THEN** stdout повідомляє про дві сесії без зафіксованого spend

#### Scenario: --json для активної зміни

- **WHEN** виконується `metrics <name> --json` для активної зміни з файлом
- **THEN** stdout є JSON з полем `sessions`
- **AND** exit code 0

#### Scenario: metrics знаходить заархівовану зміну

- **GIVEN** немає активної `openspec/changes/<name>/metrics.json`
- **AND** існує `openspec/changes/archive/YYYY-MM-DD-<name>/metrics.json`
- **WHEN** виконується `metrics <name>`
- **THEN** команда читає архівний файл і завершується з exit 0

#### Scenario: Немає файлу — помилка

- **WHEN** виконується `metrics missing-change`
- **THEN** exit code ≠ 0
- **AND** вивід містить `No metrics.json`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `source`) і таблицю **by model** (`model`, `platform`, токени, `costUsd`, `costUsdEstimated`, `ampCredits`). Вивід MUST показувати кількість сесій зі `spendSource: "unreported"`, а список сесій MUST показувати `spendSource` кожної сесії. MUST NOT друкувати єдиний «total $», що додає Amp credits до Claude/Cursor USD. Рядок підсумку `cost` SHALL рендеритись функцією `formatMetricsCostLine(spend)`: коли є і `costUsd`, і `costUsdEstimated` — `$X billed + ~$Y est.`; лише billed — `$X`; лише estimate — `~$Y est.`; обидва `null` — `—`. Amp `ampCredits` MUST NOT входити в цей рядок і MUST NOT друкуватись як долари. `--json` SHALL друкувати сирий об'єкт файлу в stdout. Команда SHALL знаходити файл активної зміни або найновіший `openspec/changes/archive/*-<name>/metrics.json`. Відсутній файл — non-zero з повідомленням `No metrics.json`.
- **AND** Рендеринг людського виводу SHALL бути винесений у спільну функцію, яку перевикористовує stdout-зводка `archive`.
### Requirement: --no-metrics пропускає запис сесії і collect

Прапорець `--no-metrics` на `handoff --restore` MUST NOT створювати й MUST NOT оновлювати `pending`. На `handoff <name>` MUST NOT додавати сесію, MUST NOT читати секцію `## Metrics` як джерело сесії і MUST NOT запускати collect. Команда `archive` MUST все одно фіналізувати `metrics.json` після успішного move і SHALL зібрати spend locked/resolved клієнта (або всі адаптери з `--collect`) — незалежно від `--no-metrics`. Прапорця `--no-collect` більше не існує,

#### Scenario: Persist --no-metrics не створює файл

- **GIVEN** зміна без `metrics.json`
- **WHEN** виконується `handoff <name> --no-metrics`
- **THEN** `metrics.json` не існує
- **AND** persist завершується з exit 0

#### Scenario: Restore --no-metrics не ставить pending

- **GIVEN** зміна без `metrics.json`
- **WHEN** виконується `handoff <name> --restore --no-metrics`
- **THEN** `metrics.json` не створюється

#### Scenario: Persist --no-metrics не читає заповнену секцію

- **GIVEN** `handoff.md` містить `## Metrics` з `input_tokens: 128000` і `model: claude-opus-5`
- **WHEN** виконується `handoff <name> --no-metrics`
- **THEN** `metrics.json` не створюється і сесія не дописується
- **AND** exit code 0

#### Scenario: Archive фіналізує без чужих адаптерів, якщо клієнт невідомий

- **GIVEN** change з валідним sync-рішенням і tmp-фікстурою Claude JSONL у вікні Archiver
- **AND** немає `--platform`, `AOK_PLATFORM` і host env Cursor/Amp/Claude
- **WHEN** виконується `archive <name>` без `--collect`
- **THEN** архівний `metrics.json` існує з сесією `Archiver`
- **AND** `sourceIds` цієї сесії є `[]`
- **AND** `sourceTotals` цієї сесії є `{}`
- **AND** `byModel` цієї сесії є `[]`
- **AND** у цій сесії немає ключа `sources`
- **AND** exit code 0

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** тому `--no-metrics` MUST NOT посилатись на нього. `--no-metrics` MUST NOT змінювати exit code persist і MUST NOT перетворювати відсутній самозвіт на помилку.
### Requirement: Archive завжди фіналізує metrics.json після успішного move

На **старті** `archive <name>`, якщо `pending` є `null`, команда SHALL записати `pending.startedAt = now` (старт сесії Archiver) у ще активний `metrics.json` і SHALL виконати leftover-backfill останньої не-Archiver сесії з `leftoverEnd = pending.startedAt`. Після успішного переміщення change команда MUST створити `metrics.json` у архівній папці, якщо файлу не було, виставити `archivedAt`, очистити `pending`, перерахувати агрегати і додати сесію `role: Archiver`, `phase: archive`,

#### Scenario: Archive без файлу створює metrics.json з Archiver

- **GIVEN** change без `metrics.json` проходить гейті archive
- **WHEN** виконується `archive <name>` з валідним sync-рішенням
- **THEN** архівний `metrics.json` існує з непорожнім `archivedAt` і `pending: null`
- **AND** `sessions` містить запис `Archiver` / `archive`

#### Scenario: Archiver має durationMs коли був pending start

- **GIVEN** на старті archive `pending` був `null` і CLI записав `pending.startedAt`
- **WHEN** finalize додає сесію Archiver
- **THEN** `Archiver.startedAt` дорівнює цьому pending start
- **AND** `Archiver.endedAt` є пізнішим або рівним
- **AND** `Archiver.durationMs` є числом `>= 0` і не є `null`

#### Scenario: Archiver takes platform, model and spend from flags

- **GIVEN** collect for the Archiver returned no transient records with a model
- **WHEN** `archive <name> --platform amp --model claude-fable-5 --input-tokens 4000` runs
- **THEN** the `Archiver` session has `platform: amp`, `model: claude-fable-5` and `inputTokens: 4000`
- **AND** its `spendSource` is `flag`

#### Scenario: Hook між last.endedAt і archive pending йде в leftover попередньої сесії

- **GIVEN** остання не-Archiver сесія має `endedAt` раніше за рядок у `.agents/spend/cursor-usage.jsonl`
- **AND** `at` цього рядка раніше за `pending.startedAt` archive
- **AND** host env має `CURSOR_AGENT=1`
- **WHEN** виконується `archive <name>` без `--collect`
- **THEN** id цього hook-рядка є в `sourceIds` останньої не-Archiver сесії, а його числа враховані в session fields / `byModel`
- **AND** `sourceIds` Archiver цей id не містить

#### Scenario: Hook після archive pending потрапляє в Archiver

- **GIVEN** host env має `CURSOR_AGENT=1`
- **AND** hook-рядок має той самий `conversationId`, що й `pending.threadId`, та `at` у `[archive pending.startedAt − 120s, finalize now]`
- **WHEN** виконується `archive <name>` без `--collect`
- **THEN** сесія `Archiver` має `platform: cursor`
- **AND** `sourceIds` містить id цього hook-рядка, а `session.totalTokens` / `byModel` містять його числовий внесок
- **AND** `phases.archive.totalTokens` не є `null`

#### Scenario: Leftover sessionEnd після move пише в архівний metrics.json

- **GIVEN** `archive <name>` уже перемістив change і записав Archiver
- **AND** hook-рядок з тим самим `conversationId`, що й `Archiver.threadId`, з’явився +5s після `Archiver.endedAt` і входить у 120s leftover-вікно останньої сесії архівного файла
- **WHEN** виконується `scripts/cursor-spend-collect.cjs` (`sessionEnd`)
- **THEN** id цього рядка є в `sourceIds` останньої сесії `openspec/changes/archive/*-<name>/metrics.json`, а його числа враховані в session fields / `byModel`
- **AND** активної `openspec/changes/<name>/` уже немає

#### Scenario: Порожній spend на archive — warning і exit 0

- **GIVEN** фіналізований `spend.costUsd` є `null`
- **WHEN** archive успішно фіналізує metrics
- **THEN** stderr містить попередження
- **AND** exit code 0

#### Scenario: Хід Archiver перед командою входить у сесію Archiver

- **GIVEN** `CLAUDECODE=1`, jsonl має assistant-рядок на `pending.startedAt − 50s` з id, якого немає в попередніх сесіях
- **WHEN** виконується `archive <name>` без `--collect`
- **THEN** `sessions[last].sourceIds` містить цей id
- **AND** `sessions[last].spendSource` дорівнює `adapter`
#### Scenario: Archive with platform codex collects only Codex

- **GIVEN** the archiver client resolves to `codex` and a rollout's last `token_count` `timestamp` is inside the archiver window `[pending.startedAt − 120s, now]`
- **AND** a Claude JSONL fixture is also in that window
- **WHEN** `archive <name>` runs without `--collect`
- **THEN** the Archiver `sourceIds` contain that rollout id
- **AND** the Claude message id is not in the Archiver `sourceIds`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `startedAt` = записаний pending start, `endedAt` = зараз, `durationMs` = дельта (MUST NOT бути `null`, коли pending start існував). Клієнт Archiver SHALL резолвитись так само, як persist: `--platform` / `AOK_PLATFORM` → `resolveRestoreClient` / host env. Коли резолвлений клієнт є `amp` / `cursor` / `claude` / `codex`, archive SHALL зібрати spend лише цього клієнта навіть без `--collect`, з вікном Archiver `[pending.startedAt − 120s, now]` (pre-restore grace, dedup за id) — MUST NOT з `[last.endedAt, now]`. `--collect` SHALL запускати всі чотири адаптери. Значення `model` — за «Модель сесії»; токени — за «Джерело spend». Секція `## Metrics` в архівованому `handoff.md` MUST ігноруватись повністю (вимога «Legacy `## Metrics` section in handoff.md is ignored»). Невалідний `--platform` MUST відхилятись до move. Якщо після finalize `spend.costUsd` є `null` — warning у stderr через `console.error`. Exit code MUST NOT змінюватись через відсутній файл, порожній spend або `null` модель.
- **AND** Після move Cursor `sessionEnd` leftover MUST розглядати найсвіжіший `openspec/changes/archive/*-<name>/metrics.json` і MUST NOT скіпати каталог `archive/` наосліп.
### Requirement: Persist і archive не падають лише через відсутні model або spend

Відсутні `model`, `platform` (крім невалідного `--platform`), spend-поля і порожній collect MUST NOT бути єдиною причиною ненульового exit persist або archive. `gate-check` і pre-commit hook MUST NOT вимагати наявність або вміст `metrics.json` і MUST NOT вимагати секцію `## Metrics` у `handoff.md`.

#### Scenario: Persist без model і spend успішний

- **WHEN** виконується валідний persist без `--model`, без `AOK_MODEL` і без spend-прапорців
- **THEN** exit code 0
- **AND** сесія записана з `model: null`, null spend і `spendSource: "unreported"`
- **AND** stderr does not mention `## Metrics`

#### Scenario: Відсутність metrics.json не валить gate-check

- **GIVEN** активна зміна без `metrics.json`
- **WHEN** виконується `npx agent-orchestrator-kit gate-check` (або pre-commit hook)
- **THEN** відсутність файлу не є помилкою і не змінює exit code

#### Scenario: Handoff without ## Metrics does not fail gate-check

- **GIVEN** an active change whose `handoff.md` has no `## Metrics` section
- **WHEN** `npx agent-orchestrator-kit gate-check` runs
- **THEN** the exit code does not change because of the missing section

### Requirement: Джерело spend — прапорці, потім опційні адаптери

Session-level spend SHALL резолвитись пополе, перше не-null значення виграє: явний прапорець (`--input-tokens` / `--output-tokens` / `--total-tokens` / `--cost-usd`) → transient adapter sources (locked client або `--collect`) → `null`. Дефолтний persist і archive MUST NOT читати адаптери інших платформ, ніж резолвлений клієнт, якщо немає `--collect`.

`session.ampCredits` SHALL зберігатись окремим полем сесії, яке заповнюється лише з transient adapter sources (прапорця для credits немає),

#### Scenario: Flags win per field over adapter sources

- **GIVEN** the adapter fixture gives a transient source with `inputTokens: 100` and `outputTokens: 50`
- **WHEN** persist runs with `--collect --input-tokens 7 --cost-usd 9.99`
- **THEN** `sessions[0].inputTokens` equals `7`
- **AND** `sessions[0].outputTokens` equals `50`
- **AND** `sessions[0].costUsd` equals `9.99`

#### Scenario: Дефолтний persist не читає адаптери

- **GIVEN** tmp `HOME` з валідною Claude JSONL фікстурою у вікні сесії
- **AND** клієнт сесії не резолвлений як `claude`
- **WHEN** виконується persist без `--collect`
- **THEN** `sessions[0].sourceIds` є `[]`
- **AND** `sessions[0].sourceTotals` є `{}`
- **AND** `sessions[0].byModel` є `[]`
- **AND** у `sessions[0]` немає ключа `sources`
- **AND** `sessions[0].totalTokens` є `null`
- **AND** `spendByPlatform.claude.source` дорівнює `none`

#### Scenario: Amp credits stay out of costUsd

- **GIVEN** a `metrics.json` session with `platform: amp`, `ampCredits: 20` and `costUsd: null`
- **WHEN** aggregates are recomputed
- **THEN** `sessions[0].costUsd` is `null` and `spend.costUsd` is `null`
- **AND** `spendByPlatform.amp.ampCredits` equals `20`

#### Scenario: Flag totals are not overwritten by collected sources

- **GIVEN** the adapter fixture gives a transient source with `inputTokens: 5` and `outputTokens: 5`
- **WHEN** persist runs with `--collect --input-tokens 1000 --output-tokens 200`
- **THEN** `sessions[0].inputTokens` equals `1000`
- **AND** `sessions[0].sourceIds` contains the collected record id
- **AND** `sessions[0].byModel` contains the collected record tokens
- **AND** `sessions[0]` has no `sources` key

#### Scenario: Legacy placeholder ## Metrics does not block leftover resync

- **GIVEN** a persisted session without spend flags whose `handoff.md` carried a legacy placeholder `## Metrics` (all numbers `unknown`, `spend_source: self-report`)
- **AND** leftover adds two transient sources with `inputTokens` 100 and 50
- **WHEN** leftover completes
- **THEN** `session.inputTokens` equals `150`
- **AND** `session.spendSource` equals `adapter`

#### Scenario: Flag cost_usd does not become an estimate

- **GIVEN** no Cursor hook records
- **WHEN** persist runs with `--cost-usd 0.42`
- **THEN** `sessions[0].costUsd` equals `0.42`
- **AND** `sessions[0].costUsdEstimated` is `null`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** і MUST NOT входити в `costUsd` чи в будь-яку суму USD. Відсутнє число MUST лишатись `null`, ніколи штучним `0`. CLI MUST NOT писати оцінений з токенів USD у `costUsd`. CLI MUST NOT конвертувати Amp credits у USD. Cursor-оцінка з токенів SHALL писатись лише в `costUsdEstimated`. Прапорець `--cost-usd` SHALL потрапляти в `costUsd` як billed і MUST NOT копіюватись у `costUsdEstimated`. Агент MUST NOT підставляти Cursor-оцінку як `--cost-usd`.
- **AND** Коли transient adapter sources зібрані, persisted v2-сесія SHALL зберігати лише їхні `sourceIds`, `sourceTotals` і агреговані `byModel`, без ключа `sources`; session-level totals SHALL бути авторитетними для `spend`, `spendByPlatform` і фаз, а `byModel` SHALL наповнювати `spendByModel`. Опційний `byModel[].costSource` MAY фіксувати джерело billed або estimated cost. Адаптерні compact-дані MUST NOT перекривати totals, що прийшли з прапорців (`spendSource: flag`). Для будь-якої іншої сесії leftover MAY виставити session totals з compact adapter totals і `spendSource: adapter`.
### Requirement: Поле session.spendSource фіксує походження чисел

Each session record SHALL carry `spendSource`: `flag` (a number came from a spend flag), `amp-usage` (Amp usage cost, no flag), `adapter` (only transient adapter sources or leftover) or `unreported` (no number). The CLI MUST NOT write `self-report` or any other value.

`spendSource` MUST NOT впливати на exit code. Legacy-записи без поля SHALL читатись як `unreported`; збережені `self-report` чи довільні значення лишаються як є, без міграції.

#### Scenario: A spend flag gives flag

- **WHEN** persist runs with `--total-tokens 500`
- **THEN** `sessions[0].spendSource` equals `flag`

#### Scenario: An empty session gives unreported

- **GIVEN** persist without spend flags and without `--collect`
- **WHEN** the session is recorded
- **THEN** `sessions[0].spendSource` equals `unreported`
- **AND** stderr does not mention `## Metrics`

#### Scenario: Leftover on an unreported session gives adapter

- **GIVEN** a session recorded with `spendSource: unreported`
- **AND** leftover adds two transient sources
- **WHEN** leftover recalculates totals
- **THEN** session totals equal the compact sum of `sourceTotals` / `byModel`
- **AND** `spendSource` equals `adapter`
- **AND** the session has no `sources` key

#### Scenario: A stored self-report value stays readable

- **GIVEN** a `metrics.json` session with `spendSource: self-report`
- **WHEN** `metrics <name>` runs
- **THEN** the session is shown without error
- **AND** the file is not rewritten

### Requirement: Прапорець `--collect` вмикає локальні адаптери

`handoff <name>` і `archive` SHALL приймати опційний `--collect`, який вмикає повний прохід `collectSpend` (чотири адаптери, вікно, dedup) додатково до locked-клієнта. Без `--collect` і без резолвленого клієнта `amp`/`cursor`/`claude`/`codex` адаптери MUST NOT запускатись; persisted v2-сесія MUST мати `sourceIds: []`, `sourceTotals: {}`, `byModel: []` і MUST NOT мати ключа `sources`. Коли клієнт резолвлений, archive і persist SHALL читати адаптер цього клієнта навіть без `--collect`.

#### Scenario: --collect наповнює sources

- **GIVEN** tmp фікстура Claude JSONL з подією у вікні
- **WHEN** виконується persist з `--collect`
- **THEN** `sessions[0].sourceIds` непорожній
- **AND** `sessions[0].sourceTotals` містить total для цієї події
- **AND** `sessions[0].byModel` непорожній
- **AND** у `sessions[0]` немає ключа `sources`
- **AND** `spendByPlatform.claude.source` дорівнює `claude-jsonl`

#### Scenario: Дефолт лишає sources порожніми

- **GIVEN** та сама фікстура і клієнт сесії не резолвлений
- **WHEN** виконується persist без `--collect`
- **THEN** `sessions[0].sourceIds` є `[]`
- **AND** `sessions[0].sourceTotals` є `{}`
- **AND** `sessions[0].byModel` є `[]`
- **AND** у `sessions[0]` немає ключа `sources`
- **AND** exit code 0

#### Scenario: Дефолтний archive без клієнта не читає чужі адаптери

- **GIVEN** tmp-фікстура Claude JSONL з валідною подією у вікні Archiver
- **AND** клієнт сесії не резолвлений
- **WHEN** виконується `archive <name>` з валідним sync-рішенням і без `--collect`
- **THEN** архівний `metrics.json` містить сесію `Archiver` із `sourceIds: []`, `sourceTotals: {}` і `byModel: []`
- **AND** ця сесія не має ключа `sources`
- **AND** exit code 0

#### Scenario: Archive --collect: подія між last.endedAt і pending іде в leftover

- **GIVEN** остання не-Archiver сесія має `endedAt` раніше за usage-подію в tmp-фікстурі Claude JSONL
- **AND** подія входить у `[last.endedAt, archive pending.startedAt)` і cwd збігається
- **WHEN** виконується `archive <name> --collect` з валідним sync-рішенням
- **THEN** id цієї події відсутній у `sourceIds` Archiver
- **AND** leftover додає його до `sourceIds` останньої не-Archiver сесії
- **AND** exit code 0

#### Scenario: Archive --collect збирає вікно Archiver

- **GIVEN** archive записав `pending.startedAt`
- **AND** usage-подія в tmp-фікстурі Claude JSONL входить у `[pending.startedAt − 120s, now]`, відсутня в `sourceIds` усіх сесій і cwd збігається
- **WHEN** виконується `archive <name> --collect` з валідним sync-рішенням
- **THEN** сесія `Archiver` містить id цієї події в `sourceIds`, її totals у session fields / `sourceTotals` і модельний внесок у `byModel`
- **AND** usage-подія до `pending.startedAt − 120s` не входить у `sourceIds` Archiver
- **AND** у сесії `Archiver` немає ключа `sources`
- **AND** exit code 0

#### Scenario: --no-collect більше не існує

- **WHEN** виконується persist з `--no-collect`
- **THEN** CLI повідомляє про невідомий прапорець
- **AND** документація і шаблони протоколу не згадують `--no-collect`
#### Scenario: --collect reads a Codex rollout

- **GIVEN** `HOME` is a temp directory whose nested `.codex/sessions` rollout matches the collect cwd and whose last `token_count` `timestamp` is inside the persist window
- **WHEN** persist runs with `--collect`
- **THEN** `spendByPlatform.codex.source` is `codex-rollout`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Адаптери MAY оперувати transient source records у пам'яті, але запис SHALL містити лише compact v2-поля, а session totals SHALL бути авторитетними.
- **AND** `--collect` на `archive` SHALL спочатку виконати leftover попередньої сесії з `leftoverEnd = pending.startedAt`, а потім зібрати всі чотири адаптери у вікні Archiver `[pending.startedAt − 120s, now]` з dedup за id проти `sourceIds` усіх сесій. MUST NOT ставити вікно Archiver `[last session.endedAt, now]`; подія до `pending.startedAt − 120s` MUST NOT входити в сесію Archiver. Подія в `[last.endedAt, pending.startedAt)`, яку вже додав leftover останньої не-Archiver сесії, MUST NOT входити в `sourceIds` Archiver через dedup.
- **AND** Прапорець `--no-collect` SHALL бути видалений. **BREAKING**: скрипти, що передавали `--no-collect`, MUST перейти на дефолтну поведінку без прапорця.
- **AND** `--no-metrics` MUST як і раніше не створювати сесію і не запускати collect.
### Requirement: Archive друкує людську зводку по всьому change

Після успішного move і finalize `archive <name>` SHALL надрукувати в stdout зводку по всьому change: рядок підсумку (`sessions`, work time, lead time, `tokens`, `cost`), таблицю **by phase** (sessions, duration, tokens, cost, roles, models), таблицю **by platform** (tokens, `costUsd`, `ampCredits`) і таблицю **by model** (platform, tokens, `costUsd`). Зводка SHALL рендеритись тією самою функцією, що й `metrics <name>` без `--json`, щоб два виводи не розходились.

#### Scenario: Archive stdout містить зводку

- **GIVEN** change з трьома записаними сесіями проходить гейти archive
- **WHEN** виконується `archive <name>` з валідним sync-рішенням
- **THEN** stdout містить кількість сесій, work time, lead time, tokens і cost
- **AND** stdout містить таблиці by phase, by platform і by model
- **AND** exit code 0

#### Scenario: Зводка показує unreported сесії

- **GIVEN** дві з трьох сесій мають `spendSource: "unreported"`
- **WHEN** виконується archive
- **THEN** stdout повідомляє, що дві сесії без зафіксованого spend

#### Scenario: Зводка не змішує credits і USD

- **GIVEN** `spendByPlatform.claude.costUsd` є `1.5`, `spendByPlatform.amp.ampCredits` є `20`
- **WHEN** виконується archive
- **THEN** stdout не містить одного total, що дорівнює `21.5`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Зводка MUST NOT друкувати єдиний total $, що додає Amp credits до USD. Сесії з `spendSource: "unreported"` SHALL бути видимими в зводці (окремий рядок або лічильник), щоб було зрозуміло, скільки сесій не мають зафіксованого spend. Помилка рендерингу зводки MUST NOT робити archive non-zero — change уже переміщено.
### Requirement: Cursor spend hook — опційне доповнення, ensure лише в setup-командах

Kit SHALL і надалі постачати `templates/scripts/cursor-spend-hook.cjs` і `templates/scripts/cursor-spend-collect.cjs` з такою поведінкою: hook читає stdin payload подій `stop` / `subagentStop` / `afterAgentResponse` і дописує transient запис у `<project>/.agents/spend/cursor-usage.jsonl`, лише якщо payload містить хоча б одне з `input_tokens` / `output_tokens` (включно з `conversationId`); корінь `<project>` резолвиться за «Спільний multi-root resolveBaseDir».

#### Scenario: Persist не чіпає hooks.json

- **GIVEN** проєкт без `scripts/cursor-spend-hook.cjs` і без `.cursor/hooks.json`
- **WHEN** виконується `handoff <name>` persist
- **THEN** `.cursor/hooks.json` не створюється
- **AND** stderr не містить рядка про встановлення spend hook
- **AND** exit code 0

#### Scenario: Update ставить hook

- **GIVEN** проєкт з кітом без spend-скриптів
- **WHEN** виконується `npx agent-orchestrator-kit update`
- **THEN** обидва скрипти скопійовані
- **AND** `.cursor/hooks.json` містить entries для `stop`, `subagentStop`, `afterAgentResponse` і `sessionEnd`

#### Scenario: Merge не чіпає чужі hooks

- **GIVEN** `.cursor/hooks.json` з користувацьким hook на `afterFileEdit`
- **WHEN** виконується ensure у `update`
- **THEN** користувацький hook лишається

#### Scenario: metrics --collect працює як раніше

- **GIVEN** `metrics.json` з однією сесією і порожніми `sourceIds: []`, `sourceTotals: {}`, `byModel: []`
- **AND** `cursor-usage.jsonl` має запис після `sessions[0].startedAt`
- **WHEN** виконується `metrics <name> --collect`
- **THEN** `sessions.length` лишається `1`
- **AND** `sessions[0].sourceIds` містить id цього запису, `sourceTotals` — його total, а `byModel` — його модельний внесок
- **AND** `sessions[0]` не має ключа `sources`

#### Scenario: sessionEnd leftover після archive пише в archive metrics.json

- **GIVEN** немає `openspec/changes/<name>/`
- **AND** існує `openspec/changes/archive/YYYY-MM-DD-<name>/metrics.json` з останньою сесією
- **AND** hook-рядок у leftover-вікні цієї сесії
- **WHEN** виконується `node scripts/cursor-spend-collect.cjs`
- **THEN** id рядка додано до `sourceIds` останньої сесії архівного файла
- **AND** authoritative totals цієї сесії перераховані з compact event aggregate, якщо не було числового override

#### Scenario: sessionEnd leftover після порожнього archive collect (live order)

- **GIVEN** archive уже записав Archiver з `sourceIds: []`, `sourceTotals: {}`, `byModel: []`
- **AND** jsonl був порожній під час finalize
- **AND** hook-рядок з `id: archive-late-35s` з’явився +35s після `Archiver.endedAt` і входить у `endedAt+120s`
- **WHEN** виконується leftover-collect
- **THEN** `archive-late-35s` є в `Archiver.sourceIds`, його total є в `sourceTotals`, а модельний внесок — у `byModel`
- **AND** `spendSource` дорівнює `adapter`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Після успішного append подій `stop` і `afterAgentResponse` hook SHALL викликати leftover-backfill collect-скрипта проти всіх кандидатних коренів (fail-open, без stdout). Collect-скрипт на `sessionEnd` мержить нові рядки в **останню** сесію цільового `metrics.json` без додавання нової сесії і MUST фільтрувати за `last.threadId`, коли він непорожній. Цільові файли **на кожному** кандидатному корені з `openspec/changes`: кожна активна `openspec/changes/<name>/metrics.json` **і** найсвіжіший `openspec/changes/archive/*-<name>/metrics.json` для імен, яких більше немає в active. MUST NOT скіпати каталог `archive/` наосліп. Після attach leftover MUST resync authoritative session totals за «Вікно collect» / «Джерело spend» (`looksOverridden` / `syncAdapterSessionTotals` MUST NOT трактувати placeholder `self-report` як override), а persisted v2-сесія SHALL містити лише `sourceIds`, `sourceTotals` і `byModel`, без `sources`. `scripts/cursor-spend-collect.cjs` і `templates/scripts/cursor-spend-collect.cjs` MUST лишатись поведінково синхронними; те саме для пари hook. Обидва скрипти MUST бути fail-open: будь-яка помилка завершується exit 0 без stdout.
- **AND** `ensureCursorSpendHook(projectDir)` SHALL викликатись лише в `init`, `update`, `sync` і `mcp-setup`. Виклики з `handoff --restore`, `handoff <name>` persist і `metrics` MUST бути видалені — жодна сесійна команда не переписує `.cursor/hooks.json` і не друкує статус hook. Merge `.cursor/hooks.json` MUST NOT видаляти чужі hooks; битий `hooks.json` MUST NOT перезаписуватись — лише warning. `.agents/spend/` MUST лишатись у GITIGNORE_LINES. `status` SHALL і далі друкувати секцію `Spend capture`, позначаючи hook як опційний.
- **AND** `npx agent-orchestrator-kit metrics [name] --collect` SHALL лишатись доступним: повний collectSpend, attach до останньої сесії з вікном `[last.startedAt, now]`, dedup за `sourceIds` і upgrade того самого id через `sourceTotals`, без додавання нової сесії. MUST NOT підміняти це вікно leftover-only (`[last.endedAt, leftoverEnd)`). Після attach leftover resync (див. «Вікно collect») SHALL застосовуватись.
### Requirement: Часові мітки metrics.json — UTC

Усі поля часу в `metrics.json` (`createdAt`, `updatedAt`, `archivedAt`, `pending.startedAt`, `session.startedAt` / `endedAt`, `source.at`) SHALL записуватись як ISO-8601 UTC з суфіксом `Z`, наприклад `2026-08-31T07:08:17.563Z`. Kit MUST NOT писати офсет `Europe/Kyiv` і MUST NOT вимагати кореневий ключ `timezone`. Парсер MUST приймати легасі офсет (`+03:00` / `+02:00`), мікросекунди і зламані Amp-штампи `YYYY-MM-DDTHH:mm:ss.ssssss.000Z`.

#### Scenario: Зламаний Amp timestamp нормалізується в UTC

- **GIVEN** вхід `2026-08-31T07:08:17.563464.000Z`
- **WHEN** записується `metrics.json`
- **THEN** поле часу дорівнює `2026-08-31T07:08:17.563Z`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Команда `metrics` SHALL друкувати дати як `DD.MM.YYYY HH:mm:ss (Київ ±HH:MM)`. Порівняння вікон collect MUST іти через epoch ms, не через рядкове порівняння ISO.
### Requirement: Amp CLI віддає mode і billed USD

Коли locked client є `amp` (або `--collect`), адаптер `amp-cli` SHALL після `amp threads export <id>` викликати `amp threads usage <id> --details` (бінар `AOK_AMP_BIN` або `amp`, fail-open, без сирого HTTP). З export SHALL братися `usage.model` (модель чату), id повідомлень для `sourceIds` і `agentMode`; коли usage віддав `Input tokens` / `Output tokens`, authoritative session totals SHALL дорівнювати їм (включно з helper-моделями), а `byModel` — fresh Models table.

#### Scenario: Amp usage inject заповнює costUsd і agentMode

- **GIVEN** `exportAmpThread` повертає thread з `agentMode: "low"` і usage GLM
- **AND** `usageAmpThread` повертає `{ costUsd: 1.3 }`
- **WHEN** виконується collect Amp CLI
- **THEN** persisted `session.agentMode` є `"low"`
- **AND** `ampThreads[0].costUsd` є `1.3`

#### Scenario: Persist+recompute пише Cost у spend maps

- **GIVEN** Amp collect повернув transient export records і `ampThreads[0].costUsd: 1.3`
- **WHEN** persist записує сесію і перераховує агрегати
- **THEN** `sessions[0].costUsd` дорівнює `1.3`
- **AND** `spend.costUsd` дорівнює `1.3`
- **AND** `spendByPlatform.amp.costUsd` дорівнює `1.3`
- **AND** thread Cost не скопійовано в жоден `byModel[].costUsd`

#### Scenario: Amp usage без рядка Cost лишає costUsd null

- **GIVEN** текст `amp threads usage --details` містить токени і не містить рядка `Cost: $N`
- **WHEN** викликається `parseAmpUsageDetails`
- **THEN** `costUsd` є `null`
- **AND** токени збережені, якщо вони були в тексті
- **AND** billed `costUsd` не обчислюється з токенів або `ampCredits`, але окремий fallback `costUsdEstimated` дозволений

#### Scenario: Amp session totals з usage, sourceIds з export

- **GIVEN** usage: `Input tokens: 1,320,187`, `Output tokens: 17,353`, `Cost: $3.96`, Models Astra 856,680 / Sol 458,614 / Luna 4,893
- **AND** export має 13 повідомлень з usage `gpt-6-astra` на 355976 input
- **WHEN** виконується persist
- **THEN** `session.inputTokens` дорівнює `1320187`
- **AND** `session.costUsd` дорівнює `3.96`
- **AND** `session.sourceIds.length` дорівнює `13`
- **AND** `session.byModel.length` дорівнює `3`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Коли usage total lines відсутні, totals SHALL бути сумою compact accumulated внесків наявного `byModel` і нових transient export records. З usage SHALL братися `Cost: $N` у `session.costUsd` і Models у `session.usageModels` / `byModel`. Після persist і recompute внесок цієї сесії до `spend.costUsd` і `spendByPlatform.amp.costUsd` MUST дорівнювати Cost рівно один раз; whole-change поля MAY також містити попередні сесії. `Cost` є єдиним Amp billed USD і MUST NOT копіюватись у `byModel` або transient message records. `byModel[].costSource: "amp-usage"` MAY позначати лише фактичний model-level cost із Models table. Без `Cost:` billed `session.costUsd` нової сесії SHALL бути `null`, але окремий fallback `costUsdEstimated` SHALL бути дозволений за версійованою таблицею нижче й округлений r4. `ampCredits` MUST лишатись окремим і не конвертуватись у USD. `agentMode` SHALL писатись у `session.agentMode`, не в transient record і не в `session.model`. `amp-default` є відсутньою моделлю, тож primary product id із transient export records перемагає. `usageModels` SHALL відповідати «usageModels лише цього thread без дублікатів».
### Requirement: Cursor estimate не змішується з billed USD

Адаптер cursor SHALL оцінювати USD для кожної моделі з токенами, коли є хоча б одне з `inputTokens`, `outputTokens`, `totalTokens`, і SHALL переносити округлений r4 результат transient record до compact `session.byModel[].costUsdEstimated` та authoritative `session.costUsdEstimated`, ніколи в billed `costUsd`. Persisted per-message records MUST NOT існувати. Оцінка MUST NOT видаватись за Cursor invoice.

#### Scenario: Cursor hook з grok-4.6-fast пише estimate, не costUsd

- **GIVEN** `cursor-usage.jsonl` з `model: cursor-grok-4.6-high-fast`, `inputTokens: 400`, `outputTokens: 40`
- **WHEN** виконується collect cursor
- **THEN** `session.costUsd` і `session.byModel[0].costUsd` є `null`
- **AND** `session.byModel[0].costUsdEstimated` є числом, округленим r4, і session estimate є його null-honest сумою
- **AND** `session.byModel[0].costSource` є `"api-estimate"`

#### Scenario: Cursor hook з не-grok моделлю пише fallback estimate

- **GIVEN** `cursor-usage.jsonl` з `model: gpt-5.6`, `inputTokens: 1000000`, `outputTokens: 1000000`
- **WHEN** виконується collect cursor
- **THEN** `session.costUsd` і `session.byModel[0].costUsd` є `null`
- **AND** `session.byModel[0].costUsdEstimated` і `session.costUsdEstimated` дорівнюють `18`
- **AND** `session.byModel[0].costSource` є `"api-estimate-fallback"`

#### Scenario: Cursor fallback з лише totalTokens

- **GIVEN** не-grok модель з `totalTokens: 1000000` і без `inputTokens` / `outputTokens`
- **WHEN** рахується оцінка в `bin/cursor-cost-estimate.js`
- **THEN** `costUsdEstimated` дорівнює `3.5`
- **AND** compact model row має `costSource: "api-estimate-fallback"`

#### Scenario: Cursor без токенів не пише estimate

- **GIVEN** модель `gpt-5.6` без `inputTokens`, `outputTokens` і `totalTokens`
- **WHEN** рахується оцінка
- **THEN** `costUsdEstimated` є `null` і compact model row не має `costSource`

#### Scenario: Відсутня сторона токенів рахується як нуль

- **GIVEN** не-grok модель з `inputTokens: 1000000` і `outputTokens: null`
- **WHEN** рахується fallback
- **THEN** `costUsdEstimated` дорівнює `3`
- **AND** compact model row має `costSource: "api-estimate-fallback"`

#### Scenario: Cursor fallback не подвоює суфікс -fast

- **GIVEN** модель `gpt-5.6-fast` з `inputTokens: 1000000` і `outputTokens: 1000000`
- **WHEN** рахується fallback
- **THEN** `costUsdEstimated` дорівнює `18`
- **AND** compact model row має `costSource: "api-estimate-fallback"`

#### Scenario: Порожня Cursor-модель з токенами все одно оцінюється

- **GIVEN** порожній model id і `inputTokens: 1000000`
- **WHEN** рахується fallback
- **THEN** `costUsdEstimated` дорівнює `3`
- **AND** compact model row має `costSource: "api-estimate-fallback"`

#### Scenario: Claude estimate з cache-split

- **GIVEN** Claude-сесія `claude-opus-5` з `input_tokens 100000`, `cache_read_input_tokens 900000`, `cache_creation_input_tokens 0`, `output_tokens 10000`
- **WHEN** виконується persist
- **THEN** `session.costUsdEstimated` дорівнює `1.2`
- **AND** `session.costUsd` є `null`
- **AND** `spendByPlatform.claude.costUsdEstimated` дорівнює `1.2`

#### Scenario: Amp без Cost отримує fallback estimate

- **GIVEN** Amp usage без рядка `Cost:` і модель `gpt-6-astra` з `inputTokens 1000000`, `outputTokens 10000`
- **WHEN** виконується persist
- **THEN** `session.costUsdEstimated` дорівнює `3.15`
- **AND** `session.costUsd` є `null`
- **AND** `session.byModel[0].costSource` є `api-estimate-fallback` і жодні persisted per-message records не створені

#### Scenario: Amp з Cost не отримує estimate

- **GIVEN** Amp usage з `Cost: $3.96`
- **WHEN** виконується persist
- **THEN** `session.costUsd` дорівнює `3.96`
- **AND** `session.costUsdEstimated` є `null`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Ставки SHALL жити у версійованому модулі `bin/cursor-cost-estimate.js` без HTTP і без Cursor SDK.
- **AND** 1. Моделі `grok-4.6` / `grok-4.5` (включно з префіксом `cursor-`, записом `grok-4-6` / `grok-4-5` і суфіксом `-fast`) SHALL використовувати чинну xAI API-таблицю, з подвоєнням для `-fast` і long-context cliff при `inputTokens >= 200000`. Відсутній cache-split MUST рахувати весь input як fresh (оцінка зверху). `costSource: "api-estimate"`.
- **AND** 2. Будь-яка інша Cursor-модель (включно з порожнім або невідомим id) з `inputTokens` і/або `outputTokens` SHALL використовувати fallback **$3 / 1M input + $15 / 1M output**, без cache-split, без long-context cliff і без множника `-fast`; відсутня сторона рахується як `0`. `costSource: "api-estimate-fallback"`.
- **AND** 3. Якщо `inputTokens` і `outputTokens` обидва `null`, але є `totalTokens`, SHALL використовуватись fallback **$3.50 / 1M** total з `costSource: "api-estimate-fallback"`.
- **AND** 4. Якщо немає жодного з `inputTokens`, `outputTokens`, `totalTokens` — `costUsdEstimated` SHALL бути `null` і `costSource` MUST NOT ставитись.
- **AND** `spend.costUsd` MUST містити лише billed / self-report / Amp usage. Human summary SHALL друкувати `$X billed + ~$Y est.` через `formatMetricsCostLine`. Claude-адаптер SHALL рахувати `costUsdEstimated` для transient message records через версійований модуль `bin/claude-cost-estimate.js`, а persist SHALL зберігати лише їхні compact `byModel` і session-level r4 суми (Anthropic list-price за family model id: input / cache read / cache write / output за MTok; реальний cache-split з `input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`; невідома модель → fallback $3 / $15 без cache-split, `costSource: api-estimate-fallback`). Amp-сесія без рядка `Cost: $N` SHALL отримувати `costUsdEstimated` тією самою функцією за нормалізованим ім'ям моделі або fallback; за наявності Cost estimate для Amp MUST лишатись `null`. Кожна модель з токенами і без billed model cost SHALL отримати estimate за погодженою таблицею. Estimate MUST NOT потрапляти в `costUsd`. Live HTTP, Cursor SDK або інші runtime pricing dependencies MUST NOT використовуватись.
### Requirement: Канонічна Closed role у metrics.json

`session.role`, `pending.role` і `phases.*.agents` MUST зберігати канонічний токен ролі, не повний рядок Closed role з `handoff.md`. Канонічні токени: `Explorer`, `Architect`, `Spec Reviewer`, `Implementer`, `Archiver`, `Design Intake`; `bin/agent-orchestrator.js` SHALL експортувати їх як `CANONICAL_ROLE_TOKENS` разом із `isCanonicalRole`. CLI SHALL брати перший відомий токен з Closed role або next role (регістр ігнорується; `Spec Reviewer` — два слова) або перший сегмент до `—` / коми,

#### Scenario: Речення Architect не стає фазою review

- **GIVEN** persist читає Closed role `Architect — propose complete, ready for Spec Reviewer`
- **WHEN** записується сесія
- **THEN** `sessions[0].role` дорівнює `Architect`
- **AND** `sessions[0].phase` дорівнює `spec`
- **AND** `phases.spec.agents` містить `Architect` і не містить повного речення
- **AND** `phases.review` не отримує цю сесію

#### Scenario: Archiver з поясненням лишається Archiver

- **GIVEN** Closed role `Archiver — blocked on leftover`
- **WHEN** записується сесія archive
- **THEN** `session.role` дорівнює `Archiver`
- **AND** `session.phase` дорівнює `archive`

#### Scenario: Restore пише pending.role як Archiver

- **GIVEN** next role або Closed role на restore є `Archiver — deferred until the CI-green…`
- **WHEN** виконується `handoff --restore`
- **THEN** `pending.role` дорівнює `Archiver`
- **AND** `pending.role` не містить тексту після `—`

#### Scenario: Spec Architect канонізується в Architect

- **GIVEN** Closed role `Spec Architect — propose complete, ready for Spec Reviewer`
- **WHEN** записується сесія
- **THEN** `session.role` дорівнює `Architect`
- **AND** `session.phase` дорівнює `spec`
- **AND** stderr не містить `metrics: warning: role`

#### Scenario: Code Writer канонізується в Implementer

- **GIVEN** Closed role `Code Writer (apply, 8/8 tasks)`
- **WHEN** записується сесія
- **THEN** `session.role` дорівнює `Implementer`
- **AND** `session.phase` дорівнює `apply`
- **AND** stderr не містить `metrics: warning: role`

#### Scenario: Conductor лишається неканонічним і помічається

- **GIVEN** Closed role `Conductor`
- **WHEN** записується сесія
- **THEN** `session.role` дорівнює `Conductor`
- **AND** stderr містить `metrics: warning: role "Conductor" is not a canonical Closed role token`
- **AND** `session.notes` містить цей рядок, exit code дорівнює 0

#### Scenario: A bare Reviewer canonicalizes to Spec Reviewer

- **GIVEN** Closed role `Reviewer` (or `Reviewer — APPROVE`)
- **WHEN** the session is recorded
- **THEN** `session.role` equals `Spec Reviewer` and `session.phase` equals `review`
- **AND** `phases.review.agents` contains `Spec Reviewer`
- **AND** stderr does not contain `metrics: warning: role`
- **AND** `Code Reviewer` stays a raw, non-canonical role

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** якщо він збігається з токеном. `Spec Architect` (ім'я субагента kit-а `spec-architect`) SHALL канонізуватись у `Architect`, голий `Reviewer` (перший сегмент, без `Code` перед ним) — у `Spec Reviewer`, а `Code Writer` (ім'я субагента kit-а `code-writer`, також через дефіс) — у `Implementer`, зокрема коли перший сегмент до коми містить дужку (`Code Writer (apply, 8/8 tasks)`). `Conductor` і `Code Reviewer` не є Closed role жодного шаблону і MUST NOT додаватись як токени: `canonicalRole` лишає їх сирим рядком, а інваріант «Інваріанти правдоподібності — попередження на запис, не блокування» позначає такий запис як неканонічний (warning + `session.notes`, contract-тест над новими архівами падає). Текст після `—` MUST NOT записуватись у `session.role`, MUST NOT записуватись у `pending.role` і MUST NOT потрапляти в `phases.*.agents`. `handoff.md` MAY лишати повне речення Closed role. `metricsRecordSessionStart` SHALL пропускати роль через ту саму `canonicalRole`, що й persist.
- **AND** `phaseForRole` SHALL визначати фазу з канонічного токена: `Explorer`→`explore`, `Architect` / propose→`spec`, `Spec Reviewer` / review→`review`, `Implementer` / apply→`apply`, `Design Intake` / design→`design`, `Archiver`→`archive`, інакше `other`. Перевірка Architect / propose MUST виконуватись **до** перевірки review, щоб рядок `Architect — … ready for Spec Reviewer` давав `spec`, не `review`.
### Requirement: Cursor collect фільтрує за conversationId

Адаптер cursor SHALL читати `conversationId` з рядка hook. Коли filter id присутній — непорожній `CURSOR_CONVERSATION_ID` у env collect **або** `pending.threadId` / опція collect для Cursor **або** `last.threadId` останньої сесії на leftover (`sessionEnd` / hook post-append / persist leftover) — рядок MUST входити лише якщо `row.conversationId` точно збігається з filter id. Рядок з іншим або порожнім `conversationId` MUST пропускатись.

#### Scenario: Чужий conversationId пропускається

- **GIVEN** `pending.threadId` або `CURSOR_CONVERSATION_ID` дорівнює `Y`
- **AND** hook-рядок має `conversationId: X`, `id: g-foreign`, timestamp у вікні persist
- **WHEN** виконується collect cursor
- **THEN** у transient collector result немає record `g-foreign`, а після persist його немає в `sourceIds`

#### Scenario: Збіг conversationId входить

- **GIVEN** `CURSOR_CONVERSATION_ID` дорівнює `Y`
- **AND** hook-рядок має `conversationId: Y`, `id: g-mine`, timestamp у вікні
- **WHEN** виконується collect cursor
- **THEN** transient collector result містить record `g-mine`, а після persist `sourceIds` містить `g-mine`

#### Scenario: Без filter id рядки не ріжуться по conversationId

- **GIVEN** немає `CURSOR_CONVERSATION_ID` і `pending.threadId` є `null`
- **AND** hook-рядок має `conversationId: X` і timestamp у вікні
- **WHEN** виконується collect cursor
- **THEN** рядок входить за правилами вікна й dedup (не відкидається лише через conversationId)

#### Scenario: Restore пише Cursor conversation id у pending

- **GIVEN** `CURSOR_CONVERSATION_ID=Y` і клієнт резолвиться як `cursor`
- **WHEN** виконується `handoff <name> --restore`
- **THEN** `pending.platform` дорівнює `cursor`
- **AND** `pending.threadId` дорівнює `Y`

#### Scenario: sessionEnd leftover не бере hotfix-чат

- **GIVEN** остання сесія Archiver має `threadId: A`
- **AND** у leftover-вікні є рядок `id: hotfix-b` з `conversationId: B`
- **AND** у тому ж вікні є рядок `id: archiver-a` з `conversationId: A`
- **WHEN** виконується `node scripts/cursor-spend-collect.cjs`
- **THEN** `hotfix-b` відсутній у `Archiver.sourceIds`
- **AND** `archiver-a` є в `Archiver.sourceIds`, а його числовий внесок є в session totals / `byModel`

#### Scenario: leftover з threadId null лишає time-only

- **GIVEN** остання сесія має `threadId: null`
- **AND** у leftover-вікні є рядок з `conversationId: X`
- **WHEN** виконується leftover-collect
- **THEN** рядок входить за правилами вікна й dedup (не відкидається лише через conversationId)

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Коли filter id відсутній (`last.threadId` / pending / env є `null` або порожні), адаптер і leftover MUST NOT відкидати рядки лише через відсутній `conversationId` (time-only collect як раніше).
- **AND** `handoff --restore` на клієнті cursor SHALL записати непорожній `CURSOR_CONVERSATION_ID` у `pending.threadId`. Persist SHALL передати цей id (або поточний env) у collect Cursor. Persist leftover SHALL і далі передавати `cursorConversationId: last.threadId` для cursor і MUST NOT втратити цей фільтр; persist без pending SHALL записати env id у `session.threadId`, щоб leftover мав фільтр.
- **AND** Same-cwd observer-чат і hotfix-чат з іншим `conversationId` MUST NOT потрапляти в persisted `sourceIds` сесії, що має filter id — включно з leftover після archive.
- **AND** `scripts/cursor-spend-collect.cjs` `incomingCursorSources` SHALL застосовувати той самий filter, коли `last.threadId` непорожній.
### Requirement: Leftover attach після порожнього persist/archive collect

Якщо persist або archive finalize уже записали v2-сесію з `sourceIds: []`, `sourceTotals: {}`, `byModel: []` (jsonl ще не існував або був порожній), Cursor-рядок, який згодом з’явився на диску з `at` у leftover-вікні цієї сесії (`at >= last.endedAt` і `at <= last.endedAt + 120s`, коли pending немає), MUST бути причеплений leftover-backfill (`sessionEnd` або hook post-append) до **цієї** останньої сесії. Dedup SHALL використовувати `sourceIds` / fingerprint;

#### Scenario: Live-order leftover після порожнього archive

- **GIVEN** `archive <name>` фіналізував Archiver при порожньому `.agents/spend/cursor-usage.jsonl`
- **AND** compact поля Archiver порожні і `spendSource` є `unreported`
- **AND** згодом з’являється hook-рядок `id: 4f85ec6a` з `at = Archiver.endedAt + 35s` і `at <= Archiver.endedAt + 120s`
- **WHEN** виконується leftover-collect (`node scripts/cursor-spend-collect.cjs` як `sessionEnd` або leftover після append hook)
- **THEN** `Archiver.sourceIds` містить `4f85ec6a`, `sourceTotals` містить його total, а `byModel` — модельний внесок
- **AND** `Archiver.spendSource` дорівнює `adapter`
- **AND** session totals Archiver дорівнюють compact event aggregate
- **AND** `updatedAt` пізніший за час finalize

#### Scenario: Порожній persist потім пізній stop

- **GIVEN** persist записав сесію з порожніми compact полями і `endedAt` T
- **AND** hook-рядок з `id: late-stop` має `at = T + 20s` і входить у leftover-вікно
- **WHEN** виконується leftover-collect
- **THEN** `late-stop` є в `sourceIds` цієї сесії і представлений у `sourceTotals` / `byModel`
- **AND** `spendSource` дорівнює `adapter`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** повторний рядок того самого id з більшим кумулятивним total MUST upgrade `sourceTotals[id]`, `byModel` і session totals без дубля id. Після attach leftover MUST перерахувати authoritative session totals з compact event aggregate, якщо немає прапорця, і виставити `spendSource: adapter`; the resync eligibility of this hook path is the Cursor hook rule of «Вікно collect, cwd-match і dedup» (a stored session with numbers and a `spendSource` other than `adapter` or `unreported` keeps its totals and only the compact fields grow). `updatedAt` MUST оновитись, коли compact поля змінились. Persisted session MUST NOT мати ключа `sources`.
- **AND** Рядок у вікні, який існує на диску в момент collect, MUST NOT ігноруватись лише тому, що перший persist/archive collect уже записав порожні compact поля.
### Requirement: Hook leftover після успішного append

Після успішного допису transient рядка в `<project>/.agents/spend/cursor-usage.jsonl` hook подій `stop` і `afterAgentResponse` SHALL виконати той самий leftover-backfill, що й `scripts/cursor-spend-collect.cjs` на `sessionEnd`, проти резолвлених коренів (див. «Спільний multi-root resolveBaseDir»). Виклик MUST бути fail-open: будь-яка помилка leftover MUST NOT змінювати exit hook і MUST NOT друкувати stdout.

#### Scenario: stop після append причіплює leftover без sessionEnd

- **GIVEN** `metrics.json` з останньою сесією `endedAt` T, `threadId` рівним `conversation_id` payload і порожніми compact полями
- **AND** payload `stop` має токени і `at` у leftover-вікні буде T+N де N ≤ 120s
- **WHEN** виконується `scripts/cursor-spend-hook.cjs` з цим payload (без окремого `sessionEnd`)
- **THEN** рядок з’являється в jsonl
- **AND** той самий id є в `sourceIds`, total — у `sourceTotals`, а модельний внесок — у `byModel` останньої сесії
- **AND** stdout hook порожній
- **AND** exit code 0

#### Scenario: Повторний sessionEnd не дублює id

- **GIVEN** hook уже причепив `id: g-1` leftover-ом
- **WHEN** виконується `node scripts/cursor-spend-collect.cjs` (`sessionEnd`)
- **THEN** `sourceIds` містить `g-1` рівно один раз
- **AND** exit code 0
- **AND** stdout порожній

#### Scenario: afterAgentResponse теж запускає leftover

- **GIVEN** остання сесія з порожніми compact полями і matching `threadId`
- **WHEN** hook `afterAgentResponse` успішно дописує рядок з токенами
- **THEN** leftover цього рядка виконується так само, як після `stop`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `sessionEnd` leftover MUST лишатись і MUST бути ідемпотентним: повторний прохід з тим самим id / fingerprint MUST NOT дублювати `sourceIds`; більший total того самого id MUST upgrade `sourceTotals`, `byModel` і authoritative session totals.
- **AND** `subagentStop` без `input_tokens` / `output_tokens` MUST NOT писати рядок і MUST NOT запускати leftover. Hook MUST реєструвати leftover лише після успішного append (не коли рядок відхилено через відсутні токени). Persisted v2-сесія MUST NOT мати `sources`.
### Requirement: Спільний multi-root resolveBaseDir для hook і collect

`resolveBaseDir` у `scripts/cursor-spend-hook.cjs` і `scripts/cursor-spend-collect.cjs` (і їхні `templates/scripts/` копії) MUST розглядати одні й ті самі кандидати: `process.cwd()` плюс `payload.workspace_roots` (масив існуючих абсолютних шляхів; дублікати прибрати).

Для **запису** jsonl hook SHALL обрати один корінь у такому порядку (перший унікальний матч):

1. Корінь,

#### Scenario: Hook пише jsonl у consumer, не в kit

- **GIVEN** multi-root вікно: kit (cwd, має `.agents` і `openspec/changes`) і consumer (`workspace_roots` містить обидва)
- **AND** consumer має active або найсвіжіший archive `metrics.json` з `pending.threadId` або `last.threadId` рівним `conversation_id` payload
- **AND** kit не має цього `threadId` у pending/last
- **WHEN** hook `stop` дописує рядок
- **THEN** рядок з’являється в `consumer/.agents/spend/cursor-usage.jsonl`
- **AND** рядок відсутній у `kit/.agents/spend/cursor-usage.jsonl` як єдиний запис цього id (kit не є цільовим коренем запису)

#### Scenario: sessionEnd з cwd=kit оновлює archive consumer

- **GIVEN** немає `consumer/openspec/changes/<name>/`
- **AND** існує `consumer/openspec/changes/archive/*-<name>/metrics.json` з останньою сесією
- **AND** hook-рядок лежить у `consumer/.agents/spend/cursor-usage.jsonl` у leftover-вікні
- **AND** payload `workspace_roots` містить kit і consumer; `process.cwd()` є kit
- **WHEN** виконується `node scripts/cursor-spend-collect.cjs`
- **THEN** id рядка є в `sourceIds`, total — у `sourceTotals`, а модельний внесок — у `byModel` останньої сесії архівного `metrics.json` consumer
- **AND** leftover читав jsonl consumer, не kit

#### Scenario: Перший openspec у kit не перемагає consumer з active change

- **GIVEN** kit cwd має `openspec/changes`, consumer у `workspace_roots` має active `openspec/changes/<name>/`
- **AND** немає збігу `conversation_id` з threadId жодного metrics
- **WHEN** резолвиться корінь для запису jsonl
- **THEN** обрано consumer (active change), не kit лише через порядок cwd / `.agents`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** у якого active `openspec/changes/<name>/metrics.json` або найсвіжіший `openspec/changes/archive/*-<name>/metrics.json` має `pending.threadId` або `sessions[last].threadId` точно рівний непорожньому `conversation_id` payload.
- **AND** 2. Інакше корінь, де є хоча б один active `openspec/changes/<name>/` (каталог зміни, не лише `archive/`).
- **AND** 3. Інакше корінь, у чиєму `.agents/spend/cursor-usage.jsonl` уже є цей `conversationId`.
- **AND** 4. Інакше `cwd`, якщо cwd є кандидатом і містить `openspec/changes` або `.agents`.
- **AND** 5. Інакше перший кандидат після стабільного сортування шляхів.
- **AND** Hook і collect MUST NOT обирати sibling лише тому, що його cwd першим має `.agents` або `openspec/changes` (типове вікно kit + consumer).
- **AND** Collect (`sessionEnd` і leftover після append) SHALL виконати leftover-backfill для **кожного** кандидата, у якого є `openspec/changes`, читаючи **цей** корінь `.agents/spend/cursor-usage.jsonl` і пишучи compact `sourceIds` / `sourceTotals` / `byModel` та authoritative session totals у **його** active / newest-archive `metrics.json`. Помилка одного кореня MUST NOT зупиняти інші (fail-open). Один `sessionEnd` у multi-root вікні MUST оновити archive consumer, не лише kit. Persisted v2-сесія MUST NOT мати `sources`.
- **AND** `scripts/` і `templates/scripts/` відповідних файлів MUST лишатись байт-синхронними.
### Requirement: Оцінені USD-агрегати округлюються до 4 знаків

Кожен запис `metrics.json`, що перераховує `spend.costUsdEstimated`, `spendByPlatform.*.costUsdEstimated`, `spendByModel[].costUsdEstimated`, `phases.*.costUsdEstimated` або session-level `costUsdEstimated` **із сум session fields або compact `byModel`**, SHALL зберігати число з 4 десятковими знаками: `Math.round(x * 10000) / 10000`. `null` MUST лишатись `null`. Per-event transient оцінки вже округлені так само; агрегат MUST повторно округлювати суму,

#### Scenario: Сума трьох estimate стає 6.5614

- **GIVEN** compact `byModel` / session contributions з `costUsdEstimated` `2.3911`, `2.8153` і `1.355`
- **WHEN** агрегати перераховуються і файл записується
- **THEN** `spend.costUsdEstimated` суворо дорівнює `6.5614`
- **AND** значення не є `6.561400000000001`
- **AND** відповідні `spendByPlatform.cursor.costUsdEstimated`, рядок `spendByModel` і `phases.*.costUsdEstimated` цієї фази теж дорівнюють `6.5614`, якщо всі три внески належать одній платформі/моделі/фазі

#### Scenario: null estimate лишається null

- **GIVEN** сесії без жодного ненульового `costUsdEstimated`
- **WHEN** агрегати перераховуються
- **THEN** `spend.costUsdEstimated` є `null`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** щоб не зберігати бінарний float на кшталт `6.561400000000001`. `costUsd` і токени MUST NOT змішуватись з цим правилом у `addNullable`.
### Requirement: Межі фази — з сесій цієї фази, не клон totals

Кожен запис `metrics.json` SHALL ставити на `phases.<phase>`:

- `startedAt` — найраніший валідний `session.startedAt` серед сесій з цим `phase`, інакше `null`;

- `endedAt` — найпізніший валідний `session.endedAt` серед тих самих сесій, інакше `null`;

- `durationMs` — сума `session.durationMs` цих сесій (work time, null-honest);

- `leadTimeMs` — `endedAt − startedAt` **лише цієї фази**, коли обидва кінці відомі, інакше `null`.

#### Scenario: Спека і рев’ю мають різні межі

- **GIVEN** сесія `phase: spec` з `startedAt: 2026-09-02T16:00:00.000Z`, `endedAt: 2026-09-02T16:08:00.000Z`, `durationMs: 480000`
- **AND** сесія `phase: review` з `startedAt: 2026-09-02T16:10:00.000Z`, `endedAt: 2026-09-02T16:12:00.000Z`, `durationMs: 120000`
- **WHEN** агрегати перераховуються
- **THEN** `phases.spec.startedAt` дорівнює `2026-09-02T16:00:00.000Z`
- **AND** `phases.spec.endedAt` дорівнює `2026-09-02T16:08:00.000Z`
- **AND** `phases.spec.durationMs` дорівнює `480000`
- **AND** `phases.spec.leadTimeMs` дорівнює `480000`
- **AND** `phases.review.startedAt` дорівнює `2026-09-02T16:10:00.000Z`
- **AND** `phases.review.endedAt` дорівнює `2026-09-02T16:12:00.000Z`
- **AND** `phases.review.durationMs` дорівнює `120000`
- **AND** `phases.review.startedAt` не дорівнює `phases.spec.startedAt`
- **AND** `phases.review.endedAt` не дорівнює `phases.spec.endedAt`
- **AND** `phases.review.durationMs` не дорівнює `phases.spec.durationMs`

#### Scenario: durationMs фази не є lead усього change

- **GIVEN** сесія `phase: spec` з `startedAt` T0, `endedAt` T1, `durationMs` 300000
- **AND** сесія `phase: apply` з `startedAt` T1+600000, `endedAt` T1+720000, `durationMs` 120000
- **WHEN** агрегати перераховуються
- **THEN** `totals.leadTimeMs` дорівнює різниці між T0 і `T1+720000` (earliest→latest по всіх сесіях)
- **AND** `phases.spec.durationMs` дорівнює `300000`
- **AND** `phases.apply.durationMs` дорівнює `120000`
- **AND** жоден `phase.durationMs` не дорівнює `totals.leadTimeMs`
- **AND** `phases.spec.leadTimeMs` дорівнює `T1 − T0` і не дорівнює `totals.leadTimeMs`

#### Scenario: Дві сесії однієї фази — earliest/latest і сума work

- **GIVEN** дві сесії `phase: spec` з `startedAt`/`endedAt`/`durationMs` (T0–T1, 100000) і (T2–T3, 50000), T2 > T1
- **WHEN** агрегати перераховуються
- **THEN** `phases.spec.startedAt` дорівнює T0
- **AND** `phases.spec.endedAt` дорівнює T3
- **AND** `phases.spec.durationMs` дорівнює `150000`
- **AND** `phases.spec.leadTimeMs` дорівнює `T3 − T0` і не дорівнює `150000`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `phases.<phase>.durationMs` MUST NOT дорівнювати `endedAt − startedAt` і MUST NOT копіюватись з `totals.leadTimeMs`. `totals.leadTimeMs` SHALL лишатись earliest `session.startedAt` → latest `session.endedAt` по **всіх** сесіях change-у. `totals.durationMs` SHALL лишатись сумою всіх `session.durationMs`. Kit MUST NOT виводити межі або тривалість фази з `git log` і MUST NOT писати per-phase лічильник комітів.
- **AND** `renderMetricsSummary` / `metrics` без `--json` SHALL показувати duration фази з `phase.durationMs` і MUST NOT друкувати той самий timestamp або ту саму duration для двох фаз, у яких session bounds різні. MAY показати `startedAt` / `endedAt` або `leadTimeMs` фази. `--json` віддає сирий об'єкт з новими ключами.
### Requirement: Amp leftover scoped до last.platform і thread id

Leftover-collect без `--collect` SHALL запускати лише адаптер `last.platform`, коли `last.platform` є `amp`, `cursor`, `claude` або `codex`. Cursor leftover на сесії з `last.platform === amp` MUST NOT причіплювати hook-рядки. Якщо `last.platform` є `null`, leftover MUST NOT запускати всі чотири адаптери; Amp leftover тоді дозволений лише коли є `last.threadId` або однозначний thread-префікс, витягнутий з `sourceIds`: текст до першого `:`, якщо id починається з `T-` (`T-apply:8` → `T-apply`).

#### Scenario: Leftover Implementer без threadId не бере archive thread і Cursor hook

- **GIVEN** остання закрита сесія `role: Implementer`, `platform: amp`, `threadId: null`
- **AND** `sourceIds` містять `T-apply:8` і `T-apply:9`
- **AND** Amp CLI може віддати usage `T-archive:2`, а `.agents/spend/cursor-usage.jsonl` має рядок у leftover-вікні
- **WHEN** виконується leftover наступного persist без `--collect`
- **THEN** `T-archive:2` відсутній у `Implementer.sourceIds`
- **AND** Cursor hook ids відсутні в `Implementer.sourceIds`
- **AND** `listRecentAmpThreadIds` не викликається

#### Scenario: Leftover з threadId T-apply теж ріже чужий thread

- **GIVEN** остання сесія має `platform: amp` і `threadId: T-apply`
- **AND** у leftover-вікні є Amp usage `T-apply:10` і `T-archive:2`
- **WHEN** виконується leftover без `--collect`
- **THEN** `T-apply:10` є в `sourceIds`
- **AND** `T-archive:2` відсутній
- **AND** Cursor hook ids відсутні

#### Scenario: Leftover з явним T-apply не експортує env T-archive

- **GIVEN** leftover без `--collect` передає `ampThreadId: T-apply` і `listRecentAmpThreads: false`
- **AND** env має `AMP_CURRENT_THREAD=T-archive` (або `AMP_THREAD_ID=T-archive`)
- **AND** Amp CLI може експортувати обидва threads
- **WHEN** виконується leftover collect / `collectAmpCli`
- **THEN** `exportAmpThread` не викликається з `T-archive`
- **AND** зібрані ids не містять префікс `T-archive:`
- **AND** зібрані Amp ids містять лише `T-apply`

#### Scenario: Amp leftover без thread і без префікса не кличе listRecent

- **GIVEN** остання сесія має `platform: amp`, `threadId: null`, `sourceIds: []`
- **WHEN** виконується leftover без `--collect`
- **THEN** `collectAmpCli` не викликає `listRecentAmpThreadIds`
- **AND** нові Amp ids не з’являються з «останніх» threads
#### Scenario: Codex leftover does not attach Cursor hook rows

- **GIVEN** the last closed session has `platform: codex`
- **AND** `.agents/spend/cursor-usage.jsonl` has a row inside the leftover window
- **AND** a matching rollout's last `token_count` `timestamp` is also inside that leftover window
- **WHEN** leftover runs without `--collect`
- **THEN** that Cursor id is absent from the session `sourceIds`
- **AND** the rollout `session_id` is present in the session `sourceIds`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Якщо `sourceIds` мають змішані thread-префікси, identity MUST NOT інферитись.
- **AND** Amp leftover SHALL передавати `ampThreadId` = `last.threadId`, або — якщо `threadId` є `null` — той однозначний префікс. MUST NOT підставляти `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` з env, якщо це відкриє інший thread. `collectAmpCli` MUST NOT викликати `listRecentAmpThreadIds`, коли leftover thread id уже відомий **або** коли leftover не має ні `threadId`, ні однозначного префікса з `sourceIds`.
- **AND** Коли leftover-режим має явний `ampThreadId` (переданий `listRecentAmpThreads: false` і непорожній `ampThreadId`), `collectAmpCli` MUST зібрати **лише цей id**. MUST NOT додавати `ampCurrentThreadId(env)` / `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` до списку ids перед export. Чужий env-thread (`T-archive` при leftover `T-apply`) MUST NOT експортуватись і MUST NOT потрапляти в compact collected data.
- **AND** Incoming Amp leftover id MUST входити лише якщо він починається з `<resolvedThreadId>:`. Id `T-archive:2` MUST NOT потрапляти в сесію, чий thread є `T-apply` (або чиї наявні `sourceIds` однозначно мають префікс `T-apply`). ExclusiveEnd leftover-вікна (`at >= pending.startedAt` наступної сесії) MUST лишатись; thread-фільтр діє зверху. Для непорожнього thread identity нормальною верхньою межею лишається наступний `pending.startedAt`; для `threadId: null` без однозначної identity верхня межа MUST бути `min(next pending.startedAt, last.endedAt + 120s)`, тому події з довгою затримкою приймаються лише за наявності identity або якщо вкладаються в cap.
### Requirement: Leftover після amp-usage перераховує токени і лишає billed Cost

When fresh leftover usage supplies `Input tokens` / `Output tokens`, session totals SHALL use those fresh usage totals and `byModel` SHALL be replaced from the fresh Models table. Only when usage returns no total lines SHALL totals fall back to available existing compact `byModel` contributions plus new transient export deltas; the fallback MUST NOT claim reconstructable per-event input/output from `sourceTotals`, which stores only totals.

#### Scenario: amp-usage leftover resync токенів без drop Cost

- **GIVEN** сесія має `spendSource: amp-usage`, `inputTokens: 495184`, `costUsd: 12.69` і compact `byModel` на 495184 токенів
- **AND** fresh usage повертає no total lines, а transient leftover deltas доводять доступну суму `inputTokens` до `1176546`
- **WHEN** leftover завершується
- **THEN** `session.inputTokens` дорівнює `1176546`
- **AND** `session.costUsd` дорівнює `12.69`
- **AND** `session.spendSource` дорівнює `amp-usage`

#### Scenario: Leftover оновлює Cost свіжим значенням usage

- **GIVEN** сесія має `costUsd: 1.91`, `spendSource: amp-usage`
- **AND** leftover usage віддає `Cost: $2.51`
- **WHEN** leftover завершується
- **THEN** `session.costUsd` дорівнює `2.51`
- **AND** `spend.costUsd` перераховано з `2.51`

#### Scenario: Leftover keeps fresh usage totals and Models

- **GIVEN** fresh usage reports `1320187` input tokens and a Models table while export messages sum to `355976`
- **WHEN** leftover resync completes
- **THEN** `session.inputTokens` equals `1320187`, not `355976`
- **AND** `session.byModel` reflects the fresh Models table

#### Scenario: A flag session keeps its totals

- **GIVEN** a session with `spendSource: flag` and `inputTokens: 7`
- **AND** leftover adds a transient source with `inputTokens` 100
- **WHEN** leftover completes
- **THEN** `session.inputTokens` equals `7` and `session.spendSource` equals `flag`
- **AND** `session.sourceIds` contains the new source id

#### Scenario: A stored self-report session is not frozen in the CLI leftover

- **GIVEN** a session with `spendSource: self-report` and `inputTokens: 5`
- **AND** the CLI leftover (`attachLeftoverSources`) adds a transient source with `inputTokens` 100
- **WHEN** the leftover completes
- **THEN** `session.inputTokens` equals `100`
- **AND** `session.spendSource` equals `adapter`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Export-message sums MUST NOT overwrite available usage truth.
- **AND** In the CLI leftover (`attachLeftoverSources`, `metrics --collect`), `sessionSpendIsFrozen` SHALL return true only when `spendSource === "flag"`: `amp-usage`, `adapter`, `unreported` and a stored legacy `self-report` MUST NOT freeze leftover token resync, and a frozen session keeps its totals while only its compact `sourceIds`, `sourceTotals` and `byModel` grow. The Cursor hook leftover (`scripts/cursor-spend-collect.cjs`, `sessionEnd` and post-append) keeps its own freeze rule for stored values and is not changed by this requirement.
- **AND** Після leftover сесії з `spendSource: amp-usage`, fresh usage Input/Output SHALL set session totals and fresh Models SHALL replace `byModel`; only without usage total lines SHALL totals use available existing `byModel` plus new transient deltas. `session.costUsd` SHALL стати свіжим `Cost: $N`, коли usage його віддав; prior billed Cost SHALL зберігатись, коли fresh usage недоступний або не має Cost. Leftover MUST NOT затирати billed `null`-ом. `spendSource` SHALL лишатись `amp-usage`, якщо `costUsd` прийшов з Amp usage/Cost.
### Requirement: usageModels лише цього thread без дублікатів

`session.usageModels` SHALL містити рядки таблиці Models **лише** з Amp thread цієї сесії (`session.threadId` або однозначний префікс до `:` з `sourceIds`, що починаються з `T-`). Змішані thread-префікси в `sourceIds` MUST NOT інферити identity. CLI MUST NOT мержити `usageModels` інших threads. Рядки SHALL бути унікальні за іменем моделі (після `matchAmpUsageModel`): залишити рядок з більшим `totalTokens` (або `inputTokens + outputTokens`); при рівності — останній.

#### Scenario: usageModels після leftover унікальні й цього thread

- **GIVEN** сесія має `threadId: T-apply` і leftover зібрав usage `T-apply` (Luna двічі) плюс usage `T-review` (Fable, Sol)
- **WHEN** leftover записує `usageModels` і `byModel`
- **THEN** кожна модель зустрічається щонайбільше один раз
- **AND** моделей з `T-review` немає
- **AND** Luna є рівно один рядок

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** Leftover MUST перезаписати `usageModels` і compact `byModel` свіжою thread-scoped множиною, не конкатенувати попередню таблицю з новою. Fresh Amp usage `Input tokens` / `Output tokens` SHALL override export sums у authoritative session fields; лише коли usage totals відсутні, SHALL використовуватись compact aggregate transient export-подій. Fresh Models SHALL визначати `byModel`. Fresh `Cost: $N` SHALL override cached prior Cost; cached prior Cost лишається тільки коли fresh Cost відсутній, і Cost одного thread MUST NOT дублюватись у новій сесії.
### Requirement: Експорт меж фаз для зовнішніх дашбордів

`metrics <name> --summary-json` SHALL друкувати в stdout лише JSON `{ version, change, createdAt, archivedAt, totals, phases, spend, spendByPlatform, spendByModel }` без `sessions` і без `pending`. `phases.<phase>` у цьому виводі SHALL містити `sessions`, `startedAt`, `endedAt`, `durationMs`, `leadTimeMs`, токени, `costUsd`, `costUsdEstimated`, `agents`, `models` — ті самі значення, що й у файлі. Вивід MUST NOT містити ключ `commits` і MUST NOT бути похідним від git log.

#### Scenario: summary-json віддає різні межі фаз без сесій

- **GIVEN** файл із сесіями `phase: spec` (15:17:41→15:31:40, durationMs 539356) і `phase: review` (15:26:32→15:39:40, durationMs 459267)
- **WHEN** виконується `metrics <name> --summary-json`
- **THEN** stdout є валідним JSON без ключа `sessions`
- **AND** `phases.spec.startedAt` не дорівнює `phases.review.startedAt`
- **AND** `phases.spec.durationMs` дорівнює `539356`, `phases.review.durationMs` — `459267`
- **AND** жоден об'єкт не містить ключа `commits`

#### Scenario: README описує контракт дашборда

- **WHEN** читається README «Change metrics»
- **THEN** є розділ «Для дашбордів» зі згадкою `phases.<phase>.startedAt` / `endedAt` / `durationMs` і забороною git log для меж фаз

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** README «Change metrics» SHALL мати розділ «Для дашбордів», який каже: межі й тривалість фази беруться лише з `phases.<phase>`, `totals.leadTimeMs` — лише для підсумку по change-у, git log MUST NOT використовуватись для меж фаз.
### Requirement: Поле costUsdTotal у сесіях і агрегатах

Кожен запис сесії SHALL містити `costUsdTotal` = `roundUsd4(costUsd ?? costUsdEstimated)`, де `costUsd` і `costUsdEstimated` беруться з поля сесії, а коли воно `null` — із суми рядків `byModel` (та сама `sessionFieldOrSources`, що й для токенів); обидва `null` → `costUsdTotal: null`. `phases.*`, `spend`, `spendByPlatform.*` і `spendByModel[]` SHALL містити `costUsdTotal` = `roundUsd4(Σ)` неокруглених per-session значень через `addNullable` (усі доданки `null` → `null`).

#### Scenario: Billed має пріоритет над estimate у costUsdTotal

- **GIVEN** сесія з `costUsd: 1.00005` і `costUsdEstimated: null` та сесія з `costUsd: null` і `costUsdEstimated: 2.5`
- **WHEN** виконується `recomputeMetricsAggregates`
- **THEN** `sessions[0].costUsdTotal` дорівнює `1.0001`, `sessions[1].costUsdTotal` дорівнює `2.5`
- **AND** `spend.costUsdTotal` дорівнює `3.5001`

#### Scenario: Legacy-архів без spend.costUsdTotal читається

- **GIVEN** архівний `metrics.json` `version: 2`, у якому `spend` не має ключа `costUsdTotal`
- **WHEN** виконується `metrics <name>`
- **THEN** команда завершується з exit 0 і показує зводку
- **AND** файл не переписується

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `costUsdTotal` MUST NOT додавати `ampCredits` до USD і MUST NOT додавати billed і estimated однієї сесії (estimated лише коли billed відсутній). Поле SHALL перераховуватись на кожному записі в `recomputeMetricsAggregates`; `metrics --migrate` MUST NOT його обчислювати. Legacy-файл `version: 2` без `spend.costUsdTotal` (архіви до появи ключа) SHALL читатись як валідний: default-merge дає `null`, наступний звичайний запис перераховує.
### Requirement: Nullable cache-ключі cacheReadTokens і cacheCreationTokens

Запис сесії, рядки `byModel`, `phases.*`, `spend`, `spendByPlatform.*` і `spendByModel[]` SHALL містити `cacheReadTokens` і `cacheCreationTokens` (число або `null`). Ключі є адитивними: `inputTokens` і далі включає cache-токени за семантикою кожного адаптера (вимога «Три read-only адаптери»), а cache-ключі лише кажуть, яка частина входу прочитана з кешу / записана в кеш. Source-запис адаптера SHALL нести `cacheReadTokens` (Claude `cache_read_input_tokens`, Cursor `cacheReadTokens`, Amp

#### Scenario: Claude cache split доходить до всіх рівнів

- **GIVEN** jsonl-рядок Claude з `input_tokens: 100`, `cache_read_input_tokens: 800`, `cache_creation_input_tokens: 100`, `output_tokens: 5`
- **WHEN** виконується `handoff <name> --collect`
- **THEN** `sessions[0].inputTokens` дорівнює `1000`, `cacheReadTokens` — `800`, `cacheCreationTokens` — `100`
- **AND** ті самі `800` / `100` є на `sessions[0].byModel[0]`, `phases.spec`, `spend`, `spendByPlatform.claude` і `spendByModel[0]`
- **AND** `spendByPlatform.cursor.cacheReadTokens` є `null`
- **AND** `version` дорівнює `2`

#### Scenario: Legacy-сесія без cache-ключів лишається null-honest

- **GIVEN** `metrics.json` із сесією без ключів `cacheReadTokens` / `cacheCreationTokens`
- **WHEN** виконується наступний persist
- **THEN** `spend.cacheReadTokens` є `null` для цієї сесії і не дорівнює `0`

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** — з `amp threads usage`) і `cacheCreationTokens` (Claude `cache_creation_input_tokens`, Cursor `cacheWriteTokens`), лише коли значення є числом. На сесії `cacheReadTokens` SHALL братись із thread-level Amp usage, коли воно є, інакше з суми source-записів; `cacheCreationTokens` — із суми source-записів; leftover-перерахунок SHALL брати значення з `byModel`, коли там є число. Відсутні ключі в legacy-файлі SHALL читатись як `null` і MUST NOT ставати `0`. Схема лишається `version: 2`; `--migrate` MUST NOT обчислювати cache-ключі.
### Requirement: Інваріанти правдоподібності — попередження на запис, не блокування

`bin/agent-orchestrator.js` SHALL експортувати `metricsSessionInvariantIssues(session, metrics)` і `metricsLedgerInvariantIssues(metrics)`, які повертають масив рядків-порушень: `version` дорівнює `2`; `session.role` є канонічним токеном (вимога «Канонічна Closed role у metrics.json»); `durationMs` ≤ 24 год; `startedAt` ≥ `createdAt − 12 год` (propose-чат легітимно стартує до створення каталогу change-у, тож межа у хвилинах неприпустима); `endedAt` ≤ `archivedAt`, коли `archivedAt` є;

#### Scenario: Хибний --started-at дає попередження і notes, exit 0

- **GIVEN** persist із `--started-at` на 10 днів раніше `createdAt`
- **WHEN** виконується `handoff <name> --started-at <iso>`
- **THEN** exit code дорівнює 0, stdout містить лише prompt
- **AND** stderr містить `metrics: warning: durationMs … exceeds 24h` і `metrics: warning: startedAt … is more than 12h before createdAt`
- **AND** `sessions[last].notes` містить обидва рядки, а `sessions[last].startedAt` дорівнює переданому значенню

#### Scenario: Сесія без порушень не має notes

- **GIVEN** persist після `--restore` тієї самої доби з канонічною роллю
- **WHEN** записується сесія
- **THEN** stderr не містить `metrics: warning:`
- **AND** запис сесії не має ключа `notes`

#### Scenario: Archive попереджає, але не падає

- **GIVEN** `metrics.json` зі старою сесією `spendSource: "adapter"` без `sourceIds` і токенів
- **WHEN** виконується `archive <name>`
- **THEN** stderr містить `metrics: warning: sessions[0]: spendSource "adapter" without sourceIds and without tokens`
- **AND** exit code дорівнює 0 і `archivedAt` встановлено

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** `spendSource: "adapter"` ⇒ `sourceIds.length > 0` або хоча б одне з `inputTokens` / `outputTokens` / `totalTokens` не `null`; `costUsdTotal` сесії і `spend.costUsdTotal` узгоджені з вимогою «Поле costUsdTotal у сесіях і агрегатах». Відсутні поля (`durationMs: null`, `archivedAt: null`) MUST NOT вважатись порушенням.
- **AND** `metricsRecordSessionEnd` і `metricsFinalizeArchive` SHALL викликати ту саму функцію для щойно записаної сесії: кожне порушення (крім перевірки `costUsdTotal`, що виконується після recompute на рівні леджера) SHALL друкуватись у stderr як `metrics: warning: <issue>` і дописуватись у `session.notes[]`; archive SHALL додатково друкувати порушення всього фінального файла. Сирі значення MUST NOT клампитись. Попередження MUST NOT робити persist, archive, `metrics --collect` чи gate-check non-zero, MUST NOT блокувати запис у `openspec/changes/archive/` і MUST NOT потрапляти в stdout persist (prompt лишається єдиним вмістом stdout). Сесія без порушень MUST NOT отримувати ключ `notes`.
### Requirement: Contract-тест над архівними metrics.json

Тест-набір kit-а SHALL містити contract-тест, який для кожного `openspec/changes/archive/*/metrics.json` із `createdAt ≥ KIT_METRICS_CONTRACT_SINCE` (`2026-09-25T00:00:00.000Z`) імпортує `metricsLedgerInvariantIssues` з `bin/agent-orchestrator.js` і вимагає порожній масив. Архіви зі старішим `createdAt` SHALL виключатись за датою і MUST NOT переписуватись (рішення «historical archives are not migrated»); тест SHALL також перевіряти,

#### Scenario: Новий архів порушує інваріант

- **GIVEN** архів із `createdAt` після `KIT_METRICS_CONTRACT_SINCE`, де одна сесія має `durationMs` > 24 год
- **WHEN** виконується `npm test`
- **THEN** contract-тест падає з назвою каталогу і текстом порушення

#### Scenario: Історичний архів виключено

- **GIVEN** архів `2026-09-07-fix-metrics-dedup-window-compact-schema` з рядком `durationMs` 5 913 634 789
- **WHEN** виконується `npm test`
- **THEN** contract-тест не падає через цей архів
- **AND** файл архіву не змінений

#### Scenario: Решта норми

- **WHEN** застосовується ця вимога
- **THEN** що принаймні один архів у вікні існує і що історичний архів усе ще містить порушення — доказ, що його не чіпали.
### Requirement: Notes адаптерів друкуються в stderr

`runCollectSpend` SHALL друкувати кожен елемент `collected.notes[]` у stderr як `metrics: <note>` на всіх collect-шляхах (persist, archive, leftover, `metrics --collect`). Виняток `collectSpend` MUST NOT ковтатись у `notes: []`: результат SHALL містити нотатку `collect: adapters failed: <message>`, яка так само друкується, а CLI продовжує без падіння. Stdout persist MUST NOT містити ці рядки.

#### Scenario: Відсутній cursor-usage.jsonl видно в stderr

- **GIVEN** `pending.platform` є `cursor` і файла `.agents/spend/cursor-usage.jsonl` немає
- **WHEN** виконується `handoff <name>`
- **THEN** stderr містить `metrics: cursor: usage file missing`
- **AND** stdout містить prompt і не містить `usage file missing`
- **AND** exit code дорівнює 0

### Requirement: Рядок cache hit у зводці

`renderMetricsSummary` (спільна для `metrics <name>` і `archive`) SHALL після рядка `cost:` друкувати `cache hit: N% (R cache-read of I input tokens)`, де `R = spend.cacheReadTokens`, `I = spend.inputTokens`, `N = R / I × 100` з одним знаком після коми, обрізано до 100; коли `I` є `null` або `0` — `cache hit: R cache-read tokens`. Рядок MUST NOT друкуватись, коли `spend.cacheReadTokens` є `null`.

#### Scenario: Зводка показує частку cache

- **GIVEN** `spend.inputTokens` дорівнює `1000`, `spend.cacheReadTokens` — `800`
- **WHEN** виконується `metrics <name>`
- **THEN** stdout містить рядок `cache hit: 80.0% (800 cache-read of 1000 input tokens)`

#### Scenario: Без cache-даних рядка немає

- **GIVEN** `spend.cacheReadTokens` є `null`
- **WHEN** виконується `metrics <name>`
- **THEN** stdout не містить рядка, що починається з `cache hit:`

### Requirement: Ставки Claude Opus 5.5 і fallback cache-read

`bin/claude-cost-estimate.js` SHALL містити ставку `claude-opus-5-5` `{ input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 }` ($/M), яка перемагає префікс `claude-opus` як довший. Для моделі без відомої ставки estimator SHALL рахувати input і cache-write за $3/M, cache-read за $0.3/M (0.1× input, як у всіх опублікованих ставках) і output за $15/M з `costSource: "api-estimate-fallback"`. `ratesForModel` SHALL експортуватись.

#### Scenario: Opus 5.5 не отримує ставки Opus 5

- **GIVEN** jsonl-рядок Claude з `model: "claude-opus-5-5"`, `input_tokens: 100`, `cache_read_input_tokens: 800`, `cache_creation_input_tokens: 100`, `output_tokens: 5`
- **WHEN** виконується persist із collect
- **THEN** `session.costUsdEstimated` дорівнює `0.0012`
- **AND** `session.byModel[0].costSource` є `api-estimate`

#### Scenario: Невідома модель рахує cache-read дешевше

- **GIVEN** `estimateClaudeCostUsd({ model: 'gpt-6-astra', cacheReadTokens: 1000000 })`
- **WHEN** обчислюється оцінка
- **THEN** результат дорівнює `0.3`
- **AND** `estimateClaudeCostUsd({ model: 'gpt-6-astra', inputTokens: 1000000, outputTokens: 10000 })` і далі дорівнює `3.15`

### Requirement: Legacy `## Metrics` section in handoff.md is ignored

Persist and archive SHALL NOT read the `## Metrics` section of `handoff.md` for any session field (`model`, `platform`, tokens, `costUsd`, `ampCredits`, `spendSource`), and the CLI SHALL NOT write it. A `handoff.md` that still has the section (a 13-section file from an older kit) MUST parse as before: persist and archive exit 0, print no warning about it, and drop it when they rewrite the file.

#### Scenario: Legacy values are ignored

- **GIVEN** a `handoff.md` with all required sections and a `## Metrics` section with `platform: cursor`, `model: claude-opus-5`, `input_tokens: 128000`, `output_tokens: 9400`, `cost_usd: 1.25`, `spend_source: self-report`
- **AND** no spend flags, no `--model`, no `AOK_MODEL` and no adapter data
- **WHEN** persist runs
- **THEN** the exit code is 0 and stdout is the next-thread prompt
- **AND** the new session has `model: null`, `platform: null`, null token and cost fields and `spendSource: unreported`
- **AND** stderr does not mention `## Metrics`

#### Scenario: An invalid legacy platform is silent

- **GIVEN** a legacy `## Metrics` section with `platform: chatgpt`
- **WHEN** persist runs
- **THEN** the exit code is 0 and `sessions[0].platform` is `null`
- **AND** stderr does not mention `chatgpt` or `invalid platform`

#### Scenario: The rewritten handoff has no Metrics section

- **GIVEN** a `handoff.md` with a legacy `## Metrics` section
- **WHEN** persist runs
- **THEN** `handoff.md` contains no `## Metrics` heading
- **AND** it keeps its other sections and the `## Prompt` section

#### Scenario: Archive ignores a legacy section

- **GIVEN** the change's `handoff.md` has a legacy `## Metrics` section with `platform: amp`, `model: claude-fable-5` and `input_tokens: 4000`
- **WHEN** `archive <name>` runs without `--model`, `--platform` or spend flags
- **THEN** the `Archiver` session has `model: null` and `inputTokens: null`
- **AND** the archived `handoff.md` contains no `## Metrics` heading

### Requirement: Restore names only --platform when the client is unknown

When `handoff <name> --restore` cannot resolve the session client, the client label it prints SHALL be `unknown — pass --platform` and MUST NOT mention `## Metrics`.

#### Scenario: The restore hint has no Metrics reference

- **GIVEN** no `--platform`, no `AOK_PLATFORM` and no Amp, Cursor or Claude host signal
- **WHEN** `handoff <name> --restore` runs
- **THEN** stdout contains `unknown — pass --platform`
- **AND** stdout does not contain `fill ## Metrics`

### Requirement: Codex rollout spend is one cumulative record
`collectCodex` SHALL read `rollout-*.jsonl` under `CODEX_HOME/sessions` when `CODEX_HOME` is set, otherwise under `HOME/.codex/sessions`. A file matches only when `session_meta.payload.cwd` equals the collect cwd. It SHALL emit one source per thread: id `payload.id` of the first `session_meta` row, group `session_id`, model the latest `turn_context.payload.model`, tokens from the last `token_count` event's `payload.info.total_token_usage`. Repeat `last_token_usage` snapshots MUST NOT be summed.

#### Scenario: Cumulative total is not the sum of snapshots
- **GIVEN** one matching rollout whose last `token_count` event has `total_token_usage.input_tokens` 100 and an earlier event repeats a snapshot
- **WHEN** collect runs
- **THEN** `inputTokens` is 100
- **AND** the repeated snapshot is not added a second time

#### Scenario: A different cwd is ignored
- **GIVEN** a rollout whose `session_meta.payload.cwd` is another directory
- **WHEN** collect runs
- **THEN** neither its thread id nor its `session_id` is in `sourceIds`

#### Scenario: Threads of one session are separate sources
- **GIVEN** two matching rollouts with `session_id` `S`, one with `payload.id` `S` and one with `payload.id` `C`
- **WHEN** collect runs
- **THEN** two sources are emitted with ids `S` and `C`
- **AND** both carry the group `S`

#### Scenario: A forked child keeps the id of its first metadata row
- **GIVEN** a rollout whose first `session_meta` row has `payload.id` `C` and whose second `session_meta` row has `payload.id` `S`
- **WHEN** collect runs
- **THEN** the source id is `C`

### Requirement: Codex token fields map into the spend record
On that cumulative object, `cached_input_tokens` SHALL map to `cacheReadTokens` and `output_tokens` SHALL map to `outputTokens`. `reasoning_output_tokens` MUST NOT be added on top of `output_tokens`. `source` SHALL be `codex-rollout`. A missing directory SHALL yield no rows and a note, and the command SHALL exit 0. The adapter MUST be read-only and offline. Tests MUST NOT read the developer `~/.codex`.

#### Scenario: Missing sessions yield no rows
- **GIVEN** `HOME` is a temp directory with no `.codex/sessions`
- **WHEN** Codex collect runs
- **THEN** the codex bucket receives no adapter rows
- **AND** the command exits 0

#### Scenario: Reasoning tokens stay inside output
- **GIVEN** the cumulative object has `cached_input_tokens` 40, `output_tokens` 10, and `reasoning_output_tokens` 3
- **WHEN** collect runs
- **THEN** `cacheReadTokens` is 40 and `outputTokens` is 10
- **AND** `outputTokens` is not 13
- **AND** `source` is `codex-rollout`

### Requirement: Codex rollout window and cumulative upgrade
A rollout enters the persist, archive, or leftover window only when the top-level `timestamp` of its last `token_count` event is inside that window. The kit MUST NOT add a third window. Source `at` SHALL be that timestamp. A missing timestamp excludes the file. A thread id with no stored base and no legacy `session_id` base SHALL record its full total. A stored thread id SHALL add only the growth of its own `totalTokens`. Cursor, Claude, and Amp dedup MUST stay unchanged.

#### Scenario: A token_count timestamp outside the window is excluded
- **GIVEN** a rollout whose cwd matches and whose last `token_count` `timestamp` is before the persist window
- **WHEN** collect runs for that window
- **THEN** that thread id is not in `sourceIds`

#### Scenario: A second persist adds only the growth
- **GIVEN** an earlier session has `sourceIds` containing thread id `S` and `sourceTotals` for `S` is 100
- **AND** the same rollout now has cumulative `total_tokens` 140 and its last `token_count` `timestamp` is inside the new persist window
- **WHEN** persist runs
- **THEN** the new session records 40 tokens of growth for `S`, not 140
- **AND** `sourceTotals` for `S` on the collecting session is 140
- **AND** `S` appears once in that session's `sourceIds`

#### Scenario: An unchanged cumulative total adds nothing
- **GIVEN** `sourceTotals` for `S` is already 140
- **AND** the rollout's last `token_count` total is still 140 and its timestamp is inside the window
- **WHEN** persist runs
- **THEN** the new session does not add tokens for `S`

#### Scenario: Another thread of the same session does not hide the growth
- **GIVEN** thread `S` has a stored base 100 and thread `C` of the same `session_id` has a stored base 40
- **AND** only the rollout of `C` has a new `token_count` event inside the window, with total 70
- **WHEN** persist runs
- **THEN** the new session records 30 tokens for `C`
- **AND** `sourceTotals` on that session is `{ C: 70 }`

### Requirement: OpenAI token estimates are costUsdEstimated only
`bin/openai-cost-estimate.js` SHALL map known model ids to static USD-per-million rates for input, cached input, and output, with no network lookup and no new npm dependency. The result SHALL be `costUsdEstimated` only, with `costSource` `api-estimate` or `api-estimate-fallback` for an unknown model. `costUsd` MUST stay null when the rollout has no billed amount. Cached input MUST use the cached rate, not the full input rate.

#### Scenario: Cached input uses the cached rate
- **GIVEN** a model id that is present in the static table
- **WHEN** the estimate runs for 1000000 cached input tokens and, separately, for 1000000 uncached input tokens
- **THEN** the cached estimate equals that row's cached per-million rate
- **AND** the uncached estimate equals that row's input per-million rate
- **AND** the estimator does not set `costUsd`

#### Scenario: An unknown model uses the fallback source
- **WHEN** the model id is not in the table
- **THEN** `costSource` is `api-estimate-fallback`
- **AND** `costUsdEstimated` is computed from the fallback rates

#### Scenario: Combined input subtracts cached tokens before the input rate
- **GIVEN** a model id that is present in the static table
- **AND** `input_tokens` is 1000000 and `cached_input_tokens` is 400000
- **WHEN** the estimate runs
- **THEN** 600000 tokens are charged at that row's input per-million rate
- **AND** 400000 tokens are charged at that row's cached per-million rate
- **AND** the result is not 1000000 times the input per-million rate

### Requirement: Спільний приріст Codex між змінами

Для одного проєкту Factory SHALL рахувати кожен потік Codex від найбільшого вже записаного total цього потоку серед активних і архівних змін за всіма шляхами збору, включно з паралельними CLI зі спільним блокуванням. Автономний Cursor hook поза цією гарантією. Перший знімок потоку в сесії без старої бази дає повний внесок. Повтор чи спад MUST NOT зменшувати базу або додавати витрати.

#### Scenario: Перехід між процесами

- **WHEN** A записує 100, B в іншому процесі збирає 140 і потім знову 140
- **THEN** внески становлять 100, 40, 0, перша сесія B має sourceTotals 140 і byModel на 40, остання лишається unreported

#### Scenario: Спад після архівації

- **WHEN** A перенесено в archive з Codex sourceTotals 100 без компонентів, а B бачить rollout без payload.id із 90 і потім 140
- **THEN** B додає лише 40 зі значеннями невідомих компонентів null, файл A незмінний

#### Scenario: Незалежні джерела

- **WHEN** новий Codex id вперше має 140, хоча інше джерело вже має 100
- **THEN** новий id додає 140

#### Scenario: Перехід між змінами з потоками

- **WHEN** A записує батька S на 100 і дитину C на 40, а B в іншому процесі бачить S на 100 та C на 70 і потім повторює збір
- **THEN** B додає 30 лише для C із sourceTotals { C: 70 }, повтор лишається unreported, разом у журналах 170

#### Scenario: Спад потоку через межу переходу

- **WHEN** стара база S дорівнює 100, rollout потоку S з payload.id містить подію 100 та пізнішу подію 90, а далі лічильник зростає до 140
- **THEN** перший збір нічого не додає й записує базу 100, другий додає 40

### Requirement: Компоненти приросту Codex

Для додатного приросту Factory SHALL окремо віднімати input, output та cached input, зберігати відомі нулі й повертати null для відсутньої чи спадної пари окремого компонента. База іншого або невідомого потоку вважається відсутньою парою. Оцінку USD SHALL обчислювати з доступних компонентів приросту за чинними тарифами, без пропорційного масштабування та без запису в billed USD.

#### Scenario: Незмінний вихід

- **WHEN** input/output/cache змінюються з 80/20/10 на 120/20/40
- **THEN** внесок сесії та моделі становить 40/0/30, оцінка враховує 30 кешованих і 10 звичайних вхідних токенів

#### Scenario: Повтор дозбору

- **WHEN** пізня подія 120/20 двічі оброблена для закритої сесії з 80/20
- **THEN** сесія й модель разом з початковим внеском показують 120/20, підсумок зміни дорівнює 140

#### Scenario: Внесок переходу зі старої бази

- **WHEN** стара точка S має 80/20 і total 100, а потік S без власної бази показує 120/20 і total 140
- **THEN** внесок має total 40 і компоненти null, точка потоку зберігає 120/20, наступний приріст до 128/22 дає 8/2

### Requirement: Невизначене авторство спільної події Codex

Коли різні зміни збирають одну останню подію потоку Codex з однаковими id потоку, timestamp і total, Factory SHALL зберігати ознаку невідомого власника за зміною та роллю й повідомляти про неї при зборі повтору та читанні metrics обох змін через stderr. Прийнята точка з нульовим приростом MUST NOT давати такої ознаки. Читання MUST NOT змінювати файли чи формат stdout.

#### Scenario: Паралельні читачі

- **WHEN** після 100 дві зміни одночасно збирають той самий знімок 140
- **THEN** незалежно від порядку разом додано 40, diagnostics обох змін вказують спільний приріст 40 та невідомі зміну і роль

#### Scenario: Інший час повтору

- **WHEN** інша зміна бачить такий самий total з новим timestamp
- **THEN** немає нового внеску або нового попередження про спільну подію

#### Scenario: Спільна подія одного з потоків

- **WHEN** A зарахувала приріст 30 дитини C сесії S, а B збирає ту саму подію C разом із власним приростом 20 батька S
- **THEN** B додає лише 20, її codexOverlaps містить один запис з id C, sessionId S та приростом 30

#### Scenario: Нульова точка переходу

- **WHEN** A записала для потоку точку переходу з нульовим приростом, а B збирає ту саму подію цього потоку
- **THEN** B нічого не додає, не записує codexOverlaps і не попереджає про спільний приріст

### Requirement: Діагностика розбіжності сесії та моделей

Команда metrics SHALL повідомляти у stderr роль, spendSource і обидві суми при розходженні відомого session.totalTokens з повністю відомою сумою непорожніх byModel без зміни чисел або відмови команди.

#### Scenario: Явний підсумок Spec Reviewer

- **WHEN** handoff Spec Reviewer має --total-tokens 7 та модельний внесок 100, після чого запущено metrics --json
- **THEN** stderr показує Spec Reviewer, flag, 7 і 100, JSON зберігає spend 7 та spendByModel 100

#### Scenario: Неповні дані

- **WHEN** хоча б один модельний totalTokens невідомий
- **THEN** попередження про розходження сум для цієї сесії немає

### Requirement: Серіалізація записів CLI

CLI, що змінюють metrics, SHALL брати спільне блокування до запису й утримувати його до завершення записів, включно з підготовкою archive, переміщенням та обов’язковою фіналізацією. Після обмеженого очікування без захоплення команда MUST завершитися ненульовим кодом до запису чи переміщення й запропонувати повтор у stderr.

#### Scenario: Зайняте блокування

- **WHEN** інший CLI утримує блокування довше за межу очікування persist або archive
- **THEN** команда відхилена без змін файлів, після звільнення повтор тієї самої команди записує сесію один раз

#### Scenario: Переміщення під блокуванням

- **WHEN** archive успішно переміщує каталог
- **THEN** до звільнення блокування архівний журнал має archivedAt, pending null та сесію Archiver

### Requirement: Доказ платформи старого джерела

Для старих sourceTotals без явної відмітки Codex Factory SHALL визнавати базу за суто Codex рядками byModel або, якщо рядків немає, за session.platform codex. Змішані чи неповні рядки MUST давати попередження для відповідного неоднозначного id та пропуск цієї бази. Чужа платформа MUST NOT блокувати Codex за збігом id.

#### Scenario: Однаковий id

- **WHEN** наявний лише Cursor id S з 200 або змішана сесія Codex та Amp з S на 200 без явної відмітки Codex
- **THEN** перша подія Codex S на 100 додає 100, для змішаної сесії stderr повідомляє про невизначеність

### Requirement: Пріоритет Amp при змішаному зборі

Factory SHALL просувати базу Codex лише разом із записаним внеском byModel або як нульову базу переходу потоку зі старої бази. Якщо свіжі підсумки Amp usage мають пріоритет або таблиця Amp замінює byModel, CLI MUST відкласти вхідний Codex без запису його id, sourceTotals, sourceSessions чи прогресу.

#### Scenario: Окремий повтор після Amp

- **WHEN** змішаний збір отримав пріоритетні Amp usage та новий Codex S на 100, далі окремий Codex persist двічі бачить S у вікні
- **THEN** перша сесія зберігає підсумки й моделі Amp, наступні додають 100 і 0 відповідно

#### Scenario: Відкладені потоки

- **WHEN** змішаний збір із пріоритетними Amp usage бачить батька S на 100 і дитину C на 40, далі окремий Codex persist двічі бачить обидва потоки
- **THEN** після змішаного збору журнал не має codexProgress і ключів S чи C, наступні сесії додають 140 і 0

### Requirement: Потоки однієї сесії Codex додаються

Factory SHALL зараховувати додатний приріст кожного потоку Codex окремо й додавати внески потоків однієї сесії. Компоненти сесії та рядків byModel SHALL бути сумами приростів окремих потоків і MUST NOT обчислюватися як різниця лічильників різних потоків. Сесія metrics SHALL зберігати session_id кожного потокового джерела в полі sourceSessions.

#### Scenario: Три потоки

- **WHEN** потоки shared, child-a і child-b однієї сесії мають вхід/вихід/кеш/total 31000/20/7750/31020, 10000000/3/2500000/10000003 і 100000000/5/25000000/100000005
- **THEN** сесія має 110031000/28/27507750/110031028, sourceTotals містить три окремі лічильники, sourceSessions вказує shared для кожного

#### Scenario: Росте лише дитина

- **WHEN** після збору батька 100 і дитини 40 у другому вікні подію має лише дитина з лічильником 70 і входом/виходом 55/15 проти 30/10
- **THEN** нова сесія має 30 з компонентами 25/5, підсумок зміни 170

#### Scenario: Ростуть батько і дитина

- **WHEN** після 100 і 40 батько має 120, дитина 70
- **THEN** нова сесія має 50, наступний повтор збору нічого не додає

#### Scenario: Розгалужена дитина

- **WHEN** батько має 7000/7/1750/7007, а розгалужена дитина з другим рядком метаданих батька має 10000000/3/2500000/10000003
- **THEN** сесія має 10007000/10/2501750/10007010

### Requirement: Перехід зі старої бази session_id

Для потоку без власної бази в сесії зі старою базою L Factory SHALL зарахувати повний лічильник, лише якщо потік не кореневий і створений пізніше часу останнього старого знімка. Інакше внесок MUST дорівнювати max(0, лічильник − L) з компонентами null, а базою потоку SHALL стати більше з лічильника та найбільшого total його rollout, навіть за нульового внеску. Stderr SHALL назвати потік, L, лічильник і внесок.

#### Scenario: Найбільший потік батьківський

- **WHEN** стара точка S має 100, батько S показує 140, дитина C1, створена до старого знімка, показує 50, дитина C2, створена після нього, показує 25
- **THEN** внески становлять 40 без компонентів, 0 і 25, разом 65, точки S і C1 мають legacyBase 100

#### Scenario: Зростання після переходу

- **WHEN** після попереднього сценарію S зростає до 150, а C1 до 60
- **THEN** внески становлять 10 і 10 з відомими компонентами

#### Scenario: Найбільший потік дочірній

- **WHEN** стара точка S на 100 походить від дитини C, батько S показує 45, C повторює 100, а далі вони зростають до 60 і 130
- **THEN** перший збір нічого не додає й записує бази 45 і 100, другий додає 15 і 30, повторного обліку 100 немає

#### Scenario: Час старого знімка невідомий

- **WHEN** стара база S на 100 є лише в sourceTotals без часу, батько показує 140, нова дитина 25
- **THEN** внески становлять 40 і 0, дитина отримує базу 25

#### Scenario: Кореневий потік не вважається новим

- **WHEN** стара точка S має 100 з часом T, а перший рядок метаданих кореневого потоку S має пізніший час і лічильник 140
- **THEN** внесок становить 40, а не 140

#### Scenario: Нульова база після дозбору

- **WHEN** metrics --collect уперше бачить потік 45 у сесії зі старою базою 100, а наступний persist бачить 60
- **THEN** дозбір зберігає точку потоку без внеску, persist додає 15

### Requirement: Стара база сесії зберігається після переходу

Точка потоку, що пройшов перехід, SHALL зберігати legacyBase у кожному наступному записі цього потоку. Стара база сесії SHALL бути найбільшим значенням серед старих точок, старих ключів sourceTotals і legacyBase потокових точок із цим sessionId. Позначення ключа в sourceSessions MUST NOT зменшувати стару базу сесії.

#### Scenario: Старий ключ оновлено дозбором

- **WHEN** остання сесія має лише старий sourceTotals { S: 100 }, що походить від дитини C, дозбір приєднує до неї кореневий потік S на 140, а пізніший збір бачить C на 130
- **THEN** дозбір додає 40 і позначає S у sourceSessions, C додає 30, а не 130

#### Scenario: Наступний запис потоку

- **WHEN** після переходу з legacyBase 100 потік S зростає зі 140 до 150 у тій самій або іншій зміні
- **THEN** нова точка S має delta 10 і legacyBase 100

### Requirement: Rollout Codex без ідентифікатора потоку

Rollout без непорожнього payload.id у першому session_meta SHALL мати ключ session_id і рахуватися від найбільшої бази цього ключа серед старих і потокових записів. Rollout без session_id MUST лишатися поза збором. Кілька файлів з однаковим ключем в одному зборі SHALL давати одне джерело з найбільшим total і примітку про дублікат у stderr.

#### Scenario: Старий вигляд rollout

- **WHEN** rollout має лише session_id L1, стара база L1 дорівнює 100, а лічильник 140
- **THEN** внесок становить 40, sourceTotals має ключ L1, sourceSessions не має запису для L1

#### Scenario: Дублікат потоку

- **WHEN** два файли мають payload.id C з лічильниками 40 і 70
- **THEN** зараховано 70 один раз, stderr містить примітку про дублікат потоку C

### Requirement: Старі записи Codex не переписуються

Потоковий облік SHALL лишати версію metrics 2 і лише додавати поля: sessionId та legacyBase у точках codexProgress, sessionId у codexOverlaps, sourceSessions у сесії. Factory MUST NOT змінювати або перераховувати архівні журнали та старі точки codexProgress без sessionId, зокрема в журналі поточної зміни.

#### Scenario: Архів незмінний

- **WHEN** зміна B переходить зі старої бази, записаної в архівному журналі A
- **THEN** файл A побайтно незмінний, журнал B має поле version зі значенням 2

#### Scenario: Стара й потокова точки поруч

- **WHEN** журнал зміни має стару точку з id S, а новий збір записує батьківський потік S
- **THEN** codexProgress містить обидві точки, стара без sessionId збережена дослівно

### Requirement: Рядок Claude зараховується одному реєстру проєкту
Collect Claude SHALL пропускати рядок, чий `message.id` є в `sourceIds` або в ключах `sourceTotals` будь-якої сесії будь-якого `metrics.json` під `openspec/changes/` та `openspec/changes/archive/` цієї копії проєкту, а не лише поточної зміни. Рядок MUST належати реєстру, що записав його першим. Вікна збору та їхній грейс 120 с не змінюються.

#### Scenario: Грейс наступної зміни
- **WHEN** зміна a записала m1 о 10:09:45, а зміна b збирає з `--started-at` 10:11:00 і грейсом 120 с
- **THEN** m1 є лише в реєстрі a, сесія b порожня зі `spendSource` unreported, сума реєстрів дорівнює w(1)

#### Scenario: Архівований сусід
- **WHEN** archive зміни b записав m2 в Archiver, а потім handoff зміни a бачить m1 і m2 у своєму вікні
- **THEN** a отримує лише m1, а m2 лишається в архівному реєстрі b

#### Scenario: Послідовні архіви
- **WHEN** п'ять змін архівують із інтервалами 3, 4, 24 і 89 с над транскриптом із m1, m2, m3 в останні 120 с
- **THEN** перший архів у часі отримує m1, m2, m3 (7 776), решта Archiver порожні, незалежно від імен змін

#### Scenario: Дозбір попередньої сесії
- **WHEN** рядок у leftover-вікні сесії a уже записаний зміною b
- **THEN** leftover не додає його до a

#### Scenario: Backfill
- **WHEN** `metrics a --collect` бачить m1, m2 вільними, а m3 уже в реєстрі b
- **THEN** друкується `collect: 2 new source(s) on last session`, a містить m1 і m2

### Requirement: Зростання id Claude не зараховується повторно
Коли id Claude уже є в реєстрі проєкту, а транскрипт тепер має для нього більший total, collect MUST NOT зараховувати ні рядок, ні приріст жодній зміні й MUST NOT переписувати `sourceTotals` чи інше поле існуючого реєстру.

#### Scenario: Зростання між змінами
- **WHEN** зміна a записала m1 із w(1), потім у транскрипті з'явився m1 з w(4), і handoff зміни b бачить його у вікні
- **THEN** b не зараховує m1, файл `metrics.json` зміни a побайтно той самий, сума реєстрів 1 111

### Requirement: Нечитний реєстр зупиняє збір Claude
Коли `metrics.json` будь-якої зміни проєкту існує, але його не можна прочитати як реєстр із масивом `sessions`, collect MUST не зараховувати рядки Claude в цьому запуску й друкувати в stderr каталог цього реєстру. Каталог без `metrics.json` MUST NOT зупиняти збір. Інші платформи збираються як раніше, а команда не завершується помилкою через це.

#### Scenario: Пошкоджений сусід
- **WHEN** `openspec/changes/broken/metrics.json` містить недійсний JSON і зміна a робить handoff з m1 у вікні
- **THEN** код виходу 0, сесія a порожня зі `spendSource` unreported, stderr містить `claude: skipped` і `broken`

#### Scenario: Ремонт і повтор
- **WHEN** реєстр `broken` виправлено й виконано `metrics a --collect`
- **THEN** друкується `collect: 1 new source(s) on last session`, m1 є в сесії a

#### Scenario: Каталог без реєстру
- **WHEN** у `openspec/changes/` є каталог без `metrics.json`
- **THEN** збір Claude працює, примітки про зупинку немає

### Requirement: Набір id Claude будується під блокуванням metrics
Набір id реєстрів проєкту SHALL будуватись усередині `withMetricsLock` у тому самому виклику `runCollectSpend`, що й збір, для persist, archive, leftover і `metrics --collect`, і блокування MUST триматись до запису реєстру, тож другий CLI бачить реєстр першого.

#### Scenario: Очікування блокування
- **WHEN** блокування утримується, поки інший процес записує реєстр зміни a з m1, а handoff зміни b чекає, потім блокування звільнено
- **THEN** b не зараховує m1, код виходу 0

### Requirement: Діагностика пропущених рядків Claude
Коли collect пропускає рядок Claude, що лежить у вікні та cwd, бо його вже облікувала інша зміна, stderr MUST містити примітку `metrics: claude: N row(s) already counted by another change, skipped`, де N — кількість різних id. Нових полів у `metrics.json` MUST NOT з'являтись.

#### Scenario: Один пропущений рядок
- **WHEN** b пропускає m1, облікований у a
- **THEN** stderr b містить `claude: 1 row(s) already counted by another change, skipped`, а ключі сесії b ті самі, що й раніше

#### Scenario: Власний реєстр мовчить
- **WHEN** друга сесія тієї ж зміни бачить рядок, що вже є в її реєстрі
- **THEN** примітки немає

### Requirement: Реєстри, записані до виправлення, не змінюються
Виправлення MUST NOT переписувати, переміщувати чи доповнювати наявні `metrics.json` і MUST NOT змінювати версію реєстру. Id реєстру, записаного до виправлення, у тому числі повторений у кількох реєстрах, MUST NOT зараховуватись знову новим збором.

#### Scenario: Стара доба з повторами
- **WHEN** два архівні реєстри мають Archiver із m1 і m2, а транскрипт має m1, m2, m3 у вікні нової зміни
- **THEN** нова зміна отримує лише m3 (4 443), а обидва архівні файли побайтно ті самі

### Requirement: Інші платформи не підпорядковуються набору Claude
Набір id реєстрів проєкту SHALL застосовуватись лише до рядків Claude. Рядки Cursor, Amp і Codex, чий id збігається з id з набору, MUST зараховуватись за власними правилами.

#### Scenario: Cursor-рядок із чужим id
- **WHEN** набір містить `msg-1`, а в вікні є рядок Claude `msg-1` і рядок Cursor `msg-1`
- **THEN** рядок Claude пропущено, а рядок Cursor зараховано

### Requirement: Ознаки ненадійності історичних сум у metrics

При перегляді `metrics` CLI SHALL розглядати лише compact v2 з непорожньою назвою зміни й сесіями `adapter` без `sources`. Для Codex і Claude джерела SHALL бути об’єднанням непорожніх рядків `sourceIds` і непорожніх ключів `sourceTotals` з невід’ємними безпечними цілими значеннями. Платформу MUST однозначно підтверджувати всі рядки `byModel` без конфлікту з `session.platform`, за відсутності або порожнього масиву достатньо `session.platform`.

#### Scenario: Старий формат Codex серед потоків
- **WHEN** у вибраній сесії Codex для одного джерела є непорожній рядок у `sourceSessions`, а для другого ключ відсутній або словника немає в іншій сесії з таким джерелом
- **THEN** є примітка про ризик через формат Codex незалежно від дати, без твердження про доведений повтор

#### Scenario: Немає старого джерела Codex у цілі
- **WHEN** у вибраному реєстрі всі ключі Codex мають потокові записи або є лише `codexProgress`, а старе джерело є в іншому реєстрі
- **THEN** нової примітки Codex немає

#### Scenario: Спільність рядків Claude
- **WHEN** вибрана зміна й три інші активні або архівні зміни містять ті самі п’ять джерел Claude, зокрема повтори в різних сесіях і збіги між двома формами зберігання
- **THEN** для кожної з чотирьох є примітка Claude про 5 різних спільних рядків без визначення власника
- **AND** п’ята зміна без перетину не отримує примітки Claude

#### Scenario: Збіг не доводить спільності Claude
- **WHEN** ключ Claude повторено тільки у тій самій зміні, її архівній копії чи на іншій платформі
- **THEN** примітки Claude немає

#### Scenario: Недостатні відомості
- **WHEN** підставою були б лише v1, `sources[]`, `flag`, невідомі чи суперечливі платформи, змішані або неповні рядки `byModel`, пошкоджені ключі чи хибні типи полів
- **THEN** діагностика пропускає такі дані без падіння й без нових приміток
- **AND** пошкоджений словник `sourceSessions` не є доказом старого формату, пошкоджений запис не позначає відповідний ключ Codex, непорожній словник виключає сесію Claude

### Requirement: Канал і межі історичних приміток

У текстовому режимі `metrics`, `--json` і `--summary-json` CLI SHALL додавати лише у stderr рівно один короткий англомовний рядок на платформу з виявленим ризиком. Рядок MUST містити платформу, `unreliable`, `tokens`, `estimates` та причину без ідентифікаторів, шляхів або назв змін. Діагностика MUST зберігати stdout, код завершення, чинні попередження, суми й файли.

#### Scenario: Обидві ознаки в одному реєстрі
- **WHEN** для зміни зі старими джерелами Codex і спільними рядками Claude переглядають кожен із трьох форматів
- **THEN** у кожному запуску є дві нові примітки, чинні попередження про розбіжності й перетини залишаються, вміст stdout і всіх реєстрів той самий, код завершення 0

### Requirement: Збіг меж дозбору CLI

Для `handoff` і `archive` з `--collect` та без нього дозбір SHALL охоплювати [E, P), якщо є P = `pending.startedAt` і виконується хоча б одна умова — `last.threadId` непорожній або P ≤ C. Інакше вікно — [E, C]. Тут E = `last.endedAt`, C = E + 120 с. Це правило з «Вікно collect, cwd-match і dedup» має пріоритет. У вимогах і сценаріях `archive` та `archive --collect` згадки P як кінця дозбору задають лише межу до застосування обмеження 120 с.

#### Scenario: Пізніший старт без ідентифікатора потоку

- **WHEN** після порожньої сесії Claude без `threadId` наступний persist або archive з P = E + 15 хв бачить нові рядки на E, C та C + 1 мс
- **THEN** закрита сесія отримує лише рядки на E та C

#### Scenario: Дозбір з усіма адаптерами

- **WHEN** `handoff --collect` без `--started-at` або `archive --collect` за E = 10:00 і P = 10:15 бачить нові рядки Claude m5 о 10:02:00.000 і m6 о 10:02:00.001 після сесії без `threadId`
- **THEN** дозбір попередньої сесії включає m5 і виключає m6
- **AND** обидва рядки передують початку вікна поточної сесії о 10:13

#### Scenario: Одночасний старт

- **WHEN** P = C і обидва вікна бачать новий рядок Claude на P
- **THEN** його отримує лише поточна сесія

#### Scenario: Дозбір з ідентифікатором потоку

- **WHEN** за непорожнього `last.threadId` і P = E + 15 хв є допустимі події на C + 1 мс та на P
- **THEN** дозбір попередньої сесії включає першу й виключає другу

#### Scenario: Немає початку наступної сесії

- **WHEN** persist без P бачить нові події на C та на C + 1 мс
- **THEN** незалежно від наявності `threadId` дозбір попередньої сесії включає лише першу

### Requirement: Незалежний збір при відмові в переліку реєстрів

Якщо перелік `openspec/changes` або `openspec/changes/archive` повернув `EACCES`, збір MUST пропустити Claude за неповного набору id і відкласти Codex за неповного власного обходу баз. Кожна платформа MUST зберігати внески, дозволені її правилами за успішного власного обходу. Cursor і Amp не залежать від цих обходів.

#### Scenario: Відмова на обох проходах
- **WHEN** під час `metrics demo --collect --json` обидва обходи отримують відмову на одному з каталогів, а у вікні є придатні рядки всіх чотирьох платформ
- **THEN** Cursor і локальний Amp зараховано, Claude й Codex нічого не додають, ключі та значення Codex у `sourceIds`, `sourceTotals`, `sourceSessions`, рядки Codex у `byModel`, `codexProgress` і `codexOverlaps` незмінні

#### Scenario: Відмова лише під час пошуку баз Codex
- **WHEN** виконується збір лише Codex або після успішного збору Claude, а архів із вищою базою недоступний для Codex
- **THEN** Codex не бере локальну базу й не змінює прогрес, перетини чи внесок своїх джерел, внесок Claude за його наявності збережено

#### Scenario: Відмова лише під час пошуку id Claude
- **WHEN** Claude не може перелічити каталог, а Codex після цього бачить базу 100 в архіві, меншу базу в цілі та лічильник 140
- **THEN** Claude пропущено, Codex додає 40

#### Scenario: Повтор після відновлення доступу
- **WHEN** після відмови на обох проходах двічі запускають дозбір із зайнятим в архіві та новим id Claude і тим самим лічильником 140 за архівної бази 100 та меншої локальної
- **THEN** перший повтор додає лише новий рядок Claude й 40 токенів Codex, другий не додає нічого, архів незмінний

### Requirement: Діагностика відмови в переліку реєстрів

Про `EACCES` під час переліку каталогів реєстрів CLI MUST повідомляти лише у stderr, указуючи код, відносний каталог і наслідок без приватних шляхів, id й тексту винятку. Для пропущеного збору CLI MUST радити відновити доступ і повторити `metrics NAME --collect`.

#### Scenario: Пропуск платформ
- **WHEN** активний каталог або архів недоступний під час обох перевірок збору
- **THEN** stderr містить `claude: skipped`, пояснення відкладеного Codex і пораду щодо повтору, відсутня загальна помилка `collect: adapters failed`

#### Scenario: Інші причини
- **WHEN** перелік повертає `ENOENT`, іншу помилку крім `EACCES` або успішно виявляє окремий пошкоджений реєстр
- **THEN** відсутній каталог пропускається мовчки, інша помилка переліку передається далі, пошкоджений файл як раніше зупиняє лише Claude

### Requirement: Перегляд доступної зміни з неповною історією

При `EACCES` під час переліку реєстрів для перевірки історії `metrics NAME` MUST попереджати про неповну перевірку, зберігати чинні діагностики за доступними даними, код 0 і формат stdout для доступної цілі.

#### Scenario: Відмова лише під час перевірки історії
- **WHEN** обхід не може перелічити `openspec/changes`, а доступна ціль compact v2 містить розбіжність сум, перетин і старе джерело Codex
- **THEN** у stderr є окреме попередження про неповну історію і кожна з трьох приміток рівно раз, нормалізація v1 не є підставою для примітки про старе джерело
- **AND** перегляд без збору в текстовому режимі, `--json` і `--summary-json` не змінює файлів

#### Scenario: Іменований дозбір в обох форматах JSON
- **WHEN** виконують `metrics demo --collect --json` і `metrics demo --collect --summary-json` за повного доступу й за відмови під час переліку реєстрів
- **THEN** кожна команда повертає 0, весь stdout є одним JSON чинної схеми, за неповної історії є окреме попередження у stderr
- **AND** лише текстовий режим `metrics demo --collect` друкує підтвердження дозбору
