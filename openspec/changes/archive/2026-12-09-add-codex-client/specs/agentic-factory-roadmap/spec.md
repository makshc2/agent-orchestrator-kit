## RENAMED Requirements

- FROM: `### Requirement: Паритет Cursor, Claude Code і Amp Code`
- TO: `### Requirement: Паритет Cursor, Claude Code, Amp Code і Codex`

## MODIFIED Requirements

### Requirement: Паритет Cursor, Claude Code, Amp Code і Codex

Фази роадмапу MUST працювати повноцінно в Cursor, Claude Code, Amp Code і OpenAI Codex. Нові MCP, skills і субагенти MUST ставитись через спільний `.agents/` + launcher/sync; Codex-агенти SHALL генеруватись у `.codex/agents/`. Можливість, доступна лише як Cursor-native tool (зокрема IDE browser), MUST NOT вважатись виконаною вимогою.

#### Scenario: VCS і Browser MCP є в усіх чотирьох клієнтах

- **WHEN** Phase 1 встановлює `github`, `gitlab` або `browser` MCP
- **THEN** запис з’являється в committed Cursor/Claude MCP example (`.mcp.json` / `.agents/mcp.json.example`) і в Amp MCP settings example
- **AND** той самий launcher з’являється в `.agents/codex.config.toml.example` як `[mcp_servers.<name>]`
- **AND** усі чотири клієнти запускають той самий `scripts/<tool>-mcp-launcher.cjs`
- **AND** Amp-конфіг використовує абсолютний шлях launcher-а за тим самим правилом, що Memory MCP

#### Scenario: Cursor IDE browser не замінює Browser MCP

- **GIVEN** у Cursor Desktop доступний native browser MCP
- **WHEN** оцінюється готовність Phase 1
- **THEN** вимога Browser MCP вважається виконаною лише за наявності portable stdio-сервера, який стартує в Claude Code, Amp Code і Codex
- **AND** відсутність native browser в Claude/Amp/Codex MUST NOT лишати Perceive-розрив

#### Scenario: Нові skills синхронізуються як існуючі субагенти

- **WHEN** фаза додає skill або субагент
- **THEN** `sync` копіює його в `.cursor/` і `.claude/`
- **AND** для Amp генерується ізольований `subagent-*` wrapper; виконання тіла в головному треді Amp заборонене
- **AND** для Codex `sync` генерує `.codex/agents/<name>.toml` з тіла `.agents/subagents/<name>.md`
