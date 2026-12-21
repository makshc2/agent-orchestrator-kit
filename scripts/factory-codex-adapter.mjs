import { messagesForAgent } from './factory-agent-messages.mjs';
import { CODEX_TIMEOUT_EXIT, spawnProvider } from './factory-timeout.mjs';
import { codexFailure } from './factory-provider-diagnostic.mjs';
import { providerExecutable } from './factory-auth.mjs';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { codexPricingFor } from '../bin/openai-cost-estimate.js';
import { readCodexModel } from '../bin/session-client.js';
import { supportedPair } from './factory-phase-models.mjs';
import { ANALYSIS_LIMIT, analysisReplySchema, designReplySchema, parseAnalysisReply } from './factory-analysis-reply.mjs';
import {
  CANONICAL_ROLE_TOKENS, closed, readKnowledge, renderKnowledge, validKnowledgePath,
} from '../bin/project-knowledge.js';

const count = n => Number.isSafeInteger(n) && n >= 0;
const text = (s, max) => typeof s === 'string' && s.length <= max && s.trim().length > 0;

function check(ok) {
  if (!ok) throw Error('Invalid adapter data');
}

function validateContext(request, cwd, operation) {
  const keys = ['name', 'tier', 'identity', 'changeDir', 'remaining', ...operation];
  if (request?.language !== undefined) {
    messagesForAgent(request.language);
    keys.push('language');
  }
  if (request?.codexEffort !== undefined) {
    check(supportedPair(request.codexModel, request.codexEffort));
    keys.push('codexModel', 'codexEffort');
  } else if (request?.codexModel !== undefined) {
    check(request.remaining?.costMicros !== undefined && codexPricingFor({ model: request.codexModel }));
    keys.push('codexModel');
  }
  check(closed(request, keys));
  const { name, identity, changeDir, remaining } = request;
  check(text(name, 100) && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) && name !== 'archive');
  check(text(identity, 65536) && changeDir === join(cwd, 'openspec/changes', name));
  check(count(remaining?.repairs) && Object.keys(remaining).every(key =>
    key === 'repairs' || (['tokens', 'costMicros'].includes(key) && count(remaining[key]) && remaining[key] > 0)));
}

function scope(changeDir, path) {
  const paths = new Set([path]);
  const tasks = join(changeDir, 'tasks.md');
  if (existsSync(tasks)) {
    for (const match of readFileSync(tasks, 'utf8').matchAll(/^[ \t]*Files:[ \t]*(.*)$/gm)) {
      for (const item of match[1].split(',')) {
        const file = item.trim().replace(/^new file:\s*/, '');
        if (validKnowledgePath(file)) paths.add(file);
      }
    }
  }
  return [...paths];
}

function designInstructions(changeDir, role, m) {
  const brief = lstatSync(join(changeDir, 'design-brief.md'), { throwIfNoEntry: false });
  if (!brief || role === 'Quick') return [];
  check(brief.isFile());
  return [m.brief, m['design' + role]];
}

// Only the roles that run or judge the work are asked what they could not check; a plan review is not one of them.
function untestedInstructions(role, operation, m) {
  return role === 'Implementer' || (role === 'Reviewer' && operation !== 'spec-review') ? [m.untested] : [];
}

// A code review lists all of its findings at once and the Implementer fixes them in one pass; a plan review keeps its own words.
function repairInstructions(role, operation, m) {
  return role === 'Implementer' ? [m.fixAll] : role === 'Reviewer' && operation !== 'spec-review' ? [m.completeReview] : [];
}

function renderPrompt(request, cwd, role, instructions) {
  const m = messagesForAgent(request.language);
  const { name, changeDir } = request;
  const path = 'openspec/changes/' + name;
  const registry = readKnowledge(cwd, CANONICAL_ROLE_TOKENS);
  const knowledgeRole = role === 'Reviewer' ? 'Spec Reviewer' : role === 'Quick' ? 'Implementer' : role;
  const knowledge = renderKnowledge(registry ?? [], knowledgeRole, scope(changeDir, path));
  return [
    instructions,
    // The design agent's own instruction already covers how it reads the brief and the project.
    ...(request.kind === 'design' ? [] : designInstructions(changeDir, request.operation === 'spec-review' ? 'Architect' : role, m)),
    ...untestedInstructions(role, request.operation, m),
    ...repairInstructions(role, request.operation, m),
    role === 'Quick' ? m.quickLimit : m.limit,
    m.summary,
    m.instruction,
    m.data,
    JSON.stringify({ ...request, changeDir: path, knowledge }),
  ].join('\n');
}

