import { spawnProvider } from './factory-timeout.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ratesForModel as cursorRates } from '../bin/cursor-cost-estimate.js';
import { ratesForModel as claudeRates } from '../bin/claude-cost-estimate.js';
import { closed } from '../bin/project-knowledge.js';
import { buildAnalysisPrompt, buildPrompt, reviewAnswer, CODEX_RESPONSE_EXIT, executeCodexAnalysis } from './factory-codex-adapter.mjs';
import { adapterEnvironment, messagesForAgent } from './factory-agent-messages.mjs';
import { providerExecutable } from './factory-auth.mjs';
export { installedProviders } from './factory-auth.mjs';
import { supportedPair } from './factory-phase-models.mjs';
import { analysisReplySchema, normalizeAnalysisReply, parseAnalysisReply } from './factory-analysis-reply.mjs';

const codex = fileURLToPath(new URL('./factory-codex-adapter.mjs', import.meta.url));
const roles = ['Architect', 'Implementer', 'Reviewer'];
const model = /^grok-[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const count = value => Number.isSafeInteger(value) && value >= 0;
const meter = value => value === null || count(value);

function check(ok) {
  if (!ok) throw Error('Invalid provider data');
}

export function loadProviders(absoluteMap) {
  const binding = [];
  function bind(path) {
    check(statSync(path).isFile());
    const bytes = readFileSync(path);
    binding.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') });
    return bytes;
  }

  try {
    check(isAbsolute(absoluteMap));
    const routes = JSON.parse(bind(absoluteMap));
    check(closed(routes, roles));
    bind(fileURLToPath(import.meta.url));
    bind(codex);
    bind(fileURLToPath(new URL('./factory-analysis-reply.mjs', import.meta.url)));
    for (const role of roles) {
      const route = routes[role];
      if (route?.provider === 'grok') {
        check(closed(route, ['provider', 'adapter']) && typeof route.adapter === 'string' && route.adapter.endsWith('.mjs'));
        route.adapter = resolve(dirname(absoluteMap), route.adapter);
        bind(route.adapter);
      } else if (route?.provider === 'grok-cursor') {
        check(closed(route, ['provider', 'model']) && typeof route.model === 'string' && model.test(route.model));
      } else {
        check(closed(route, ['provider']) && ['codex', 'claude', 'cursor'].includes(route.provider));
      }
    }
    return { routes, binding };
  } catch {
    throw Error('Invalid provider configuration');
  }
}

export function supportsAnalysis(route) {
  return ['codex', 'claude', 'cursor'].includes(route?.provider) && closed(route, ['provider']);
}

function invocation(route, request, cwd, analysis, env) {
  const { provider } = route;
  if (provider === 'grok') {
    const { language, ...payload } = request;
    return { command: process.execPath, args: [route.adapter], input: JSON.stringify(payload) };
  }
  if (provider === 'codex') {
    const args = [codex, '--defer-verdict'];
    return { command: process.execPath, args, input: JSON.stringify(request) };
  }

  const review = request.role === 'Reviewer';
  const args = ['-p', '--output-format', 'json'];
  if (provider === 'claude') {
    args.push('--no-session-persistence', '--safe-mode', '--permission-prompts', 'none');
    if (review || analysis) args.push('--tools', 'Read,Grep,Glob');
    if (analysis) args.push('--json-schema', JSON.stringify(analysisReplySchema));
    if (request.role === 'Architect' && (request.operation === 'plan' || request.proposals !== undefined)) {
      const change = './openspec/changes/' + request.name;
      const planFiles = ['proposal.md', 'design.md', 'tasks.md', 'specs/*/spec.md'];
      args.push('--tools', 'Read,Grep,Glob,Write,Edit', '--permission-mode', 'dontAsk',
        '--allowedTools', ...planFiles.map(file => 'Edit(' + change + '/' + file + ')'));
    }
  } else {
    check(provider === 'cursor' || provider === 'grok-cursor');
    if (review || analysis) args.push('--mode', 'ask');
    if (provider === 'grok-cursor') args.push('--model', route.model);
  }
  const m = messagesForAgent(request.language);
  // Cursor concatenates progress messages and the final answer in result.
  let format = (provider === 'claude' ? '' : m.silentTools + ' ') + (review ? m.verdict : m.json);
  if (analysis && provider === 'claude') format += ' Submit the final answer using the configured structured output schema.';
  const input = format + '\n' + (analysis ? buildAnalysisPrompt(request, cwd) : buildPrompt(request, cwd));
  return { command: providerExecutable(provider, env), args, input };
}

// Decimal USD and per-million-token rates both need a single final ceiling.
function micros(terms) {
  let sum = 0n;
  let scale = 1n;
  for (const [units, rate] of terms) {
    const [base, power = 0] = String(rate).split('e');
    const [whole, fraction = ''] = base.split('.');
    const places = fraction.length - Number(power);
    const divisor = 10n ** BigInt(Math.max(0, places));
    if (divisor > scale) {
      sum *= divisor / scale;
      scale = divisor;
    }
    sum += BigInt(units) * BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -places)) * (scale / divisor);
  }
  const amount = Number((sum + scale - 1n) / scale);
  return meter(amount) ? amount : null;
}

