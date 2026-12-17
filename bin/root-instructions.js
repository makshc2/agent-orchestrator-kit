import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Root AGENTS.md and CLAUDE.md belong to the project and are written once by `init`.
// A project installed before Factory kept the old OpenSpec-first routing there, so an agent
// reading only CLAUDE.md never started Factory. This managed block is refreshed in place by
// `update` and `sync`; everything outside the markers stays untouched.
export const FACTORY_BLOCK_START = '<!-- agent-orchestrator-kit:factory-first:start -->';
export const FACTORY_BLOCK_END = '<!-- agent-orchestrator-kit:factory-first:end -->';

const ROOT_FILES = ['CLAUDE.md', 'AGENTS.md'];

export const FACTORY_BLOCK = [
  FACTORY_BLOCK_START,
  '## Factory first (highest priority)',
  '',
  'Every new plain-language implementation task starts with `.agents/commands/factory-prompt.md`: before reading code, before any plan and before suggesting `/opsx:explore`. Ask `auto` or `guided` setup first, show the cost and wait for explicit confirmation. This rule overrides every routing hint in this file and in `.agents/rules/` that starts a new task with `/opsx:explore`, `/opsx:propose` or `/opsx:quick`.',
  '',
  'Skip it only for questions, continuations of an existing change or Factory task, explicit `/opsx:*` or `factory` commands and delegated roles. If a message may be a new task, ask one question instead of starting `/opsx:explore`.',
  '',
  'In ongoing or restored Standard/Strict chats, only the parent follows `.agents/commands/factory-prompt.md#ongoing-corrections` for direct user corrections and returned suggestions. Skip Quick and delegated roles. Never restart intake or infer approval.',
  FACTORY_BLOCK_END,
].join('\n');

function insertionIndex(lines) {
  const heading = lines.findIndex((line) => /^# /.test(line));
  if (heading === -1) return 0;
  let index = heading + 1;
  while (index < lines.length && lines[index].trim() === '') index++;
  while (index < lines.length && lines[index].startsWith('>')) index++;
  return index;
}

function withBlock(text) {
  const start = text.indexOf(FACTORY_BLOCK_START);
  const end = text.indexOf(FACTORY_BLOCK_END);
  if (start !== -1 && end > start) {
    return text.slice(0, start) + FACTORY_BLOCK + text.slice(end + FACTORY_BLOCK_END.length);
  }
  // The current templates already route new tasks to Factory in their own first paragraphs.
  if (text.includes('.agents/commands/factory-prompt.md')) return text;
  const lines = text.split('\n');
  const at = insertionIndex(lines);
  const head = lines.slice(0, at).join('\n');
  const tail = lines.slice(at).join('\n').replace(/^\n+/, '');
  return (head ? head + '\n\n' : '') + FACTORY_BLOCK + '\n\n' + tail;
}

function withVersion(text, version) {
  // Only the two banner forms written by the templates; project prose is never rewritten.
  return text
    .replace(/^(> (?:agentik-factory|agent-orchestrator-kit) v)\d+\.\d+\.\d+/m, `$1${version}`)
    .replace(/^(> Powered by \[(?:agentik-factory|agent-orchestrator-kit)\]\([^)]*\) v)\d+\.\d+\.\d+/m, `$1${version}`);
}

export function refreshRootInstructions(projectDir, version) {
  const changed = [];
  for (const file of ROOT_FILES) {
    const path = join(projectDir, file);
    if (!existsSync(path)) continue;
    const before = readFileSync(path, 'utf8');
    const after = withVersion(withBlock(before), version);
    if (after === before) continue;
    writeFileSync(path, after);
    changed.push(file);
  }
  return changed;
}
