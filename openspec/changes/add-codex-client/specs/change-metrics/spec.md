## ADDED Requirements

### Requirement: Codex rollout spend is one cumulative record
`collectCodex` SHALL read `rollout-*.jsonl` under `CODEX_HOME/sessions` when `CODEX_HOME` is set, otherwise under `HOME/.codex/sessions`. A file matches only when `session_meta.payload.cwd` equals the collect cwd. It SHALL emit one source per matching file: id `session_meta.payload.session_id`, model the latest `turn_context.payload.model`, tokens from the last `token_count` event's `payload.info.total_token_usage`. Repeat `last_token_usage` snapshots MUST NOT be summed.

#### Scenario: Cumulative total is not the sum of snapshots
- **GIVEN** one matching rollout whose last `token_count` event has `total_token_usage.input_tokens` 100 and an earlier event repeats a snapshot
- **WHEN** collect runs
- **THEN** `inputTokens` is 100
- **AND** the repeated snapshot is not added a second time

#### Scenario: A different cwd is ignored
- **GIVEN** a rollout whose `session_meta.payload.cwd` is another directory
- **WHEN** collect runs
- **THEN** that `session_id` is not in `sourceIds`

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
A rollout enters the persist, archive, or leftover window only when the top-level `timestamp` of its last `token_count` event is inside that window. The kit MUST NOT add a third window. Source `at` SHALL be that timestamp. A missing timestamp excludes the file. A new `session_id` SHALL record the full cumulative total. An already stored id SHALL add nothing unless `totalTokens` grew, and then only that growth. Cursor, Claude, and Amp dedup MUST stay unchanged.

#### Scenario: A token_count timestamp outside the window is excluded
- **GIVEN** a rollout whose cwd matches and whose last `token_count` `timestamp` is before the persist window
- **WHEN** collect runs for that window
- **THEN** that `session_id` is not in `sourceIds`

#### Scenario: A second persist adds only the growth
- **GIVEN** an earlier session has `sourceIds` containing `S` and `sourceTotals` for `S` is 100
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

## MODIFIED Requirements

### Requirement: Файл metrics.json є git-tracked журналом change-у

