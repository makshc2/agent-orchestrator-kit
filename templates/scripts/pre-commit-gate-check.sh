#!/usr/bin/env sh
# agent-orchestrator-kit pre-commit gate — runs gate-check against staged files.
# Disable: remove the marked line from .husky/pre-commit, or `git config --unset core.hooksPath`.
npx agent-orchestrator-kit gate-check --staged || exit $?
# Opt-in rule checks after a passing review gate: set AOK_RULE_PROJECT to the project slug.
if [ -n "${AOK_RULE_PROJECT:-}" ]; then
  npx agent-orchestrator-kit rules check --project "$AOK_RULE_PROJECT" --staged
fi
