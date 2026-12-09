## RENAMED Requirements

- FROM: `### Requirement: Паритет Cursor, Claude Code і Amp Code`
- TO: `### Requirement: Паритет Cursor, Claude Code, Amp Code і Codex`

## MODIFIED Requirements

### Requirement: Паритет Cursor, Claude Code, Amp Code і Codex

Записи `github`, `gitlab` і `browser` SHALL бути в `.agents/mcp.json.example`, `.agents/amp.settings.json.example` і `.agents/codex.config.toml.example` і SHALL вказувати на ті самі `scripts/<tool>-mcp-launcher.cjs`. `mcp-setup` SHALL оновлювати `.mcp.json`, `.amp/settings.json` і `.codex/config.toml`, додаючи `browser` завжди і лише детектований VCS MCP. Недетектований VCS MUST NOT потрапляти в живий конфіг, створений з example.

#### Scenario: Examples синхронні для чотирьох клієнтів

- **WHEN** виконується `update` або `mcp-setup`
- **THEN** `.agents/mcp.json.example` і `.agents/amp.settings.json.example` містять записи `memory`, `figma`, `github`, `gitlab`, `browser` з однаковими launcher-шляхами
- **AND** `.agents/codex.config.toml.example` містить ті самі п’ять серверів у `[mcp_servers.<name>]` з тими самими launcher-шляхами

#### Scenario: Живий конфіг отримує лише релевантний VCS

- **GIVEN** origin на `github.com` і відсутній `.mcp.json`
- **WHEN** виконується `mcp-setup`
- **THEN** створений `.mcp.json` містить `github` і `browser`, але не містить `gitlab`
- **AND** `.amp/settings.json` оновлюється за тим самим правилом
- **AND** `.codex/config.toml` містить `[mcp_servers.github]` і `[mcp_servers.browser]` і не містить `[mcp_servers.gitlab]`

## ADDED Requirements

### Requirement: Browser MCP is a portable stdio server
Browser MCP SHALL be a portable stdio server that starts in Cursor, Claude Code, Amp, and Codex. A Cursor-native IDE browser MUST NOT satisfy this requirement.

#### Scenario: Native Cursor browser does not count
- **WHEN** Browser MCP readiness is judged and only the Cursor IDE browser is present
- **THEN** the requirement is not met
- **AND** it is met when that same stdio launcher starts in Claude Code, Amp, and Codex

### Requirement: Optional MCP names stay in the orchestrator template
`templates/orchestrator.yaml` key `mcp.optional` SHALL contain `figma`, `github`, `gitlab`, and `browser`.

#### Scenario: The template lists the optional servers
- **WHEN** `templates/orchestrator.yaml` is read
- **THEN** `mcp.optional` contains `figma`, `github`, `gitlab`, and `browser`

### Requirement: Codex config.toml receives the Memory MCP launcher
`sync`, `update`, and `memory-setup` SHALL upsert `[mcp_servers.memory]` in `.codex/config.toml` with command `node` and args `scripts/memory-mcp-launcher.cjs`. A missing file SHALL be created with that table. Every other existing table SHALL be kept. A `memory` table that already runs `memory-mcp-launcher.cjs` SHALL be left unchanged. A `memory` table that does not run that launcher SHALL be replaced. The file MUST NOT contain a token or `MEMORY_FILE_PATH`.

#### Scenario: An existing agents table survives memory seeding
- **GIVEN** `.codex/config.toml` contains an `[agents]` table and no memory server
- **WHEN** `sync` or `memory-setup` runs
- **THEN** `[agents]` is still present with the same keys
- **AND** `[mcp_servers.memory]` uses `node` and `scripts/memory-mcp-launcher.cjs`
- **AND** the file does not contain `MEMORY_FILE_PATH`

#### Scenario: A launcher entry is not rewritten
- **GIVEN** `[mcp_servers.memory]` already points at `scripts/memory-mcp-launcher.cjs`
- **WHEN** `memory-setup` runs again
- **THEN** that table is unchanged

#### Scenario: A non-launcher memory table is replaced
- **GIVEN** `.codex/config.toml` has `[mcp_servers.memory]` with a different command and an `[agents]` table
- **WHEN** `memory-setup` runs
- **THEN** `[mcp_servers.memory]` uses `node` and `scripts/memory-mcp-launcher.cjs`
- **AND** `[agents]` is unchanged
