import { execFileSync } from 'node:child_process';
import { accessSync, constants, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const kitCommand = 'node --test --test-concurrency=2 test/*.test.js';
const safeTest = /^test\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.test\.js$/;
const testPath = name => 'test/' + name + '.test.js';
const script = name => 'scripts/' + name + '.mjs';
// factory-cycle.test.js is split by theme so that the files run in parallel; whatever reaches one of them reaches all.
const cycleTests = [':cycle', ':cycle-replies', ':cycle-review', ':cycle-repair', ':cycle-diagnostics', ':cycle-budget'];

// A bare name denotes a Factory script, a colon prefixes a Factory test suffix.
// Reverse imports and direct tests, including subprocess entry points through the CLI.
const consumers = {
  language: ['workflow', 'prompt', 'prompt-plan', 'agents', 'analysis', 'status', 'factory', 'usd',
    'messages', 'agent-messages', 'design-messages', ':language'],
  messages: ['prompt', 'prompt-plan', 'usd', ':language'],
  'agent-messages': ['auth', 'agents', 'providers', 'codex-adapter', ':language'],
  'design-messages': ['design', 'figma', 'prompt', ':language'],
  'cli-messages': ['factory', 'live', 'projection', ':language'],
  'session-messages': [':language', 'test/restore-recovery-briefing.test.js'],
  'status-messages': ['status', 'prompt', ':language'],
  factory: ['cycle', 'workflow', 'agents', 'status', ':', ':design', ':workflow', ':task-budget', 'test/affected-tests.test.js'],
  triage: ['workflow', 'prompt-plan', ':triage', ':phase-models'],
  workflow: ['agents', 'prompt', ':workflow', ':learning', ':status', ':design', ':codex-adapter',
    ':agents', ':task-budget', ':consumer-cli', 'test/learning-cli.test.js', 'test/affected-tests.test.js'],
  'prompt-plan': ['prompt', ':prompt', ':phase-models'],
  'phase-models': ['projection', 'discovery', 'agents', 'analysis', 'codex-adapter', 'prompt-plan', 'prompt', 'providers', 'task-budget', 'usd', 'workflow', 'design-agent',
    ':phase-models', ':workflow', ':live-cli', ':status', ':live', ':consumer-cli', ':task-budget'],
  auth: ['providers', 'prompt-plan', 'prompt', 'agents', 'codex-adapter', ':auth'],
  timeout: ['retries', 'auth', 'analysis', 'agents', 'providers', 'prompt', 'codex-adapter', 'design-agent'],
  discovery: [':status', ':live-cli', ':consumer-cli'],
  projection: ['agents', 'prompt', 'prompt-plan', 'live', ':phase-models', ':task-budget', ':live-cli'],
  retries: ['projection', 'agents', 'status', 'prompt-plan', 'phase-models', 'task-budget', 'usd', 'ceiling', ...cycleTests],
  ceiling: ['usd', 'prompt-plan', 'prompt', 'live', 'status', 'design-agent', 'agents', ':ceiling'],
  cycle: ['agents', 'status', 'workflow', ...cycleTests],
  prompt: [...cycleTests, ':prompt', ':consumer-cli', ':design'],
  design: ['prompt-plan', 'prompt', 'design-agent', ':design'],
  'design-agent': ['prompt', ':design', ':codex-adapter'],
  figma: ['design'],
  agents: ['prompt', ':agents', ':consumer-cli', ':live-cli', ':provider-routing', ':status', ':task-budget', ':codex-adapter'],
  analysis: ['agents'],
  providers: ['analysis', 'agents', 'prompt', 'prompt-plan', 'design-agent', ':providers', ':codex-adapter'],
  'provider-diagnostic': ['providers', 'codex-adapter', 'timeout'],
  'codex-adapter': ['providers', 'agents', ':codex-adapter'],
  'analysis-reply': ['providers', 'agents', 'codex-adapter', 'task-budget', ':providers'],
  'explicit-files': ['providers', ':explicit-files'],
  'failure-log': ['agents', 'status', 'design-agent', ':failure-log'],
  'task-name': ['prompt-plan', ':task-name'],
  'task-budget': ['discovery', 'status', 'workflow', 'prompt-plan', 'agents', ':task-budget'],
  targets: ['prompt-plan', ':targets'],
  untested: ['agents', 'status', ':untested'],
  usd: ['status', 'agents', 'prompt', 'prompt-plan', ':spend-attribution'],
  // learning-store.makeObservation calls validName from factory-status.
  status: ['discovery', 'test/learning-store.test.js', 'test/learning.test.js', 'workflow', 'agents', 'prompt-plan', 'prompt', ':status', ':live', ':learning', ':provider-routing',
    ':task-budget', ':design', ':agents', ':prompt', ':live-cli', ':consumer-cli', 'test/pr-report.test.js'],
  live: ['discovery', 'agents', ':workflow', ':learning', ':design', ':prompt', ':spend-attribution', ':live', ':live-cli', ':task-budget', ':provider-routing', ':consumer-cli', ':status', 'test/pr-report.test.js'],
};
const factoryName = id => id ? 'factory-' + id : 'factory';
function pathFor(id) {
  if (id.startsWith('test/')) return id;
  if (id.startsWith(':')) return testPath(factoryName(id.slice(1)));
  return script(id === 'factory' ? id : factoryName(id));
}
const edges = new Map(Object.entries(consumers).map(([id, next]) => [pathFor(id), next.map(pathFor)]));
edges.set('bin/affected-tests.js', [script('factory'), testPath('affected-tests')]);
const factoryTests = [...new Set([...edges.values()].flat().filter(path => safeTest.test(path)))];

// The CLI loads status and live even for non-Factory commands. Cover subprocesses,
// direct imports and hook consumers (including the worker's owned sync path).
const cliTests = `
archive-from-terminal artifact-budget artifact-mutation-evals
claude-spend-attribution codex-subagent-accounting
codex-thread-accounting conductor-protocol-templates fix-next-session-prompt
gate-check-config-parser-and-src-glob historical-spend hooks-adapters hooks-binding hooks-contract
hooks-delivery hooks-install hooks-integration hooks-recovery hooks-skills hooks-store
hooks-workflow-cli hooks-workflow-completion hooks-workflow-contract hooks-workflow-integration
hooks-workflow-outcomes hooks-workflow-owned-sync hooks-workflow-policy-wiring hooks-workflow-scope
hooks-workflow-scoped-jobs hooks-workflow-tree-fingerprint hooks-workflow-verification-evidence
hooks-workflow-worker instruction-mirrors instruction-text-consistency learning-ledger
ledger-directory-access metrics-ledger-integrity metrics-readable opsx-quick
profile-tests project-knowledge remove-metrics-self-report restore-recovery-briefing
restore-unpersisted-warning review-md-gate rule-decisions rule-projection
rules-cli rules-integrations session-checkpoint smoke spec-preflight
spec-reviewer-tokens spec-verify-conformance-report spend-collect tier1-delta-heading-check
`.trim().split(/\s+/).map(testPath);
for (const id of ['status', 'live', 'session-messages']) {
  edges.get(pathFor(id)).push(...cliTests, ...factoryTests);
}

// Inventory only. Changes outside the supported modules require full verification.
const outside = [
  'adaptive-review', 'apply-test-run-discipline', 'checkpoint-guidance',
  'hooks-workflow-test-outcomes', 'release-gate', 'rule-checks', 'rule-diff', 'session-client',
].map(testPath);
export const kitMap = { edges, modules: [factoryTests, cliTests], outside };

function regular(cwd, file) {
  const parts = file.split('/');
  let path = cwd;
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return false;
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) return false;
  }
  accessSync(path, constants.R_OK);
  return lstatSync(path).isFile();
}

