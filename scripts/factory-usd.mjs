import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { codexPricingFor } from '../bin/openai-cost-estimate.js';

export function usdMicros(value) {
  if (!['string', 'number'].includes(typeof value) || !/^(?:0|[1-9]\d*)(?:[.,]\d{1,2})?$/.test(value)) {
    throw Error('Вкажіть суму в доларах із точністю до цента.');
  }
  const [whole, cents = ''] = String(value).split(/[.,]/);
  const micros = Number(whole + cents.padEnd(2, '0')) * 10000;
  if (!Number.isSafeInteger(micros) || micros < 10000) throw Error('Некоректна сума в доларах.');
  return micros;
}

export const dollars = micros => '$' + (micros / 1e6).toFixed(2);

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
  writeFileSync(temp, JSON.stringify({ ceilingUsd: micros / 1e6 }) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
  return micros;
}

// Each completed call can unlock the next tranche. Never treat missing usage as free.
export function allocation(limits, spent) {
  const { initialCostMicros: initial, costMicros: cap } = limits;
  if (!initial || spent === null) return null;
  return Math.min(cap, (Math.floor(spent / initial) + 1) * initial);
}

export function codexEstimate(run) {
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

export function spending(limits, spent, estimate) {
  const current = allocation(limits, spent);
  return {
    initialUsd: limits.initialCostMicros / 1e6, ceilingUsd: limits.costMicros / 1e6,
    allocatedUsd: current === null ? null : current / 1e6,
    spentUsd: spent === null ? null : spent / 1e6,
    remainingUsd: spent === null ? null : Math.max(0, limits.costMicros - spent) / 1e6,
    ...(estimate && { codexEstimatedUsd: spent === null || estimate.estimatedMicros === null ? null : estimate.estimatedMicros / 1e6 }),
  };
}
