# Agent Orchestrator Kit reference

For the first run, see the [quickstart](../README.md#quickstart). This guide covers project setup, the local Factory, manual OpenSpec phases and optional integrations.

[Installation](#installation) · [Factory](#local-factory-workflow) · [IDE integration](#ide-integration) · [OpenSpec phases](#the-pipeline-in-detail) · [Update](#update) · [Metrics](#change-metrics) · [CLI](#cli-reference)

## Factory task language

Give Factory the original description before choosing a mode. The detector scores distinct words and script features locally, ignoring examples, paths and code. It supports `uk`, `en`, `pl`, `es`, `de`, `fr`, `ja` and `zh`. A tie or too little evidence selects the primary supported part of `project.agent_language` (for example `pl-PL` gives `pl`), otherwise `en`. Heuristics can misclassify short, mixed or unsupported languages. Review the language in the preview.

For JSON intake, return the supplied `request.language` with each response. Editing the description preserves this choice. Changing the code requires fresh analysis consent where applicable and fresh launch confirmation. The private workflow stores `triage.language`. Read `workflow.language` from `factory status NAME --json` on resume. Older states stay readable without migration. Agent dispatch can infer from a legacy description. Legacy Markdown reports keep their original format.

Factory asks agents to use the task language for prose, including new OpenSpec artifacts and reviews. Commands, identifiers, required headings, JSON evidence, quotations and source data retain their original form. External adapters receive `FACTORY_TASK_LANGUAGE` and `FACTORY_TASK_INSTRUCTIONS` in the child environment and must honor them. Model output and external logs are not automatically translated or retried.

## Roles and clients

Factory can select roles and limits for a new coding task. For the manual OpenSpec workflow, the phases are

```
explore → [design] → propose → review → apply → verify → archive
```

For Standard and Strict tasks, Factory runs the Architect, Implementer and Reviewer in separate sessions. Quick uses a single session with the project's review policy. When you run individual `/opsx:*` commands, the parent session restores the current state and delegates work according to the phase. OpenSpec files record requirements and tasks. Memory MCP and `openspec/changes/<name>/handoff.md` track the current phase and next command.

**Figma PAT setup** — local `.agents/figma.local.env` + MCP launcher (token never in chat / committed MCP JSON). See [Figma token](#figma-token-optional).

**Custom subagents** ship with the kit and work in Cursor, Claude Code, Amp, and Codex:

| Subagent | Role |
|----------|------|
| `openspec-guide` | Pipeline navigator — status, gates, next `/opsx:*` command |
| `code-writer` | Scoped task implementation against stack conventions |
| `code-reviewer` | Spec-compliance + convention review of the resulting code |
| `test-writer` | Automated tests for recently changed code |
| `setup-doctor` | Orchestrator / MCP / sync diagnosis and repair |
| `design-implementer` | Pixel-accurate Figma / screenshot → production UI |
| `codebase-explorer` | Read-only repository investigation for explore |
| `design-intake` | Design source → durable brief + assets |
| `spec-architect` | Proposal, design, delta specs, and tasks |
| `spec-reviewer` | Pre-apply artifact gate + `review.md` |
| `spec-archiver` | Delta merge and completed-change archive |
| `session-handoff` | Restore/persist Memory + `handoff.md` + expanded next-thread prompt |

Delegation is **differentiated per phase** (lean model): thinking-heavy phases spawn a mandatory specialist, apply is parent-driven, archive is a deterministic CLI:

| Phase / signal | Delegation |
|----------------|------------|
| Status / gates / next command | `openspec-guide` |
| Session start restore / session exit persist | parent-driven CLI (`handoff --restore` / `handoff <name>`); `session-handoff` is a fallback only |
| Kit / MCP / sync repair | `setup-doctor` |
| Explore repository research | `codebase-explorer` (mandatory) |
| Design / propose / spec review | `design-intake` / `spec-architect` / `spec-reviewer` (mandatory) |
| Apply | parent implements from `tasks.md` + `apply-notes.md`; `code-writer` / `test-writer` optional for ≥ 2 independent tasks or explicit request; `design-implementer` for design-brief/Figma tasks |
| Pre-PR code review | `code-reviewer` |
| Archive | `npx agent-orchestrator-kit archive <name>` (CLI — no subagent; `spec-archiver` is a fallback when the CLI is unavailable) |

- **Cursor** → `.cursor/agents/` (native subagents)
- **Claude Code** → `.claude/agents/` (native subagents)
- **Amp Code** → auto-generated `subagent-*` skill wrappers in `.agents/skills/`; each wrapper requires the parent to spawn an isolated subagent, never execute it in the main thread
- **Codex** → project agents in `.codex/agents`

Works with:
- [Cursor](https://cursor.sh) — via `.cursor/rules/` + `.cursor/skills/` + `.cursor/agents/`
- [Claude Code](https://code.claude.com) — via `CLAUDE.md` + `.claude/skills/` + `.claude/agents/`
- [Amp Code](https://ampcode.com) — via `AGENTS.md` + `.agents/skills/` (native, including `subagent-*` wrappers)
- [Codex](https://github.com/openai/codex) — sees `$opsx-*` skills and project agents in `.codex/agents`. Codex 0.145.0 is the first release after 0.144.5 that contains PR 33572, where `spawn_agent` selects a project agent by `name` (issue 15250). The kit does not install `~/.codex/prompts` and has no fallback for older releases.


## Installation

### Prerequisites

- Node.js ≥ 18 for the kit. The tested OpenSpec 2.4.1 setup requires Node.js ≥ 22.20.
- [OpenSpec](https://github.com/fission-ai/openspec) installed in the project:

```bash
npm install -D @fission-ai/openspec@2.4.1 agent-orchestrator-kit@latest
npx openspec init --tools none
```

> **Important:** `agent-orchestrator-kit init` does **not** install OpenSpec automatically. Install OpenSpec first (or ensure it exists in the repo), then run kit init.

### Install the kit

```bash
npx agent-orchestrator-kit init
```

With a stack profile:

```bash
npx agent-orchestrator-kit init --profile vue3
npx agent-orchestrator-kit init --profile node
npx agent-orchestrator-kit init --profile generic
npx agent-orchestrator-kit init --profile mvp    # demos / spikes — no review gate
```

With options:

```bash
npx agent-orchestrator-kit init \
  --profile vue3 \
  --name "My Project" \
  --lang uk
```

For GitLab-hosted projects (verify via `prebuild` hook — no GitHub Actions):

```bash
npx agent-orchestrator-kit init --ci gitlab
```

This installs `.gitlab/agent-verify.yml`, injects `verify:openspec` and PM-aware `prebuild` into `package.json`. When DevOps runs `npm run build` (or yarn/pnpm build), npm lifecycle runs `prebuild` first → `npx openspec validate --all --strict` executes automatically.

Optional dev-controlled CI before DevOps setup: copy `templates/.gitlab-ci.starter.yml.example` from the kit to `.gitlab-ci.yml` and adjust stages as needed.

Skip CI files entirely:

```bash
npx agent-orchestrator-kit init --ci none
```

Default remains GitHub Actions (`--ci github`).

### Sync to local IDEs

After init (and after every update):

```bash
./scripts/sync-local-agent-skills.sh
```

This copies `.agents/` to your local IDE directories (not committed to git).

The CLI commands `init`, `update` and `sync` also regenerate the `session-start`, `session-exit` and `routing` blocks of `.agents/skills/agent-orchestration/SKILL.md` from `.agents/rules/session-handoff.mdc` and `agent-orchestration.mdc`; edit the rule, not the block. `./scripts/sync-local-agent-skills.sh` only copies files and does not regenerate the blocks, so after editing a rule run `npx agent-orchestrator-kit sync`. A project installed before the blocks existed has a skill without markers: run `npx agent-orchestrator-kit update` once.

## Local Factory workflow

Run the installed CLI from the consumer's Git project root. Install the kit and OpenSpec locally, initialize the project as described above, and set `verifier.test_command` in `.agents/orchestrator.yaml` to a trusted full test command. The local workflow uses your existing OpenSpec roles and runs project checks on request. A confirmed `factory prompt`, its continuation and `factory run` can start models. No Factory command opens a PR.

**Start in chat.** Describe a new coding task. With the kit instructions loaded, the assistant asks whether to set it up automatically or one question at a time. Review the proposed roles, executors, tier, estimated cost and limits before approving. Existing projects with custom instructions can refer to [the chat protocol](../templates/.agents/commands/factory-prompt.md) from their own AGENTS.md after updating the kit.

The same [guided setup](factory-prompt-intake.md) works in a terminal. Run `npx agent-orchestrator-kit factory prompt` and enter the task, or pass a quoted description. Use `factory ceiling` to see the user default ($10 per task), `factory ceiling 15` to change it across projects and `factory ceiling unlimited` to set no ceiling. `factory ceiling unlimited` writes the user-level file `~/.config/agent-orchestrator-kit/factory-ceiling.json`, which kit versions without this change also read and reject with the invalid-amount error, so use it only when every installed kit is this version or newer. Editing a task's ceiling at preview affects only that task, and `unlimited` as the answer for one task does not touch that file. The estimate uses local heuristics. An individual call can overspend. When the balance is exhausted, a cost is unknown or the next round does not fit, a new automatic task pauses before the next paid call: `factory prompt --continue NAME --raise-ceiling USD|unlimited` continues it, and for an unknown cost `--unmeasured-cost USD` records your estimate (see [paused tasks](factory-task-budget.md#raise-the-usd-ceiling-of-a-paused-task)). A final approval is never paused. Earlier tasks and direct runs stop instead.

When Factory detects an active Codex session and CLI, automatic setup prefers Codex. You can select another provider per role. For Codex, the preview shows each phase’s selected model, reasoning effort, selection reason and standard API rates. The choices depend on task complexity and phase. Approval freezes the full schedule including repair allowances. Factory [estimates cost from token usage](factory-provider-routing.md#codex-token-estimates) at the approved rates throughout the task. This estimate counts toward the ceiling and can differ from billed spend.

### Manual ticket workflow

For a Standard run, choose a new change name and write the ticket outside the worktree. In a POSIX shell, keep the same name throughout the following steps.

```sh
name=validate-import-names
ticket=$(mktemp)
printf '%s\n' '{"description":"Reject blank import names","files":4,"quick":false,"local":true,"knownCheck":true,"highRisk":false,"budget":2}' > "$ticket"
npx agent-orchestrator-kit factory intake "$name" "$ticket"
```

Follow the returned `/opsx:propose` action, then get independent specification review. Include design, tasks, delta specs, review with APPROVE and apply notes. For Quick, follow `/opsx:quick` and its existing hook verification flow instead. Mark high-risk work with `highRisk: true` to select Strict.

**Triage before launch.** Run `npx agent-orchestrator-kit factory triage "$name" "$ticket"` before intake to see the recommended mode (Quick, Standard or Strict), the ordered reasons, the signals used and the data you did not provide (`unknown`). The command saves nothing. The request accepts optional `paths` (touched files), `risks`, `dependencies` and `tier`. Paths under `bin/`, `scripts/`, `templates/`, `profiles/`, `openspec/specs/`, `.github/` or `package.json` require at least Standard, six or more files with such a path, or a declared risk such as `security`, require Strict. A `tier` you set can only be equal to or higher than the recommendation. Intake stores the assessment under `triage` in the workflow state, and a repeated intake refreshes it without changing the tier, budget, identity or attempts. When `tasks.md` lists more distinct `Files:` paths (paths under `openspec/changes/` are ignored) than the declared `files`, workflow output carries `retriage`; it is an advisory that can be a false positive, and repeating intake with updated facts clears it only when the new `files` is at least the number of counted `Files:` paths. The tier is never lowered after intake.

```sh
npx agent-orchestrator-kit factory start "$name"
# Apply the reviewed plan. Leave the final task unchecked.
npx agent-orchestrator-kit factory verify "$name"
# Only after phase verified, complete the final checkbox.
npx agent-orchestrator-kit factory resume "$name"
npx agent-orchestrator-kit factory report "$name"
```

For Strict, obtain independent code review before **each** verification and use `factory verify NAME --reviewed` in place of the verification above. The flag records operator acknowledgement. The CLI cannot establish reviewer independence.

Workflow commands print a JSON result on successful transitions. Failed checks return a nonzero exit code. After interruption, use `factory resume NAME` to inspect the recorded attempt and evidence without running tests. Follow the returned guidance. Verification attempts include interrupted launches and default to two. The manual ticket’s `budget` field covers verification attempts only. The separate USD ceiling applies to prompt-driven runs. Keep the final task pending until checks pass. Changed inputs can invalidate a previous PASS. Only `human-pr` indicates readiness for human review.

**Operator status and control.** Every Factory command except `prompt`, `ceiling`, `report`, `budget-check`, `status` and `watch` keeps its JSON on stdout, adds an `operator` object (`running`, `phase`, `finished`, `operatorAction`, `required`, `line`) and prints the same `line` as the last line of stderr, on success and on every refusal; `status` and `watch` print that line on stdout. For example `Factory NAME: STOPPED (nothing is running) | phase: verified | finished: verify (passed) | action required: Complete the remaining tasks, then npx agent-orchestrator-kit factory resume NAME`. The action always names the next command or says that the state is terminal. `running` is `true` only when a recorded Factory process is proven alive (same host, same boot and same process start time, read from `/proc`), `false` when nothing is running and `"unknown"` when that cannot be established. Unknown is never guessed: without `/proc` a live process is reported as unknown. `npx agent-orchestrator-kit factory status NAME [--json]` shows the same status without changing anything and exits 0 also for unknown. `factory watch NAME` polls that status and exits when no call is proven to be running. It shows saved checkpoints, not live tokens. Factory cannot interrupt a call that is already running: it finishes on its own, and stopping its process by hand leaves the adapter or check process running and its result unrecorded. While a call is proven alive, `intake`, `start`, `verify`, `resume` and `run` change nothing and tell you to retry after `factory watch NAME` ends. An unclosed call record (left by a killed command or written on another host) blocks `verify` and `run` at any phase: the status is then unknown, never stopped, and both the status line and the refused command name the way out. When you have checked that no Factory command for the change is running, `factory resume NAME` closes the stale record and prints the next step. When a state path under `.agents/factory/` is a symbolic link or not a regular file, Factory never follows or replaces it: the line names the path to remove by hand. When the state directory cannot be inspected, the status is unknown and `status` still exits 0. A `factory run` refused for its inputs names the fixed reason `Check intake, adapter, limits and checkpoint` and the command to repeat, never the underlying diagnostic. `factory pause NAME` and `factory stop NAME` record an operator hold: `start`, `verify` and `run` launch nothing, also between plan repair calls, and `factory resume NAME` lifts the hold without repeating finished work. `pause` and `stop` differ only in the recorded label; `stop` is not final. A held `factory run` returns `phase: "held"` with exit code 1. `factory run NAME --adapter FILE.mjs --limits FILE.json` runs Architect, Implementer and Reviewer through your trusted adapter for Standard or Strict.

Keep private records under `.agents/factory/` with the local hook store. The workflow adds an ignore rule if missing and refuses tracked state or ineffective exclusions. Keep your ticket free of secrets. Intake accepts a ticket ID or description. Retain its identity and budget when updating scope.

Read-only reporting also works before intake for an active change. In Markdown, `npx agent-orchestrator-kit factory report NAME` adds a line such as `Checks: 1 passed, 2 failed, 3 unavailable` under **Current checks**. It counts `PASS` as passed, `FAIL` and `TIMEOUT` as failed, and `SKIPPED`, `STALE` and `UNAVAILABLE` as unavailable. With no checks all three counts are zero. The details and `hooks report` are unchanged. Both commands produce identical `--json` for the same evidence. Add `--input ../review.json` for reviewer-authored links and findings in the [hooks report format](agent-hooks.md). Relative paths resolve from the invocation directory.

**Automatic task budgets.** For Standard or Strict, add [a task budget profile](factory-task-budget.md) to the ticket and preview it with `factory triage`. As `factory run --help` explains, new profiles treat calculated token and time targets as advisory unless `taskBudget.mode` is `hard`. Explicit run caps, Reviewer reserves and attempt limits still apply. Factory checks limits between calls. A single call can overspend, and unknown usage or cost stays `null`. An eligible hard token stop can continue via `factory run --raise-tokens TOTAL` without replaying a finished role.

Use `npx agent-orchestrator-kit factory budget-check NAME` to [check one run against the history rules](factory-task-budget.md#check-one-run). This read-only command prints only `status`, `tokens` and `difference` as JSON. Only `confirmed` and `missing` qualify and reveal tokens. A matching ledger gives `difference: 0`. An absent ledger leaves it `null`. For `unreliable`, `duplicate` or `ineligible`, both numbers are `null`.

**Per-role providers.** After Standard or Strict intake, use `factory run NAME --providers FILE.json --limits LIMITS.json` to choose a separate executor for Architect, Implementer and Reviewer. Supply exactly one of `--providers` and `--adapter`. See [provider routing](factory-provider-routing.md) for the map, permissions, Grok options and how to recover when usage is unknown.

With `--providers`, Factory records confirmed Reviewer usage once even if the answer is unreadable or lacks a usable `summary`. This covers Claude, Cursor, Grok through Cursor and the built-in Codex route. For example, 7 tokens and 9 costMicros still count without approval. Missing values stay unknown. Invalid counters invalidate the usage report. A breached limit or an unknown capped value stops the run at `budget`. Otherwise inspect the `uncertain` call manually without replay. The automatic cycle (`factory prompt`) asks again instead when the plan review or the code review answer is no usable verdict, and keeps the reason in a private failure log; see [provider routing](factory-provider-routing.md). Direct Grok and `--adapter` keep their existing protocol.

### Live call monitoring

`npx agent-orchestrator-kit factory status NAME --live [--json]` and `npx agent-orchestrator-kit factory watch NAME --live` add `Live NAME: …` lines after the operator line: role, executor (`adapter`, `codex`, `claude`, `cursor`, `grok-cursor` or `grok`), phase, action, call state, duration, last event, tokens in/out/total and the remaining budget (tokens, cost, repairs). With `--json`, `status` adds a `live` key; existing keys do not change. Without `--live` the output is byte-identical. `watch --live` prints the live lines when role, action, token state or numbers, remaining budget, `running` or the plan check change, not when only the duration grows. Both commands only read files and exit with the same codes as before.

- `last event` is the last Factory event (the call launch), not model activity, so during a call it equals the duration. Factory has no heartbeat from inside the agent.
- `live.running` is `true` only while a role call is proven alive. Between two calls of the same `run` it is `false` even though the `run` process continues; the operator line still shows the process state.
- A `run` resumed from the `planning` phase does not show the `plan-check` step in the live view.
- Tokens stay `awaiting data` until the call ends. For a call without proof that its process is alive, duration and tokens are `unknown (no live proof)`.
- The Codex adapter reports input, output and cached input when available. Cached input is included in the input count. An adapter that reports only a total displays `total N`.
- Without `/proc`, `running` cannot be proven and is shown as `unknown`.
- The journal and the call record are read separately, so the moment a call finishes can show up with a delay.
- The view is not a hard spend limit and never interrupts a call; a call can exceed the remaining budget.
- The journal is `.agents/factory/events/NAME.json` (private, mode 0600, rewritten on each `run`) and stays out of Git. A missing journal shows `monitoring: no data`; an unreadable one shows `monitoring: unknown (journal unreadable)`.

## What Gets Installed

```
your-project/
├── AGENTS.md
├── CLAUDE.md
├── .github/workflows/agent-verify.yml   # CI (default --ci github)
├── .github/workflows/spec-verify.yml    # AI Spec Verifier (--ci github --spec-verify, opt-in)
├── .gitlab/agent-verify.yml             # CI fragment (--ci gitlab)
├── .gitlab/spec-verify.yml              # AI Spec Verifier (--ci gitlab --spec-verify, opt-in)
├── openspec/config.yaml.example         # only when openspec/config.yaml does not exist yet
├── .agents/
│   ├── orchestrator.yaml
│   ├── mcp.json.example                 # Cursor (.cursor/mcp.json) and Claude Code (.mcp.json)
│   ├── amp.settings.json.example        # Amp MCP template (.amp/settings.json)
│   ├── figma.local.env.example          # + github/gitlab.local.env.example (token templates)
│   ├── commands/                        # /opsx:* role commands
│   ├── rules/                           # auto-applied orchestration rules
│   ├── subagents/                       # 12 stage/custom subagents (Cursor/Claude/Amp)
│   └── skills/
│       ├── agent-orchestration/         # Pipeline orchestration
│       ├── openspec-howto/
│       ├── openspec-explore/
│       ├── openspec-propose/
│       ├── openspec-apply-change/
│       ├── openspec-archive-change/
│       ├── openspec-sync-specs/
│       └── spec-workflow-openspec/
├── scripts/sync-local-agent-skills.sh
├── scripts/{memory,figma,github,gitlab,browser}-mcp-launcher.cjs   # stdio MCP launchers (always)
├── scripts/cursor-spend-hook.cjs + cursor-spend-collect.cjs        # Cursor spend capture (always)
├── scripts/pre-commit-gate-check.sh     # installed unconnected; wire with hooks-setup / --hooks
├── scripts/post-pr-verdict-github.sh    # always copied; used only by the GitHub Spec Verifier
├── scripts/verify-specs.sh + post-mr-verdict.sh   # (--spec-verify, opt-in)
├── .cursor/mcp.json                     # local Cursor MCP config
├── .mcp.json                            # Claude Code MCP config
├── .amp/settings.json                   # local only — seeded from amp.settings.json.example the same way
└── .cursor/hooks.json + .cursor/memory.json       # local only — spend hook entries + Memory MCP store
```

### Included in kit

| Category | Contents |
|----------|----------|
| Orchestration | Role-separated pipeline (explore → design → propose → review → apply → verify → archive), `AGENTS.md`, `orchestrator.yaml`, review command |
| OpenSpec skills | All 7 skills for `/opsx:*` workflow |
| IDE sync | Cursor + Claude Code sync script (`--delete` semantics — removes stale skills/subagents/commands) |
| Subagents | 12 exclusive routes: guide/setup/session-handoff, explore/design/propose/review/archive stage agents, and apply implementation/test/code-review agents — native in Cursor + Claude Code, isolated Amp `subagent-*` wrappers |
| CLI gates | `npx agent-orchestrator-kit status` / `gate-check` / `archive` / `handoff` / `metrics` / `memory-setup` — deterministic review-gate, archive, session-handoff, and change metrics (always via `npx`; see `cli-via-npm.mdc`) |
| CI | `agent-verify.yml` — GitHub (default) or GitLab fragment + `prebuild` hook, both run `gate-check` |
| AI Spec Verifier | `spec-verify.yml` + verifier scripts — GitLab or GitHub, opt-in (`--spec-verify`) |
| MCP templates | `.agents/mcp.json.example` (Cursor `.cursor/mcp.json`, Claude Code `.mcp.json`) and `.agents/amp.settings.json.example` (Amp) — five stdio launchers: `memory`, `figma`, `github`, `gitlab`, `browser` |

### Not included (install separately)

| What | How |
|------|-----|
| OpenSpec CLI | `npm i -D @fission-ai/openspec && npx openspec init` |
| Stack skills (Vue, JS, Vite) | `npx frontend-agent-skills install` for vue3 profile |
| Project conventions | Create `.agents/project-conventions/SKILL.md` manually |
| Domain specs | Live in `openspec/specs/` per project |

Git-committed: `.agents/` + `AGENTS.md` + `CLAUDE.md` + `scripts/` + `.github/`
Local only (not committed): `.cursor/` `.claude/` `.amp/`

## IDE Integration

### Amp Code (primary — zero config)

Amp reads `.agents/skills/` and `AGENTS.md` **natively** — no sync needed.

**CLI note:** Amp shells often lack global `openspec` / `agent-orchestrator-kit` on PATH (exit 127). Agents must use `npx …` / `npm run …` — see always-apply rule `.agents/rules/cli-via-npm.mdc`.

1. Install the kit → `AGENTS.md` is created automatically.
2. Amp picks up skills from `.agents/skills/` on session start.
3. Run `npx agent-orchestrator-kit mcp-setup` in the project root to generate local absolute launcher paths in `.amp/settings.json`. Approve the servers in Amp.

**Subagents in Amp:** the kit exposes every `.agents/subagents/<name>.md` as an auto-generated `subagent-<name>` skill. The conductor MUST run the wrapper as an isolated subagent with fresh context and MUST NOT execute its body in the main thread. Edit only the source file and re-run `sync` to regenerate wrappers.

4. Use commands directly:

```
/opsx:explore
/opsx:propose add-feature-name
/opsx:review add-feature-name
/opsx:apply add-feature-name
/opsx:archive
/opsx:sync add-feature-name      # agent-driven merge of the change's delta specs into openspec/specs/ without archiving
```

**Model hints per role** (Amp modes):

| Role | Recommended Amp mode |
|------|---------------------|
| explore | `low` |
| propose | `high` or `ultra` |
| review | `high` or `ultra` |
| apply (complex) | `high` or `ultra` |
| apply (simple task) | `low` |

Switch modes in Amp CLI: `Ctrl+O` → `mode`.

### Claude Code

1. Run sync: `./scripts/sync-local-agent-skills.sh`
2. This creates:
   - `.claude/CLAUDE.md` — project context
   - `.claude/skills/` — all skills from `.agents/skills/` (excluding Amp `subagent-*` wrappers)
   - `.claude/agents/` — custom subagents from `.agents/subagents/` (native Claude Code subagents)
   - `.claude/commands/opsx/` — `/opsx:*` commands from `.agents/commands/`
3. Skills are auto-loaded by Claude Code from `.claude/skills/`. The `.agents/rules/*.mdc` files are synced only to Cursor (`.cursor/rules/`); Claude Code reaches them through the references in `CLAUDE.md` / `AGENTS.md`.
4. Invoke `/opsx:*` or the orchestration skill. The conductor delegates using the mandatory phase/signal routing table rather than relying on description-only selection.

**CLAUDE.md tiers used:**
- Project level: `.claude/CLAUDE.md` (synced from `CLAUDE.md`)
- Personal (optional): `~/.claude/CLAUDE.md` for preferences

**Claude Code subagent config** (optional, in skill frontmatter):

```yaml
---
name: openspec-explore
context: fork
agent: Explore
allowed-tools: Read, Bash
---
```

You can add `context: fork` to explore/review skills for isolated subagent sessions.

### Cursor

1. Run sync: `./scripts/sync-local-agent-skills.sh`
2. Creates:
   - `.cursor/skills/` — all skills
   - `.cursor/rules/` — `.mdc` rule files
   - `.cursor/agents/` — all 12 custom/stage subagents
   - `.cursor/mcp.json` — from `mcp.json.example` (if not present)
3. Rules are applied automatically per `alwaysApply: true`.
4. `/opsx:*` sessions use the mandatory conductor routing table to spawn subagents. Add project-specific subagents in `.agents/subagents/`, add an exclusive route, and re-run sync.

**Memory + optional Figma MCP for Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "memory": {
      "command": "node",
      "args": ["scripts/memory-mcp-launcher.cjs"]
    },
    "figma": {
      "command": "node",
      "args": ["scripts/figma-mcp-launcher.cjs"]
    }
  }
}
```

Token lives in `.agents/figma.local.env` — see [Figma token](#figma-token-optional).

## The Pipeline in Detail

### Role 1: Explorer — `/opsx:explore`

**Mode:** read-only. Cannot edit any files.
**Model:** fast/cheap.
**Purpose:** Understand the problem. Surface options. Choose a direction.

The conductor spawns `codebase-explorer` for repository investigation and stays read-only.

**Exit criteria (before starting Architect):**
- Problem stated in 3–5 sentences
- 2–3 solution options + recommendation
- kebab-case change name chosen
- Non-goals listed

```
/opsx:explore How should we handle bulk camera export?
```

---

### Role 2: Architect — `/opsx:propose <name>`

**Mode:** writes `openspec/changes/<name>/` only. Cannot touch `src/`.
**Model:** strong reasoning.
**Purpose:** Create all change artifacts: proposal, design, tasks, delta specs.

The conductor spawns `spec-architect`; it does not write artifacts in the parent session. It is a thin conductor: it does not research the repo itself, passes the decision brief by path, and after the report only runs the exit gate below without re-reading the artifacts.

**Exit gate:**
```bash
npx openspec validate <name> --strict --type change  # must be ✓
npx agent-orchestrator-kit gate-check --review <name>  # Tier 1 pre-gate: exit 0 before /opsx:review
```

```
/opsx:propose add-bulk-camera-export
```

---

### Role 3: Spec Reviewer — `/opsx:review <name>`

**Mode:** read-only. No code edits.
**Model:** strong (same level as propose).
**Purpose:** Review artifacts. Output **Approve ✓** or **Request Changes ✗**.

Review is **two-tiered**. Tier 1 is deterministic: `npx agent-orchestrator-kit gate-check --review <name>` runs strict OpenSpec validation, the task-contract lint, and structural checks (Non-goals / Acceptance criteria in `proposal.md`, non-empty delta-spec sections); it also warns when the artifacts outgrow the size budget. If Tier 1 fails, the verdict is REQUEST CHANGES without spawning anyone. Only on a Tier 1 pass does the conductor spawn `spec-reviewer` (not `code-reviewer`) for Tier 2 judgment and verify its `review.md` with `gate-check --review-md <name>`. On APPROVE the reviewer also writes `apply-notes.md` (≤ 20 lines of constraints and pitfalls for the implementer).

Tier 2 checks (judgment only — no duplication of Tier 1):
- Consistency proposal ↔ design ↔ tasks
- No scope creep vs Non-goals
- No conflicts with existing domain specs
- Tasks self-sufficient for a blind implementer (Files / Do / Done-when)

```
/opsx:review add-bulk-camera-export
```

**Only after explicit APPROVE can apply start.**

---

### Role 4: Implementer — `/opsx:apply <name>`

**Mode:** conductor; routed specialists write `src/` and tests. Only the conductor marks `tasks.md [x]` after a verified `Status: done` report.
**Model:** strong. Use fast for simple mechanical tasks.
**Purpose:** Implement tasks. One session covers the tasks of the change; split only at a blocker or a context limit.

**Exit gate:**
```bash
npm run build   # must pass
npm run lint    # must pass
# tests: verifier.test_command runs once before the last task is ticked; Done records "tests: N/N" (empty command = skipped with a warning)
```

```
/opsx:apply add-bulk-camera-export
```

---

### Role 5: Verifier — CI (automatic)

**GitHub (default `--ci github`):** installed at `.github/workflows/agent-verify.yml`:

```yaml
- run: npx openspec validate --all --strict
- run: npm run lint --if-present
- run: npm run build --if-present
- run: npm test --if-present
```

**GitLab (`--ci gitlab`):** verify runs through the package manager build lifecycle — no GitHub Actions:

```json
"verify:openspec": "npx openspec validate --all --strict",
"prebuild": "npm run verify:openspec"
```

When CI or a developer runs `npm run build`, npm executes `prebuild` first. DevOps pipelines that already call `npm run build` get OpenSpec validate with zero config changes.

Optional: include `.gitlab/agent-verify.yml` in `.gitlab-ci.yml` for full lint/build/test verify before DevOps owns the root CI file. See kit `templates/.gitlab-ci.starter.yml.example`.

Blocks merge if any gate fails.

Both consumer CI templates (`templates/.github/workflows/agent-verify.yml` and `templates/.gitlab/agent-verify.yml`, installed as `agent-verify.yml`) also run `npx agent-orchestrator-kit gate-check` — see [Deterministic gates](#deterministic-gates-status--gate-check) below. It never fails the pipeline for projects without `.agents/orchestrator.yaml`. (The kit's own repository CI runs only `openspec validate` + `npm test`.)

#### AI Spec Verifier (GitLab or GitHub, opt-in)

```bash
npx agent-orchestrator-kit init --ci gitlab --spec-verify
npx agent-orchestrator-kit init --ci github --spec-verify
```

Installs an AI verification layer on top of the deterministic gates: on every merge/pull request that changes `src/`, an Amp agent reads `openspec/specs/`, checks the changed code against every relevant requirement, posts a **PASS / BLOCKED** comment to the MR/PR, and **fails the pipeline on BLOCKED** — specs become an enforceable merge contract, not just documentation.

Installed files (GitLab):

| File | Purpose |
|------|---------|
| `.gitlab/spec-verify.yml` | CI fragment — hidden `.spec-verify-base` + blocking `spec-verify` job (MR + `src/**/*` only) |
| `scripts/verify-specs.sh` | Collects changed files + specs, builds prompt (project context from `openspec/config.yaml`), calls `amp -x`, writes `artifacts/verdict.json` |
| `scripts/post-mr-verdict.sh` | Posts the verdict as an MR comment via GitLab API |

Installed files (GitHub):

| File | Purpose |
|------|---------|
| `.github/workflows/spec-verify.yml` | Workflow triggered on `pull_request` for `src/**` — same verdict evaluation, `permissions: pull-requests: write` |
| `scripts/verify-specs.sh` | Same script as GitLab — stack-agnostic, reused as-is |
| `scripts/post-pr-verdict-github.sh` | Posts the verdict as a PR comment via `gh pr comment` |

The flag also adds `spec-verify-blocking` to `roles.verifier.gates` in `.agents/orchestrator.yaml`.

Setup after install (GitLab):

1. Include the fragment from `.gitlab-ci.yml`:

```yaml
include:
  - local: '.gitlab/spec-verify.yml'
```

2. Add CI/CD variables (Settings → CI/CD → Variables, masked): `AMP_API_KEY`, `GITLAB_VERIFIER_TOKEN` (project access token with `api` scope).

Setup after install (GitHub): the workflow runs automatically on `pull_request` — just add the repo secret `AMP_API_KEY` (Settings → Secrets and variables → Actions). `GITHUB_TOKEN` is provided by Actions automatically.

Verdict schema (`artifacts/verdict.json`): `pass`, `score` (0–100), `summary`, `findings[]` with `severity` (`error` fails the job), `spec`, `requirement`, `message`, `file`, `line`. The script degrades gracefully — no `src/` changes, no specs, missing `amp` CLI, or missing `AMP_API_KEY` produce a skipped passing verdict and never block the pipeline. Secrets are never logged; `.env`/key/token files are excluded from prompts.

**Conformance report (additive).** The verdict also carries three arrays: `implemented[]` (provided code satisfies a relevant requirement; `message` is the evidence), `missing[]` (a positive requirement is absent or incomplete in a provided file where it is expected) and `scope_creep[]` (provided code does what a requirement or an explicit boundary forbids: SHALL NOT, MUST NOT, an explicit exclusion or non-goal). Each item has `spec`, `requirement`, `message`, `file` (a provided source path or `null`) and `line` (a positive 1-based line of that file or `null`):

```json
{
  "pass": true,
  "score": 97,
  "summary": "Login works; lockout reset is incomplete.",
  "findings": [
    { "severity": "warning", "spec": "openspec/specs/auth/spec.md", "requirement": "Lockout", "message": "Counter is never reset", "file": "src/auth.js", "line": 42 }
  ],
  "implemented": [
    { "spec": "openspec/specs/auth/spec.md", "requirement": "Login", "message": "Password is compared with the stored hash", "file": "src/auth.js", "line": 17 }
  ],
  "missing": [
    { "spec": "openspec/specs/auth/spec.md", "requirement": "Lockout", "message": "Counter is never reset", "file": "src/auth.js", "line": 42 }
  ],
  "scope_creep": []
}
```

- **Classification.** One discrepancy goes to exactly one group: an unmet positive requirement is `missing`, a violated prohibition or exclusion is `scope_creep`. `missing` needs a provided file (`line` may be `null`); when the verifier cannot name one, it writes a warning/info finding about the uncertainty instead. `scope_creep` needs an explicit prohibition, so it is rare; a changed file without a related spec stays an info finding. An empty group does not prove absence: conclusions are limited to the changed source files in the prompt, and behaviour in an unchanged file is outside the verifier's view.
- **Findings stay the gate.** `pass` and `score` are computed from `findings[]` only (unchanged severity gate: any `error` blocks). Every `missing` / `scope_creep` item has exactly one mirrored finding with the same `spec`, `requirement`, `file` and `line`: `missing` → `error` when a SHALL/MUST behaviour is wholly absent from that file, otherwise `warning`; `scope_creep` → `error` for SHALL NOT / MUST NOT, otherwise `warning`. The arrays themselves never change `pass` or `score`; `implemented` items have no finding.
- **Coordinates.** Changed source files are numbered in the prompt from line 1 (blank lines included), so `line` refers to the file in `HEAD`, not to a diff. `"line": null` means the location is unknown; a `null` file means the path is unknown too. The comments show `file:line` only for a known file with a positive integer line, otherwise just the file or `—`.
- **Comments.** The MR/PR comment keeps Summary, Score, status and Findings, then adds `### Implemented`, `### Missing` and `### Scope creep` (columns Spec / Requirement / Evidence / File). A group shows `_None reported._` when the verifier returned an empty array, `_Not reported by this verifier._` when the field is absent, `null` or not an array (a legacy verdict), `_Not checked — verification skipped._` for a skipped verdict and `_Not checked — verifier response was inconclusive._` when the verifier did not return valid JSON (the fallback verdict is marked `"inconclusive": true`, keeps `pass: true` and `score: 50`).
- **Legacy compatibility.** Verdicts without the arrays are read as before, without migration; older consumers ignore the new fields.

Known limitations:

- A response where the JSON object starts on the same line as other text (`Verdict: {…}`) is treated as invalid and gives the inconclusive fallback; the object must start on its own line (markdown fences are fine).
- GitHub limits a comment to 65 536 characters. Large reports can exceed it; `gh pr comment` then fails, the script only prints `Failed to post PR comment` and exits 0.
- The GitLab comment is sent from a temporary file (`curl --data-binary @file`), so the 131 072-byte limit of a single command-line argument does not apply. A refusal by the GitLab API (non-2xx) is only printed; the script exits 0.
- A valid JSON object without a boolean `pass` is stored as is and evaluates as PASS (existing behaviour; no schema validation).

**Warning-only rollout (Phase 1):** uncomment `allow_failure: true` (GitLab) or `continue-on-error: true` (GitHub) to keep the pipeline green while the team builds trust in verdicts, then remove it to enforce blocking (Phase 2).

`update` refreshes the spec-verify files only in projects that already installed them — the feature stays opt-in. Projects that installed spec-verify earlier get the conformance report through the same `update`; no new CI permissions, dependencies or verdict migration are needed.

---

### Deterministic gates: `status` / `gate-check`

Orchestration hard rules (review approval, one active change) used to rely entirely on the agent remembering to check them in chat. Two CLI commands make them checkable and CI-enforceable:

```bash
npx agent-orchestrator-kit status
```

Prints an `archive_after_merge: <true|false>` policy line under the title (when `.agents/orchestrator.yaml` exists), then every active OpenSpec change with task progress (`N/M tasks`), review verdict (`APPROVE` / `REQUEST CHANGES` / `none`), design brief (`brief: yes/no`), a `ready to archive` flag once all tasks are `[x]`, and an **MCP health** section (launcher / env / live config — never prints token values). VCS tools that do not match `git remote origin` show as `skipped (no origin match)`.

```bash
npx agent-orchestrator-kit gate-check [change-name] [--src-glob src/] [--base HEAD~1] [--staged]
```

Fails (non-zero exit) when `pipeline.require_spec_review: true`, the diff against `--base` (or **staged** files with `--staged`) touches `--src-glob`, and the active change has no `review.md` with `Verdict: APPROVE`. When `pipeline.require_design_brief: true` and `src/` changed, it also requires `design-brief.md` (or a `Design: none` line in `proposal.md` for non-UI changes). It degrades gracefully to exit 0 (with a message, not silently) when: `.agents/orchestrator.yaml` is missing, neither review nor design brief is required, the diff can't be computed (e.g. shallow clone), or nothing under `--src-glob` changed. It also warns (never fails) when active changes exceed `pipeline.max_active_changes`. Both consumer `agent-verify.yml` templates (GitHub and GitLab, installed by `init --ci`) call `gate-check` automatically. Pre-commit uses `--staged` so it checks the index, not `HEAD~1`.

```bash
npx agent-orchestrator-kit gate-check --tasks <change-name>
```

Lints the task contract in `tasks.md`: every task needs `Files:` / `Do:` / `Done-when:`, no vague phrasing (`as needed`, `if necessary`, …), and every `Files:` path must exist unless prefixed `new file:`. Behavior follows `pipeline.task_contract` in `orchestrator.yaml`: `warn` (default) exits 0 with warnings, `strict` exits 1 on violations, `off` skips the lint.

```bash
npx agent-orchestrator-kit gate-check --review <change-name> [--json]
```

Deterministic Tier 1 of the review phase: strict OpenSpec validation, the task-contract lint, `Non-goals` / `Acceptance criteria` sections in `proposal.md`, non-empty ADDED/MODIFIED/REMOVED sections in delta specs, and the same heading checks `archive --sync` enforces (a MODIFIED/REMOVED title must exist in the main spec, an ADDED title must not). Human-readable stdout, or `--json` for a `{pass, errors[]}` report.

After change validation and heading checks pass, the gate builds a temporary copy of **all main specs**, overlays the planned delta sync, and runs `openspec validate --specs --strict --json` with the project's installed OpenSpec. The working specs stay untouched; the preview is removed on success and failure. Diagnostics identify specs **after delta sync** or **existing main specs outside this change**. This catches a long MODIFIED requirement and existing blockers before apply, instead of first discovering them at archive. The preview does not validate other active changes; archive still runs its final `--all --strict` check.

**500 characters means one requirement description**, excluding its heading and scenarios. Write one behavior per requirement, examples and edge cases in scenarios, and implementation details in design/tasks. OpenSpec 1.14.1 made this finding a WARNING, which fails `--strict`; older versions such as 1.4.1 emit INFO. The kit preserves the installed validator's severity; INFO is printed in human-readable output and does not fail the gate. Keep strict enabled. Migrate existing long descriptions separately, preserving all behavior and scenarios; do not truncate them or expand an unrelated change to silence a warning. When the gate reports an existing blocker outside the change, report that blocker and the migration needed rather than repeatedly rewriting the current delta.

It also measures `proposal.md`, `design.md`, `tasks.md` and the delta specs in bytes and reports `artifact budget: …` when `tasks.md` is over 60 000 B or their total is over 150 000 B, with the advice to split the change into slices. `pipeline.artifact_budget` sets the mode: `warn` (default) prints a warning and keeps the exit code, `strict` makes it an error (exit 1), `off` skips the measurement.

```bash
npx agent-orchestrator-kit gate-check --review-md <change-name> [--json]
```

Checks `review.md` against the `/opsx:review` schema after Tier 2: exactly one `Verdict:` line (APPROVE or REQUEST CHANGES), a `Previous findings` heading, on REQUEST CHANGES non-empty `Checklist`, `Findings` (Blocker / Major / Minor) and `Required Before Apply`, on APPROVE an `apply-notes.md` of at most 20 lines. A Tier 1 record (`**Source:** gate-check`, no Checklist) only has to be REQUEST CHANGES. Exit 1 with the error list, or `--json` for a `{pass, errors[]}` report. `/opsx:review` runs it after the `spec-reviewer` report instead of checking the headings by hand.

### Pre-commit review gate (optional)

`gate-check` already exists; it is **not** wired to `git commit` unless you opt in. The kit never writes `.git/hooks/` directly.

```bash
npx agent-orchestrator-kit hooks-setup
# or: npx agent-orchestrator-kit init --hooks
```

- If `.husky/` exists, a marked line `sh scripts/pre-commit-gate-check.sh` is appended to `.husky/pre-commit` (idempotent; existing content is kept). `core.hooksPath` is not changed.
- Otherwise the kit writes committed `.githooks/pre-commit` and runs `git config core.hooksPath .githooks`. If `core.hooksPath` is already set to something else, the command refuses and prints a manual line to add.
- Lefthook: add `sh scripts/pre-commit-gate-check.sh` to your pre-commit job yourself (no auto-write).
- `init` without `--hooks` still installs `scripts/pre-commit-gate-check.sh` as a managed file, unconnected.
- Disable: remove the marked line from `.husky/pre-commit`, or `git config --unset core.hooksPath`.
- MVP (`require_spec_review: false`): the hook is a no-op (exit 0).
- Keep `agent-orchestrator-kit` in the project's **devDependencies** so `npx agent-orchestrator-kit` on every commit does not cold-fetch from the registry.

Run `hooks-setup` on each machine (`git config` is local), same as `figma-setup`.

### Agent hook runtime (optional, off by default)

Separate from the Git pre-commit gate above. With `hooks.enabled: true` and `npx agent-orchestrator-kit hooks enable --client claude|cursor|amp`, lifecycle events deliver bound stack skills, give a metrics-neutral recovery briefing and keep a local audit. `hooks bind`, `hooks snapshot`, `hooks status` and `hooks disable` complete the set. Delivery is not compliance: the mandatory manual Read fallback stays. See [docs/agent-hooks.md](agent-hooks.md).

Workflow checks, verification, completion, owned sync, and local notices stay off until each policy is enabled. `mode: observe` reports findings and does not block. `mode: enforce` applies a decision only when that client's verified capability can carry it. Policy `options` are a single-line JSON object. There is no supported switch that turns a lifecycle event into user authorization; Claude, Cursor, and Amp still need the manual resolution below.

Local observe-mode trial, from a project that already has the kit installed:

```bash
npx agent-orchestrator-kit hooks enable --client cursor
npx agent-orchestrator-kit hooks bind --change <name> --role implementer --task 1.1 --session <native-session-id>
npx agent-orchestrator-kit hooks verify --change <name> --session <native-session-id>
npx agent-orchestrator-kit hooks complete --change <name> --session <native-session-id> --confirm-handoff
npx agent-orchestrator-kit sync --owned --target all
```

Set `hooks.enabled: true` and `hooks.mode: observe` before the trial. `hooks verify` runs `verifier.test_command` when the session is bound and reuses a fresh record; an ordinary file write does not start that command. `hooks complete` only stores a receipt with `--confirm-handoff` after you have read the handoff. A later substantive outcome invalidates it, and an agent end stays pending until the worker rechecks. Cursor and Amp can ask for at most one follow-up per work epoch and two for that task and session. Claude's parent stop cannot do that, so rerun `hooks complete` yourself. `sync --owned` keeps a local edit and exits nonzero on a conflict; `update --sync` does the same delivery and skips the shell-sync hint.

For a PR, export a read-only snapshot of the current checks:

```bash
npx agent-orchestrator-kit hooks report --change <name>           # Markdown
npx agent-orchestrator-kit hooks report --change <name> --json    # version 1 JSON
```

Each check is `PASS`, `FAIL`, `TIMEOUT`, `STALE`, `SKIPPED` or `UNAVAILABLE`; a narrowed pass never counts as full, and manual runs without a record stay `UNAVAILABLE`. `--input <file>` adds reviewer-authored links and findings (v1 JSON, public-safe summaries). The `quality: quick|full …` line in the latest handoff is a historical session summary, shown apart from current checks; Quick needs no export. Local worktree records only. See [docs/agent-hooks.md](agent-hooks.md#pr-evidence-report-read-only).

Disable the trial without removing the Git pre-commit gate:

```bash
npx agent-orchestrator-kit hooks disable --client cursor
```

Then set `hooks.enabled: false`. Pending outcomes stay on disk until they expire. Notices are local diagnostics only. Merging a pull request, publishing the package, and rolling the kit out to other repositories stay separate actions. The opt-in after-merge archive job is the existing `archive --if-ready` workflow in [CI archive](#ci-archive-opt-in); this runtime does not call it.

### Optional MCP: GitHub, GitLab, browser

Same pattern as Figma: stdio launcher + gitignored env + committed `.example`. Tokens never go in chat or committed MCP JSON.

```bash
npx agent-orchestrator-kit mcp-setup
```

Detection uses `git remote get-url origin` (https and ssh). `--ci` is ignored.

| Origin hostname | Installed VCS MCP |
|-----------------|-------------------|
| `github.com` | GitHub only |
| `gitlab.com` or hostname contains `gitlab` (self-hosted) | GitLab only; `GITLAB_API_URL=https://<hostname>/api/v4` |
| missing / unrecognized | no VCS MCP (`status` shows skipped) |

Browser MCP (`@playwright/mcp`) is always added unless you pass `--no-browser`. Override detection with `--vcs github` or `--vcs gitlab`.

```bash
npx agent-orchestrator-kit mcp-setup --vcs gitlab --no-browser
```

Then put tokens **only** in the gitignored files (never in chat):

| Path | Git |
|------|-----|
| `.agents/github.local.env` | ignored |
| `.agents/gitlab.local.env` | ignored |
| `.agents/*.local.env.example` | committed |
| `scripts/*-mcp-launcher.cjs` | committed |

### MCP configuration and migration

Run `npx agent-orchestrator-kit mcp-setup` from the project root after upgrading, moving the checkout or changing `origin`. Cursor reads `.cursor/mcp.json` and Claude Code reads `.mcp.json`. Each is seeded separately with Memory and Figma. Both use relative launcher paths. Amp's local `.amp/settings.json` uses absolute paths for Memory, Browser and VCS. Figma and the five-server examples under `.agents/` keep relative paths. Restart clients and approve the servers when prompted. Discovery alone does not establish a working connection.

Setup adds Browser by default. `--no-browser` leaves existing Browser entries in place. In these three JSON files setup removes unselected kit VCS entries and installs the detected VCS or the `--vcs` override. With no match it removes both managed VCS entries. Codex setup still adds the selected servers to `.codex/config.toml`. Check that file manually for stale entries after switching providers.

For Codex Browser, rerun `mcp-setup` without `--no-browser`. Setup upgrades only the exact previous generated `[mcp_servers.browser]` block with `node` and `scripts/browser-mcp-launcher.cjs`. It preserves custom entries, including dotted keys. If you use an inline `mcp_servers = { ... }` map, add any new servers within the map yourself. For a custom Browser entry, merge these names into its `env_vars` list manually, keeping your existing settings.

```toml
env_vars = ["PLAYWRIGHT_MCP_HEADLESS", "PLAYWRIGHT_MCP_ISOLATED", "PLAYWRIGHT_MCP_SANDBOX"]
```

Restart Codex to forward any values you supplied in its environment. Setup stores only the names and grants no permissions. Keep the host sandbox enabled. This change leaves Browser entries in JSON clients unchanged.

In JSON, the CLI recognizes a kit entry by its exact shape — only `command: "node"` and one argument in `args` matching `scripts/<name>-mcp-launcher.cjs`. Amp also recognizes absolute paths ending in that same path, even under a previous project root. Identical custom entries are indistinguishable from generated ones. In Claude and Amp only, the old `npx -y @modelcontextprotocol/server-memory` entry migrates when its only environment setting is `MEMORY_FILE_PATH=.cursor/memory.json` and it has no extra fields. Conflicting entries and invalid JSON are preserved with a warning.

`npx agent-orchestrator-kit status` prints MCP health (`ok` / `not configured` / `skipped`) without token values.

---

### Design intake: `/opsx:design`

Optional phase between explore and propose (or before apply) that captures design into a durable artifact so implement sessions do not depend on live Figma MCP:

```
/opsx:design add-login-form
```

Writes only:
- `openspec/changes/<name>/design-brief.md` — Source, Structure, Tokens, Reference images, Constraints, Confidence notes
- `openspec/changes/<name>/assets/` — reference PNGs

Source fallback: Figma MCP (one pass) → exported images → screenshots → photos. Raster sources must mark inferred values with confidence notes.

**Opt-in gate** (default off — existing projects unchanged):

```yaml
pipeline:
  require_design_brief: true   # gate-check fails without brief when src/ changed
```

Non-UI changes: add this line to `proposal.md`:

```
Design: none
```

**Existing projects after `update`:** the command file `opsx-design.md` is installed automatically. Your `orchestrator.yaml` is never overwritten — add the role and flag manually if you want the gate:

```yaml
pipeline:
  require_design_brief: false   # set true to enforce
roles:
  design_intake:
    command: /opsx:design
    mode: brief-only
    model_hint: strong
```

---

### Quick — `/opsx:quick <name>` for small changes

One session for a small change (1–3 files, one behaviour) that does not need a separate review cycle: propose → light review → apply, with no prompt pasting in between.

- `spec-architect` writes a short proposal (`## Why`, `## What Changes`, `## Non-goals`, `## Acceptance criteria`), contract tasks and a **minimal delta**: one requirement with one scenario. `openspec validate --strict` rejects a change without a delta.
- **`require_spec_review: true`** (node, vue3 and generic profiles): the light review is mandatory. The conductor runs `gate-check --review`, then spawns `spec-reviewer` in quick mode, which writes REQUEST CHANGES only on a Blocker; Major and Minor items go to `apply-notes.md`. The result is a real `review.md` (`**Mode:** quick`), checked with `gate-check --review-md`, so the CI gate and archive accept the change. After one more failed cycle the change moves to the full pipeline (`/opsx:propose <name>`).
- **`require_spec_review: false`** (mvp): no review step.
- Apply is the same as in `/opsx:apply`. The session closes with `## Closed role` `Implementer — quick`; a green quick prints the single `npx agent-orchestrator-kit archive <name> --sync` line.

---

### Archive — terminal first, `/opsx:archive` as fallback

After the PR is merged and CI is green, archive from a terminal — no chat needed:

```bash
npx agent-orchestrator-kit archive add-bulk-camera-export --sync
```

After a green apply (the Implementer closes, every task in `tasks.md` is `[x]`, `## Blocked` is `none`), `handoff <name>` prints exactly this line instead of a next-session prompt; run it once the PR is merged. `/opsx:archive <name>` stays as a fallback for when a terminal or CI was not available.

Archive is a **deterministic CLI**, not an agent workflow:

```bash
npx agent-orchestrator-kit archive <name> [--sync | --no-sync --force] [--if-ready] [--collect]
```

It first runs **Gate 0** and refuses a folder that already looks archived (`archivedAt` set in the change `metrics.json`, or `Next command: none` in `handoff.md`; for a re-opened copy clear the marker and re-run), then checks the gates (APPROVE in `review.md` when required, all tasks `[x]`, target folder free), merges delta specs into `openspec/specs/` (`--sync`: ADDED append, MODIFIED replace, REMOVED delete), moves the change to `openspec/changes/archive/YYYY-MM-DD-<name>`, and runs `npx openspec validate --all --strict` with a full rollback on failure (main specs restored, new spec files deleted, move reverted). With delta specs present you must decide: `--sync` merges, `--no-sync --force` archives without merging, and no flag refuses with exit 1. It finishes by writing the final `handoff.md` (`next_command: none`), updating memory, appending an Archiver session, and printing the same human metrics summary as `metrics <name>`. Archive first checks for [late events from the previous session](#change-metrics). It then collects the locked client’s events in `[pending.startedAt − 120s, now]` for the Archiver. `--collect` still runs every adapter. A legacy `## Metrics` section in the change `handoff.md` is ignored. `/opsx:archive` is the chat fallback: a thin wrapper that calls this CLI, shows its output, and on a refusal prints it and stops; the `spec-archiver` subagent remains only as a fallback when the CLI is unavailable.

**`--if-ready`** is the CI mode of the same command. It prints one `skip: <reason>` line, exits 0 and changes nothing when `pipeline.archive_after_merge` is `false`, the change already looks archived (Gate 0), or it is not ready — the same blockers `status` prints (`tasks incomplete`, `no review.md`, …; a missing `tasks.md` counts as not ready). Otherwise it archives like a normal run, and real failures (an existing target folder, a delta-spec sync conflict, a failed validation) still exit 1. Without `--if-ready` a manual archive ignores `archive_after_merge`.

#### CI archive (opt-in)

A terminal stays the default. The CI templates (`agent-verify.yml`: GitHub job `archive`, GitLab job `agent-archive`) also contain an archive job that is off until you opt in:

1. Set the repository variable (GitLab: CI/CD variable) `AOK_ARCHIVE_ON_MERGE=true`. Without it the job is skipped.
2. Add the secret (GitLab: masked CI/CD variable) `AOK_ARCHIVE_TOKEN` — a token whose user may push to the protected default branch (a branch-protection bypass). On GitHub the job falls back to the workflow token, which can push only to an unprotected branch.
3. Keep `pipeline.archive_after_merge: true` in `.agents/orchestrator.yaml` (the `mvp` profile sets `false`).

On a push to the default branch the job waits for `verify`, runs `archive <name> --sync --if-ready` for every `openspec/changes/<name>/`, and pushes one `chore(openspec): archive merged change [skip ci]` commit with the moved change and its finalized `metrics.json`; `[skip ci]` keeps that push from starting another run.

Known caveats: a Cursor `sessionEnd` hook can append leftover usage to a *local* `metrics.json` after the last persist, which then conflicts with the CI commit (keep the archived copy when you resolve it); two merges in quick succession can make the first push fail as non-fast-forward (the next push to the default branch archives again, or archive from a terminal); the job runs the published `npx agent-orchestrator-kit`, so it needs a kit version that has `--if-ready`.

## Configuration

Edit `.agents/orchestrator.yaml` after init:

```yaml
project:
  name: "My Project"
  agent_language: uk      # response language for agents

pipeline:
  require_spec_review: true
  require_design_brief: false   # opt-in: require design-brief.md when src/ changed
  max_active_changes: 1
  archive_after_merge: true     # policy flag: `status` shows it; `archive --if-ready` and the opt-in CI job honour it; a manual archive ignores it
  task_contract: warn           # tasks.md lint mode for gate-check: warn | strict | off
  artifact_budget: warn         # change size budget for gate-check --review: warn | strict | off (a missing key means warn)
  review_fast_fix: off          # off | on
  src_glob: "src/"              # paths gate-check treats as product code (default for --src-glob)

verifier:
  lint_command: "npm run lint"
  build_command: "npm run build"
  test_command: "npm test"   # optional
```

## Update

Follow the [upgrade instructions](../README.md#update), including the chat rule for existing projects.

`update` only touches kit-managed files (commands, rules, skills). It never overwrites:
- `orchestrator.yaml`
- `openspec/config.yaml`
- `openspec/specs/`
- `openspec/changes/`
- Any project-conventions skills

**Existing `openspec/config.yaml`:** `update` never touches it, and `init` skips `openspec/config.yaml.example` when `openspec/config.yaml` already exists (for example after `npx openspec init`). Add the proposal rule by hand, under `rules.proposal`, so `openspec instructions proposal` tells the architect about the Tier 1 headings:

```yaml
rules:
  proposal:
    - "Always include the exact level-2 headings '## Non-goals' and '## Acceptance criteria' (gate-check --review Tier 1 rejects the proposal without them)."
  specs:
    - "Keep each new requirement description between '### Requirement:' and its first '#### Scenario:' at most 500 characters; headings and scenarios do not count. Use one behavior per requirement."
    - "Preserve existing MODIFIED behavior and scenarios; split old long requirements only in an explicitly scoped migration."
```

Double-quote every rule: an unquoted item that contains `: ` makes OpenSpec drop the whole list for that artifact, and an unquoted ` #` silently cuts the rule short (YAML reads the rest as a comment). A fresh `init --profile node` or `init --profile generic` installs `openspec/config.yaml.example` with these rules from `templates/openspec-config.yaml.example`; `init --force` overwrites an existing `openspec/config.yaml`.

**OpenSpec version consistency:** pin a reviewed local version using `npm install --save-dev --save-exact @fission-ai/openspec@<version>`, commit the lockfile, and use `npm ci` in CI (or the equivalent frozen-lockfile install for your package manager). Avoid mixing a global CLI with a different local version. This kit's own development baseline is pinned to 2.4.1. Main-spec descriptions longer than 500 characters keep their headings and scenarios; the overflow stays in a continuation scenario so strict validation passes. Do not run `openspec update` over the kit's `/opsx` commands or skills. The preview regression suite also supports checking another installed version via `AOK_TEST_OPENSPEC_MODULES=/path/to/node_modules node --test --test-concurrency=1 test/spec-preflight.test.js` without downloading packages during tests. Kit `update` distributes the new rules and skills, but does not upgrade OpenSpec or rewrite consumer specs/config.

### Upgrading from older versions

No re-`init` is needed — `update` + sync is the whole upgrade path:

```bash
npx agent-orchestrator-kit@latest update
npx agent-orchestrator-kit@latest sync   # or: ./scripts/sync-local-agent-skills.sh
npx agent-orchestrator-kit@latest status
```

- CI files are refreshed only where they already exist: `update` rewrites `.github/workflows/agent-verify.yml` / `.gitlab/agent-verify.yml` and the opt-in `spec-verify.yml` + verifier scripts when the project has them, and never creates a workflow for a provider you did not choose.
- Adding the AI Spec Verifier to a project that never had it is a separate opt-in — run it once, then add the `AMP_API_KEY` secret:
  ```bash
  npx agent-orchestrator-kit@latest init --ci github --spec-verify   # or --ci gitlab
  ```
- `update` never edits your CI root file. If `gate-check` does not seem to run on GitLab, check that `.gitlab-ci.yml` still `include`s `.gitlab/agent-verify.yml` (GitHub Actions picks up `.github/workflows/*.yml` automatically).

## Profiles

| Profile | Stack | Extra (separate install) |
|---------|-------|--------------------------|
| `generic` | Any | Orchestration + OpenSpec skills only. `init` still writes the detected JS package-manager commands (`npm`/`yarn`/`pnpm` `lint` / `build` / `test`) into `verifier.*` of `orchestrator.yaml` — non-Node projects edit those three commands after init |
| `vue3` | Vue 3 + Vite + JS | + `npx frontend-agent-skills install` |
| `node` | Node.js | + `npx frontend-agent-skills install --category javascript` |
| `mvp` | Vue 3 demo/spike | + frontend-agent-skills; use `/opsx:quick`, no review gate |

For `vue3`, after kit init also run:

```bash
# Amp (primary — installs directly to .agents/skills/)
npx frontend-agent-skills install --agent amp --yes

# Cursor + Claude Code users — sync local IDE dirs
./scripts/sync-local-agent-skills.sh
```

Or install for all IDEs at once:

```bash
npx frontend-agent-skills install --agent all --yes
```

> **Migrating from `vue-cursor-skills`?** Renamed to `frontend-agent-skills` v2 — same package, old CLI alias still works.

## Figma token (optional)

Factory uses the local Personal Access Token for automatic Figma intake over REST. Manual `/opsx:design` can also use the optional Framelink `figma-developer-mcp` server. **Never paste the token into AI chat.**

### Setup (each developer, once)

```bash
npx agent-orchestrator-kit figma-setup
# open .agents/figma.local.env in the IDE and set:
# FIGMA_ACCESS_TOKEN=figd_...
npx agent-orchestrator-kit figma-status
```

Factory reads the token at capture time. For MCP, restart Codex, Cursor, Claude Code or Amp. The setup command preserves a custom Codex Figma server.

| Path | Purpose | Git |
|------|---------|-----|
| `.agents/figma.local.env` | Your token (`FIGMA_ACCESS_TOKEN`) | **ignored** |
| `.agents/figma.local.env.example` | Template | committed |
| `scripts/figma-mcp-launcher.cjs` | Starts MCP with token from the env file | committed |
| `.mcp.json` → `figma` | Points at the launcher (no secret inline) | committed OK |
| `.codex/config.toml` → `mcp_servers.figma` | Codex launcher registered by `figma-setup` | follow project policy |

Grant `file_content:read` for selected nodes and exports. Where available, optional `file_variables:read` allows retrieval of referenced variable names and modes. See [Figma file endpoints](https://developers.figma.com/docs/rest-api/file-endpoints/) and [Variables API availability](https://developers.figma.com/docs/rest-api/variables-endpoints/). The status command checks local configuration. Permissions are tested on capture.

### Automatic design intake in Factory

Use `factory prompt` with one to six HTTPS Figma selection links (`design`, `file` or `proto` with `node-id`). Factory groups selections by file and version. A link to an entire file prompts for a selection. For a missing source, reply with a selection link, an exported PNG, JPG or WebP path relative to the project, `project` to use existing components, or `none` to opt out. Use `source` at the terminal preview to edit this choice. The manual `figma-fetch` command below is independent.

The approved run creates `design-brief.md` and `assets/` in the OpenSpec change before the run starts. One read-only design-agent call then reads the brief, its images and the project's own UI, and adds its decisions to the brief under `## Design decisions` before the design is frozen: it completes a reference (states, breakpoints, dark mode, accessibility, values marked `inferred`) or, with no reference, designs from the project. It writes nothing, takes at most ten minutes and may use at most a fifth of the ceiling and one dollar. On Codex the reference pictures (`reference.*`, `frame-N.*`, at most six) are attached to the call, because Codex only sees an attached picture. Its cost comes off the run ceiling but is not part of the run totals or the live journal. When it cannot run or its answer is unusable, `design.warnings` says why and the run starts with the brief as captured. These files can contain private design text and images. Check Git diffs before sharing. For Figma, `assets/figma-nodes.json` indexes selected layers, layout, text, styles, component states, available variables, image fills and SVGs. Frame PNGs are required. Unsupported SVG features trigger a 2× PNG export for the affected icons. Missing optional assets are flagged. Later calls read local files only. The design summary in `factory status NAME --json` lists the source type, brief path, file count, warning count and, when the design agent ran, its tokens, cost and the amount taken off the ceiling. Restore any changed references before continuing a paused run.

Capture is limited to 90 seconds, 48 MiB of responses, 16 MiB per JSON response, 12 MiB per image, 10,000 layers and up to 24 image fills and 24 static vector exports. Split large requests into smaller selections. On missing access, failed frame exports or [Figma rate limits](https://developers.figma.com/docs/rest-api/rate-limits/), follow the message, refresh the preview and approve again. No provider runs on a required capture failure.

### CLI

```bash
npx agent-orchestrator-kit figma-setup
npx agent-orchestrator-kit figma-status
npx agent-orchestrator-kit figma-fetch --url "https://www.figma.com/design/FILE_KEY/Name?node-id=1-2" \
  --out openspec/changes/<name>/assets/figma-nodes.json
# large frames: limit tree depth
npx agent-orchestrator-kit figma-fetch --file FILE_KEY --nodes 1:2 --depth 2 --out figma-nodes.json
```

`figma-fetch` uses the Figma REST API (`X-Figma-Token`) and writes JSON for design-brief capture. Live Figma is for design-intake only — apply uses `design-brief.md`.

### Upgrade existing projects

```bash
npx agent-orchestrator-kit@latest update
npx agent-orchestrator-kit figma-setup
./scripts/sync-local-agent-skills.sh
```

## Optional project knowledge

To share a lesson across changes, add `openspec/knowledge.json` at the project root and review the diff in Git. The kit ships without this file.

```json
{
  "version": 1,
  "entries": [
    {
      "id": "read-only-reports",
      "source": "add-pr-evidence-report",
      "kind": "lesson",
      "status": "confirmed",
      "roles": ["Implementer"],
      "paths": ["bin/hooks"],
      "text": "Keep report readers read-only. Avoid store recovery writes when displaying evidence."
    }
  ]
}
```

Run these from the project root, even without an active change. The first prints one advisory lesson. The second succeeds with empty output.

```bash
npx agent-orchestrator-kit knowledge --role Implementer --path bin/hooks/report.js
npx agent-orchestrator-kit knowledge --role Implementer --path src/report.js
```

Repeat `--path` to match any listed path. A confirmed entry must match the canonical role and an exact path or descendant, case-sensitively. Lookup sorts by ASCII ID, collapses whitespace for duplicate detection and returns up to three distinct records. The source slug remains useful after archival. Lookup never opens the source change.

Successful `handoff <name> --restore` uses Next role and the first unchecked task’s comma-separated `Files:` paths, stripping each `new file:` prefix. Missing or invalid context or registry leaves the briefing unchanged. Treat the JSON lines as advice. Quick needs no extra step.

Review each record for accuracy, private details and credentials before committing. Pattern checks cannot catch every disclosure. Use a unique lowercase kebab ID, a change slug as source, and a decision, lesson or example of up to 240 characters on one line. Keep the file within 64 KiB. Mark obsolete records `"status": "stale"` to hide them or remove them in Git. A single invalid entry, even stale, disables the entire file. Use manual lookup to detect validation errors. Remove the file to disable enrichment.

For a pilot, repeat identical Quick tasks from the same starting revision in fresh sessions with the same model and settings, once without the file and once with it. Compare elapsed time, model calls and available input and output token counts per task. Record missing counts as unavailable.

## Optional controlled learning

Factory collects short observations during Standard and Strict work. A repeated pattern in two different changes can produce one local draft for human review. Collection uses existing results without an additional model call, a background process or a search of chat history. It never edits the knowledge registry, rewrites prompts, retrains a model or enables checks. A maintainer decides on a specific revision in an isolated account.

### What gets collected

- **Review.** An independent Reviewer can include a line starting with the exact prefix `LEARNING_V1 ` in a `REQUEST CHANGES` summary. The built-in prompt requests this optional format. Each line carries one compact JSON object. Factory ignores prose and invalid lines. A finding only counts after usage and the final checkpoint are saved. A last finding can count when repairs run out. Uncertain replies, a shared Implementer identity and budget overruns are excluded. A counted finding is not recorded yet: the run holds it in its private checkpoint as a candidate (at most five, the first ones win). At `human-pr` the run result and `factory status NAME --json` (`agents.learningQuestions`) ask two questions about each one: add it to this project's learning file, and is it likely to recur in other tasks of this project? Only two yes answers sent to `learning answer` record it in the private cache; any other answer drops it, and an unanswered candidate stays held and is asked again. No prompt carries a candidate.
- **Tests.** Only a fresh, reserved Factory verification can contribute. Factory requires a stable full failing check, a matching saved run and an unaccepted failure in the current report. It recognizes complete Node TAP 13 output on stdout with a unique top-level test name, a matching failed assertion (`testCodeFailure`, `ERR_ASSERTION`) and a regular project test file with a declaration location. The case key hashes the relative path and exact title. Moving the declaration within the file preserves the key. Examples identify the declaration line. The cache keeps a case hash and report fingerprint without the title, command, stack or log. Partial, ambiguous, nested, skipped, timed-out, signaled, reused, narrowed and stale results are excluded. A plain nonzero exit or a standalone hooks check is insufficient.
- **User corrections.** In an ongoing or restored chat, the parent summarizes a direct explicit correction for a known Standard or Strict change. It clarifies an unknown change, role or path and skips questions, quotes, pasted text and agent replies. Quick, previews, intake, triage, status, watch, reports, gates and ordinary handoff restore do no collection or notification work.

For example, the Reviewer in `report-json` might return this single line.

```text
LEARNING_V1 {"topic":"cli-output","role":"Implementer","path":"bin/report.js","rule":"Keep warnings on stderr.","example":"A warning broke JSON output.","reason":"Tools read stdout as JSON.","benefit":"Imports stay readable."}
```

In `report-export`, a user points out a second warning. The parent sends the equivalent summary on literal stdin. The following command illustrates the same operation for a CLI user. Both workflows must already exist locally. For this kit's source checkout replace `npx agent-orchestrator-kit` with `node bin/agent-orchestrator.js`.

```bash
npx agent-orchestrator-kit learning record-correction report-export --json <<'JSON'
{"topic":"cli-output","role":"Implementer","path":"bin/report.js","rule":"Keep warnings on stderr.","example":"The importer rejected an extra line.","reason":"Tools read stdout as JSON.","benefit":"Imports stay readable."}
JSON
```

The answers to the learning questions go to the same place. Send only the answered candidates; a wrong field, an unknown or repeated `ref` or a missing answer refuses the whole input and changes nothing. The command works only for a finished task (`human-pr`) while no call for it is running, and it writes nothing outside the project's `.agents/factory/`.

```bash
npx agent-orchestrator-kit learning answer report-export --json <<'JSON'
{"answers":[{"ref":"<ref from learningQuestions>","add":true,"recurs":true}]}
JSON
```

It prints `{"change","recorded","dropped","pending"}` and announces no draft: when the recorded pattern now has examples from two changes, the draft is announced at the next outer result or by `learning scan`.

Use JSON serialization for literal stdin. Never interpolate feedback into shell code. The correction accepts one UTF-8 object up to 4096 bytes including at most one final newline. Each review payload has the same byte limit within a 4096-character summary. Supply exactly these seven strings. Use a lowercase slug of up to 64 characters for `topic`, a canonical role (`Reviewer` maps to `Spec Reviewer`), a project-relative path up to 180 characters and four safe single-line texts of 1–240 characters each. Leave out secrets and personal data. Factory derives the channel, full change name (up to 100 characters) and SHA-256 reference. The first example per change and pattern wins across channels.

An outer run, verify, resume, confirmed prompt launch, continuation or successful correction can show one unseen revision in key order. The CLI and chat show two linked examples, rule, role, path, reason, benefit, references, digest and collision warnings. In JSON look for `learningSuggestion`, including `draft` and `comparison`. Even a blocked draft can be shown. All peers participate in comparison, including those outside the displayed result. The local status is `draft-only` and the protected decision status is `unchecked`. Run `learning scan` for every local draft after a missed notification.

### Private local cache

The project cache is `.agents/factory/learning/cache.json`. Factory checks that Git ignores the directory, cache, lock and temporary files and tracks nothing there. Normal Factory setup prepares the ignore rule. Direct writers require it in advance. The learning writer never edits ignore rules. The cache directory must be private (0700) and files use 0600. Unsafe paths, links, corrupt input, lock failures or unavailable Git can prevent collection. Automatic failures return a fixed warning and preserve the main task result. Explicit corrections report refusal.

Updates use an exclusive lock and atomic replacement. The cache holds at most 128 observations and 128 announcement digests within 64 KiB of UTF-8. It drops the oldest entries in each list at its count limit, then older marks followed by observations to fit the byte limit. A lost mark can cause another notification. Evicted observations can change the available drafts. Stop writers before recovery. Quarantine damaged data privately outside the repository, verify permissions and Git exclusions and let the next write create a fresh cache. Never publish the cache. Removing it does not remove protected decisions.

### Curated inputs

You may also maintain a reviewed `openspec/learning.json` in Git. This optional version 1 file remains read-only to Factory. Each incident summarizes an existing artifact. A review or correction names its finding or edit in `ref`. A failed check also requires the report `fingerprint` and failed `check` key from `hooks report --json`. For example, a project can keep these two patterns.

```json
{
  "version": 1,
  "incidents": [
    {
      "source": "add-pr-evidence-report", "ref": "review-major-1", "kind": "review",
      "topic": "hook-writes", "role": "Implementer", "path": "bin/hooks",
      "rule": "Keep hook report readers free of store writes.",
      "example": "Read the store snapshot without recovery.",
      "reason": "Reports run on every hook call.",
      "benefit": "Displaying evidence never changes it."
    },
    {
      "source": "add-hook-recovery", "ref": "report-1", "kind": "check",
      "fingerprint": "0000000000000000000000000000000000000000000000000000000000000000",
      "check": "read-only-report",
      "topic": "hook-writes", "role": "Implementer", "path": "bin/hooks",
      "rule": "Keep hook report readers  free of store writes.",
      "example": "The report check failed after a recovery write.",
      "reason": "The check flags writes during display.",
      "benefit": "The check stays green."
    },
    {
      "source": "add-hook-recovery", "ref": "edit-1", "kind": "correction",
      "topic": "naming", "role": "Implementer", "path": "bin/hooks",
      "rule": "Name report helpers after the data they read.",
      "example": "readSnapshot instead of load.",
      "reason": "A maintainer renamed the helper.",
      "benefit": "Fewer review comments."
    },
    {
      "source": "add-pr-evidence-report", "ref": "review-minor-2", "kind": "review",
      "topic": "naming", "role": "Implementer", "path": "bin/hooks",
      "rule": "Name report helpers after the data they read.",
      "example": "readEvidence instead of get.",
      "reason": "The reviewer asked for clearer names.",
      "benefit": "Fewer review comments."
    }
  ]
}
```

The fingerprint above is a placeholder; copy the real value from the failed report. Validation reuses the registry rules: closed fields, lowercase slugs for `source`, `ref`, `topic` and `check`, a canonical role, a project-relative path, single-line text of 1-240 characters without secrets, a regular file within 64 KiB and no symlinks. Reusing a `source`/`ref` pair with different content invalidates the whole file. Review every line for accuracy and private details before committing.

### Scan

Incidents group by topic, role, path and normalized rule. Normalization trims, collapses whitespace and lowercases the rule. Paraphrases can form different groups. Two distinct sources are required. Curated entries retain the original 64-character source limit. All distinct curated references for a change take precedence over redundant automatic evidence for the same pattern. Inconsistent reuse of a source and reference invalidates the input.

Version 2 drafts pair every sorted reference with its example. The SHA-256 revision digest covers the full body, including the second example. Historical version 1 decisions remain readable, including decisions based on multiple references from one change. A protected scan also checks the old projection using the original first example and references. A matching approval, rejection, replacement or disable stays closed. A genuinely new source can yield a successor.

```bash
npx agent-orchestrator-kit learning scan            # draft-only, text
npx agent-orchestrator-kit learning scan --json     # draft-only, JSON
```

With the file above, the scan prints two drafts. The review and the failed check form the `hook-writes` draft. The correction and the second review form the `naming` draft. Each draft header starts with its 64-character digest. Remove one incident from a pair and that draft disappears.

Without `--project` the scan is draft-only. It compares drafts with other pending drafts and with confirmed `openspec/knowledge.json` entries for the same role and an equal or nested path, but it never opens the ledger. It cannot tell whether a draft was already approved, rejected or disabled. Draft-only output is a proposal, never authoritative advice, and copying it elsewhere grants no authority.

### Authority boundary

Decisions require a separation the tool cannot verify:

- **Separate trusted installation and account.** The maintainer uses a dedicated OS account with a trusted, separately installed CLI. Agents have no write or execute access to that account, its checkout or its installation. **Account separation between agent and maintainer is an operational prerequisite the tool cannot verify.** An agent running as the maintainer uid can decide too.
- **Admin provisioning.** An administrator creates the ledger once per project. The fixed root `/var/lib/agent-orchestrator` must be owned by root and not writable by group or others, and so must every ancestor. The per-project directory must be owned by the maintainer and have mode `0700`. Environment variables and `HOME` never change the location.

  ```bash
  sudo install -d -o root -g root -m 0755 /var/lib/agent-orchestrator
  sudo install -d -o maintainer -g maintainer -m 0700 /var/lib/agent-orchestrator/my-project
  ```

  `maintainer` and `my-project` are examples. The project slug must be lowercase kebab case. The root account cannot decide.
- **Reviewed data transfer.** Bring `openspec/learning.json` and `openspec/knowledge.json` into the maintainer checkout only through a reviewed change, such as a merged commit. Approve and reject recompute drafts from that checkout, the current directory, so a digest must still match the reviewed inputs.

Without this isolation, keep collection, export and inspection local. `learning list` and `learning decide` refuse with a non-zero exit when `--project` is missing or invalid, when the platform is unsupported, or when the ledger is missing, wrongly owned or has unsafe permissions.

### Reviewed transfer

In the workspace, export automatic evidence to a new private file outside Git. Use a directory accessible only to the operator. This example creates a fresh one.

```bash
private_dir=$(mktemp -d) || exit 1
(umask 077 && npx agent-orchestrator-kit learning export --json > "$private_dir/evidence.json")
```

Inspect the file for accuracy and private information. It contains only `version` and `observations`, with up to 128 records and 64 KiB including the newline. Treat every claim as untrusted. Transfer the inspected file securely to the maintainer, who verifies the original findings and uses a trusted checkout with the reviewed curated files. Set `EVIDENCE` to that private copy's path. Use the separately installed trusted CLI from the maintainer's PATH.

```bash
agent-orchestrator-kit learning scan --project my-project --evidence-stdin --json < "$EVIDENCE"
```

Review **all** drafts and collisions. Set `DRAFT` to the desired `draft.digest` and `SET` to the separate top-level `evidenceDigest` from that protected scan. The first command below assumes the approval requires exactly one acknowledgement, `cli-error-isolation`. Omit `--ack` if none are required. For rejection use the second command alone and pass no acknowledgements.

```bash
agent-orchestrator-kit learning decide approve "$DRAFT" --project my-project --reason "Verified both reports." --ack cli-error-isolation --evidence-stdin --evidence-digest "$SET" < "$EVIDENCE"
agent-orchestrator-kit learning decide reject "$DRAFT" --project my-project --reason "The examples need different fixes." --evidence-stdin --evidence-digest "$SET" < "$EVIDENCE"
```

The transfer replaces any local automatic data in that checkout. The evidence digest covers the project and both complete sorted inputs, including shadowed and single-source claims. The protected writer compares it under the ledger lock and rechecks the pending revision, all peers, active advice and the current registry. Removing a conflicting peer requires review again even if the target digest stays the same. Repeat the scan whenever the set changes. Without a transfer, nonempty local automatic data also requires `--evidence-digest`. Curated-only decisions retain their previous syntax. List and disable need no source data. Approval records advice. Making it available in `openspec/knowledge.json` or binding a registered check is a separate action.

### Commands

```bash
npx agent-orchestrator-kit learning record-correction <change> [--json]
npx agent-orchestrator-kit learning answer <change> [--json]
npx agent-orchestrator-kit learning export --json
npx agent-orchestrator-kit learning scan [--project <slug> [--evidence-stdin]] [--json]
npx agent-orchestrator-kit learning list --project <slug> [--json]
npx agent-orchestrator-kit learning decide <approve|reject> <digest> --project <slug> --reason <text> [--evidence-stdin] [--evidence-digest <hash>] [--ack <id>]...
npx agent-orchestrator-kit learning decide disable <digest> --project <slug> --reason <text>
```

- `scan --project` also compares drafts with active advice, hides decided revisions and reports the complete evidence digest. For curated-only decisions, supplying this digest is optional and the writer checks it when present.
- `list` prints the ordered history (sequence, action, digest, uid, UTC time, acknowledgements and rationale) and, separately, the active advice.
- `decide` appends one immutable event with the full draft, digest, action, uid, UTC time, rationale and acknowledgements. Approval replaces earlier active advice with the same key. Rejection closes a pending revision and keeps the active one. Disable retires the active revision by its stored digest, even after its incidents were removed. A decided digest never reopens, and a changed draft gets a new digest that needs a new decision.

Example session as the maintainer, from the protected checkout with the file above:

```bash
npx agent-orchestrator-kit learning scan --project my-project
npx agent-orchestrator-kit learning decide approve <hook-writes-digest> --project my-project --reason "Two independent incidents agree."
npx agent-orchestrator-kit learning decide reject <naming-digest> --project my-project --reason "Naming is a style preference."
npx agent-orchestrator-kit learning list --project my-project
npx agent-orchestrator-kit learning decide disable <hook-writes-digest> --project my-project --reason "Superseded by a store API change."
```

### Conflicts and acknowledgements

Approval is blocked when a draft duplicates the normalized text of another pending draft, active advice or a confirmed registry entry, or when it disagrees with a pending or active rule on the same topic, role and overlapping path. The scan names each collision. Resolve duplicates and conflicts by editing or removing incidents through a reviewed change, or by rejecting or disabling the other revision. A confirmed registry entry with different advice for an overlapping path appears as `acknowledge <id>`. Approve with one `--ack <id>` per listed entry. Missing, unknown or surplus ids are refused.

### Backup, rollback and recovery

Back up the per-project directory with its owner and mode, for example with `tar` run by the administrator. Events are numbered JSON files written by atomic rename. The writer checks the complete event including formatting and newline against 256 KiB before retiring a binding. Malformed, missing or out-of-order events stop protected operations. To roll back, disable active advice and retain a reader that supports both snapshot formats. Removing curated inputs leaves automatic observations intact. Never edit or delete events by hand.

Decisions take an exclusive `.lock` file in the project directory. If a process crashes while holding it, later decisions report that the ledger is locked. After confirming that no decision is running, the maintainer must remove the stale `.lock` manually.

## Optional rule enforcement

Learning advice stays advisory. The `rules` command lets a maintainer bind one active advice revision to a registered, versioned check, measure it, and only then opt into blocking. Bindings are explicit: nothing binds, promotes or blocks automatically, and untrusted text in `openspec/learning.json` cannot activate a check. A check applies to every edit under the approved path from the draft scope, whoever makes it.

### Checks

| Check | Scope | Finds |
|-------|-------|-------|
| `trailing-space-v1` | Line | ASCII space or tab at the end of an added text line (CR of CRLF ignored). |
| `trailing-space-v2` | Line outside Markdown | Same counting as v1. Excludes entire files ending in `.md`, `.mdc` or `.markdown` (case-insensitive), including genuine mistakes. Files such as `notes.md.js` remain eligible. |
| `private-import-v1` | File, `.js` only | A new static specifier with a path segment named `private`: `import ... from '...'`, side-effect `import '...'` and `export ... from '...'`. `require` and dynamic `import()` are not checked. Whole files are compared, so moving an existing import is harmless. |

Opt in by selecting `trailing-space-v2` for a fresh observation. Upgrade all readers first because older readers reject projections with unknown checks. Existing v1 bindings stay unchanged. A Markdown-only sample has no eligible files, so observation cannot start and an existing v2 check reports `skipped`.

Only new findings count, so old violations survive unrelated edits. Architecture coverage is file-only: factory plan section 4 is delivered here only as the file-scoped `private-import-v1` check. Dependent-module and project-wide analysis are deferred. A broader check needs a new versioned id and a new observation.

### Projection and trust

The ledger stays private. Readers see only a small projection that the maintainer CLI publishes:

```bash
sudo install -d -o root -g root -m 0755 /var/lib/agent-orchestrator-rules
sudo install -d -o maintainer -g maintainer -m 0755 /var/lib/agent-orchestrator-rules/my-project
```

Every ancestor must be owned by root and not writable by group or others. The project directory is owned by the same non-root maintainer account that owns the learning ledger, mode `0755`. `rules.json` inside it is a regular single-link file owned by that account, mode `0644`, at most 64 KiB. It lists bindings (digest, approved path, check id, mode, initial counts) and reveals paths and counts to every reader, so provision it only for suitable projects. The same [authority boundary](#authority-boundary) applies: separate accounts, a trusted separately installed CLI, and `rules observe`/`rules enforce` only from a trusted maintainer clone.

### Commands

```bash
npx agent-orchestrator-kit rules observe <digest> --check <id> --base <sha> --project <slug>
npx agent-orchestrator-kit rules enforce <digest> --check <id> --project <slug>
npx agent-orchestrator-kit rules check (--staged | --base <sha>) [--json] --project <slug>
```

- `observe` requires active advice, samples every in-scope file between the full base commit and `HEAD`, prints the counts and publishes the binding in observe mode. One binding per digest; rebinding is refused.
- `enforce` promotes that exact observed digest and check while the advice is still active.
- `check` reads the projection fresh and reports per digest, check and mode: eligible files, new findings and an outcome. `--staged` compares `HEAD` to the index; `--base` compares a full commit to `HEAD`.
- Refused mutations exit 1; a malformed slug, option-like values or bad arguments are usage errors with exit 2.

| Outcome | Meaning | Exit |
|---------|---------|------|
| `blocked` | Confirmed finding of an enforced binding | 1 |
| `observed` | Finding of an observed binding | 0 |
| `unavailable` | Gap: absent, unsafe or invalid projection, bad check arguments, missing or zero base, Git limits or read failures | 0 |
| `clean` | Eligible files, no findings | 0 |
| `skipped` | No bindings or no eligible files | 0 |

Outcomes take that priority per binding and overall. Gaps stay visible with a reason code even when a finding blocks. Only `blocked` exits 1.

Example in a trusted maintainer clone, after `learning decide approve`, where the commits after `<full-sha>` add an `import` from a `private` path under the approved path:

```bash
npx agent-orchestrator-kit rules observe <digest> --check private-import-v1 --base <full-sha> --project my-project
npx agent-orchestrator-kit rules check --base <full-sha> --project my-project      # observed, exit 0
npx agent-orchestrator-kit rules enforce <digest> --check private-import-v1 --project my-project
npx agent-orchestrator-kit rules check --base <full-sha> --project my-project      # blocked, exit 1
npx agent-orchestrator-kit learning decide disable <digest> --project my-project --reason "Rule retired."
npx agent-orchestrator-kit rules check --base <full-sha> --project my-project      # skipped, exit 0
```

Disabling goes through `learning decide disable`, which retires the binding before the ledger event. If the ledger write fails after removal, the advice is left unbound; observe again to recover.

### Git hook and CI

Hook: sync the managed `scripts/pre-commit-gate-check.sh` with `npx agent-orchestrator-kit update`, then set `AOK_RULE_PROJECT=my-project` in the committing environment. After a successful staged review the hook runs `rules check --staged --project "$AOK_RULE_PROJECT"` and forwards its output and exit code. Without the variable nothing changes.

CI exists only in this kit repository's own `.github/workflows/agent-verify.yml`; the consumer template installed by `init` is unchanged. Its `rules` job runs after a successful `verify` when the repository variable `vars.AOK_RULE_PROJECT` is set, on `[self-hosted, linux, aok-rules]`, with `contents: read` and the PR base or push `before` SHA. Before setting the variable:

- Provision isolated, disposable self-hosted Linux VMs labeled `aok-rules`, without secrets, ledger access or elevated privileges.
- Before registering each VM, read-only bind mount only the live project directory at `/var/lib/agent-orchestrator-rules/<slug>`, preserving numeric owner ids.
- Enable it only for trusted PR sources or private repositories: the job runs PR code (`npm ci --ignore-scripts`, then the checkout CLI) on the runner.

Without an `aok-rules` runner the job stays queued and does not affect `verify`. An absent mount reports `unavailable` with exit 0.

### Limits and rollback

- CI is advisory against a PR that edits the checkout CLI, since it runs the evaluator from that checkout.
- Local commits can bypass the hook with `git commit --no-verify`. Offline or copied projections can go stale and are unsupported.
- To roll back, disable the advice through `learning`, then unset `AOK_RULE_PROJECT` and `vars.AOK_RULE_PROJECT`. Retire all bindings before downgrading the kit that writes the ledger.

## Memory MCP — Shared State Between Sessions

Each role starts a fresh session. OpenSpec artifacts remain the source of truth; Memory MCP and `openspec/changes/<name>/handoff.md` are the phase index used to resume without re-explanation.

**Standard entities to save:**

```
Change:add-bulk-export     status: spec-approved, tasks: 0/7, last_role: reviewer, review: APPROVE
Decision:export-format     chosen: xlsx, reason: matches existing reports
Handoff:add-bulk-export    next_role: implementer, next_command: /opsx:apply add-bulk-export,
                           session_count: 2, summary: ..., blocked: none
```

Session boundaries are **parent-driven** (no routine subagent): every `/opsx:*` session restores via `npx agent-orchestrator-kit handoff --restore` (the CLI briefing already reads memory.json and `handoff.md`), falling back to reading `handoff.md` directly if the CLI fails. At exit the parent itself writes `handoff.md`, runs `npx agent-orchestrator-kit handoff <name>` (upserts `.cursor/memory.json` with an absolute path), and pastes the CLI stdout prompt. The `session-handoff` subagent is spawned only when the CLI path fails; Memory MCP is an optional mirror. The prompt is self-contained — Amp often skips Memory MCP, so the next thread must be able to work from the pasted text alone. Never configure Memory with a relative `MEMORY_FILE_PATH`; use `scripts/memory-mcp-launcher.cjs` (`npx agent-orchestrator-kit memory-setup`). The next phase always starts in a new chat. The canonical Session Start / Exit protocol lives in one place — `.agents/rules/session-handoff.mdc` — and the `/opsx:*` commands reference it instead of duplicating it.

### Change decisions (`decisions.md`)

Session decisions accumulate in git-tracked, append-only `openspec/changes/<name>/decisions.md`. That file is the canon visible in a PR/MR; Memory `Decision:*` is a **file → Memory** mirror only.

```bash
npx agent-orchestrator-kit handoff add-bulk-export
# appends dated bullets from handoff.md ## Decisions (skips duplicates; same topic + new text → new row)
npx agent-orchestrator-kit handoff add-bulk-export --restore
# prints decisions from the git file (or `decisions: none` if the file does not exist)
```

`Decisions: none` does not create the file. Re-running persist with the same handoff does not duplicate rows. A later revision of the same topic is a new line; the old line stays. `update` does not migrate historical Memory entities into the file.

### Checkpoint and recovery briefing

Checkpoint after a finished task, an important decision or a `code-reviewer` verdict:

```bash
npx agent-orchestrator-kit checkpoint add-bulk-export --task 2.1 --done "wired the exporter" --next "start 2.2"
```

State lives in git-tracked `openspec/changes/<name>/checkpoint.json` (atomic write, unchanged state is a no-op). Decisions stay there until Session Exit lists them under `## Decisions`; `checkpoint` never writes `decisions.md` and never touches `metrics.json`.

When `handoff <name> --restore` prints `UNPERSISTED SESSION`, a `RECOVERY BRIEFING` follows: facts, unknowns, contradictions, gaps and questions, each tagged with its source (`tasks.md`, `checkpoint.json`, `handoff.md`, `review.md`, `decisions.md`, git). Review currency needs a committed `review.md` plus git history; without both it is reported as unknown. The briefing is advisory and read-only - it changes no canonical file, and transcript or LLM extraction is not part of it.

### Cloud agent handoff (Phase 3)

Every persist writes a `## Runtime` section to `openspec/changes/<name>/handoff.md`:

```
## Runtime
- runtime: local|cloud
- agent_id: <id|none>
```

Detection is a fixed chain (no TTY / `CURSOR_AGENT` magic): `--runtime` → env `AOK_RUNTIME` → `CLOUD_ENV_MARKERS` (starts with `CURSOR_BACKGROUND_AGENT`) → existing `## Runtime` in the file → `local`. `agent_id` uses `--agent-id` → `AOK_AGENT_ID` → existing value → `none`. Invalid `--runtime` (not `local` or `cloud`) exits non-zero. Legacy files without Runtime stay valid; the next persist appends the section.

Configure a cloud agent once:

```
AOK_RUNTIME=cloud
AOK_AGENT_ID=<vm-or-run-id>
```

`--cloud-check` is a **separate** branch of `handoff`, never part of persist (persist has just rewritten `handoff.md`, so the tree is always dirty at that point). It verifies (1) `git status --porcelain -- openspec/changes/<name>/` is empty and (2) the current branch has an upstream with no unpushed commits. Verdict: `cloud` + any failure = non-zero; `local` + the same failure = warning + exit 0; clean = exit 0. The CLI never runs `git commit` or `git push`.

Cloud Session Exit order:

```bash
npx agent-orchestrator-kit handoff <name> --runtime cloud
git add openspec/changes/<name>/
git commit
git push
npx agent-orchestrator-kit handoff <name> --cloud-check   # require exit 0
```

Persist with `runtime: cloud` prints those four steps on stderr; stdout stays the pure `/opsx:` next-thread prompt. Local persist is unchanged.

### Change metrics

Every change accumulates git-tracked `openspec/changes/<name>/metrics.json` — the data source for planning the next feature: how long each phase took, how many sessions it needed, what it cost.

Schema v2 stores compact `sourceIds`, `sourceTotals`, and `byModel` per session instead of `sessions[].sources`. This is **BREAKING** for readers of the old event arrays. v1 files are normalized in memory without rewriting; run `npx agent-orchestrator-kit metrics <name> --migrate` for a schema-only rewrite that preserves existing numeric fields and aggregates.

**Historical spend warnings.** `metrics <name>` writes warnings about unreliable token totals and derived cost estimates to stderr in text, `--json` and `--summary-json` modes. Reading metrics leaves stdout, recorded amounts and ledger files unchanged.

- **Codex** — A source key without a corresponding `sourceSessions` entry can reflect [older accounting that combined multiple threads](https://github.com/makshc2/agent-orchestrator-kit/blob/main/docs/spec-reviewer-tokens.md). The warning flags a risk regardless of the date. It cannot establish whether that source was counted twice.
- **Claude** — The warning counts distinct rows shared with other active or archived changes in this project copy. In the [five archived ledgers examined](https://github.com/makshc2/agent-orchestrator-kit/blob/main/docs/claude-spend-attribution.md), four shared the same five rows. The fifth had no overlap. Avoid adding totals across affected changes. The ledgers cannot establish which change owns each row.

These checks use compact v2 adapter records with unambiguous platform evidence. Missing or unreadable records can hide overlaps. A silent read does not certify the totals.

**Directory access.** If the CLI can read the named ledger but cannot list `openspec/changes` or `openspec/changes/archive` (`EACCES`), it reports incomplete history on stderr. Both `--json` and `--summary-json` still produce a single JSON document, including with `--collect`.

Cursor and Amp can still contribute. Claude skips collection if it cannot check for duplicate rows. Codex defers its increment if its own scan cannot establish the previous maximum. A single unreadable sibling file blocks only Claude. Restore access and run `npx agent-orchestrator-kit metrics NAME --collect` while the affected session is still the latest one. Only records still available within its collection window can be recovered.

- **`session.model`** — source product id wins when any collected source has a model; `--model` / `AOK_MODEL` apply only when sources have no model. Never a Closed role.
- **Session start** — `handoff --restore` writes a `pending` marker (`startedAt`, expected role).
- **Session end** — `handoff <name>` closes the pending session. Its collect lower bound is `--started-at` or `pending.startedAt` minus 120 seconds; without either it is the previous `endedAt`, or `createdAt` for the first session, with no open-ended scan. Amp usage totals and fresh Cost are authoritative; Claude JSONL is deduplicated by `message.id` across every `metrics.json` of the project copy (active changes and the archive): the first ledger written owns a row and later changes skip it with a stderr note. Collection includes subagents and accepts cwd descendants; an unreadable sibling ledger stops Claude collection for that run. Claude uses a versioned Anthropic list-price estimate with cache split; Amp without Cost uses the same model table or the $3/$15 fallback. Estimates never enter billed `costUsd`.
- **Archive** — `archive <name>` checks the previous session for late events, then collects the locked client (Cursor hook, Amp export and usage, Claude JSONL or Codex rollout) in `[pending.startedAt − 120s, now]` for the Archiver. On success it creates or finalizes `metrics.json`, sets `archivedAt`, appends the Archiver session and prints the same human summary as `metrics <name>`. It ignores a legacy `## Metrics` section in `handoff.md`.
- **`sessionEnd` leftover** — `scripts/cursor-spend-collect.cjs` also reads the newest `openspec/changes/archive/*-<name>/metrics.json` when the active change folder is gone, so a late hook after archive still attaches. `stop` / `afterAgentResponse` run the same leftover after a successful jsonl append. When `last.threadId` is non-empty, leftover keeps only rows whose `conversationId` matches that id (empty/`null` threadId stays time-only). In a multi-root window leftover walks every candidate that has `openspec/changes`, reading that root’s jsonl. Aggregates write `costUsdEstimated` with 4 decimal places. Each `phases.<phase>` stores `startedAt` / `endedAt` / `leadTimeMs` from that phase’s sessions; `durationMs` stays the work-time sum and does not clone `totals.leadTimeMs`.
- **Late events in the CLI** — Before collecting the new session, `handoff` and `archive` check the previous session from `endedAt` through `endedAt + 120s`, including both endpoints. If `pending.startedAt` is at or before that limit, the check stops **before** `pending.startedAt`. An event exactly at that start belongs to the new session. With a nonempty `threadId` and a pending start, the check always stops just before that start, even beyond 120 seconds. The new session’s 120-second lookback is separate. [Claude boundary tests](https://github.com/makshc2/agent-orchestrator-kit/blob/main/docs/claude-spend-attribution.md#межі-дозбору-claude) show the effect of a one-millisecond difference.
- **Collection modes** — By default, the late-event check uses `last.platform` and, for Amp, the thread identity from `threadId` or `sourceIds`. Fresh Amp usage totals, Models, and Cost replace cached values. On `handoff` and `archive`, `--collect` enables all four adapters without changing these time boundaries. The separate `metrics <name> --collect` command backfills the last session from its `startedAt` through now, falling back to its `endedAt` or the ledger’s `createdAt` if needed.
- **Cursor `conversationId`** — restore writes `CURSOR_CONVERSATION_ID` into `pending.threadId`; Cursor collect and sessionEnd leftover skip rows whose `conversationId` does not match when a filter id is present (`last.threadId` on leftover).
- **Canonical role** — `session.role` and `pending.role` store the first known token (`Explorer`, `Architect`, `Spec Reviewer`, `Implementer`, `Archiver`, `Design Intake`); Closed role in `handoff.md` MAY keep a sentence after `—`.
- **Platform** — `--platform` → `AOK_PLATFORM` → **pending client from `--restore`** → host env (Amp / Cursor / Claude Code) → collected sources (`cursor|claude|amp` only). Invalid `--platform` fails before persist/move.
- **Locked client** — `--restore` records `pending.platform` and Amp `pending.threadId` before phase work. Persist follows that client’s flow even if persist runs in another shell (no `AMP_*` / `CURSOR_*`). Amp: `amp threads export` plus `amp threads usage --details` (`AOK_AMP_BIN`) and local `threads/*.json`. Export supplies `model` / tokens / `agentMode`; usage supplies billed `$`. If Amp runs tools over a pipe (`/dev/null`), thread id comes from `amp threads list`, not stale `session.json` `lastThreadId`. When env and Amp parent do not win, restore locks a fresh `session.json` `lastThreadId` as `amp-session-last`. Cursor: spend hook file. Claude: `~/.claude/projects`. Codex: rollout. `--collect` still runs all four adapters, including the Codex rollout.
- **Cursor spend hook (optional)** — Cursor never writes token usage to disk, so the kit can install `scripts/cursor-spend-hook.cjs` plus `.cursor/hooks.json` entries (`stop` / `subagentStop` / `afterAgentResponse`) in `init` / `update` / `sync` / `mcp-setup`: the hook appends each turn's tokens to gitignored `.agents/spend/cursor-usage.jsonl`. After a successful `stop` / `afterAgentResponse` append the hook runs leftover (fail-open, no stdout). Hook and collect resolve the consumer in a multi-root window (not the first cwd with `.agents` or `openspec`). Persist auto-reads that file when the locked client is Cursor. Persist and restore do not self-heal the hook. `sessionEnd` still runs `scripts/cursor-spend-collect.cjs`. Restart Cursor once after the first install. `status` shows a `Spend capture` section. Claude JSONL remains a fallback. Amp web/CLI spend is taken from `amp threads export` (tokens, model, `agentMode`) and `amp threads usage` (billed USD).

Aggregates are recomputed on every write: per-phase totals (`startedAt`, `endedAt`, `leadTimeMs` from that phase’s sessions, `durationMs` = sum of session work time — not `totals.leadTimeMs` and not `endedAt − startedAt`, tokens, `costUsd`, `costUsdEstimated`, `costUsdTotal` to 4 decimals, `sessions`, `roles`, `models`) plus overall `totals` (`sessions`, `cloudSessions`, `durationMs` = sum of session work time, `leadTimeMs` = wall clock from first session start to last session end), `spend` (USD only), and separate **by platform** / **by model** tables. Numbers are null-honest: a metric nobody reported stays `null`, never a fake `0`. No single total that adds Amp credits to USD. `costUsdTotal` is the one USD figure per change, phase, platform, model, and session: each session contributes its billed `costUsd` when present, otherwise its `costUsdEstimated`, so a change that ran on Amp (billed) plus Cursor and Claude (estimated) sums all three platforms instead of showing only the billed part. Amp credits never enter it. The human `cost:` line prints it as `$21.08 ($14.48 billed + ~$6.60 est.)`.

Session metrics come from the persist call, not from `handoff.md`: pass `--model <llm-product-id>`, and `--platform` or the spend flags where client detection or an adapter has a gap (Cursor). A legacy `## Metrics` section in `handoff.md` is ignored and dropped on the next rewrite.

```bash
npx agent-orchestrator-kit handoff add-thing
npx agent-orchestrator-kit handoff add-thing --collect   # optional: Claude JSONL / Amp threads / Cursor hook
npx agent-orchestrator-kit metrics add-thing             # human summary: phases, tokens, cost, roles / models
npx agent-orchestrator-kit metrics add-thing --json      # raw metrics.json (works for archived changes too)
npx agent-orchestrator-kit metrics add-thing --summary-json # compact dashboard contract
npx agent-orchestrator-kit metrics add-thing --migrate   # rewrite v1 → v2 without numeric recompute
npx agent-orchestrator-kit archive add-thing --sync      # finalize + the same tables as metrics
```

#### For dashboards

Use only `phases.<phase>.startedAt`, `endedAt`, and `durationMs` for phase boundaries and duration. Use `totals.leadTimeMs` only for the whole change. Git log MUST NOT be used for phase boundaries; the kit does not provide per-phase commit counts. `metrics <name> --summary-json` returns only aggregate `totals`, `phases`, and spend maps, without sessions or commits. For the headline cost use `spend.costUsdTotal` (and `phases.<phase>.costUsdTotal`, `spendByPlatform.<platform>.costUsdTotal`, `spendByModel[].costUsdTotal`): `costUsd` alone is only the billed part and `costUsdEstimated` alone is only the estimated part, so picking one of them drops every platform that reported the other.

Recording is on by default and never a persist/archive/`gate-check` gate; opt out per persist with `--no-metrics`. Persist and archive collect the locked client without `--collect`; `--collect` runs every adapter. Flags (`--model`, `--platform`, `--input-tokens`, …) override session totals in `metrics.json`.

### Skill inventory

`.agents/orchestrator.yaml` carries a machine-readable `skills:` section (`kit` / `stack` / `external`) instead of hardcoded skill names in the CLI:

```yaml
skills:
  kit:
    - agent-orchestration
    - openspec-howto
    # ... remaining kit skills
  stack: []                 # vue3: vue-core, vue-pinia, vue-axios, vue-router
  external: ""              # vue3/node: frontend-agent-skills
```

`npx agent-orchestrator-kit status` prints **Skill health** after MCP health (`ok` / `missing` / `stale`) for kit + stack skills and Amp `subagent-*` wrappers. The section is warn-only: missing or stale skills never change the exit code. Repair with the existing commands — `sync` (stale IDE copies), `update` (missing kit files), or a manual stack install:

```bash
npx frontend-agent-skills install --agent all --yes
```

The CLI never auto-installs external skill packages. `.agents/orchestrator.yaml` is outside kit-managed paths, so `update` does **not** refresh `skills.kit` — after a kit skill is added or removed, edit that list by hand (or re-init with `--force`).

## Amp Code — Deep Integration Notes

Amp is the **primary target** of this kit. It reads `.agents/skills/` and `AGENTS.md` without any sync step — your team commits `.agents/` and everyone gets the same orchestration behavior automatically.

**Amp-specific features used:**

| Feature | How the kit uses it |
|---------|-------------------|
| `AGENTS.md` at the repo root | Roles, hard rules, and routing pointers (`.agents/rules/`) read on every session |
| `.agents/skills/` | All orchestration + domain skills |
| `.amp/settings.json` (`amp.mcpServers`) | Memory MCP via `scripts/memory-mcp-launcher.cjs`; seeded from `.agents/amp.settings.json.example` by `init` / `sync` |
| Subagents | Conductor routing + isolated `subagent-*` wrappers |
| Amp modes (low/medium/high/ultra) | Per-role model hints in AGENTS.md |

**Amp generated wrapper** (`.agents/skills/subagent-codebase-explorer/SKILL.md`):

```yaml
---
name: subagent-codebase-explorer
description: Read-only repository research specialist...
---

CRITICAL (Amp / Cursor / Claude): Parent MUST spawn this skill as an isolated subagent with fresh context.
Do not execute it in the main thread. If spawn is unavailable, STOP and report blocked.
```

The conductor invokes the wrapper in isolation and consumes only its structured report.

**Team workflow with Amp:**

1. Commit `.agents/` to git.
2. Team members clone — skills available immediately.
3. No `sync-local-agent-skills.sh` needed for Amp users.
4. Cursor/Claude Code users run sync once after clone.

## CLI Reference

```bash
npx agent-orchestrator-kit factory prompt [description]
npx agent-orchestrator-kit factory prompt --continue NAME
npx agent-orchestrator-kit factory prompt --continue NAME --raise-ceiling USD|unlimited
npx agent-orchestrator-kit factory prompt --continue NAME --unmeasured-cost USD
npx agent-orchestrator-kit factory ceiling [USD|unlimited]
npx agent-orchestrator-kit factory status NAME --live
npx agent-orchestrator-kit factory --help

npx agent-orchestrator-kit init [options]
  --profile <name>   Stack profile: generic | vue3 | node | mvp
  --lang <code>      Agent language: en | uk | ...
  --name <name>      Project name (default: directory name)
  --ci <provider>    CI provider: gitlab | github | none (default: github)
  --spec-verify      Install AI Spec Verifier blocking gate (GitLab or GitHub)
  --hooks            Opt-in: install pre-commit gate-check hook (husky-first)
  --force            Overwrite existing files

npx agent-orchestrator-kit update
  Updates kit-managed files, preserves project overlay

npx agent-orchestrator-kit sync [options]
  --target <ide>     cursor | claude | amp | codex | all (default: all)
  Copies .agents/ to local IDE directories, removing skills/rules no longer
  present in .agents/. Also seeds local files it never overwrites: creates an
  empty .cursor/memory.json, seeds .cursor/mcp.json / .mcp.json / .amp/settings.json from the
  .example files and upserts the memory server entry, writes the spend-hook
  entries into .cursor/hooks.json, merges .gitignore, and copies CLAUDE.md to
  .claude/CLAUDE.md. Existing user content in those files is kept.

npx agent-orchestrator-kit status
  Show the archive_after_merge policy line, progress, review verdict, archive-readiness, MCP health, and Skill health
  (warn-only; missing/stale skills do not fail the command)

npx agent-orchestrator-kit gate-check [change-name] [options]
  --src-glob <glob>  Source path filter used to detect code changes; a comma- or
                     space-separated list is passed to git as separate pathspecs
                     (default: pipeline.src_glob from orchestrator.yaml, else src/)
  --base <ref>       Git ref to diff against (default: HEAD~1)
  --staged           Check staged files (git diff --cached) instead of --base
  --tasks <name>     Lint task contracts (Files / Do / Done-when)
  --review <name>    Deterministic Tier 1 review (optional --json)
  --review-md <name> Check review.md against the /opsx:review schema (optional --json)
  Exit non-zero when require_spec_review is true, src/ changed, and the
  active change has no review.md with Verdict: APPROVE. Graceful no-op
  otherwise (missing config, review not required, no relevant diff).

npx agent-orchestrator-kit hooks-setup
  Opt-in pre-commit gate (husky-first, else core.hooksPath=.githooks)

npx agent-orchestrator-kit mcp-setup [--vcs github|gitlab] [--no-browser]
  Install GitHub/GitLab (from origin) and browser MCP launchers

npx agent-orchestrator-kit figma-setup
  Create local .agents/figma.local.env from the example, refresh the launcher,
  and add the figma MCP entry to .mcp.json / .amp/settings.json (never prints the token)

npx agent-orchestrator-kit figma-status
  Report whether a local Figma token is configured (never prints the token)

npx agent-orchestrator-kit figma-fetch [options]
  --url <url>        Figma design URL (file key + optional node-id)
  --file <key>       Figma file key
  --nodes <ids>      Comma-separated node ids (1:2 or 1-2)
  --depth <n>        Limit node tree depth (use for large frames; omit = full tree)
  --out <path>       Output JSON path (default: figma-nodes.json)
  Fetch Figma file/nodes JSON via the REST API using the local token

npx agent-orchestrator-kit memory-setup
  Install the memory MCP launcher and rewrite Cursor/Amp configs to use an
  absolute MEMORY_FILE_PATH

npx agent-orchestrator-kit archive <name> [--sync | --no-sync --force] [options]
  --model <name>     LLM product id recorded on the Archiver session
  --platform <id>    cursor | claude | amp | codex
  --input-tokens <n> / --output-tokens <n> / --total-tokens <n>
                     Token spend for the Archiver session (total defaults to in+out)
  --cost-usd <usd>   Cost of the Archiver session in USD
  --collect          Collect all spend adapters (default: locked client only)
  --if-ready         CI mode: print "skip: <reason>" and exit 0 (nothing changed) when
                     archive_after_merge is false, the change already looks archived
                     (Gate 0) or is not ready; real failures still exit 1
  Refuse an already archived folder (Gate 0), gate-check a completed change, optionally merge delta specs, move to
  openspec/changes/archive/YYYY-MM-DD-<name>, validate, write final handoff,
  and print the change-wide metrics summary.

npx agent-orchestrator-kit checkpoint [change-name] [options]
  --task <id>        Task id finished at this checkpoint
  --role <role>      Role running the session
  --done <text>      What finished
  --blocked <text>   Current blocker
  --next <text>      Next step
  --decision <text>  Decision to keep (repeatable)
  Save progress, blocker, next step and decisions to openspec/changes/<name>/checkpoint.json
  (atomic write; an unchanged state is a no-op; each call replaces done, blocked and next).
  Never writes decisions.md - decisions stay in checkpoint.json until Session Exit lists them
  under ## Decisions. Never closes the session, starts a phase or touches metrics.json.

npx agent-orchestrator-kit handoff [change-name] [options]
  --restore          Print the restore briefing instead of persisting
                     (also records the session start into metrics.json)
                     When an UNPERSISTED SESSION warning is printed, a RECOVERY BRIEFING
                     (at most 40 lines and 4096 bytes: facts, unknowns, contradictions, gaps,
                     questions, each with its source) follows.
  --closed-role <role>      Closed role for persist
  --next-command <command>  Next /opsx:* command
  --next-role <role>        Next role or subagent name
  --summary <text>   Persisted summary (also fills Done when Done is empty)
  --done <text>      Done section
  --decisions <text> Decisions section
  --blocked <text>   Blocked section
  --attach <text>    Attach section
  --spawn <text>     Subagents to spawn
  --constraints <text>      Constraints section
  --status <status>  Change status observation
  --tasks <progress> Task progress n/m
  --review <verdict> Review verdict
  --session-count <n>       Handoff session_count
  --runtime <value>  local | cloud (invalid values exit non-zero)
  --agent-id <id>    Cloud agent identifier (default: none)
  --cloud-check      Verify change artifacts are committed and pushed
                     (cloud: non-zero on failure; local: warning, exit 0)
  --started-at <iso> Session start override when --restore was not run
  --model <name>     LLM product id (metrics.json); never a Closed role
  --platform <id>    cursor | claude | amp | codex
  --input-tokens <n> / --output-tokens <n> / --total-tokens <n>
                     Token spend for this session (total defaults to in+out)
  --cost-usd <usd>   Session cost in USD
  --collect          Also run local spend adapters (off by default)
  --no-metrics       Skip recording this session into metrics.json
  After a green apply (Implementer, every task [x], Blocked none) stdout is the
  single archive command line instead of a next-session prompt.

npx agent-orchestrator-kit metrics [change-name] [options]
  --json             Print raw metrics.json
  --summary-json     Print compact aggregate JSON for dashboards
  --migrate          Rewrite metrics.json using the current schema without
                     recomputing numbers (v1 → v2)
  --collect          Backfill the last session from local spend adapters
                     without adding a new session
  Show recorded session metrics for a change (active or archived):
  time per phase, sessions, tokens, cost, roles, models, lead time.
```

## Directory Reference

```
.agents/                 # Committed — source of truth for all IDEs
  commands/              # /opsx:* command definitions
  rules/                 # Auto-applied rules for Cursor
  subagents/             # Custom subagents (source of truth, all IDEs)
  skills/                # Skills for Cursor, Claude Code, Amp, and Codex
                         #   subagent-*/ — auto-generated Amp wrappers (do not edit)
  orchestrator.yaml      # Project pipeline config

.cursor/                 # Local only — Cursor IDE runtime
  skills/                # Synced from .agents/skills/
  rules/                 # Synced from .agents/rules/
  agents/                # Synced from .agents/subagents/
  commands/              # Synced from .agents/commands/ (flat — /opsx-apply)
  memory.json            # Memory MCP data

.claude/                 # Local only — Claude Code runtime
  skills/                # Synced from .agents/skills/
  agents/                # Synced from .agents/subagents/
  commands/opsx/         # Synced from .agents/commands/ (namespaced — /opsx:apply)
  CLAUDE.md              # Synced from root CLAUDE.md

.amp/                    # Local only — Amp config
  settings.json          # MCP servers (manual or via amp mcp add)

.codex/                  # Local only — Codex project agents and live MCP
  agents/                # Project agents selected by name
  config.toml            # Live MCP: detected VCS server plus browser

AGENTS.md                # Committed — read natively by Amp; CLAUDE.md is the Claude Code entry point
CLAUDE.md                # Committed — synced to .claude/CLAUDE.md
openspec/                # Committed — spec-driven workflow
  config.yaml            # Project context for AI
  specs/                 # Source of truth after archive
  changes/               # Active work; <name>/handoff.md + metrics.json index session state
```

See the [release history](../CHANGELOG.md) for changes and migration notes.
