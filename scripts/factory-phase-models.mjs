import { retryPlan, maxRounds, maxPlanningRepairs, reviewFailures, isBudgetOnly } from './factory-retries.mjs';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { codexCostMicros, codexPricingFor } from '../bin/openai-cost-estimate.js';

// Policy v1. Only the three common levels verified in the local Codex
// catalog are used. Prices alone are never evidence of effort support.
const luna = ['gpt-6-luna', 'gpt-5.6-luna'];
const terra = ['gpt-6.1-terra'];
const sol = ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol'];
const astra = ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6-astra'];
const economy = { effort: 'low', models: [...luna, ...terra, ...sol, ...astra] };
const balanced = { effort: 'medium', models: [...terra, ...sol, ...astra, ...luna] };
const strong = { effort: 'high', models: [...sol, ...astra, ...terra] };
const elevated = { effort: 'high', models: [...astra, ...sol, ...terra] };
const shares = { Quick: 100, Architect: 25, Implementer: 55, Reviewer: 20 };
const count = n => Number.isSafeInteger(n) && n >= 0;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function supportedPair(model, effort) {
  return economy.models.includes(model) && ['low', 'medium', 'high'].includes(effort);
}

export function readCatalog(env = process.env) {
  const home = env.CODEX_HOME?.trim() || join(env.HOME || homedir(), '.codex');
  const path = join(home, 'models_cache.json');
  const pairs = new Set();
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return { source: 'bundled' };
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw Error();
    const { models } = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(models)) throw Error();
    const seen = new Set();
    for (const entry of models) {
      if (!economy.models.includes(entry?.slug)) continue;
      const { slug, visibility, supported_in_api: supported, supported_reasoning_levels: levels } = entry;
      if (seen.has(slug)) throw Error();
      seen.add(slug);
      if (visibility !== 'list' || (supported !== undefined && supported !== true) || !Array.isArray(levels)) continue;
      for (const level of levels) {
        if (supportedPair(slug, level?.effort)) pairs.add(slug + '/' + level.effort);
      }
    }
  } catch {
    pairs.clear();
  }
  return { source: 'catalog', pairs };
}

export function complexityFor(tier, assessment) {
  return {
    tier, recommended: assessment?.recommended ?? tier,
    files: assessment?.signals?.files ?? null,
    highRisk: assessment?.signals?.highRisk === true,
    sensitive: assessment?.reasons?.some(r => r.code.startsWith('sensitive-path:')) ?? false,
  };
}

function profileFor(phase, { tier, recommended, files, highRisk, sensitive }) {
  if (phase.startsWith('analysis-')) return [strong, 'Незалежний аналіз складної задачі'];
  if (tier === 'Strict' || recommended === 'Strict' || highRisk || sensitive) {
    const reason = highRisk ? 'Високий ризик' : sensitive ? 'Зміни в чутливих файлах' : 'Рівень Strict';
    return [phase === 'quick' ? strong : elevated, reason];
  }
  if (phase === 'quick') return files === 1 ? [economy, 'Локальна зміна одного файлу'] : [balanced, 'Кілька файлів'];
  if (['correction', 'fix'].includes(phase)) return [strong, 'Виправлення за результатами перевірки'];
  if (['spec-review', 'spec-re-review'].includes(phase)) return [strong, 'Незалежна перевірка плану'];
  if (['review', 're-review'].includes(phase)) return [strong, 'Незалежна перевірка коду'];
  return [balanced, 'Звичайна задача Standard'];
}

export class PhaseUnavailable extends Error {
  constructor(phase) {
    super('Для фази ' + phase + ' немає підтримуваної пари моделі Codex і reasoning з перевіреним тарифом. Перевірте каталог Codex або виберіть іншого виконавця.');
    this.phase = phase;
  }
}

function check(ok) {
  if (!ok) throw Error('Invalid Codex phase plan');
}

// A released model can disappear from the current pricing table. An approved
// snapshot is already bound to its exact ID and must survive table changes.
function frozenPricing({ model, usdPerMillion }) {
  const { input, cacheRead, output } = usdPerMillion;
  check([input, cacheRead, output].every(rate => rate > 0 && Number.isFinite(rate) && count(rate * 1000))
    && cacheRead <= input);
  return { model, usdPerMillion: { input, cacheRead, output } };
}

