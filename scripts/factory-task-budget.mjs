import { validatePolicy, retryCounts, maxRounds, maxPlanningRepairs, reviewFailures, isBudgetOnly } from './factory-retries.mjs';
import { callOrder, validatePhaseCalls, validatePhasePlan } from './factory-phase-models.mjs';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { ANALYSIS_LIMIT, validAnalysisReason } from './factory-analysis-reply.mjs';

const count = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const meters = ['tokens', 'costMicros'];
const dimensions = ['tokens', 'timeMs', 'repairs', 'verify'];
const counters = ['accepted', 'missing', 'unreliable', 'invalid', 'duplicate'];
const providers = ['codex', 'claude', 'cursor', 'grok', 'grok-cursor'];
const roles = ['Architect', 'Implementer', 'Reviewer'];

function fields(value, allowed) {
  return record(value) && Object.keys(value).length > 0 && Object.keys(value).every(k => allowed.includes(k));
}

function caps(input, global = false) {
  if (!global && !fields(input, meters)) throw Error('Invalid limits');
  const out = {};
  for (const key of meters) {
    if (Object.hasOwn(input, key)) {
      if (!count(input[key]) || !input[key]) throw Error('Invalid cap');
      out[key] = input[key];
    }
  }
  return out;
}

export function normalizeLimits(input) {
  if (!count(input?.repairs) || !fields(input, ['repairs', ...meters, 'roles', 'reviewerReserve', 'initialCostMicros'])) {
    throw Error('Invalid limits');
  }
  const limits = { repairs: input.repairs, ...caps(input, true) };
  if (input.initialCostMicros !== undefined) {
    if (!count(input.initialCostMicros) || !input.initialCostMicros || !(input.initialCostMicros <= limits.costMicros)) {
      throw Error('Invalid initial cost');
    }
    limits.initialCostMicros = input.initialCostMicros;
  }
  if (input.roles !== undefined) {
    if (!fields(input.roles, roles)) throw Error('Invalid roles');
    limits.roles = {};
    for (const role of roles) {
      if (Object.hasOwn(input.roles, role)) limits.roles[role] = caps(input.roles[role]);
    }
  }
  if (input.reviewerReserve !== undefined) {
    limits.reviewerReserve = caps(input.reviewerReserve);
    for (const [key, amount] of Object.entries(limits.reviewerReserve)) {
      if (!limits[key] || amount > limits[key] || amount > (limits.roles?.Reviewer?.[key] ?? Infinity)) {
        throw Error('Invalid reserve');
      }
    }
  }
  return limits;
}

export function allowance(limits, run, role) {
  const remaining = { repairs: limits.repairs - run.repairs };
  for (const key of meters) {
    let balance = Infinity;
    if (limits[key] !== undefined) {
      if (run.usage[key] === null) return null;
      balance = limits[key] - run.usage[key];
      const reserved = limits.reviewerReserve?.[key];
      if (role !== 'Reviewer' && reserved) {
        balance -= Math.max(0, reserved - run.byRole.Reviewer[key]);
      }
    }
    const cap = limits.roles?.[role]?.[key];
    if (cap !== undefined) {
      const used = run.byRole[role][key];
      if (used === null) return null;
      balance = Math.min(balance, cap - used);
    }
    if (balance <= 0) return null;
    if (balance !== Infinity) remaining[key] = balance;
  }
  return remaining;
}

export const analysisTarget = available => Math.floor(available / 4);

export function analysisAllocation(remaining, limits, run) {
  if (!remaining) return null;
  const share = { repairs: remaining.repairs };
  for (const key of meters) {
    if (remaining[key] === undefined) continue;
    const available = key === 'costMicros' && limits.initialCostMicros
      ? Math.min(remaining[key], limits.initialCostMicros) : remaining[key];
    share[key] = analysisTarget(available);
    if (!share[key]) return null;
  }
  // Each parallel worker still receives its forecast. Automatic tasks account
  // for all three replies against the approved balance before any synthesis.
  // Direct runs keep their hard per-worker caps, as do explicit token limits.
  const caps = isBudgetOnly(run) && limits.initialCostMicros
    ? { ...share, costMicros: remaining.costMicros } : share;
  return { share, caps };
}

export function analysisConsent(intake, limits) {
  const { prompt } = intake;
  if (!prompt || equal(prompt, limits)) return undefined;
  const { analysisDecision: decision, phasePlan } = prompt;
  const keys = ['limits'];
  if (prompt.cycle === 1) {
    requireValid(intake.tier !== 'Quick' && (!phasePlan || phasePlan.cycle === 1)
      && /^[a-f0-9]{64}$/.test(prompt.binaryDigest));
    keys.push('cycle', 'binaryDigest');
    if (Object.hasOwn(prompt, 'automation')) {
      validatePolicy(prompt.automation, limits.repairs);
      keys.push('automation');
    }
  }
  if (phasePlan) {
    keys.push('phasePlan');
    validatePhasePlan(phasePlan, intake);
    requireValid(phasePlan.repairs === limits.repairs && phasePlan.enhanced === (decision?.answer === 'yes'));
  }
  if (decision) keys.push('analysisDecision');
  requireValid((phasePlan || decision || prompt.cycle) && exact(prompt, keys) && equal(prompt.limits, limits));
  if (!decision) return undefined;
  requireValid(intake.tier === 'Strict' && intake.triage?.recommended === 'Strict' && intake.taskBudget
    && exact(decision, ['offerDigest', 'answer']) && (decision.answer === 'yes' || ((phasePlan || prompt.cycle) && decision.answer === 'no'))
    && typeof decision.offerDigest === 'string' && /^[0-9a-f]{64}$/.test(decision.offerDigest));
  return decision.answer === 'yes' ? decision : undefined;
}

