## Purpose

Requirements for codex-client, introduced by change add-codex-client. This specification defines the supported behavior and acceptance scenarios.

## Requirements

### Requirement: Opsx commands are generated as skills
On `init`, `update`, and `sync`, the kit SHALL write `.agents/skills/opsx-<id>/SKILL.md` from each `.agents/commands/opsx-<id>.md`. The skill `name` SHALL be the filename stem `opsx-<id>`. The command file SHALL be the only source. The kit MUST NOT write `~/.codex/prompts`. Removing a command SHALL remove its generated skill on the next sync. `status` SHALL name that skill stale on an `opsx skills:` line when the generated file differs, and SHALL still exit 0.

#### Scenario: opsx-quick is a skill and not a global prompt
- **WHEN** `init` or `sync` runs in a project that has `.agents/commands/opsx-quick.md`
- **THEN** `.agents/skills/opsx-quick/SKILL.md` exists and its frontmatter `name` is `opsx-quick`
- **AND** the skill body contains the command body's `## Session Start` section
- **AND** `~/.codex/prompts` is not created

#### Scenario: A removed command deletes the generated skill
- **GIVEN** `.agents/skills/opsx-quick/SKILL.md` was generated
- **WHEN** `opsx-quick.md` is removed and `sync` runs again
- **THEN** `.agents/skills/opsx-quick/` is gone

#### Scenario: A drifted skill is stale and status still exits 0
- **GIVEN** the generated `opsx-quick` skill differs from `.agents/commands/opsx-quick.md`
- **WHEN** `status` runs
- **THEN** stdout contains an `opsx skills:` line that names `opsx-quick` and `stale`
- **AND** the exit code is 0

### Requirement: Opsx skills are not copied into Cursor or Claude skill directories
Copies into `.cursor/skills/` and `.claude/skills/`, including owned sync, SHALL skip directories whose names start with `opsx-` or `subagent-`. The copy of `opsx-*.md` into `.cursor/commands/` and `.claude/commands/opsx/` SHALL remain.

#### Scenario: Cursor and Claude keep the command and skip the skill
- **WHEN** `sync` runs after `opsx-quick` has been generated
- **THEN** `.cursor/commands/opsx-quick.md` and `.claude/commands/opsx/quick.md` exist
- **AND** `.cursor/skills/opsx-quick/` and `.claude/skills/opsx-quick/` do not exist
- **AND** `.cursor/skills/subagent-spec-architect/` does not exist

### Requirement: Stale generated skills are removed without blocking on openai.yaml
The next sync SHALL delete `.agents/skills/opsx-<id>/` when its command is gone and the delivered `SKILL.md` is unchanged, for every sync target. A locally edited `SKILL.md` SHALL be kept and reported as a conflict. `agents/openai.yaml` MUST NOT by itself block removal of a stale `subagent-*` directory.

#### Scenario: Owned sync removes an unchanged opsx skill
- **GIVEN** owned sync wrote `.agents/skills/opsx-quick/SKILL.md` and that file still matches the delivered bytes
- **WHEN** `.agents/commands/opsx-quick.md` is removed and `sync --owned` runs
- **THEN** `.agents/skills/opsx-quick/` is deleted

#### Scenario: A locally edited opsx skill is a conflict
- **GIVEN** owned sync wrote `.agents/skills/opsx-quick/SKILL.md` and that file was edited afterward
- **WHEN** `.agents/commands/opsx-quick.md` is removed and `sync --owned` runs
- **THEN** `.agents/skills/opsx-quick/SKILL.md` remains
- **AND** the sync result names that path as a conflict

### Requirement: Generated opsx and subagent skills are explicit-only
Each generated `opsx-*` skill and each `subagent-*` skill SHALL include `agents/openai.yaml` with `policy.allow_implicit_invocation` set to false. Kit skills that use neither prefix SHALL NOT set that flag to false.

#### Scenario: opsx-quick is explicit-only
- **WHEN** the `opsx-quick` skill is generated
- **THEN** `.agents/skills/opsx-quick/agents/openai.yaml` contains `allow_implicit_invocation: false`

#### Scenario: A kit skill stays implicitly invocable
- **WHEN** `sync` refreshes `openspec-howto`
- **THEN** `.agents/skills/openspec-howto/agents/openai.yaml` is absent or does not set `allow_implicit_invocation` to false

#### Scenario: A subagent wrapper is explicit-only
- **WHEN** `sync` writes `.agents/skills/subagent-spec-architect/SKILL.md`
- **THEN** `.agents/skills/subagent-spec-architect/agents/openai.yaml` contains `allow_implicit_invocation: false`

### Requirement: Skill descriptions are one sentence
The frontmatter `description` of every `templates/.agents/skills/*/SKILL.md`, every `templates/.agents/commands/opsx-*.md`, and every `templates/.agents/subagents/*.md` SHALL be one sentence and SHALL NOT contain `CRITICAL` or `MUST NOT`. One sentence means no period followed by whitespace and a letter; semicolons MAY join clauses. Each subagent description SHALL keep its `ALWAYS use for` or `Use` trigger and its `Do NOT use` clause. Generated skills SHALL copy that sentence.

#### Scenario: Listed descriptions are a single sentence
- **WHEN** those template frontmatter descriptions are read
- **THEN** each parsed description has no period followed by whitespace and a letter
- **AND** none of them contain `CRITICAL` or `MUST NOT`

