import { isUnbounded, retryPlan } from './factory-retries.mjs';
import { UNLIMITED_COST_MICROS, usdCeiling } from './factory-ceiling.mjs';
import { storedLanguage } from './factory-language.mjs';
import { promptText } from './factory-messages.mjs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { sumMeter, validatePhaseCalls, validateQuickCall } from './factory-phase-models.mjs';
import { codexPricingFor } from '../bin/openai-cost-estimate.js';

// A USD amount to the cent, or the word unlimited for a ceiling without a limit.
export function usdMicros(value) {
  if (value === 'unlimited') return UNLIMITED_COST_MICROS;
  if (!['string', 'number'].includes(typeof value) || !/^(?:0|[1-9]\d*)(?:[.,]\d{1,2})?$/.test(value)) {
    throw Error('Вкажіть суму в доларах із точністю до цента.');
  }
  const [whole, cents = ''] = String(value).split(/[.,]/);
  const micros = Number(whole + cents.padEnd(2, '0')) * 10000;
  if (!Number.isSafeInteger(micros) || micros < 10000) throw Error('Некоректна сума в доларах.');
  return micros;
}

export const dollars = micros => micros === UNLIMITED_COST_MICROS ? 'unlimited' : '$' + (micros / 1e6).toFixed(2);

export function ceiling(value) {
  const base = process.env.XDG_CONFIG_HOME;
  const dir = join(base && isAbsolute(base) ? base : join(homedir(), '.config'), 'agent-orchestrator-kit');
  const file = join(dir, 'factory-ceiling.json');
  const stat = path => lstatSync(path, { throwIfNoEntry: false });
  if (stat(dir)?.isDirectory() === false || stat(file)?.isFile() === false) throw Error('Некоректний шлях налаштувань Factory.');
  if (value === undefined) {
    return stat(file) ? usdMicros(JSON.parse(readFileSync(file, 'utf8')).ceilingUsd) : 10000000;
  }
  const micros = usdMicros(value);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify({ ceilingUsd: usdCeiling(micros).ceilingUsd }) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
  return micros;
}

// Each completed call can unlock the next tranche. Never treat missing usage as free.
export function allocation(limits, spent) {
  const { initialCostMicros: initial, costMicros: cap } = limits;
  if (!initial || spent === null) return null;
  return Math.min(cap, (Math.floor(spent / initial) + 1) * initial);
}

function phaseEstimate(plan, calls, pending, unknown = false) {
  const phases = plan.rows.map(row => {
    const matching = calls.filter(call => call.phase === row.phase);
    const waiting = pending.includes(row.phase);
    const subtotal = sumMeter(matching, 'costMicros');
    const state = waiting ? (unknown ? 'unknown' : 'pending') : !matching.length ? 'unused'
      : subtotal === null ? 'unknown' : 'charged';
    // A budget-only retry row has no count limit: it shows the calls made, never the unbounded count.
    return { ...row, ...(isUnbounded(row.occurrences) && { occurrences: null }), state, calls: matching.length,
      estimatedMicros: state === 'charged' ? subtotal : null };
  });
  const byModel = {};
  for (const model of new Set(phases.map(row => row.model))) {
    const matching = calls.filter(call => call.model === model);
    const waiting = phases.some(row => row.model === model && pending.includes(row.phase));
    if (matching.length || waiting) {
      byModel[model] = { calls: matching.length, tokens: waiting ? null : sumMeter(matching, 'tokens'),
        estimatedMicros: waiting ? null : sumMeter(matching, 'costMicros') };
    }
  }
  return { roles: plan.roles, source: plan.source, phases, byModel,
    estimatedMicros: pending.length ? null : sumMeter(calls, 'costMicros') };
}

// Detailed model choices belong to the consent and status views. A launch
// result retains the meter without disclosing selections in generic logs.
export function launchReport(result, cwd = process.cwd(), name = result.name) {
  const language = storedLanguage(cwd, name);
  // Leave commands, role identifiers and successful handoffs byte-for-byte intact.
  if (language && language !== 'en' && ['planning-blocked', 'blocked', 'budget', 'uncertain', 'held'].includes(result.phase)
      && result.next && !/^(?:node |npx |\/opsx:)/.test(result.next)) {
    const next = result.message ?? result.operator?.operatorAction ?? promptText(language).uncertain;
    result = { ...result, next };
  }
  const estimate = result.codexEstimate;
  if (!estimate?.phases) return result;
  const { roles, estimatedMicros, source } = estimate;
  return { ...result, codexEstimate: { roles, estimatedMicros, source,
    ...(source === 'bundled' && { warning: language ? 'Codex — ' + promptText(language).bundled : 'Вбудований каталог Codex. Доступ облікового запису не перевірено.' }) } };
}

export function quickEstimate(workflow) {
  try {
    const pending = validateQuickCall(workflow);
    return phaseEstimate(workflow.prompt.phasePlan, workflow.quickCall.phaseCalls, pending, workflow.quickCall.phase === 'uncertain');
  } catch { return undefined; }
}

export function codexEstimate(run, workflow) {
  if (Object.hasOwn(run ?? {}, 'phasePlan') || Object.hasOwn(run ?? {}, 'phaseCalls')
      || Object.hasOwn(workflow?.prompt ?? {}, 'phasePlan')) {
    try {
      return phaseEstimate(retryPlan(run), run.phaseCalls, validatePhaseCalls(run, workflow));
    } catch { return undefined; }
  }
  if (!Array.isArray(run?.codexPricing?.roles)) return undefined;
  const pricing = codexPricingFor(run.codexPricing);
  if (!pricing) return undefined;
  const roles = ['Architect', 'Implementer', 'Reviewer'].filter(role =>
    run.codexPricing.roles.includes(role) && run.byRole?.[role]?.attempts > 0);
  if (!roles.length) return undefined;
  const estimates = roles.map(role => run.byRole[role].costMicros);
  // An enhanced reservation can outlive the charge while proposals are in
  // memory. A subsequent reservation for synthesis is an outstanding call.
  const recorded = run.analysis && Array.isArray(run.taskBudget?.charges)
    && run.taskBudget.charges.length === ['Architect', 'Implementer', 'Reviewer']
      .reduce((sum, role) => sum + run.byRole?.[role]?.attempts, 0);
  const pending = run.phase === 'uncertain' && roles.includes(run.reserved) && !recorded;
  const known = estimates.every(n => Number.isSafeInteger(n) && n >= 0);
  const total = known && !pending ? estimates.reduce((sum, amount) => sum + amount, 0) : null;
  return { ...pricing, roles, estimatedMicros: Number.isSafeInteger(total) ? total : null };
}

// operatorEstimate: the total includes the operator's estimate of a call that reported no cost.
export function spending(limits, spent, estimate, operatorEstimate = false) {
  const current = allocation(limits, spent);
  return {
    initialUsd: limits.initialCostMicros / 1e6, ...usdCeiling(limits.costMicros, spent),
    allocatedUsd: current === null ? null : current / 1e6,
    spentUsd: spent === null ? null : spent / 1e6,
    ...(estimate && { codexEstimatedUsd: spent === null || estimate.estimatedMicros === null ? null : estimate.estimatedMicros / 1e6 }),
    ...(operatorEstimate && spent !== null && { includesOperatorEstimate: true }),
  };
}