// OpenSpec strict validation rejects a requirement description above 500 characters.
// The rules also name the only tools available, so a plan call does not try a shell.
const PLAN_RULES = ' Keep each requirement description in a delta spec (the text between "### Requirement:" and its first "#### Scenario:") at most 500 characters, one behavior per requirement; put examples in scenarios and details in design.md or tasks.md. Never shorten a requirement by dropping behavior or scenarios. A MODIFIED requirement replaces the whole requirement of the main spec: repeat every scenario it already has, each under its current name, then change their steps or add new scenarios. Edit only the plan files of this change with the file tools. Do not run shell commands or validators: Factory validates the plan after your reply.';

export function buildPrompt(request, cwd = process.cwd()) {
  const synthesis = request?.proposals !== undefined;
  const keys = ['role', 'previous'];
  if (synthesis) keys.push('proposals');
  if (request?.operation !== undefined) keys.push('operation');
  validateContext(request, cwd, keys);
  const { role, tier, previous, proposals, operation } = request;
  check(typeof role === 'string' && ['Quick', 'Architect', 'Implementer', 'Reviewer'].includes(role));
  check(role === 'Quick' ? tier === 'Quick' : ['Standard', 'Strict'].includes(tier));
  check(previous === null || text(previous, 4096));
  const m = messagesForAgent(request.language);
  let instructions = role + ' — ' + m[role];
  if (operation === 'spec-review') {
    check(role === 'Reviewer');
    instructions = 'Spec Reviewer — Review only the proposed OpenSpec plan in changeDir. Write no files. Read proposal, design, tasks, all deltas, prior review if any and relevant main specs and source files. Verify previous blockers, consistency, coverage, scope and each task contract. Report every blocker. APPROVE only when every task is executable and no blockers remain, otherwise REQUEST CHANGES. In summary give exactly one line per task in order, no headings: 1.1 | ✓ | reason (use ✗ for blockers and give the specific required fix). Include the final verification task.';
  } else if (operation === 'plan') {
    check(role === 'Architect');
    instructions += ' Leave every checkbox open. Include at least one implementation task. Add exactly one final, dedicated verification task with title starting [factory-verify] after its number, e.g. - [ ] 2.1 [factory-verify] Run full verification. Fix all prior blockers from previous and review.md if present.' + PLAN_RULES;
  } else if (operation === 'implement') {
    check(role === 'Implementer');
    instructions += ' Mark each completed task [x]. Leave ONLY the last [factory-verify] task unchecked. Do not change any other plan content.';
  } else check(operation === undefined);
  if (synthesis) {
    check(role === 'Architect' && tier === 'Strict' && previous === null);
    check(Array.isArray(proposals) && proposals.length === 3 && [0, 1, 2].every(i => text(proposals[i], ANALYSIS_LIMIT)));
    instructions += ' ' + m.synthesis + (operation === 'plan' ? '' : PLAN_RULES);
  }
  return renderPrompt(request, cwd, role, instructions);
}

// A read-only call that works out the design of a task whose brief is already on disk. It has no slot: it is one call.
export function buildDesignPrompt(request, cwd = process.cwd()) {
  validateContext(request, cwd, ['kind']);
  check(request.kind === 'design' && ['Standard', 'Strict'].includes(request.tier));
  check(lstatSync(join(request.changeDir, 'design-brief.md'), { throwIfNoEntry: false })?.isFile());
  return renderPrompt(request, cwd, 'Architect', messagesForAgent(request.language).designAgent);
}

export function buildAnalysisPrompt(request, cwd = process.cwd()) {
  if (request?.kind === 'design') return buildDesignPrompt(request, cwd);
  validateContext(request, cwd, ['kind', 'slot']);
  check(request.kind === 'analysis' && request.tier === 'Strict' && [1, 2, 3].includes(request.slot));
  return renderPrompt(request, cwd, 'Architect',
    messagesForAgent(request.language).analysis);
}

