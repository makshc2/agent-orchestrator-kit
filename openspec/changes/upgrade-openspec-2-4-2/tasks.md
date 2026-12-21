## 1. Toolchain

- [x] 1.1 Pin OpenSpec
  Files: package.json, package-lock.json
  Do: Pin @fission-ai/openspec as an exact 2.4.2 devDependency and regenerate the npm lockfile on Node >=22.20.0. Preserve independent kit runtime support.
  Done-when: npm ci succeeds and npx openspec --version reports 2.4.2.

## 2. Independent migrations

- [x] 2.1 Migrate tiered-review and related specs
  Files: openspec/specs/tiered-review/spec.md, openspec/specs/lean-archive/spec.md, openspec/specs/cloud-agent-handoff/spec.md, openspec/specs/task-contract/spec.md, openspec/specs/skill-inventory/spec.md, openspec/specs/commit-review-gate/spec.md, openspec/specs/optional-mcp-setup/spec.md
  Do: Migrate listed main specs in place. Keep each requirement description within 500 characters, preserving headings, all behaviors and existing scenarios. Move examples to scenarios and split independent behaviors into separate requirements with scenarios.
  Done-when: Each listed spec passes local OpenSpec 2.4.2 validate --type spec --strict and comparison with HEAD confirms original scenarios and behavior remain covered.

- [x] 2.2 Migrate session-handoff and related specs
  Files: openspec/specs/session-handoff/spec.md, openspec/specs/pipeline-subagents/spec.md, openspec/specs/artifact-mutation-evals/spec.md, openspec/specs/orchestrator-cli-controls/spec.md, openspec/specs/agent-workflow-automation/spec.md, openspec/specs/agentic-factory-roadmap/spec.md
  Do: Migrate listed main specs in place. Keep each requirement description within 500 characters, preserving headings, all behaviors and existing scenarios. Move examples to scenarios and split independent behaviors into separate requirements with scenarios.
  Done-when: Each listed spec passes local OpenSpec 2.4.2 validate --type spec --strict and comparison with HEAD confirms original scenarios and behavior remain covered.

- [x] 2.3 Migrate change-metrics and related specs
  Files: openspec/specs/change-metrics/spec.md
  Do: Migrate listed main specs in place. Keep each requirement description within 500 characters, preserving headings, all behaviors and existing scenarios. Move examples to scenarios and split independent behaviors into separate requirements with scenarios.
  Done-when: Each listed spec passes local OpenSpec 2.4.2 validate --type spec --strict and comparison with HEAD confirms original scenarios and behavior remain covered.

- [x] 2.4 Align CI and user guidance
  Files: .github/workflows, templates, README.md, CHANGELOG.md, docs, profiles, test/archive-from-terminal.test.js
  Do: Align verification jobs with Node >=22.20.0 including both GitLab fragments and their expectations. Document the pinned dev baseline, consumer installation, runtime minimum, strict length checks and migration boundaries.
  Done-when: CI configurations resolve compatible Node versions, guidance identifies 2.4.2 and node --test test/archive-from-terminal.test.js passes.

- [x] 2.5 Verify integration and adapt tests
  Files: bin, scripts, test, .agents, .claude, .cursor, .amp, templates
  Do: Exercise local CLI validation, preview, status, instructions and skill commands. Adapt incompatible calls, source instructions, mirrors and regression fixtures for 2.4.2. Test early delta rejection separately from projected validation and preserve legacy validator severity handling.
  Done-when: node --test test/spec-preflight.test.js passes and CLI status and apply instructions resolve this change.

## 3. Verification

- [x] 3.1 Verify the complete migration
  Files: package.json, package-lock.json, openspec/specs, .github/workflows, templates, README.md, CHANGELOG.md, docs, profiles, bin, scripts, test, .agents, .claude, .cursor, .amp
  Do: Run strict validation, review gate and full npm suite. Correct migration regressions within listed paths and rerun failed checks without weakening gates.
  Done-when: npx openspec validate --all --strict, node bin/agent-orchestrator.js gate-check --review upgrade-openspec-2-4-2 and npm test all exit zero.