// Rebuild a saved schedule from its frozen choices, never from today's
// catalog. This also checks ordering, coverage, fixed reasons and arithmetic.
function schedule({ complexity, roles, repairs, enhanced, tokens, cycle }, catalog, frozen) {
  const { tier, recommended, files, highRisk, sensitive } = complexity;
  const availableRoles = tier === 'Quick' ? ['Quick'] : ['Architect', 'Implementer', 'Reviewer'];
  const tiers = ['Quick', 'Standard', 'Strict'];
  check(tiers.includes(tier) && tiers.includes(recommended) && tiers.indexOf(tier) >= tiers.indexOf(recommended)
    && (files === null || (count(files) && files > 0)) && typeof highRisk === 'boolean' && typeof sensitive === 'boolean'
    && count(repairs) && typeof enhanced === 'boolean' && (!enhanced || tier === 'Strict')
    && (tokens === null || (count(tokens) && tokens > 0)) && roles.length > 0
    && equal(roles, availableRoles.filter(role => roles.includes(role)))
    && ['bundled', 'catalog'].includes(catalog.source));
  const rows = [];
  function add(phase, role, occurrences = 1, allowance = false) {
    if (!roles.includes(role) || !occurrences) return;
    const [{ models, effort }, reason] = profileFor(phase, complexity);
    let pricing;
    if (frozen) {
      const saved = frozen[rows.length];
      check(models.includes(saved?.model) && saved.effort === effort);
      pricing = frozenPricing(saved);
    } else {
      for (const model of models) {
        if (catalog.source === 'catalog' && !catalog.pairs.has(model + '/' + effort)) continue;
        pricing = codexPricingFor({ model });
        if (pricing) break;
      }
    }
    if (!pricing) throw new PhaseUnavailable(phase);
    const initial = Math.ceil(tokens * shares[role] / 100);
    const volume = allowance ? Math.ceil(initial / 4) : initial;
    const outputTokens = tokens === null ? null : Math.ceil(volume * 15 / 100);
    const inputTokens = tokens === null ? null : volume - outputTokens;
    const forecastMicros = tokens === null ? null : codexCostMicros({ tokens: volume, inputTokens, outputTokens }, pricing);
    if (tokens !== null && !count(forecastMicros)) throw new PhaseUnavailable(phase);
    rows.push({ phase, role, occurrences, ...pricing, effort, reason, fallback: pricing.model !== models[0],
      inputTokens, outputTokens, forecastMicros });
  }
  add('quick', 'Quick');
  if (enhanced) {
    for (let slot = 1; slot <= 3; slot++) add('analysis-' + slot, 'Architect');
    add('synthesis', 'Architect');
  } else add('architect', 'Architect');
  add('correction', 'Architect', 2, true);
  if (cycle) {
    check(cycle === 1 && tier !== 'Quick');
    add('spec-review', 'Reviewer');
    add('spec-re-review', 'Reviewer', 2, true);
  }
  add('implementation', 'Implementer');
  add('review', 'Reviewer');
  add('fix', 'Implementer', repairs, true);
  add('re-review', 'Reviewer', repairs, true);
  const data = { version: 1, ...(cycle && { cycle }), complexity: { tier, recommended, files, highRisk, sensitive },
    roles, repairs, enhanced, tokens, source: catalog.source, rows };
  return { ...data, digest: hash(data) };
}

export function phasePlanFor({ tier, assessment, executors, repairs, cycle, enhanced = false, tokens = null }, catalog = readCatalog()) {
  const roles = Object.keys(shares).filter(role => executors[role] === 'codex');
  if (!roles.length) return undefined;
  return schedule({ complexity: complexityFor(tier, assessment), roles, cycle, repairs, enhanced, tokens }, catalog);
}

export function validatePhasePlan(plan, intake) {
  check(Array.isArray(plan?.rows) && equal(plan, schedule(plan, plan, plan.rows)));
  if (intake) {
    check(equal(plan.complexity, complexityFor(intake.tier, intake.triage)));
    if (intake.prompt) check(equal(intake.prompt.phasePlan, plan));
    if (intake.taskBudget) {
      const { executors } = intake.taskBudget.inputs.config.profile;
      check(equal(plan.roles, Object.keys(shares).filter(role => executors[role] === 'codex')));
    }
  }
  return plan;
}

export function phaseRow(plan, role, attempt, slot, spec = false) {
  if (!plan?.roles.includes(role)) return;
  let phase;
  if (role === 'Architect') {
    if (plan.enhanced && attempt === 1) phase = 'analysis-' + slot;
    else if (attempt === (plan.enhanced ? 2 : 1)) phase = plan.enhanced ? 'synthesis' : 'architect';
    else phase = 'correction';
  } else if (role === 'Implementer') phase = attempt === 1 ? 'implementation' : 'fix';
  else if (spec && role === 'Reviewer') phase = attempt === 1 ? 'spec-review' : 'spec-re-review';
  else if (role === 'Reviewer') phase = attempt === 1 ? 'review' : 're-review';
  else phase = 'quick';
  const row = plan.rows.find(item => item.phase === phase);
  const occurrence = phase === 'correction' ? attempt - (plan.enhanced ? 2 : 1)
    : ['fix', 're-review', 'spec-re-review'].includes(phase) ? attempt - 1 : 1;
  check(row && occurrence > 0 && occurrence <= row.occurrences);
  return { ...row, occurrence };
}

