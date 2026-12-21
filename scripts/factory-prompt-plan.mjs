import { codexProjection, projectionText } from './factory-projection.mjs';
import { retryPolicy } from './factory-retries.mjs';
import { detectLanguage, validateLanguage } from './factory-language.mjs';
import { promptText } from './factory-messages.mjs';
import { createHash } from 'node:crypto';
import { taskName } from './factory-task-name.mjs';
import { spawnSync } from 'node:child_process';
import { readVerifierConfig } from '../bin/hooks/workflow/evidence.js';
import { closed } from '../bin/project-knowledge.js';
import { estimateClaudeCostUsd } from '../bin/claude-cost-estimate.js';
import { estimateCursorCostUsd } from '../bin/cursor-cost-estimate.js';
import { phasePlanFor, PhaseUnavailable, readCatalog } from './factory-phase-models.mjs';
import { readCodexModel } from '../bin/session-client.js';
import { inferredRisks, triage, tiers } from './factory-triage.mjs';
import { cleanDesignInput, designFor, designReason, designTaskText } from './factory-design.mjs';
import { providerAvailability } from './factory-auth.mjs';
import { installedProviders, supportsAnalysis } from './factory-providers.mjs';
import { AGENT_ROLES, validName } from './factory-status.mjs';
import { analysisTarget, createBudget } from './factory-task-budget.mjs';
import { expectedTimeMs, expectedTokens } from './factory-targets.mjs';
import { ceiling, dollars, usdMicros } from './factory-usd.mjs';
import { usdCeiling, UNLIMITED_COST_MICROS } from './factory-ceiling.mjs';

const cost = { claude: estimateClaudeCostUsd, cursor: estimateCursorCostUsd };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const fields = ['mode', 'designSource', 'files', 'risk', 'tier', 'ceilingUsd', 'repairs', 'verify', 'Quick', ...AGENT_ROLES];

export function promptAmount(value, t) {
  try { return usdMicros(value); }
  catch { throw Error(t.amount); }
}