function estimateMicros(claude, model, { freshInput, output, cacheRead, cacheWrite }) {
  if ([freshInput, output, cacheRead, cacheWrite].includes(null)) return null;
  const rates = (claude ? claudeRates : cursorRates)(model, { exact: true });
  if (!rates) return null;
  if (claude) return micros([[freshInput, rates.input], [cacheRead, rates.cacheRead],
    [cacheWrite, rates.cacheWrite], [output, rates.output]]);
  // The local Cursor table has no distinct cache-write tariff.
  if (cacheWrite !== 0) return null;
  const long = freshInput + cacheRead >= rates.longAt;
  return micros([[freshInput, long ? rates.longInputPerM : rates.inputPerM],
    [cacheRead, long ? rates.longCachedPerM : rates.cachedPerM],
    [output, long ? rates.longOutputPerM : rates.outputPerM]]);
}

function tokenBreakdown(usage, claude) {
  const input = (claude ? usage.input_tokens : usage.inputTokens) ?? null;
  const output = (claude ? usage.output_tokens : usage.outputTokens) ?? null;
  const cacheRead = (claude ? usage.cache_read_input_tokens : usage.cacheReadTokens) ?? null;
  const cacheWrite = (claude ? usage.cache_creation_input_tokens : usage.cacheWriteTokens) ?? null;
  const total = usage.total_tokens ?? usage.totalTokens ?? null;
  const short = usage.cache_creation?.ephemeral_5m_input_tokens ?? null;
  const long = usage.cache_creation?.ephemeral_1h_input_tokens ?? null;
  const reasoning = usage.reasoningTokens ?? null;
  check([input, output, cacheRead, cacheWrite, total, usage.totalTokens ?? null, reasoning, short, long].every(meter));

  // A cache TTL breakdown subdivides the parent counter. A reasoning
  // breakdown must never be added to an output counter a second time.
  const ttl = (short ?? 0) + (long ?? 0);
  const cache = (cacheRead ?? 0) + Math.max(cacheWrite ?? 0, ttl);
  const lower = (claude ? (input ?? 0) + cache : Math.max(input ?? 0, cache)) + Math.max(output ?? 0, reasoning ?? 0);
  const complete = ![input, output, cacheRead, cacheWrite].includes(null);
  let freshInput = claude || (cacheRead === 0 && cacheWrite === 0) ? input : null;
  let tokens = total;
  if (complete && (!reasoning || total !== null)) {
    if (freshInput !== null) {
      const sum = freshInput + cache + output;
      tokens = total === null || total === sum ? sum : null;
    } else if (total !== null) {
      // Cursor can include reads, writes, both, or neither in input. A
      // control total must select a possible overlap before we subtract it.
      const overlap = [0, cacheRead, cacheWrite, cache]
        .find(n => n <= input && input - n + cache + output === total);
      if (overlap === undefined) tokens = null;
      else freshInput = input - overlap;
    }
  }
  if (!meter(lower) || !meter(tokens) || (tokens !== null && tokens < lower)
      || (usage.totalTokens != null && usage.totalTokens !== total)
      || (cacheWrite !== null && (ttl > cacheWrite || (short !== null && long !== null && ttl !== cacheWrite)))) {
    tokens = null;
    if (!claude && (cacheRead || cacheWrite)) freshInput = null;
  }
  return { freshInput, output, cacheRead, cacheWrite, tokens };
}