export function codexArgs(row) {
  return row ? { codexModel: row.model, codexEffort: row.effort } : {};
}

export function phaseCharge(row, reply) {
  const { phase, occurrence, model, effort } = row;
  const { tokens = null, inputTokens = null, outputTokens = null, cacheReadTokens = null } = reply ?? {};
  check(cacheReadTokens === null || (count(cacheReadTokens) && cacheReadTokens <= inputTokens));
  check(tokens === null
    ? inputTokens === null && outputTokens === null && cacheReadTokens === null
    : count(tokens) && count(inputTokens) && count(outputTokens) && inputTokens + outputTokens === tokens);
  const costMicros = codexCostMicros({ tokens, inputTokens, outputTokens, cacheReadTokens: cacheReadTokens ?? 0 }, row);
  return { phase, occurrence, model, effort, tokens, inputTokens, outputTokens, cacheReadTokens, costMicros };
}

export function sumMeter(calls, key) {
  let total = 0;
  for (const call of calls) {
    if (!count(call[key])) return null;
    total += call[key];
    if (!count(total)) return null;
  }
  return total;
}

function verifyCall(row, call, meter, evidence) {
  check(equal(phaseCharge(row, call), call));
  if (meter) check(meter.tokens === call.tokens && meter.costMicros === call.costMicros);
  if (evidence) {
    const { cacheReadTokens, inputTokens, outputTokens } = call;
    check(evidence.executor === 'codex' && evidence.output === outputTokens
      && evidence.cacheRead === cacheReadTokens && evidence.cacheWrite === null
      && evidence.freshInput === (cacheReadTokens === null ? null : inputTokens - cacheReadTokens)
      && evidence.costSource === (call.costMicros === null ? null : 'estimated'));
  }
}

// Each spec review records which Architect attempt produced its input.
// A failed local check can skip review. An unusable reply allows one retry of that revision.
// specRetry identifies the latest such revision. In a budget-only run earlier pairs are
// backed by the recorded failure of the first review, indexed by its spec review ordinal.
export function callOrder(run) {
  const revisions = run.specRounds ?? [];
  const a = run.byRole.Architect.attempts;
  const first = run.analysis ? 2 : 1;
  const retry = run.specRetry;
  check(retry === undefined || (count(retry) && retry >= first && retry <= a
    && (isBudgetOnly(run) || !Object.hasOwn(run, 'phasePlan'))));
  const repairs = maxPlanningRepairs(run);
  check(count(a) && a <= first + repairs && Array.isArray(revisions) && revisions.length <= repairs + (retry === undefined ? 1 : 2));
  check(retry === undefined || revisions.includes(retry));
  const failures = retry !== undefined && isBudgetOnly(run) && Array.isArray(run.specFailures)
    ? new Set(run.specFailures.filter(f => typeof f?.reason === 'string' && f.reason).map(f => f.attempt)) : null;
  let spec = 0;
  const planning = [];
  for (let attempt = 1; attempt <= a; attempt++) {
    planning.push({ role: 'Architect', attempt });
    if (attempt >= first && revisions[spec] === attempt) {
      planning.push({ role: 'Reviewer', attempt: ++spec, spec: true });
      if (revisions[spec] === attempt) {
        check(retry === attempt || (attempt < retry && failures?.has(spec)));
        planning.push({ role: 'Reviewer', attempt: ++spec, spec: true });
      }
    }
  }
  check(spec === revisions.length && spec <= run.byRole.Reviewer.attempts);
  // A partial implementation uses a repair but has no review call or charge.
  // Keep review ordinals independent of the implementation round.
  const skipped = run.unreviewed ?? [];
  if (Object.hasOwn(run, 'unreviewed')) {
    check(Array.isArray(run.specRounds) && Array.isArray(run.unreviewed)
      && skipped.length > 0 && skipped.length <= run.repairs
      && (isBudgetOnly(run) || skipped.length <= (run.automation ? 12 : 10))
      && skipped.every((n, j) => count(n) && n > (skipped[j - 1] ?? 0)
        && n <= run.byRole.Implementer.attempts && n <= run.repairs));
  }
  // Each round is one implementation, then its code reviews: a call whose reply could not be used (`reviewFailures`)
  // comes first, the review that counts last. A partial implementation has no counted review, only such failed calls.
  const failed = reviewFailures(run);
  return index => {
    if (index < planning.length) return planning[index];
    let position = index - planning.length;
    let ordinal = 0;
    for (let round = 1; ; round++) {
      if (position === 0) return { role: 'Implementer', attempt: round, round };
      position--;
      const calls = failed.filter(n => n === round).length + (skipped.includes(round) ? 0 : 1);
      if (position < calls) return { role: 'Reviewer', attempt: ordinal + position + 1, round };
      position -= calls;
      ordinal += calls;
    }
  };
}