export function validateAnalysis(run, intake) {
  const decision = analysisConsent(intake, run.taskBudget?.originalLimits);
  requireValid((intake.prompt?.cycle === 1) === Array.isArray(run.specRounds));
  if (intake.prompt) requireValid(equal(intake.prompt.phasePlan, run.phasePlan));
  if (run.extension) {
    requireValid(!intake.prompt?.automation && intake.prompt?.cycle === 1 && run.extension === true && run.automation);
  } else requireValid(equal(run.automation, intake.prompt?.automation));
  if (run.phasePlan) validatePhasePlan(run.phasePlan, intake);
  if (!decision) return requireValid(!Object.hasOwn(run, 'analysis'));
  requireValid(exact(run.analysis, ['offerDigest', 'slots']) && run.analysis.offerDigest === decision.offerDigest
    && equal(run.analysis.slots, [1, 2, 3]));
}

function validateBatch(charge, caps, run) {
  requireValid(caps && Array.isArray(charge.items) && charge.items.length === 3);
  const totals = { tokens: 0, costMicros: 0 };
  let complete = true;
  for (const [index, item] of charge.items.entries()) {
    const keys = ['slot', 'outcome', ...meters];
    if (Object.hasOwn(item ?? {}, 'invalidReason')) {
      requireValid(item.outcome === 'invalid' && validAnalysisReason(item.invalidReason));
      keys.push('invalidReason');
    }
    requireValid(exact(item, keys) && item.slot === index + 1
      && ['ok', 'invalid', 'unknown', 'budget'].includes(item.outcome));
    if (item.outcome !== 'ok') complete = false;
    for (const key of meters) {
      const value = item[key];
      requireValid(value === null || count(value));
      if (item.outcome === 'ok' && caps[key] !== undefined) requireValid(value !== null && value <= caps[key]);
      const sum = totals[key] === null || value === null ? null : totals[key] + value;
      if (sum !== null && !count(sum)) complete = false;
      totals[key] = count(sum) ? sum : null;
    }
  }
  requireValid(meters.every(key => totals[key] === charge[key]));
  if (!complete) requireValid(run.byRole.Architect.attempts === 1);
}

export function analysisReport(run) {
  if (!run?.analysis) return undefined;
  const [batch, synthesis] = run.taskBudget.charges;
  const slots = batch?.items ?? run.analysis.slots.map(slot => ({ slot, outcome: run.byRole.Architect.attempts ? 'pending' : 'skipped' }));
  const initial = run.taskBudget.originalLimits?.initialCostMicros;
  const target = isBudgetOnly(run) && initial ? analysisTarget(initial) : null;
  const publicSlots = slots.map(({ slot, outcome, tokens, costMicros, invalidReason }) => ({ slot, outcome,
    ...(tokens !== undefined && { tokens }), ...(costMicros !== undefined && { costMicros }),
    ...(target !== null && costMicros > target && { overTargetMicros: costMicros - target }),
    ...(invalidReason !== undefined && { invalidReason }) }));
  return { slots: publicSlots, synthesis: synthesis
    ? { outcome: synthesis.outcome, tokens: synthesis.tokens, costMicros: synthesis.costMicros }
    : { outcome: run.byRole.Architect.attempts >= 2 ? 'pending' : 'skipped' },
    ...(run.synthesisCheckpoint && { recovery: {
      state: run.phase === 'budget' ? 'budget-blocked'
        : run.byRole.Architect.attempts === 2 && !run.pendingSynthesisUsage ? 'needs-reconciliation' : 'ready',
      ...(run.pendingSynthesisUsage && { recordedUsage: run.pendingSynthesisUsage }),
    } }),
    ...(run.synthesisReconciled && { reconciledSynthesis: run.synthesisReconciled }) };
}

export function synthesisMeasurement(value) {
  return exact(value, [...meters, 'timeMs']) && [...meters, 'timeMs'].every(key => count(value[key]));
}

export function effectiveLimits(originalLimits, snapshot) {
  const original = normalizeLimits(originalLimits);
  const { tokens, repairs } = snapshot.calculation.limits;
  return normalizeLimits({
    ...original,
    ...(!advisoryBudget(snapshot) && { tokens: Math.min(original.tokens ?? Infinity, tokens) }),
    repairs: Math.min(original.repairs, repairs),
  });
}

export function advisoryBudget(snapshot) {
  return snapshot?.version >= 2 && snapshot.inputs.config.mode !== 'hard';
}

export function raisedTokenLimits(originalLimits, snapshot, tokens, limits = effectiveLimits(originalLimits, snapshot)) {
  requireValid(count(limits.tokens) && count(tokens) && tokens > limits.tokens
    && tokens <= snapshot.calculation.ceilings.tokens
    && (snapshot.version >= 2 || tokens <= (originalLimits.tokens ?? Infinity)));
  return { ...limits, tokens };
}

// A USD ceiling raised by the operator of a paused budget-only task.
export function raisedCeilingLimits(limits, costMicros) {
  requireValid(count(limits?.costMicros) && count(costMicros) && costMicros > limits.costMicros
    && costMicros >= (limits.initialCostMicros ?? 0));
  try {
    return normalizeLimits({ ...limits, costMicros });
  } catch {
    return requireValid(false);
  }
}

function requireValid(condition) {
  if (!condition) throw Error('Invalid taskBudget');
}