function accounting(result, provider) {
  const usage = result.usage ?? {};
  const claude = provider === 'claude';
  const breakdown = tokenBreakdown(usage, claude);
  const price = result.costMicros ?? null;
  const usd = result.total_cost_usd;
  check(meter(price) && (usd == null || (Number.isFinite(usd) && usd >= 0)));

  // These adapters launch a fresh CLI process without --resume. They do
  // not possess an earlier reading for a session-wide cumulative counter.
  const parts = usage.cumulative === true || result.cumulative === true
    ? { freshInput: null, output: null, cacheRead: null, cacheWrite: null, tokens: null }
    : breakdown;
  if (result.cumulative === true) return { ...parts, costMicros: null, costSource: null };
  let costMicros = price;
  let costSource = 'reported';
  if (claude && usd != null) {
    const converted = micros([[1000000, usd]]);
    costMicros = price === null || price === converted ? converted : null;
  } else if (price === null && parts.tokens !== null && !usage.reasoningTokens
      && !usage.cache_creation?.ephemeral_1h_input_tokens) {
    costMicros = estimateMicros(claude, result.model, parts);
    costSource = 'estimated';
  }
  return { ...parts, costMicros, costSource: costMicros === null ? null : costSource };
}

// `planning` replies come from a write-capable Architect call. A denied tool call did not run,
// and Factory checks the plan files after the reply, so denials alone do not discard a measured reply.
function cliReply(result, review, provider, analysis, planning = false) {
  check(result?.type === 'result' && result.is_error === false);
  check(result.subtype === undefined || result.subtype === 'success');
  const denials = result.permission_denials;
  check(denials === undefined || (Array.isArray(denials) && (planning || !denials.length)));
  check(result.usage == null || (typeof result.usage === 'object' && !Array.isArray(result.usage)));
  const agent = result.session_id;
  const structured = analysis && provider === 'claude' && Object.hasOwn(result, 'structured_output');
  check(text(agent, 128) && (analysis || typeof result.result === 'string'));
  const evidence = accounting(result, provider);
  evidence.fingerprint = createHash('sha256').update(agent.trim()).digest('hex');
  if (analysis) {
    const answer = structured ? normalizeAnalysisReply(result.structured_output) : parseAnalysisReply(result.result);
    if (!answer.invalidReason) return { ...answer, agent, ...evidence };
    check(evidence.tokens !== null || evidence.costMicros !== null);
    return { usageOnly: true, invalidReason: answer.invalidReason, ...evidence };
  }
  try {
    const reply = review ? reviewAnswer(result.result) : JSON.parse(result.result);
    check(closed(reply, ['summary']) || (review && closed(reply, ['summary', 'verdict'])));
    check(text(reply.summary, 4096));
    return { ...reply, agent, ...evidence };
  } catch {
    if (planning && denials?.length && evidence.tokens !== null && evidence.costMicros !== null) {
      return { summary: 'Plan call finished with denied tool calls', agent, ...evidence };
    }
    check(review && (evidence.tokens !== null || evidence.costMicros !== null));
    return { usageOnly: true, ...evidence };
  }
}