// null always means use the unmodified configured command.
export function selectTests(cwd, changed, stage, map = kitMap) {
  try {
    if (!['affected', 'module'].includes(stage)) return null;
    const tests = new Set(map.modules.flat());
    const inventory = new Set([...tests, ...map.outside]);
    const disk = readdirSync(join(cwd, 'test')).filter(name => name.endsWith('.test.js'));
    if (disk.length !== inventory.size || disk.some(name => !inventory.has('test/' + name))) return null;
    const scripts = readdirSync(join(cwd, 'scripts')).filter(name => /^factory.*\.mjs$/.test(name));
    if (scripts.some(name => !map.edges.has('scripts/' + name))) return null;
    for (const path of inventory) if (!safeTest.test(path) || !regular(cwd, path)) return null;
    for (const path of map.edges.keys()) if (!regular(cwd, path)) return null;

    const selected = new Set();
    for (const file of changed) {
      const visited = new Set();
      const pending = [file];
      let covered = false;
      while (pending.length) {
        const path = pending.pop();
        if (visited.has(path)) continue;
        visited.add(path);
        if (tests.has(path)) {
          selected.add(path);
          covered = true;
        }
        const next = map.edges.get(path);
        if (!tests.has(path) && !next?.length) return null;
        if (next) pending.push(...next);
      }
      if (!covered) return null;
    }
    if (stage === 'module') {
      for (const group of map.modules) {
        if (group.some(path => selected.has(path))) for (const path of group) selected.add(path);
      }
    }
    return selected.size && selected.size < inventory.size ? [...selected].sort() : null;
  } catch {
    return null;
  }
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
}

export function currentHead(cwd) {
  try {
    const head = git(cwd, 'rev-parse', '--verify', 'HEAD').toString().trim();
    return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) ? head : null;
  } catch {
    return null;
  }
}

export function gitPaths(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!text) return [];
  const paths = text.split('\0');
  if (paths.pop() !== '' || paths.includes('')) throw Error('Incomplete Git output');
  return paths;
}

export function changedFiles(cwd, head, excluded = []) {
  try {
    if (!head || currentHead(cwd) !== head || git(cwd, 'rev-parse', '--show-prefix').toString() !== '\n') return null;
    const diff = ['--name-only', '-z', '--no-renames', 'HEAD', '--'];
    const paths = new Set([
      ...gitPaths(git(cwd, 'diff', ...diff)),
      ...gitPaths(git(cwd, 'diff', '--cached', ...diff)),
      ...gitPaths(git(cwd, 'ls-files', '--others', '--exclude-standard', '-z')),
    ]);
    for (const path of paths) {
      if (!regular(cwd, path)) return null;
      if (excluded.includes(path)) paths.delete(path);
    }
    return paths.size && currentHead(cwd) === head ? [...paths].sort() : null;
  } catch {
    return null;
  }
}