// JSON.parse alone discards contradictory duplicate fields. Review answers
// are flat protocol objects. Match complete string literals, including escapes.
export function reviewAnswer(raw) {
  const reply = JSON.parse(raw);
  const seen = new Set();
  for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
    if (!/^\s*:/.test(raw.slice(match.index + match[0].length))) continue;
    const key = JSON.parse(match[0]);
    check(!seen.has(key));
    seen.add(key);
  }
  return reply;
}

const verdicts = ['APPROVE', 'REQUEST CHANGES'];
export const CODEX_RESPONSE_EXIT = 2;
class CodexResponseError extends Error {
  constructor(usage, paired) {
    super('Invalid Codex response');
    if (!count(usage?.tokens)) return;
    const { tokens, inputTokens, outputTokens, cacheReadTokens } = usage;
    this.usage = { tokens, costMicros: null, ...(paired && { inputTokens, outputTokens }),
      ...(paired && count(cacheReadTokens) && { cacheReadTokens }) };
  }
}

function schemaFor(review) {
  const properties = { summary: { type: 'string' } };
  if (review) properties.verdict = { type: 'string', enum: verdicts };
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function checkIdentity(event, model, effort) {
  check(event.model == null || event.model === model);
  if (!effort) return;
  const levels = [event.model_reasoning_effort, event.reasoning_effort, event.effort, event.reasoning?.effort,
    event.reasoningEffort, event.modelReasoningEffort];
  check(levels.every(value => value == null || value === effort));
}

function telemetry(jsonl, model, effort, analysis) {
  let agent;
  let completed = false;
  let tokens = null;
  let breakdown;
  for (const line of jsonl.trim().split(/\r?\n/)) {
    const event = JSON.parse(line);
    check(text(event?.type, 128) && event.type !== 'error' && event.type !== 'turn.failed');
    if (model && ['thread.started', 'turn.started', 'turn.completed'].includes(event.type)) {
      checkIdentity(event, model, effort);
      if (effort && event.usage != null) checkIdentity(event.usage, model, effort);
    }
    if (event.type === 'thread.started') {
      check(!agent && text(event.thread_id, 128));
      agent = event.thread_id;
    } else if (event.type === 'turn.completed') {
      check(agent && !completed);
      completed = true;
      if (event.usage != null) {
        const { input_tokens: input, output_tokens: output, cached_input_tokens: cached } = event.usage;
        // Cached input is already included in input_tokens.
        check(count(input) && count(output) && count(input + output));
        const validCache = count(cached) && cached <= input;
        tokens = input + output;
        if (effort) {
          const { total_tokens: total, reasoning_output_tokens: reasoning } = event.usage;
          check([total, event.usage.totalTokens].every(value => value === undefined || value === tokens));
          check(reasoning === undefined || (count(reasoning) && reasoning <= output));
          check(cached === undefined || validCache);
        } else if ((model || analysis) && cached != null) check(validCache);
        breakdown = { inputTokens: input, outputTokens: output,
          ...(validCache && { cacheReadTokens: cached }) };
      }
    }
  }
  check(completed);
  return { agent, tokens, costMicros: null, ...breakdown };
}

// Codex only sees a picture when it is attached, and a design call has to see the reference. The reference pictures of
// the brief are attached, never icons or fills: plain files, at most six, 12 MiB each and 24 MiB in all.
export function designImages(changeDir) {
  const dir = join(changeDir, 'assets');
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  const rank = name => name.startsWith('reference.') ? 0 : 1;
  const wanted = names.filter(name => /^(?:reference|frame-\d+)\.(?:png|jpe?g|webp)$/.test(name))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true }));
  const files = [];
  let total = 0;
  for (const name of wanted) {
    const path = join(dir, name);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info?.isFile() || info.size > 12 * 1024 * 1024 || total + info.size > 24 * 1024 * 1024) continue;
    total += info.size;
    files.push(path);
    if (files.length === 6) break;
  }
  return files;
}

export function executeCodex(request, options = {}) {
  return runCodex(request, buildPrompt(request, options.cwd), options, false);
}

// Workers call this in-process. The adapter CLI accepts only ordinary role requests.
export function executeCodexAnalysis(request, options = {}) {
  return runCodex(request, buildAnalysisPrompt(request, options.cwd), options, true);
}