Kit SHALL писати `openspec/changes/<name>/metrics.json` (після archive — у `openspec/changes/archive/YYYY-MM-DD-<name>/metrics.json`) зі схемою версії `2`: `version`, `change`, `createdAt`, `updatedAt`, `archivedAt` (`null` до фіналізації), `spend` (`inputTokens`, `outputTokens`, `totalTokens`, `costUsd`, `costUsdEstimated`), `spendByPlatform` (ключі `cursor`, `claude`, `amp`, `codex` → `inputTokens`, `outputTokens`, `totalTokens`, `costUsd`, `costUsdEstimated`, `ampCredits`, `source`), `spendByModel` (масив `{ model, platform, inputTokens, outputTokens, totalTokens, costUsd, costUsdEstimated, ampCredits }`), `totals` (`sessions`, `durationMs`, `leadTimeMs`, `cloudSessions`), `phases` (ключ фази → `sessions`, `durationMs`, `startedAt`, `endedAt`, `leadTimeMs`, spend-поля включно з `costUsd` і `costUsdEstimated`, `agents`, `models`), `sessions` (масив записів), `pending` (`{ startedAt, role, platform, threadId, clientSource }` або `null`). Запис сесії SHALL містити `spendSource` (непорожній рядок), `ampCredits` (число або `null`), `costUsdEstimated` (число або `null`), `threadId` (Amp thread id, Cursor `conversationId`, або `null`), `sourceIds` (масив рядків id зібраних подій: Cursor `id`, Claude `message.id`, Amp `<thread>:<n>`, Codex `session_id`; порожній, коли клієнт невідомий і немає `--collect`), `sourceTotals` (об'єкт `{ [id]: totalTokens }` для upgrade кумулятивних Cursor-рядків того самого id), `byModel` (масив `{ model, platform, inputTokens, outputTokens, totalTokens, costUsd, costUsdEstimated, costSource? }` — per-model агрегат цієї сесії) і опційно `models` (масив id), коли моделей більше однієї. Optional `byModel[].costSource`, when present, MUST be one of `api-estimate`, `api-estimate-fallback`, or `amp-usage`; absence means no applicable provenance. `costUsd` SHALL містити лише billed / self-report / Amp usage `Cost: $N`. `costUsdEstimated` SHALL містити лише оцінений USD і MUST NOT дублювати billed `costUsd`. Запис сесії MUST NOT містити масив per-message `sources`; per-message об'єкти живуть лише в пам'яті адаптера під час collect. Файл change-у з 8 сесій SHALL лишатись близько 1k рядків незалежно від кількості повідомлень. Файл MUST бути git-tracked (не в gitignored cache). Пошкоджений або відсутній JSON SHALL замінюватись default-об'єктом з тими самими ключами, без падіння CLI. Відсутні нові поля в legacy-файлі SHALL мержитись з default (`spendByPlatform` з чотирма ключами (`cursor`, `claude`, `amp`, `codex`) і `null`-полями включно з `costUsdEstimated`, `spendByModel: []`, `sourceIds: []`, `sourceTotals: {}`, `byModel: []`, `spendSource: "unreported"`, `ampCredits: null`, `costUsdEstimated: null` на `spend` і сесіях). Legacy v1-файл із `sessions[].sources` SHALL нормалізуватись при читанні шляхом representation-only conversion: `sourceIds` = унікальні `sources[].id`, `sourceTotals` = `id → totalTokens`, `byModel` = агрегат `sources` за `platform` + `model`; після нормалізації ключ `sources` MUST бути відсутній. Schema-only migration MUST preserve every existing session numeric field and every existing top-level aggregate, including `spend`, `totals`, `spendByPlatform`, `spendByModel`, and `phases`; it MUST NOT recompute or invent consumer numbers. Derived fields without a legacy value SHALL remain null-honest. `metrics <name>` і `metrics <name> --json` SHALL читати v1 і v2 без запису на диск; `metrics <name> --migrate` SHALL переписати файл (включно з архівним) у v2 з цією exact numeric invariance і MUST NOT запускати recompute. Наступний звичайний persist/archive write після conversion SHALL додати свою сесію або contributions і перерахувати агрегати за звичайними правилами запису.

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

### Requirement: Restore фіксує клієнта сесії, persist йде його флоу

`handoff --restore` SHALL визначити клієнта сесії і записати його в `pending`: `platform` (`cursor` | `claude` | `amp` | `codex` | `null`), `threadId` (Amp thread id, або Cursor `conversationId`, або `null`), `clientSource` (непорожній рядок джерела). Резолв клієнта: `--platform` / `AOK_PLATFORM` → `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` → `CURSOR_AGENT` / `CURSOR_CONVERSATION_ID` → Claude Code env → батьківський процес `codex` (`clientSource: codex-parent`; `threadId` = `session_id` свіжого rollout цього cwd, інакше `null`) → батьківський процес `amp` і/або свіжий `~/.local/share/amp/session.json` `lastThreadByTerminal[tty]` (вікно свіжості ≤ 2h; `/dev/null` і pipe MUST NOT рахуватись як tty) → якщо env і Amp parent не перемогли, свіжий `session.json` `lastThreadId` (те саме вікно ≤ 2h; свіжість з кореневого `updatedAt`, інакше mtime файла) з `clientSource: amp-session-last` → якщо `lastThreadId` порожній, але `session.json` існує і свіжий — перший id `amp threads list` з `clientSource: amp-session-list` → якщо досі `null`, найновіший `~/.codex/sessions/**/rollout-*.jsonl` не старший за 2h із `session_meta.payload.cwd` = cwd (`clientSource: codex-rollout`, `threadId` = `payload.session_id`) → `null`. `CODEX_HOME` лише переносить каталог sessions і сам MUST NOT обирати platform `codex`. Якщо батько є `amp` і tty немає, `pending.threadId` SHALL братися з першого id `amp threads list` (`clientSource: amp-threads-list`), MUST NOT з `session.json` `lastThreadId`. Для cursor непорожній `CURSOR_CONVERSATION_ID` SHALL стати `pending.threadId`; на persist без `pending` той самий env SHALL стати `session.threadId` (id, використаний як фільтр collect, MUST бути записаний у сесію). Amp env MUST перемагати Cursor env. `agentMode` (`low`/`medium`/`high`/`ultra`) MUST NOT ставати `session.model`.

`handoff <name>` SHALL резолвити `session.platform` так: `--platform` → `AOK_PLATFORM` → `pending.platform` → host env → transient sources. Коли резолвлений клієнт є `amp` / `cursor` / `claude` / `codex`, persist SHALL зібрати spend лише цього клієнта навіть без `--collect`. Amp-флоу: `amp threads export <pending.threadId>` (бінар `AOK_AMP_BIN` або `amp`; fail-open) плюс локальні `threads/*.json` **лише цього thread id**. Persist і archive MUST NOT викликати `listRecentAmpThreadIds`; без thread id (`pending.threadId`, `--amp-thread`, `AMP_CURRENT_THREAD` / `AMP_THREAD_ID`) Amp-флоу MUST пропустити локальні `threads/*.json` з note у stderr. Cost треда, чий id уже є `threadId` попередньої сесії, MUST NOT додаватись до нової сесії. Cursor-флоу: hook-файл з фільтром conversationId. Claude-флоу: `~/.claude/projects`. `--collect` SHALL як і раніше запускати всі чотири адаптери. Відсутній Amp CLI MUST NOT валити persist.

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

### Requirement: Три read-only адаптери без мережі і без нових npm-залежностей

Collect усіх чотирьох адаптерів (claude, amp, cursor і codex) в одному проході запускається за явним `--collect` (на `handoff <name>`, `archive`) або командою `metrics --collect`. Persist і archive без `--collect` SHALL збирати лише locked/resolved клієнта (див. «Restore фіксує клієнта сесії» та «Archive завжди фіналізує metrics.json»). Модуль SHALL жити в `bin/spend-collect.js` і бути імпортованим з `bin/agent-orchestrator.js`. Адаптери MUST бути read-only і offline: без API-ключів, без HTTP, без Cursor SDK, без Amp billing API, без парсера Claude `/cost` як залежності. Нових npm-залежностей (`better-sqlite3`, `sql.js`, `ccusage`) MUST NOT з'являтись. Тести MUST підміняти `HOME` / `AMP_DATA_DIR` / `XDG_CONFIG_HOME` на tmp і MUST NOT читати реальний `~/.claude` розробника в CI.

Адаптер **claude** SHALL читати `~/.claude/projects/<cwd-encoded>/*.jsonl`, де cwd-encoded будується з аргумента `collectSpend({ cwd })` (якщо `cwd` опущено — `process.cwd()`) заміною кожного `/` і кожного `.` на `-`. Парсити assistant-рядки з `message.usage` і `message.model`, рахувати `cache_*` у `inputTokens`, якщо поля є, брати billed `costUsd` лише з `total_cost_usd` (або аналога) на записі, інакше `null`, фільтрувати вікно за полем рядка `timestamp`, і ставити `source: "claude-jsonl"`. Project matching SHALL accept `row.cwd === cwd` or `row.cwd` starting with `cwd + sep` and reject missing `row.cwd`. Static versioned Anthropic prices SHALL be used only for `costUsdEstimated`; live price lookup MUST NOT be used.

Адаптер **amp** SHALL читати `~/.local/share/amp/threads/*.json` з override `AMP_DATA_DIR` або `$XDG_DATA_HOME/amp`. Проєктний match порівнює `collectSpend` `cwd` (або `process.cwd()`, якщо аргумент опущено) після strip `file://` і нормалізації trailing slash. Якщо `env.initial.trees` непорожній — thread входить лише коли хоча б один `trees[].uri` дорівнює cwd; чужий trees MUST відкидатись навіть якщо JSON згадує cwd. Якщо `trees` відсутній або порожній, thread SHALL все одно входити, коли є інший консервативний сигнал того самого репо: `env.initial.cwd` / `env.cwd` / `thread.cwd` / `meta.cwd` (лише якщо поле реально є), `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` дорівнює `thread.id` або basename файла, або точний cwd / `file://`+cwd є в JSON thread. Thread без trees і без цих сигналів MUST пропускатись. MUST NOT вигадувати `cwd` / `meta.cwd`. `inputTokens` SHALL бути `usage.totalInputTokens`, якщо поле є, інакше `usage.inputTokens` плюс `cacheCreationInputTokens` і `cacheReadInputTokens`, якщо вони є. Також брати `usage.model` / `usage.outputTokens` / `usage.timestamp`. Оскільки `messageId` є thread-локальним лічильником, `source.id` MUST бути `<thread.id || basename файла>:<messageId|toMessageId>` — голий `messageId` колізує між threads. `ledger.jsonl` MAY бути відсутнім; без іменованої форми запису адаптер MUST NOT вимагати реальних `ampCredits` (відсутній ledger → `ampCredits: null`). Зберігати токени і `ampCredits` окремо, ставити `source: "amp-thread"` і MUST NOT конвертувати credits у USD.

Адаптер **cursor** SHALL НЕ брати usage з `agent-transcripts/*.jsonl` і MUST NOT читати `state.vscdb`, cookies чи server CSV (локальні бази Cursor не містять token usage). Він SHALL читати `<cwd>/.agents/spend/cursor-usage.jsonl` — файл, який пише опційний hook `scripts/cursor-spend-hook.cjs` з payload подій `stop` / `subagentStop` / `afterAgentResponse`. Кожен рядок: `{ id, event, conversationId, model, modelId, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, at }`, де `inputTokens` уже включає cache-токени за семантикою Cursor. Фільтр вікна — за полем `at`; dedup — за `id` (`generation_id`); якщо той самий `id` зустрічається кілька разів, адаптер SHALL взяти запис з найбільшим `totalTokens`. Рядки без жодного token-поля MUST пропускатись. Якщо файла немає — порожньо + note. `source: "cursor-hook"`. MUST NOT оцінювати з `text.length`. Адаптер **codex** входить у той самий прохід; формат rollout задають вимоги «Codex rollout spend is one cumulative record», «Codex token fields map into the spend record» і «Codex rollout window and cumulative upgrade».


Claude-адаптер SHALL читати `<projectDir>/*.jsonl`, `<projectDir>/*/subagents/*.jsonl` і `<projectDir>/agent-*.jsonl` (транскрипти субагентів Claude Code). Рядки з однаковим `message.id` в одному проході MUST зливатись в одну подію (лишити запис із найбільшим `totalTokens`; `at` — найраніший). Cwd-match SHALL бути префіксним: `row.cwd === cwd` або `row.cwd` починається з `cwd + sep`; рядок без `cwd` MUST NOT включатись.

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

### Requirement: Опційна платформа сесії — flag/env/host/sources/null

`session.platform` SHALL бути `cursor`, `claude`, `amp`, `codex` або `null`. Резолв: `--platform` → env `AOK_PLATFORM` → host env (Amp: `AMP_CURRENT_THREAD` / `AMP_THREAD_ID`; Cursor: `CURSOR_AGENT` / `CURSOR_CONVERSATION_ID`; Claude Code: `CLAUDECODE` / `CLAUDE_CODE` / `CLAUDE_CODE_ENTRYPOINT`) → Codex: батьківський процес `codex`, або якщо жоден клієнт не визначено — найновіший `~/.codex/sessions/**/rollout-*.jsonl` (≤ 2h) з `session_meta.payload.cwd` = cwd проєкту; `CODEX_HOME` лише корінь sessions і сам не обирає platform → primary platform з transient adapter sources при `--collect` → `null`. Transient adapter sources MAY існувати в пам'яті під час collect, але MUST NOT записуватись як `session.sources`; persisted v2-сесія SHALL зберігати їхні ідентифікатори в `sourceIds`, compact totals у `sourceTotals`, а модельні суми в `byModel`. Невалідний `--platform` (не з чотирьох значень (`cursor`, `claude`, `amp`, `codex`)) MUST завершувати persist/archive з non-zero. Невалідний непорожній `AOK_PLATFORM` SHALL давати `null` і warning, не fail (без fallback на host). `--platform` MUST перемагати `AOK_PLATFORM`, а `AOK_PLATFORM` MUST перемагати host env.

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

### Requirement: Команда metrics показує ролі, моделі, платформи окремо

CLI SHALL надавати `npx agent-orchestrator-kit metrics [name] [--json]`. Без `--json` людський вивід MUST містити підсумок (`sessions`, work time, lead time, tokens, cost) і таблицю фаз з колонками `roles` (Closed role з `phases.*.agents`) і `models` (LLM id з `phases.*.models`). Колонка `models` MUST NOT друкувати Closed role замість моделей. Вивід MUST містити таблицю **by platform** (cursor / claude / amp / codex з токенами, `costUsd`, `costUsdEstimated`, `ampCredits`, `source`) і таблицю **by model** (`model`, `platform`, токени, `costUsd`, `costUsdEstimated`, `ampCredits`). Вивід MUST показувати кількість сесій зі `spendSource: "unreported"`, а список сесій MUST показувати `spendSource` кожної сесії. MUST NOT друкувати єдиний «total $», що додає Amp credits до Claude/Cursor USD. Рядок підсумку `cost` SHALL рендеритись функцією `formatMetricsCostLine(spend)`: коли є і `costUsd`, і `costUsdEstimated` — `$X billed + ~$Y est.`; лише billed — `$X`; лише estimate — `~$Y est.`; обидва `null` — `—`. Amp `ampCredits` MUST NOT входити в цей рядок і MUST NOT друкуватись як долари. `--json` SHALL друкувати сирий об'єкт файлу в stdout. Команда SHALL знаходити файл активної зміни або найновіший `openspec/changes/archive/*-<name>/metrics.json`. Відсутній файл — non-zero з повідомленням `No metrics.json`.

Рендеринг людського виводу SHALL бути винесений у спільну функцію, яку перевикористовує stdout-зводка `archive`.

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

### Requirement: Archive завжди фіналізує metrics.json після успішного move

На **старті** `archive <name>`, якщо `pending` є `null`, команда SHALL записати `pending.startedAt = now` (старт сесії Archiver) у ще активний `metrics.json` і SHALL виконати leftover-backfill останньої не-Archiver сесії з `leftoverEnd = pending.startedAt`. Після успішного переміщення change команда MUST створити `metrics.json` у архівній папці, якщо файлу не було, виставити `archivedAt`, очистити `pending`, перерахувати агрегати і додати сесію `role: Archiver`, `phase: archive`, `startedAt` = записаний pending start, `endedAt` = зараз, `durationMs` = дельта (MUST NOT бути `null`, коли pending start існував). Клієнт Archiver SHALL резолвитись так само, як persist: `--platform` / `AOK_PLATFORM` → `resolveRestoreClient` / host env. Коли резолвлений клієнт є `amp` / `cursor` / `claude` / `codex`, archive SHALL зібрати spend лише цього клієнта навіть без `--collect`, з вікном Archiver `[pending.startedAt − 120s, now]` (pre-restore grace, dedup за id) — MUST NOT з `[last.endedAt, now]`. `--collect` SHALL запускати всі чотири адаптери. Значення `model` — за «Модель сесії»; токени — за «Джерело spend». Секція `## Metrics` в архівованому `handoff.md` MUST ігноруватись повністю (вимога «Legacy `## Metrics` section in handoff.md is ignored»). Невалідний `--platform` MUST відхилятись до move. Якщо після finalize `spend.costUsd` є `null` — warning у stderr через `console.error`. Exit code MUST NOT змінюватись через відсутній файл, порожній spend або `null` модель.

Після move Cursor `sessionEnd` leftover MUST розглядати найсвіжіший `openspec/changes/archive/*-<name>/metrics.json` і MUST NOT скіпати каталог `archive/` наосліп.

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

### Requirement: Прапорець `--collect` вмикає локальні адаптери

`handoff <name>` і `archive` SHALL приймати опційний `--collect`, який вмикає повний прохід `collectSpend` (чотири адаптери, вікно, dedup) додатково до locked-клієнта. Без `--collect` і без резолвленого клієнта `amp`/`cursor`/`claude`/`codex` адаптери MUST NOT запускатись; persisted v2-сесія MUST мати `sourceIds: []`, `sourceTotals: {}`, `byModel: []` і MUST NOT мати ключа `sources`. Коли клієнт резолвлений, archive і persist SHALL читати адаптер цього клієнта навіть без `--collect`. Адаптери MAY оперувати transient source records у пам'яті, але запис SHALL містити лише compact v2-поля, а session totals SHALL бути авторитетними.

`--collect` на `archive` SHALL спочатку виконати leftover попередньої сесії з `leftoverEnd = pending.startedAt`, а потім зібрати всі чотири адаптери у вікні Archiver `[pending.startedAt − 120s, now]` з dedup за id проти `sourceIds` усіх сесій. MUST NOT ставити вікно Archiver `[last session.endedAt, now]`; подія до `pending.startedAt − 120s` MUST NOT входити в сесію Archiver. Подія в `[last.endedAt, pending.startedAt)`, яку вже додав leftover останньої не-Archiver сесії, MUST NOT входити в `sourceIds` Archiver через dedup.

Прапорець `--no-collect` SHALL бути видалений. **BREAKING**: скрипти, що передавали `--no-collect`, MUST перейти на дефолтну поведінку без прапорця.

`--no-metrics` MUST як і раніше не створювати сесію і не запускати collect.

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

### Requirement: Amp leftover scoped до last.platform і thread id

Leftover-collect без `--collect` SHALL запускати лише адаптер `last.platform`, коли `last.platform` є `amp`, `cursor`, `claude` або `codex`. Cursor leftover на сесії з `last.platform === amp` MUST NOT причіплювати hook-рядки. Якщо `last.platform` є `null`, leftover MUST NOT запускати всі чотири адаптери; Amp leftover тоді дозволений лише коли є `last.threadId` або однозначний thread-префікс, витягнутий з `sourceIds`: текст до першого `:`, якщо id починається з `T-` (`T-apply:8` → `T-apply`). Якщо `sourceIds` мають змішані thread-префікси, identity MUST NOT інферитись.

Amp leftover SHALL передавати `ampThreadId` = `last.threadId`, або — якщо `threadId` є `null` — той однозначний префікс. MUST NOT підставляти `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` з env, якщо це відкриє інший thread. `collectAmpCli` MUST NOT викликати `listRecentAmpThreadIds`, коли leftover thread id уже відомий **або** коли leftover не має ні `threadId`, ні однозначного префікса з `sourceIds`.

Коли leftover-режим має явний `ampThreadId` (переданий `listRecentAmpThreads: false` і непорожній `ampThreadId`), `collectAmpCli` MUST зібрати **лише цей id**. MUST NOT додавати `ampCurrentThreadId(env)` / `AMP_CURRENT_THREAD` / `AMP_THREAD_ID` до списку ids перед export. Чужий env-thread (`T-archive` при leftover `T-apply`) MUST NOT експортуватись і MUST NOT потрапляти в compact collected data.

Incoming Amp leftover id MUST входити лише якщо він починається з `<resolvedThreadId>:`. Id `T-archive:2` MUST NOT потрапляти в сесію, чий thread є `T-apply` (або чиї наявні `sourceIds` однозначно мають префікс `T-apply`). ExclusiveEnd leftover-вікна (`at >= pending.startedAt` наступної сесії) MUST лишатись; thread-фільтр діє зверху. Для непорожнього thread identity нормальною верхньою межею лишається наступний `pending.startedAt`; для `threadId: null` без однозначної identity верхня межа MUST бути `min(next pending.startedAt, last.endedAt + 120s)`, тому події з довгою затримкою приймаються лише за наявності identity або якщо вкладаються в cap.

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