function mentionedPaths(cwd, description) {
  const mentions = description.matchAll(/(?<![\p{L}\d_.-])(?:[\p{L}\d_.-]+\/)*[\p{L}\d_.-]+\.(?:[cm]?[jt]sx?|vue|svelte|css|scss|html|json|md|py|rb|go|rs|java|php|ya?ml|sql|toml|txt)\b/giu);
  const paths = new Set();
  const technologies = new Set();
  for (const { 0: mention, index } of mentions) {
    const path = mention.replace(/^(?:\.\/)+/, '');
    // Bare technology names count only when Git resolves them to a real file.
    // Quoted filenames and explicit paths also cover files about to be created.
    if (/^(?:node|next|nuxt)\.js$/i.test(mention) && !/[`'"]/.test(description[index - 1])) technologies.add(path);
    else paths.add(path);
  }
  const basenames = [...new Set([...paths, ...technologies])].filter(path => !path.includes('/'));
  if (basenames.length) {
    const tracked = spawnSync('git', ['ls-files', '-z', '--', ...basenames.map(file => ':(glob)**/' + file)],
      { cwd, encoding: 'utf8', timeout: 2000, maxBuffer: 256 * 1024 });
    if (tracked.status === 0) {
      const matched = tracked.stdout.split('\0').filter(path => path && !/[\x00-\x1f\x7f]/.test(path));
      for (const path of matched) paths.delete(path.split('/').pop());
      for (const path of matched) paths.add(path);
    }
  }
  return [...paths];
}

function infer(description, verifier, answers, cwd, language) {
  const paths = mentionedPaths(cwd, description);
  const risks = inferredRisks(description);
  const broad = /refactor|across|project.wide|frontend.*backend|backend.*frontend|рефактор|усіх модул|всьому проєкт|фронтенд.*бекенд|бекенд.*фронтенд|całym projekcie|refaktor|todo el proyecto|gesamten projekt|tout le projet|リファクタ|全体|重构|整个项目/iu.test(description);
  const small = !broad && (paths.length > 0 || /typo|readme|spelling|label|описку|одрук|друкарськ|текст кнопки|колір кнопки|literów|errata|error tipográfico|tippfehler|faute de frappe|coquille|誤字|错别字/iu.test(description));
  const explicit = description.match(/(?<!\d)(\d+)\s*(?:files?\b|файл|plik(?:ach|ów|i|u)?(?!\p{L})|archivos?\b|datei(?:en)?\b|fichiers?\b|(?:つの|個の)?ファイル|[个個]?文件)/iu);
  const files = answers.files ?? Math.max(paths.length, explicit ? Number(explicit[1]) : broad ? 8 : small ? 1 : 4);
  if (!integer(files, Math.max(paths.length, 1), 10000)) throw Error(promptText(language).badFiles);
  const local = !broad && files <= 3 && (small || explicit !== null || answers.files !== undefined);
  return {
    description, files, quick: local, local, knownCheck: Boolean(verifier.ok && verifier.baseCommand),
    highRisk: risks.length > 0 || answers.risk === 'high', risks, ...(paths.length && { paths }),
  };
}

export function forecast(executors, tokens, repairs, files, phasePlan, enhanced = false) {
  const shares = { Quick: 100, Architect: 25, Implementer: 55, Reviewer: 20 };
  const breakdown = {};
  const codexTokens = { input: 0, output: 0 };
  let cents = 0;
  for (const [role, provider] of Object.entries(executors)) {
    let amount;
    if (provider === 'codex') {
      let micros = 0;
      for (const row of phasePlan.rows.filter(row => row.role === role)) {
        codexTokens.input += row.inputTokens * row.occurrences;
        codexTokens.output += row.outputTokens * row.occurrences;
        micros += row.forecastMicros * row.occurrences;
      }
      if (!Number.isSafeInteger(micros)) return null;
      amount = Math.ceil(micros / 10000);
    } else {
      // Both initial reviews use the full share. Corrections and repeat reviews use one quarter.
      const extraPercent = role === 'Reviewer' ? 150 + 25 * repairs
        : role === 'Implementer' ? 25 * repairs : role === 'Architect' ? 50 + (enhanced ? 300 : 0) : 0;
      const volume = Math.ceil(tokens * shares[role] * (100 + extraPercent) / 10000);
      const outputTokens = Math.ceil(volume * 15 / 100);
      const usage = { tokens: volume, inputTokens: volume - outputTokens, outputTokens };
      amount = Math.ceil(Math.round(cost[provider](usage) * 1e6) / 10000);
    }
    cents += amount;
    if (!(amount > 0) || !Number.isSafeInteger(cents * 10000)) return null;
    breakdown[role] = amount / 100;
  }
  const providers = Object.values(executors);
  const basis = providers.every(p => p === 'codex') ? 'model-rates' : providers.includes('codex') ? 'mixed-rates' : 'fallback-rates';
  return { usd: cents / 100, breakdown, files, basis, tokens: tokens + (enhanced ? 3 * Math.ceil(tokens / 4) : 0),
    ...(phasePlan && { codexTokens }) };
}

function scopeReasons(scope, assessment, t) {
  const sensitive = (assessment.reasons ?? []).filter(r => r.code.startsWith('sensitive-path:'));
  return [
    ...(scope.files ? [t.fileCount + ' — ' + scope.files + (scope.paths ? ' (' + scope.paths.join(', ') + ')' : '') + '.'] : []),
    ...(scope.highRisk ? [t.highRisk + (scope.risks?.length ? ' (' + scope.risks.map(r => t[r]).join(', ') + ')' : '') + ' ' + t.requires] : []),
    ...(assessment.reasons?.some(r => r.code === 'wide-sensitive-scope')
      ? [t.wide + ' ' + t.requires] : []),
    ...sensitive.map(r => t.sensitive + ' ' + r.code.split(':')[1] + '.'),
  ];
}

export function quoteAnalysis({ cwd, name, ticket, assessment, settings, baseline, combined, binaries, verifier, limits, ordinary, enhancedPlan }) {
  if (assessment.recommended !== 'Strict' || ticket.tier !== 'Strict') return null;
  const { executors } = settings;
  const t = promptText(ticket.language ?? detectLanguage(ticket.description, cwd));
  const readOnly = supportsAnalysis({ provider: executors.Architect });
  if (!readOnly) return { reason: [t.noAnalysis, t.readonly, t.ordinary].join(' ') };

  if (!baseline || !combined) {
    return { reason: [t.noAnalysis, t.extraError, t.ordinary].join(' ') };
  }
  const extra = Math.round(combined.usd * 100) - Math.round(baseline.usd * 100);
  const rates = {};
  for (const provider of new Set(Object.values(executors))) {
    if (provider !== 'codex') rates[provider] = {
      input: cost[provider]({ inputTokens: 1e6 }), output: cost[provider]({ outputTokens: 1e6 }),
    };
  }
  const offer = {
    name, description: settings.description ?? ticket.description,
    scope: { files: ticket.files, ...(ticket.paths && { paths: ticket.paths }), highRisk: ticket.highRisk, risks: ticket.risks },
    reasons: [...scopeReasons(ticket, assessment, t), ...(ticket.design ? designReason(ticket.design, ticket.language) : [])],
    baselineUsd: baseline.usd, extraUsd: extra / 100, combinedUsd: combined.usd,
    analysisTargetUsd: analysisTarget(Math.round(combined.usd * 1e6)) / 1e6,
    ceilingUsd: settings.ceilingUsd, basis: baseline.basis, rates, executors,
  };
  if (ordinary) {
    const { input, output } = baseline.codexTokens;
    offer.phasePlans = { ordinary, enhanced: enhancedPlan };
    offer.codexTokens = { baseline: baseline.codexTokens, combined: combined.codexTokens,
      extra: { input: combined.codexTokens.input - input, output: combined.codexTokens.output - output } };
  }
  offer.offerDigest = digest(['factory-analysis-offer-v1', cwd, name, ticket, settings, assessment,
    baseline, combined, offer, binaries, readOnly, verifier, limits]);
  return { offer, combined };
}

const question = (request, field, message, choices, suggested) =>
  ({ phase: 'question', request, field, message, choices, suggested });

function decisionOf(value, t) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  if (closed(value, ['offerDigest', 'answer']) && typeof value.offerDigest === 'string'
      && /^[a-f0-9]{64}$/.test(value.offerDigest) && typeof value.answer === 'string') {
    if (!value.answer.trim()) return null;
    if (['yes', 'no'].includes(value.answer)) return { offerDigest: value.offerDigest, answer: value.answer };
  }
  throw Error(t.bad + ' ' + t.analysisName + ' · offerDigest · yes/no');
}

function quoteMessage(offer, t) {
  const { name, description, executors, baselineUsd, extraUsd, combinedUsd, ceilingUsd, phasePlans, codexTokens } = offer;
  const money = usd => usd === 'unlimited' ? usd : dollars(Math.round(usd * 1e6));
  return [
    t.task + ' ' + name + ' — ' + description,
    ...offer.reasons,
    'Strict · ' + t.analysisName + ' · Architect → ' + executors.Architect + '. ' + t.analysis,
    t.analysisTarget + ' $' + offer.analysisTargetUsd + '.',
    t.estimate + ' · ' + t.base + ' ' + money(baselineUsd) + ', ' + t.extra + ' ' + money(extraUsd)
      + ', ' + t.total + ' ' + money(combinedUsd) + '. ' + t.ceiling + ' ' + money(ceilingUsd) + '.',
    ...Object.entries(offer.rates).map(([provider, rates]) =>
      t.rates + ' · ' + provider + ' — ' + t.input + ' $' + rates.input + ', ' + t.output + ' $' + rates.output + '.'),
    ...(phasePlans ? [t.base, codexDescription(phasePlans.ordinary, codexTokens.baseline, t),
      t.analysisName, codexDescription(phasePlans.enhanced, codexTokens.combined, t),
      'Codex · ' + t.extra + ' ' + tokenSummary(codexTokens.extra, t) + '. ' + t.total + ' ' + tokenSummary(codexTokens.combined, t)] : []),
    t.add + ' (' + t.yes + '/' + t.no + ', yes/no, ' + t.scope + ' — scope, ' + t.cancel + ' — cancel)',
  ].join('\n');
}

export function planPrompt(input, cwd) {
  const { description, name = taskName(description, cwd), answers = {} } = input ?? {};
  const language = input?.language === undefined
    ? detectLanguage(typeof description === 'string' ? description : '', cwd) : input.language;
  try { validateLanguage(language); }
  catch {
    const fallback = detectLanguage(typeof description === 'string' ? description : '', cwd);
    throw Error(promptText(fallback).bad + ' · language');
  }
  const t = promptText(language);
  if (typeof description !== 'string' || !description.trim() || description.length > 16000
      || !validName(name) || !answers || typeof answers !== 'object' || Array.isArray(answers)
      || Object.keys(answers).some(key => !fields.includes(key))
      || Object.keys(input).some(key => !['language', 'description', 'name', 'answers', 'analysisDecision', 'confirm'].includes(key))) {
    throw Error(t.bad);
  }
  const request = { name, language, description: cleanDesignInput(description, language), answers: { ...answers } };
  if (answers.designSource !== undefined) request.answers.designSource = cleanDesignInput(answers.designSource, language);
  const decision = decisionOf(input.analysisDecision, t);
  const ask = (...args) => question(request, ...args);
  if (!Object.hasOwn(answers, 'mode')) return ask('mode', t.mode, ['auto', 'guided']);
  if (!['auto', 'guided'].includes(answers.mode)) throw Error(t.badChoice);
  const guided = answers.mode === 'guided';
  const design = designFor(request.description, request.answers.designSource, cwd, language);
  if (design?.question) return ask('designSource', design.question, null);
  const verifier = readVerifierConfig(cwd);
  const scope = infer(designTaskText(request.description, design), verifier, answers, cwd, language);
  if (design) scope.quick = false;
  if (guided && answers.files === undefined) return ask('files', t.files, null, scope.files);
  if (guided && !scope.highRisk && answers.risk === undefined) {
    return ask('risk', t.risk, ['normal', 'high'], 'normal');
  }
  if (answers.risk !== undefined && !['normal', 'high'].includes(answers.risk)) throw Error(t.badChoice);
  const assessment = triage(scope);
  const allowed = tiers.slice(tiers.indexOf(assessment.recommended));
  if (guided && allowed.length > 1 && answers.tier === undefined) {
    return ask('tier', t.tier, allowed, allowed[0]);
  }
  const tier = answers.tier ?? allowed[0];
  if (!allowed.includes(tier)) throw Error(t.minimum + ' ' + allowed[0] + '.');
  const quick = tier === 'Quick';
  const available = installedProviders();
  const roles = quick ? ['Quick'] : AGENT_ROLES;
  const { order, checks, choices, refusal, unavailable } = providerAvailability(cwd, language, roles, answers, available);
  if (refusal) return { ...refusal, request, providerStatus: checks };
  if (unavailable !== undefined || !choices.length) {
    return { phase: 'unavailable', request, providerStatus: checks,
      message: t.unavailable + ' · ' + (Object.hasOwn(checks, unavailable) ? unavailable + ' · ' + checks[unavailable] : 'factory providers') };
  }
  if (!order && choices.includes('codex') && readCodexModel()?.source === 'session') {
    choices.unshift(choices.splice(choices.indexOf('codex'), 1)[0]);
  }
  const executors = {};
  for (const role of roles) {
    if (guided && choices.length > 1 && answers[role] === undefined) {
      return ask(role, t.role + ' ' + role + '?', choices, choices[0]);
    }
    const provider = answers[role] ?? choices[0];
    if (!choices.includes(provider)) throw Error(t.unavailable);
    executors[role] = provider;
  }
  const usesCodex = Object.values(executors).includes('codex');
  const strict = tier === 'Strict';
  const answered = quick ? 0 : answers.repairs ?? (strict ? 2 : 1);
  const verify = quick ? 1 : answers.verify ?? (strict ? 3 : 2);
  if (!integer(answered, 0, 10) || !integer(verify, 1, 10)) throw Error(t.limits + ' · 0–10 / 1–10');
  // The repairs answer is a forecast, not a limit. At least one round is forecast, so that a Codex phase plan always
  // has its fix and re-review rows; an answer of 0 stays valid and is shown and priced as one round.
  const repairs = quick ? 0 : Math.max(1, answered);
  if (guided && !quick && answers.repairs === undefined) return ask('repairs', t.repairs, null, repairs);
  if (guided && !quick && answers.verify === undefined) return ask('verify', t.verify, null, verify);
  const defaultCap = ceiling();
  if (guided && answers.ceilingUsd === undefined) return ask('ceilingUsd', t.cap, null, usdCeiling(defaultCap).ceilingUsd);
  const cap = answers.ceilingUsd === undefined ? defaultCap : promptAmount(answers.ceilingUsd, t);
  const ticket = { ...scope, language, tier, budget: verify, ...(design && { design }) };
  // The USD forecast and the Codex phase plan work from the volume of one reference pass over the files. It is not
  // the target shown in the status: that one is the expected total of the whole run (see factory-targets.mjs).
  let tokens = 25000 * scope.files;
  const history = [];
  let samples = 0;
  let taskLimits;
  if (!quick) {
    const base = level => ({
      tokens: expectedTokens(level, scope.files) + (design?.extraTokens ?? 0), timeMs: expectedTimeMs(level, scope.files), repairs, verify,
    });
    ticket.taskBudget = {
      profile: { executors, Standard: base('Standard'), Strict: base('Strict') },
      global: { tokens: 250000000, timeMs: 3600000, repairs, verify }, mode: 'advisory',
    };
    const { calculation } = createBudget(cwd, name, tier, ticket.taskBudget, verify, history);
    taskLimits = calculation.limits;
    // Only a measured history of earlier runs can lift the reference pass, as before.
    const reference = Math.max(tier === 'Strict' ? 180000 : 80000, 25000 * scope.files) + (design?.extraTokens ?? 0);
    tokens = Math.min(calculation.ceilings.tokens, Math.max(reference, calculation.history.maximum?.tokens ?? 0));
    samples = calculation.history.accepted;
  }
  const words = request.description.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const unclear = !design && !scope.paths && answers.files === undefined && !samples && !scope.highRisk
    && words.every(word => ['це', 'будь', 'ласка', 'зроби', 'виправ', 'do', 'it', 'this', 'fix', 'help', 'please'].includes(word));
  const catalog = usesCodex && readCatalog();
  const select = (enhanced, rounds = repairs) => usesCodex ? phasePlanFor({
    tier, assessment, executors, repairs: rounds, cycle: quick ? undefined : 1, enhanced, tokens: unclear ? null : tokens,
  }, catalog) : undefined;
  let ordinary;
  let enhancedPlan;
  let combined;
  try {
    ordinary = select(false);
  } catch (error) {
    if (error instanceof PhaseUnavailable) return { phase: 'unavailable', request, message: t.phaseError + ' ' + error.phase };
    throw error;
  }
  const baseline = unclear ? null : forecast(executors, tokens, repairs, scope.files, ordinary);
  if (!unclear && !baseline && usesCodex) {
    return { phase: 'unavailable', request, message: t.unavailable + ' · Codex' };
  }
  if (strict && assessment.recommended === 'Strict' && baseline) {
    try {
      enhancedPlan = select(true);
      combined = forecast(executors, tokens, repairs, scope.files, enhancedPlan, true);
    } catch (error) {
      if (!(error instanceof PhaseUnavailable)) throw error;
    }
  }
  const automation = quick ? undefined : retryPolicy(cwd, undefined, name, true);
  const binaries = Object.values(executors).map(provider => available[provider]);
  const settings = {
    mode: answers.mode, description: request.description, files: scope.files, risk: answers.risk ?? (scope.highRisk ? 'high' : 'normal'),
    tier, executors, repairs, verify, automation, cycle: quick ? 0 : 1, ceilingUsd: usdCeiling(cap).ceilingUsd,
  };
  const analysis = quoteAnalysis({ cwd, name, ticket, assessment, settings, baseline, combined,
    binaries, verifier, limits: taskLimits, ordinary, enhancedPlan });
  if (analysis?.offer) {
    const { offer } = analysis;
    if (decision?.offerDigest !== offer.offerDigest) {
      return { phase: 'analysis-decision', request, offer, message: quoteMessage(offer, t) };
    }
    request.analysisDecision = decision;
  } else if (!analysis && decision?.answer === 'yes') {
    throw Error(t.noAnalysis);
  }
  const enhanced = request.analysisDecision?.answer === 'yes';
  const estimate = enhanced ? analysis.combined : baseline;
  const phasePlan = enhanced ? enhancedPlan : ordinary;
  const forecastMicros = estimate && usdMicros(estimate.usd);
  const initial = Math.min(cap, forecastMicros ?? 1000000);
  const limits = { repairs, costMicros: cap, initialCostMicros: initial };
  const reasons = [
    ...(design ? designReason(design, language) : []),
    ...scopeReasons(scope, assessment, t),
    ...(!scope.knownCheck ? [t.noQuick] : []),
    ...(tier !== allowed[0] ? [t.raised] : []),
    ...(!order && choices[0] === 'claude' && Object.values(executors).includes('claude')
      ? [t.preferClaude] : []),
    ...(analysis?.reason ? [analysis.reason] : []),
    ...(analysis?.offer ? [enhanced ? t.enhanced : t.base + ' · 1 × Architect'] : []),
    ...(enhanced ? [t.analysisTarget + ' $' + analysis.offer.analysisTargetUsd + '.'] : []),
    quick ? '1 × Quick' : t.steps + ' ' + t.automaticCycle,
    ...(samples ? [t.history + ' (' + samples + ').'] : []),
  ];
  const over = estimate ? Math.max(0, forecastMicros - cap) : null;
  // The forecast with two more repair rounds, in whole dollars. A hint beside the forecast: never a limit, never a block.
  let recommended = null;
  if (!quick && estimate) {
    try {
      const rounds = Math.min(10, repairs + 2);
      const more = forecast(executors, tokens, rounds, scope.files, usesCodex ? select(enhanced, rounds) : undefined, enhanced);
      if (more) recommended = Math.ceil(more.usd);
    } catch (error) {
      if (!(error instanceof PhaseUnavailable)) throw error;
    }
  }
  const preview = {
    ...(design && { design }),
    ...(phasePlan && { phasePlan }),
    ...(enhanced && { analysisTargetUsd: analysis.offer.analysisTargetUsd }),
    ...(!quick && { cycle: 1, automation }), tier, executors, reasons, repairs, verify, initialUsd: initial / 1e6, ceilingUsd: usdCeiling(cap).ceilingUsd,
    forecast: estimate, ...(!quick && { recommendedCeilingUsd: recommended }),
    overUsd: over === null ? null : over / 1e6, available: choices, providerStatus: checks,
  };
  const message = [
    t.language,
    ...(analysis?.offer ? [t.task + ' ' + name + ' — ' + request.description] : []),
    tier + ' · ' + Object.entries(executors).map(([role, provider]) => role + ' → ' + provider).join(', '),
    ...reasons,
    t.limits + ' · ' + repairs + ' / ' + verify,
    ...(automation ? [
      t.budgetOnly,
      ...automation.checks.map(argv => 'Factory · ' + argv.join(' ')),
    ] : []),
    // An unlimited ceiling has no balance to show: the preview says so and names the spend notices instead.
    cap === UNLIMITED_COST_MICROS ? t.initial + ' ' + dollars(initial) + '. ' + t.unlimited
      : t.initial + ' ' + dollars(initial) + ', ' + t.ceiling + ' ' + dollars(cap) + '.',
    estimate ? t.estimate + ' ' + dollars(forecastMicros) + '. ' +
      Object.entries(estimate.breakdown).map(([role, usd]) => role + ' ' + dollars(usdMicros(usd))).join(', ') + '.'
      : t.estimate + ' — ? ' + t.clarify,
    ...(recommended === null ? [] : [t.recommended.replace('{0}', '$' + recommended)]),
    ...(over ? [t.over + ' ' + dollars(over) + '.'] : []),
    ...(over && enhanced ? [t.base + ' → ' + t.no + ' (no)'] : []),
    t.access,
    ...(phasePlan ? [codexDescription(phasePlan, estimate?.codexTokens, t)] : []),
    t.warning,
  ].join('\n');
  const confirmation = digest(['factory-prompt-confirm-v1', cwd, name, ticket, preview, limits, verifier.baseDigest, binaries, request.analysisDecision]);
  const projection = codexProjection(phasePlan, limits, { history, automation });
  if (projection) preview.codexProjection = projection;
  return { phase: over ? 'over-budget' : 'preview', request, preview,
    message: projection ? message + '\n' + projectionText(projection, language) : message, ticket, limits, confirmation, binaryDigest: digest(binaries) };
}

function tokenSummary(tokens, t) {
  return tokens.input + ' ' + t.input + ', ' + tokens.output + ' ' + t.output;
}

// The phase plan is signed with canonical reasons. Localize only the display.
const reasons = Object.fromEntries(['complex', 'highRisk', 'sensitiveFiles', 'single', 'several', 'fix', 'review']
  .map(key => [promptText('uk')[key], key]));

function codexDescription(plan, tokens, t) {
  return [
    'Codex — ' + (plan.source === 'catalog' ? t.catalog : t.bundled) + '. ' + t.rates + '. ' + t.perCall + '.',
    ...plan.rows.map(row => {
      const { phase, model, effort, reason, fallback, usdPerMillion: rates, inputTokens, outputTokens, occurrences } = row;
      const allowance = ['correction', 'fix', 're-review', 'spec-re-review'].includes(phase);
      const label = reason === 'Незалежна перевірка плану' ? 'Spec Reviewer' : t[reasons[reason]] ?? (reason === 'Рівень Strict' ? 'Strict' : 'Standard');
      return phase + (allowance ? ' (' + t.reserve + ' ' + occurrences + ')' : '') + ' → ' + model + ' · ' + effort
        + ' — ' + label + (fallback ? ', ' + t.fallback : '') + '. ' + t.input + ' $' + rates.input
        + ', ' + t.cache + ' $' + rates.cacheRead + ', ' + t.output + ' $' + rates.output + '.'
        + (inputTokens === null ? '' : ' ' + tokenSummary({ input: inputTokens, output: outputTokens }, t) + '.');
    }),
    ...(tokens ? [t.total + ' Codex ' + tokenSummary(tokens, t) + ' ' + t.noCache + '.'] : []),
    t.included,
  ].join('\n');
}
