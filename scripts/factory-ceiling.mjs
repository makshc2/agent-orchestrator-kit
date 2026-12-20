// The USD ceiling of a budget-only task: when the next round pauses and what the pause report says.
// Pure functions: no file is read and no process is called.
import { UNBOUNDED, isBudgetOnly } from './factory-retries.mjs';

// The ceiling of a task with no USD limit. The same value as UNBOUNDED, under its own name.
export const UNLIMITED_COST_MICROS = UNBOUNDED;

export const isUnlimited = limits => limits?.costMicros === UNLIMITED_COST_MICROS;

// A ceiling in USD for any output: the word 'unlimited' for an unlimited ceiling, whose remaining balance is null.
export function usdCeiling(costMicros, spentMicros = null) {
  const unlimited = costMicros === UNLIMITED_COST_MICROS;
  return {
    ceilingUsd: unlimited ? 'unlimited' : costMicros / 1e6,
    remainingUsd: unlimited || spentMicros === null ? null : Math.max(0, costMicros - spentMicros) / 1e6,
  };
}

// The spend notices of a task with an unlimited ceiling, in USD.
export const NOTICE_THRESHOLDS = [25, 50, 100];

// The thresholds the spend has reached and that were not announced yet, ascending. An unknown spend reaches none.
export function dueNotices(spentMicros, announced = []) {
  if (!Number.isSafeInteger(spentMicros)) return [];
  return NOTICE_THRESHOLDS.filter(usd => spentMicros >= usd * 1e6 && !announced.includes(usd));
}

// The larger of the last charge of a role and the forecast of its Codex phase row, as `affordable` prices a code round.
function charge(run, role, phase) {
  const last = run.taskBudget?.charges?.findLast(c => c.role === role);
  const price = run.phasePlan?.rows?.find(row => row.phase === phase)?.forecastMicros;
  return Math.max(last?.costMicros ?? 0, price ?? 0);
}

// The price of the next round in USD micros. 0 means no price basis.
export function roundPrice(run, step) {
  const plan = step === 'review' && !run.approvedDigest;
  if (step === 'planning') return charge(run, 'Architect', 'correction') + charge(run, 'Reviewer', 'spec-re-review');
  if (plan) return charge(run, 'Reviewer', 'spec-re-review');
  if (step === 'Implementer' || step === 'review') return charge(run, 'Implementer', 'fix') + charge(run, 'Reviewer', 're-review');
  if (step === 'Reviewer') return charge(run, 'Reviewer', 're-review');
  // The first Architect call and every phase that calls no model.
  return 0;
}

const stepOf = run => run.phase === 'budget' ? run.budgetResume : run.phase;

// Why a budget-only task pauses before its next round, or null.
export function pauseFor(run, limits) {
  if (!isBudgetOnly(run)) return null;
  const spent = run.usage?.costMicros;
  if (spent === null) return 'unknown-cost';
  if (isUnlimited(limits)) return null;
  const balance = limits.costMicros - spent;
  if (balance <= 0) return 'ceiling';
  const price = roundPrice(run, stepOf(run));
  return price > 0 && price > balance ? 'forecast' : null;
}

const usd = micros => micros === null ? null : micros / 1e6;

// The report of a pause, built on demand and never stored.
export function ceilingReport(run, limits) {
  const reason = pauseFor(run, limits);
  if (!reason) return null;
  const spent = run.usage.costMicros;
  const price = roundPrice(run, stepOf(run)) || null;
  const need = price === null ? null : 2 * price;
  let suggested = null;
  if (reason !== 'unknown-cost') {
    suggested = need === null ? 2 * limits.costMicros
      : Math.ceil(Math.max(spent + need, limits.costMicros + 1e6) / 1e6) * 1e6;
  }
  return {
    reason,
    spentUsd: usd(spent),
    ...usdCeiling(limits.costMicros, spent),
    roundUsd: usd(price),
    needUsd: usd(need),
    suggestedUsd: usd(suggested),
    raiseUsd: suggested === null ? null : usd(suggested - limits.costMicros),
  };
}
