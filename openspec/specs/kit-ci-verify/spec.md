## Purpose

CI verification workflow for the agent-orchestrator-kit repository itself.

## Requirements

### Requirement: Kit repo має CI workflow agent-verify

Kit repo SHALL мати GitHub Actions workflow `.github/workflows/agent-verify.yml`, який автоматично верифікує зміни на pull request і push до основних гілок.

#### Scenario: Workflow тригериться на pull request

- **WHEN** відкрито або оновлено pull request у kit repo
- **THEN** GitHub Actions запускає job `verify` з workflow `agent-verify`

#### Scenario: Workflow тригериться на push до main

- **WHEN** виконано push до гілки `main`, `master` або `develop`
- **THEN** GitHub Actions запускає job `verify` з workflow `agent-verify`

### Requirement: CI виконує npm install, OpenSpec validate і test

Job `verify` SHALL виконувати послідовно: встановлення залежностей через `npm ci`, валідацію OpenSpec і npm test.

#### Scenario: Успішна верифікація

- **WHEN** job `verify` виконується на чистому checkout з валідним `package-lock.json`
- **THEN** workflow виконує `npm ci`, потім `npx openspec validate --all --strict`, потім `npm test`
- **AND** job завершується зі статусом success, якщо усі кроки пройшли

#### Scenario: Провал OpenSpec validate

- **WHEN** `openspec validate --all --strict` повертає non-zero exit code
- **THEN** job `verify` завершується зі статусом failure

#### Scenario: Провал npm test

- **WHEN** `npm test` повертає non-zero exit code
- **THEN** job `verify` завершується зі статусом failure

### Requirement: CI npm-only для kit repo

Workflow у kit repo SHALL бути спрощеним для npm: без детекції pnpm/yarn і без кроків lint/build (kit не має відповідних scripts).

#### Scenario: Використовується npm ci

- **WHEN** job `verify` встановлює залежності
- **THEN** workflow виконує `npm ci` (не pnpm/yarn install)

#### Scenario: Lint і build не виконуються

- **WHEN** job `verify` проходить кроки після OpenSpec validate
- **THEN** workflow не містить кроків `npm run lint` або `npm run build`

### Requirement: CI використовує Node 20 на ubuntu-latest

Job `verify` SHALL виконуватися на `ubuntu-latest` з Node.js 20.

#### Scenario: Середовище runner

- **WHEN** job `verify` стартує
- **THEN** runner — `ubuntu-latest`
- **AND** Node.js версії 20 доступний через `actions/setup-node@v4`

### Requirement: Template workflow залишається без змін

Change SHALL NOT модифікувати `templates/.github/workflows/agent-verify.yml` — consumer template лишається multi-PM з lint/build.

#### Scenario: Template не торкається

- **WHEN** change `add-kit-ci-verify` застосовано
- **THEN** файл `templates/.github/workflows/agent-verify.yml` не змінений

### Requirement: Optional rules job
Kit CI SHALL keep verify on ubuntu-latest with its existing steps and add a separate rules job requiring successful verify and a nonempty repository variable AOK_RULE_PROJECT. The job MUST run the checkout CLI with full history on an isolated disposable self-hosted Linux runner labeled aok-rules with a read-only project directory provided by infrastructure. CI results are advisory against changes to the evaluator itself.

#### Scenario: Configured job
- **WHEN** verify succeeds after npm ci, strict validation and npm test with a project configured
- **THEN** rules compares the PR base or push before SHA to checkout HEAD using the live projection at /var/lib/agent-orchestrator-rules/<project>/rules.json
- **AND** a missing mount produces visible unavailable output and exit 0

#### Scenario: Job skipped
- **WHEN** verify fails or the repository variable is empty
- **THEN** rules does not run and verify retains its result
