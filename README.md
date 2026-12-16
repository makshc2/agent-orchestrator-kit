# agent-orchestrator-kit

[![npm version](https://img.shields.io/npm/v/agent-orchestrator-kit)](https://www.npmjs.com/package/agent-orchestrator-kit)
[![license](https://img.shields.io/npm/l/agent-orchestrator-kit)](LICENSE)

**Describe a coding task in chat. Review the proposed agents, checks and estimated cost. Approve the plan when it looks right.**

Agent Orchestrator Kit adds a local software development workflow to **Codex, Claude Code, Cursor and Amp Code**. Factory coordinates the work in your Git project. OpenSpec keeps the plan, tasks and review decisions available between sessions.

[Install](#quickstart) · [Upgrade](#update) · [Try a task](#local-factory-workflow) · [Set a budget](#budgets-and-codex-pricing) · [Monitor a run](#review-and-continue) · [Reference](docs/reference.md)

## What changed in 0.27.0

You can now start with a message in a configured project.

> Add email search to the user list and cover empty results with a test.

Factory asks whether to set up the task **automatically** or **one question at a time**. It proposes a tier, assigns roles, estimates costs and shows the limits before any provider runs. You can change the plan, cancel or explicitly approve it. The default ceiling is **$10 per task**.

The existing `/opsx:*` commands and manual ticket workflow remain available. Questions, follow-ups and work already in progress stay in their current workflow.

## Quickstart

Run these commands in a **trusted Git project**. The example uses Node.js 22, npm and OpenSpec 1.4.1. The kit itself supports Node.js 18 or newer. OpenSpec 1.4.1 requires Node.js 20.19 or newer.

```sh
npm install --save-dev agent-orchestrator-kit@latest @fission-ai/openspec@1.4.1
npx openspec init --tools none
npx agent-orchestrator-kit init --profile generic --ci none
npx agent-orchestrator-kit sync
```

If you already use OpenSpec, keep your existing setup and skip its initialization. The example leaves CI unchanged. For a new CI workflow, choose `--ci github` or `--ci gitlab`. Profiles include `generic`, `node`, `vue3` and `mvp`.

1. Check `verifier.test_command` in `.agents/orchestrator.yaml`. Set it to your project's full test command, such as `npm test`. Factory uses this check to decide whether a task qualifies for Quick.
2. For automatic execution, install and sign in to at least one supported command-line tool on your `PATH` — `codex`, `claude` or `cursor-agent`. Your chat client and the tools that execute roles can differ.
3. Open a new chat in the project and describe the change. If you already had project instructions, follow the [chat setup step](#enable-chat-in-an-existing-project) below.

## Update

For a project with an earlier version, run these commands at its root.

```sh
npm install --save-dev agent-orchestrator-kit@latest
npx agent-orchestrator-kit update
npx agent-orchestrator-kit sync
npx agent-orchestrator-kit --version
```

`update` refreshes the kit's commands, rules, skills and agents. It preserves your project configuration, existing OpenSpec changes and root instruction files. Review local edits to managed files before updating. If you maintain custom IDE copies, see `sync --owned` in the [reference](docs/reference.md).

### Enable chat in an existing project

If your `AGENTS.md` or `CLAUDE.md` predates this release, add the following to the file your client reads, then start a new chat. New kit-generated instructions already include this rule.

```md
For a new plain-language coding task, follow .agents/commands/factory-prompt.md.
Ask whether to use automatic or guided setup. Show the proposed plan and cost
and wait for explicit approval. Skip this flow for questions, continuations,
explicit commands and delegated roles.
```

## Local Factory workflow

In chat, the assistant runs the commands for you. To try the same workflow in a terminal, run

```sh
npx agent-orchestrator-kit factory prompt "Add email search to the user list"
```

Use `auto` to let Factory propose the setup, or `guided` to answer one question at a time. Factory detects the language of the first task description locally. Chat, terminal prompts, agent instructions and new reports follow that choice across restarts. Supported languages are Ukrainian, English, Polish, Spanish, German, French, Japanese and Chinese. For short or ambiguous text it uses the supported primary code of `project.agent_language`, then English. The English controls below still work. See [task language](docs/reference.md#factory-task-language) for the protocol and limits.

| Tier | Typical work | Default plan |
| --- | --- | --- |
| Quick | A small, local edit with a known check | One session with the project's checks and review policy |
| Standard | A feature affecting several files | Architect, Implementer and Reviewer, one repair and two verification attempts |
| Strict | Sensitive work such as a migration or access control change | The same three roles, two repairs and three verification attempts, with independent review before each verification |

A higher risk can raise the minimum tier. The preview explains the choice. You can select a different provider per role or request more checks.

**Example preview** for a four-file Standard task using Codex, with all preferred models available, no budget history and one possible repair. The forecast includes up to two plan corrections, a code fix and a repeated review.

| Role | Initial model and reasoning | Correction or retry | Forecast |
| --- | --- | --- | ---: |
| Architect | `gpt-6.1-terra` medium | `gpt-6.2-sol` high | $0.09 |
| Implementer | `gpt-6.1-terra` medium | `gpt-6.2-sol` high | $0.14 |
| Reviewer | `gpt-6.2-sol` high | `gpt-6.2-sol` high | $0.08 |
| **Starting allocation** | **$10.00 ceiling** | | **$0.31** |

At the preview, enter `yes` to start, `usd` to change this task's ceiling, `scope` to revise the description, `edit` to adjust the setup or `cancel` to exit. An over-budget forecast shows the shortfall. Revise the scope or ceiling before launching. A changed plan requires fresh approval.

## Design tasks and Figma

> Build the profile screen from https://www.figma.com/design/FILE_KEY/Profile?node-id=101-55

Replace the example with **Copy link to selection** in Figma. Include desktop and mobile frame links together. For a UI task without a source, Factory asks for a frame, a local PNG, JPG or WebP, or `project` to follow the current design system. Choose `none` to correct a false match.

For Figma, run `npx agent-orchestrator-kit figma-setup` once per checkout. Set `FIGMA_ACCESS_TOKEN` in the ignored `.agents/figma.local.env` file with [file content read access](https://developers.figma.com/docs/rest-api/file-endpoints/). Keep the token out of chat. Check setup with `npx agent-orchestrator-kit figma-status`.

The preview includes the selected frames, design work and estimated cost. **Only after approval** does Factory read the selected nodes and export local references. The brief and assets live under `openspec/changes/NAME/` and can appear in Git diffs. Review them before sharing. The Architect, design implementer and independent reviewer use this snapshot through the normal Standard or Strict gates. [See the Figma setup and limits](docs/reference.md#figma-token-optional).

## Budgets and Codex pricing

```sh
# Show the default for new tasks across your projects
npx agent-orchestrator-kit factory ceiling

# Set the default to $15 per task
npx agent-orchestrator-kit factory ceiling 15
```

The starting allocation can grow automatically up to the approved ceiling. A one-task override leaves the shared default unchanged. Factory checks spending **between calls**. One call can overspend. If the balance is exhausted or a required cost is unknown, further calls stop. The total covers calls made by Factory. A separate chat or independent specification review can incur additional costs.

**Codex model selection.** Automatic setup prefers Codex when it detects your active Codex session and CLI. Factory then [selects a model and reasoning effort for each phase](docs/factory-provider-routing.md#codex-token-estimates) based on task size, risk and role. A one-file Quick task can use Luna at low effort. Strict planning and review prefer Astra at high effort.

The preview explains each choice and shows its rates, token forecast and possible repeats. Approval fixes those choices for the task, including retries and continuations. Use `factory status NAME --live` to compare phase forecasts and incurred estimates.

After each call Factory uses reported token counts. It subtracts cached input from total input, prices it separately and adds output cost. The result counts toward the ceiling. The local rate table uses [standard short-context OpenAI API prices](https://developers.openai.com/api/docs/pricing/). Subscription usage, longer contexts and other service tiers can differ. Provider selection and forecasts require no paid probe.

## Review and continue

Quick runs once. Inspect its result and follow the returned verification instructions. Standard and Strict pause after planning for an independent specification review. In chat, run `/opsx:review NAME` using the task name Factory returned. After approval, continue the same task.

```sh
npx agent-orchestrator-kit factory prompt --continue NAME
```

The following commands show the current role, recorded costs, remaining budget and next action.

```sh
npx agent-orchestrator-kit factory status NAME --live
npx agent-orchestrator-kit factory watch NAME --live
npx agent-orchestrator-kit factory status NAME --json
npx agent-orchestrator-kit factory report NAME
```

If a call ends in an uncertain state, inspect the recorded result and provider history before taking further action. Factory keeps local run state under the Git-ignored `.agents/factory/` directory. Approved providers receive the task description and access to the checkout. Keep credentials out of prompts and review changes before merging.

## Project learning

Standard and Strict can turn the same issue in two different changes into one suggestion for human review. Factory collects structured review findings, supported Node test failures and explicit corrections in chat. Each draft shows two examples, where the advice applies and any conflicts. Quick skips this work. A missed suggestion is available with `npx agent-orchestrator-kit learning scan`.

Collection stays in a private Git-ignored cache and makes no extra model calls. An isolated maintainer decides on the reviewed evidence. Approval leaves project knowledge and automated checks unchanged. See the [chat example in Ukrainian](docs/factory-prompt-intake.md#як-factory-пропонує-уроки) and the [operator and maintainer guide](docs/reference.md#optional-controlled-learning).

## OpenSpec and project tools

You can also work through individual phases with `/opsx:explore`, `/opsx:propose`, `/opsx:review`, `/opsx:apply` and `/opsx:archive`. Use `/opsx:quick` for small changes. The kit includes specialist agents, handoff records, optional MCP setup, review gates and CI templates.

### Change metrics

Use `npx agent-orchestrator-kit metrics NAME` to inspect recorded sessions, tokens and cost estimates for an active or archived change. For the current task's spending allowance, use `factory status NAME --json`. The Codex estimate is already included in total spend.

### Skill inventory

Use `npx agent-orchestrator-kit status` to check the installed skills, MCP setup and current project state.

## Documentation

The installed package includes these guides under `node_modules/agent-orchestrator-kit/docs/`.

- [Full reference](docs/reference.md) covers installation options, IDE integration, manual tickets, OpenSpec phases, verification, memory and recovery.
- [Factory chat and terminal guide in Ukrainian](docs/factory-prompt-intake.md) walks through setup, estimates and confirmation.
- [Provider routing](docs/factory-provider-routing.md) covers permissions, Codex accounting and custom adapters.
- [Task budgets](docs/factory-task-budget.md) explains limits, history and recovery.
- [Agent hooks](docs/agent-hooks.md) covers optional checks and evidence reports.
- [Changelog](CHANGELOG.md) lists releases and upgrade notes.

## License

[MIT](LICENSE)
