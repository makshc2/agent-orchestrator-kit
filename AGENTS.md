# Factory in this checkout

For a new plain-language implementation task, use the [Factory chat instructions](templates/.agents/commands/factory-prompt.md) in the user's language. In this source checkout use `node bin/agent-orchestrator.js` in place of `npx agent-orchestrator-kit`. Questions, ongoing work, direct commands and delegated Factory roles continue normally.

In ongoing or restored Standard/Strict chats, only the parent follows `templates/.agents/commands/factory-prompt.md#ongoing-corrections` for direct user corrections (`node bin/agent-orchestrator.js learning record-correction`) and returned suggestions. Skip Quick and delegated roles. Never restart intake or infer approval.