export function dispatchProvider(route, request, options = {}) {
  check(request?.kind === undefined && (request?.proposals === undefined || supportsAnalysis(route)));
  if (request?.codexEffort !== undefined) {
    check(route?.provider === 'codex' && supportedPair(request.codexModel, request.codexEffort));
  }
  return dispatch(route, request, options, false);
}

export function dispatchAnalysis(route, request, options = {}) {
  check(supportsAnalysis(route));
  if (route.provider === 'codex') return executeCodexAnalysis(request, options);
  check(request?.codexModel === undefined && request?.codexEffort === undefined);
  return dispatch(route, request, options, true);
}

function validSplit({ tokens, inputTokens, outputTokens, cacheReadTokens = 0 }) {
  return [tokens, inputTokens, outputTokens, cacheReadTokens].every(count)
    && inputTokens + outputTokens === tokens && cacheReadTokens <= inputTokens;
}

// Provider output can include prompts, credentials and paths. Only return
// fixed categories and the OS exit status, never a matched substring.
function failureDiagnostic(child) {
  const exitCode = child?.status ?? null;
  const code = child?.error?.code;
  if (['ENOENT', 'EACCES', 'ETIMEDOUT', 'ENOBUFS'].includes(code)) return { reason: code, exitCode };
  if (child?.signal) return { reason: 'SIGNAL', exitCode };
  let reply;
  try { reply = JSON.parse(child?.stdout); } catch { /* CLI may only emit stderr */ }
  if (exitCode === 0 && reply?.is_error === false && typeof reply.result === 'string'
      && !reply.permission_denials?.length && /^[^{]+\{\s*"summary"\s*:/.test(reply.result.trimStart())) {
    return { reason: 'TEXT_BEFORE_JSON', exitCode };
  }
  const failed = reply?.is_error === true || exitCode !== 0;
  const messages = [child?.stderr, failed && reply?.result, reply?.error?.message, reply?.error,
    ...(Array.isArray(reply?.errors) ? reply.errors.slice(0, 4) : [])];
  const text = messages.filter(value => typeof value === 'string').map(value => value.slice(0, 4096)).join('\n');
  const categories = [
    [/workspace trust required|workspace is not trusted/i, 'WORKSPACE_TRUST'],
    [/unknown option|unrecognized (?:option|argument)|invalid (?:option|argument)/i, 'CLI_ARGUMENTS'],
    [/not logged in|authentication (?:failed|required)|invalid api key|unauthorized|please (?:log|sign) in|\b401\b/i, 'AUTH'],
    [/insufficient (?:credits|quota)|credit balance|billing|payment required/i, 'BILLING'],
    [/rate.limit|usage limit|hit your limit|\b429\b/i, 'RATE_LIMIT'],
    [/model (?:not found|is not available)|access to (?:this|the) model/i, 'MODEL_ACCESS'],
    [/forbidden|permission denied|access denied|\b403\b/i, 'ACCESS_DENIED'],
    [/connection (?:error|failed|refused)|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|certificate|timed? ?out/i, 'NETWORK'],
  ];
  const match = categories.find(([pattern]) => pattern.test(text));
  const reason = reply?.permission_denials?.length ? 'PERMISSION_DENIED'
    : match?.[1] ?? (reply?.is_error === true ? 'PROVIDER_ERROR' : exitCode === 0 ? 'INVALID_RESPONSE' : 'PROCESS_FAILED');
  // Tool names come from a fixed vocabulary; paths and inputs can be private and are never kept.
  const deniedTools = [...new Set((Array.isArray(reply?.permission_denials) ? reply.permission_denials : [])
    .map(denial => denial?.tool_name).filter(name => typeof name === 'string' && /^[A-Za-z_]{1,32}$/.test(name)))].slice(0, 6);
  return { reason, exitCode, ...(reason === 'PERMISSION_DENIED' && deniedTools.length && { deniedTools }) };
}

function dispatch(route, request, { cwd = process.cwd(), timeout, env = process.env, reviewEvidence }, analysis) {
  let child;
  let invalidResponse;
  try {
    const { command, args, input } = invocation(route, request, cwd, analysis, env);
    if (route.provider === 'grok') env = adapterEnvironment(env, request.language);
    child = spawnProvider(command, args, {
      cwd, env, input, encoding: 'utf8', timeout, maxBuffer: 4 * 1024 * 1024,
    }, route.provider === 'codex');
    invalidResponse = route.provider === 'codex' && child.status === CODEX_RESPONSE_EXIT;
    if (child.error || (child.status !== 0 && !invalidResponse)) throw Error('Process failed');
  } catch (error) {
    throw Object.assign(Error('Provider launch failed'), { code: 'PROVIDER_LAUNCH', diagnostic: failureDiagnostic(child ?? { error }) });
  }

  try {
    const review = request.role === 'Reviewer';
    const paired = route.provider === 'codex' && request.codexEffort !== undefined;
    const result = JSON.parse(child.stdout);
    // Legacy provider envelopes may include both metering-only and otherwise
    // complete fields. Exclude those claims without changing the role protocol.
    if (review && reviewEvidence && result?.usageOnly) reviewEvidence.usageOnly = true;
    if (invalidResponse) {
      const keys = ['tokens', 'costMicros'];
      if (paired) {
        keys.push('inputTokens', 'outputTokens');
        if (result?.cacheReadTokens !== undefined) keys.push('cacheReadTokens');
      }
      check(review && closed(result, keys) && result.costMicros === null
        && (paired ? validSplit(result) : count(result.tokens)));
      return { usageOnly: true, ...result };
    }
    let reply = result;
    if (route.provider === 'codex' || route.provider === 'grok') {
      check(text(reply.agent, 128) && text(reply.summary, 4096) && meter(reply.tokens) && meter(reply.costMicros));
    } else {
      reply = cliReply(result, review, route.provider, analysis, route.provider === 'claude' && !analysis
        && request.role === 'Architect' && (request.operation === 'plan' || request.proposals !== undefined));
      if (review && !['APPROVE', 'REQUEST CHANGES'].includes(reply.verdict)) {
        check(reply.tokens !== null || reply.costMicros !== null);
        delete reply.verdict;
      }
      return reply;
    }
    const { agent, summary, tokens, costMicros, verdict } = reply;
    if (paired) {
      check(tokens === null
        ? [reply.inputTokens, reply.outputTokens, reply.cacheReadTokens].every(value => value === undefined)
        : validSplit(reply));
    }
    // The conductor accounts for a completed review before checking its verdict.
    const response = { agent, summary, tokens, costMicros };
    if (count(reply.inputTokens) && count(reply.outputTokens) && reply.inputTokens + reply.outputTokens === tokens) {
      response.inputTokens = reply.inputTokens;
      response.outputTokens = reply.outputTokens;
      if (count(reply.cacheReadTokens) && reply.cacheReadTokens <= reply.inputTokens) {
        response.cacheReadTokens = reply.cacheReadTokens;
      }
    }
    if (review && ['APPROVE', 'REQUEST CHANGES'].includes(verdict)) response.verdict = verdict;
    return response;
  } catch {
    const diagnostic = failureDiagnostic(child);
    const error = Object.assign(Error('Invalid provider response'), { diagnostic });
    if (request.proposals !== undefined && diagnostic.reason === 'PERMISSION_DENIED' && child.status === 0) {
      try {
        const reply = JSON.parse(child.stdout);
        if (reply?.type === 'result' && reply.is_error === false && reply.permission_denials?.length) {
          const { tokens, costMicros } = accounting(reply, route.provider);
          if (count(tokens) && count(costMicros)) error.synthesisUsage = { tokens, costMicros };
        }
      } catch { /* Missing or unreliable usage still requires reconciliation. */ }
    }
    throw error;
  }
}