function exact(value, keys) {
  return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function vector(value, partial = false) {
  requireValid(partial ? fields(value, dimensions) : exact(value, dimensions));
  for (const [key, amount] of Object.entries(value)) {
    requireValid(count(amount) && (key === 'repairs' || amount > 0));
  }
}

function validateInputs({ tier, config, budget }) {
  requireValid(['Standard', 'Strict'].includes(tier) && (budget === null || (count(budget) && budget > 0)));
  requireValid(fields(config, ['profile', 'global', 'override', 'mode'])
    && (!Object.hasOwn(config, 'mode') || ['advisory', 'hard'].includes(config.mode)));
  const { profile, global } = config;
  requireValid(exact(profile, ['executors', 'Standard', 'Strict']) && exact(profile.executors, roles));
  const labels = Object.values(profile.executors);
  requireValid(labels.every(label => label === 'adapter') || labels.every(label => providers.includes(label)));
  vector(profile.Standard);
  vector(profile.Strict);
  vector(global);
  if (Object.hasOwn(config, 'override')) vector(config.override, true);
}

function calculate({ tier, config, budget }, history) {
  const base = config.profile[tier];
  const ceilings = { ...config.global };
  if (budget !== null) ceilings.verify = Math.min(ceilings.verify, budget);
  const recommended = {};
  const override = config.override ?? {};
  for (const key of dimensions) {
    requireValid((override[key] ?? 0) <= ceilings[key]);
    recommended[key] = Math.min(ceilings[key], Math.max(base[key], history.maximum?.[key] ?? 0));
  }
  return { base, history, ceilings, recommended, override, limits: { ...recommended, ...override } };
}

function snapshotOf(inputs, history, version = 3) {
  const snapshot = { version, inputs, calculation: calculate(inputs, history) };
  const canonical = JSON.stringify(snapshot, (_, value) => record(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return { ...snapshot, hash: createHash('sha256').update(canonical).digest('hex') };
}

export function createBudget(cwd, name, tier, config, budget = null, calls) {
  const inputs = { tier, config, budget };
  validateInputs(inputs);
  return snapshotOf(inputs, collectHistory(cwd, name, tier, config.profile.executors, calls));
}

// Only automatic budget-only tasks can exceed their verification forecast.
export function validVerificationAttempts({ attempts, budget, prompt }) {
  return count(attempts) && count(budget) && budget > 0 && (attempts <= budget || isBudgetOnly(prompt));
}

export function checkBudget(workflow) {
  if (!workflow || !Object.hasOwn(workflow, 'taskBudget')) return null;
  const snapshot = workflow.taskBudget;
  const inputs = snapshot?.inputs;
  requireValid(exact(inputs, ['tier', 'config', 'budget']));
  validateInputs(inputs);
  requireValid(workflow.tier === inputs.tier || workflow.tier === 'Strict');
  const history = snapshot.calculation?.history;
  requireValid(exact(history, [...counters, 'maximum']) && counters.every(key => count(history[key]))
    && history.missing <= history.accepted);
  // Observations, unlike limits, may consume zero tokens or milliseconds.
  const maximum = history.maximum;
  requireValid(history.accepted === 0 ? maximum === null
    : exact(maximum, dimensions) && dimensions.every(key => count(maximum[key])) && maximum.verify > 0);
  requireValid([1, 2, 3].includes(snapshot.version) && (snapshot.version >= 2 || !Object.hasOwn(inputs.config, 'mode'))
    && equal(snapshot, snapshotOf(inputs, history, snapshot.version)) && workflow.budget === snapshot.calculation.limits.verify);
  const { attempts, reservation, success } = workflow;
  requireValid(validVerificationAttempts(workflow));
  // Factory numbers are absolute within a plan. Only workflow attempts spend this budget.
  if (reservation !== undefined) {
    requireValid(attempts > 0 && success === undefined && count(reservation) && count(reservation + 1));
  }
  if (success !== undefined) requireValid(attempts > 0 && count(success) && success > 0);
  return snapshot;
}

function phaseIsIncomplete(run, limits, i, r) {
  const c = retryCounts(run, limits);
  return run.phase === 'blocked' && (run.automation ? c.completions === c.maxCompletions || !!run.stopReason : run.repairs === limits.repairs) && i === run.repairs + 1 && i === r + 1
    && Array.isArray(run.incomplete) && run.incomplete.length > 0
    && run.incomplete.every(id => typeof id === 'string' && /^\d+\.\d+$/.test(id));
}

function checkPhase(run, byRole, limits) {
  const a = byRole.Architect.attempts;
  const i = byRole.Implementer.attempts;
  const r = byRole.Reviewer.attempts - (run.specRounds?.length ?? 0) - reviewFailures(run).length + (run.unreviewed?.length ?? 0);
  if (Object.hasOwn(run, 'incomplete')) {
    requireValid(Array.isArray(run.specRounds) && run.specRounds.at(-1) === a
      && a === run.planningRepairs + (run.analysis ? 2 : 1)
      && phaseIsIncomplete(run, limits, i, r));
    return;
  }
  if (run.stopReason && run.phase === 'blocked' && i === r + 1) {
    requireValid(run.automation && i === run.repairs + 1 && run.specRounds.at(-1) === a
      && a === run.planningRepairs + (run.analysis ? 2 : 1));
    return;
  }
  if (a === 0) {
    requireValid(run.phase === 'budget' && run.planningRepairs === 0 && run.repairs === 0);
    if (run.analysis) requireValid(!i && !r && !run.budgetResume && !run.plan
      && !analysisAllocation(allowance(limits, run, 'Architect'), limits, run));
    return;
  }
  if (run.analysis && a === 1) {
    requireValid(['budget', 'uncertain', 'planning-blocked'].includes(run.phase) && !run.budgetResume
      && !run.plan && run.planningRepairs === 0 && run.repairs === 0 && !i && !r);
    return;
  }
  requireValid(a === run.planningRepairs + (run.analysis ? 2 : 1));
  const phase = run.phase === 'uncertain' ? run.reserved : run.phase;
  if (run.phase === 'uncertain' && phase === 'Reviewer' && !i && run.specRounds?.length) {
    requireValid(!r && run.specRounds.at(-1) === a && !run.repairs);
  } else if (['Architect', 'planning', 'planning-blocked', 'review'].includes(phase)) {
    requireValid(i === 0 && run.repairs === 0);
  } else if (phase === 'budget') {
    requireValid(i === run.repairs + 1 || (i === run.repairs && i === r));
  } else if (phase === 'Implementer' && run.phase !== 'uncertain') {
    requireValid(i === r && i === run.repairs);
  } else if (phase === 'Implementer' || (phase === 'Reviewer' && run.phase !== 'uncertain')) {
    requireValid(i === r + 1 && i === run.repairs + 1);
  } else {
    requireValid(['Reviewer', 'blocked', 'verify'].includes(phase) && i === r && r === run.repairs + 1);
  }
}

const components = ['freshInput', 'output', 'cacheRead', 'cacheWrite'];
const validFingerprint = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

function validateCall(call, charge, role, attempt, executor) {
  requireValid(exact(call, ['role', 'attempt', 'slot', 'executor', 'kind', 'fingerprint', ...components, ...meters, 'costSource'])
    && call.role === role && call.attempt === attempt && call.executor === executor && call.slot === (charge.slot ?? null)
    && meters.every(key => call[key] === charge[key])
    && components.every(key => call[key] === null || count(call[key]))
    && (call.costMicros === null ? call.costSource === null : ['reported', 'estimated'].includes(call.costSource)));
  if (charge.outcome === 'unknown') {
    requireValid(call.kind === 'unknown' && call.fingerprint === null && [...components, ...meters].every(key => call[key] === null));
    return;
  }
  requireValid(call.kind === 'linked' ? validFingerprint(call.fingerprint)
    : call.kind === 'unlinked' && executor === 'codex' && call.fingerprint === null && meters.some(key => count(call[key])));
  if (call.tokens !== null) {
    const sum = components.reduce((n, key) => n + (call[key] ?? 0), 0);
    requireValid(sum <= call.tokens && (components.some(key => call[key] === null) || sum === call.tokens));
  }
}

export function validateCharges(run, snapshot) {
  const data = run?.taskBudget;
  const legacyRaise = Object.hasOwn(data ?? {}, 'raisedTokens');
  const raised = Object.hasOwn(data ?? {}, 'tokenRaises');
  // A budget-only task may carry USD ceiling raises and operator estimates of unknown costs.
  const ceilingRaised = Object.hasOwn(data ?? {}, 'ceilingRaises');
  const estimated = Object.hasOwn(data ?? {}, 'operatorCosts');
  const keys = ['snapshotHash', 'executors', 'originalLimits', 'effectiveLimits', 'charges'];
  let cursor = 0;
  if (snapshot.version === 3) {
    keys.push('calls');
    requireValid(Array.isArray(data?.calls));
  }
  const optional = [...(legacyRaise ? ['raisedTokens'] : raised ? ['tokenRaises'] : []),
    ...(ceilingRaised ? ['ceilingRaises'] : []), ...(estimated ? ['operatorCosts'] : [])];
  requireValid(!(legacyRaise && raised) && exact(data, [...keys, ...optional])
    && data.snapshotHash === snapshot.hash && equal(data.executors, snapshot.inputs.config.profile.executors));
  const budgetOnly = isBudgetOnly(run);
  requireValid((!ceilingRaised && !estimated) || budgetOnly);
  requireValid(!ceilingRaised || !(legacyRaise || raised));
  const { originalLimits, charges } = data;
  const ceilingRaises = ceilingRaised ? data.ceilingRaises : [];
  const operatorCosts = estimated ? data.operatorCosts : [];
  requireValid(Array.isArray(charges) && Array.isArray(ceilingRaises) && (!ceilingRaised || ceilingRaises.length > 0)
    && ceilingRaises.every((entry, index) => exact(entry, ['after', 'costMicros']) && count(entry.after)
      && entry.after > (ceilingRaises[index - 1]?.after ?? 0) && entry.after <= charges.length
      && count(entry.costMicros) && entry.costMicros > (ceilingRaises[index - 1]?.costMicros ?? 0))
    && Array.isArray(operatorCosts) && (!estimated || operatorCosts.length > 0)
    && operatorCosts.every((entry, index) => exact(entry, ['index', 'costMicros']) && count(entry.index)
      && entry.index > (operatorCosts[index - 1]?.index ?? -1) && entry.index < charges.length
      && count(entry.costMicros) && record(charges[entry.index]) && charges[entry.index].costMicros === null));
  const estimates = new Map(operatorCosts.map(entry => [entry.index, entry.costMicros]));
  const checkpoint = run.synthesisCheckpoint;
  const reconciled = run.synthesisReconciled;
  if (Object.hasOwn(run, 'analysis')) {
    requireValid(!legacyRaise && snapshot.inputs.tier === 'Strict'
      && exact(run.analysis, ['offerDigest', 'slots']) && equal(run.analysis.slots, [1, 2, 3])
      && typeof run.analysis.offerDigest === 'string' && /^[0-9a-f]{64}$/.test(run.analysis.offerDigest));
  }
  let limits = effectiveLimits(originalLimits, snapshot);
  const raises = legacyRaise ? [{ after: run.planningRepairs + 1, tokens: data.raisedTokens }] : raised ? data.tokenRaises : [];
  requireValid(Array.isArray(charges) && Array.isArray(raises) && (!raised || raises.length > 0)
    && raises.every((entry, index) => exact(entry, ['after', 'tokens']) && count(entry.after)
      && entry.after > (raises[index - 1]?.after ?? 0) && entry.after <= charges.length)
    && count(run.planningRepairs) && run.planningRepairs <= maxPlanningRepairs(run)
    && count(run.repairs) && run.repairs <= maxRounds(run, limits));
  if (checkpoint !== undefined || reconciled !== undefined) {
    requireValid(run.analysis && snapshot.version === 3 && charges[0]?.items?.length === 3
      && charges[0].items.every(item => item?.outcome === 'ok')
      && meters.every(key => count(charges[0][key]))
      && new Set(data.calls.slice(0, 3).map(call => call.fingerprint)).size === 3
      && data.calls.slice(0, 3).every(call => validFingerprint(call.fingerprint)));
  }
  if (checkpoint !== undefined) {
    requireValid(Array.isArray(checkpoint) && checkpoint.length === 3
      && checkpoint.every(summary => text(summary) && summary.length <= ANALYSIS_LIMIT)
      && charges.length === 1 && !run.planningRepairs && ['uncertain', 'planning-blocked', 'budget'].includes(run.phase)
      && (run.byRole.Architect.attempts === 1 || (run.phase === 'uncertain' && run.byRole.Architect.attempts === 2)));
  }
  if (run.pendingSynthesisUsage !== undefined) {
    requireValid(checkpoint !== undefined && run.phase === 'uncertain' && run.byRole.Architect.attempts === 2
      && synthesisMeasurement(run.pendingSynthesisUsage));
  }
  if (reconciled !== undefined) {
    requireValid(exact(reconciled, ['attempts', ...meters, 'timeMs']) && count(reconciled.attempts) && reconciled.attempts > 0
      && [...meters, 'timeMs'].every(key => count(reconciled[key])) && (checkpoint !== undefined || charges.length >= 2));
  }
  if (run.automation) requireValid(snapshot.version === 3 && advisoryBudget(snapshot) && limits.initialCostMicros
    && Array.isArray(run.specRounds));
  const uncertain = run.phase === 'uncertain';
  requireValid(uncertain ? roles.includes(run.reserved) : !Object.hasOwn(run, 'reserved'));
  requireValid(roles.every(role => count(run.byRole?.[role]?.attempts)));
  const calls = roles.reduce((sum, role) => sum + run.byRole[role].attempts, 0);
  // The durable reservation may precede the reply, or still be open after accounting it.
  requireValid(calls === charges.length || (uncertain && calls === charges.length + 1));
  const usage = { tokens: 0, costMicros: 0 };
  const byRole = Object.fromEntries(roles.map(role => [role, { attempts: 0, ...usage }]));
  const deadline = advisoryBudget(snapshot) ? Infinity : snapshot.calculation.limits.timeMs;
  let nextRaise = 0;
  let nextCeiling = 0;
  let timeMs = 0;
  const at = callOrder(run);
  for (let index = 0; index < calls; index++) {
    const { role, round } = at(index);
    const repairs = round ? round - 1 : 0;
    const last = index === calls - 1;
    if (last && uncertain) requireValid(role === run.reserved);
    const remaining = allowance(limits, { usage, byRole, repairs }, role);
    requireValid(repairs <= run.repairs && remaining && timeMs !== null && timeMs < deadline);
    byRole[role].attempts++;
    if (index === charges.length) break;
    const charge = charges[index];
    const extra = run.analysis && index < 2 ? [index === 0 ? 'items' : 'outcome'] : [];
    requireValid(exact(charge, ['role', ...meters, 'timeMs', ...extra]) && charge.role === role && count(charge.timeMs));
    if (run.analysis && index === 0) validateBatch(charge, analysisAllocation(remaining, limits, run)?.caps, run);
    if (run.analysis && index === 1) {
      requireValid(charge.outcome === 'ok' || (charge.outcome === 'invalid' && last
        && ['planning-blocked', 'uncertain', 'budget'].includes(run.phase) && !run.budgetResume));
    }
    if (snapshot.version === 3) {
      for (const item of charge.items ?? [charge]) {
        validateCall(data.calls[cursor++], item, role, byRole[role].attempts, data.executors[role]);
      }
    }
    timeMs += charge.timeMs;
    let exceeded = timeMs > deadline;
    let tokenOverrun = false;
    if (!count(timeMs)) timeMs = null;
    for (const key of meters) {
      // The operator's estimate of an unknown cost counts in the sums; the charge and its call keep null.
      const value = key === 'costMicros' && charge[key] === null && estimates.has(index) ? estimates.get(index) : charge[key];
      requireValid(value === null || count(value));
      const overrun = remaining[key] !== undefined && (value === null || value > remaining[key]);
      if (key === 'tokens') tokenOverrun = overrun;
      else if (overrun) exceeded = true;
      for (const row of [usage, byRole[role]]) {
        const sum = row[key] === null || value === null ? null : row[key] + value;
        if (sum !== null && !count(sum)) exceeded = true;
        row[key] = count(sum) ? sum : null;
      }
    }
    const increase = raises[nextRaise];
    const ceiling = ceilingRaises[nextCeiling];
    if (ceiling?.after === index + 1) {
      // Replayed after the call that preceded the raise, which may have overrun the previous ceiling.
      limits = raisedCeilingLimits(limits, ceiling.costMicros);
      requireValid(!tokenOverrun && count(usage.costMicros) && usage.costMicros < limits.costMicros);
      nextCeiling++;
    } else if (increase?.after === index + 1) {
      requireValid(!run.analysis || index > 0);
      limits = raisedTokenLimits(originalLimits, snapshot, increase.tokens, limits);
      requireValid(!exceeded && count(usage.tokens) && usage.tokens <= limits.tokens
        && byRole[role].tokens !== null && byRole[role].tokens <= (limits.roles?.[role]?.tokens ?? Infinity));
      if (legacyRaise) requireValid(timeMs < deadline
        && allowance(limits, { usage, byRole, repairs }, 'Implementer')
        && allowance(limits, { usage, byRole, repairs }, 'Reviewer'));
      nextRaise++;
    } else if (exceeded || tokenOverrun) {
      // A budget-only task uses a reply that overran the ceiling or has no cost in any phase: the next admission pauses.
      requireValid(last && (uncertain || run.phase === 'budget' || (budgetOnly && !tokenOverrun)));
    }
    if (index === 0 && reconciled) {
      timeMs += reconciled.timeMs;
      requireValid(count(timeMs) && timeMs < deadline);
      for (const key of meters) {
        usage[key] += reconciled[key];
        requireValid(count(usage[key]));
        byRole.Architect[key] = usage[key];
      }
      requireValid(allowance(limits, { usage, byRole, repairs: 0 }, 'Architect'));
    }
  }
  if (snapshot.version === 3) requireValid(cursor === data.calls.length);
  requireValid(nextRaise === raises.length && nextCeiling === ceilingRaises.length && equal(limits, data.effectiveLimits));
  requireValid(equal(byRole, run.byRole) && equal(usage, run.usage) && timeMs === run.timeMs);
  checkPhase(run, byRole, limits);
  if (Object.hasOwn(run, 'phasePlan') || Object.hasOwn(run, 'phaseCalls')) validatePhaseCalls(run);
  return limits;
}

// Check each directory before looking up its children. ENOENT alone proves absence.
function directory(path) {
  const parent = dirname(path);
  if (parent !== path && !directory(parent)) return false;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  requireValid(stat.isDirectory());
  return true;
}

function read(file) {
  requireValid(lstatSync(file).isFile());
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Check saved charges before a command changes the running marker or workflow.
// A manual workflow can legitimately have no role checkpoint.
// A spec review is charged, but its reply was never accepted, so the call is still reserved as uncertain.
// Releases before 0.27.3 stopped here for good. The cost is known, so the review may be asked for once more.
export function unacceptedSpecReview(run) {
  return Boolean(run) && run.phase === 'uncertain' && run.reserved === 'Reviewer' && run.specRetry === undefined
    && Array.isArray(run.specRounds) && run.specRounds.length > 0 && !Object.hasOwn(run, 'phasePlan')
    && run.byRole?.Implementer?.attempts === 0 && run.specRounds.at(-1) === run.byRole.Architect?.attempts
    && Array.isArray(run.taskBudget?.charges)
    && run.taskBudget.charges.length === roles.reduce((sum, role) => sum + run.byRole[role].attempts, 0)
    && count(run.usage?.tokens) && count(run.usage?.costMicros);
}

export function checkedAgents(cwd, name, state) {
  if (!state?.taskBudget) return;
  const dir = resolve(cwd, '.agents/factory/agents');
  const file = join(dir, name + '.json');
  if (!directory(dir) || !lstatSync(file, { throwIfNoEntry: false })) return;
  const agents = read(file);
  validateAnalysis(agents, state);
  validateCharges(agents, state.taskBudget);
  return agents;
}

function rows(value) {
  if (value === undefined) return [];
  requireValid(Array.isArray(value));
  return value;
}

// A source may appear in several fields of one session. A second session or
// progress point, even in a change outside the sample, defeats attribution.
const digestKey = id => createHash('sha256').update(id.trim()).digest('hex');

function indexGroup(index, session, platform, fingerprint) {
  if (!['claude', 'cursor', 'codex'].includes(platform) || !validFingerprint(fingerprint)) return;
  const key = platform + '/' + fingerprint;
  if (!index.groups.has(key)) index.groups.set(key, session);
  else if (index.groups.get(key) !== session) index.groups.set(key, null);
}

function indexSources(index, ledger) {
  requireValid(Array.isArray(ledger.sessions));
  for (const session of ledger.sessions) {
    requireValid(record(session));
    const ids = new Set(rows(session.sourceIds));
    for (const source of rows(session.sources)) {
      ids.add(source?.id);
      const platform = source?.platform ?? session.platform;
      if (platform === 'claude' || platform === 'cursor') {
        const raw = platform === 'claude' ? source?.sessionId : source?.conversationId;
        if (text(raw)) indexGroup(index, session, platform, digestKey(raw));
        indexGroup(index, session, platform, source?.fingerprint);
      }
    }
    if (session.sourceBindings !== undefined) {
      requireValid(record(session.sourceBindings));
      for (const [id, binding] of Object.entries(session.sourceBindings)) {
        ids.add(id);
        indexGroup(index, session, binding?.platform, binding?.fingerprint);
      }
    }
    if (session.sourceTotals !== undefined) {
      requireValid(record(session.sourceTotals));
      for (const id of Object.keys(session.sourceTotals)) {
        ids.add(id);
        if (!text(session.sourceSessions?.[id])) index.legacy.add(id);
      }
    }
    for (const id of ids) {
      requireValid(text(id));
      if (session.platform === 'codex') indexGroup(index, session, 'codex', digestKey(id));
      if (index.sources.has(id)) index.disputed.add(id);
      index.sources.add(id);
    }
  }
  for (const point of rows(ledger.codexProgress)) {
    requireValid(text(point?.id));
    if (index.points.has(point.id)) index.disputed.add(point.id);
    index.points.set(point.id, { ledger, point });
    if (!text(point.sessionId)) index.legacy.add(point.id);
    else if (Object.hasOwn(point, 'legacyBase')) index.legacy.add(point.sessionId);
  }
  for (const event of rows(ledger.codexOverlaps)) {
    requireValid(record(event));
    index.disputed.add(event.id);
    index.overlaps.add(event.first);
    index.overlaps.add(event.second);
  }
}

function ledgerIndex(cwd) {
  const index = {
    files: new Map(), groups: new Map(), sources: new Set(), points: new Map(), legacy: new Set(),
    disputed: new Set(), overlaps: new Set(), complete: true, listed: true,
  };
  function scan(root, archive) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name);
      if (!archive && entry.name === 'archive') {
        requireValid(entry.isDirectory());
        scan(path, true);
        continue;
      }
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const name = archive ? entry.name.replace(/^\d{4}-\d{2}-\d{2}-/, '') : entry.name;
      try {
        requireValid(entry.isDirectory());
        const file = join(path, 'metrics.json');
        if (!lstatSync(file, { throwIfNoEntry: false })) continue;
        const ledger = read(file);
        requireValid(record(ledger));
        if (ledger.change !== name) index.files.set(ledger.change, null);
        const ambiguous = index.files.has(name) || (archive && name === entry.name);
        index.files.set(name, ambiguous ? null : ledger);
        indexSources(index, ledger);
      } catch {
        index.files.set(name, null);
        index.complete = false;
      }
    }
  }
  try {
    const root = resolve(cwd, 'openspec/changes');
    if (directory(root)) scan(root, false);
  } catch {
    index.listed = false;
  }
  return index;
}

function confirmLedger(index, name, executors, { tokens, calls, byRole }) {
  requireValid(index.listed && !index.overlaps.has(name));
  if (!index.files.has(name)) return 'missing';
  const ledger = index.files.get(name);
  requireValid(index.complete && (calls || roles.every(role => executors[role] === 'codex'))
    && ledger?.version === 2 && ledger.change === name && ledger.pending == null && ledger.sessions.length > 0);
  const expected = new Map();
  const roleTotals = { Architect: 0, Implementer: 0, Reviewer: 0 };
  const threads = new Set();
  for (const call of calls ?? []) {
    const platform = call.executor === 'grok-cursor' ? 'cursor' : call.executor;
    const key = platform + '/' + call.fingerprint;
    requireValid(call.kind === 'linked' && !expected.has(key) && count(call.tokens));
    expected.set(key, call);
  }
  let total = 0;
  for (const session of ledger.sessions) {
    const { platform, sourceIds, sourceSessions, sourceBindings, sourceTotals, sources } = session;
    const codex = platform === 'codex';
    const ended = Date.parse(session.endedAt);
    requireValid((codex || (calls && ['claude', 'cursor'].includes(platform))) && session.spendSource === 'adapter'
      && text(session.endedAt) && Number.isFinite(ended)
      && (session.startedAt === undefined || (text(session.startedAt) && Date.parse(session.startedAt) <= ended))
      && rows(session.byModel).every(model => model?.platform === platform)
      && Array.isArray(sourceIds) && sourceIds.length > 0 && exact(sourceTotals, sourceIds)
      && (codex ? exact(sourceSessions, sourceIds) && (!calls || sourceBindings === undefined)
        : exact(sourceBindings, sourceIds) && sourceSessions === undefined));
    const unmatched = new Set(sourceIds);
    requireValid(unmatched.size === sourceIds.length);
    if (sources !== undefined) {
      for (const source of rows(sources)) {
        requireValid(record(source) && unmatched.delete(source.id) && source.platform === platform
          && source.totalTokens === sourceTotals[source.id]);
        if (codex) requireValid(source.sessionId === sourceSessions[source.id]);
        else {
          const raw = platform === 'cursor' ? source.conversationId : source.sessionId;
          const binding = sourceBindings[source.id];
          if (raw !== undefined) requireValid(text(raw) && digestKey(raw) === binding.fingerprint);
          if (source.fingerprint !== undefined) requireValid(source.fingerprint === binding.fingerprint);
        }
      }
      requireValid(unmatched.size === 0);
    }
    const groups = new Map();
    let subtotal = 0;
    for (const id of sourceIds) {
      requireValid(!index.disputed.has(id) && count(sourceTotals[id]));
      let key;
      if (codex) {
        const sessionId = sourceSessions[id];
        const owner = index.points.get(id);
        requireValid(text(sessionId) && !index.legacy.has(sessionId)
          && owner?.ledger === ledger && owner.point.sessionId === sessionId && owner.point.totalTokens === sourceTotals[id]);
        threads.add(id);
        key = 'codex/' + digestKey(id);
      } else {
        const binding = sourceBindings[id];
        requireValid(exact(binding, ['platform', 'fingerprint']) && binding.platform === platform
          && validFingerprint(binding.fingerprint) && !index.points.has(id));
        key = platform + '/' + binding.fingerprint;
      }
      if (calls) requireValid(index.groups.get(key) === session);
      groups.set(key, (groups.get(key) ?? 0) + sourceTotals[id]);
      subtotal += sourceTotals[id];
    }
    if (calls) for (const [key, amount] of groups) {
      const call = expected.get(key);
      requireValid(call && call.tokens === amount && session.role === (call.role === 'Reviewer' ? 'Spec Reviewer' : call.role));
      roleTotals[call.role] += amount;
      expected.delete(key);
    }
    requireValid(count(subtotal) && subtotal === session.totalTokens);
    total += subtotal;
  }
  if (calls) requireValid(!expected.size && threads.size === rows(ledger.codexProgress).length
    && !rows(ledger.codexOverlaps).length && roles.every(role => roleTotals[role] === byRole[role].tokens));
  requireValid(total === tokens && total === ledger.spend?.totalTokens);
  return 'confirmed';
}

function observation(root, name, workflow, tier, executors) {
  const snapshot = checkBudget(workflow);
  requireValid(workflow.phase === 'human-pr' && workflow.tier === tier && snapshot?.inputs.tier === tier
    && (workflow.triage === undefined || workflow.triage?.effective === tier)
    && workflow.reservation === undefined && workflow.success !== undefined
    && equal(snapshot.inputs.config.profile.executors, executors));
  requireValid(lstatSync(join(root, 'agents')).isDirectory());
  const agents = read(join(root, 'agents', name + '.json'));
  const verification = read(join(root, name + '.json'));
  const { digest, startedAt } = workflow.run;
  requireValid(agents.taskBudget?.raisedTokens === undefined && agents.taskBudget?.tokenRaises === undefined
    && agents.taskBudget?.ceilingRaises === undefined && agents.taskBudget?.operatorCosts === undefined
    && agents.phase === 'verify' && agents.plan?.digest === digest && agents.plan.startedAt === startedAt
    && verification.digest === digest && verification.startedAt === startedAt
    && verification.attempts === workflow.success && verification.passed === true && verification.planDrift === false
    && (verification.retries === undefined || verification.retries === verification.attempts - 1)
    && Array.isArray(verification.checks) && verification.checks.some(check => check?.scope === 'full')
    && verification.checks.every(check => check?.status === 'PASS'));
  validateAnalysis(agents, workflow);
  validateCharges(agents, snapshot);
  if (advisoryBudget(snapshot)) {
    requireValid(count(agents.usage.tokens) && agents.usage.tokens <= snapshot.calculation.limits.tokens
      && count(agents.timeMs) && agents.timeMs <= snapshot.calculation.limits.timeMs);
  }
  return { phaseCalls: agents.phaseCalls, calls: agents.taskBudget.calls, byRole: agents.byRole, tokens: agents.usage.tokens, timeMs: agents.timeMs, repairs: retryCounts(agents, agents.taskBudget.effectiveLimits).repairs, verify: workflow.attempts };
}

function scanHistory(cwd, current) {
  const root = resolve(cwd, '.agents/factory');
  const directoryPath = join(root, 'workflows');
  const scan = { cwd, root, candidates: new Map(), duplicates: new Set(), invalid: 0 };
  let files;
  try {
    if (!directory(directoryPath)) return scan;
    files = readdirSync(directoryPath);
  } catch {
    scan.invalid++;
    return scan;
  }
  const seen = new Set();
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const name = file.slice(0, -5);
    if (name === current || name === 'archive' || name.length > 100 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) continue;
    try {
      const workflow = read(join(directoryPath, file));
      const { digest, startedAt } = workflow.run;
      requireValid(text(digest) && count(startedAt));
      const key = JSON.stringify([digest, startedAt]);
      if (seen.has(key)) scan.duplicates.add(key);
      seen.add(key);
      scan.candidates.set(name, { workflow, key });
    } catch {
      scan.invalid++;
    }
  }
  return scan;
}

