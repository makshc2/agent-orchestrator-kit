#!/usr/bin/env sh
# agentik-factory pre-commit gate — runs gate-check against staged files.
# Disable: remove the marked line from .husky/pre-commit, or `git config --unset core.hooksPath`.
npx agentik-factory gate-check --staged || exit $?
# Opt-in rule checks after a passing review gate: set AOK_RULE_PROJECT to the project slug.
if [ -n "${AOK_RULE_PROJECT:-}" ]; then
  npx agentik-factory rules check --project "$AOK_RULE_PROJECT" --staged
fi
