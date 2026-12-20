import { join } from 'node:path';
import { isUnlimited } from './factory-ceiling.mjs';
import { cleanDecisions } from './factory-design.mjs';
import { logFailure } from './factory-failure-log.mjs';
import { codexArgs, phaseCharge, phaseRow } from './factory-phase-models.mjs';
import { dispatchAnalysis, supportsAnalysis } from './factory-providers.mjs';
import { providerTimeout } from './factory-timeout.mjs';

// The design agent is one read-only call that runs after the person approved the task and before the run starts. It
// reads the captured brief with its images and the project's own UI, and returns the design decisions that the brief
// then carries: it completes a reference (states, breakpoints, dark mode, accessibility) or, when there is none, makes
// the design itself. It is help, never a gate: whatever happens here, the run goes on with the brief as captured.
//
// Its spend is outside the run's own accounting (the live journal, the roles, the usage totals). It is not outside the
// person's money: what it cost is taken off the run ceiling, and the record keeps the numbers.
export const DESIGN_CALL_MS = 10 * 60 * 1000;
const RESERVE_MICROS = 1000000;
const RESERVE_SHARE = 5;
const MINIMUM_CEILING = 500000;
// Reasons that show the provider never started the work: nothing is taken off the ceiling for them.
const NOT_RUN = new Set(['ENOENT', 'EACCES', 'AUTH', 'BILLING', 'RATE_LIMIT', 'MODEL_ACCESS', 'WORKSPACE_TRUST', 'CLI_ARGUMENTS']);
const count = n => Number.isSafeInteger(n) && n >= 0;
// A clock that stepped back must not make the record invalid.
const elapsed = started => Math.max(0, Date.now() - started);

// At most a fifth of the ceiling, and at most one dollar, is what the call is told it may spend.
export const designAllowance = limits => Math.min(RESERVE_MICROS, Math.floor(limits.costMicros / RESERVE_SHARE));

function selection(plan, route) {
  if (route.provider !== 'codex') return {};
  try {
    const row = phaseRow(plan.preview.phasePlan, 'Architect', 1, 1);
    return row ? { row } : { unavailable: true };
  } catch {
    return { unavailable: true };
  }
}

// What the call used, as the record keeps it. A meter that cannot be read stays unknown: the ceiling is then charged
// the allowance, so an unreadable bill never makes the run richer.
function used(route, row, reply, timeMs) {
  let charge = null;
  if (row) {
    try { charge = phaseCharge(row, reply); } catch { /* An unreadable meter is an unknown cost. */ }
  }
  const costMicros = row ? charge?.costMicros : reply.costMicros;
  return { executor: route.provider, tokens: count(reply.tokens) ? reply.tokens : null,
    costMicros: count(costMicros) ? costMicros : null, timeMs };
}

export function runDesignAgent(plan, { cwd, timeout, name }) {
  const { ticket, limits } = plan;
  const route = { provider: plan.preview.executors.Architect };
  if (!supportsAnalysis(route)) return { reason: 'NO_READ_ONLY_MODE', spent: 0 };
  if (limits.costMicros < MINIMUM_CEILING) return { reason: 'CEILING_TOO_LOW', spent: 0 };
  const { row, unavailable } = selection(plan, route);
  if (unavailable) return { reason: 'NO_READ_ONLY_MODE', spent: 0 };
  const allowance = designAllowance(limits);
  const request = {
    kind: 'design', language: ticket.language, name, identity: 'description:' + ticket.description.trim(), tier: ticket.tier,
    changeDir: join(cwd, 'openspec/changes', name), remaining: { repairs: 0, costMicros: allowance },
    ...codexArgs(row),
  };
  const started = Date.now();
  let reply;
  try {
    reply = dispatchAnalysis(route, request, { cwd, timeout: Math.min(providerTimeout(timeout), DESIGN_CALL_MS) });
  } catch (error) {
    const { reason = 'PROVIDER_ERROR', exitCode, deniedTools } = error?.diagnostic ?? {};
    logFailure(cwd, name, { role: 'Architect', phase: 'design', reason, exitCode, deniedTools, excerpt: error?.excerpt });
    return { reason, spent: NOT_RUN.has(reason) ? 0 : allowance,
      usage: { executor: route.provider, tokens: null, costMicros: null, timeMs: elapsed(started) } };
  }
  const usage = used(route, row, reply, elapsed(started));
  const spent = usage.costMicros ?? allowance;
  const answer = reply.usageOnly ? { reason: reply.invalidReason ?? 'INVALID_RESPONSE' } : cleanDecisions(reply.summary);
  if (answer.text) return { decisions: answer.text, spent, usage };
  logFailure(cwd, name, { role: 'Architect', phase: 'design', reason: answer.reason, tokens: usage.tokens, costMicros: usage.costMicros });
  return { reason: answer.reason, spent, usage };
}

// What the person's ceiling becomes after the call. It never goes below half: a call that overspent its allowance must
// not leave a run without the money to start, and the printed record still shows what the call really cost.
export function ceilingAfter(limits, spent) {
  // Nothing is taken from an unlimited ceiling: it stays unlimited.
  if (!spent || isUnlimited(limits)) return { limits, takenMicros: 0 };
  const takenMicros = Math.min(spent, limits.costMicros - Math.ceil(limits.costMicros / 2));
  const costMicros = limits.costMicros - takenMicros;
  return { limits: { ...limits, costMicros, initialCostMicros: Math.min(limits.initialCostMicros ?? costMicros, costMicros) }, takenMicros };
}