function checkCandidate(scan, name, tier, executors) {
  const candidate = scan.candidates.get(name);
  if (!candidate) return { status: 'ineligible' };
  const { workflow, key } = candidate;
  if (scan.duplicates.has(key)) return { status: 'duplicate' };
  let sample;
  try {
    tier ??= workflow.taskBudget.inputs.tier;
    executors ??= workflow.taskBudget.inputs.config.profile.executors;
    sample = observation(scan.root, name, workflow, tier, executors);
  } catch {
    return { status: 'ineligible' };
  }
  try {
    scan.index ??= ledgerIndex(scan.cwd);
    return { status: confirmLedger(scan.index, name, executors, sample), sample };
  } catch {
    return { status: 'unreliable' };
  }
}

export function budgetCheck(cwd, name) {
  const { status, sample } = checkCandidate(scanHistory(cwd), name);
  return { status, tokens: sample?.tokens ?? null, difference: status === 'confirmed' ? 0 : null };
}

export function projectionHistory(cwd, current, tier, executors) {
  const history = [];
  collectHistory(cwd, current, tier, executors, history);
  return history;
}

function collectHistory(cwd, current, tier, executors, calls) {
  const scan = scanHistory(cwd, current);
  const history = { accepted: 0, missing: 0, unreliable: 0, invalid: scan.invalid, duplicate: 0, maximum: null };
  for (const name of scan.candidates.keys()) {
    const { status, sample } = checkCandidate(scan, name, tier, executors);
    if (!sample) {
      history[status === 'ineligible' ? 'invalid' : status]++;
      continue;
    }
    if (status === 'missing') history.missing++;
    history.accepted++;
    if (calls && sample.phaseCalls) for (const call of sample.phaseCalls) calls.push(call);
    history.maximum ??= {};
    for (const key of dimensions) history.maximum[key] = Math.max(history.maximum[key] ?? 0, sample[key]);
  }
  return history;
}
