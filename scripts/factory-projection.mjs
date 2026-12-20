import { cliMessages } from './factory-cli-messages.mjs';
import { codexCostMicros } from '../bin/openai-cost-estimate.js';
import { sumMeter } from './factory-phase-models.mjs';
import { isBudgetOnly, maxPlanningRepairs, retryCounts } from './factory-retries.mjs';

const count = n => Number.isSafeInteger(n) && n >= 0;
const same = (a, b) => a.phase === b.phase && a.model === b.model && a.effort === b.effort;
const initial = { correction: 'architect', 'spec-re-review': 'spec-review', fix: 'implementation', 're-review': 'review' };

function projectedCall(row, plan, history) {
  const calls = history.filter(c => same(c, row) && count(c.cacheReadTokens) && count(c.inputTokens)
    && c.cacheReadTokens <= c.inputTokens && count(c.outputTokens) && c.tokens === c.inputTokens + c.outputTokens);
  const source = calls.length >= 3 ? 'history' : 'no-cache';
  let inputTokens, outputTokens, cacheReadTokens = 0;
  if (source === 'history') {
    const mean = value => {
      const total = calls.reduce((sum, call) => sum + BigInt(value(call)), 0n);
      return Number((total + BigInt(calls.length - 1)) / BigInt(calls.length));
    };
    cacheReadTokens = mean(c => c.cacheReadTokens);
    inputTokens = mean(c => c.inputTokens - c.cacheReadTokens) + cacheReadTokens;
    outputTokens = mean(c => c.outputTokens);
  } else {
    const phase = row.phase === 'correction' && plan.enhanced ? 'synthesis' : initial[row.phase] ?? row.phase;
    const full = plan.rows.find(r => r.phase === phase);
    if (!count(full?.inputTokens) || !count(full.outputTokens)) return { source, price: null };
    inputTokens = Math.max(full.inputTokens, row.inputTokens);
    outputTokens = Math.max(full.outputTokens, row.outputTokens);
  }
  const price = codexCostMicros({ tokens: inputTokens + outputTokens, inputTokens, outputTokens, cacheReadTokens }, row);
  return { source, price };
}

// The run has passed validateCharges (including callOrder and analysis slots).
// Reservations carry an attempt number before they carry a charge.
function queue(plan, automation, run, workflow, finished) {
  const quick = plan.roles.includes('Quick');
  if (finished || quick) return { base: finished ? [] : ['quick'], extra: [] };
  if (!automation) return null;
  const phase = run?.budgetResume ?? run?.phase ?? 'Architect';
  if (['budget', 'blocked', 'planning-blocked'].includes(phase)) return { base: [], extra: [] };
  if (phase === 'uncertain') return null;
  const state = run ?? { automation, repairs: 0 };
  const counts = retryCounts(state, plan);
  // A budget-only task has no count limit: it is priced from the forecast, never from an allowance.
  const forecastOnly = isBudgetOnly(state);
  let m = forecastOnly ? Math.max(0, plan.repairs - counts.repairs) : counts.maxRepairs - counts.repairs;
  let c = forecastOnly ? 0 : counts.maxCompletions - counts.completions;
  let p = 0;
  const base = [];
  if (phase === 'verify') {
    if (!m || workflow?.success !== undefined || workflow?.phase === 'human-pr') m = c = 0;
    else if (!count(workflow?.attempts) || !count(workflow.budget) || workflow.reservation !== undefined) return null;
    else if (workflow.attempts + 1 >= workflow.budget) m = c = 0;
  } else {
    const specs = run?.specRounds.length ?? 0;
    if (!run?.approvedDigest) {
      const attempts = run?.byRole.Architect.attempts ?? 0;
      const correction = phase === 'planning' || (phase === 'Architect' && attempts >= (plan.enhanced ? 2 : 1));
      if (correction) base.push('correction');
      else if (phase === 'Architect') {
        if (plan.enhanced && !attempts) base.push('analysis-1', 'analysis-2', 'analysis-3');
        base.push(plan.enhanced ? 'synthesis' : 'architect');
      }
      base.push(specs ? 'spec-re-review' : 'spec-review');
      p = (forecastOnly ? 2 : maxPlanningRepairs(state)) - (run?.planningRepairs ?? 0) - Number(correction);
      if (forecastOnly) p = Math.max(0, p);
    }
    if (phase !== 'Reviewer') base.push(run?.byRole.Implementer.attempts ? 'fix' : 'implementation');
    base.push((run?.byRole.Reviewer.attempts ?? 0) > specs ? 're-review' : 'review');
  }
  const extra = [...Array(p).fill('correction'), ...Array(p).fill('spec-re-review'),
    ...Array(m + c).fill('fix'), ...Array(m).fill('re-review')];
  return { base, extra };
}

export function codexProjection(plan, limits, { history = [], automation, run, workflow, finished = false, unknown = false } = {}) {
  if (!plan) return;
  const calls = run?.phaseCalls ?? [];
  const reconciled = plan.roles.includes('Architect') && run?.synthesisReconciled;
  const measured = reconciled ? [reconciled, ...calls] : calls;
  const spentMicros = unknown || (run && !Array.isArray(run.phaseCalls)) ? null : sumMeter(measured, 'costMicros');
  const mixed = !plan.roles.includes('Quick') && plan.roles.length < 3;
  const sources = {};
  const prices = new Map();
  const remaining = queue(plan, run?.automation ?? automation, run, workflow, finished);
  function total(start, phases) {
    if (!count(start) || !phases) return null;
    let sum = start;
    for (const phase of phases) {
      const row = plan.rows.find(r => r.phase === phase);
      if (!row) continue; // Another provider owns this phase.
      if (!prices.has(phase)) {
        const { source, price } = projectedCall(row, plan, history);
        const last = calls.findLast(c => same(c, row));
        sources[phase] = source;
        prices.set(phase, price === null ? null : Math.max(price, last?.costMicros ?? 0));
      }
      const price = prices.get(phase);
      if (!count(price) || !count(sum + price)) return null;
      sum += price;
    }
    return sum;
  }
  const baseMicros = total(spentMicros, remaining?.base);
  const retryMicros = total(baseMicros, remaining?.extra);
  const risk = n => count(n) && count(limits.costMicros) ? n > limits.costMicros : null;
  const types = new Set(Object.values(sources));
  const source = retryMicros === null ? 'unknown' : types.size > 1 ? 'mixed' : types.values().next().value ?? 'actual';
  return { spentMicros, baseMicros, retryMicros, baseRisk: risk(baseMicros), retryRisk: risk(retryMicros), mixed, source, sources };
}

export function projectionText(value, language) {
  const t = cliMessages[language];
  const { spentMicros, baseMicros, retryMicros, baseRisk, retryRisk, source, mixed } = value;
  const amount = (n, risk) => n === null ? '?' : '$' + (n / 1e6).toFixed(6)
    + (risk ? ' (' + t.projectionRisk + ')' : '');
  const labels = { history: t.projectionHistory, 'no-cache': t.projectionAssumption,
    mixed: t.projectionHistory + ' + ' + t.projectionAssumption, actual: t.projectionActual, unknown: '?' };
  return [mixed ? t.codexShare : 'Codex', t.projectionSpent + ' ' + amount(spentMicros),
    t.projectionBase + ' ' + amount(baseMicros, baseRisk),
    t.projectionRetry + ' ' + amount(retryMicros, retryRisk), labels[source]].join(' · ');
}