function runCodex(request, prompt, { cwd = process.cwd(), timeout, env = process.env, deferVerdict = false }, analysis) {
  const priced = request.remaining.costMicros !== undefined;
  const effort = request.codexEffort;
  const model = request.codexModel ?? (priced ? codexPricingFor(readCodexModel(env))?.model : null);
  check(!priced || model);
  const review = request.role === 'Reviewer';
  const images = analysis && request.kind === 'design' ? designImages(request.changeDir) : [];
  const schema = analysis ? request.kind === 'design' ? designReplySchema : analysisReplySchema : schemaFor(review);
  const dir = mkdtempSync(join(tmpdir(), 'factory-codex-'));
  let codexSucceeded = false;
  let usage;
  let invalidReason = 'ANSWER_UNREADABLE';
  try {
    const schemaPath = join(dir, 'schema.json');
    const last = join(dir, 'answer.json');
    writeFileSync(schemaPath, JSON.stringify(schema), { mode: 0o600 });
    const child = spawnProvider(providerExecutable('codex', env), [
      '--ask-for-approval', 'never', 'exec', '--ephemeral', '--json', '--ignore-user-config',
      '--sandbox', review || analysis ? 'read-only' : 'workspace-write',
      ...(model ? ['--model', model] : []),
      ...(effort ? ['-c', 'model_reasoning_effort=' + JSON.stringify(effort)] : []),
      ...images.flatMap(file => ['--image', file]),
      '--output-schema', schemaPath, '--output-last-message', last, '-',
    ], {
      cwd, env, input: prompt, timeout,
      maxBuffer: 4 * 1024 * 1024, encoding: 'utf8',
    });
    const diagnostic = codexFailure(child);
    if (diagnostic) throw Object.assign(Error(analysis ? 'Invalid Codex analysis' : 'Codex CLI failed'), { diagnostic });
    codexSucceeded = true;
    usage = telemetry(child.stdout, model, effort, analysis);
    const info = lstatSync(last);
    // An overlong analysis is cut below, so the file may be well above the limit. Anything larger is not an answer.
    if (!info.isFile() || info.size > (analysis ? 12 * ANALYSIS_LIMIT : 64 * 1024)) {
      invalidReason = 'INVALID_ANSWER_FILE';
      check(false);
    }
    const raw = readFileSync(last, 'utf8');
    if (analysis) {
      const answer = parseAnalysisReply(raw);
      if (!answer.invalidReason) return { ...usage, ...answer };
      invalidReason = answer.invalidReason;
      throw Error('Invalid Codex analysis answer');
    }
    const reply = review ? reviewAnswer(raw) : JSON.parse(raw);
    // Legacy routed reviews may return a summary without an accepted verdict.
    if (review && deferVerdict && !effort && !verdicts.includes(reply?.verdict)) {
      check((closed(reply, ['summary']) || closed(reply, schema.required)) && text(reply.summary, 4096));
      return { ...usage, summary: reply.summary };
    }
    check(closed(reply, schema.required) && text(reply.summary, 4096));
    if (review) check(verdicts.includes(reply.verdict));
    return { ...usage, ...reply };
  } catch (error) {
    if (error.diagnostic) throw error;
    if (analysis) {
      if (!count(usage?.tokens)) throw Error('Invalid Codex analysis');
      const { agent, ...meters } = usage;
      return { usageOnly: true, invalidReason, ...meters };
    }
    if (deferVerdict && codexSucceeded) throw new CodexResponseError(review ? usage : null, !!effort);
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const timeout = process.argv.at(-2) === '--factory-timeout-ms' ? Number(process.argv.at(-1)) : undefined;
  try {
    const request = JSON.parse(readFileSync(0, 'utf8'));
    console.log(JSON.stringify(executeCodex(request, { timeout, deferVerdict: process.argv[2] === '--defer-verdict' })));
  } catch (error) {
    console.error('Codex adapter failed');
    if (error instanceof CodexResponseError && error.usage) console.log(JSON.stringify(error.usage));
    if (timeout !== undefined && error.diagnostic) {
      const { reason, exitCode } = error.diagnostic;
      console.log(JSON.stringify({ reason, exitCode }));
    }
    process.exitCode = error.diagnostic?.reason === 'ETIMEDOUT' ? CODEX_TIMEOUT_EXIT
      : error instanceof CodexResponseError ? CODEX_RESPONSE_EXIT : 1;
  }
}