// Derive the expected call order from role attempts rather than trusting a
// stored phase label. A batch has one reservation but three metered calls.
export function validatePhaseCalls(run, intake) {
  const plan = validatePhasePlan(run.phasePlan, intake);
  const { phaseCalls, byRole, taskBudget } = run;
  check(Array.isArray(phaseCalls) && plan.enhanced === Boolean(run.analysis) && !Object.hasOwn(run, 'codexPricing'));
  if (taskBudget) check(plan.repairs === taskBudget.effectiveLimits.repairs);
  const attempts = role => byRole[role].attempts;
  const a = attempts('Architect');
  const i = attempts('Implementer');
  const r = attempts('Reviewer') - (run.specRounds?.length ?? 0) - reviewFailures(run).length + (run.unreviewed?.length ?? 0);
  const at = callOrder(run);
  check([a, i, r].every(count) && a <= (plan.enhanced ? 2 : 1) + maxPlanningRepairs(run) && i <= maxRounds(run, plan) + 1 && r <= i && i - r <= 1);
  const activePlan = retryPlan(run);
  const totals = Object.fromEntries(plan.roles.map(role => [role, []]));
  const pending = [];
  let seen = 0;
  let evidenceIndex = 0;
  const extraSlots = plan.enhanced && a > 0 && plan.roles.includes('Architect') ? 2 : 0;
  const expected = plan.roles.reduce((sum, role) => sum + attempts(role), extraSlots);
  check(expected === phaseCalls.length || (run.phase === 'uncertain' && plan.roles.includes(run.reserved)
    && expected - phaseCalls.length === (plan.enhanced && a === 1 ? 3 : 1)));
  // Avoid iterating arbitrary direct-run repair counters on an unreadable record.
  const steps = plan.roles.some(role => role !== 'Architect') ? a + i + attempts('Reviewer') : a + (run.specRounds?.length ?? 0);
  for (let index = 0; index < steps; index++) {
    const { role, attempt, spec } = at(index);
    const batch = plan.enhanced && !index;
    const meter = taskBudget?.charges[index];
    for (const slot of batch ? [1, 2, 3] : [null]) {
      const evidence = taskBudget?.calls?.[evidenceIndex++];
      const row = phaseRow(activePlan, role, attempt, slot, spec);
      if (!row) continue;
      const call = phaseCalls[seen++];
      if (call === undefined) {
        check(role === run.reserved && index === steps - 1 && !meter);
        pending.push(row.phase);
      } else {
        if (taskBudget) check(meter && (!taskBudget.calls || evidence));
        verifyCall(row, call, batch ? meter?.items[slot - 1] : meter, evidence);
        totals[role].push(call);
      }
    }
  }
  for (const key of ['tokens', 'costMicros']) {
    for (const role of plan.roles) {
      const measured = role === 'Architect' && run.synthesisReconciled ? [run.synthesisReconciled, ...totals[role]] : totals[role];
      check(sumMeter(measured, key) === byRole[role][key]);
    }
    check(sumMeter([byRole.Architect, byRole.Implementer, byRole.Reviewer], key) === run.usage[key]);
  }
  return pending;
}

export function validateQuickCall(workflow) {
  const plan = validatePhasePlan(workflow.prompt.phasePlan, workflow);
  const { phase, phaseDigest, phaseCalls, usage } = workflow.quickCall;
  check(workflow.tier === 'Quick' && plan.repairs === 0 && phaseDigest === plan.digest && Array.isArray(phaseCalls));
  if (phase === 'pending' || phase === 'uncertain') {
    check(!usage && !phaseCalls.length);
    return ['quick'];
  }
  check(['quick', 'budget'].includes(phase) && phaseCalls.length === 1 && usage);
  verifyCall(phaseRow(plan, 'Quick', 1), phaseCalls[0], usage);
  return [];
}
