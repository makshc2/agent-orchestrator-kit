# agent-orchestrator-kit

[![npm version](https://img.shields.io/npm/v/agent-orchestrator-kit)](https://www.npmjs.com/package/agent-orchestrator-kit)
[![license](https://img.shields.io/npm/l/agent-orchestrator-kit)](LICENSE)

**Describe a coding task in chat. Review the proposed agents, checks and estimated cost. Approve the plan when it looks right.**

Agent Orchestrator Kit adds a local software development workflow to **Codex, Claude Code, Cursor and Amp Code**. Factory coordinates the work in your Git project. OpenSpec keeps the plan, tasks and review decisions available between sessions.

[Install](#quickstart) · [Upgrade](#update) · [Try a task](#local-factory-workflow) · [Set a budget](#budgets-and-codex-pricing) · [Monitor a run](#review-and-continue) · [Reference](docs/reference.md)

## What changed in 0.28.1

- **Quick status.** A task stays ready for review only while its checklist is complete and its full verification is current. If the change is missing, the JSON report returns `NO_ACTIVE_CHANGE`.
- **Strict recovery.** After a manual fix, a stalled task can resume at code review without repeating the three analyses or the judge. An unusable review can be retried once per revision within the approved budget.
- **Analysis costs.** The preview shows a target for each analyst. The three parallel calls share the task ceiling. Factory checks their total before starting the judge.

Finish active Factory tasks before upgrading. Their checkpoints are tied to the installed release.

## What changed in 0.28.0

- **Resumable budgets.** New automatic Standard and Strict tasks use repair and verification counts as forecasts. Factory pauses before the next paid call if the balance cannot cover the next round. You can raise the task ceiling or supply a missing cost estimate when prompted.
- **Retry protection.** Factory stops before paying to review a rejected plan again. Three matching failures in a row also stop local checks or full verification. Fix the work and run `npx agent-orchestrator-kit factory prompt --continue NAME --json`.
- **Design and review.** A read-only design agent can fill in missing UI decisions. The final handoff lists items the agents could not verify and asks which review findings to save for this project.

## What changed in 0.27.4

Version 0.27.4 introduced the following changes after a run stopped at `planning-blocked`.

- **Plan repairs.** After a failed plan check or a plan review that asks for changes, the Architect revises the plan by itself, up to six times in an automatic cycle (two in a direct `run`), within the ceiling. The Architect now receives the full OpenSpec error text with its file, for example the scenarios a MODIFIED requirement dropped, and the plan rules say that such a requirement must repeat every existing scenario.
- **Hand edits.** A plan or code edited by hand during a pause or a review is checked again for free and reviewed as edited, so the task is never restarted for it. A `planning-blocked` task can be fixed by hand and continued with `factory prompt --continue NAME --json`, with no new planning call.
- **Checks before approval.** At every step, before you confirm, Factory reads the project and reports a taken task name (with a free `suggestedName`), Factory state tracked by Git (with the fix command) or a folder outside Git as `project-blocked`. Nothing is written.
- **Analyses.** The three Strict analyses keep up to 16000 characters each instead of 4096, so their risks and tests reach the synthesis. The limit is one shared constant; only text beyond it is cut, with a marker.
- **Denied tool call.** One denied tool call no longer discards a paid Claude review or analysis. The verdict and the cost are kept.
- **Resume.** `factory prompt --continue NAME --resume-synthesis` runs the synthesis. It never did before.

Upgrade: a task that is still running when you update ends, because its checkpoint is bound to the kit release. Start it again. If Git tracks `.agents/factory/` in your project, run `git rm -r --cached .agents/factory && git commit -m "Stop tracking Factory state"` once; the next launch tells you so before asking for approval.

## What changed in 0.27.3

The Factory fixes in this release, found on real runs in a consumer project:

- **Task names.** A new task is named from its subject and the planning date, for example `kerberos-sso-17-12-2026`. The chat command sends two or three main English words; without them the Factory takes the most repeated Latin words of the description.
- **Claude implementation.** Safe mode dropped the project's permission rules, so the Implementer could not edit files or run `Bash` and the task ended `uncertain`. It now gets edits inside the project and `Bash`, without `git commit`, `push`, `reset`, `clean`, `stash`, `rebase`, `checkout`, `restore`, `sudo` and `rm -rf`. A closing message with a sentence before the summary JSON is accepted, and a paid implementation without a usable summary keeps its accounting.
- **Retries.** Plan review and code review are asked once more when the reviewer's answer holds no verdict. A failed call is charged but is not a review round.
- **Verification.** Test-runner caches in `node_modules` (`.cache`, `.vite`, `.vitest`) no longer look like a concurrent write. This stopped every Vitest project at `verify`. A real concurrent change is now named: `.agents/factory/failures/NAME.jsonl` gets a `CONCURRENT_CHANGE` row with up to 20 paths.
- **Failure log.** Every Factory failure and unusable reply is written to the private `.agents/factory/failures/NAME.jsonl`, and `factory status NAME --json` shows the latest rows without provider text.
- **Files outside the project.** A task can name such files by full path, and Claude may then read exactly those.
- **Checkpoints** are bound to the kit release, not to the bytes of its files, so a fix inside one release does not end a running task.

## What changed in 0.27.0

You can now start with a message in a configured project.

> Add email search to the user list and cover empty results with a test.

Factory asks whether to set up the task **automatically** or **one question at a time**. It proposes a tier, assigns roles, estimates costs and shows the limits before any model call. You can change the plan, cancel or explicitly approve it. The default ceiling is **$10 per task**.

The existing `/opsx:*` commands and manual ticket workflow remain available. Questions, follow-ups and work already in progress stay in their current workflow.

## Quickstart

Run these commands in a **trusted Git project**. The example uses Node.js 22, npm and OpenSpec 2.4.1. The kit itself supports Node.js 18 or newer. OpenSpec 2.4.1 requires Node.js 22.20 or newer.

```sh
npm install --save-dev agent-orchestrator-kit@latest @fission-ai/openspec@2.4.1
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

`update` refreshes the kit's commands, rules, skills and agents. It preserves your project configuration, existing OpenSpec changes and root instruction files, except one managed block: `update` and `sync` insert or refresh the `Factory first (highest priority)` block (between `agent-orchestrator-kit:factory-first` markers) and the kit version banner in `AGENTS.md` and `CLAUDE.md`, so projects installed before Factory start new tasks with `.agents/commands/factory-prompt.md`. Text outside the markers is never rewritten. Review local edits to managed files before updating. If you maintain custom IDE copies, see `sync --owned` in the [reference](docs/reference.md).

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
| Standard | A feature affecting several files | Architect, Implementer and Reviewer, one repair in the forecast and two verification attempts |
| Strict | Sensitive work such as a migration or access control change | The same three roles, two repairs in the forecast and three verification attempts, with independent review before each verification |

A higher risk can raise the minimum tier. The preview explains the choice. You can select a different provider per role or request more checks.

**Example preview** for a four-file Standard task using Codex, with all preferred models available, no budget history and one forecast repair. The forecast includes both independent reviews, up to two plan corrections with fresh reviews, a code fix and a repeated code review.

| Role | Initial model and reasoning | Correction or retry | Forecast |
| --- | --- | --- | ---: |
| Architect | `gpt-6.1-terra` medium | `gpt-6.2-sol` high | $0.09 |
| Implementer | `gpt-6.1-terra` medium | `gpt-6.2-sol` high | $0.14 |
| Reviewer | `gpt-6.2-sol` high | `gpt-6.2-sol` high | $0.18 |
| **Starting allocation** | **$10.00 ceiling** | | **$0.41** |

At the preview, enter `yes` to start, `usd` to change this task's ceiling, `scope` to revise the description, `edit` to adjust the setup or `cancel` to exit. An over-budget forecast shows the shortfall. Revise the scope or ceiling before launching. A changed plan requires fresh approval.

## Design tasks and Figma

> Build the profile screen from https://www.figma.com/design/FILE_KEY/Profile?node-id=101-55

Replace the example with **Copy link to selection** in Figma. Include desktop and mobile frame links together. For a UI task without a source, Factory asks for a frame, a local PNG, JPG or WebP, or `project` to follow the current design system. Choose `none` to correct a false match.

For Figma, run `npx agent-orchestrator-kit figma-setup` once per checkout. Set `FIGMA_ACCESS_TOKEN` in the ignored `.agents/figma.local.env` file with [file content read access](https://developers.figma.com/docs/rest-api/file-endpoints/). Keep the token out of chat. Check setup with `npx agent-orchestrator-kit figma-status`.

The preview includes the selected frames, design work and estimated cost. **Only after approval** does Factory read the selected nodes and export local references. The brief and assets live under `openspec/changes/NAME/` and can appear in Git diffs. Review them before sharing. A read-only design agent then reads the brief and your project's own UI and adds its decisions to the brief: it fills what a reference does not show (states, breakpoints, dark mode, accessibility) or, with no reference, designs from your project. Its cost comes off the run ceiling, and if it fails you only get a warning. The Architect, design implementer and independent reviewer use this snapshot through the normal Standard or Strict gates. [See the Figma setup and limits](docs/reference.md#figma-token-optional).

## Budgets and Codex pricing

```sh
# Show the default for new tasks across your projects
npx agent-orchestrator-kit factory ceiling

# Set the default to $15 per task
npx agent-orchestrator-kit factory ceiling 15
```

The starting allocation can grow automatically up to the approved ceiling. A one-task override leaves the shared default unchanged. Factory checks spending **between calls**. One call can overspend. If the balance is exhausted, a cost is unknown or the next round does not fit, a new task pauses before the next paid call and asks for a higher ceiling (`factory prompt --continue NAME --raise-ceiling USD`, or `unlimited`) or, for an unknown cost, your estimate of it (`--unmeasured-cost USD`). A final approval is never paused. Earlier tasks and direct runs stop instead. The total covers calls made by Factory. Both reviews are included for new Standard and Strict prompts. Separate chats can incur additional costs.

**Provider availability.** Factory checks CLI logins before recommending providers. Run `npx agent-orchestrator-kit factory providers` to see login status. Use `npx agent-orchestrator-kit factory providers codex,claude` to allow only those providers, in that order, across projects. Use `--reset` to restore automatic selection. See [provider preferences](docs/factory-provider-routing.md#provider-preferences).

**Codex model selection.** Without a custom list, automatic setup prefers Codex when it detects your active Codex session and authenticated CLI. Factory then [selects a model and reasoning effort for each phase](docs/factory-provider-routing.md#codex-token-estimates) based on task size, risk and role. A one-file Quick task can use Luna at low effort. Strict planning and review prefer Astra at high effort.

The preview explains each choice and shows its rates, token forecast and possible repeats. Approval fixes those choices for the task, including retries and continuations. Use `factory status NAME --live` to compare phase forecasts and incurred estimates.

After each call Factory uses reported token counts. It subtracts cached input from total input, prices it separately and adds output cost. The result counts toward the ceiling. The local rate table uses [standard short-context OpenAI API prices](https://developers.openai.com/api/docs/pricing/). Subscription usage, longer contexts and other service tiers can differ. Provider selection and forecasts require no paid probe.

## Review and continue

Quick runs once. Inspect its result and follow the returned verification instructions. For a new Standard or Strict prompt, confirming the budget starts the whole cycle. Factory checks login for every selected provider before sending the task. If a check fails, sign in to that CLI in the same environment and submit the prompt again. See [provider checks and timeouts](docs/factory-provider-routing.md#login-checks).

The Reviewer evaluates the plan in a fresh read-only session. Approval starts implementation, followed by independent code review and full verification. Factory handles corrections within the approved limits. A successful run returns `human-pr` for your final review. No commit, push or PR is created.

Use the following command only when Factory reports a resumable checkpoint. The staged `factory run` interface retains its manual review and verification steps.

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

For a single active task, `npx agent-orchestrator-kit factory status --json --live` also works without a name. With multiple tasks, use a name from the returned `names` list. For automatic Standard and Strict launches, `factory prompt --json --progress` streams transitions on stderr while stdout keeps the final JSON. Cursor can relay those transitions while the command runs. Clients that buffer output can poll the named status instead.

**Test failures.** Use Node’s TAP reporter or Playwright with `--reporter=json` for [bounded diagnostics](docs/factory-prompt-intake.md#діагностика-тестів). The Implementer receives the failure category and validated test locations when available. Use [Codex projections](docs/factory-task-budget.md#codex-projections) to compare the remaining work with a scenario that uses all available retries.

**Retries.** For new Standard and Strict prompts the repairs and verify answers are forecasts: they size the estimate and limit nothing. Automatic setup forecasts one repair for Standard or two for Strict, and an answer of zero still forecasts one. Code repairs, completion passes, plan repairs and full-verification attempts continue while the ceiling holds and each round makes progress. Factory stops as `stalled` before another paid call if a round repeats rejected code or a rejected plan, or if a local check or full verification fails the same way three times in a row. After a hand edit, `factory prompt --continue NAME` checks the new revision before review. The final checkbox stays open until verification succeeds. Earlier tasks and direct `factory run` keep their numeric limits: an explicit repair limit stays fixed, zero disables retries and verification attempts keep their own limit. A plan or code edited by hand during a pause or a review is checked and reviewed again instead of stopping the task.

**Local checks.** In a trusted project, put an array of argument lists in `.agents/factory-checks.json`, for example `[["npm","test"],["npm","run","build"]]`. A JSON object keyed by task name scopes checks to individual tasks. Inspect these commands at preview. Factory executes them on the host before code review and supplies the results to the independent reviewer. A failed check returns the work to the Implementer while a repair is available. The normal full verification still follows code approval.

Each accepted review is kept in the private task checkpoint under `reviewHistory`. Repeated rejected revisions, ambiguous execution, changed inputs or insufficient funds stop the cycle. [Continuation and check configuration](docs/factory-prompt-intake.md#автоматичні-виправлення) cover older tasks.

If a call ends in an uncertain state, inspect the recorded result and provider history before taking further action. Factory keeps local run state under the Git-ignored `.agents/factory/` directory. Approved providers receive the task description and access to the checkout. Keep credentials out of prompts and review changes before merging.

## Project learning

Standard and Strict can turn the same issue in two different changes into one suggestion for human review. Factory collects structured review findings, supported Node test failures and explicit corrections in chat. Review findings are held with the task and recorded only if you answer yes to both questions at the final review. Should Factory add it to this project's learning file? Is it likely to recur here? Each draft shows two examples, where the advice applies and any conflicts. Quick skips this work. A missed suggestion is available with `npx agent-orchestrator-kit learning scan`.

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
