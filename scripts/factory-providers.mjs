import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closed } from '../bin/project-knowledge.js';
import { buildPrompt, CODEX_RESPONSE_EXIT } from './factory-codex-adapter.mjs';

const codex = fileURLToPath(new URL('./factory-codex-adapter.mjs', import.meta.url));
const roles = ['Architect', 'Implementer', 'Reviewer'];
const model = /^grok-[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const meter = value => value === null || (Number.isSafeInteger(value) && value >= 0);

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

function invocation(route, request, cwd) {
  const { provider } = route;
  if (provider === 'codex' || provider === 'grok') {
    const args = provider === 'codex' ? [codex, '--defer-verdict'] : [route.adapter];
    return { command: process.execPath, args, input: JSON.stringify(request) };
  }

  const review = request.role === 'Reviewer';
  const args = ['-p', '--output-format', 'json'];
  if (provider === 'claude') {
    args.push('--no-session-persistence', '--safe-mode', '--permission-prompts', 'none');
    if (review) args.push('--tools', 'Read,Grep,Glob');
  } else {
    check(provider === 'cursor' || provider === 'grok-cursor');
    if (review) args.push('--mode', 'ask');
    if (provider === 'grok-cursor') args.push('--model', route.model);
  }
  const format = review
    ? 'Return only one JSON object with exactly two fields, a string "summary" and "verdict" ("APPROVE" or "REQUEST CHANGES").'
    : 'Return only one JSON object with exactly one field, a string "summary".';
  const input = format + '\n' + buildPrompt(request, cwd);
  return { command: provider === 'claude' ? 'claude' : 'cursor-agent', args, input };
}

function cliReply(result, review) {
  check(result?.type === 'result' && result.is_error === false && typeof result.result === 'string');
  check(result.subtype === undefined || result.subtype === 'success');
  const denials = result.permission_denials;
  check(denials === undefined || (Array.isArray(denials) && !denials.length));
  check(result.usage == null || (typeof result.usage === 'object' && !Array.isArray(result.usage)));
  const reply = JSON.parse(result.result);
  check(closed(reply, ['summary']) || (review && closed(reply, ['summary', 'verdict'])));
  return {
    ...reply, agent: result.session_id, tokens: result.usage?.total_tokens ?? null, costMicros: result.costMicros ?? null,
  };
}

export function dispatchProvider(route, request, { cwd = process.cwd(), timeout = 300000, env = process.env } = {}) {
  let child;
  try {
    const { command, args, input } = invocation(route, request, cwd);
    child = spawnSync(command, args, {
      cwd, env, input, encoding: 'utf8', timeout, killSignal: 'SIGKILL', shell: false, maxBuffer: 4 * 1024 * 1024,
    });
    const invalidResponse = route.provider === 'codex' && child.status === CODEX_RESPONSE_EXIT;
    if (child.error || (child.status !== 0 && !invalidResponse)) throw Error('Process failed');
  } catch {
    throw Object.assign(Error('Provider launch failed'), { code: 'PROVIDER_LAUNCH' });
  }

  try {
    check(child.status === 0);
    const review = request.role === 'Reviewer';
    const result = JSON.parse(child.stdout);
    const reply = route.provider === 'codex' || route.provider === 'grok' ? result : cliReply(result, review);
    const { agent, summary, tokens, costMicros, verdict } = reply;
    check(text(agent, 128) && text(summary, 4096) && meter(tokens) && meter(costMicros));
    // The conductor accounts for a completed review before checking its verdict.
    const response = { agent, summary, tokens, costMicros };
    if (route.provider === 'grok' && Number.isSafeInteger(reply.inputTokens) && reply.inputTokens >= 0
        && Number.isSafeInteger(reply.outputTokens) && reply.outputTokens >= 0 && reply.inputTokens + reply.outputTokens === tokens) {
      response.inputTokens = reply.inputTokens;
      response.outputTokens = reply.outputTokens;
    }
    if (review && ['APPROVE', 'REQUEST CHANGES'].includes(verdict)) response.verdict = verdict;
    return response;
  } catch {
    throw Error('Invalid provider response');
  }
}