#### Scenario: Subagent triggers stay inside the one sentence
- **WHEN** the subagent frontmatter descriptions are read
- **THEN** each contains `Do NOT use`
- **AND** `code-reviewer` contains `Use on request or before a PR/MR` and `Do NOT use for` and does not contain `ALWAYS use`
- **AND** `session-handoff` contains `FALLBACK ONLY`
- **AND** `spec-archiver` contains `Use ONLY when` and `Do NOT use`

### Requirement: Codex agents are generated as project toml
On `init`, `update`, and `sync`, the kit SHALL write `.codex/agents/<name>.toml` from `.agents/subagents/<name>.md`. The file SHALL set `name` and `description` from that frontmatter and `developer_instructions` from the derived body. It MUST NOT set `sandbox_mode`, `approval_policy`, or `mcp_servers`. It SHALL set `model_reasoning_effort` only when the frontmatter contains that key.

#### Scenario: codebase-explorer toml is instruction-enforced
- **WHEN** `sync` generates agents from the shipped subagent sources
- **THEN** `.codex/agents/codebase-explorer.toml` sets `name` to `codebase-explorer` and sets `developer_instructions`
- **AND** the instructions tell the agent not to edit files
- **AND** the file does not contain `sandbox_mode`, `approval_policy`, or `mcp_servers`

### Requirement: Owned sync gates Codex agents on the codex target
Owned sync SHALL write `.codex/agents/<name>.toml` when the target is `all` or `codex`, and SHALL delete an unchanged toml whose subagent source is gone only then. Targets `cursor`, `claude`, and `amp` MUST NOT delete those files. An unknown target MUST activate only cursor, claude, and amp.

#### Scenario: Owned sync writes Codex agents only for an active codex target
- **WHEN** `sync --owned --target all` runs in a project that has `.agents/subagents/codebase-explorer.md`
- **THEN** `.codex/agents/codebase-explorer.toml` exists
- **AND** after that subagent source is removed, `sync --owned --target cursor` leaves an unchanged `.codex/agents/codebase-explorer.toml` in place
- **AND** `sync --owned --target codex` then deletes that unchanged toml

#### Scenario: An unknown target does not activate codex
- **WHEN** owned sync runs with target `nope`
- **THEN** it does not write `.codex/agents/`
- **AND** a workflow owned-sync option `target: nope` is rejected
- **AND** a workflow owned-sync option `target: codex` is accepted

### Requirement: Codex developer instructions are derived from the shared source
`developer_instructions` SHALL be rendered from the subagent body at generate time and MUST NOT come from a second hand-maintained file. The rendering SHALL use imperative steps and SHALL drop shouted `CRITICAL` and `MUST NOT` labels, including `AMP_SPAWN_PREAMBLE`. `templates/AGENTS.md`, the rules, the opsx command bodies, and Amp wrappers SHALL remain the single shared copy. That copy and the CLI next-session prompt SHALL keep the `HARD STOP` exit wording session-handoff already requires.

#### Scenario: The toml does not reuse the Amp preamble
- **WHEN** `.codex/agents/spec-architect.toml` is generated
- **THEN** `developer_instructions` does not contain `CRITICAL (Amp`
- **AND** `.agents/skills/subagent-spec-architect/SKILL.md` still contains that Amp preamble

#### Scenario: The shared handoff rule keeps HARD STOP
- **WHEN** `templates/.agents/rules/session-handoff.mdc` is read after this change
- **THEN** it still contains `HARD STOP`
- **AND** there is no second Codex-only copy of that rule

### Requirement: Codex support starts at named spawn_agent
The README SHALL name the minimum Codex release as a version greater than 0.144.5 in which `spawn_agent` selects a project agent by its `name` (openai/codex issue 15250, PR 33572). The kit MUST NOT install a fallback aimed at older releases.

#### Scenario: The README states the floor and no legacy path
- **WHEN** the README Codex section is read
- **THEN** it states a minimum version greater than 0.144.5 and says `spawn_agent` selects the agent by `name`
- **AND** it does not describe a `~/.codex/prompts` install path

### Requirement: Codex hooks are opt-in and name the client
Enabling hooks for `codex` SHALL write `.codex/hooks.json` only as an explicit opt-in and SHALL record the entry in the ownership manifest. Every owned command SHALL set `AOK_HOOK_CLIENT=codex` and then run `node scripts/agent-hook-launcher.cjs`. Disabling SHALL remove only unchanged kit-owned entries.

#### Scenario: Enable writes the client env and disable removes it
- **WHEN** hooks are enabled for `codex` and then disabled without user edits to the owned entry
- **THEN** the enabled `.codex/hooks.json` command contains `AOK_HOOK_CLIENT=codex`
- **AND** after disable the owned command is gone and foreign hooks in that file remain

### Requirement: The Codex hook adapter reports only verified events
`bin/hooks/adapters/codex.js` SHALL read `hook_event_name`. A capability SHALL be marked supported only when a test fixture verifies that event. An unknown `hook_event_name` SHALL produce an unsupported diagnostic and MUST NOT add guessed response fields. `probeClientVersion` for `codex` SHALL honor `AOK_CODEX_VERSION` and otherwise run the `codex` binary's `--version`.

#### Scenario: SessionStart fixture is codex and an unknown event is unsupported
- **WHEN** the adapter normalizes a fixture whose `hook_event_name` is `SessionStart`
- **THEN** the event client is `codex`
- **AND** a payload whose `hook_event_name` is `NotARealCodexEvent` is unsupported and adds no guessed decision field

#### Scenario: Version probe prefers the env override
- **GIVEN** `AOK_CODEX_VERSION` is set
- **WHEN** the codex client version is probed
- **THEN** the returned version is that env value
